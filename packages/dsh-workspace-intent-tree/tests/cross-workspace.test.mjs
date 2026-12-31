import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

import { IntentTreeService } from '../src/service.js'
import { GLOBAL_WORKSPACE_ID, loadWorkspaceSnapshot } from '../src/ledger.js'
import { httpStatusForError, IntentTreeError } from '../src/schema.js'
import { registerIntentTreeHttpRoutes } from '../src/host/http.js'
import { registerIntentTreeTool } from '../src/host/tools.js'
import { renderIntentTreeOutput } from '../src/host/render-outline.js'
import { loadActivityEvents } from '../src/activity.js'
import { createIntentTreeAdapter } from '../../dsh-guild/src/hub/adapters/intent-tree.js'

function mkTmpDir(prefix = 'it-xws-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function createHttpHarness(service) {
  const routes = new Map()
  const connection = {
    fetch: {
      register(def) {
        routes.set(def.path, def)
        return () => routes.delete(def.path)
      },
    },
  }
  const dispose = registerIntentTreeHttpRoutes(connection, { service })
  const base = 'http://127.0.0.1:3099'
  const baseHeaders = { host: '127.0.0.1:3099', 'sec-fetch-site': 'same-origin' }

  return {
    routes,
    dispose,
    async fetchRoute(routePath, { method = 'GET', query = '', headers = {}, signal } = {}) {
      const def = routes.get(routePath)
      assert.ok(def, `Route ${routePath} should be registered`)
      const url = `${base}${routePath}${query ? `?${query}` : ''}`
      return def.fetch(new Request(url, { method, headers: { ...baseHeaders, ...headers }, signal }))
    },
    async post(routePath, body, headers = {}) {
      const def = routes.get(routePath)
      assert.ok(def, `Route ${routePath} should be registered`)
      const url = `${base}${routePath}`
      const res = await def.fetch(
        new Request(url, {
          method: 'POST',
          headers: { ...baseHeaders, 'content-type': 'application/json', ...headers },
          body: JSON.stringify(body),
        }),
      )
      const data = await res.json().catch(() => null)
      return { status: res.status, data, res }
    },
  }
}

async function readSseUntil(reader, predicate, timeoutMs = 2500) {
  const decoder = new TextDecoder()
  let buf = ''
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now())
    const chunk = await Promise.race([
      reader.read(),
      new Promise(resolve => setTimeout(() => resolve({ timeout: true }), remaining)),
    ])
    if (chunk?.timeout) break
    if (chunk?.done) break
    buf += decoder.decode(chunk.value, { stream: true })
    if (predicate(buf)) return buf
  }
  return buf
}

test('X1. Unified workspace discovery (workspaceRegistry + storages/workspace.json + DSH v4 jsonl/zstd + ghost filter + zero pollution)', async () => {
  const dshHome = mkTmpDir('it-xws-home-')
  const wsReg = mkTmpDir('it-xws-reg-')
  const wsStorage = mkTmpDir('it-xws-storage-')
  const wsV4Plain = mkTmpDir('it-xws-v4plain-')
  const wsV4Zstd = mkTmpDir('it-xws-v4zstd-')
  const wsExtra = mkTmpDir('it-xws-extra-')
  const wsGhost = path.join(dshHome, 'does-not-exist-ghost-dir')

  try {
    // 1. Seed <dshHome>/storages/workspace.json with wsStorage & wsGhost
    fs.mkdirSync(path.join(dshHome, 'storages'), { recursive: true })
    fs.writeFileSync(
      path.join(dshHome, 'storages', 'workspace.json'),
      JSON.stringify({
        tables: {
          workspaces: {
            'ws-storage-id': { id: 'ws-storage-id', title: 'StorageRepo', path: wsStorage, sessionIds: ['sess-storage-1'] },
            'ws-ghost-id': { id: 'ws-ghost-id', title: 'GhostRepo', path: wsGhost },
          },
        },
      }),
      'utf8',
    )

    // 2. Seed DSH v4 bucketed sessions: plain session.v4.jsonl AND compressed session.v4.jsonl.zstd
    const plainSessDir = path.join(dshHome, 'sessions', 'ab', 'ab123456')
    fs.mkdirSync(plainSessDir, { recursive: true })
    fs.writeFileSync(
      path.join(plainSessDir, 'session.v4.jsonl'),
      `${JSON.stringify({ version: 4, sessionId: 'ab123456', cwd: wsV4Plain })}\n`,
      'utf8',
    )

    const zstdSessDir = path.join(dshHome, 'sessions', 'cd', 'cd987654')
    fs.mkdirSync(zstdSessDir, { recursive: true })
    const zstdHeader = Buffer.from(`${JSON.stringify({ version: 4, sessionId: 'cd987654', cwd: wsV4Zstd })}\n`, 'utf8')
    const compressed = typeof zlib.zstdCompressSync === 'function' ? zlib.zstdCompressSync(zstdHeader) : null
    if (compressed) {
      fs.writeFileSync(path.join(zstdSessDir, 'session.v4.jsonl.zstd'), compressed)
    } else {
      fs.writeFileSync(path.join(zstdSessDir, 'session.v4.jsonl'), zstdHeader)
    }

    const ctx = {
      workspaceRegistry: {
        list: () => [
          { id: 'ws-reg-id', title: 'RegRepo', path: wsReg, sessionIds: ['sess-reg-live'] },
          { id: 'ws-ghost-reg', title: 'GhostReg', path: wsGhost },
        ],
      },
      agents: {
        list: () => [{ session: { id: 'sess-reg-live', header: { cwd: wsReg } }, status: 'running' }],
      },
    }

    const service = new IntentTreeService({
      ctx,
      dshHome,
      defaultWorkspace: wsReg,
      extraWorkspaces: [wsExtra],
      trackLiveSessions: false,
      provideService: false,
    })

    // Initialize only wsReg with 1 running node
    await service.execute({
      action: 'create',
      workspace: wsReg,
      title: '活跃主线',
      status: 'running',
      actorRole: 'user',
    })

    // Call list_workspaces tool action + HTTP GET .workspaces
    const toolRes = await service.execute({ action: 'list_workspaces', cwd: wsReg, actorRole: 'agent' })
    assert.equal(toolRes.ok, true)
    assert.equal(toolRes.action, 'list_workspaces')
    assert.equal(toolRes.currentWorkspace, fs.realpathSync(wsReg))

    const http = createHttpHarness(service)
    try {
      const resp = await http.fetchRoute('/api/dsh-intent-tree.workspaces')
      assert.equal(resp.status, 200)
      const json = await resp.json()
      assert.equal(json.ok, true)

      const byPath = new Map(json.workspaces.map(w => [w.path, w]))
      assert.equal(byPath.has(wsGhost), false, 'Ghost directories must be filtered out')
      assert.equal(byPath.has(fs.realpathSync(wsReg)), true)
      assert.equal(byPath.has(fs.realpathSync(wsStorage)), true)
      assert.equal(byPath.has(fs.realpathSync(wsV4Plain)), true)
      assert.equal(byPath.has(fs.realpathSync(wsV4Zstd)), true)
      assert.equal(byPath.has(fs.realpathSync(wsExtra)), true)

      const regItem = byPath.get(fs.realpathSync(wsReg))
      assert.equal(regItem.workspaceId, 'ws-reg-id')
      assert.equal(regItem.title, 'RegRepo')
      assert.equal(regItem.name, 'RegRepo')
      assert.equal(regItem.initialized, true)
      assert.equal(regItem.runningCount, 1)
      assert.equal(regItem.activeCount, 1)
      assert.equal(regItem.totalCount, 1)
      assert.equal(regItem.isEmpty, false)

      const storageItem = byPath.get(fs.realpathSync(wsStorage))
      assert.equal(storageItem.workspaceId, 'ws-storage-id')
      assert.equal(storageItem.title, 'StorageRepo')
      assert.equal(storageItem.initialized, false)
      assert.equal(storageItem.totalCount, 0)
      assert.equal(storageItem.isEmpty, true)
      assert.ok(storageItem.sessionIds.includes('sess-storage-1'))

      // Verify zero disk pollution across ALL uninitialized workspaces
      for (const dir of [wsStorage, wsV4Plain, wsV4Zstd, wsExtra]) {
        assert.equal(fs.existsSync(path.join(dir, '.intent-tree')), false, `${dir} must remain unpolluted`)
      }

      // Render outline for list_workspaces
      const rendered = renderIntentTreeOutput({ action: 'list_workspaces' }, toolRes)[0].text
      assert.match(rendered, /已知工作区/)
      assert.match(rendered, /RegRepo/)
      assert.match(rendered, /StorageRepo/)
      assert.match(rendered, /未建树/)
    } finally {
      http.dispose()
      service.dispose()
    }
  } finally {
    for (const d of [dshHome, wsReg, wsStorage, wsV4Plain, wsV4Zstd, wsExtra]) {
      fs.rmSync(d, { recursive: true, force: true })
    }
  }
})

test('X2. Frictionless workspace resolution (caller cwd relative, workspaceId, unique basename/title, ambiguous/unknown errors) & zero read-only pollution', async () => {
  const root = mkTmpDir('it-xws-res-')
  const wsA = path.join(root, 'alpha-repo')
  const wsB = path.join(root, 'beta-repo')
  const wsDup1 = path.join(root, 'group1', 'shared-name')
  const wsDup2 = path.join(root, 'group2', 'shared-name')
  fs.mkdirSync(wsA, { recursive: true })
  fs.mkdirSync(wsB, { recursive: true })
  fs.mkdirSync(wsDup1, { recursive: true })
  fs.mkdirSync(wsDup2, { recursive: true })

  try {
    let registeredTool = null
    const ctx = {
      workspaceRegistry: {
        list: () => [
          { id: 'id-alpha', title: 'Alpha Project', path: wsA },
          { id: 'id-beta', title: 'Beta Project', path: wsB },
          { id: 'id-dup1', title: 'Shared', path: wsDup1 },
          { id: 'id-dup2', title: 'Shared', path: wsDup2 },
        ],
      },
      tools: {
        register(def) {
          registeredTool = def
          return () => {}
        },
      },
    }

    const service = new IntentTreeService({
      ctx,
      defaultWorkspace: wsA,
      trackLiveSessions: false,
      provideService: false,
    })
    registerIntentTreeTool(ctx, { service })

    try {
      // 1. Relative path resolved from caller session cwd (wsA -> ../beta-repo => wsB), NOT host process.cwd()
      const relSnap = await registeredTool.execute(
        { action: 'snapshot', workspace: '../beta-repo' },
        { agent: { session: { id: 'sess-alpha', header: { cwd: wsA } } } },
      )
      assert.equal(relSnap.ok, true)
      assert.equal(relSnap.snapshot.workspacePath, fs.realpathSync(wsB))
      assert.equal(relSnap.snapshot.initialized, false)
      assert.equal(fs.existsSync(path.join(wsB, '.intent-tree')), false)

      // 2. Explicit workspaceId via AI tool (must NOT be overwritten by caller cwd!)
      const idSnap = await registeredTool.execute(
        { action: 'snapshot', workspaceId: 'id-beta' },
        { agent: { session: { id: 'sess-alpha', header: { cwd: wsA } } } },
      )
      assert.equal(idSnap.ok, true)
      assert.equal(idSnap.snapshot.workspacePath, fs.realpathSync(wsB))

      // 3. Unique title & unique basename resolution
      assert.equal(service.resolveWorkspacePath({ workspace: 'Beta Project', cwd: wsA }), fs.realpathSync(wsB))
      assert.equal(service.resolveWorkspacePath({ workspace: 'beta-repo', cwd: wsA }), fs.realpathSync(wsB))
      assert.equal(service.resolveWorkspacePath({ workspace: 'id-beta', cwd: wsA }), fs.realpathSync(wsB))

      // 4. Ambiguous name throws AMBIGUOUS_WORKSPACE with matches list
      assert.throws(
        () => service.resolveWorkspacePath({ workspace: 'Shared', cwd: wsA }),
        err => err?.code === 'AMBIGUOUS_WORKSPACE' && err?.details?.matches?.length === 2,
      )

      // 5. Unknown workspace / workspaceId throws UNKNOWN_WORKSPACE with candidates
      assert.throws(
        () => service.resolveWorkspacePath({ workspace: 'nonexistent-xyz', cwd: wsA }),
        err => err?.code === 'UNKNOWN_WORKSPACE' && Array.isArray(err?.details?.candidates),
      )
      assert.throws(
        () => service.resolveWorkspacePath({ workspaceId: 'id-missing', cwd: wsA }),
        err => err?.code === 'UNKNOWN_WORKSPACE',
      )

      // 6. All read-only actions + claim on uninitialized wsB never create .intent-tree/
      for (const act of ['snapshot', 'overview', 'inbox', 'canon']) {
        const res = await service.execute({ action: act, workspace: wsB, actorRole: 'agent' })
        assert.equal(res.ok, true)
      }
      await service.execute({ action: 'claim', workspace: wsB, sessionId: 'sess-alpha', nodeIds: ['N-none'], actorRole: 'agent' })
      assert.equal(fs.existsSync(path.join(wsB, '.intent-tree')), false, 'Read-only actions & claim must not pollute uninitialized workspace')
    } finally {
      service.dispose()
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('X3. Cross-workspace dependsOn real blocking/unlocking, finish originCwd evidence, decide cross-workspace notice, __global__ inspect cwd & outline cross-link fix', async () => {
  const dshHome = mkTmpDir('it-xws-core-home-')
  const wsUp = mkTmpDir('it-xws-up-')
  const wsDown = mkTmpDir('it-xws-down-')
  const wsCaller = mkTmpDir('it-xws-caller-')

  try {
    const notifications = []
    const createdInspectorReqs = []
    const ctx = {
      workspaceRegistry: {
        list: () => [
          { id: 'ws-up', title: 'Upstream', path: wsUp, sessionIds: ['sess-up'] },
          { id: 'ws-down', title: 'Downstream', path: wsDown, sessionIds: ['sess-down'] },
          { id: 'ws-caller', title: 'Caller', path: wsCaller, sessionIds: ['sess-caller'] },
        ],
      },
      sessionController: {
        async create(req) {
          createdInspectorReqs.push(req)
          return { sessionId: `insp-sess-${createdInspectorReqs.length}` }
        },
        async prompt() {
          return { ok: true }
        },
      },
    }

    const service = new IntentTreeService({
      ctx,
      dshHome,
      defaultWorkspace: wsCaller,
      extraWorkspaces: [wsUp, wsDown],
      sessionNotifier: async (payload) => {
        notifications.push(payload)
        return { status: 'notified' }
      },
      trackLiveSessions: false,
      provideService: false,
    })

    try {
      const realUp = fs.realpathSync(wsUp)
      const realDown = fs.realpathSync(wsDown)
      const realCaller = fs.realpathSync(wsCaller)

      // 1. Upstream node (running) & Downstream node depending on upstream via ws:<realUp>::<upId>
      const upCreated = await service.execute({
        action: 'create',
        workspace: realUp,
        title: '上游接口',
        status: 'running',
        holder: 'sess-up',
        actorRole: 'user',
      })
      const upId = upCreated.result.nodeId

      const downCreated = await service.execute({
        action: 'create',
        workspace: realDown,
        title: '下游集成',
        status: 'running',
        holder: 'sess-caller',
        dependsOn: [`ws:${realUp}::${upId}`],
        actorRole: 'user',
      })
      const downId = downCreated.result.nodeId
      const downNodeBlocked = downCreated.snapshot.nodes.find(n => n.id === downId)
      assert.equal(downNodeBlocked.status, 'blocked', 'Unsatisfied cross-workspace dependsOn must block downstream node')
      assert.equal(downNodeBlocked.unmetCrossDependencies.length, 1)
      assert.equal(downNodeBlocked.unmetCrossDependencies[0].nodeId, upId)

      // 2. Finish downstream BEFORE upstream is accepted -> must reject with DEPENDENCY_UNMET
      const callerProof = path.join(realCaller, 'caller-proof.md')
      fs.writeFileSync(callerProof, '# Cross-workspace verification proof\n', 'utf8')
      await assert.rejects(
        () => service.execute({
          action: 'finish',
          workspace: realDown,
          id: downId,
          evidence: 'caller-proof.md',
          reply: '提前强行完工',
          originCwd: realCaller,
          cwd: realCaller,
          sessionId: 'sess-caller',
          actor: 'sess-caller',
          actorRole: 'agent',
        }),
        err => err?.code === 'DEPENDENCY_UNMET',
      )

      // 3. Render global outline and verify cross-links show real node IDs (NOT '?') + titles + unsatisfied marker
      const fedOutlineRes = await service.execute({ action: 'snapshot', scope: 'global', actorRole: 'agent' })
      const outlineText = renderIntentTreeOutput({ action: 'snapshot', scope: 'global' }, fedOutlineRes)[0].text
      assert.match(outlineText, new RegExp(downId))
      assert.match(outlineText, new RegExp(upId))
      assert.doesNotMatch(outlineText, /::\?/)

      // 4. Finish upstream (with proof file in upstream) -> downstream automatically unlocks on read!
      fs.writeFileSync(path.join(realUp, 'up-proof.txt'), 'upstream done\n', 'utf8')
      await service.execute({
        action: 'finish',
        workspace: realUp,
        id: upId,
        evidence: 'up-proof.txt',
        reply: '上游接口完成',
        actor: 'sess-up',
        sessionId: 'sess-up',
        actorRole: 'agent',
      })

      const downSnapAfter = loadWorkspaceSnapshot(realDown, { dshHome })
      const downNodeUnlocked = downSnapAfter.nodes.find(n => n.id === downId)
      assert.equal(downNodeUnlocked.status, 'running', 'Downstream node must unlock once remote dependency is accepted')
      assert.equal(downNodeUnlocked.unmetCrossDependencies, undefined)

      // 5. Cross-workspace claim (no local turn events) + cross-workspace finish using relative evidence file in caller originCwd!
      const claimRes = await service.execute({
        action: 'claim',
        workspace: realDown,
        nodeIds: [downId],
        mode: 'replace',
        note: '跨区集成收尾',
        originCwd: realCaller,
        cwd: realCaller,
        sessionId: 'sess-caller',
        actor: 'sess-caller',
        actorRole: 'agent',
      })
      assert.equal(claimRes.ok, true)
      assert.equal(claimRes.activeSpan?.originWorkspace, realCaller)
      assert.equal(claimRes.activeSpan?.crossWorkspace, true)

      const downFinished = await service.execute({
        action: 'finish',
        workspace: realDown,
        id: downId,
        evidence: 'caller-proof.md',
        reply: '跨工作区集成完工',
        originCwd: realCaller,
        cwd: realCaller,
        sessionId: 'sess-caller',
        actor: 'sess-caller',
        actorRole: 'agent',
      })
      assert.equal(downFinished.ok, true)
      assert.equal(downFinished.result.status, 'accepted')

      // Verify activity.jsonl recorded originWorkspace and folded deterministically without local turn events
      const downActivityEvents = loadActivityEvents(path.join(realDown, '.intent-tree'))
      assert.ok(downActivityEvents.some(e => e.type === 'claim' && e.sid === 'sess-caller' && e.originWorkspace === realCaller))
      assert.ok(downActivityEvents.some(e => e.type === 'touch' && e.sid === 'sess-caller' && e.originWorkspace === realCaller))
      const foldedAct = service.getActivity({ workspace: realDown, sessionId: 'sess-caller', includeBackfill: false })
      assert.equal(foldedAct.ok, true)
      assert.ok(foldedAct.spansBySession['sess-caller']?.length >= 1)
      assert.equal(foldedAct.spansBySession['sess-caller'][0].originWorkspace, realCaller)
      assert.equal(foldedAct.spansBySession['sess-caller'][0].crossWorkspace, true)
      assert.equal(foldedAct.spansBySession['sess-caller'][0].open, false, 'Span should close cleanly after finishing claimed node')

      // 6. Cross-workspace decide notification includes explicit workspace path / scope="global"
      const decNode = await service.execute({
        action: 'create',
        workspace: realDown,
        title: '跨区决策',
        status: 'needs_decision',
        holder: 'sess-caller',
        decisionQuestion: '选择跨区策略？',
        decisionOptions: [
          { id: 'opt-a', label: '方案A', summary: '推进A', recommended: true, effect: 'approve' },
          { id: 'opt-b', label: '方案B', summary: '退回B', effect: 'reject' },
        ],
        actorRole: 'user',
      })
      await service.execute({
        action: 'decide',
        workspace: realDown,
        id: decNode.result.nodeId,
        optionId: 'opt-a',
        actorRole: 'user',
      })
      assert.equal(notifications.length, 1)
      assert.equal(notifications[0].sessionId, 'sess-caller')
      assert.equal(notifications[0].isCrossWorkspace, true)
      assert.match(notifications[0].text, new RegExp(realDown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))

      // 7. __global__ inspect dispatches with a real filesystem cwd (NEVER '__global__')
      const gNode = await service.execute({
        action: 'create',
        scope: 'global',
        title: '全局架构验收',
        status: 'running',
        holder: 'sess-up',
        actorRole: 'user',
      })
      const inspRes = await service.execute({
        action: 'inspect',
        scope: 'global',
        id: gNode.result.nodeId,
        cwd: realCaller,
        actor: 'user',
        actorRole: 'user',
      })
      assert.equal(inspRes.ok, true)
      assert.equal(createdInspectorReqs.length, 1)
      assert.notEqual(createdInspectorReqs[0].cwd, GLOBAL_WORKSPACE_ID)
      assert.equal(createdInspectorReqs[0].cwd, realCaller)
    } finally {
      service.dispose()
    }
  } finally {
    for (const d of [dshHome, wsUp, wsDown, wsCaller]) {
      fs.rmSync(d, { recursive: true, force: true })
    }
  }
})

test('X4. Global SSE (workspace=* / scope=global) pushes debounced global-update AND uninitialized single-workspace SSE catches external .intent-tree/ creation', async () => {
  const dshHome = mkTmpDir('it-xws-sse-home-')
  const wsA = mkTmpDir('it-xws-sse-a-')
  const wsB = mkTmpDir('it-xws-sse-b-')
  const wsUninit = mkTmpDir('it-xws-sse-uninit-')

  try {
    const service = new IntentTreeService({
      dshHome,
      defaultWorkspace: wsA,
      extraWorkspaces: [wsA, wsB, wsUninit],
      trackLiveSessions: false,
      provideService: false,
    })
    const http = createHttpHarness(service)

    try {
      // 1. Global SSE via workspace=*
      const acGlobal = new AbortController()
      const respGlobal = await http.fetchRoute('/api/dsh-intent-tree.events', {
        query: 'workspace=*',
        signal: acGlobal.signal,
      })
      assert.equal(respGlobal.status, 200)
      const readerGlobal = respGlobal.body.getReader()
      const readyText = await readSseUntil(readerGlobal, s => s.includes('event: ready'))
      assert.match(readyText, /event: ready/)
      assert.match(readyText, /"scope":"global"/)

      // Mutate wsA and wsB back-to-back -> should coalesce into global-update
      await service.execute({ action: 'create', workspace: wsA, title: 'SSE测试A', actorRole: 'user' })
      await service.execute({ action: 'create', workspace: wsB, title: 'SSE测试B', actorRole: 'user' })

      const updateText = await readSseUntil(readerGlobal, s => s.includes('event: global-update'), 2000)
      assert.match(updateText, /event: global-update/)
      const dataLine = updateText.split('\n').find(l => l.startsWith('data: ') && l.includes('"global-update"'))
      assert.ok(dataLine)
      const payload = JSON.parse(dataLine.slice('data: '.length))
      assert.equal(payload.type, 'global-update')
      assert.ok(payload.workspaces.includes(fs.realpathSync(wsA)))
      assert.ok(payload.workspaces.includes(fs.realpathSync(wsB)))
      acGlobal.abort()
      await readerGlobal.cancel().catch(() => {})

      // 2. Single-workspace SSE on UNINITIALIZED wsUninit (must NOT create .intent-tree/ on connect, yet catches out-of-process write!)
      const acUninit = new AbortController()
      const respUninit = await http.fetchRoute('/api/dsh-intent-tree.events', {
        query: `workspace=${encodeURIComponent(wsUninit)}`,
        signal: acUninit.signal,
      })
      assert.equal(respUninit.status, 200)
      const readerUninit = respUninit.body.getReader()
      const uninitReady = await readSseUntil(readerUninit, s => s.includes('event: ready'))
      assert.match(uninitReady, /"initialized":false/)
      assert.equal(fs.existsSync(path.join(wsUninit, '.intent-tree')), false, 'Connecting SSE to uninitialized workspace must not create .intent-tree/')

      // Simulate out-of-process writer via a completely separate IntentTreeService instance!
      const externalSvc = new IntentTreeService({
        dshHome,
        defaultWorkspace: wsUninit,
        trackLiveSessions: false,
        provideService: false,
      })
      try {
        await externalSvc.execute({
          action: 'create',
          workspace: wsUninit,
          title: '外部进程首写',
          actorRole: 'user',
        })
      } finally {
        externalSvc.dispose()
      }

      const extRevText = await readSseUntil(readerUninit, s => s.includes('event: revision'), 2500)
      assert.match(extRevText, /event: revision/, 'Parent-dir watcher must detect newly created .intent-tree/ from external process')
      assert.match(extRevText, /"revision":1/)
      acUninit.abort()
      await readerUninit.cancel().catch(() => {})
    } finally {
      http.dispose()
      service.dispose()
    }
  } finally {
    for (const d of [dshHome, wsA, wsB, wsUninit]) {
      fs.rmSync(d, { recursive: true, force: true })
    }
  }
})

test('X5. IntentTreeService ctx.provide("intentTree") singleton is reused by dsh-guild adapter (firing live SSE) & fallback disposes cleanly', async () => {
  const ws = mkTmpDir('it-xws-guild-')
  try {
    const provided = new Map()
    const ctx = {
      provide(name, val) {
        provided.set(name, val)
        return () => provided.delete(name)
      },
      get(name) {
        return provided.get(name)
      },
    }

    // 1. Singleton reuse path: host IntentTreeService provides itself on ctx
    const hostService = new IntentTreeService({
      ctx,
      defaultWorkspace: ws,
      trackLiveSessions: false,
      provideService: true,
    })
    assert.equal(ctx.get('intentTree'), hostService)

    const emitted = []
    const unsub = hostService.subscribeGlobal((evt) => emitted.push(evt))

    const adapter = createIntentTreeAdapter({ ctx })
    const routed = await adapter.route({
      entry: { id: 'HUB-1', title: '公会路由测试', summary: '经宿主单例入树', userQuote: '请复用单例' },
      target: ws,
      mode: 'node',
    })
    assert.ok(routed.createdId)
    assert.equal(emitted.length, 1, 'Routing through host singleton must emit live SSE revision event!')
    assert.equal(emitted[0].workspace, fs.realpathSync(ws))

    unsub()
    hostService.dispose()
    assert.equal(ctx.get('intentTree'), undefined, 'dispose() must clean up ctx.provide registration')

    // 2. Fallback path when no host singleton exists: must NOT subscribe to live ctx.on events
    let onCalls = 0
    const bareCtx = {
      on() {
        onCalls += 1
        return () => {}
      },
    }
    const fallbackAdapter = createIntentTreeAdapter({ ctx: bareCtx })
    const routed2 = await fallbackAdapter.route({
      entry: { id: 'HUB-2', title: '回退无泄漏', summary: '临时实例需关闭', userQuote: '不泄漏监听器' },
      target: ws,
      mode: 'open',
    })
    assert.ok(routed2.createdId)
    assert.equal(onCalls, 0, 'Temporary fallback IntentTreeService must use trackLiveSessions:false and register zero ctx.on listeners')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('X6. Reviewer hardening: HTTP originCwd sandbox strip, AMBIGUOUS_WORKSPACE 400, slug-bucket non-starvation, satisfied parity & outline rendering', async () => {
  const root = mkTmpDir('it-xws-x6-')
  const dshHome = path.join(root, 'dsh-home')
  const wsA = path.join(root, 'ws-a')
  const wsB = path.join(root, 'ws-b')
  const outsideDir = path.join(root, 'outside-secret')
  fs.mkdirSync(dshHome, { recursive: true })
  fs.mkdirSync(wsA, { recursive: true })
  fs.mkdirSync(wsB, { recursive: true })
  fs.mkdirSync(outsideDir, { recursive: true })

  const outsideFile = path.join(outsideDir, 'secret.txt')
  fs.writeFileSync(outsideFile, 'outside evidence should never pass via spoofed originCwd=/\n', 'utf8')

  // Create 8 workspace-slug buckets with 25 sessions each (200 sessions total > old 160 cap!) to prove zero bucket starvation
  const bucketWsList = []
  for (let i = 0; i < 8; i += 1) {
    const bw = path.join(root, `slug-ws-${i}`)
    fs.mkdirSync(bw, { recursive: true })
    bucketWsList.push(fs.realpathSync(bw))
    const slugDir = path.join(dshHome, 'sessions', `--slug-ws-${i}--`)
    for (let j = 0; j < 25; j += 1) {
      const sDir = path.join(slugDir, `sess-${i}-${j}`)
      fs.mkdirSync(sDir, { recursive: true })
      fs.writeFileSync(
        path.join(sDir, 'session.v4.jsonl'),
        `${JSON.stringify({ type: 'session_header', sessionId: `sess-${i}-${j}`, cwd: bw })}\n`,
        'utf8',
      )
    }
  }

  let service
  let harness
  try {
    // 1. AMBIGUOUS_WORKSPACE maps to HTTP 400
    assert.equal(httpStatusForError(new IntentTreeError('AMBIGUOUS_WORKSPACE', 'ambiguous')), 400)

    service = new IntentTreeService({
      dshHome,
      defaultWorkspace: wsA,
      extraWorkspaces: [wsA, wsB],
      trackLiveSessions: false,
      provideService: false,
    })

    // 2. All 8 workspace-slug buckets discovered (no starvation of later buckets)
    const listed = await service.execute({ action: 'list_workspaces', workspace: wsA })
    const foundPaths = new Set(listed.workspaces.map(w => w.path))
    for (const bw of bucketWsList) {
      assert.ok(foundPaths.has(bw), `Slug bucket workspace ${bw} must not be starved`)
    }

    // 3. Non-boss HTTP agent cannot spoof originCwd: "/" or "/etc" to escape evidence sandbox
    const created = await service.execute({
      action: 'create',
      workspace: wsA,
      title: '沙箱测试',
      summary: '禁止 HTTP agent 伪造 originCwd',
      status: 'running',
      holder: 'http-agent',
      actor: 'http-agent',
      actorRole: 'agent',
    })
    const nodeId = created.result.nodeId

    harness = createHttpHarness(service)
    const outsideSystemFile = '/etc/hosts'
    assert.ok(fs.existsSync(outsideSystemFile), '/etc/hosts should exist on Linux host for sandbox escape test')
    const spoofRes = await harness.post(
      '/api/dsh-intent-tree.action',
      {
        action: 'finish',
        workspace: wsA,
        id: nodeId,
        evidence: outsideSystemFile,
        originCwd: '/',
        cwd: '/etc',
        reply: 'attempting sandbox escape',
        actor: 'http-agent',
      },
      { 'x-dsh-agent': '1' },
    )
    assert.equal(spoofRes.status, 400, 'Spoofed originCwd="/" on HTTP agent finish must be stripped and rejected')
    assert.equal(spoofRes.data?.error?.code, 'EVIDENCE_REQUIRED')

    // Also verify defense-in-depth directly on service.execute with originCwd: "/"
    await assert.rejects(
      () => service.execute({
        action: 'finish',
        workspace: wsA,
        id: nodeId,
        evidence: outsideSystemFile,
        originCwd: '/',
        reply: 'direct root escape attempt',
        actor: 'http-agent',
        actorRole: 'agent',
      }),
      (err) => err?.code === 'EVIDENCE_REQUIRED',
      'normalizeExtraEvidenceRoots must reject filesystem root "/" even on direct service calls',
    )

    // 4. _extractCrossWorkspaceLinks satisfied matches isDependencySatisfied (cancelled without waive -> satisfied=false)
    const up = await service.execute({
      action: 'create',
      workspace: wsA,
      title: '上游取消',
      summary: '测试取消不满足依赖',
      status: 'running',
      actor: 'boss',
      actorRole: 'user',
    })
    const upId = up.result.nodeId
    await service.execute({
      action: 'archive',
      workspace: wsA,
      id: upId,
      reason: 'cancelled',
      actor: 'boss',
      actorRole: 'user',
    })
    const realA = fs.realpathSync(wsA)
    await service.execute({
      action: 'create',
      workspace: wsB,
      title: '下游依赖取消',
      summary: '依赖未 waive 的已取消节点',
      status: 'running',
      dependsOn: [`ws:${realA}::${upId}`],
      actor: 'boss',
      actorRole: 'user',
    })
    const fed = service.getGlobalFederation({ detail: 'full', refresh: true })
    const cancelledLink = fed.crossLinks.find(l => l.fromWorkspace === fs.realpathSync(wsB) && l.toNodeId === upId)
    assert.ok(cancelledLink, 'Cross-link to archived upstream node must exist')
    assert.equal(cancelledLink.satisfied, false, 'Cancelled upstream without waive must NOT be marked satisfied=true')

    // 5. renderIntentTreeOutput renders claim, split, and read(openId) accurately
    const claimRes = await service.execute({
      action: 'claim',
      workspace: wsA,
      nodeIds: [nodeId],
      mode: 'replace',
      note: '正在攻关沙箱',
      sessionId: 'sess-outline-1',
      actor: 'sess-outline-1',
      actorRole: 'agent',
    })
    const claimOutline = renderIntentTreeOutput({ action: 'claim' }, claimRes)[0].text
    assert.ok(claimOutline.includes(nodeId), `claim outline should include ${nodeId}: ${claimOutline}`)
    assert.ok(claimOutline.includes('正在攻关沙箱'), `claim outline should include note: ${claimOutline}`)
    assert.ok(!claimOutline.includes('(已清空)'), 'claim outline must not show (已清空) when nodes were claimed')

    const splitRes = await service.execute({
      action: 'split',
      workspace: wsA,
      id: nodeId,
      tasks: [{ title: '拆分任务A', summary: '子任务A' }],
      actor: 'boss',
      actorRole: 'user',
    })
    const splitOutline = renderIntentTreeOutput({ action: 'split' }, splitRes)[0].text
    assert.ok(splitOutline.includes(splitRes.result.createdIds[0]), `split outline should render createdIds: ${splitOutline}`)

    const openCreated = await service.execute({
      action: 'open',
      workspace: wsA,
      title: '灵感卡片测试',
      text: '验证 read(openId) 大纲渲染',
      anchorNodeId: nodeId,
      actor: 'boss',
      actorRole: 'user',
    })
    const readOpenRes = await service.execute({
      action: 'read',
      workspace: wsA,
      openId: openCreated.result.openId,
    })
    const readOpenOutline = renderIntentTreeOutput({ action: 'read' }, readOpenRes)[0].text
    assert.ok(readOpenOutline.includes('灵感卡片测试'), `read(openId) outline should include open title: ${readOpenOutline}`)
    assert.ok(readOpenOutline.includes(openCreated.result.openId), `read(openId) outline should include openId: ${readOpenOutline}`)
    assert.ok(!readOpenOutline.includes('(undefined)'), `read(openId) outline must not print (undefined): ${readOpenOutline}`)
  } finally {
    harness?.dispose()
    service?.dispose()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
