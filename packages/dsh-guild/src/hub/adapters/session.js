import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { GuildHubError, cleanText } from '../store.js'

const SESSION_REF_PREFIX = 'session:'

function getService(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const val = ctx.get(name)
      if (val !== undefined) return val
    } catch {}
  }
  return ctx[name]
}

function sanitizeSessionFileKey(sessionId) {
  const clean = String(sessionId ?? '').trim().replace(/[^a-zA-Z0-9._-]+/g, '_')
  if (!clean || clean === '.' || clean === '..') {
    throw new GuildHubError('INVALID_INPUT', `Invalid sessionId: "${sessionId}"`)
  }
  return clean
}

export function parseSessionRef(ref) {
  const str = String(ref ?? '').trim()
  if (!str.startsWith(SESSION_REF_PREFIX)) return null
  const rest = str.slice(SESSION_REF_PREFIX.length)
  const sepIdx = rest.lastIndexOf(':')
  if (sepIdx <= 0 || sepIdx === rest.length - 1) return null
  return {
    sessionId: rest.slice(0, sepIdx),
    msgId: rest.slice(sepIdx + 1),
  }
}

export function formatSessionRef(sessionId, msgId) {
  return `${SESSION_REF_PREFIX}${sessionId}:${msgId}`
}

function toIsoTime(ts) {
  if (!ts) return null
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }
  if (typeof ts === 'number' && Number.isFinite(ts)) {
    return new Date(ts).toISOString()
  }
  return null
}

function readLiveAgentInfo(ctx) {
  const live = new Map()
  const agents = getService(ctx, 'agents')
  if (agents && typeof agents.list === 'function') {
    try {
      for (const ag of agents.list() ?? []) {
        const sid = ag?.session?.id ?? ag?.session?.header?.id ?? ag?.id
        if (!sid) continue
        const id = String(sid)
        live.set(id, {
          id,
          title: cleanText(ag?.session?.header?.title ?? ag?.session?.title ?? '', { maxLen: 120 }) || id,
          workspace: ag?.session?.header?.cwd || ag?.cwd || null,
          updatedAt: toIsoTime(ag?.session?.header?.updatedAt ?? ag?.updatedAt) || new Date().toISOString(),
          isActive: true,
          state: ag?.status ? String(ag.status) : 'idle',
        })
      }
    } catch {}
  }

  const sessions = getService(ctx, 'sessions')
  if (sessions && typeof sessions.list === 'function') {
    try {
      for (const s of sessions.list() ?? []) {
        const sid = s?.id ?? s?.header?.id
        if (!sid) continue
        const id = String(sid)
        if (!live.has(id)) {
          live.set(id, {
            id,
            title: cleanText(s?.header?.title ?? s?.title ?? '', { maxLen: 120 }) || id,
            workspace: s?.header?.cwd || s?.cwd || null,
            updatedAt: toIsoTime(s?.header?.updatedAt ?? s?.updatedAt ?? s?.header?.createdAt) || null,
            isActive: false,
            state: 'unloaded',
          })
        }
      }
    } catch {}
  }

  return live
}

/**
 * Fast, non-decompressing scan of `<dshHome>/storages/session_projcache/sessions/*.json`.
 * NEVER reads or decompresses `.jsonl.zstd` session logs.
 */
async function scanProjcacheSessions(projcacheDir, maxSessions = 50) {
  if (!projcacheDir || !fs.existsSync(projcacheDir)) return []
  let names
  try {
    names = await fsp.readdir(projcacheDir)
  } catch {
    return []
  }

  const jsonFiles = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const fullPath = path.join(projcacheDir, name)
    try {
      const st = await fsp.stat(fullPath)
      if (st.isFile()) {
        jsonFiles.push({ name, fullPath, mtimeMs: st.mtimeMs })
      }
    } catch {}
  }

  // Sort by mtime descending BEFORE reading JSON so scanning stays millisecond-fast even with thousands of sessions.
  jsonFiles.sort((a, b) => b.mtimeMs - a.mtimeMs)
  const topFiles = jsonFiles.slice(0, maxSessions)

  const results = []
  await Promise.all(topFiles.map(async (f) => {
    try {
      const raw = await fsp.readFile(f.fullPath, 'utf8')
      const parsed = JSON.parse(raw)
      const rec = parsed?.record || parsed || {}
      const identity = rec.identity || {}
      const rows = rec.rows || {}

      const rawId = rec.id || identity.sessionId || f.name.slice(0, -'.json'.length)
      const id = String(rawId)
      const titleVal = rows?.title?.val
        || rows?.titleInput?.val?.first?.text
        || rows?.turnOutline?.val?.turns?.[0]?.prompt
        || id
      const workspace = rows?.workingDirectory?.val || identity.cwd || null
      const lastTs = rows?.sessionListMetadata?.val?.lastPromptAt
        || identity.updatedAt
        || identity.createdAt
        || f.mtimeMs

      results.push({
        id,
        title: cleanText(titleVal, { maxLen: 100 }) || id,
        workspace: workspace ? String(workspace) : null,
        updatedAt: toIsoTime(lastTs) || new Date(f.mtimeMs).toISOString(),
        isActive: false,
      })
    } catch {
      // Ignore malformed cache entry.
    }
  }))

  return results
}

function matchLiveSession(liveMap, id) {
  if (liveMap.has(id)) return liveMap.get(id)
  if (id.startsWith('session-')) {
    const bare = id.slice('session-'.length)
    if (liveMap.has(bare)) return liveMap.get(bare)
  } else if (liveMap.has(`session-${id}`)) {
    return liveMap.get(`session-${id}`)
  }
  return null
}

/**
 * Dual-role adapter for DSH sessions:
 * - Source/index: exposes recent & active sessions via live memory + `session_projcache/sessions/*.json` (zero `.jsonl.zstd` decompression).
 * - Sink: non-intrusively appends queued envelopes to `<hubDir>/session-inbox/<sessionId>.jsonl` without interrupting running turns or mutating DSH internal logs.
 * - Peek: inspects queue delivery status + live session activity read-only.
 */
export function createSessionAdapter({ ctx = null, dshHome, hubDir, config = {} } = {}) {
  const sessionInboxDir = path.join(hubDir, 'session-inbox')
  const projcacheDir = config?.sessionProjcacheDir
    ? path.resolve(config.sessionProjcacheDir)
    : path.join(dshHome, 'storages', 'session_projcache', 'sessions')
  const maxSessions = Number.isFinite(Number(config?.maxIndexedSessions))
    ? Math.max(1, Number(config.maxIndexedSessions))
    : 50

  return {
    id: 'session',
    label: '会话待收队列',
    roles: ['source', 'sink'],
    summary: '只读索引活跃与近期会话（读 projcache 零解压），投递时非侵入追加到 session-inbox/<sessionId>.jsonl，绝不打断正在运行的回合',
    refPrefixes: [SESSION_REF_PREFIX],

    async index() {
      const liveMap = readLiveAgentInfo(ctx)
      const cached = await scanProjcacheSessions(projcacheDir, maxSessions)
      const merged = new Map()

      for (const item of liveMap.values()) {
        merged.set(item.id, {
          id: item.id,
          title: item.title,
          workspace: item.workspace,
          updatedAt: item.updatedAt,
          isActive: Boolean(item.isActive),
        })
      }

      for (const item of cached) {
        const liveHit = matchLiveSession(liveMap, item.id)
        if (liveHit) {
          const existing = merged.get(liveHit.id)
          if (existing) {
            if (!existing.title || existing.title === existing.id) existing.title = item.title
            if (!existing.workspace) existing.workspace = item.workspace
          }
          continue
        }
        if (!merged.has(item.id)) {
          merged.set(item.id, item)
        }
      }

      const sessions = Array.from(merged.values())
        .sort((a, b) => {
          if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
          return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
        })
        .slice(0, maxSessions)

      const queryItems = sessions.map(s => ({
        domain: 'session',
        source: 'session',
        kind: s.isActive ? 'active_session' : 'session',
        id: s.id,
        sessionId: s.id,
        title: s.title,
        snippet: cleanText([s.workspace, s.isActive ? '运行中/已加载' : '近期会话'].filter(Boolean).join(' · '), { maxLen: 200 }),
        workspace: s.workspace,
        status: s.isActive ? 'active' : 'cached',
        ref: `${SESSION_REF_PREFIX}${s.id}:latest`,
        updatedAt: s.updatedAt,
      }))

      return { sessions, queryItems }
    },

    async route({ entry, target, mode = 'inbox', note = '', actor = 'guild-hub' }) {
      const sessionId = cleanText(target, { maxLen: 160 })
      if (!sessionId) {
        throw new GuildHubError('INVALID_INPUT', 'session sink requires a target sessionId')
      }
      const safeKey = sanitizeSessionFileKey(sessionId)
      const queuePath = path.join(sessionInboxDir, `${safeKey}.jsonl`)
      await fsp.mkdir(sessionInboxDir, { recursive: true })

      const msgId = `MSG-${randomUUID().slice(0, 8)}`
      const deliveredAt = new Date().toISOString()
      const envelope = {
        msgId,
        sessionId,
        deliveredAt,
        mode: cleanText(mode || 'inbox', { maxLen: 32 }),
        actor: cleanText(actor, { maxLen: 128 }),
        hubEntryId: entry.id,
        title: entry.title,
        summary: entry.summary,
        userQuote: entry.userQuote,
        note: cleanText(note, { maxLen: 400 }),
        sourceKind: entry.sourceKind,
        originSession: entry.originSession,
        originCwd: entry.originCwd,
        originPath: entry.originPath,
        read: false,
      }

      await fsp.appendFile(queuePath, `${JSON.stringify(envelope)}\n`, 'utf8')
      return {
        ref: formatSessionRef(sessionId, msgId),
        target: sessionId,
        mode: envelope.mode,
        msgId,
        queuePath,
      }
    },

    async peek(ref) {
      const parsed = parseSessionRef(ref)
      if (!parsed) {
        return { ok: false, ref: String(ref ?? ''), exists: false, reason: 'invalid_ref' }
      }
      const { sessionId, msgId } = parsed
      const liveMap = readLiveAgentInfo(ctx)
      const liveHit = matchLiveSession(liveMap, sessionId)

      let queuePath
      try {
        queuePath = path.join(sessionInboxDir, `${sanitizeSessionFileKey(sessionId)}.jsonl`)
      } catch {
        return { ok: false, ref, exists: false, reason: 'invalid_session_id' }
      }

      let delivered = false
      let read = false
      let deliveredAt = null
      let queueLength = 0

      if (fs.existsSync(queuePath)) {
        try {
          const raw = await fsp.readFile(queuePath, 'utf8')
          for (const line of raw.split('\n')) {
            const trimmed = line.trim()
            if (!trimmed) continue
            try {
              const rec = JSON.parse(trimmed)
              queueLength += 1
              if (rec.msgId === msgId) {
                delivered = true
                read = Boolean(rec.read)
                deliveredAt = rec.deliveredAt || null
              }
            } catch {}
          }
        } catch {}
      }

      const deliveryStatus = delivered ? (read ? 'read' : 'queued') : 'missing'
      return {
        ok: true,
        ref,
        exists: delivered,
        status: deliveryStatus === 'read' ? 'completed' : deliveryStatus === 'queued' ? (liveHit?.isActive ? 'active' : 'queued') : 'missing',
        summary: delivered
          ? `${read ? '已读' : '已入待收队列'} · ${liveHit?.isActive ? `会话${liveHit.state}` : '会话未加载'} (队列 ${queueLength} 条)`
          : '待收消息不存在',
        sessionId,
        msgId,
        deliveryStatus,
        deliveredAt,
        queueLength,
        isActive: Boolean(liveHit?.isActive),
        sessionState: liveHit?.state || 'unloaded',
      }
    },
  }
}
