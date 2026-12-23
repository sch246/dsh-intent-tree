import os from 'node:os'

function readSessionId(agent) {
  return agent?.session?.id ?? agent?.session?.header?.id ?? null
}

function readLatestTurnStart(session) {
  if (!session || typeof session.eventAt !== 'function') {
    return { turn: null, turnStartSeq: null, turnOpen: false }
  }
  const total = typeof session.seq === 'number' ? session.seq : 0
  let sawEnd = false
  for (let seq = total - 1; seq >= 0; seq -= 1) {
    const ev = session.eventAt(seq)
    if (!ev) continue
    if (ev.type === 'turn/end') {
      sawEnd = true
      continue
    }
    if (ev.type === 'turn/start') {
      return {
        turn: ev.data?.turn ?? null,
        turnStartSeq: seq,
        turnOpen: !sawEnd,
      }
    }
  }
  return { turn: null, turnStartSeq: null, turnOpen: false }
}

/**
 * Local-instance live session observer.
 * Reports factual observation scope (`instanceId`, `observedAt`) and never claims
 * an unloaded session is dead or orphaned.
 */
export class GuildPresenceTracker {
  constructor(ctx, { instanceId } = {}) {
    this.ctx = ctx
    this.instanceId = instanceId || `${os.hostname()}:${process.pid}`
    this.agentsBySession = new Map()
    this.statusBySession = new Map()
    this._disposers = []
  }

  start() {
    const agents = this.ctx.agents
    if (agents && typeof agents.list === 'function') {
      for (const agent of agents.list()) {
        this._trackAgent(agent)
      }
    }
    if (typeof this.ctx.on === 'function') {
      this._disposers.push(
        this.ctx.on('agent/created', (agent) => {
          this._trackAgent(agent)
        }),
      )
      this._disposers.push(
        this.ctx.on('agent/status', (agent, status) => {
          const sid = readSessionId(agent)
          if (!sid) return
          this.agentsBySession.set(sid, agent)
          const turnInfo = readLatestTurnStart(agent.session)
          const sel = typeof agent.model?.current === 'function' ? agent.model.current() : null
          this.statusBySession.set(sid, {
            sessionId: sid,
            state: status === 'running' ? 'running' : 'idle',
            rawStatus: String(status),
            activeTurn: turnInfo.turnOpen ? turnInfo.turn : null,
            turnStartSeq: turnInfo.turnOpen ? turnInfo.turnStartSeq : null,
            provider: sel?.provider ?? null,
            model: sel?.model ?? null,
            instanceId: this.instanceId,
            observedAt: new Date().toISOString(),
          })
        }),
      )
      this._disposers.push(
        this.ctx.on('agent/disposed', (agent) => {
          const sid = readSessionId(agent)
          if (!sid) return
          if (this.agentsBySession.get(sid) === agent) {
            this.agentsBySession.delete(sid)
          }
          this.statusBySession.delete(sid)
        }),
      )
    }
  }

  _trackAgent(agent) {
    const sid = readSessionId(agent)
    if (!sid) return
    this.agentsBySession.set(sid, agent)
    const rawStatus = agent.status ?? 'idle'
    const turnInfo = readLatestTurnStart(agent.session)
    const sel = typeof agent.model?.current === 'function' ? agent.model.current() : null
    this.statusBySession.set(sid, {
      sessionId: sid,
      state: rawStatus === 'running' ? 'running' : 'idle',
      rawStatus: String(rawStatus),
      activeTurn: turnInfo.turnOpen ? turnInfo.turn : null,
      turnStartSeq: turnInfo.turnOpen ? turnInfo.turnStartSeq : null,
      provider: sel?.provider ?? null,
      model: sel?.model ?? null,
      instanceId: this.instanceId,
      observedAt: new Date().toISOString(),
    })
  }

  getSessionPresence(sessionId) {
    // Refresh turnStartSeq from live agent if loaded
    const liveAgent = this.agentsBySession.get(sessionId) ?? this._lookupAgent(sessionId)
    if (liveAgent) {
      const turnInfo = readLatestTurnStart(liveAgent.session)
      const rawStatus = liveAgent.status ?? this.statusBySession.get(sessionId)?.rawStatus ?? 'idle'
      const sel = typeof liveAgent.model?.current === 'function' ? liveAgent.model.current() : null
      return {
        sessionId,
        state: rawStatus === 'running' ? 'running' : 'idle',
        rawStatus: String(rawStatus),
        activeTurn: turnInfo.turnOpen ? turnInfo.turn : null,
        turnStartSeq: turnInfo.turnOpen ? turnInfo.turnStartSeq : null,
        provider: sel?.provider ?? null,
        model: sel?.model ?? null,
        instanceId: this.instanceId,
        observedAt: new Date().toISOString(),
      }
    }
    return {
      sessionId,
      state: 'unloaded',
      rawStatus: 'unloaded',
      activeTurn: null,
      turnStartSeq: null,
      provider: null,
      model: null,
      instanceId: this.instanceId,
      observedAt: new Date().toISOString(),
    }
  }

  snapshotAll(sessionIds = []) {
    const out = {}
    const seen = new Set(sessionIds)
    for (const sid of this.agentsBySession.keys()) seen.add(sid)
    for (const sid of seen) {
      if (!sid || sid === 'guild') continue
      out[sid] = this.getSessionPresence(sid)
    }
    return {
      instanceId: this.instanceId,
      observedAt: new Date().toISOString(),
      sessions: out,
    }
  }

  _lookupAgent(sessionId) {
    const agents = this.ctx.agents
    if (!agents) return null
    if (typeof agents.get === 'function') {
      const found = agents.get(sessionId)
      if (found) return found
    }
    if (typeof agents.list === 'function') {
      for (const a of agents.list()) {
        if (readSessionId(a) === sessionId) return a
      }
    }
    return null
  }

  /**
   * User-authorized turn cancellation guarded by exact turnStartSeq verification.
   * Always uses `keepInbox: true` so queued user messages are never dropped.
   */
  cancelRunningTurn(sessionId, { expectedTurnStartSeq } = {}) {
    const agent = this.agentsBySession.get(sessionId) ?? this._lookupAgent(sessionId)
    if (!agent) {
      return {
        requested: false,
        reason: 'session_not_loaded',
        message: '原会话当前未在本实例加载，未执行中断。',
      }
    }
    if (agent.status !== 'running') {
      return {
        requested: false,
        reason: 'session_not_running',
        message: '原会话当前已处于空闲状态，未执行中断。',
      }
    }
    const turnInfo = readLatestTurnStart(agent.session)
    if (!turnInfo.turnOpen) {
      return {
        requested: false,
        reason: 'turn_already_ended',
        message: '目标轮次已经结束，未执行中断。',
      }
    }
    if (
      expectedTurnStartSeq !== undefined &&
      expectedTurnStartSeq !== null &&
      turnInfo.turnStartSeq !== Number(expectedTurnStartSeq)
    ) {
      return {
        requested: false,
        reason: 'turn_mismatch',
        actualTurn: turnInfo.turn,
        actualTurnStartSeq: turnInfo.turnStartSeq,
        message: `目标轮次已切换（当前第 ${turnInfo.turn ?? '?'} 轮），为避免误伤新轮次未执行中断。`,
      }
    }
    if (typeof agent.cancel !== 'function') {
      return {
        requested: false,
        reason: 'cancel_unsupported',
        message: '当前 Agent 实例不支持取消接口。',
      }
    }
    agent.cancel({ kind: 'user' }, { keepInbox: true })
    return {
      requested: true,
      turn: turnInfo.turn,
      turnStartSeq: turnInfo.turnStartSeq,
      message: `已请求取消原会话第 ${turnInfo.turn ?? '?'} 轮（保留未处理输入）。注意：正在执行的外部命令或子进程可能存在退出延迟。`,
    }
  }

  dispose() {
    for (const fn of this._disposers) {
      try {
        fn()
      } catch {}
    }
    this._disposers = []
    this.agentsBySession.clear()
    this.statusBySession.clear()
  }
}
