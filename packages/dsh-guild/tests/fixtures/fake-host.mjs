import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export async function makeTempGuild(prefix = 'dsh-guild-test-') {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix))
}

/**
 * Minimal fake DSH Session supporting event append and parent->child fork inheritance.
 */
export function createFakeSession(id, events = [], { cwd = '/tmp/work', title } = {}) {
  const list = events.map(ev => structuredClone(ev))
  const session = {
    id,
    header: { id, cwd, ...(title ? { title } : {}) },
    get seq() {
      return list.length
    },
    eventAt(seq) {
      return list[seq]
    },
    push(ev) {
      list.push(ev)
    },
    fork(childId, { cwd: childCwd = cwd } = {}) {
      return createFakeSession(childId, list, { cwd: childCwd })
    },
  }
  return session
}

/**
 * Explicit-boundary fake DSH Host context for testing plugin wiring, tools, pre-step hooks,
 * presence tracking, HTTP routes, and full effect disposal.
 */
export function createFakeContext({ acpProviders = [] } = {}) {
  const tools = new Map()
  const routes = new Map()
  const listeners = new Map()
  const projections = new Map()
  const agents = new Map()
  const effects = []

  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') effects.push(cleanup)
      return () => {}
    },
    inject(_deps, cb) {
      cb(ctx)
    },
    get(service) {
      if (service === 'dshAcp' && acpProviders.length) {
        return { ownedProviderRoutes: () => acpProviders }
      }
      return ctx[service]
    },
    on(event, fn) {
      const arr = listeners.get(event) ?? []
      arr.push(fn)
      listeners.set(event, arr)
      return () => {
        const cur = listeners.get(event) ?? []
        listeners.set(event, cur.filter(x => x !== fn))
      }
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) ?? [])]) {
        fn(...args)
      }
    },
    async emitPreStep(payload, baseDecision) {
      const fns = [...(listeners.get('agent/pre-step') ?? [])]
      let idx = 0
      const run = async () => {
        if (idx >= fns.length) return baseDecision
        const fn = fns[idx++]
        return fn(payload, run)
      }
      return run()
    },
    tools: {
      register(def) {
        tools.set(def.name, def)
        return () => tools.delete(def.name)
      },
    },
    workingDirectory: {
      async ensure(agent) {
        return agent?.session?.header?.cwd ?? '/tmp/default'
      },
    },
    agents: {
      list() {
        return Array.from(agents.values())
      },
      get(sid) {
        return agents.get(sid)
      },
    },
    sessionProjections: {
      async register(def) {
        const handle = {
          stateOf(session) {
            let state = def.init(session.header)
            for (let i = 0; i < session.seq; i++) {
              state = def.apply(state, session.eventAt(i))
            }
            return def.stateSchema.parse(state)
          },
          async dispose() {
            projections.delete(def.key)
          },
        }
        projections.set(def.key, handle)
        return handle
      },
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route)
          return () => routes.delete(route.path)
        },
      },
    },
    _tools: tools,
    _routes: routes,
    _listeners: listeners,
    _projections: projections,
    _agents: agents,
    disposeAll() {
      for (const fn of effects.splice(0)) {
        try {
          fn()
        } catch {}
      }
    },
  }

  return ctx
}
