/**
 * Lightweight live session observer and isomorphic node<->session binding helper
 * for @local/dsh-workspace-intent-tree.
 *
 * Observes DSH Host `ctx.agents` and `agent/created|status|disposed|inbox/claimed|pre-step`
 * events without mutating any session or ledger state. Always fail-safe when `ctx` has
 * no `agents` service or event emitter (e.g., standalone tests).
 */

import { extractMessagePlainText } from '../activity.js'

export const NON_SESSION_HOLDERS = new Set([
  '',
  'boss',
  'user',
  'lead',
  'worker',
  'agent',
  'unassigned',
  'guild',
  'inspector-cat',
])

export function isDispatchableSessionId(raw) {
  if (!raw || typeof raw !== 'string') return false
  const clean = raw.trim()
  if (!clean) return false
  return !NON_SESSION_HOLDERS.has(clean.toLowerCase())
}

function getCtxService(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') return ctx.get(name, false)
  return ctx[name]
}

export function readAgentSessionId(agent) {
  const raw = agent?.session?.id ?? agent?.session?.header?.id ?? agent?.id ?? null
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return clean || null
}

function readAgentTitle(agent) {
  const raw =
    agent?.session?.header?.title ??
    agent?.session?.title ??
    agent?.descriptor?.label ??
    agent?.label ??
    agent?.title ??
    null
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return clean || null
}

function readAgentCwd(agent) {
  const raw = agent?.session?.header?.cwd ?? agent?.cwd ?? null
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return clean || null
}

function readAgentParentSessionId(agent) {
  const raw =
    agent?.session?.header?.parentSession ??
    agent?.session?.header?.parentSessionId ??
    agent?.parentSession ??
    agent?.parentSessionId ??
    null
  if (typeof raw !== 'string') return null
  const clean = raw.trim()
  return clean || null
}

function readAgentIsSubagent(agent) {
  if (!agent || typeof agent !== 'object') return false
  if (readAgentParentSessionId(agent)) return true
  const hdr = agent?.session?.header
  if (hdr?.origin === 'subagent' || hdr?.role === 'subagent' || Number(hdr?.delegationDepth) > 0) return true
  if (agent.isSubagent || agent.role === 'subagent') return true
  return false
}

export class LiveSessionTracker {
  constructor(ctx = null, { onTurnClaimed = null, onAgentCreated = null } = {}) {
    this.ctx = ctx
    this._onTurnClaimed = typeof onTurnClaimed === 'function' ? onTurnClaimed : null
    this._onAgentCreated = typeof onAgentCreated === 'function' ? onAgentCreated : null
    this._agentsRef = null
    this._agentsBySession = new Map()
    this._statusBySession = new Map()
    this._turnBySession = new Map()
    this._focusBySession = new Map()
    this._activityVersion = 0
    this._disposers = []
    this._listeners = new Set()
    this._started = false
    this._lastLiveSignature = ''
  }

  setHooks({ onTurnClaimed = null, onAgentCreated = null } = {}) {
    if (typeof onTurnClaimed === 'function') this._onTurnClaimed = onTurnClaimed
    if (typeof onAgentCreated === 'function') this._onAgentCreated = onAgentCreated
  }

  bindAgents(agents) {
    if (!agents) return
    this._agentsRef = agents
    this._syncFromAgentsList(agents)
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {}
    this._listeners.add(listener)
    return () => {
      this._listeners.delete(listener)
    }
  }

  getSessionTurnInfo(sessionId) {
    if (!isDispatchableSessionId(sessionId)) return null
    return this._turnBySession.get(sessionId.trim()) || null
  }

  notifyActivityChanged(workspacePath = null) {
    this._activityVersion += 1
    this._notifyIfChanged(workspacePath)
  }

  _serializeFocusMap() {
    const out = {}
    const sids = Array.from(this._focusBySession.keys()).sort()
    for (const sid of sids) {
      const rec = this._focusBySession.get(sid)
      if (!rec || rec.nodeIds.size === 0) continue
      out[sid] = {
        nodeIds: Array.from(rec.nodeIds).sort(),
        explicit: Boolean(rec.explicit),
        ...(rec.workspace ? { workspace: rec.workspace } : {}),
        ...(rec.note ? { note: rec.note } : {}),
        declaredAt: rec.declaredAt,
      }
    }
    return out
  }

  _buildLiveSignature(runningIds, focusBySession) {
    const focusParts = Object.entries(focusBySession)
      .map(([sid, rec]) => `${sid}=${rec.explicit ? 'E' : 'A'}:${rec.nodeIds.join(',')}:${rec.note || ''}`)
      .join('\u0002')
    return `${this._activityVersion}\u0004${runningIds.join('\u0001')}\u0003${focusParts}`
  }

  _notifyIfChanged(activityWorkspace = null) {
    const state = this.getLiveState()
    const sig = this._buildLiveSignature(state.runningIds, state.focusBySession)
    if (sig === this._lastLiveSignature) return
    this._lastLiveSignature = sig
    const payload = {
      runningIds: state.runningIds,
      focusBySession: state.focusBySession,
      activityVersion: this._activityVersion,
      ...(activityWorkspace ? { activityWorkspace } : {}),
      observedAt: new Date().toISOString(),
    }
    for (const fn of [...this._listeners]) {
      try { fn(payload) } catch {}
    }
  }

  setSessionFocus(sessionId, nodeIds = [], { workspace = null, mode = 'replace', explicit = true, note = '' } = {}) {
    if (!isDispatchableSessionId(sessionId)) return null
    const sid = sessionId.trim()
    const cleanIds = Array.from(
      new Set(
        (Array.isArray(nodeIds) ? nodeIds : [nodeIds])
          .filter((x) => typeof x === 'string' && x.trim())
          .map((x) => x.trim()),
      ),
    )
    const normalizedMode = String(mode || 'replace').trim().toLowerCase()
    const existing = this._focusBySession.get(sid)

    if (normalizedMode === 'clear' || (normalizedMode === 'replace' && cleanIds.length === 0)) {
      if (existing) {
        this._focusBySession.delete(sid)
        this._notifyIfChanged(workspace)
      }
      return { sessionId: sid, nodeIds: [], explicit: Boolean(explicit), note: '' }
    }

    const nextSet = normalizedMode === 'add' && existing ? new Set(existing.nodeIds) : new Set()
    for (const id of cleanIds) nextSet.add(id)
    const nextNote = typeof note === 'string' && note.trim()
      ? note.trim().slice(0, 140)
      : (normalizedMode === 'add' && existing?.note ? existing.note : '')

    const record = {
      workspace: workspace || existing?.workspace || null,
      nodeIds: nextSet,
      explicit: normalizedMode === 'add' ? Boolean(existing?.explicit || explicit) : Boolean(explicit),
      declaredAt: new Date().toISOString(),
      note: nextNote,
    }
    this._focusBySession.set(sid, record)
    this._notifyIfChanged(record.workspace)
    return {
      sessionId: sid,
      nodeIds: Array.from(nextSet).sort(),
      explicit: record.explicit,
      workspace: record.workspace,
      note: record.note,
      declaredAt: record.declaredAt,
    }
  }

  recordTurnTouch(sessionId, nodeIds = [], { workspace = null } = {}) {
    if (!isDispatchableSessionId(sessionId)) return null
    const sid = sessionId.trim()
    if (!this._statusBySession.get(sid)?.isRunning) return null
    const cleanIds = (Array.isArray(nodeIds) ? nodeIds : [nodeIds])
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => x.trim())
    if (cleanIds.length === 0) return null
    return this.setSessionFocus(sid, cleanIds, {
      workspace,
      mode: 'add',
      explicit: false,
    })
  }

  removeSessionFocusNodes(sessionId, nodeIds = []) {
    if (!isDispatchableSessionId(sessionId)) return
    const sid = sessionId.trim()
    const existing = this._focusBySession.get(sid)
    if (!existing) return
    let changed = false
    for (const rawId of Array.isArray(nodeIds) ? nodeIds : [nodeIds]) {
      if (typeof rawId === 'string' && existing.nodeIds.delete(rawId.trim())) {
        changed = true
      }
    }
    if (!changed) return
    if (existing.nodeIds.size === 0) {
      this._focusBySession.delete(sid)
    }
    this._notifyIfChanged(existing.workspace)
  }

  clearSessionFocus(sessionId) {
    if (!isDispatchableSessionId(sessionId)) return
    const sid = sessionId.trim()
    if (this._focusBySession.delete(sid)) {
      this._notifyIfChanged()
    }
  }

  start() {
    if (this._started) return () => this.dispose()
    this._started = true
    if (!this.ctx) return () => this.dispose()

    const agents = this._agentsRef || getCtxService(this.ctx, 'agents')
    if (agents) {
      this._agentsRef = agents
      this._syncFromAgentsList(agents)
    }

    if (typeof this.ctx.on === 'function') {
      const subscribe = (eventName, handler) => {
        try {
          const dispose = this.ctx.on(eventName, handler, { global: true })
          if (typeof dispose === 'function') this._disposers.push(dispose)
        } catch (err) {
          this.ctx.logger?.warn?.(`[dsh-workspace-intent-tree] Failed to subscribe to ${eventName}: ${err instanceof Error ? err.message : String(err)}`)
        }
      }

      subscribe('agent/created', (payload) => {
        const agent = payload?.agent
        if (!agent) return
        const info = this._trackAgent(agent)
        if (info && this._onAgentCreated) {
          try { this._onAgentCreated({ ...info, agent }) } catch {}
        }
        this._notifyIfChanged()
      })

      subscribe('agent/status', (payload) => {
        const agent = payload?.agent
        if (!agent) return
        this._handleStatus(agent, payload?.status)
        this._notifyIfChanged()
      })

      subscribe('agent/disposed', (payload) => {
        const agent = payload?.agent
        if (!agent) return
        this._handleDisposed(agent)
        this._notifyIfChanged()
      })

      subscribe('agent/inbox/claimed', (payload) => {
        const agent = payload?.agent
        if (!agent) return
        const sid = readAgentSessionId(agent)
        if (!sid) return
        if (!this._statusBySession.has(sid)) {
          this._trackAgent(agent)
        }
        const turn = Number.isInteger(payload?.turn) && payload.turn > 0
          ? payload.turn
          : ((this._turnBySession.get(sid)?.turn || 0) + 1)
        const msg = payload?.message
        const userMessageId = typeof msg?.id === 'string' && msg.id.trim() ? msg.id.trim() : null
        const messageText = extractMessagePlainText(msg)
        const observedAt = new Date().toISOString()
        this._turnBySession.set(sid, { turn, userMessageId, observedAt })
        if (this._onTurnClaimed) {
          try {
            const st = this._statusBySession.get(sid)
            this._onTurnClaimed({
              sid,
              turn,
              userMessageId,
              messageText,
              cwd: readAgentCwd(agent) || st?.cwd || null,
              title: readAgentTitle(agent) || st?.title || null,
              isSubagent: readAgentIsSubagent(agent) || Boolean(st?.isSubagent),
              parentSessionId: readAgentParentSessionId(agent) || st?.parentSessionId || null,
              observedAt,
              agent,
            })
          } catch {}
        }
      })

      // `agent/pre-step` is a waterfall event: observers MUST always invoke and
      // return `next()`, even on early return or error, or downstream pre-step
      // hooks (runtimeContext, guards, compaction, ACP admission) are silently skipped.
      subscribe('agent/pre-step', (payload, next) => {
        try {
          const agent = payload?.agent
          const sid = agent ? readAgentSessionId(agent) : null
          const turn = Number.isInteger(payload?.turn) && payload.turn > 0 ? payload.turn : null
          if (sid && turn) {
            const prev = this._turnBySession.get(sid)
            if (!prev || turn > prev.turn) {
              this._turnBySession.set(sid, {
                turn,
                userMessageId: prev?.userMessageId || null,
                observedAt: new Date().toISOString(),
              })
            }
          }
        } catch {}
        if (typeof next === 'function') return next()
      })
    }

    const initState = this.getLiveState()
    this._lastLiveSignature = this._buildLiveSignature(initState.runningIds, initState.focusBySession)
    return () => this.dispose()
  }

  _syncFromAgentsList(agents) {
    if (!agents || typeof agents.list !== 'function') return
    try {
      for (const agent of agents.list() ?? []) {
        const sid = readAgentSessionId(agent)
        if (!sid) continue
        const existing = this._statusBySession.get(sid)
        if (!existing) {
          this._trackAgent(agent)
        } else {
          this._agentsBySession.set(sid, agent)
          const title = readAgentTitle(agent) || existing.title
          const cwd = readAgentCwd(agent) || existing.cwd
          if (agent?.status !== undefined && agent.status !== existing.lastAgentPropStatus) {
            const rawStatus = String(agent.status)
            const nextRunning = rawStatus === 'running'
            this._statusBySession.set(sid, {
              ...existing,
              isRunning: nextRunning,
              rawStatus,
              lastAgentPropStatus: agent.status,
              title,
              cwd,
              observedAt: new Date().toISOString(),
            })
          } else if (title !== existing.title || cwd !== existing.cwd) {
            existing.title = title
            existing.cwd = cwd
          }
        }
      }
    } catch {}
  }

  _trackAgent(agent) {
    const sid = readAgentSessionId(agent)
    if (!sid) return null
    this._agentsBySession.set(sid, agent)
    const rawStatus = String(agent?.status ?? 'idle')
    const rec = {
      sessionId: sid,
      isRunning: rawStatus === 'running',
      rawStatus,
      lastAgentPropStatus: agent?.status,
      title: readAgentTitle(agent),
      cwd: readAgentCwd(agent),
      isSubagent: readAgentIsSubagent(agent),
      parentSessionId: readAgentParentSessionId(agent),
      observedAt: new Date().toISOString(),
    }
    this._statusBySession.set(sid, rec)
    return rec
  }

  _handleStatus(agent, status) {
    const sid = readAgentSessionId(agent)
    if (!sid) return
    this._agentsBySession.set(sid, agent)
    const existing = this._statusBySession.get(sid)
    const rawStatus = String(status ?? agent?.status ?? 'idle')
    const nextRunning = rawStatus === 'running'
    this._statusBySession.set(sid, {
      sessionId: sid,
      isRunning: nextRunning,
      rawStatus,
      lastAgentPropStatus: agent?.status,
      title: readAgentTitle(agent) || existing?.title || null,
      cwd: readAgentCwd(agent) || existing?.cwd || null,
      isSubagent: readAgentIsSubagent(agent) || Boolean(existing?.isSubagent),
      parentSessionId: readAgentParentSessionId(agent) || existing?.parentSessionId || null,
      observedAt: new Date().toISOString(),
    })
    // Never wipe persisted spans on idle; legacy ephemeral in-memory focus also stays intact unless cleared,
    // because spinning strictly requires `isRunning && node ∈ openSpan`.
  }

  _handleDisposed(agent) {
    const sid = readAgentSessionId(agent)
    if (!sid) return
    if (this._agentsBySession.get(sid) === agent) {
      this._agentsBySession.delete(sid)
    }
    this._statusBySession.delete(sid)
    this._focusBySession.delete(sid)
  }

  getLiveState() {
    const agents = this._agentsRef || getCtxService(this.ctx, 'agents')
    if (agents) {
      this._agentsRef = agents
      this._syncFromAgentsList(agents)
    }
    const runningIds = []
    const metaBySession = new Map()
    for (const [sid, rec] of this._statusBySession.entries()) {
      if (rec.isRunning) runningIds.push(sid)
      const turnInfo = this._turnBySession.get(sid) || null
      metaBySession.set(sid, {
        sessionId: sid,
        isRunning: Boolean(rec.isRunning),
        title: rec.title || null,
        cwd: rec.cwd || null,
        isSubagent: Boolean(rec.isSubagent),
        parentSessionId: rec.parentSessionId || null,
        ...(turnInfo ? { currentTurn: turnInfo.turn } : {}),
      })
    }
    runningIds.sort()
    const focusBySession = this._serializeFocusMap()
    return {
      runningIds,
      runningSet: new Set(runningIds),
      metaBySession,
      focusBySession,
      activityVersion: this._activityVersion,
    }
  }

  getRunningSessionIds() {
    return this.getLiveState().runningIds
  }

  dispose() {
    for (const fn of this._disposers) {
      try { fn() } catch {}
    }
    this._disposers = []
    this._agentsBySession.clear()
    this._statusBySession.clear()
    this._turnBySession.clear()
    this._focusBySession.clear()
    this._listeners.clear()
    this._started = false
  }
}

/**
 * Compute isomorphic multi-node <-> multi-session bindings for a workspace snapshot.
 *
 * Key invariants:
 * 1. `isActiveTurn` (which drives live spinning orbits in Intent Tree) is TRUE strictly when:
 *    - `session` is currently running AND `node` is in `activeSpanBySession[session]` (or legacy `focusBySessionInput`),
 *      AND `node.status !== 'accepted'`, OR
 *    - `session` is a currently running pending/running `inspector` for `node`.
 *    Zero heuristic `dedicated-worker` or `origin` spinning fallbacks.
 * 2. `bySessionId[sid]` is NEVER truncated when a session is running — Node Tree is the
 *    historical trajectory itself; active-turn bindings are simply prioritized first and tagged
 *    with `isActiveTurn: true`.
 */
export function computeSessionBindings(
  snapshot,
  liveRunningInput = [],
  sessionMetaById = null,
  focusBySessionInput = null,
  activityState = null,
) {
  const runningSet = liveRunningInput instanceof Set
    ? new Set(Array.from(liveRunningInput).filter(Boolean).map(s => String(s).trim()))
    : new Set((Array.isArray(liveRunningInput) ? liveRunningInput : []).filter(Boolean).map(s => String(s).trim()))

  const runningSessionIds = Array.from(runningSet).sort()
  const byNodeId = {}
  const bySessionId = {}

  const lookupMeta = (sid) => {
    if (!sessionMetaById) return null
    if (sessionMetaById instanceof Map) return sessionMetaById.get(sid) || null
    if (typeof sessionMetaById === 'object') return sessionMetaById[sid] || null
    return null
  }

  const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const activeNodeMap = new Map()
  for (const n of activeNodes) {
    if (!n || !n.id || n.archivedReason || n.isRuleRoot || n.status === 'archive_root') continue
    activeNodeMap.set(n.id, n)
  }

  // Merge active spans (from activity.jsonl fold) + legacy focusBySessionInput
  const activeSpanBySession = new Map() // sid -> { nodeIds: Set, claimedNodeIds: Set, touchedNodeIds: Set, explicit: boolean, note: string, startTurn?: number, sources?: string[] }
  const activeSpanByNode = new Map() // nid -> Array<{ sessionId, explicit, claimOnly, note, startTurn }>

  const registerSpanForSession = (rawSid, { nodeIds = [], claimedNodeIds = [], touchedNodeIds = [], explicit = false, note = '', startTurn = null, sources = [] } = {}) => {
    if (!isDispatchableSessionId(rawSid)) return
    const sid = rawSid.trim()
    const validIds = new Set()
    for (const nid of nodeIds) {
      if (typeof nid !== 'string') continue
      const clean = nid.trim()
      const snapNode = activeNodeMap.get(clean)
      if (!snapNode || snapNode.status === 'accepted') continue
      validIds.add(clean)
    }
    if (validIds.size === 0) return

    const claimedSet = new Set((claimedNodeIds || []).map(x => String(x).trim()).filter(Boolean))
    const touchedSet = new Set((touchedNodeIds || []).map(x => String(x).trim()).filter(Boolean))
    let rec = activeSpanBySession.get(sid)
    if (!rec) {
      rec = {
        nodeIds: new Set(),
        claimedNodeIds: new Set(),
        touchedNodeIds: new Set(),
        explicit: false,
        note: '',
        startTurn: startTurn || null,
        sources: new Set(),
      }
      activeSpanBySession.set(sid, rec)
    }
    for (const id of validIds) rec.nodeIds.add(id)
    for (const id of claimedSet) if (validIds.has(id)) rec.claimedNodeIds.add(id)
    for (const id of touchedSet) if (validIds.has(id)) rec.touchedNodeIds.add(id)
    if (explicit) rec.explicit = true
    if (note && !rec.note) rec.note = String(note).trim()
    if (startTurn && !rec.startTurn) rec.startTurn = startTurn
    for (const s of sources || []) rec.sources.add(s)
  }

  const rawActiveSpans = activityState?.activeSpanBySession && typeof activityState.activeSpanBySession === 'object'
    ? activityState.activeSpanBySession
    : null
  if (rawActiveSpans) {
    for (const [sid, span] of Object.entries(rawActiveSpans)) {
      if (!span || !span.open) continue
      const activeIds = Array.isArray(span.activeNodeIds) ? span.activeNodeIds : (Array.isArray(span.nodeIds) ? span.nodeIds : [])
      const claimedIds = Array.isArray(span.claimedNodeIds) ? span.claimedNodeIds : []
      const touchedIds = Array.isArray(span.touchedNodeIds) ? span.touchedNodeIds : []
      registerSpanForSession(sid, {
        nodeIds: activeIds,
        claimedNodeIds: claimedIds,
        touchedNodeIds: touchedIds,
        explicit: claimedIds.length > 0,
        note: span.note || '',
        startTurn: span.startTurn || null,
        sources: span.sources || [],
      })
    }
  }

  const rawFocusMap = focusBySessionInput && typeof focusBySessionInput === 'object'
    ? focusBySessionInput
    : (snapshot?.liveSessions?.focusBySession && typeof snapshot.liveSessions.focusBySession === 'object'
        ? snapshot.liveSessions.focusBySession
        : {})
  for (const [sid, rec] of Object.entries(rawFocusMap)) {
    if (activeSpanBySession.has(sid)) continue
    const rawIds = Array.isArray(rec) ? rec : (Array.isArray(rec?.nodeIds) ? rec.nodeIds : [])
    registerSpanForSession(sid, {
      nodeIds: rawIds,
      claimedNodeIds: rec?.explicit ? rawIds : [],
      touchedNodeIds: rec?.explicit ? [] : rawIds,
      explicit: Boolean(rec?.explicit),
      note: typeof rec?.note === 'string' ? rec.note.trim() : '',
    })
  }

  for (const [sid, rec] of activeSpanBySession.entries()) {
    for (const nid of rec.nodeIds) {
      if (!activeSpanByNode.has(nid)) activeSpanByNode.set(nid, [])
      activeSpanByNode.get(nid).push({
        sessionId: sid,
        explicit: rec.explicit,
        claimOnly: rec.claimedNodeIds.has(nid) && !rec.touchedNodeIds.has(nid),
        note: rec.note,
        startTurn: rec.startTurn,
      })
    }
  }

  // Also index historical sessions that touched/spanned each node via activityState
  const historySessionsByNode = new Map() // nid -> Set<sid>
  if (activityState?.trajectoryByNodeId && typeof activityState.trajectoryByNodeId === 'object') {
    for (const [nid, entries] of Object.entries(activityState.trajectoryByNodeId)) {
      if (!Array.isArray(entries)) continue
      for (const e of entries) {
        if (!isDispatchableSessionId(e?.sid)) continue
        if (!historySessionsByNode.has(nid)) historySessionsByNode.set(nid, new Set())
        historySessionsByNode.get(nid).add(e.sid.trim())
      }
    }
  }

  const allSessionEntries = new Map()

  for (const n of activeNodes) {
    if (!n || !n.id) continue
    if (n.archivedReason || n.isRuleRoot || n.status === 'archive_root') continue

    const seenForNode = new Set()
    const nodeBindings = []

    const addBinding = (rawSid, role, { isActiveTurn = false, explicit = false, claimOnly = false, note = '' } = {}) => {
      if (!isDispatchableSessionId(rawSid)) return false
      const sid = rawSid.trim()
      if (seenForNode.has(sid)) return false
      seenForNode.add(sid)

      const meta = lookupMeta(sid)
      const isRunning = runningSet.has(sid)
      const activeTurn = Boolean(isRunning && isActiveTurn && n.status !== 'accepted')
      const entry = {
        sessionId: sid,
        role,
        isRunning,
        isActiveTurn: activeTurn,
        ...(explicit ? { explicit: true } : {}),
        ...(claimOnly && activeTurn ? { claimOnly: true } : {}),
        ...(note ? { note } : {}),
        ...(meta?.title ? { title: meta.title } : {}),
      }
      nodeBindings.push(entry)

      const sessionItem = {
        nodeId: n.id,
        title: n.title || n.id,
        status: n.status || 'debt',
        role,
        isActiveTurn: activeTurn,
        ...(claimOnly && activeTurn ? { claimOnly: true } : {}),
        ...(note ? { note } : {}),
      }
      if (!allSessionEntries.has(sid)) allSessionEntries.set(sid, [])
      allSessionEntries.get(sid).push(sessionItem)
      return true
    }

    // 0. Open activity span (drives `isActiveTurn: true` ONLY when session is actually running)
    const holderSid = isDispatchableSessionId(n.holder) ? n.holder.trim() : null
    const originSid = isDispatchableSessionId(n.originSession) ? n.originSession.trim() : null
    if (n.status !== 'accepted') {
      const spanList = activeSpanByNode.get(n.id) || []
      for (const sp of spanList) {
        const isRunning = runningSet.has(sp.sessionId)
        const role = sp.sessionId === holderSid
          ? 'holder'
          : (sp.explicit
              ? 'focus'
              : (sp.sessionId === originSid ? 'origin' : (isRunning ? 'focus' : 'span')))
        addBinding(sp.sessionId, role, {
          isActiveTurn: isRunning,
          explicit: sp.explicit,
          claimOnly: sp.claimOnly,
          note: sp.note,
        })
      }
    }

    // 1. Explicit holder session (provenance/ownership; NEVER spins without open span)
    const hasExplicitHolder = addBinding(n.holder, 'holder', {
      isActiveTurn: false,
    }) || Boolean(holderSid && seenForNode.has(holderSid))

    // 2. Active pending/running inspections
    if (Array.isArray(n.inspections)) {
      for (const insp of n.inspections) {
        if (!insp) continue
        if (insp.status === 'pending' || insp.status === 'running') {
          addBinding(insp.inspectorSessionId, 'inspector', { isActiveTurn: true })
        }
      }
    }

    // 3. Historical activity sessions from activity.jsonl / backfill
    const histSids = historySessionsByNode.get(n.id)
    if (histSids) {
      for (const hsid of histSids) {
        addBinding(hsid, 'span', { isActiveTurn: false })
      }
    }

    // 4. Origin session (fallback provenance when active status lacks holder; NEVER spins)
    if (isDispatchableSessionId(n.originSession)) {
      const originSid = n.originSession.trim()
      const activeFallback =
        !hasExplicitHolder &&
        (n.status === 'running' || n.status === 'needs_decision' || n.status === 'correction')
      if (activeFallback) {
        addBinding(originSid, 'origin', { isActiveTurn: false })
      }
    }

    if (nodeBindings.length > 0) {
      byNodeId[n.id] = nodeBindings
    }
  }

  // NEVER truncate `bySessionId[sid]`: keep full historical trajectory, sorting active-turn items first.
  for (const [sid, entries] of allSessionEntries.entries()) {
    entries.sort((a, b) => {
      if (a.isActiveTurn !== b.isActiveTurn) return a.isActiveTurn ? -1 : 1
      return 0
    })
    bySessionId[sid] = entries
  }

  // Serialize running active spans for `focusBySession` backward-compat consumers
  const serializedRunningFocus = {}
  for (const [sid, rec] of activeSpanBySession.entries()) {
    if (!runningSet.has(sid)) continue
    serializedRunningFocus[sid] = {
      nodeIds: Array.from(rec.nodeIds).sort(),
      claimedNodeIds: Array.from(rec.claimedNodeIds).sort(),
      touchedNodeIds: Array.from(rec.touchedNodeIds).sort(),
      explicit: rec.explicit,
      ...(rec.startTurn ? { startTurn: rec.startTurn } : {}),
      ...(rec.note ? { note: rec.note } : {}),
    }
  }

  return {
    byNodeId,
    bySessionId,
    runningSessionIds,
    focusBySession: serializedRunningFocus,
  }
}
