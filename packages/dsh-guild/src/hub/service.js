import path from 'node:path'
import { homedir } from 'node:os'
import { resolveGuildDir } from '../host/guild-core.js'
import { GuildHubError, GuildHubStore, cleanText } from './store.js'
import { HubAdapterRegistry } from './registry.js'
import { createIntentTreeAdapter } from './adapters/intent-tree.js'
import { createDailyAwarenessAdapter } from './adapters/daily-awareness.js'
import { createSedimentAdapter } from './adapters/sediment.js'
import { createSessionAdapter } from './adapters/session.js'

export function resolveDshHome(guildDir, config = {}) {
  if (typeof config?.dshHome === 'string' && config.dshHome.trim()) {
    return path.resolve(config.dshHome.trim())
  }
  if (process.env.DSH_HOME?.trim()) {
    return path.resolve(process.env.DSH_HOME.trim())
  }
  if (guildDir && path.basename(guildDir) === 'guild') {
    return path.dirname(guildDir)
  }
  return path.join(homedir(), '.dsh')
}

export function resolveHubDir(guildDir, config = {}) {
  if (typeof config?.hubDir === 'string' && config.hubDir.trim()) {
    return path.resolve(config.hubDir.trim())
  }
  return path.join(guildDir, 'hub')
}

function scoreMatch(queryLower, tokens, fields) {
  let score = 0
  for (const [text, weight] of fields) {
    if (!text) continue
    const lower = String(text).toLowerCase()
    if (lower === queryLower) {
      score += weight * 6
    } else if (lower.includes(queryLower)) {
      score += weight * 3
    } else {
      let matchedTokens = 0
      for (const tok of tokens) {
        if (lower.includes(tok)) matchedTokens += 1
      }
      if (matchedTokens > 0) {
        score += weight * (matchedTokens / tokens.length) * 1.5
      }
    }
  }
  return score
}

function searchQueryItems(items, rawQuery, limit = 60) {
  const q = String(rawQuery ?? '').trim()
  if (!q) return []
  const queryLower = q.toLowerCase()
  const tokens = queryLower.split(/\s+/).filter(Boolean)

  const hits = []
  for (const item of items) {
    const score = scoreMatch(queryLower, tokens, [
      [item.title, 4],
      [item.id, 3],
      [item.snippet, 2],
      [item.workspace, 1.5],
      [item.path, 1],
      [item.ref, 1],
      [item.status, 1],
      [item.domain, 0.5],
    ])
    if (score > 0) {
      hits.push({ ...item, source: item.source || item.domain, score: Math.round(score * 100) / 100 })
    }
  }

  hits.sort((a, b) => b.score - a.score || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return hits.slice(0, limit)
}

/**
 * Global Guild Hub Service — the global cross-workspace module of the Intent Tree ecosystem.
 *
 * Dual-viewpoint hub:
 * - User/session viewpoint: Guild Hub is the single star-hub for emitting & retrieving items.
 * - Guild viewpoint: adapters plug in as sources (daily reports, sessions, sediment, intent trees)
 *   and sinks (workspace intent trees, sediment files, non-intrusive session inboxes) via the
 *   4-verb protocol (`emit`, `route`, `peek`, `index`).
 */
export class GuildHubService {
  constructor({ ctx = null, guildDir = null, config = {} } = {}) {
    this.ctx = ctx
    this.config = config || {}
    this.guildDir = guildDir ? path.resolve(guildDir) : resolveGuildDir(this.config)
    this.dshHome = resolveDshHome(this.guildDir, this.config)
    this.hubDir = resolveHubDir(this.guildDir, this.config)

    this.store = new GuildHubStore(this.hubDir, {
      dormantAfterDays: this.config.dormantAfterDays,
      nowFn: this.config.nowFn,
    })

    this.registry = new HubAdapterRegistry()
    this._registerBuiltinAdapters()

    if (Array.isArray(this.config.adapters)) {
      for (const adapter of this.config.adapters) {
        this.registry.register(adapter)
      }
    }
  }

  _registerBuiltinAdapters() {
    this.registry.register(createIntentTreeAdapter({
      ctx: this.ctx,
      config: this.config,
    }))
    this.registry.register(createDailyAwarenessAdapter({
      guildDir: this.guildDir,
      config: this.config,
    }))
    this.registry.register(createSedimentAdapter({
      guildDir: this.guildDir,
      config: this.config,
    }))
    this.registry.register(createSessionAdapter({
      ctx: this.ctx,
      dshHome: this.dshHome,
      hubDir: this.hubDir,
      config: this.config,
    }))
  }

  registerAdapter(adapter) {
    return this.registry.register(adapter)
  }

  listAdapters() {
    return {
      ok: true,
      adapters: this.registry.describeAll(),
    }
  }

  async _safePeek(ref, sinkId = null, cache = null) {
    const cleanRef = String(ref ?? '').trim()
    if (!cleanRef) return null
    const cacheKey = `${sinkId || ''}|${cleanRef}`
    if (cache && cache.has(cacheKey)) return cache.get(cacheKey)

    const adapter = this.registry.resolveByRef(cleanRef, sinkId)
    if (!adapter || typeof adapter.peek !== 'function') {
      const fallback = { ok: false, ref: cleanRef, exists: false, reason: 'no_adapter' }
      if (cache) cache.set(cacheKey, fallback)
      return fallback
    }

    try {
      const res = await adapter.peek(cleanRef)
      if (cache) cache.set(cacheKey, res)
      return res
    } catch (err) {
      const failure = {
        ok: false,
        ref: cleanRef,
        exists: false,
        reason: err instanceof Error ? err.message : String(err),
      }
      if (cache) cache.set(cacheKey, failure)
      return failure
    }
  }

  async _enrichEntryRoutes(entry, peekCache = new Map()) {
    const routes = await Promise.all((entry.routes || []).map(async (r) => ({
      ...r,
      peek: await this._safePeek(r.ref, r.sinkId, peekCache),
    })))
    return {
      ...entry,
      routes,
    }
  }

  async _collectIndexes(state) {
    const existingDedupeKeys = new Set(state.dedupeIndex.keys())
    const indexContext = {
      hubEntries: state.entries,
      existingDedupeKeys,
      ctx: this.ctx,
      config: this.config,
    }

    const intentAdapter = this.registry.get('intent-tree')
    const dailyAdapter = this.registry.get('daily-awareness')
    const sedimentAdapter = this.registry.get('sediment')
    const sessionAdapter = this.registry.get('session')

    const extraAdapters = this.registry
      .list()
      .filter(a => !['intent-tree', 'daily-awareness', 'sediment', 'session'].includes(a.id) && typeof a.index === 'function')

    const safeIndex = async (adapter) => {
      if (!adapter || typeof adapter.index !== 'function') return {}
      try {
        return (await adapter.index(indexContext)) || {}
      } catch {
        return {}
      }
    }

    const [intentIdx, dailyIdx, sedimentIdx, sessionIdx, ...extraIdxs] = await Promise.all([
      safeIndex(intentAdapter),
      safeIndex(dailyAdapter),
      safeIndex(sedimentAdapter),
      safeIndex(sessionAdapter),
      ...extraAdapters.map(safeIndex),
    ])

    const queryItems = []

    // Hub entries themselves are first-class searchable items
    for (const e of state.entries) {
      if (e.status === 'dismissed') continue
      queryItems.push({
        domain: 'hub',
        kind: e.sourceKind || 'entry',
        id: e.id,
        title: e.title,
        snippet: cleanText([e.summary, e.userQuote].filter(Boolean).join(' · '), { maxLen: 220 }),
        workspace: e.originCwd || null,
        path: e.originPath || null,
        status: e.status,
        ref: e.routes?.[0]?.ref || `hub:${e.id}`,
        updatedAt: e.updatedAt || e.createdAt || null,
      })
    }

    for (const bucket of [intentIdx, dailyIdx, sedimentIdx, sessionIdx, ...extraIdxs]) {
      if (Array.isArray(bucket?.queryItems)) {
        queryItems.push(...bucket.queryItems)
      }
    }

    return {
      workspaces: Array.isArray(intentIdx?.workspaces) ? intentIdx.workspaces : [],
      daily: dailyIdx?.daily || { latestDate: null, latestPath: null, pendingItems: [], reports: [] },
      sediment: sedimentIdx?.sediment || { entries: [], targets: [] },
      sessions: Array.isArray(sessionIdx?.sessions) ? sessionIdx.sessions : [],
      queryItems,
    }
  }

  async overview({ q = '', status = '', includePeek = true } = {}) {
    const state = await this.store.loadState()
    const peekCache = new Map()

    const [enrichedEntries, indexes] = await Promise.all([
      includePeek
        ? Promise.all(state.entries.map(e => this._enrichEntryRoutes(e, peekCache)))
        : Promise.resolve(state.entries.map(e => ({ ...e, routes: (e.routes || []).map(r => ({ ...r, peek: null })) }))),
      this._collectIndexes(state),
    ])

    const inbox = []
    const routed = []
    const dormant = []
    let dismissedCount = 0

    for (const entry of enrichedEntries) {
      if (entry.status === 'dismissed') {
        dismissedCount += 1
      } else if (entry.status === 'routed') {
        routed.push(entry)
      } else if (entry.status === 'dormant') {
        dormant.push(entry)
      } else {
        inbox.push(entry)
      }
    }

    const cleanQ = String(q ?? '').trim()
    const cleanStatus = String(status ?? '').trim().toLowerCase()
    let hits = cleanQ ? searchQueryItems(indexes.queryItems, cleanQ) : []
    if (cleanStatus && cleanStatus !== 'all') {
      hits = hits.filter(h => h.domain !== 'hub' || h.status === cleanStatus)
    }

    return {
      ok: true,
      revision: state.revision,
      hub: {
        inbox,
        routed,
        dormant,
        dismissedCount,
      },
      workspaces: indexes.workspaces,
      daily: indexes.daily,
      sediment: indexes.sediment,
      sessions: indexes.sessions,
      adapters: this.registry.describeAll(),
      query: {
        q: cleanQ,
        hits,
      },
    }
  }

  async emit(input = {}) {
    const res = await this.store.emitEntry(input)
    const entry = await this._enrichEntryRoutes(res.entry)
    return {
      ok: true,
      entry,
      deduplicated: Boolean(res.deduplicated),
      revision: res.revision,
    }
  }

  async route({ entryId, sinkId, target, mode, note = '', actor = 'user' } = {}) {
    const id = cleanText(entryId, { maxLen: 64 })
    const cleanSinkId = cleanText(sinkId, { maxLen: 64 })
    if (!id) throw new GuildHubError('INVALID_INPUT', 'entryId is required')
    if (!cleanSinkId) throw new GuildHubError('INVALID_INPUT', 'sinkId is required')

    const entry = await this.store.getEntry(id)
    if (!entry) {
      throw new GuildHubError('NOT_FOUND', `Hub entry "${id}" not found`)
    }

    const adapter = this.registry.requireSink(cleanSinkId)
    const routedRes = await adapter.route({
      entry,
      target,
      mode,
      note,
      actor,
    })

    if (!routedRes || !routedRes.ref) {
      throw new GuildHubError('INTERNAL_ERROR', `Sink adapter "${cleanSinkId}" did not return an external anchor ref`)
    }

    const recorded = await this.store.recordRoute({
      entryId: id,
      sinkId: adapter.id,
      target: routedRes.target ?? target ?? '',
      mode: routedRes.mode ?? mode ?? 'default',
      ref: routedRes.ref,
      note,
      actor,
    })

    const peek = await this._safePeek(recorded.route.ref, adapter.id)
    const enrichedEntry = await this._enrichEntryRoutes(recorded.entry)

    return {
      ok: true,
      entry: enrichedEntry,
      route: {
        ...recorded.route,
        peek,
      },
      revision: recorded.revision,
    }
  }

  async setState({ entryId, status, actor = 'user' } = {}) {
    const res = await this.store.setEntryState({ entryId, status, actor })
    const entry = await this._enrichEntryRoutes(res.entry)
    return {
      ok: true,
      entry,
      revision: res.revision,
    }
  }

  async scanDaily({ keys = null, actor = 'daily-awareness' } = {}) {
    const stateBefore = await this.store.loadState()
    const existingDedupeKeys = new Set(stateBefore.dedupeIndex.keys())
    const dailyAdapter = this.registry.get('daily-awareness')
    if (!dailyAdapter || typeof dailyAdapter.index !== 'function') {
      return { ok: true, added: [], skippedCount: 0, revision: stateBefore.revision }
    }

    const { daily } = await dailyAdapter.index({ existingDedupeKeys })
    const allPending = Array.isArray(daily?.pendingItems) ? daily.pendingItems : []
    const keyFilter = Array.isArray(keys) && keys.length > 0
      ? new Set(keys.map(k => String(k).trim()).filter(Boolean))
      : null

    const candidates = keyFilter
      ? allPending.filter(item => keyFilter.has(item.key))
      : allPending

    const added = []
    let skippedCount = 0
    let latestRevision = stateBefore.revision

    for (const item of candidates) {
      const emitted = await this.store.emitEntry({
        text: item.text,
        title: item.title,
        summary: item.text,
        userQuote: item.text,
        sourceId: 'daily-awareness',
        sourceKind: 'daily',
        originPath: item.sourceFile,
        suggestedSink: 'intent-tree',
        dedupeKey: item.key,
        actor,
      })
      latestRevision = emitted.revision
      if (emitted.deduplicated) {
        skippedCount += 1
      } else {
        added.push(await this._enrichEntryRoutes(emitted.entry))
      }
    }

    return {
      ok: true,
      added,
      skippedCount,
      revision: latestRevision,
    }
  }

  async query({ q = '', status = '', limit = 60 } = {}) {
    const cleanQ = String(q ?? '').trim()
    const cleanStatus = String(status ?? '').trim().toLowerCase()
    if (!cleanQ) {
      return { ok: true, q: '', hits: [] }
    }
    const state = await this.store.loadState()
    const indexes = await this._collectIndexes(state)
    let hits = searchQueryItems(indexes.queryItems, cleanQ, limit)
    if (cleanStatus && cleanStatus !== 'all') {
      hits = hits.filter(h => h.domain !== 'hub' || h.status === cleanStatus)
    }
    return {
      ok: true,
      q: cleanQ,
      hits,
    }
  }

  async peek({ ref, sinkId = null } = {}) {
    const cleanRef = cleanText(ref, { maxLen: 1024 })
    if (!cleanRef) {
      throw new GuildHubError('INVALID_INPUT', 'peek requires a non-empty ref')
    }
    const result = await this._safePeek(cleanRef, sinkId)
    return {
      ok: true,
      ref: cleanRef,
      peek: result,
    }
  }
}
