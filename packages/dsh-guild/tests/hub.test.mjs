import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { apply, GuildHubService } from '../index.js'
import { GuildHubStore } from '../src/hub/store.js'
import { createFakeContext, createFakeSession } from './fixtures/fake-host.mjs'

const CONTRACT_CORE_LIB = fileURLToPath(new URL('./fixtures/core-contract', import.meta.url))

async function makeTempSandbox(t, prefix = 'dsh-guild-hub-') {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), prefix))
  const dshHome = path.join(root, 'dsh-home')
  const guildDir = path.join(dshHome, 'guild')
  const wsAlpha = path.join(root, 'ws-alpha')
  const wsBeta = path.join(root, 'ws-beta')
  await Promise.all([
    fsp.mkdir(path.join(guildDir, 'daily'), { recursive: true }),
    fsp.mkdir(path.join(guildDir, 'weekly'), { recursive: true }),
    fsp.mkdir(path.join(dshHome, 'storages', 'session_projcache', 'sessions'), { recursive: true }),
    fsp.mkdir(wsAlpha, { recursive: true }),
    fsp.mkdir(wsBeta, { recursive: true }),
  ])
  t.after(async () => {
    await fsp.rm(root, { recursive: true, force: true })
  })
  return { root, dshHome, guildDir, wsAlpha, wsBeta }
}

async function seedProjcacheSession(dshHome, id, { title, cwd, lastPromptAt = Date.now() }) {
  const filePath = path.join(dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`)
  const payload = {
    version: 7,
    record: {
      identity: { formatVersion: 4, createdAt: lastPromptAt - 1000, cwd },
      rows: {
        title: { ver: 1, seq: 10, val: title },
        sessionListMetadata: { ver: 1, seq: 10, val: { blank: false, lastPromptAt } },
      },
    },
  }
  await fsp.writeFile(filePath, JSON.stringify(payload), 'utf8')
  return filePath
}

test('hub store: append-only log, snapshot rebuild, dedupeKey, manual state, and anti-Inbox-Zero dormant auto-folding', async t => {
  const { guildDir } = await makeTempSandbox(t)
  const hubDir = path.join(guildDir, 'hub')

  let fakeNow = Date.parse('2026-12-20T00:00:00.000Z')
  const store = new GuildHubStore(hubDir, { dormantAfterDays: 7, nowFn: () => fakeNow })

  // 1. Emit entry & verify deduplication on identical dedupeKey
  const e1 = await store.emitEntry({
    text: '把跨工作区线索先丢进集散池，不逼着立刻分类',
    title: '允许线索自然躺着',
    sourceKind: 'manual',
    dedupeKey: 'idea:natural-lie',
  })
  assert.equal(e1.deduplicated, false)
  assert.equal(e1.entry.status, 'inbox')
  assert.equal(e1.revision, 1)

  const e1Dup = await store.emitEntry({
    text: '重复提交应被去重',
    dedupeKey: 'idea:natural-lie',
  })
  assert.equal(e1Dup.deduplicated, true)
  assert.equal(e1Dup.entry.id, e1.entry.id)
  assert.equal(e1Dup.revision, 1)

  // Verify snapshot.json exists and matches events.jsonl
  const snapRaw = JSON.parse(await fsp.readFile(path.join(hubDir, 'snapshot.json'), 'utf8'))
  assert.equal(snapRaw.revision, 1)
  assert.equal(snapRaw.entries.length, 1)

  // 2. Advance clock by 8 days -> entry naturally folds into dormant without mutating events
  fakeNow = Date.parse('2026-12-28T00:00:00.000Z')
  const agedState = await store.loadState()
  assert.equal(agedState.byId.get(e1.entry.id).status, 'dormant')

  // 3. Re-activating to inbox refreshes updatedAt so it stays active
  const revived = await store.setEntryState({ entryId: e1.entry.id, status: 'inbox', actor: 'boss' })
  assert.equal(revived.entry.status, 'inbox')

  // 4. Dismissed stays dismissed
  const dismissed = await store.setEntryState({ entryId: e1.entry.id, status: 'dismissed', actor: 'boss' })
  assert.equal(dismissed.entry.status, 'dismissed')
})

test('intent-tree adapter: routes node & open into real .intent-tree/, peeks live state read-only, and exposes L0 overview', async t => {
  const { dshHome, guildDir, wsAlpha } = await makeTempSandbox(t)
  const service = new GuildHubService({
    guildDir,
    config: { dshHome, workspaces: [{ path: wsAlpha, name: 'Alpha' }] },
  })

  // Before routing, overview exposes uninitialized workspace cleanly WITHOUT creating .intent-tree/
  const before = await service.overview()
  assert.equal(before.workspaces.length, 1)
  assert.equal(before.workspaces[0].name, 'Alpha')
  assert.equal(fs.existsSync(path.join(wsAlpha, '.intent-tree')), false)

  // Emit two hub entries and route one as node, one as open inspiration
  const emittedNode = await service.emit({
    text: '为 Alpha 补齐跨仓协议校验',
    title: '跨仓协议校验',
    originSession: 'sess-origin-1',
    originCwd: wsAlpha,
  })
  const routedNode = await service.route({
    entryId: emittedNode.entry.id,
    sinkId: 'intent-tree',
    target: wsAlpha,
    mode: 'node',
    note: '优先排入待办',
    actor: 'boss',
  })
  assert.equal(routedNode.ok, true)
  assert.match(routedNode.route.ref, /^intent:.*:N-/)
  assert.equal(routedNode.entry.status, 'routed')
  assert.equal(routedNode.route.peek.exists, true)
  assert.equal(routedNode.route.peek.kind, 'node')
  assert.equal(routedNode.route.peek.status, 'debt')

  const emittedOpen = await service.emit({
    text: '也许未来可以让多台机器共享集散池索引',
    title: '多机共享索引灵感',
  })
  const routedOpen = await service.route({
    entryId: emittedOpen.entry.id,
    sinkId: 'workspace-intent-tree', // verifies alias resolution -> canonical 'intent-tree'
    target: wsAlpha,
    mode: 'open',
  })
  assert.equal(routedOpen.route.sinkId, 'intent-tree')
  assert.match(routedOpen.route.ref, /^intent:.*:O-/)
  assert.equal(routedOpen.route.peek.exists, true)
  assert.equal(routedOpen.route.peek.kind, 'open')
  assert.equal(routedOpen.route.peek.status, 'open')

  // Overview now reflects workspace counts, L0 roots, ruleRoots, and live route peek
  const after = await service.overview()
  assert.equal(after.hub.routed.length, 2)
  assert.equal(after.workspaces[0].counts.total, 1)
  assert.equal(after.workspaces[0].counts.open, 1)
  assert.ok(Array.isArray(after.workspaces[0].ruleRoots))
  assert.ok(after.workspaces[0].ruleRoots.length >= 1)
  assert.equal(after.hub.routed[0].routes[0].peek.exists, true)
})

test('sediment adapter: routes to inbox.md & sediment/*.md notes, returns file: ref, peeks & indexes cleanly', async t => {
  const { dshHome, guildDir } = await makeTempSandbox(t)
  const service = new GuildHubService({ guildDir, config: { dshHome } })

  const e1 = await service.emit({
    text: '记得下次核对公开仓 MITNC-1.0 清单',
    title: 'MITNC 复核便签',
    originSession: 'sess-note-1',
    originCwd: '/tmp/sample-ws',
  })

  const rInbox = await service.route({
    entryId: e1.entry.id,
    sinkId: 'sediment',
    target: 'inbox',
    note: '放进顺手便签慢慢看',
  })
  assert.equal(rInbox.ok, true)
  assert.equal(rInbox.route.ref, `file:${path.join(guildDir, 'inbox.md')}`)
  assert.equal(rInbox.route.peek.exists, true)
  const inboxText = await fsp.readFile(path.join(guildDir, 'inbox.md'), 'utf8')
  assert.match(inboxText, /MITNC 复核便签/)
  assert.match(inboxText, /session:sess-note-1/)

  const e2 = await service.emit({
    text: '双视角对偶的核心：同一对象读它是来处，投递给它是去处。',
    title: '双视角对偶备忘',
  })
  const rNote = await service.route({
    entryId: e2.entry.id,
    sinkId: 'sediment',
    target: 'note',
  })
  assert.match(rNote.route.ref, /^file:.*\.md$/)
  assert.equal(rNote.route.peek.exists, true)
  const notePath = rNote.route.ref.slice('file:'.length)
  assert.ok(notePath.startsWith(path.join(guildDir, 'sediment')))
  const noteText = await fsp.readFile(notePath, 'utf8')
  assert.match(noteText, /双视角对偶备忘/)

  const overview = await service.overview()
  assert.ok(overview.sediment.targets.some(t => t.id === 'inbox'))
  assert.ok(overview.sediment.targets.some(t => t.id === 'note'))
  assert.ok(overview.sediment.entries.some(e => e.kind === 'inbox'))
  assert.ok(overview.sediment.entries.some(e => e.kind === 'note'))
})

test('session adapter: non-intrusive session-inbox append, live peek, and fast projcache scan without touching .jsonl.zstd', async t => {
  const { dshHome, guildDir, wsAlpha } = await makeTempSandbox(t)
  const ctx = createFakeContext()

  // Seed a live active agent AND a cached session in session_projcache
  const liveSession = createFakeSession('sess-live-1', [], { cwd: wsAlpha, title: '主线开发会话' })
  ctx._agents.set('sess-live-1', { session: liveSession, status: 'running' })

  await seedProjcacheSession(dshHome, 'cached-uuid-42', {
    title: '历史调研会话（来自 projcache）',
    cwd: wsAlpha,
  })

  // Place a poison .jsonl.zstd under dshHome/sessions/ to prove index() never reads/decompresses it
  const poisonDir = path.join(dshHome, 'sessions', 'fake-ws')
  await fsp.mkdir(poisonDir, { recursive: true })
  await fsp.writeFile(path.join(poisonDir, 'poison.jsonl.zstd'), Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0xff, 0xff]))

  const service = new GuildHubService({ ctx, guildDir, config: { dshHome } })

  const emitted = await service.emit({
    text: '顺手把接口契约同步给正在跑的会话，别打断它当前回合',
    title: '非侵入接口同步',
    originSession: 'sess-sender',
  })

  const routed = await service.route({
    entryId: emitted.entry.id,
    sinkId: 'session',
    target: 'sess-live-1',
    note: '等你忙完再看',
  })
  assert.match(routed.route.ref, /^session:sess-live-1:MSG-/)
  assert.equal(routed.route.peek.exists, true)
  assert.equal(routed.route.peek.deliveryStatus, 'queued')
  assert.equal(routed.route.peek.isActive, true)
  assert.equal(routed.route.peek.sessionState, 'running')

  // Verify live session log was NOT touched, and message landed strictly in hub/session-inbox/
  assert.equal(liveSession.seq, 0)
  const inboxFile = path.join(guildDir, 'hub', 'session-inbox', 'sess-live-1.jsonl')
  assert.equal(fs.existsSync(inboxFile), true)
  const lines = (await fsp.readFile(inboxFile, 'utf8')).trim().split('\n').map(l => JSON.parse(l))
  assert.equal(lines.length, 1)
  assert.equal(lines[0].hubEntryId, emitted.entry.id)
  assert.equal(lines[0].read, false)

  // Verify overview sessions list contains both live active session and fast projcache session
  const overview = await service.overview()
  const liveRow = overview.sessions.find(s => s.id === 'sess-live-1')
  const cachedRow = overview.sessions.find(s => s.id === 'cached-uuid-42')
  assert.ok(liveRow && liveRow.isActive === true)
  assert.ok(cachedRow && cachedRow.isActive === false && cachedRow.title.includes('projcache'))
})

test('daily-awareness adapter & scan-daily: parses ⏳/📝 tails idempotently and marks alreadyInHub', async t => {
  const { dshHome, guildDir } = await makeTempSandbox(t)
  const dailyFile = path.join(guildDir, 'daily', '2026-12-23.md')
  await fsp.writeFile(
    dailyFile,
    [
      '# 冒险者公会日报 · 2026-12-23',
      '',
      '## 眼下小尾巴',
      '- ✅ **已完成事项**：不应该被扫描为断点',
      '- ⏳ **补齐双视角测试**：隔离目录里跑全量协议验证',
      '- 📝 **长期备忘清单**：下周复核文档索引',
      '',
    ].join('\n'),
    'utf8',
  )

  const service = new GuildHubService({ guildDir, config: { dshHome } })

  const ov1 = await service.overview()
  assert.equal(ov1.daily.latestDate, '2026-12-23')
  assert.equal(ov1.daily.latestPath, dailyFile)
  assert.equal(ov1.daily.pendingItems.length, 2)
  assert.equal(ov1.daily.pendingItems.every(i => i.alreadyInHub === false), true)

  // Import only the first item by key
  const firstKey = ov1.daily.pendingItems[0].key
  const scan1 = await service.scanDaily({ keys: [firstKey] })
  assert.equal(scan1.added.length, 1)
  assert.equal(scan1.skippedCount, 0)

  // Import all -> first is skipped idempotently, second is added
  const scan2 = await service.scanDaily({})
  assert.equal(scan2.added.length, 1)
  assert.equal(scan2.skippedCount, 1)

  // Third full scan -> 0 added, 2 skipped
  const scan3 = await service.scanDaily({})
  assert.equal(scan3.added.length, 0)
  assert.equal(scan3.skippedCount, 2)

  const ov2 = await service.overview()
  assert.equal(ov2.daily.pendingItems.every(i => i.alreadyInHub === true), true)
})

test('HTTP contract, cross-domain query, guild_hub tool schema & standalone resilience (with and without legacy guildCore)', async t => {
  const { dshHome, guildDir, wsAlpha } = await makeTempSandbox(t)

  // 1. Standalone mode (NO legacy guildCore lib under guildDir): Hub MUST still mount cleanly!
  const ctxStandalone = createFakeContext()
  t.after(() => ctxStandalone.disposeAll())
  await fsp.writeFile(
    path.join(guildDir, 'daily', '2026-12-23.md'),
    '# 日报\n- ⏳ **独角兽协议**：检查跨模块检索关键字\n',
    'utf8',
  )
  await seedProjcacheSession(dshHome, 'sess-unicorn-99', {
    title: '独角兽协议讨论会话',
    cwd: wsAlpha,
  })

  await apply(ctxStandalone, {
    guildDir,
    dshHome,
    workspaces: [{ path: wsAlpha, name: 'Alpha' }],
  })

  // Legacy tools absent, Hub tool & all 6 HTTP endpoints present!
  assert.equal(ctxStandalone._tools.has('guild_view'), false)
  assert.equal(ctxStandalone._tools.has('guild_hub'), true)
  for (const route of [
    '/api/dsh-guild/hub/overview',
    '/api/dsh-guild/hub/emit',
    '/api/dsh-guild/hub/route',
    '/api/dsh-guild/hub/state',
    '/api/dsh-guild/hub/scan-daily',
    '/api/dsh-guild/hub/query',
  ]) {
    assert.ok(ctxStandalone._routes.has(route), `missing HTTP route ${route}`)
  }

  // Validate guild_hub strict standard JSON Schema
  const hubTool = ctxStandalone._tools.get('guild_hub')
  assert.equal(hubTool.parameters.type, 'object')
  assert.deepEqual(hubTool.parameters.required, ['action'])
  assert.deepEqual(hubTool.parameters.properties.action.enum, [
    'overview',
    'emit',
    'route',
    'state',
    'query',
    'peek',
    'adapters',
    'scan_daily',
  ])
  assert.equal(hubTool.parameters.properties.keys.type, 'array')
  assert.equal(hubTool.parameters.properties.keys.items.type, 'string')
  assert.equal(hubTool.output.schema.type, 'object')
  assert.deepEqual(hubTool.output.schema.required, ['ok', 'action'])

  // Exercise guild_hub tool with automatic originSession & originCwd injection
  const callerSession = createFakeSession('sess-tool-caller', [], { cwd: wsAlpha, title: '调用者会话' })
  const callerAgent = { session: callerSession, status: 'running' }
  const toolEmit = await hubTool.execute(
    { action: 'emit', text: '独角兽协议需要贯通五个域', title: '独角兽协议总纲' },
    { agent: callerAgent },
  )
  assert.equal(toolEmit.ok, true)
  assert.equal(toolEmit.action, 'emit')
  assert.equal(toolEmit.entry.originSession, 'sess-tool-caller')
  assert.equal(toolEmit.entry.originCwd, wsAlpha)

  // Exercise HTTP endpoints end-to-end
  const emitResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/emit').fetch(
    new Request('http://localhost/api/dsh-guild/hub/emit', {
      method: 'POST',
      body: JSON.stringify({ text: '通过 HTTP 发射独角兽协议条目', title: 'HTTP 独角兽' }),
    }),
  )
  assert.equal(emitResp.status, 200)
  const emitJson = await emitResp.json()
  assert.equal(emitJson.ok, true)

  // Route via HTTP into intent-tree and sediment
  const routeResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/route').fetch(
    new Request('http://localhost/api/dsh-guild/hub/route', {
      method: 'POST',
      body: JSON.stringify({
        entryId: emitJson.entry.id,
        sinkId: 'intent-tree',
        target: wsAlpha,
        mode: 'node',
      }),
    }),
  )
  assert.equal(routeResp.status, 200)
  const routeJson = await routeResp.json()
  assert.equal(routeJson.ok, true)
  assert.match(routeJson.route.ref, /^intent:/)

  const routeSedResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/route').fetch(
    new Request('http://localhost/api/dsh-guild/hub/route', {
      method: 'POST',
      body: JSON.stringify({
        entryId: toolEmit.entry.id,
        sinkId: 'sediment',
        target: 'inbox',
      }),
    }),
  )
  assert.equal(routeSedResp.status, 200)

  // Scan daily via HTTP
  const scanResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/scan-daily').fetch(
    new Request('http://localhost/api/dsh-guild/hub/scan-daily', {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  )
  assert.equal(scanResp.status, 200)
  const scanJson = await scanResp.json()
  assert.equal(scanJson.added.length, 1)

  // State transition via HTTP
  const stateResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/state').fetch(
    new Request('http://localhost/api/dsh-guild/hub/state', {
      method: 'POST',
      body: JSON.stringify({ entryId: scanJson.added[0].id, status: 'dormant' }),
    }),
  )
  assert.equal(stateResp.status, 200)
  const stateJson = await stateResp.json()
  assert.equal(stateJson.entry.status, 'dormant')

  // Cross-domain query via HTTP should hit hub, intent-tree, daily-awareness, sediment, and session!
  const queryResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/query').fetch(
    new Request(`http://localhost/api/dsh-guild/hub/query?q=${encodeURIComponent('独角兽')}`),
  )
  assert.equal(queryResp.status, 200)
  const queryJson = await queryResp.json()
  assert.equal(queryJson.ok, true)
  const domains = new Set(queryJson.hits.map(h => h.domain))
  for (const expectedDomain of ['hub', 'intent-tree', 'daily-awareness', 'sediment', 'session']) {
    assert.ok(domains.has(expectedDomain), `expected query hits to include domain "${expectedDomain}", got: ${[...domains]}`)
  }

  // Overview HTTP contract check
  const ovResp = await ctxStandalone._routes.get('/api/dsh-guild/hub/overview').fetch(
    new Request(`http://localhost/api/dsh-guild/hub/overview?q=${encodeURIComponent('独角兽')}&status=`),
  )
  assert.equal(ovResp.status, 200)
  const ovJson = await ovResp.json()
  assert.equal(ovJson.ok, true)
  assert.equal(typeof ovJson.revision, 'number')
  assert.ok(Array.isArray(ovJson.hub.inbox))
  assert.ok(Array.isArray(ovJson.hub.routed))
  assert.ok(Array.isArray(ovJson.hub.dormant))
  assert.equal(typeof ovJson.hub.dismissedCount, 'number')
  assert.equal(ovJson.adapters.length, 4)
  assert.ok(ovJson.query.hits.length >= 5)

  // Error handling check (400 / 404)
  const badEmit = await ctxStandalone._routes.get('/api/dsh-guild/hub/emit').fetch(
    new Request('http://localhost/api/dsh-guild/hub/emit', { method: 'POST', body: JSON.stringify({}) }),
  )
  assert.equal(badEmit.status, 400)
  const missingState = await ctxStandalone._routes.get('/api/dsh-guild/hub/state').fetch(
    new Request('http://localhost/api/dsh-guild/hub/state', {
      method: 'POST',
      body: JSON.stringify({ entryId: 'HUB-nope', status: 'dormant' }),
    }),
  )
  assert.equal(missingState.status, 404)

  // Exercise remaining guild_hub tool actions (peek, adapters, query, state, scan_daily, overview)
  const adaptersRes = await hubTool.execute({ action: 'adapters' }, { agent: callerAgent })
  assert.equal(adaptersRes.adapters.length, 4)
  const peekRes = await hubTool.execute({ action: 'peek', ref: routeJson.route.ref }, { agent: callerAgent })
  assert.equal(peekRes.peek.exists, true)
  const toolQueryRes = await hubTool.execute({ action: 'query', q: '独角兽' }, { agent: callerAgent })
  assert.ok(toolQueryRes.hits.length >= 5)

  // Disposal cleans up all standalone Hub tools & routes
  ctxStandalone.disposeAll()
  assert.equal(ctxStandalone._tools.size, 0)
  assert.equal(ctxStandalone._routes.size, 0)

  // 2. Coexistence mode (WITH legacy guildCore): BOTH Hub and legacy tools/routes mount and dispose cleanly
  const ctxFull = createFakeContext()
  t.after(() => ctxFull.disposeAll())
  await apply(ctxFull, {
    guildDir,
    dshHome,
    coreLibDir: CONTRACT_CORE_LIB,
    deliver: false,
  })
  assert.equal(ctxFull._tools.has('guild_hub'), true)
  assert.equal(ctxFull._tools.has('guild_view'), true)
  assert.equal(ctxFull._tools.has('guild_desk'), true)
  assert.equal(ctxFull._routes.has('/api/dsh-guild/hub/overview'), true)
  assert.equal(ctxFull._routes.has('/api/dsh-guild.board'), true)

  ctxFull.disposeAll()
  assert.equal(ctxFull._tools.size, 0)
  assert.equal(ctxFull._routes.size, 0)
})
