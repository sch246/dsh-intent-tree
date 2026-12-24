/**
 * Lightweight live session observer and isomorphic node<->session binding helper
 * for @local/dsh-workspace-intent-tree.
 *
 * Strictly read-only: observes DSH Host `ctx.agents` and `agent/created|status|disposed`
 * events without mutating any session or ledger state. Always fail-safe when `ctx` has
 * no `agents` service or event emitter (e.g., standalone tests).
 */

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
  const raw = agent?.session?.header?.title ?? agent?.session?.title ?? agent?.title ?? null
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

export class LiveSessionTracker {
  constructor(ctx = null) {
    this.ctx = ctx
    this._agentsRef = null
    this._agentsBySession = new Map()
    this._statusBySession = new Map()
    this._disposers = []
    this._listeners = new Set()
    this._started = false
    this._lastRunningSignature = ''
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

  _notifyIfChanged() {
    const runningIds = this.getRunningSessionIds()
    const sig = runningIds.join('\u0001')
    if (sig === this._lastRunningSignature) return
    this._lastRunningSignature = sig
    const payload = { runningIds, observedAt: new Date().toISOString() }
    for (const fn of [...this._listeners]) {
      try { fn(payload) } catch {}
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
        this._trackAgent(agent)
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
    }

    this._lastRunningSignature = this.getRunningSessionIds().join('\u0001')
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
          // Only override status from live agent object if its own `.status` field changed
          // since the last observed event/snapshot (supports both mutated mock agents and event-only mocks).
          if (agent?.status !== undefined && agent.status !== existing.lastAgentPropStatus) {
            const rawStatus = String(agent.status)
            this._statusBySession.set(sid, {
              sessionId: sid,
              isRunning: rawStatus === 'running',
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
    if (!sid) return
    this._agentsBySession.set(sid, agent)
    const rawStatus = String(agent?.status ?? 'idle')
    this._statusBySession.set(sid, {
      sessionId: sid,
      isRunning: rawStatus === 'running',
      rawStatus,
      lastAgentPropStatus: agent?.status,
      title: readAgentTitle(agent),
      cwd: readAgentCwd(agent),
      observedAt: new Date().toISOString(),
    })
  }

  _handleStatus(agent, status) {
    const sid = readAgentSessionId(agent)
    if (!sid) return
    this._agentsBySession.set(sid, agent)
    const existing = this._statusBySession.get(sid)
    const rawStatus = String(status ?? agent?.status ?? 'idle')
    this._statusBySession.set(sid, {
      sessionId: sid,
      isRunning: rawStatus === 'running',
      rawStatus,
      lastAgentPropStatus: agent?.status,
      title: readAgentTitle(agent) || existing?.title || null,
      cwd: readAgentCwd(agent) || existing?.cwd || null,
      observedAt: new Date().toISOString(),
    })
  }

  _handleDisposed(agent) {
    const sid = readAgentSessionId(agent)
    if (!sid) return
    if (this._agentsBySession.get(sid) === agent) {
      this._agentsBySession.delete(sid)
    }
    this._statusBySession.delete(sid)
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
      metaBySession.set(sid, {
        sessionId: sid,
        isRunning: Boolean(rec.isRunning),
        title: rec.title || null,
        cwd: rec.cwd || null,
      })
    }
    runningIds.sort()
    return {
      runningIds,
      runningSet: new Set(runningIds),
      metaBySession,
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
    this._listeners.clear()
    this._started = false
  }
}

/**
 * Compute isomorphic multi-node <-> multi-session bindings for a workspace snapshot.
 * Supports BOTH main sessions and subagents holding 0..N intent nodes.
 *
 * @param {object|null} snapshot
 * @param {Set<string>|string[]} liveRunningInput
 * @param {Map<string, object>|Record<string, object>|null} sessionMetaById
 */
export function computeSessionBindings(snapshot, liveRunningInput = [], sessionMetaById = null) {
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

  for (const n of activeNodes) {
    if (!n || !n.id) continue
    if (n.archivedReason || n.isRuleRoot || n.status === 'archive_root') continue

    const seenForNode = new Set()
    const nodeBindings = []

    const addBinding = (rawSid, role) => {
      if (!isDispatchableSessionId(rawSid)) return false
      const sid = rawSid.trim()
      if (seenForNode.has(sid)) return false
      seenForNode.add(sid)

      const meta = lookupMeta(sid)
      const isRunning = runningSet.has(sid)
      const entry = {
        sessionId: sid,
        role,
        isRunning,
        ...(meta?.title ? { title: meta.title } : {}),
      }
      nodeBindings.push(entry)

      if (!bySessionId[sid]) bySessionId[sid] = []
      bySessionId[sid].push({
        nodeId: n.id,
        title: n.title || n.id,
        status: n.status || 'debt',
        role,
      })
      return true
    }

    // 1. Explicit holder session
    const hasExplicitHolder = addBinding(n.holder, 'holder')

    // 2. Active pending/running inspections
    if (Array.isArray(n.inspections)) {
      for (const insp of n.inspections) {
        if (!insp) continue
        if (insp.status === 'pending' || insp.status === 'running') {
          addBinding(insp.inspectorSessionId, 'inspector')
        }
      }
    }

    // 3. Origin session (fallback for active statuses without explicit holder, OR whenever originSession is actively running on a non-accepted node)
    if (isDispatchableSessionId(n.originSession)) {
      const originSid = n.originSession.trim()
      const activeFallback =
        !hasExplicitHolder &&
        (n.status === 'running' || n.status === 'needs_decision' || n.status === 'correction')
      const liveOriginOnActiveNode = n.status !== 'accepted' && runningSet.has(originSid)
      if (activeFallback || liveOriginOnActiveNode) {
        addBinding(originSid, 'origin')
      }
    }

    if (nodeBindings.length > 0) {
      byNodeId[n.id] = nodeBindings
    }
  }

  return {
    byNodeId,
    bySessionId,
    runningSessionIds,
  }
}
