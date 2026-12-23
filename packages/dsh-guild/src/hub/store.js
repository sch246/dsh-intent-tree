import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

export const HUB_SCHEMA_VERSION = 1
export const DEFAULT_DORMANT_AFTER_DAYS = 7
export const VALID_HUB_STATUSES = Object.freeze(['inbox', 'routed', 'dormant', 'dismissed'])
export const VALID_MANUAL_STATUSES = Object.freeze(['inbox', 'dormant', 'dismissed'])

export class GuildHubError extends Error {
  constructor(code, message, details = null) {
    super(message)
    this.name = 'GuildHubError'
    this.code = code
    if (details !== null && details !== undefined) {
      this.details = details
    }
  }
}

export function cleanText(value, { maxLen = 2000, fallback = '' } = {}) {
  if (value === null || value === undefined) return fallback
  const str = String(value).replace(/\r\n/g, '\n').trim()
  if (!str) return fallback
  if (str.length <= maxLen) return str
  return `${str.slice(0, Math.max(1, maxLen - 1))}…`
}

export function deriveTitle(title, text, maxLen = 72) {
  const explicit = cleanText(title, { maxLen })
  if (explicit) return explicit
  const firstLine = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(l => l.replace(/^[-*#>\s]+/, '').trim())
    .find(Boolean) || ''
  return cleanText(firstLine || '未命名条目', { maxLen })
}

function makeHubEntryId() {
  return `HUB-${randomUUID().slice(0, 8)}`
}

function makeEventId() {
  return `HEV-${randomUUID().slice(0, 10)}`
}

async function atomicWriteJson(filePath, data) {
  await fsp.mkdir(path.dirname(filePath), { recursive: true })
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`
  await fsp.writeFile(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  await fsp.rename(tmpPath, filePath)
}

function parseJsonlEvents(raw) {
  const events = []
  if (!raw || !raw.trim()) return events
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && parsed.type) {
        events.push(parsed)
      }
    } catch {
      // Ignore torn/partial trailing line to stay resilient across crashes.
    }
  }
  return events
}

/**
 * Compute effective entry status with anti-Inbox-Zero natural decay:
 * - Explicitly dismissed or routed entries keep their status.
 * - Manually dormant entries stay dormant.
 * - Unrouted inbox entries untouched for >= dormantAfterDays naturally fold into `dormant`.
 */
export function computeEffectiveStatus(entry, { nowMs = Date.now(), dormantAfterDays = DEFAULT_DORMANT_AFTER_DAYS } = {}) {
  if (!entry) return 'inbox'
  if (entry.status === 'dismissed' || entry.status === 'routed' || entry.status === 'dormant') {
    return entry.status
  }
  const days = Number(dormantAfterDays)
  if (!Number.isFinite(days) || days <= 0) return 'inbox'
  const refTime = Date.parse(entry.updatedAt || entry.createdAt || '')
  if (!Number.isFinite(refTime)) return 'inbox'
  const ageMs = nowMs - refTime
  if (ageMs >= days * 24 * 60 * 60 * 1000) {
    return 'dormant'
  }
  return 'inbox'
}

export function replayHubEvents(events, { nowMs = Date.now(), dormantAfterDays = DEFAULT_DORMANT_AFTER_DAYS } = {}) {
  const byId = new Map()
  const dedupeIndex = new Map()
  let revision = 0
  let updatedAt = null

  for (const ev of events) {
    revision += 1
    if (ev.at) updatedAt = ev.at
    const p = ev.payload || {}

    if (ev.type === 'entry.emitted' && p.entry?.id) {
      const e = {
        id: String(p.entry.id),
        createdAt: p.entry.createdAt || ev.at || new Date(nowMs).toISOString(),
        updatedAt: p.entry.updatedAt || p.entry.createdAt || ev.at || new Date(nowMs).toISOString(),
        sourceId: p.entry.sourceId ? String(p.entry.sourceId) : null,
        sourceKind: p.entry.sourceKind ? String(p.entry.sourceKind) : 'manual',
        originSession: p.entry.originSession ? String(p.entry.originSession) : null,
        originCwd: p.entry.originCwd ? String(p.entry.originCwd) : null,
        originPath: p.entry.originPath ? String(p.entry.originPath) : null,
        userQuote: String(p.entry.userQuote ?? ''),
        title: String(p.entry.title ?? ''),
        summary: String(p.entry.summary ?? ''),
        suggestedSink: p.entry.suggestedSink ? String(p.entry.suggestedSink) : null,
        dedupeKey: p.entry.dedupeKey ? String(p.entry.dedupeKey) : null,
        status: VALID_HUB_STATUSES.includes(p.entry.status) ? p.entry.status : 'inbox',
        routes: Array.isArray(p.entry.routes) ? p.entry.routes.map(r => ({ ...r })) : [],
      }
      byId.set(e.id, e)
      if (e.dedupeKey) {
        dedupeIndex.set(e.dedupeKey, e.id)
      }
      continue
    }

    if (ev.type === 'entry.routed' && p.entryId && p.route) {
      const target = byId.get(String(p.entryId))
      if (!target) continue
      const route = {
        sinkId: String(p.route.sinkId),
        target: String(p.route.target ?? ''),
        mode: String(p.route.mode ?? 'default'),
        ref: String(p.route.ref ?? ''),
        routedAt: p.route.routedAt || ev.at || new Date(nowMs).toISOString(),
        note: String(p.route.note ?? ''),
      }
      target.routes.push(route)
      if (target.status !== 'dismissed') {
        target.status = 'routed'
      }
      target.updatedAt = ev.at || route.routedAt
      continue
    }

    if (ev.type === 'entry.state_changed' && p.entryId && p.status) {
      const target = byId.get(String(p.entryId))
      if (!target) continue
      if (VALID_HUB_STATUSES.includes(p.status)) {
        target.status = p.status
        target.updatedAt = ev.at || new Date(nowMs).toISOString()
      }
    }
  }

  const entries = Array.from(byId.values())
    .map(entry => ({
      ...entry,
      status: computeEffectiveStatus(entry, { nowMs, dormantAfterDays }),
      routes: entry.routes.map(r => ({ ...r })),
    }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))

  return {
    schemaVersion: HUB_SCHEMA_VERSION,
    revision,
    eventCount: events.length,
    updatedAt,
    entries,
    byId: new Map(entries.map(e => [e.id, e])),
    dedupeIndex,
  }
}

/**
 * File-backed append-only event store for Guild Hub under `<hubDir>`.
 *
 * Files:
 * - `<hubDir>/events.jsonl` — immutable source of truth
 * - `<hubDir>/snapshot.json` — materialized read cache
 * - `<hubDir>/session-inbox/<sessionId>.jsonl` — non-intrusive per-session inbox (written by session adapter)
 */
export class GuildHubStore {
  constructor(hubDir, { dormantAfterDays = DEFAULT_DORMANT_AFTER_DAYS, nowFn = () => Date.now() } = {}) {
    if (!hubDir || typeof hubDir !== 'string') {
      throw new GuildHubError('INVALID_INPUT', 'hubDir is required')
    }
    this.hubDir = path.resolve(hubDir)
    this.eventsPath = path.join(this.hubDir, 'events.jsonl')
    this.snapshotPath = path.join(this.hubDir, 'snapshot.json')
    this.sessionInboxDir = path.join(this.hubDir, 'session-inbox')
    this.dormantAfterDays = dormantAfterDays
    this.nowFn = typeof nowFn === 'function' ? nowFn : () => Date.now()
    this._writeChain = Promise.resolve()
  }

  _enqueue(fn) {
    const next = this._writeChain.then(fn, fn)
    this._writeChain = next.catch(() => {})
    return next
  }

  async ensureDirs() {
    await fsp.mkdir(this.hubDir, { recursive: true })
  }

  readStateSync() {
    let raw = ''
    try {
      raw = fs.readFileSync(this.eventsPath, 'utf8')
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    const events = parseJsonlEvents(raw)
    return replayHubEvents(events, {
      nowMs: this.nowFn(),
      dormantAfterDays: this.dormantAfterDays,
    })
  }

  async loadState() {
    let raw = ''
    try {
      raw = await fsp.readFile(this.eventsPath, 'utf8')
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    const events = parseJsonlEvents(raw)
    return replayHubEvents(events, {
      nowMs: this.nowFn(),
      dormantAfterDays: this.dormantAfterDays,
    })
  }

  async _appendAndSnapshot(event) {
    await this.ensureDirs()
    await fsp.appendFile(this.eventsPath, `${JSON.stringify(event)}\n`, 'utf8')
    const state = await this.loadState()
    const snapshotPayload = {
      schemaVersion: state.schemaVersion,
      revision: state.revision,
      eventCount: state.eventCount,
      updatedAt: state.updatedAt,
      entries: state.entries,
    }
    await atomicWriteJson(this.snapshotPath, snapshotPayload)
    return state
  }

  async emitEntry(input = {}) {
    return this._enqueue(async () => {
      const rawText = cleanText(input.text ?? input.userQuote ?? input.summary ?? input.title ?? '', { maxLen: 4000 })
      if (!rawText) {
        throw new GuildHubError('INVALID_INPUT', 'emit requires non-empty text, title, or summary')
      }

      const dedupeKey = cleanText(input.dedupeKey ?? '', { maxLen: 200 }) || null
      const stateBefore = await this.loadState()

      if (dedupeKey && stateBefore.dedupeIndex.has(dedupeKey)) {
        const existingId = stateBefore.dedupeIndex.get(dedupeKey)
        const existing = stateBefore.byId.get(existingId)
        if (existing) {
          return {
            entry: existing,
            deduplicated: true,
            revision: stateBefore.revision,
          }
        }
      }

      const nowIso = new Date(this.nowFn()).toISOString()
      const title = deriveTitle(input.title, rawText, 80)
      const summary = cleanText(input.summary ?? rawText, { maxLen: 600 })
      const userQuote = cleanText(input.userQuote ?? rawText, { maxLen: 2000 })
      const entry = {
        id: makeHubEntryId(),
        createdAt: input.createdAt && Number.isFinite(Date.parse(input.createdAt)) ? input.createdAt : nowIso,
        updatedAt: input.updatedAt && Number.isFinite(Date.parse(input.updatedAt)) ? input.updatedAt : nowIso,
        sourceId: cleanText(input.sourceId ?? '', { maxLen: 120 }) || null,
        sourceKind: cleanText(input.sourceKind ?? 'manual', { maxLen: 64 }) || 'manual',
        originSession: cleanText(input.originSession ?? '', { maxLen: 128 }) || null,
        originCwd: cleanText(input.originCwd ?? '', { maxLen: 512 }) || null,
        originPath: cleanText(input.originPath ?? '', { maxLen: 512 }) || null,
        userQuote,
        title,
        summary,
        suggestedSink: cleanText(input.suggestedSink ?? '', { maxLen: 64 }) || null,
        dedupeKey,
        status: 'inbox',
        routes: [],
      }

      const event = {
        id: makeEventId(),
        type: 'entry.emitted',
        at: nowIso,
        actor: cleanText(input.actor ?? input.originSession ?? 'user', { maxLen: 128 }) || 'user',
        payload: { entry },
      }

      const nextState = await this._appendAndSnapshot(event)
      return {
        entry: nextState.byId.get(entry.id),
        deduplicated: false,
        revision: nextState.revision,
      }
    })
  }

  async recordRoute({ entryId, sinkId, target, mode = 'default', ref, note = '', actor = 'user' }) {
    return this._enqueue(async () => {
      const id = cleanText(entryId, { maxLen: 64 })
      if (!id) throw new GuildHubError('INVALID_INPUT', 'entryId is required')
      const stateBefore = await this.loadState()
      const existing = stateBefore.byId.get(id)
      if (!existing) {
        throw new GuildHubError('NOT_FOUND', `Hub entry "${id}" not found`)
      }

      const nowIso = new Date(this.nowFn()).toISOString()
      const route = {
        sinkId: cleanText(sinkId, { maxLen: 64 }),
        target: cleanText(target, { maxLen: 512 }),
        mode: cleanText(mode || 'default', { maxLen: 64 }),
        ref: cleanText(ref, { maxLen: 1024 }),
        routedAt: nowIso,
        note: cleanText(note, { maxLen: 400 }),
      }

      const event = {
        id: makeEventId(),
        type: 'entry.routed',
        at: nowIso,
        actor: cleanText(actor, { maxLen: 128 }) || 'user',
        payload: { entryId: id, route },
      }

      const nextState = await this._appendAndSnapshot(event)
      return {
        entry: nextState.byId.get(id),
        route,
        revision: nextState.revision,
      }
    })
  }

  async setEntryState({ entryId, status, actor = 'user' }) {
    return this._enqueue(async () => {
      const id = cleanText(entryId, { maxLen: 64 })
      const cleanStatus = cleanText(status, { maxLen: 32 })
      if (!id) throw new GuildHubError('INVALID_INPUT', 'entryId is required')
      if (!VALID_MANUAL_STATUSES.includes(cleanStatus)) {
        throw new GuildHubError(
          'INVALID_INPUT',
          `Unsupported status "${cleanStatus}". Expected one of: ${VALID_MANUAL_STATUSES.join(', ')}`,
        )
      }

      const stateBefore = await this.loadState()
      if (!stateBefore.byId.has(id)) {
        throw new GuildHubError('NOT_FOUND', `Hub entry "${id}" not found`)
      }

      const nowIso = new Date(this.nowFn()).toISOString()
      const event = {
        id: makeEventId(),
        type: 'entry.state_changed',
        at: nowIso,
        actor: cleanText(actor, { maxLen: 128 }) || 'user',
        payload: { entryId: id, status: cleanStatus },
      }

      const nextState = await this._appendAndSnapshot(event)
      return {
        entry: nextState.byId.get(id),
        revision: nextState.revision,
      }
    })
  }

  async getEntry(entryId) {
    const id = cleanText(entryId, { maxLen: 64 })
    if (!id) return null
    const state = await this.loadState()
    return state.byId.get(id) || null
  }
}
