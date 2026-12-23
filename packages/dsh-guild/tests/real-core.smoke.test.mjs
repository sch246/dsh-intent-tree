import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { apply } from '../index.js'
import { createFakeContext, createFakeSession, makeTempGuild } from './fixtures/fake-host.mjs'

const REAL_CORE_LIB = process.env.DSH_GUILD_CORE_LIB || '/root/dsh/instances/current/home/guild/lib'
const HAS_REAL_CORE = fs.existsSync(path.join(REAL_CORE_LIB, 'store.mjs'))

test('real guild core smoke: dynamic load, claim, correction notice, spawn-claim executable brief, and reclaim', { skip: !HAS_REAL_CORE && `real core lib not found at ${REAL_CORE_LIB}` }, async t => {
  const guildDir = await makeTempGuild('dsh-guild-real-smoke-')
  const ctx = createFakeContext()
  const prompted = []

  ctx.sessionController = {
    async create() {
      const sid = 'sess-real-spawn'
      ctx._agents.set(sid, { session: createFakeSession(sid, []), status: 'idle', model: { select() {} } })
      return { sessionId: sid }
    },
    async rename() {
      return { ok: true }
    },
    async prompt(req) {
      prompted.push(req)
      return { accepted: true }
    },
  }

  t.after(async () => {
    ctx.disposeAll()
    await fsp.rm(guildDir, { recursive: true, force: true })
  })

  await apply(ctx, { guildDir, coreLibDir: REAL_CORE_LIB, deliver: false })

  const { GuildStore } = await import(pathToFileURL(path.join(REAL_CORE_LIB, 'store.mjs')).href)
  const store = new GuildStore(guildDir)
  await store.mutate('root', { session: 'guild', messageId: 'R-real', original: '真实 core 契约冒烟' })
  const { result: grp } = await store.mutate('create', {
    session: 'guild',
    source: 'R-real',
    tasks: [{ task: '真实领票' }, { task: '真实 spawn' }],
    options: { pool: true },
  })
  const [tid1, tid2] = grp.members

  // Native claim + amendment -> pre-step notice
  const sessionA = createFakeSession('sess-real-A', [{ type: 'turn/start', data: { turn: 1 } }])
  const agentA = { session: sessionA, status: 'running' }
  ctx._agents.set('sess-real-A', agentA)
  const claim = await ctx._tools.get('guild_desk').execute({ action: 'claim', ticket: tid1 }, { agent: agentA })
  assert.equal(claim.mode, 'machine')
  assert.equal(claim.holder, 'sess-real-A')

  await store.mutate('amend', { actor: 'frontdesk', id: 'R-real', amendment: { kind: 'correction', text: '真实 core 更正' } })
  const dec = await ctx.emitPreStep(
    { agent: agentA, step: 1, turn: 1, signal: new AbortController().signal, modelSelection: { provider: 'deepseek' } },
    { kind: 'enter', messages: [{ id: 'u1', role: 'user', content: [{ type: 'text', text: 'go' }], source: { kind: 'user' } }] },
  )
  assert.equal(dec.messages.length, 2)
  assert.match(dec.messages[1].content[0].text, /事实更正/)

  // spawn-claim kickoff brief parses and executes against real guild_view + real core
  const spawnResp = await ctx._routes.get('/api/dsh-guild.spawn-claim').fetch(new Request('http://localhost/api/dsh-guild.spawn-claim', {
    method: 'POST',
    body: JSON.stringify({ ticketId: tid2, cwd: '/tmp/work' }),
  }))
  assert.equal(spawnResp.status, 200)
  const spawnJson = await spawnResp.json()
  const match = prompted[0].content[0].text.match(/`guild_view`（scope="([^"]+)", id="([^"]+)"）/)
  assert.ok(match)
  const viewRes = await ctx._tools.get('guild_view').execute(
    { scope: match[1], id: match[2] },
    { agent: ctx._agents.get(spawnJson.sessionId) },
  )
  assert.equal(viewRes.scope, 'node')
  assert.equal(viewRes.node.id, tid2)
  assert.equal(viewRes.node.holder, spawnJson.sessionId)

  // Reclaim tid1 back to guild pool through real core
  const reclaimResp = await ctx._routes.get('/api/dsh-guild.reclaim').fetch(new Request('http://localhost/api/dsh-guild.reclaim', {
    method: 'POST',
    body: JSON.stringify({ ticketId: tid1, fromHolder: 'sess-real-A', expectedEpoch: 1 }),
  }))
  assert.equal(reclaimResp.status, 200)
  const reclaimJson = await reclaimResp.json()
  assert.equal(reclaimJson.reclaim.toHolder, 'guild')
})
