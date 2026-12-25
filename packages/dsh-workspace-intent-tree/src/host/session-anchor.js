/**
 * Read-only session position & user-quote anchor resolver for @local/dsh-workspace-intent-tree.
 *
 * Locates a session's V4 JSONL (or `.zstd`) event log under `$DSH_HOME/sessions/` and resolves:
 * 1. Exact creation anchor (`originAnchor`: `{ sessionId, turn, step, seq, callId, role, timestamp }`)
 * 2. Exact user-quote anchor (`userQuoteAnchor`: `{ sessionId, turn, step, seq, role: 'user', excerpt, timestamp }`)
 *
 * Strictly read-only, bounded LRU cache keyed by file mtime+size, never throws on missing/corrupt logs.
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { normalizeSessionAnchor } from '../schema.js'

const MAX_CACHE_ENTRIES = 24
const MAX_DECOMPRESSED_BYTES = 32 * 1024 * 1024

// LRU cache: sessionKey -> { filePath, mtimeMs, size, parsed }
const sessionCache = new Map()
// File lookup cache: dshHome::sessionId -> { filePath, checkedAt }
const filePathCache = new Map()
const FILE_PATH_TTL_MS = 15_000

function isSafeSessionId(sessionId) {
  if (typeof sessionId !== 'string') return false
  const s = sessionId.trim()
  if (!s || s.length > 120) return false
  if (s === 'agent' || s === 'user' || s === 'boss' || s === 'ledger') return false
  if (s.includes('/') || s.includes('\\') || s.includes('..')) return false
  return true
}

function findSessionLogFile(dshHome, sessionId) {
  if (!dshHome || !isSafeSessionId(sessionId)) return null
  const cacheKey = `${dshHome}::${sessionId}`
  const now = Date.now()
  const hit = filePathCache.get(cacheKey)
  if (hit && now - hit.checkedAt < FILE_PATH_TTL_MS) {
    if (!hit.filePath || fs.existsSync(hit.filePath)) {
      return hit.filePath
    }
  }

  const sessionsRoot = path.join(dshHome, 'sessions')
  let found = null
  try {
    if (!fs.existsSync(sessionsRoot)) {
      filePathCache.set(cacheKey, { filePath: null, checkedAt: now })
      return null
    }
    // Check direct `<sessionsRoot>/<sessionId>/...` first, then `<sessionsRoot>/<workspaceBucket>/<sessionId>/...`
    const candidates = [path.join(sessionsRoot, sessionId)]
    const buckets = fs.readdirSync(sessionsRoot, { withFileTypes: true })
    for (const ent of buckets) {
      if (ent.isDirectory() && ent.name !== sessionId) {
        candidates.push(path.join(sessionsRoot, ent.name, sessionId))
      }
    }
    for (const dir of candidates) {
      for (const fname of ['session.v4.jsonl', 'session.v4.jsonl.zstd']) {
        const fp = path.join(dir, fname)
        try {
          if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
            found = fp
            break
          }
        } catch {}
      }
      if (found) break
    }
  } catch {
    found = null
  }

  if (filePathCache.size > 200) filePathCache.clear()
  filePathCache.set(cacheKey, { filePath: found, checkedAt: now })
  return found
}

function readLogText(filePath) {
  if (filePath.endsWith('.zstd')) {
    const raw = fs.readFileSync(filePath)
    if (typeof zlib.zstdDecompressSync === 'function') {
      const buf = zlib.zstdDecompressSync(raw)
      return buf.length > MAX_DECOMPRESSED_BYTES
        ? buf.subarray(0, MAX_DECOMPRESSED_BYTES).toString('utf8')
        : buf.toString('utf8')
    }
    return execFileSync('zstd', ['-dc', filePath], {
      maxBuffer: MAX_DECOMPRESSED_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString('utf8')
  }
  const stat = fs.statSync(filePath)
  if (stat.size > MAX_DECOMPRESSED_BYTES) {
    const fd = fs.openSync(filePath, 'r')
    try {
      const buf = Buffer.alloc(MAX_DECOMPRESSED_BYTES)
      const n = fs.readSync(fd, buf, 0, MAX_DECOMPRESSED_BYTES, 0)
      return buf.subarray(0, n).toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  }
  return fs.readFileSync(filePath, 'utf8')
}

export function extractCleanUserText(message) {
  if (!message || typeof message !== 'object') return ''
  const parts = []
  const content = message.content
  if (typeof content === 'string') {
    parts.push(content)
  } else if (Array.isArray(content)) {
    for (const block of content) {
      if (typeof block === 'string') {
        parts.push(block)
      } else if (block && typeof block === 'object' && typeof block.text === 'string') {
        parts.push(block.text)
      }
    }
  }
  let text = parts.join('\n')
  if (!text) return ''
  // Strip injected system-reminder / DSH projection boilerplate so human quotes match cleanly
  text = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
  text = text.replace(/Time sampled while preparing turn \d+[\s\S]*?Elapsed since the preceding model-visible message:[^\n]*/gi, ' ')
  if (text.includes('Current DSH tools connection:') && text.includes('斗图规则:')) {
    const after = text.split('斗图规则:').pop() || ''
    const lines = after.split('\n')
    const idx = lines.findIndex(l => l.trim() === '' || (!l.trim().startsWith('-') && !l.includes('发图')))
    if (idx > 0) text = lines.slice(idx).join('\n')
  }
  if (text.includes('skill-catalog: current replacement snapshot is already present in this request.')) {
    text = text.split('skill-catalog: current replacement snapshot is already present in this request.').pop() || ''
  }
  return text.replace(/\s+/g, ' ').trim()
}

export function normalizeForQuoteMatch(text) {
  if (typeof text !== 'string') return ''
  return text
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[「」『』“”"'`《》<>（）()【】\[\]，。！？、；：,.!?;:·—–\-|/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function toIsoTime(rawTime) {
  if (typeof rawTime === 'number' && Number.isFinite(rawTime) && rawTime > 0) {
    try {
      return new Date(rawTime).toISOString()
    } catch {
      return null
    }
  }
  if (typeof rawTime === 'string' && rawTime.trim()) return rawTime.trim()
  return null
}

function parseSessionIndex(text) {
  const userMessages = []
  const toolCallsById = new Map()
  const steps = []
  const turnMap = new Map()
  let header = null
  let currentTurn = 0
  let currentStep = 0
  let latestEvent = null

  const ensureTurnRec = (turnNum) => {
    if (!Number.isInteger(turnNum) || turnNum <= 0) return null
    let rec = turnMap.get(turnNum)
    if (!rec) {
      rec = {
        turn: turnNum,
        startMs: 0,
        endMs: 0,
        startedAt: null,
        endedAt: null,
        userMessageId: null,
        userText: '',
        rawUserText: '',
      }
      turnMap.set(turnNum, rec)
    }
    return rec
  }

  const bumpTurnTime = (rec, timeMs, iso) => {
    if (!rec) return
    if (timeMs > 0) {
      if (!rec.startMs || timeMs < rec.startMs) {
        rec.startMs = timeMs
        if (iso) rec.startedAt = iso
      }
      if (timeMs > rec.endMs) {
        rec.endMs = timeMs
        if (iso) rec.endedAt = iso
      }
    }
  }

  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || !line.trim()) continue
    let ev
    try {
      ev = JSON.parse(line)
    } catch {
      continue
    }
    if (!ev || typeof ev !== 'object') continue
    if (i === 0 && (ev.type === 'session/header' || ev.id || ev.cwd)) {
      header = ev
    }
    const t = ev.type
    const d = (ev.data && typeof ev.data === 'object')
      ? ev.data
      : (ev.payload && typeof ev.payload === 'object' ? ev.payload : {})
    const seq = typeof ev.seq === 'number' ? ev.seq : i
    const timeMs = typeof ev.time === 'number'
      ? ev.time
      : (typeof ev.time === 'string' && ev.time.trim() ? (Date.parse(ev.time) || 0) : 0)
    const iso = toIsoTime(ev.time)

    const evTurn = Number.isInteger(d.turn) && d.turn > 0
      ? d.turn
      : (Number.isInteger(ev.turn) && ev.turn > 0 ? ev.turn : 0)
    const evStep = Number.isInteger(d.step) && d.step > 0
      ? d.step
      : (Number.isInteger(ev.step) && ev.step > 0 ? ev.step : 0)

    if (evTurn > 0) currentTurn = evTurn
    if (evStep > 0) currentStep = evStep

    if (currentTurn > 0) {
      bumpTurnTime(ensureTurnRec(currentTurn), timeMs, iso)
    }

    if (t === 'session' || t === 'session/header') {
      header = { ...(header || {}), ...d, ...ev }
    } else if (t === 'subagent/descriptor') {
      header = {
        ...(header || {}),
        isSubagent: true,
        ...(typeof d.label === 'string' && d.label.trim() ? { label: d.label.trim() } : {}),
      }
    } else if (t === 'turn/start' || t === 'step/start') {
      const rec = {
        turn: evTurn || (currentTurn || undefined),
        step: evStep || (currentStep || undefined),
        seq,
        timeMs,
        timestamp: iso,
        role: 'assistant',
      }
      if (rec.turn) bumpTurnTime(ensureTurnRec(rec.turn), timeMs, iso)
      steps.push(rec)
      latestEvent = rec
    } else if (t === 'user/message' || t === 'message/user') {
      const msgObj = d.message && typeof d.message === 'object' ? d.message : d
      const rawTextParts = []
      if (typeof msgObj.content === 'string') rawTextParts.push(msgObj.content)
      else if (Array.isArray(msgObj.content)) {
        for (const blk of msgObj.content) {
          if (typeof blk === 'string') rawTextParts.push(blk)
          else if (blk && typeof blk === 'object' && typeof blk.text === 'string') rawTextParts.push(blk.text)
        }
      }
      const rawText = rawTextParts.join('\n').trim()
      const clean = extractCleanUserText(msgObj)
      const norm = normalizeForQuoteMatch(clean)
      const turn = evTurn || (currentTurn || undefined)
      const step = evStep || (currentStep || undefined)
      const messageId = typeof msgObj.id === 'string' && msgObj.id.trim()
        ? msgObj.id.trim()
        : (typeof d.id === 'string' && d.id.trim() ? d.id.trim() : undefined)
      if (turn) {
        const trec = ensureTurnRec(turn)
        bumpTurnTime(trec, timeMs, iso)
        if (messageId) trec.userMessageId = messageId
        if (clean) {
          trec.userText = trec.userText
            ? `${trec.userText}\n${clean}`.slice(0, 800)
            : clean.slice(0, 800)
        }
        if (rawText) {
          trec.rawUserText = trec.rawUserText
            ? `${trec.rawUserText}\n${rawText}`.slice(0, 1000)
            : rawText.slice(0, 1000)
        }
      }
      if (clean && norm.length >= 2) {
        const rec = {
          turn,
          step,
          seq,
          messageId,
          timeMs,
          timestamp: iso,
          role: 'user',
          text: clean,
          norm,
          excerpt: clean.slice(0, 120),
        }
        userMessages.push(rec)
        latestEvent = rec
      }
    } else if (t === 'tool/call') {
      const cid = typeof d.callId === 'string' ? d.callId.trim() : ''
      const rec = {
        turn: evTurn || (currentTurn || undefined),
        step: evStep || (currentStep || undefined),
        seq,
        callId: cid || undefined,
        timeMs,
        timestamp: iso,
        role: 'tool',
        toolName: typeof d.name === 'string' ? d.name : '',
      }
      if (cid) toolCallsById.set(cid, rec)
      steps.push(rec)
      latestEvent = rec
    } else if (t === 'assistant/message' || t === 'message/assistant') {
      const msgObj = d.message && typeof d.message === 'object' ? d.message : d
      const messageId = typeof msgObj.id === 'string' && msgObj.id.trim()
        ? msgObj.id.trim()
        : (typeof d.id === 'string' && d.id.trim() ? d.id.trim() : undefined)
      const rec = {
        turn: evTurn || (currentTurn || undefined),
        step: evStep || (currentStep || undefined),
        seq,
        messageId,
        timeMs,
        timestamp: iso,
        role: 'assistant',
      }
      if (Array.isArray(msgObj.content)) {
        for (const blk of msgObj.content) {
          if (blk && typeof blk === 'object' && (blk.type === 'tool-call' || blk.type === 'tool_use')) {
            const cid = typeof blk.callId === 'string'
              ? blk.callId.trim()
              : (typeof blk.id === 'string' ? blk.id.trim() : '')
            if (cid) {
              toolCallsById.set(cid, {
                turn: rec.turn,
                step: rec.step,
                seq,
                callId: cid,
                messageId,
                timeMs,
                timestamp: iso,
                role: 'tool',
                toolName: typeof blk.name === 'string' ? blk.name : '',
              })
            }
          }
        }
      }
      steps.push(rec)
      latestEvent = rec
    }
  }

  const turns = Array.from(turnMap.values()).sort((a, b) => a.turn - b.turn)
  return {
    header,
    turns,
    userMessages,
    toolCallsById,
    steps,
    latestEvent,
  }
}

function loadSessionIndex(dshHome, sessionId) {
  const filePath = findSessionLogFile(dshHome, sessionId)
  if (!filePath) return null
  try {
    const st = fs.statSync(filePath)
    const cached = sessionCache.get(filePath)
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      // refresh LRU position
      sessionCache.delete(filePath)
      sessionCache.set(filePath, cached)
      return cached.parsed
    }
    const text = readLogText(filePath)
    const parsed = parseSessionIndex(text)
    sessionCache.set(filePath, { filePath, mtimeMs: st.mtimeMs, size: st.size, parsed })
    while (sessionCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = sessionCache.keys().next().value
      sessionCache.delete(oldestKey)
    }
    return parsed
  } catch {
    return null
  }
}

function scoreQuoteMatch(quoteNorm, msgNorm) {
  if (!quoteNorm || !msgNorm) return 0
  if (quoteNorm === msgNorm) return 1000
  if (msgNorm.includes(quoteNorm)) {
    return 800 + Math.min(180, quoteNorm.length)
  }
  if (quoteNorm.length >= 10 && quoteNorm.includes(msgNorm) && msgNorm.length >= 6) {
    return 700 + Math.min(180, msgNorm.length)
  }
  // Check leading/sliding substring chunks (handles truncated quotes with `…` or paraphrased tails)
  const cleanProbe = quoteNorm.replace(/…+$/g, '').trim()
  if (cleanProbe.length >= 8) {
    const head = cleanProbe.slice(0, Math.min(28, cleanProbe.length))
    if (msgNorm.includes(head)) return 620 + head.length
    const midStart = Math.floor(cleanProbe.length / 3)
    const mid = cleanProbe.slice(midStart, midStart + Math.min(24, cleanProbe.length - midStart))
    if (mid.length >= 8 && msgNorm.includes(mid)) return 560 + mid.length
  }
  // Bigram overlap for CJK & word overlap for Latin
  const qCompact = cleanProbe.replace(/\s+/g, '')
  const mCompact = msgNorm.replace(/\s+/g, '')
  if (qCompact.length < 4 || mCompact.length < 4) return 0
  const grams = new Set()
  for (let i = 0; i < qCompact.length - 1; i++) {
    grams.add(qCompact.slice(i, i + 2))
  }
  if (grams.size === 0) return 0
  let hits = 0
  for (const g of grams) {
    if (mCompact.includes(g)) hits++
  }
  const ratio = hits / grams.size
  if (ratio >= 0.45 && hits >= 3) {
    return Math.round(ratio * 500) + Math.min(60, hits)
  }
  return 0
}

export function resolveCreationAnchor({ dshHome, sessionId, callId = null, createdAt = null } = {}) {
  if (!isSafeSessionId(sessionId)) return null
  const sid = sessionId.trim()
  const idx = loadSessionIndex(dshHome, sid)
  if (!idx) {
    return normalizeSessionAnchor({
      sessionId: sid,
      callId: callId || undefined,
      role: callId ? 'tool' : 'assistant',
      timestamp: toIsoTime(createdAt) || undefined,
    })
  }

  // 1. Exact tool call match
  if (callId && typeof callId === 'string' && idx.toolCallsById.has(callId.trim())) {
    const hit = idx.toolCallsById.get(callId.trim())
    return normalizeSessionAnchor({
      sessionId: sid,
      turn: hit.turn,
      step: hit.step,
      seq: hit.seq,
      callId: hit.callId,
      messageId: hit.messageId,
      role: 'tool',
      timestamp: hit.timestamp || toIsoTime(createdAt) || undefined,
    })
  }

  // 2. If createdAt is given (e.g., historical node lookup), find nearest step/event by timestamp
  const targetMs = typeof createdAt === 'number'
    ? createdAt
    : (typeof createdAt === 'string' && createdAt.trim() ? Date.parse(createdAt) : NaN)
  if (Number.isFinite(targetMs) && targetMs > 0 && idx.steps.length > 0) {
    let best = null
    let bestDiff = Infinity
    for (const s of idx.steps) {
      if (!s.timeMs) continue
      const diff = Math.abs(s.timeMs - targetMs)
      if (diff < bestDiff) {
        bestDiff = diff
        best = s
      }
    }
    if (best && bestDiff <= 15 * 60 * 1000) {
      return normalizeSessionAnchor({
        sessionId: sid,
        turn: best.turn,
        step: best.step,
        seq: best.seq,
        callId: best.callId || (callId || undefined),
        messageId: best.messageId,
        role: best.role || 'assistant',
        timestamp: best.timestamp || toIsoTime(createdAt) || undefined,
      })
    }
  }

  // 3. Live creation fallback: latest turn/step in session
  const latest = idx.latestEvent || idx.steps[idx.steps.length - 1] || null
  if (latest) {
    return normalizeSessionAnchor({
      sessionId: sid,
      turn: latest.turn,
      step: latest.step,
      seq: latest.seq,
      callId: callId || latest.callId || undefined,
      messageId: latest.messageId,
      role: callId ? 'tool' : (latest.role || 'assistant'),
      timestamp: latest.timestamp || toIsoTime(createdAt) || undefined,
    })
  }

  return normalizeSessionAnchor({
    sessionId: sid,
    callId: callId || undefined,
    role: callId ? 'tool' : 'assistant',
    timestamp: toIsoTime(createdAt) || undefined,
  })
}

export function resolveQuoteAnchor({ dshHome, sessionId, quote, createdAt = null, fallbackLatest = false } = {}) {
  if (!isSafeSessionId(sessionId)) return null
  const sid = sessionId.trim()
  const cleanQuote = typeof quote === 'string' ? quote.trim() : ''
  if (!cleanQuote) return null

  const idx = loadSessionIndex(dshHome, sid)
  if (!idx || idx.userMessages.length === 0) {
    return normalizeSessionAnchor({
      sessionId: sid,
      role: 'user',
      excerpt: cleanQuote.slice(0, 120),
    })
  }

  // If quote is composite (`a｜b｜c`), match against the first meaningful segment if full string doesn't directly match
  const segments = cleanQuote.split(/[｜|]/).map(s => s.trim()).filter(s => s.length >= 4)
  const probes = [cleanQuote, ...segments]

  let bestMsg = null
  let bestScore = 0
  for (const probe of probes) {
    const qNorm = normalizeForQuoteMatch(probe)
    if (!qNorm) continue
    for (let i = 0; i < idx.userMessages.length; i++) {
      const m = idx.userMessages[i]
      const sc = scoreQuoteMatch(qNorm, m.norm)
      // Prefer higher score; on tie prefer newer message (higher index)
      if (sc > bestScore || (sc === bestScore && sc > 0 && bestMsg && m.seq > bestMsg.seq)) {
        bestScore = sc
        bestMsg = m
      }
    }
    if (bestScore >= 700) break
  }

  if (bestMsg && bestScore >= 240) {
    return normalizeSessionAnchor({
      sessionId: sid,
      turn: bestMsg.turn,
      step: bestMsg.step,
      seq: bestMsg.seq,
      messageId: bestMsg.messageId,
      role: 'user',
      excerpt: (segments[0] || cleanQuote).slice(0, 120),
      timestamp: bestMsg.timestamp || undefined,
    })
  }

  // Secondary fallback: if createdAt is provided, pick the closest user message at or shortly before createdAt
  const targetMs = typeof createdAt === 'number'
    ? createdAt
    : (typeof createdAt === 'string' && createdAt.trim() ? Date.parse(createdAt) : NaN)
  if (Number.isFinite(targetMs) && targetMs > 0) {
    let beforeMsg = null
    for (let i = idx.userMessages.length - 1; i >= 0; i--) {
      const m = idx.userMessages[i]
      if (m.timeMs && m.timeMs <= targetMs + 60_000) {
        beforeMsg = m
        break
      }
    }
    if (beforeMsg) {
      return normalizeSessionAnchor({
        sessionId: sid,
        turn: beforeMsg.turn,
        step: beforeMsg.step,
        seq: beforeMsg.seq,
        role: 'user',
        excerpt: cleanQuote.slice(0, 120),
        timestamp: beforeMsg.timestamp || undefined,
      })
    }
  }

  // Live-creation fallback: attach latest user message's turn only when explicitly requested
  if (fallbackLatest) {
    const latestUser = idx.userMessages[idx.userMessages.length - 1]
    return normalizeSessionAnchor({
      sessionId: sid,
      turn: latestUser?.turn,
      step: latestUser?.step,
      seq: latestUser?.seq,
      role: 'user',
      excerpt: cleanQuote.slice(0, 120),
      timestamp: latestUser?.timestamp || undefined,
    })
  }

  return normalizeSessionAnchor({
    sessionId: sid,
    role: 'user',
    excerpt: cleanQuote.slice(0, 120),
  })
}

export function resolveAnchorLookup({ dshHome, sessionId, quote = '', callId = null, createdAt = null, role = '' } = {}) {
  if (!isSafeSessionId(sessionId)) return null
  const wantQuote = (role === 'user' || (typeof quote === 'string' && quote.trim().length > 0)) && role !== 'tool'
  if (wantQuote && typeof quote === 'string' && quote.trim()) {
    return resolveQuoteAnchor({ dshHome, sessionId, quote, createdAt, fallbackLatest: false })
  }
  return resolveCreationAnchor({ dshHome, sessionId, callId, createdAt })
}

export function readSessionTurnsSummary({ dshHome, sessionId } = {}) {
  if (!isSafeSessionId(sessionId)) return null
  const sid = sessionId.trim()
  const idx = loadSessionIndex(dshHome, sid)
  if (!idx) return null
  const hdr = idx.header && typeof idx.header === 'object' ? idx.header : {}
  const title = typeof hdr.title === 'string' && hdr.title.trim()
    ? hdr.title.trim()
    : (typeof hdr.label === 'string' && hdr.label.trim()
        ? hdr.label.trim()
        : (typeof hdr.name === 'string' && hdr.name.trim() ? hdr.name.trim() : ''))
  const parentSessionId = typeof hdr.parentSessionId === 'string' && hdr.parentSessionId.trim()
    ? hdr.parentSessionId.trim()
    : (typeof hdr.parentSession === 'string' && hdr.parentSession.trim()
        ? hdr.parentSession.trim()
        : (typeof hdr.parentId === 'string' && hdr.parentId.trim() ? hdr.parentId.trim() : ''))
  const cwd = typeof hdr.cwd === 'string' ? hdr.cwd.trim() : ''
  return {
    sessionId: sid,
    title: title || null,
    parentSessionId: parentSessionId || null,
    isSubagent: Boolean(
      parentSessionId ||
      hdr.origin === 'subagent' ||
      hdr.role === 'subagent' ||
      hdr.isSubagent ||
      (Number(hdr.delegationDepth) > 0),
    ),
    cwd: cwd || null,
    turns: idx.turns || [],
  }
}

export function clearSessionAnchorCache() {
  sessionCache.clear()
  filePathCache.clear()
}
