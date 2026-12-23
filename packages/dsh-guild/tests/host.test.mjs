import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { createFakeContext, createFakeSession, makeTempGuild } from './fixtures/fake-host.mjs'
import { GuildStore } from './fixtures/core-contract/store.mjs'

const CONTRACT_CORE_LIB = fileURLToPath(new URL('./fixtures/core-contract', import.meta.url))

function makeBaseDecision(text = '继续') {
  return {
    kind: 'enter',
    messages: [{ id: 'u-1', role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }],
  }
}

async function setupGuildHost(t, { acpProviders = [], setupCtx } = {}) {
  const guildDir = await makeTempGuild('dsh-guild-host-')
  const ctx = createFakeContext({ acpProviders })
  if (setupCtx) setupCtx(ctx)
  t.after(async () => {
    ctx.disposeAll()
    await fsp.rm(guildDir, { recursive: true, force: true })
  })
  await apply(ctx, { guildDir, coreLibDir: CONTRACT_CORE_LIB, deliver: false })
  return { guildDir, ctx, store: new GuildStore(guildDir) }
}

async function seedPoolTickets(store, rootId, tasks) {
  await store.mutate('root', { session: 'guild', messageId: rootId, original: `${rootId} 原始意图` })
  const { result: grp } = await store.mutate('create', {
    session: 'guild',
    source: rootId,
    tasks: tasks.map(task => ({ task })),
    options: { pool: true },
  })
  return grp.members
}

test('notices & lifecycle: zero unrelated injection, incremental dedup, real parent-child fork isolation, and full disposal', async t => {
  const { ctx, store } = await setupGuildHost(t)
  const [tid1, tid2] = await seedPoolTickets(store, 'R-notice', ['任务一', '任务二'])

  const sessionA = createFakeSession('sess-A', [{ type: 'turn/start', data: { turn: 1 } }])
  const agentA = { session: sessionA, status: 'running', model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }
  const sessionB = createFakeSession('sess-B', [{ type: 'turn/start', data: { turn: 1 } }])
  const agentB = { session: sessionB, status: 'idle', model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }
  ctx._agents.set('sess-A', agentA)
  ctx._agents.set('sess-B', agentB)

  // 1) Unrelated session B receives zero pre-step injection.
  const decB = await ctx.emitPreStep(
    { agent: agentB, step: 1, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision('hi'),
  )
  assert.equal(decB.messages.length, 1)

  // 2) Agent A claims tid1 via native guild_desk (auto session identity) and gets penetrating correction once.
  const deskTool = ctx._tools.get('guild_desk')
  const claimRes = await deskTool.execute({ action: 'claim', ticket: tid1 }, { agent: agentA })
  assert.equal(claimRes.mode, 'machine')
  assert.equal(claimRes.holder, 'sess-A')
  assert.equal(claimRes.epoch, 1)

  await store.mutate('amend', {
    actor: 'frontdesk',
    id: 'R-notice',
    amendment: { kind: 'correction', text: '请保持纯文件解耦' },
  })

  const decA1 = await ctx.emitPreStep(
    { agent: agentA, step: 1, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision(),
  )
  assert.equal(decA1.messages.length, 2)
  const noticeMsg = decA1.messages[1]
  assert.equal(noticeMsg.source.kind, 'guild-notice')
  assert.equal(noticeMsg.source.targetSessionId, 'sess-A')
  assert.match(noticeMsg.content[0].text, /事实更正/)

  // Commit notice into sessionA -> next step deduplicates.
  sessionA.push({ type: 'user/message', data: noticeMsg })
  const decA2 = await ctx.emitPreStep(
    { agent: agentA, step: 2, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision(),
  )
  assert.equal(decA2.messages.length, 1)

  // 3) Real parent -> child fork isolation: forked child inherits parent's guild-notice event
  //    with targetSessionId="sess-A", so it must NOT leak into child's projection state.
  const childSession = sessionA.fork('sess-A-fork')
  const childAgent = { session: childSession, status: 'running', model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }
  ctx._agents.set('sess-A-fork', childAgent)

  const projection = ctx._projections.get('dshGuildNotice')
  assert.deepEqual(projection.stateOf(childSession).deliveredIds, [])

  // Child with no ticket still gets zero injection despite inheriting parent notice events.
  const decForkUnrelated = await ctx.emitPreStep(
    { agent: childAgent, step: 1, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision(),
  )
  assert.equal(decForkUnrelated.messages.length, 1)

  // Once child claims tid2 under the same amended root, it MUST receive the correction (not suppressed by parent's noticeIds).
  await deskTool.execute({ action: 'claim', ticket: tid2 }, { agent: childAgent })
  const decForkClaimed = await ctx.emitPreStep(
    { agent: childAgent, step: 2, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision(),
  )
  assert.equal(decForkClaimed.messages.length, 2)
  assert.equal(decForkClaimed.messages[1].source.targetSessionId, 'sess-A-fork')

  // 4) Full disposal unregisters tools, routes, pre-step hooks, projections, and presence listeners.
  ctx.disposeAll()
  assert.equal(ctx._tools.size, 0)
  assert.equal(ctx._routes.size, 0)
  assert.equal(ctx._projections.size, 0)
  assert.equal((ctx._listeners.get('agent/pre-step') ?? []).length, 0)
  assert.equal((ctx._listeners.get('agent/status') ?? []).length, 0)
})

test('ACP route skips pre-step notices while guild_view piggybacks attention_digest and enforces scope schema', async t => {
  const { ctx, store } = await setupGuildHost(t, { acpProviders: ['acp-ext'] })
  const [tid1] = await seedPoolTickets(store, 'R-acp', ['任务一', '任务二'])

  const sessionA = createFakeSession('sess-A', [{ type: 'turn/start', data: { turn: 1 } }])
  const agentA = { session: sessionA, status: 'running' }
  ctx._agents.set('sess-A', agentA)

  await ctx._tools.get('guild_desk').execute({ action: 'claim', ticket: tid1 }, { agent: agentA })
  await store.mutate('amend', { actor: 'frontdesk', id: 'R-acp', amendment: { kind: 'correction', text: '更正一' } })
  await store.mutate('amend', { actor: 'frontdesk', id: 'R-acp', amendment: { kind: 'correction', text: '更正二' } })

  // ACP route skips pre-step injection even with pending corrections.
  const decAcp = await ctx.emitPreStep(
    { agent: agentA, step: 1, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'acp-ext' } },
    makeBaseDecision(),
  )
  assert.equal(decAcp.messages.length, 1)

  // guild_view piggybacks attention_digest for ACP and native callers alike.
  const viewTool = ctx._tools.get('guild_view')
  const poolRes = await viewTool.execute({ scope: 'pool' }, { agent: agentA })
  assert.equal(poolRes.count, 1)
  assert.equal(poolRes.attention_digest.corrections.length, 2)

  // guild_view accepts scope="node" and rejects unsupported scopes such as "ticket".
  const nodeRes = await viewTool.execute({ scope: 'node', id: tid1 }, { agent: agentA })
  assert.equal(nodeRes.scope, 'node')
  assert.equal(nodeRes.node.id, tid1)
  await assert.rejects(
    viewTool.execute({ scope: 'ticket', id: tid1 }, { agent: agentA }),
    /Unsupported guild_view scope/,
  )
})

test('HTTP board snapshot and turn-guarded reclaim protect new turns and keepInbox=true', async t => {
  const { ctx, store } = await setupGuildHost(t)
  const [tid1, tid2] = await seedPoolTickets(store, 'R-reclaim', ['任务一', '任务二'])

  const sessionA = createFakeSession('sess-A', [
    { type: 'turn/start', data: { turn: 1 } },
    { type: 'turn/end', data: { turn: 1 } },
    { type: 'turn/start', data: { turn: 2 } },
  ])
  let cancelledWith = null
  const agentA = {
    session: sessionA,
    status: 'running',
    model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
    cancel(reason, opts) {
      cancelledWith = { reason, opts }
    },
  }
  ctx._agents.set('sess-A', agentA)

  const deskTool = ctx._tools.get('guild_desk')
  await deskTool.execute({ action: 'claim', ticket: tid1 }, { agent: agentA })

  // Board snapshot reflects live presence and per-session badges.
  const boardResp = await ctx._routes.get('/api/dsh-guild.board').fetch(new Request('http://localhost/api/dsh-guild.board'))
  assert.equal(boardResp.status, 200)
  const boardJson = await boardResp.json()
  assert.equal(boardJson.ok, true)
  assert.equal(boardJson.sessionBadges['sess-A'].heldCount, 1)
  assert.equal(boardJson.presence.sessions['sess-A'].state, 'running')
  assert.equal(boardJson.presence.sessions['sess-A'].turnStartSeq, 2)

  // Stale expectedTurnStartSeq transfers ticket safely WITHOUT mis-cancelling the new turn.
  const reclaimRoute = ctx._routes.get('/api/dsh-guild.reclaim')
  const staleResp = await reclaimRoute.fetch(new Request('http://localhost/api/dsh-guild.reclaim', {
    method: 'POST',
    body: JSON.stringify({
      ticketId: tid1,
      fromHolder: 'sess-A',
      expectedEpoch: 1,
      reason: '换人接手',
      holdForHandoff: true,
      cancelRunningTurn: true,
      expectedTurnStartSeq: 0,
    }),
  }))
  const staleJson = await staleResp.json()
  assert.equal(staleJson.ok, true)
  assert.equal(staleJson.reclaim.toHolder, 'guild')
  assert.equal(staleJson.cancelOutcome.requested, false)
  assert.equal(staleJson.cancelOutcome.reason, 'turn_mismatch')
  assert.equal(cancelledWith, null)

  // Exact expectedTurnStartSeq=2 cancels with keepInbox: true and surfaces a lost-ticket pre-step notice.
  await deskTool.execute({ action: 'claim', ticket: tid2 }, { agent: agentA })
  const exactResp = await reclaimRoute.fetch(new Request('http://localhost/api/dsh-guild.reclaim', {
    method: 'POST',
    body: JSON.stringify({
      ticketId: tid2,
      fromHolder: 'sess-A',
      expectedEpoch: 1,
      cancelRunningTurn: true,
      expectedTurnStartSeq: 2,
    }),
  }))
  const exactJson = await exactResp.json()
  assert.equal(exactJson.ok, true)
  assert.equal(exactJson.cancelOutcome.requested, true)
  assert.deepEqual(cancelledWith, { reason: { kind: 'user' }, opts: { keepInbox: true } })

  const decLost = await ctx.emitPreStep(
    { agent: agentA, step: 3, turn: 2, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    makeBaseDecision(),
  )
  assert.equal(decLost.messages.length, 2)
  assert.match(decLost.messages[1].content[0].text, /\[失票\]/)
})

test('HTTP options, frontdesk routing, and spawn-claim enforce orphan prevention, local model isolation, and executable kickoff brief', async t => {
  const createdSessions = []
  const promptedSessions = []
  const selectedModels = []
  let globalDefaultSaved = false

  const { ctx, store } = await setupGuildHost(t, {
    setupCtx(c) {
      c.agentDefaultModel = {
        currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }),
        async saveSelection() {
          globalDefaultSaved = true
        },
      }
      c.agentPresets = {
        defaultId: 'standard',
        async list() {
          return [
            { id: 'standard', name: 'Standard', description: 'Default coding agent' },
            { id: 'minimal', name: 'Minimal', description: 'Lightweight tools' },
          ]
        },
      }
      c.workspaceRegistry = {
        list: () => [{ id: 'ws-1', path: '/tmp/guild-demo', title: 'demo' }],
        get: id => (id === 'ws-1' ? { id: 'ws-1', path: '/tmp/guild-demo', title: 'demo' } : undefined),
      }
      c.sessionController = {
        async modelCatalog() {
          return {
            default: { provider: 'deepseek', model: 'deepseek-chat' },
            routableProviders: ['deepseek', 'leaf'],
            groups: [
              { id: 'deepseek', name: 'DeepSeek', models: [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }] },
              { id: 'leaf', name: 'Leaf', models: [{ id: 'gpt-6.3-astra', name: 'GPT-6.3 Astra' }] },
            ],
            failures: [],
          }
        },
        async create(req) {
          const sid = `sess-new-${createdSessions.length + 1}`
          createdSessions.push({ sessionId: sid, ...req })
          c._agents.set(sid, {
            session: createFakeSession(sid, []),
            status: 'idle',
            model: { select: sel => selectedModels.push({ sessionId: sid, ...sel }) },
          })
          return { sessionId: sid, agentPreset: req.agentPreset ?? 'standard' }
        },
        async rename() {
          return { title: 'ok' }
        },
        async prompt(req) {
          promptedSessions.push(req)
          return { accepted: true }
        },
        async resolveAgent(sid) {
          const agent = c._agents.get(sid)
          return agent ? { agent } : { error: new Error('not found') }
        },
      }
    },
  })

  // 1) Options endpoint exposes presets, model catalog, and workspaces.
  const optResp = await ctx._routes.get('/api/dsh-guild.options').fetch(new Request('http://localhost/api/dsh-guild.options'))
  assert.equal(optResp.status, 200)
  const optJson = await optResp.json()
  assert.equal(optJson.defaultPresetId, 'standard')
  assert.equal(optJson.presets.length, 2)
  assert.equal(optJson.modelCatalog.groups.length, 2)
  assert.equal(optJson.workspaces[0].id, 'ws-1')

  // 2) Frontdesk updateSettings leaves global default untouched.
  const fdResp = await ctx._routes.get('/api/dsh-guild.frontdesk').fetch(new Request('http://localhost/api/dsh-guild.frontdesk', {
    method: 'POST',
    body: JSON.stringify({
      op: 'updateSettings',
      agentPreset: 'minimal',
      provider: 'leaf',
      model: 'gpt-6.3-astra',
      reasoningEffort: 'high',
      maxLetters: 9,
    }),
  }))
  const fdJson = await fdResp.json()
  assert.equal(fdResp.status, 200)
  assert.equal(fdJson.result.config.model, 'gpt-6.3-astra')
  assert.equal(globalDefaultSaved, false)

  // 3) Blocked ticket rejects BEFORE creating any session (zero orphans).
  const [blockedTid, readyTid] = await seedPoolTickets(store, 'R-spawn', ['阻塞公海票', '可领公海票'])
  await store.mutate('amend', { actor: 'frontdesk', id: blockedTid, amendment: { kind: 'blocker', text: '等待前置条件' } })

  const spawnRoute = ctx._routes.get('/api/dsh-guild.spawn-claim')
  const blockedResp = await spawnRoute.fetch(new Request('http://localhost/api/dsh-guild.spawn-claim', {
    method: 'POST',
    body: JSON.stringify({ ticketId: blockedTid, cwd: '/tmp/guild-demo' }),
  }))
  assert.equal(blockedResp.status, 409)
  assert.equal(createdSessions.length, 0)

  // 4) Valid spawn-claim creates session, binds per-session model without mutating global default, and sends valid kickoff brief.
  const readyResp = await spawnRoute.fetch(new Request('http://localhost/api/dsh-guild.spawn-claim', {
    method: 'POST',
    body: JSON.stringify({
      ticketId: readyTid,
      cwd: '/tmp/guild-demo',
      agentPreset: 'minimal',
      provider: 'leaf',
      model: 'gpt-6.3-astra',
      reasoningEffort: 'high',
    }),
  }))
  assert.equal(readyResp.status, 200)
  const readyJson = await readyResp.json()
  assert.equal(readyJson.sessionId, 'sess-new-1')
  assert.equal(readyJson.claim.mode, 'machine')
  assert.equal(readyJson.modelApplied.ok, true)
  assert.equal(readyJson.prompted, true)
  assert.equal(createdSessions[0].workspaceId, 'ws-1')
  assert.equal(selectedModels[0].model, 'gpt-6.3-astra')
  assert.equal(globalDefaultSaved, false)

  // 5) Contract check: parse guild_view instruction out of the kickoff brief and execute it against the real guild_view tool.
  const briefText = promptedSessions[0].content[0].text
  const match = briefText.match(/`guild_view`（scope="([^"]+)", id="([^"]+)"）/)
  assert.ok(match, `kickoff brief must include executable guild_view(scope, id) hint, got:\n${briefText}`)
  const [, briefScope, briefId] = match
  const viewTool = ctx._tools.get('guild_view')
  assert.ok(viewTool.parameters.scope.enum.includes(briefScope), `scope "${briefScope}" must be in guild_view schema enum`)
  assert.equal(briefId, readyTid)

  const spawnedAgent = ctx._agents.get(readyJson.sessionId)
  const executedView = await viewTool.execute({ scope: briefScope, id: briefId }, { agent: spawnedAgent })
  assert.equal(executedView.scope, 'node')
  assert.equal(executedView.node.id, readyTid)
  assert.equal(executedView.node.holder, readyJson.sessionId)
})

test('HTTP edge cases: spawn-claim guards, modelCatalog llm fallback, and non-fatal model/prompt errors', async t => {
  const createdSessions = []
  let resolveCallConfigError = null
  let promptError = null

  const { ctx, store } = await setupGuildHost(t, {
    setupCtx(c) {
      c.agentDefaultModel = { currentSelection: () => ({ provider: 'p-ok', model: 'm-1' }) }
      c.llm = {
        listProviders: () => [{ id: 'p-ok', name: 'OK' }, { id: 'p-bad', name: 'Bad' }],
        async listModels(pid) {
          if (pid === 'p-bad') throw new Error('provider offline')
          return [{ id: 'm-1', name: 'Model 1' }]
        },
        async resolveModelInfo() {
          return { reasoning: { efforts: [{ id: 'high' }], defaultEffort: 'high' } }
        },
        async resolveCallConfig() {
          if (resolveCallConfigError) throw resolveCallConfigError
        },
      }
      c.sessionController = {
        async modelCatalog() {
          throw new Error('catalog unavailable')
        },
        async create(req) {
          const sid = `sess-edge-${createdSessions.length + 1}`
          createdSessions.push({ sessionId: sid, ...req })
          c._agents.set(sid, {
            session: createFakeSession(sid, []),
            status: 'idle',
            model: { select() {} },
          })
          return { sessionId: sid }
        },
        async prompt() {
          if (promptError) throw promptError
        },
      }
    },
  })

  const [heldTid, closedTid, readyTid] = await seedPoolTickets(store, 'R-edge', ['已领票', '已结票', '可用票'])
  await store.mutate('transfer', { ticketId: heldTid, toHolder: 'sess-other' })
  await store.mutate('finish', { ticketId: closedTid, status: 'completed', reply: 'done' })

  // Table-driven pre-spawn rejection cases (must never leave orphan sessions).
  const spawnRoute = ctx._routes.get('/api/dsh-guild.spawn-claim')
  const rejectCases = [
    ['missing ticketId', {}, 400, 'INVALID_INPUT'],
    ['unknown ticket', { ticketId: 'T-missing' }, 404, 'UNKNOWN_TICKET'],
    ['non-ticket node', { ticketId: 'R-edge' }, 400, 'INVALID_INPUT'],
    ['closed ticket', { ticketId: closedTid }, 409, 'TICKET_CLOSED'],
    ['already held ticket', { ticketId: heldTid }, 409, 'TICKET_NOT_IN_POOL'],
    ['stale epoch', { ticketId: readyTid, expectedEpoch: 99 }, 409, 'STALE_EPOCH'],
    ['stale intentRevision', { ticketId: readyTid, expectedIntentRevision: 'rev:stale' }, 409, 'STALE_VIEW'],
  ]
  for (const [label, body, expectedStatus, expectedCode] of rejectCases) {
    const resp = await spawnRoute.fetch(new Request('http://localhost/api/dsh-guild.spawn-claim', {
      method: 'POST',
      body: JSON.stringify(body),
    }))
    const json = await resp.json()
    assert.equal(resp.status, expectedStatus, label)
    assert.equal(json.error.code, expectedCode, label)
  }
  assert.equal(createdSessions.length, 0)

  // modelCatalog falls back to ctx.llm when sessionController.modelCatalog throws, recording provider failures.
  const optResp = await ctx._routes.get('/api/dsh-guild.options').fetch(new Request('http://localhost/api/dsh-guild.options'))
  const optJson = await optResp.json()
  assert.equal(optResp.status, 200)
  assert.deepEqual(optJson.modelCatalog.routableProviders, ['p-ok'])
  assert.equal(optJson.modelCatalog.groups[0].models[0].reasoning.defaultEffort, 'high')
  assert.equal(optJson.modelCatalog.failures.length, 1)
  assert.equal(optJson.modelCatalog.failures[0].id, 'p-bad')

  // Invalid frontdesk op & ticket lookup errors.
  const badOp = await ctx._routes.get('/api/dsh-guild.frontdesk').fetch(new Request('http://localhost/api/dsh-guild.frontdesk', {
    method: 'POST',
    body: JSON.stringify({ op: 'unknownOp' }),
  }))
  assert.equal(badOp.status, 400)
  const missingId = await ctx._routes.get('/api/dsh-guild.ticket').fetch(new Request('http://localhost/api/dsh-guild.ticket'))
  assert.equal(missingId.status, 400)
  const unknownId = await ctx._routes.get('/api/dsh-guild.ticket').fetch(new Request('http://localhost/api/dsh-guild.ticket?id=T-nope'))
  assert.equal(unknownId.status, 404)

  // Model selection failure and kickoff prompt failure are reported cleanly without aborting claim.
  resolveCallConfigError = new Error('model unsupported')
  promptError = new Error('prompt queue full')
  const degradedResp = await spawnRoute.fetch(new Request('http://localhost/api/dsh-guild.spawn-claim', {
    method: 'POST',
    body: JSON.stringify({ ticketId: readyTid, provider: 'p-ok', model: 'm-1' }),
  }))
  const degradedJson = await degradedResp.json()
  assert.equal(degradedResp.status, 200)
  assert.equal(degradedJson.claim.applied, true)
  assert.equal(degradedJson.modelApplied.ok, false)
  assert.match(degradedJson.modelApplied.error, /model unsupported/)
  assert.equal(degradedJson.prompted, false)
  assert.match(degradedJson.promptError, /prompt queue full/)
})
