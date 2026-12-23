import { GuildHubError } from './store.js'

const VALID_ROLES = new Set(['source', 'sink'])

/**
 * Ultra-thin 4-verb adapter registry for the Guild Hub dual-viewpoint protocol:
 * - `emit`  (source -> hub): optional helper to normalize/produce hub emissions
 * - `route` (hub -> sink): deliver an entry to a sink and return an external anchor `ref`
 * - `peek`  (hub -> adapter): read-only live status lookup by external anchor `ref` (no double-entry bookkeeping)
 * - `index` (adapter -> hub): expose an L0 lightweight directory for global bird's-eye overview & cross-domain query
 */
export class HubAdapterRegistry {
  constructor() {
    this._adapters = new Map()
  }

  register(adapter) {
    if (!adapter || typeof adapter !== 'object') {
      throw new GuildHubError('INVALID_INPUT', 'Adapter definition must be an object')
    }
    const id = String(adapter.id ?? '').trim()
    if (!id) {
      throw new GuildHubError('INVALID_INPUT', 'Adapter requires a non-empty id')
    }
    const roles = Array.isArray(adapter.roles)
      ? [...new Set(adapter.roles.map(r => String(r).trim()).filter(r => VALID_ROLES.has(r)))]
      : []
    if (roles.length === 0) {
      throw new GuildHubError('INVALID_INPUT', `Adapter "${id}" must declare at least one role ("source" or "sink")`)
    }
    if (roles.includes('sink') && typeof adapter.route !== 'function') {
      throw new GuildHubError('INVALID_INPUT', `Sink adapter "${id}" must implement route()`)
    }

    const normalized = {
      id,
      aliases: Array.isArray(adapter.aliases)
        ? [...new Set(adapter.aliases.map(a => String(a).trim()).filter(Boolean))]
        : [],
      label: String(adapter.label || id),
      roles,
      summary: String(adapter.summary || ''),
      refPrefixes: Array.isArray(adapter.refPrefixes)
        ? adapter.refPrefixes.map(p => String(p))
        : [],
      emit: typeof adapter.emit === 'function' ? adapter.emit.bind(adapter) : null,
      route: typeof adapter.route === 'function' ? adapter.route.bind(adapter) : null,
      peek: typeof adapter.peek === 'function' ? adapter.peek.bind(adapter) : null,
      index: typeof adapter.index === 'function' ? adapter.index.bind(adapter) : null,
    }

    this._adapters.set(id, normalized)
    return () => {
      if (this._adapters.get(id) === normalized) {
        this._adapters.delete(id)
      }
    }
  }

  get(id) {
    const key = String(id ?? '').trim()
    if (!key) return null
    const direct = this._adapters.get(key)
    if (direct) return direct
    for (const adapter of this._adapters.values()) {
      if (adapter.aliases.includes(key)) return adapter
    }
    return null
  }

  requireSink(sinkId) {
    const adapter = this.get(sinkId)
    if (!adapter) {
      throw new GuildHubError('NOT_FOUND', `Unknown sink adapter "${sinkId}"`)
    }
    if (!adapter.roles.includes('sink') || typeof adapter.route !== 'function') {
      throw new GuildHubError('INVALID_INPUT', `Adapter "${sinkId}" does not support sink routing`)
    }
    return adapter
  }

  resolveByRef(ref, preferredAdapterId = null) {
    if (preferredAdapterId) {
      const explicit = this.get(preferredAdapterId)
      if (explicit && typeof explicit.peek === 'function') return explicit
    }
    const cleanRef = String(ref ?? '').trim()
    if (!cleanRef) return null
    for (const adapter of this._adapters.values()) {
      if (typeof adapter.peek !== 'function') continue
      if (adapter.refPrefixes.some(prefix => cleanRef.startsWith(prefix))) {
        return adapter
      }
    }
    return null
  }

  list() {
    return Array.from(this._adapters.values())
  }

  describeAll() {
    return this.list().map(a => ({
      id: a.id,
      label: a.label,
      roles: [...a.roles],
      summary: a.summary,
    }))
  }
}
