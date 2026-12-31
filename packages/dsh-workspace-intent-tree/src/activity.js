/**
 * Event-Sourced Session Intent Activity Log & Pure Deterministic Span Folder
 * for @local/dsh-workspace-intent-tree.
 *
 * Design principles:
 * 1. Atomic Fact Log (`.intent-tree/activity.jsonl`) stores ONLY immutable facts:
 *    - `turn`  : `{ type: 'turn', sid, turn, userMessageId?, at, noise?, source? }`
 *    - `claim` : `{ type: 'claim', sid, turn, userMessageId?, nodeIds, mode: 'replace'|'add'|'clear', source: 'agent'|'subagent-birth'|'backfill', note?, at }`
 *    - `touch` : `{ type: 'touch', sid, turn, userMessageId?, nodeId, action, status?, explicitRunning?, callId?, source?, at }`
 *    NEVER writes mutable span commands, NEVER bumps ledger `revision`.
 *
 * 2. Pure deterministic folder `foldActivitySpans(events, snapshot, options)`:
 *    - Changing span folding rules replays all history deterministically without migrating data.
 *    - `noise: true` turns (CHECKPOINT compression markers, background subagent completion callbacks)
 *      neither split nor extend open spans.
 *    - `create` / `triage` / `split` ALWAYS record `touch`, and ONLY enter the active span when
 *      the caller explicitly set `status === 'running'` (`explicitRunning: true`). No magic-number
 *      batch thresholds.
 *    - Cross-intent `update` appends to the active span rather than guessing ancestor splits.
 *      Only explicit `claim(mode='replace'|'clear')` or finishing/archiving every active item in
 *      the open span closes/splits a span.
 *    - `finish` / `archive` records `touch` (giving Node Tree a finish cap at that turn) and
 *      removes `nodeId` from the open span's active set, closing the span naturally when empty.
 */

import fs from 'node:fs'
import path from 'node:path'
import { readSessionTurnsSummary } from './host/session-anchor.js'

export const ACTIVITY_LOG_FILENAME = 'activity.jsonl'

const NODE_ID_HEX_PATTERN = /\bN-[a-fA-F0-9]{6,}\b/g
const NODE_ID_ANY_PATTERN = /\bN-[A-Za-z0-9_-]{2,}\b/g

const NOISE_PATTERNS = [
  /\[Antigravity\s+上下文压缩\s+CHECKPOINT\b/i,
  /^\s*Background subagent\b[\s\S]*\b(?:finished|failed|completed|exited)\b/i,
  /^\s*<background_subagent_notification\b/i,
  /^\s*\[后台子代理[^\]]*(?:完成|失败|结束)\]/i,
  /^\s*\[Subagent\s+[^\]]*(?:finished|failed|completed)\]/i,
]

const NON_SESSION_ACTORS = new Set([
  '',
  'boss',
  'user',
  'lead',
  'worker',
  'agent',
  'unassigned',
  'guild',
  'inspector-cat',
  'system',
  'http-agent',
  'ledger',
])

function isRealSessionId(raw) {
  if (typeof raw !== 'string') return false
  const s = raw.trim()
  if (!s || s.length > 120) return false
  return !NON_SESSION_ACTORS.has(s.toLowerCase())
}

export function extractMessagePlainText(message) {
  if (!message) return ''
  if (typeof message === 'string') return message.trim()
  if (typeof message !== 'object') return ''
  const parts = []
  if (typeof message.text === 'string') parts.push(message.text)
  const content = message.content
  if (typeof content === 'string') {
    parts.push(content)
  } else if (Array.isArray(content)) {
    for (const blk of content) {
      if (typeof blk === 'string') parts.push(blk)
      else if (blk && typeof blk === 'object' && typeof blk.text === 'string') parts.push(blk.text)
    }
  }
  return parts.join('\n').trim()
}

export function isNoiseTurnText(text) {
  if (typeof text !== 'string') return false
  const clean = text.trim()
  if (!clean) return false
  for (const re of NOISE_PATTERNS) {
    if (re.test(clean)) return true
  }
  return false
}

export function extractMentionedNodeIds(text, validNodeIdSet = null, snapshotNodeMap = null) {
  if (typeof text !== 'string' || !text.trim()) return []
  const pattern = validNodeIdSet ? NODE_ID_ANY_PATTERN : NODE_ID_HEX_PATTERN
  const matches = text.match(pattern) || []
  const out = []
  const seen = new Set()
  for (const raw of matches) {
    if (seen.has(raw)) continue
    if (validNodeIdSet && !validNodeIdSet.has(raw)) continue
    seen.add(raw)
    out.push(raw)
  }
  // When a subagent brief mentions both a child slice and its parent context (e.g. "N-child (N-parent 的切片 2)"),
  // prefer the more specific child node(s) over strict ancestors already covered by a mentioned descendant.
  if (snapshotNodeMap && out.length > 1) {
    const mentionedSet = new Set(out)
    const ancestorsToDrop = new Set()
    for (const nid of out) {
      let cur = snapshotNodeMap.get(nid)?.parentId || null
      const visited = new Set([nid])
      while (cur && !visited.has(cur)) {
        visited.add(cur)
        if (mentionedSet.has(cur)) ancestorsToDrop.add(cur)
        cur = snapshotNodeMap.get(cur)?.parentId || null
      }
    }
    const refined = out.filter(id => !ancestorsToDrop.has(id))
    if (refined.length > 0) return refined
  }
  return out
}

function normalizeIso(raw) {
  if (typeof raw === 'string' && raw.trim()) return raw.trim()
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    try { return new Date(raw).toISOString() } catch {}
  }
  return new Date().toISOString()
}

function normalizeTurnNum(raw) {
  const n = Number(raw)
  return Number.isInteger(n) && n > 0 ? n : null
}

export function normalizeActivityEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const type = String(raw.type || '').trim()
  const sid = typeof raw.sid === 'string'
    ? raw.sid.trim()
    : (typeof raw.sessionId === 'string' ? raw.sessionId.trim() : '')
  if (!isRealSessionId(sid)) return null

  const turn = normalizeTurnNum(raw.turn)
  const userMessageId = typeof raw.userMessageId === 'string' && raw.userMessageId.trim()
    ? raw.userMessageId.trim().slice(0, 160)
    : undefined
  const at = normalizeIso(raw.at)
  const source = typeof raw.source === 'string' && raw.source.trim()
    ? raw.source.trim().slice(0, 40)
    : undefined
  const originWorkspace = typeof raw.originWorkspace === 'string' && raw.originWorkspace.trim()
    ? raw.originWorkspace.trim().slice(0, 320)
    : undefined

  if (type === 'turn') {
    if (!turn) return null
    return {
      type: 'turn',
      sid,
      turn,
      ...(userMessageId ? { userMessageId } : {}),
      ...(raw.noise ? { noise: true } : {}),
      ...(source ? { source } : {}),
      ...(originWorkspace ? { originWorkspace } : {}),
      at,
    }
  }

  if (type === 'claim') {
    const mode = String(raw.mode || 'replace').trim().toLowerCase()
    const normalizedMode = (mode === 'add' || mode === 'clear') ? mode : 'replace'
    const rawIds = Array.isArray(raw.nodeIds)
      ? raw.nodeIds
      : (typeof raw.nodeId === 'string' ? [raw.nodeId] : [])
    const nodeIds = Array.from(
      new Set(rawIds.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim())),
    )
    const note = typeof raw.note === 'string' && raw.note.trim()
      ? raw.note.trim().slice(0, 140)
      : undefined
    return {
      type: 'claim',
      sid,
      ...(turn ? { turn } : {}),
      ...(userMessageId ? { userMessageId } : {}),
      nodeIds,
      mode: normalizedMode,
      source: source || 'agent',
      ...(originWorkspace ? { originWorkspace } : {}),
      ...(note ? { note } : {}),
      at,
    }
  }

  if (type === 'touch') {
    const nodeId = typeof raw.nodeId === 'string' ? raw.nodeId.trim() : ''
    if (!nodeId) return null
    const action = typeof raw.action === 'string' && raw.action.trim()
      ? raw.action.trim().slice(0, 40)
      : 'update'
    const status = typeof raw.status === 'string' && raw.status.trim()
      ? raw.status.trim().slice(0, 40)
      : undefined
    const callId = typeof raw.callId === 'string' && raw.callId.trim()
      ? raw.callId.trim().slice(0, 160)
      : undefined
    return {
      type: 'touch',
      sid,
      ...(turn ? { turn } : {}),
      ...(userMessageId ? { userMessageId } : {}),
      nodeId,
      action,
      ...(status ? { status } : {}),
      ...(raw.explicitRunning ? { explicitRunning: true } : {}),
      ...(callId ? { callId } : {}),
      ...(source ? { source } : {}),
      ...(originWorkspace ? { originWorkspace } : {}),
      at,
    }
  }

  return null
}

export function getActivityLogPath(intentDir) {
  if (!intentDir || typeof intentDir !== 'string') return ''
  return path.join(intentDir, ACTIVITY_LOG_FILENAME)
}

// Lightweight mtime+size cache for activity.jsonl reads
const activityReadCache = new Map()
const MAX_ACTIVITY_CACHE = 32

export function clearActivityCache() {
  activityReadCache.clear()
}

export function appendActivityEvents(intentDir, rawEvents = []) {
  const filePath = getActivityLogPath(intentDir)
  if (!filePath) return []
  const normalized = []
  for (const ev of Array.isArray(rawEvents) ? rawEvents : [rawEvents]) {
    const norm = normalizeActivityEvent(ev)
    if (norm) normalized.push(norm)
  }
  if (normalized.length === 0) return []
  try {
    fs.mkdirSync(intentDir, { recursive: true })
    const chunk = normalized.map(e => JSON.stringify(e)).join('\n') + '\n'
    fs.appendFileSync(filePath, chunk, 'utf8')
    activityReadCache.delete(filePath)
  } catch {
    return []
  }
  return normalized
}

export function appendActivityEvent(intentDir, rawEvent) {
  const written = appendActivityEvents(intentDir, [rawEvent])
  return written[0] || null
}

export function loadActivityEvents(intentDir, { sessionId = null, sinceTurn = null } = {}) {
  const filePath = getActivityLogPath(intentDir)
  if (!filePath || !fs.existsSync(filePath)) return []
  let allEvents = null
  try {
    const st = fs.statSync(filePath)
    const hit = activityReadCache.get(filePath)
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      allEvents = hit.events
    } else {
      const text = fs.readFileSync(filePath, 'utf8')
      const parsed = []
      const lines = text.split('\n')
      for (const line of lines) {
        if (!line || !line.trim()) continue
        try {
          const obj = JSON.parse(line)
          const norm = normalizeActivityEvent(obj)
          if (norm) parsed.push(norm)
        } catch {}
      }
      activityReadCache.set(filePath, { mtimeMs: st.mtimeMs, size: st.size, events: parsed })
      while (activityReadCache.size > MAX_ACTIVITY_CACHE) {
        const oldest = activityReadCache.keys().next().value
        activityReadCache.delete(oldest)
      }
      allEvents = parsed
    }
  } catch {
    return []
  }

  const targetSid = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null
  const minTurn = normalizeTurnNum(sinceTurn)
  if (!targetSid && !minTurn) return allEvents

  return allEvents.filter(ev => {
    if (targetSid && ev.sid !== targetSid) return false
    if (minTurn && ev.turn && ev.turn < minTurn) return false
    return true
  })
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false
  for (const x of a) {
    if (!b.has(x)) return false
  }
  return true
}

function finalizeSpanRecord(span, { closed = false, closeReason = null, endTurnOverride = null, snapshotNodeMap = null } = {}) {
  const startTurn = span.startTurn || 1
  const endTurn = closed
    ? Math.max(startTurn, endTurnOverride || span.lastTurn || startTurn)
    : null
  const allNodeIds = Array.from(span.allNodeIds)
  const activeNodeIds = Array.from(span.activeNodeIds)
  const claimedNodeIds = Array.from(span.claimedNodeIds)
  const touchedNodeIds = Array.from(span.touchedNodeIds)
  const finishedNodes = Array.from(span.finishedNodeTurns.entries()).map(([nodeId, turn]) => ({
    nodeId,
    turn,
  }))
  const nodes = allNodeIds.map((nid) => {
    const snapNode = snapshotNodeMap?.get(nid) || null
    const claimed = span.claimedNodeIds.has(nid)
    const touched = span.touchedNodeIds.has(nid)
    const active = span.activeNodeIds.has(nid)
    const finishTurn = span.finishedNodeTurns.get(nid) ?? null
    return {
      nodeId: nid,
      title: snapNode?.title || nid,
      status: snapNode?.status || 'running',
      active,
      claimed,
      touched,
      claimOnly: claimed && !touched,
      ...(finishTurn ? { finishTurn } : {}),
    }
  })

  return {
    id: span.id,
    sid: span.sid,
    startTurn,
    endTurn,
    lastTurn: Math.max(startTurn, endTurn || span.lastTurn || startTurn),
    open: !closed,
    ...(closeReason ? { closeReason } : {}),
    ...(span.startUserMessageId ? { startUserMessageId: span.startUserMessageId } : {}),
    ...(span.lastUserMessageId ? { lastUserMessageId: span.lastUserMessageId } : {}),
    nodeIds: closed ? allNodeIds : activeNodeIds,
    allNodeIds,
    activeNodeIds,
    claimedNodeIds,
    touchedNodeIds,
    nodes,
    ...(finishedNodes.length > 0 ? { finishedNodes } : {}),
    sources: Array.from(span.sources),
    ...(span.originWorkspace ? { originWorkspace: span.originWorkspace } : {}),
    ...(span.crossWorkspace ? { crossWorkspace: true } : {}),
    ...(span.note ? { note: span.note } : {}),
    startedAt: span.startedAt,
    updatedAt: span.updatedAt,
  }
}

/**
 * Pure deterministic folder: folds atomic activity facts into per-session turn spans,
 * touch history, currently open spans, and per-node trajectory entries.
 */
export function foldActivitySpans(events = [], snapshot = null, options = {}) {
  const snapshotNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const archivedNodes = Array.isArray(snapshot?.archivedNodes) ? snapshot.archivedNodes : []
  const snapshotNodeMap = new Map()
  for (const n of snapshotNodes) {
    if (n && n.id) snapshotNodeMap.set(n.id, n)
  }
  for (const n of archivedNodes) {
    if (n && n.id && !snapshotNodeMap.has(n.id)) snapshotNodeMap.set(n.id, n)
  }

  const runningSet = options.runningSessionIds instanceof Set
    ? new Set(Array.from(options.runningSessionIds).filter(Boolean).map(s => String(s).trim()))
    : new Set((Array.isArray(options.runningSessionIds) ? options.runningSessionIds : []).filter(Boolean).map(s => String(s).trim()))

  const grouped = new Map()
  let idxCounter = 0
  for (const rawEv of Array.isArray(events) ? events : []) {
    const ev = normalizeActivityEvent(rawEv)
    if (!ev) continue
    let list = grouped.get(ev.sid)
    if (!list) {
      list = []
      grouped.set(ev.sid, list)
    }
    const atMs = Date.parse(ev.at) || 0
    list.push({ ev, atMs, idx: idxCounter++ })
  }

  // Optional synthetic subagent-birth hints when no explicit claim exists yet for that session
  const birthHints = Array.isArray(options.subagentBirthHints) ? options.subagentBirthHints : []
  for (const hint of birthHints) {
    if (!hint || !isRealSessionId(hint.sid)) continue
    const sid = hint.sid.trim()
    const nodeIds = Array.isArray(hint.nodeIds)
      ? Array.from(new Set(hint.nodeIds.filter(id => typeof id === 'string' && snapshotNodeMap.has(id.trim())).map(id => id.trim())))
      : []
    if (nodeIds.length === 0) continue
    let list = grouped.get(sid)
    if (!list) {
      list = []
      grouped.set(sid, list)
    }
    const alreadyHasClaim = list.some(item => item.ev.type === 'claim')
    if (!alreadyHasClaim) {
      const birthEv = normalizeActivityEvent({
        type: 'claim',
        sid,
        turn: hint.turn || 1,
        nodeIds,
        mode: 'replace',
        source: 'subagent-birth',
        note: hint.note || '',
        at: hint.at || new Date(0).toISOString(),
      })
      if (birthEv) {
        list.unshift({ ev: birthEv, atMs: Date.parse(birthEv.at) || 0, idx: -1 })
      }
    }
  }

  const spansBySession = {}
  const touchesBySession = {}
  const activeSpanBySession = {}
  const currentTurnBySession = {}
  const noiseTurnsBySession = {}
  const originWorkspaceBySession = {}
  const trajectoryByNodeId = {}

  const targetWorkspace = typeof options.targetWorkspace === 'string' && options.targetWorkspace.trim()
    ? options.targetWorkspace.trim()
    : (typeof snapshot?.workspacePath === 'string' && snapshot.workspacePath.trim()
        ? snapshot.workspacePath.trim()
        : null)
  const typeOrder = (t) => (t === 'turn' ? 0 : (t === 'claim' ? 1 : 2))

  for (const [sid, rawList] of grouped.entries()) {
    // Stable sort: primary by turn (if both have turns), then timestamp, then event type, then arrival order
    const list = [...rawList].sort((a, b) => {
      const ta = a.ev.turn || 0
      const tb = b.ev.turn || 0
      if (ta > 0 && tb > 0 && ta !== tb) return ta - tb
      if (a.atMs !== b.atMs && a.atMs > 0 && b.atMs > 0) return a.atMs - b.atMs
      const oa = typeOrder(a.ev.type)
      const ob = typeOrder(b.ev.type)
      if (oa !== ob) return oa - ob
      return a.idx - b.idx
    })

    const hasLocalTurnEvents = list.some(item => item.ev.type === 'turn')
    let sessionOriginWorkspace = null
    for (const item of list) {
      if (item.ev.originWorkspace) sessionOriginWorkspace = item.ev.originWorkspace
    }
    if (sessionOriginWorkspace) {
      originWorkspaceBySession[sid] = sessionOriginWorkspace
    }
    const isCrossWorkspaceSession = Boolean(
      sessionOriginWorkspace && targetWorkspace && sessionOriginWorkspace !== targetWorkspace,
    )

    let currentTurn = 0
    let lastNonNoiseTurn = 0
    let lastNonNoiseUserMessageId = null
    let lastUserMessageId = null
    let openSpan = null
    let spanSeq = 0
    const closedSpans = []
    const touches = []
    const noiseTurns = new Set()

    const createOpenSpan = (startTurn, { userMessageId = null, source = 'agent', note = '', originWorkspace = null, at }) => {
      spanSeq += 1
      const resolvedOrigin = originWorkspace || sessionOriginWorkspace || null
      return {
        id: `${sid}:S${spanSeq}`,
        sid,
        startTurn: Math.max(1, startTurn || 1),
        lastTurn: Math.max(1, startTurn || 1),
        startUserMessageId: userMessageId || null,
        lastUserMessageId: userMessageId || null,
        activeNodeIds: new Set(),
        allNodeIds: new Set(),
        claimedNodeIds: new Set(),
        touchedNodeIds: new Set(),
        finishedNodeTurns: new Map(),
        sources: new Set(source ? [source] : []),
        originWorkspace: resolvedOrigin,
        crossWorkspace: Boolean(
          (resolvedOrigin && targetWorkspace && resolvedOrigin !== targetWorkspace) || isCrossWorkspaceSession,
        ),
        note: note || '',
        startedAt: at,
        updatedAt: at,
      }
    }

    const closeOpenSpan = (reason, endTurnOverride = null) => {
      if (!openSpan) return
      const finalized = finalizeSpanRecord(openSpan, {
        closed: true,
        closeReason: reason,
        endTurnOverride,
        snapshotNodeMap,
      })
      closedSpans.push(finalized)
      openSpan = null
    }

    const resolveEffectiveTurn = (ev) => {
      if (ev.turn) return ev.turn
      if (lastNonNoiseTurn > 0) return lastNonNoiseTurn
      if (currentTurn > 0) return currentTurn
      // Cross-workspace sessions have no local `turn` events in this workspace's activity.jsonl;
      // default cleanly to turn 1 so spans and touches still fold deterministically.
      return 1
    }

    // Track non-noise turns seen strictly before the current turn so closing a previous span
    // lands on the exact prior working turn (skipping intermediate noise turns).
    let prevNonNoiseTurn = 0

    for (const { ev } of list) {
      if (ev.type === 'turn') {
        const t = ev.turn
        if (t > currentTurn) currentTurn = t
        if (ev.userMessageId) lastUserMessageId = ev.userMessageId
        if (ev.noise) {
          noiseTurns.add(t)
          // Noise turns neither split nor extend openSpan!
          continue
        }
        if (t > lastNonNoiseTurn) {
          prevNonNoiseTurn = lastNonNoiseTurn
          lastNonNoiseTurn = t
        }
        if (ev.userMessageId) lastNonNoiseUserMessageId = ev.userMessageId
        if (openSpan) {
          if (t > openSpan.lastTurn) openSpan.lastTurn = t
          if (ev.userMessageId) openSpan.lastUserMessageId = ev.userMessageId
          openSpan.updatedAt = ev.at
        }
        continue
      }

      if (ev.type === 'claim') {
        const t = resolveEffectiveTurn(ev)
        if (t > currentTurn) currentTurn = t
        if (t > lastNonNoiseTurn && !noiseTurns.has(t)) {
          prevNonNoiseTurn = lastNonNoiseTurn
          lastNonNoiseTurn = t
        }
        const msgId = ev.userMessageId || lastNonNoiseUserMessageId || lastUserMessageId
        const ids = ev.nodeIds.filter(Boolean)

        if (ev.mode === 'clear' || (ev.mode === 'replace' && ids.length === 0)) {
          if (openSpan) {
            const endT = t > openSpan.startTurn
              ? Math.max(openSpan.startTurn, prevNonNoiseTurn >= openSpan.startTurn && prevNonNoiseTurn < t ? prevNonNoiseTurn : openSpan.lastTurn)
              : openSpan.lastTurn
            closeOpenSpan('cleared', endT)
          }
          continue
        }

        if (ev.mode === 'replace') {
          const nextSet = new Set(ids)
          if (openSpan && setsEqual(openSpan.activeNodeIds, nextSet)) {
            for (const nid of ids) {
              openSpan.claimedNodeIds.add(nid)
              openSpan.allNodeIds.add(nid)
            }
            if (ev.source) openSpan.sources.add(ev.source)
            if (ev.originWorkspace && !openSpan.originWorkspace) openSpan.originWorkspace = ev.originWorkspace
            if (ev.note) openSpan.note = ev.note
            if (t > openSpan.lastTurn && !noiseTurns.has(t)) openSpan.lastTurn = t
            openSpan.updatedAt = ev.at
            continue
          }
          if (openSpan) {
            const closeAt = t > openSpan.startTurn
              ? Math.max(
                  openSpan.startTurn,
                  prevNonNoiseTurn >= openSpan.startTurn && prevNonNoiseTurn < t
                    ? prevNonNoiseTurn
                    : (hasLocalTurnEvents ? Math.min(openSpan.lastTurn, t - 1) : openSpan.lastTurn),
                )
              : openSpan.startTurn
            closeOpenSpan('replaced', closeAt)
          }
          openSpan = createOpenSpan(t, {
            userMessageId: msgId,
            source: ev.source || 'agent',
            note: ev.note || '',
            originWorkspace: ev.originWorkspace || null,
            at: ev.at,
          })
          for (const nid of ids) {
            openSpan.activeNodeIds.add(nid)
            openSpan.allNodeIds.add(nid)
            openSpan.claimedNodeIds.add(nid)
          }
          continue
        }

        // mode === 'add'
        if (!openSpan) {
          openSpan = createOpenSpan(t, {
            userMessageId: msgId,
            source: ev.source || 'agent',
            note: ev.note || '',
            originWorkspace: ev.originWorkspace || null,
            at: ev.at,
          })
        } else {
          if (t > openSpan.lastTurn && !noiseTurns.has(t)) openSpan.lastTurn = t
          if (msgId) openSpan.lastUserMessageId = msgId
          if (ev.source) openSpan.sources.add(ev.source)
          if (ev.originWorkspace && !openSpan.originWorkspace) openSpan.originWorkspace = ev.originWorkspace
          if (ev.note) openSpan.note = ev.note
          openSpan.updatedAt = ev.at
        }
        for (const nid of ids) {
          openSpan.activeNodeIds.add(nid)
          openSpan.allNodeIds.add(nid)
          openSpan.claimedNodeIds.add(nid)
        }
        continue
      }

      if (ev.type === 'touch') {
        const t = resolveEffectiveTurn(ev)
        if (t > currentTurn) currentTurn = t
        if (t > lastNonNoiseTurn && !noiseTurns.has(t)) {
          prevNonNoiseTurn = lastNonNoiseTurn
          lastNonNoiseTurn = t
        }
        const msgId = ev.userMessageId || lastNonNoiseUserMessageId || lastUserMessageId
        const snapNode = snapshotNodeMap.get(ev.nodeId) || null
        const touchOriginWs = ev.originWorkspace || sessionOriginWorkspace || null
        const touchEntry = {
          sid,
          turn: t,
          ...(msgId ? { userMessageId: msgId } : {}),
          nodeId: ev.nodeId,
          title: snapNode?.title || ev.nodeId,
          action: ev.action,
          ...(ev.status ? { status: ev.status } : {}),
          ...(ev.explicitRunning ? { explicitRunning: true } : {}),
          ...(ev.callId ? { callId: ev.callId } : {}),
          ...(ev.source ? { source: ev.source } : {}),
          ...(touchOriginWs ? { originWorkspace: touchOriginWs } : {}),
          at: ev.at,
        }
        touches.push(touchEntry)

        const act = ev.action
        if (act === 'finish' || act === 'archive') {
          if (openSpan && openSpan.activeNodeIds.has(ev.nodeId)) {
            openSpan.touchedNodeIds.add(ev.nodeId)
            openSpan.allNodeIds.add(ev.nodeId)
            openSpan.finishedNodeTurns.set(ev.nodeId, t)
            openSpan.activeNodeIds.delete(ev.nodeId)
            if (t > openSpan.lastTurn && !noiseTurns.has(t)) openSpan.lastTurn = t
            openSpan.updatedAt = ev.at
            if (openSpan.activeNodeIds.size === 0) {
              closeOpenSpan(act === 'finish' ? 'finished' : 'archived', Math.max(openSpan.startTurn, t))
            }
          } else if (openSpan && openSpan.allNodeIds.has(ev.nodeId)) {
            openSpan.touchedNodeIds.add(ev.nodeId)
            openSpan.finishedNodeTurns.set(ev.nodeId, t)
          }
          // Note: standalone finish/archive of a node outside openSpan stays cleanly in `touches`
          // (so Node Tree draws a finish cap & node trajectory shows the finish without polluting spans[]).
          continue
        }

        // Determine whether this touch enters the active span (exact Opus #6 rules):
        // - create / triage / split: ONLY when caller explicitly passed status='running'
        // - assign: enters active span unless status is explicitly 'debt' or 'accepted'
        // - update / wrap / merge / promote_open / handoff: enters active span when
        //   ev.status === 'running' OR ev.explicitRunning === true
        // - Already inside openSpan: marks touched & refreshes lastTurn
        const isCreationAction = act === 'create' || act === 'triage' || act === 'split'
        const entersActiveSpan = isCreationAction
          ? Boolean(ev.explicitRunning)
          : (act === 'assign'
              ? (ev.status !== 'debt' && ev.status !== 'accepted')
              : Boolean(ev.status === 'running' || ev.explicitRunning))

        if (openSpan && openSpan.activeNodeIds.has(ev.nodeId)) {
          openSpan.touchedNodeIds.add(ev.nodeId)
          openSpan.allNodeIds.add(ev.nodeId)
          if (t > openSpan.lastTurn && !noiseTurns.has(t)) openSpan.lastTurn = t
          if (msgId) openSpan.lastUserMessageId = msgId
          if (touchOriginWs && !openSpan.originWorkspace) openSpan.originWorkspace = touchOriginWs
          openSpan.updatedAt = ev.at
        } else if (entersActiveSpan) {
          if (!openSpan) {
            openSpan = createOpenSpan(t, {
              userMessageId: msgId,
              source: ev.source || 'touch',
              originWorkspace: touchOriginWs,
              at: ev.at,
            })
          } else {
            if (t > openSpan.lastTurn && !noiseTurns.has(t)) openSpan.lastTurn = t
            if (msgId) openSpan.lastUserMessageId = msgId
            if (touchOriginWs && !openSpan.originWorkspace) openSpan.originWorkspace = touchOriginWs
            openSpan.updatedAt = ev.at
          }
          openSpan.activeNodeIds.add(ev.nodeId)
          openSpan.allNodeIds.add(ev.nodeId)
          openSpan.touchedNodeIds.add(ev.nodeId)
        }
      }
    }

    const allSpans = [...closedSpans]
    let activeSpanRecord = null
    if (openSpan && openSpan.activeNodeIds.size > 0) {
      activeSpanRecord = finalizeSpanRecord(openSpan, {
        closed: false,
        snapshotNodeMap,
      })
      allSpans.push(activeSpanRecord)
    }

    spansBySession[sid] = allSpans
    touchesBySession[sid] = touches
    if (activeSpanRecord) {
      activeSpanBySession[sid] = activeSpanRecord
    }
    if (currentTurn > 0) {
      currentTurnBySession[sid] = currentTurn
    }
    if (noiseTurns.size > 0) {
      noiseTurnsBySession[sid] = Array.from(noiseTurns).sort((a, b) => a - b)
    }

    // Build reverse nodeId -> trajectory entries (spans + standalone touches)
    const coveredTurnKeysByNode = new Map()
    for (const sp of allSpans) {
      for (const nodeEntry of sp.nodes) {
        const nid = nodeEntry.nodeId
        if (!trajectoryByNodeId[nid]) trajectoryByNodeId[nid] = []
        trajectoryByNodeId[nid].push({
          kind: 'span',
          spanId: sp.id,
          sid,
          startTurn: sp.startTurn,
          endTurn: sp.endTurn,
          lastTurn: sp.lastTurn,
          open: sp.open,
          isRunning: runningSet.has(sid) && sp.open && nodeEntry.active,
          claimOnly: nodeEntry.claimOnly,
          finishTurn: nodeEntry.finishTurn || null,
          closeReason: sp.closeReason || null,
          note: sp.note || '',
          ...(sp.originWorkspace ? { originWorkspace: sp.originWorkspace } : {}),
          ...(sp.crossWorkspace ? { crossWorkspace: true } : {}),
          startedAt: sp.startedAt,
          updatedAt: sp.updatedAt,
        })
        if (!coveredTurnKeysByNode.has(nid)) coveredTurnKeysByNode.set(nid, new Set())
        const covered = coveredTurnKeysByNode.get(nid)
        for (let tt = sp.startTurn; tt <= sp.lastTurn; tt++) covered.add(tt)
      }
    }
    for (const tc of touches) {
      const covered = coveredTurnKeysByNode.get(tc.nodeId)
      if (covered && covered.has(tc.turn)) continue
      if (!trajectoryByNodeId[tc.nodeId]) trajectoryByNodeId[tc.nodeId] = []
      trajectoryByNodeId[tc.nodeId].push({
        kind: 'touch',
        sid,
        startTurn: tc.turn,
        endTurn: tc.turn,
        lastTurn: tc.turn,
        open: false,
        isRunning: false,
        action: tc.action,
        ...(tc.status ? { status: tc.status } : {}),
        ...(tc.originWorkspace ? { originWorkspace: tc.originWorkspace } : {}),
        ...(tc.originWorkspace && targetWorkspace && tc.originWorkspace !== targetWorkspace ? { crossWorkspace: true } : {}),
        startedAt: tc.at,
        updatedAt: tc.at,
      })
    }
  }

  for (const list of Object.values(trajectoryByNodeId)) {
    list.sort((a, b) => {
      const ta = Date.parse(b.updatedAt || b.startedAt || '') || 0
      const tb = Date.parse(a.updatedAt || a.startedAt || '') || 0
      if (ta !== tb) return ta - tb
      return (b.lastTurn || 0) - (a.lastTurn || 0)
    })
  }

  return {
    spansBySession,
    touchesBySession,
    activeSpanBySession,
    currentTurnBySession,
    noiseTurnsBySession,
    originWorkspaceBySession,
    trajectoryByNodeId,
  }
}

function matchTimestampToTurn(turns, timeMs) {
  if (!Array.isArray(turns) || turns.length === 0) return { turn: 1, userMessageId: null }
  if (!Number.isFinite(timeMs) || timeMs <= 0) {
    const last = turns[turns.length - 1]
    return { turn: last.turn, userMessageId: last.userMessageId || null }
  }
  // 1. Exact turn time window [startMs, endMs]
  for (const t of turns) {
    if (t.startMs > 0 && t.endMs > 0 && timeMs >= t.startMs - 2000 && timeMs <= t.endMs + 2000) {
      return { turn: t.turn, userMessageId: t.userMessageId || null }
    }
  }
  // 2. Latest turn that started at or before timeMs
  let candidate = null
  for (const t of turns) {
    if (t.startMs > 0 && t.startMs <= timeMs + 5000) {
      candidate = t
    }
  }
  if (candidate) return { turn: candidate.turn, userMessageId: candidate.userMessageId || null }
  // 3. Fallback to earliest turn
  return { turn: turns[0].turn, userMessageId: turns[0].userMessageId || null }
}

/**
 * Derive historical atomic activity facts (`turn`, `touch`, `claim(subagent-birth)`)
 * from `.intent-tree/ledger.events.jsonl` + `$DSH_HOME/sessions/*\/session.v4.jsonl(.zstd)`.
 * Purely read-only unless `writeToDisk: true` is explicitly passed.
 */
export function buildBackfillActivityEvents({
  intentDir,
  dshHome,
  snapshot = null,
  sessionIds = null,
  extraSessionIds = [],
} = {}) {
  if (!intentDir) return []
  const ledgerPath = path.join(intentDir, 'ledger.events.jsonl')
  const ledgerEvents = []
  if (fs.existsSync(ledgerPath)) {
    try {
      const text = fs.readFileSync(ledgerPath, 'utf8')
      for (const line of text.split('\n')) {
        if (!line || !line.trim()) continue
        try {
          const obj = JSON.parse(line)
          if (obj && typeof obj === 'object') ledgerEvents.push(obj)
        } catch {}
      }
    } catch {}
  }

  const wantedSet = Array.isArray(sessionIds) && sessionIds.length > 0
    ? new Set(sessionIds.map(s => String(s).trim()).filter(Boolean))
    : null

  const discoveredSids = new Set()
  for (const sid of Array.isArray(extraSessionIds) ? extraSessionIds : []) {
    if (isRealSessionId(sid)) discoveredSids.add(sid.trim())
  }

  const snapshotNodes = [
    ...(Array.isArray(snapshot?.nodes) ? snapshot.nodes : []),
    ...(Array.isArray(snapshot?.archivedNodes) ? snapshot.archivedNodes : []),
  ]
  const snapshotNodeMap = new Map(snapshotNodes.filter(n => n?.id).map(n => [n.id, n]))
  const validNodeIdSet = new Set(snapshotNodeMap.keys())

  for (const n of snapshotNodes) {
    if (isRealSessionId(n?.holder)) discoveredSids.add(n.holder.trim())
    if (isRealSessionId(n?.originSession)) discoveredSids.add(n.originSession.trim())
  }

  const resolveLedgerEventSid = (ev) => {
    const candidates = [
      ev?.sourceAnchor?.sessionId,
      ev?.payload?.originAnchor?.sessionId,
      ev?.actor,
      ev?.payload?.originSession,
      ev?.payload?.holder,
    ]
    for (const c of candidates) {
      if (isRealSessionId(c)) return c.trim()
    }
    return null
  }

  for (const ev of ledgerEvents) {
    const sid = resolveLedgerEventSid(ev)
    if (sid) discoveredSids.add(sid)
  }

  // Also scan workspace sessions in dshHome whose cwd matches workspacePath (for subagents with 0 ledger events like ff340614)
  const workspaceReal = snapshot?.workspacePath || path.dirname(intentDir)
  if (dshHome && fs.existsSync(path.join(dshHome, 'sessions'))) {
    // Only scan extra sessions if wantedSet specifies them or for sessions already referenced
    if (wantedSet) {
      for (const sid of wantedSet) discoveredSids.add(sid)
    }
  }

  const targetSids = wantedSet
    ? Array.from(discoveredSids).filter(s => wantedSet.has(s))
    : Array.from(discoveredSids)

  const sessionSummaryMap = new Map()
  const outEvents = []

  // 1. Emit `turn` facts & subagent-birth `claim` facts for every target session that has a v4 log
  for (const sid of targetSids) {
    const summary = readSessionTurnsSummary({ dshHome, sessionId: sid })
    if (!summary) continue
    sessionSummaryMap.set(sid, summary)

    for (const t of summary.turns) {
      const noise = isNoiseTurnText(t.rawUserText || t.userText || '')
      outEvents.push({
        type: 'turn',
        sid,
        turn: t.turn,
        ...(t.userMessageId ? { userMessageId: t.userMessageId } : {}),
        ...(noise ? { noise: true } : {}),
        source: 'backfill',
        at: t.startedAt || t.endedAt || new Date(t.startMs || Date.now()).toISOString(),
      })
    }

    // Subagent birth auto-binding: title or first user turn mentions an existing snapshot node ID
    const birthText = [
      summary.title || '',
      summary.turns[0]?.userText || '',
    ].join('\n')
    const mentioned = extractMentionedNodeIds(
      birthText,
      validNodeIdSet.size > 0 ? validNodeIdSet : null,
      snapshotNodeMap.size > 0 ? snapshotNodeMap : null,
    )
    const isLikelySubagent = Boolean(
      summary.isSubagent ||
      (summary.title && /你负责|子代理|切片|subagent|督察/i.test(summary.title)),
    )
    if (isLikelySubagent && mentioned.length > 0) {
      const firstTurn = summary.turns[0]
      outEvents.push({
        type: 'claim',
        sid,
        turn: firstTurn?.turn || 1,
        ...(firstTurn?.userMessageId ? { userMessageId: firstTurn.userMessageId } : {}),
        nodeIds: mentioned,
        mode: 'replace',
        source: 'subagent-birth',
        ...(summary.title ? { note: summary.title.slice(0, 120) } : {}),
        at: firstTurn?.startedAt || new Date(firstTurn?.startMs || Date.now()).toISOString(),
      })
    }
  }

  // 2. Map ledger events into `touch` facts using exact sourceAnchor.turn or timestamp->turn window
  const ledgerTypeToAction = {
    'node.created': 'create',
    'node.updated': 'update',
    'node.assigned': 'assign',
    'node.finished': 'finish',
    'node.archived': 'archive',
    'handoff.recorded': 'handoff',
  }

  for (const ev of ledgerEvents) {
    const action = ledgerTypeToAction[ev?.type]
    if (!action) continue
    const payload = ev.payload && typeof ev.payload === 'object' ? ev.payload : {}
    const nodeId = typeof payload.id === 'string' ? payload.id.trim() : ''
    if (!nodeId) continue
    const sid = resolveLedgerEventSid(ev)
    if (!sid) continue
    if (wantedSet && !wantedSet.has(sid)) continue

    const summary = sessionSummaryMap.get(sid) || null
    const atIso = normalizeIso(ev.at || ev.timestamp)
    const atMs = Date.parse(atIso) || 0

    let turn = normalizeTurnNum(ev?.sourceAnchor?.turn || payload?.originAnchor?.turn)
    let userMessageId = ev?.sourceAnchor?.messageId || payload?.originAnchor?.messageId || null
    if (!turn && summary && summary.turns.length > 0) {
      const matched = matchTimestampToTurn(summary.turns, atMs)
      turn = matched.turn
      if (!userMessageId) userMessageId = matched.userMessageId
    }
    if (!turn) turn = 1

    const status = typeof payload.status === 'string' && payload.status.trim()
      ? payload.status.trim()
      : undefined
    const explicitRunning = action === 'create'
      ? status === 'running'
      : (action === 'update' && status === 'running')

    outEvents.push({
      type: 'touch',
      sid,
      turn,
      ...(userMessageId ? { userMessageId } : {}),
      nodeId,
      action,
      ...(status ? { status } : {}),
      ...(explicitRunning ? { explicitRunning: true } : {}),
      ...(ev?.sourceAnchor?.callId ? { callId: ev.sourceAnchor.callId } : {}),
      source: 'backfill',
      at: atIso,
    })
  }

  return outEvents
}

export function backfillWorkspaceActivity({
  intentDir,
  dshHome,
  snapshot = null,
  sessionIds = null,
  extraSessionIds = [],
  writeToDisk = false,
} = {}) {
  const existing = loadActivityEvents(intentDir)
  const existingSids = new Set(existing.map(e => e.sid))
  const backfilled = buildBackfillActivityEvents({
    intentDir,
    dshHome,
    snapshot,
    sessionIds,
    extraSessionIds,
  })
  const missingOnly = backfilled.filter(ev => !existingSids.has(ev.sid))
  if (writeToDisk && missingOnly.length > 0) {
    appendActivityEvents(intentDir, missingOnly)
  }
  return {
    existingCount: existing.length,
    backfilledCount: missingOnly.length,
    events: [...missingOnly, ...existing],
  }
}
