import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { IntentTreeService } from '../src/service.js'
import {
  GLOBAL_WORKSPACE_ID,
  ensureWorkspaceLedger,
  loadGlobalViewState,
  loadWorkspaceSnapshot,
} from '../src/ledger.js'
import { registerIntentTreeHttpRoutes, UI_TOKEN_HEADER } from '../src/host/http.js'
import { registerIntentTreeTool } from '../src/host/tools.js'

function mkTmpDir(prefix = 'it-fed-') {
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

  async function req(routePath, { method = 'GET', query = '', body = undefined, headers = {} } = {}) {
    const def = routes.get(routePath)
    assert.ok(def, `Route ${routePath} should be registered`)
    const url = `http://127.0.0.1:3083${routePath}${query ? `?${query}` : ''}`
    const init = {
      method,
      headers: {
        host: '127.0.0.1:3083',
        ...headers,
      },
    }
    if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers['content-type'] = 'application/json'
    }
    const request = new Request(url, init)
    const response = await def.fetch(request)
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    return { status: response.status, headers: response.headers, text, json, response }
  }

  async function bossHeaders() {
    const res = await req('/api/dsh-intent-tree.global', {
      headers: {
        origin: 'http://127.0.0.1:3083',
        'sec-fetch-site': 'same-origin',
      },
    })
    const token = res.headers.get(UI_TOKEN_HEADER)
    assert.ok(token, 'Trusted Web UI read on /api/dsh-intent-tree.global should issue UI token')
    return {
      origin: 'http://127.0.0.1:3083',
      'sec-fetch-site': 'same-origin',
      [UI_TOKEN_HEADER]: token,
    }
  }

  return { routes, req, bossHeaders, dispose }
}

test('G1. Global ledger (__global__) CRUD, persistence under <dshHome>/intent-tree/, HTTP routes & SSE', async () => {
  const dshHome = mkTmpDir('it-dsh-home-')
  const wsFallback = mkTmpDir('it-ws-fallback-')
  const prevDshHome = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = dshHome
    const service = new IntentTreeService({ defaultWorkspace: wsFallback })
    const http = createHttpHarness(service)

    try {
      // 1. Initial GET snapshot for __global__ is strictly read-only (zero disk pollution)
      const s0 = await http.req('/api/dsh-intent-tree.snapshot', {
        query: `workspace=${GLOBAL_WORKSPACE_ID}`,
      })
      assert.equal(s0.status, 200)
      assert.equal(s0.json.ok, true)
      assert.equal(s0.json.snapshot.workspaceId, GLOBAL_WORKSPACE_ID)
      assert.equal(s0.json.snapshot.workspacePath, GLOBAL_WORKSPACE_ID)
      assert.equal(s0.json.snapshot.initialized, false)
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'ledger.events.jsonl')), false)
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'snapshot.json')), false)

      const bHeaders = await http.bossHeaders()

      // 2. Create global intent & global unanchored open via /api/dsh-intent-tree.action (first write initializes on disk)
      const created = await http.req('/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: bHeaders,
        body: {
          action: 'create',
          workspace: GLOBAL_WORKSPACE_ID,
          title: '跨仓库协议对齐',
          summary: '统一多个仓库的意图树联邦协议',
          userQuote: '跨仓库的想法要挂在全局节点下',
          status: 'needs_decision',
          decisionOnly: true,
          decisionQuestion: '全局节点是否采用联邦树形态？',
          decisionOptions: [
            { id: 'federated', label: '联邦树形态', summary: '各自独立账本 + 全局汇总', recommended: true, effect: 'approve' },
            { id: 'monolith', label: '单一巨树', summary: '合并所有事件日志', effect: 'reject' },
          ],
        },
      })
      assert.equal(created.status, 200)
      assert.equal(created.json.snapshot.initialized, true)
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'ledger.events.jsonl')), true)
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'snapshot.json')), true)
      const gNodeId = created.json.result.nodeId
      assert.ok(gNodeId)

      const openCreated = await http.req('/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: bHeaders,
        body: {
          action: 'open',
          workspace: GLOBAL_WORKSPACE_ID,
          title: '跨仓同步灵感',
          text: '未来可支持跨仓依赖自动提示',
        },
      })
      assert.equal(openCreated.status, 200)
      assert.ok(openCreated.json.result.openId)
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'open')), true)

      // 3. Boss decide on global node
      const decided = await http.req('/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: bHeaders,
        body: {
          action: 'decide',
          workspace: GLOBAL_WORKSPACE_ID,
          id: gNodeId,
          optionId: 'federated',
        },
      })
      assert.equal(decided.status, 200)
      assert.equal(decided.json.snapshot.nodes.find(n => n.id === gNodeId)?.status, 'accepted')
      assert.equal(decided.json.snapshot.nodes.find(n => n.id === gNodeId)?.userQuote, '跨仓库的想法要挂在全局节点下')

      // 4. Mutate & view routes on __global__
      const mutated = await http.req('/api/dsh-intent-tree.mutate', {
        method: 'POST',
        headers: bHeaders,
        body: {
          action: 'create',
          workspace: GLOBAL_WORKSPACE_ID,
          title: '全局施工项',
          status: 'running',
        },
      })
      assert.equal(mutated.status, 200)
      const workId = mutated.json.result.nodeId

      // Finish with disk evidence inside <dshHome>/intent-tree/
      const evidencePath = path.join(dshHome, 'intent-tree', 'reports', 'global-proof.md')
      fs.writeFileSync(evidencePath, '# Global verification proof\nPASS\n', 'utf8')
      const finished = await http.req('/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: bHeaders,
        body: {
          action: 'finish',
          workspace: GLOBAL_WORKSPACE_ID,
          id: workId,
          reply: '已完成全局协议验证',
          evidence: 'reports/global-proof.md',
        },
      })
      assert.equal(finished.status, 200)
      assert.equal(finished.json.snapshot.nodes.find(n => n.id === workId)?.status, 'accepted')

      const viewSaved = await http.req('/api/dsh-intent-tree.view', {
        method: 'POST',
        headers: bHeaders,
        body: {
          workspace: GLOBAL_WORKSPACE_ID,
          collapsedNodeIds: [gNodeId],
        },
      })
      assert.equal(viewSaved.status, 200)
      assert.deepEqual(viewSaved.json.viewState.collapsedNodeIds, [gNodeId])

      // 5. SSE stream on __global__ emits ready + live revision push
      const abort = new AbortController()
      const sseDef = http.routes.get('/api/dsh-intent-tree.events')
      const sseResp = await sseDef.fetch(
        new Request(`http://127.0.0.1:3083/api/dsh-intent-tree.events?workspace=${GLOBAL_WORKSPACE_ID}`, {
          signal: abort.signal,
          headers: { host: '127.0.0.1:3083' },
        }),
      )
      assert.equal(sseResp.status, 200)
      const reader = sseResp.body.getReader()
      const dec = new TextDecoder()
      let sseBuf = ''
      const readChunk = async () => {
        const { value } = await reader.read()
        if (value) sseBuf += dec.decode(value, { stream: true })
      }
      await readChunk()
      if (!sseBuf.includes('event: ready')) await readChunk()
      assert.ok(sseBuf.includes('event: ready'))
      assert.ok(sseBuf.includes(`"workspacePath":"${GLOBAL_WORKSPACE_ID}"`))

      await service.execute({
        action: 'create',
        workspace: GLOBAL_WORKSPACE_ID,
        title: 'SSE 推送验证',
        actorRole: 'user',
      })
      await readChunk()
      assert.ok(sseBuf.includes('event: revision'))
      abort.abort()

      // 6. Fresh service reads back persisted global ledger from DSH_HOME
      const reloaded = loadWorkspaceSnapshot(GLOBAL_WORKSPACE_ID)
      assert.equal(reloaded.nodes.length, 3)
      assert.equal(reloaded.open.length, 1)
    } finally {
      http.dispose()
      service.dispose()
    }
  } finally {
    if (prevDshHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevDshHome
    fs.rmSync(dshHome, { recursive: true, force: true })
    fs.rmSync(wsFallback, { recursive: true, force: true })
  }
})

test('G2. GET /api/dsh-intent-tree.global multi-workspace discovery, stats, classification & crossLinks', async () => {
  const dshHome = mkTmpDir('it-fed-home-')
  const wsActive = mkTmpDir('it-ws-active-')
  const wsDebt = mkTmpDir('it-ws-debt-')
  const wsDormant = mkTmpDir('it-ws-dormant-')
  const wsEmpty = mkTmpDir('it-ws-empty-')
  const wsNoTree = mkTmpDir('it-ws-notree-')
  const wsMissing = path.join(os.tmpdir(), `it-nonexistent-${Date.now()}`)

  try {
    // Prepare DSH home workspace.json (active + missing + no-tree) and sessions dir (debt)
    fs.mkdirSync(path.join(dshHome, 'storages'), { recursive: true })
    fs.writeFileSync(
      path.join(dshHome, 'storages', 'workspace.json'),
      JSON.stringify({
        tables: {
          workspaces: {
            w1: { path: wsActive, title: 'active-repo' },
            w2: { path: wsMissing, title: 'missing-repo' },
            w3: { path: wsNoTree, title: 'no-tree-repo' },
          },
        },
      }),
      'utf8',
    )

    fs.mkdirSync(path.join(dshHome, 'sessions', '--debt-session--'), { recursive: true })
    fs.writeFileSync(
      path.join(dshHome, 'sessions', '--debt-session--', 'session-1.jsonl'),
      `${JSON.stringify({ id: 'session-debt-1', cwd: wsDebt })}\n`,
      'utf8',
    )

    // Mock ctx with workspaceRegistry (dormant + empty) and live running agent on wsActive
    const mockAgents = [
      { id: 'sess-active-live', status: 'running', session: { id: 'sess-active-live', header: { id: 'sess-active-live', cwd: wsActive, title: '前端施工' } } },
    ]
    const mockCtx = {
      workspaceRegistry: {
        list: () => [
          { id: 'ws-dormant', path: wsDormant, title: 'dormant-repo' },
          { id: 'ws-empty', path: wsEmpty, title: 'empty-repo' },
        ],
      },
      agents: {
        list: () => mockAgents,
      },
    }

    const service = new IntentTreeService({
      ctx: mockCtx,
      defaultWorkspace: wsActive,
      dshHome,
    })
    const http = createHttpHarness(service)

    try {
      // Populate wsActive: 1 running root (held by live session), 1 needs_decision child, 1 unanchored open
      const aRoot = await service.execute({
        action: 'create',
        workspace: wsActive,
        title: '活跃主线',
        status: 'running',
        holder: 'sess-active-live',
        actorRole: 'user',
      })
      const aRootId = aRoot.result.nodeId
      const aDec = await service.execute({
        action: 'create',
        workspace: wsActive,
        parentId: aRootId,
        title: '待拍板项',
        status: 'needs_decision',
        decisionQuestion: '选择哪套方案？',
        decisionOptions: [{ id: 'a', label: '方案A', summary: '快' }],
        actorRole: 'user',
      })
      const aDecId = aDec.result.nodeId
      await service.execute({
        action: 'open',
        workspace: wsActive,
        title: '自由灵感',
        text: '挂在工作区下的未锚定灵感',
        actorRole: 'user',
      })

      // Populate wsDebt: 1 debt root (unstarted) + cross-link to wsActive
      const realActive = fs.realpathSync(wsActive)
      const dRoot = await service.execute({
        action: 'create',
        workspace: wsDebt,
        title: '远期欠账',
        status: 'debt',
        dependsOn: [`ws:${realActive}::${aRootId}`],
        actorRole: 'user',
      })
      const dRootId = dRoot.result.nodeId

      // Populate wsDormant: 1 accepted root -> folded into rule:completed => activeRoots=0, isDormant=true
      const dormRoot = await service.execute({
        action: 'create',
        workspace: wsDormant,
        title: '已完成项目',
        status: 'running',
        actorRole: 'user',
      })
      fs.writeFileSync(path.join(wsDormant, 'proof.txt'), 'verified ok\n', 'utf8')
      await service.execute({
        action: 'finish',
        workspace: wsDormant,
        id: dormRoot.result.nodeId,
        reply: '验收完成',
        evidence: 'proof.txt',
        actorRole: 'user',
      })

      // Explicitly initialize wsEmpty with empty .intent-tree (0 nodes, 0 opens); read-only snapshot never pollutes disk
      ensureWorkspaceLedger(wsEmpty, { createIfMissing: true })

      // Populate __global__ with cross-workspace relatesTo & dependsOn
      const realDebt = fs.realpathSync(wsDebt)
      const gNode = await service.execute({
        action: 'create',
        workspace: GLOBAL_WORKSPACE_ID,
        title: '全局统筹',
        status: 'running',
        relatesTo: [`ws:${realActive}::${aDecId}`],
        dependsOn: [`ws:${realDebt}::${dRootId}`],
        actorRole: 'user',
      })
      const gNodeId = gNode.result.nodeId

      // Ensure ordinary dangling ref STILL fails on global ledger
      await assert.rejects(
        () => service.execute({
          action: 'create',
          workspace: GLOBAL_WORKSPACE_ID,
          title: '非法引用',
          dependsOn: ['N-does-not-exist'],
          actorRole: 'user',
        }),
        err => err?.code === 'DEPENDENCY_MISSING',
      )

      // Call GET /api/dsh-intent-tree.global
      const res = await http.req('/api/dsh-intent-tree.global')
      assert.equal(res.status, 200)
      assert.equal(res.json.ok, true)
      assert.equal(res.json.globalWorkspaceId, GLOBAL_WORKSPACE_ID)
      assert.equal(res.json.globalSnapshot.nodes.length, 1)
      assert.deepEqual(res.json.globalSnapshot.nodes[0].relatesTo, [`ws:${realActive}::${aDecId}`])
      assert.deepEqual(res.json.globalSnapshot.nodes[0].dependsOn, [`ws:${realDebt}::${dRootId}`])

      // Verify wsNoTree was NOT polluted and wsMissing was skipped
      assert.equal(fs.existsSync(path.join(wsNoTree, '.intent-tree')), false)
      const byWs = new Map(res.json.workspaces.map(w => [w.workspace, w]))
      assert.equal(byWs.size, 4, 'Should discover exactly the 4 workspaces with .intent-tree')
      assert.equal(byWs.has(fs.realpathSync(wsNoTree)), false)

      const entryActive = byWs.get(realActive)
      assert.ok(entryActive)
      assert.equal(entryActive.name, path.basename(realActive))
      assert.equal(entryActive.isEmpty, false)
      assert.equal(entryActive.isDormant, false)
      assert.equal(entryActive.defaultExpanded, true)
      assert.deepEqual(entryActive.stats, {
        totalNodes: 2,
        activeRoots: 1,
        intentCount: 0,
        runningCount: 1,
        needsDecisionCount: 1,
        debtCount: 0,
        acceptedCount: 0,
        openTotal: 1,
        openUnanchored: 1,
      })
      assert.deepEqual(entryActive.liveRunningIds, ['sess-active-live'])
      assert.ok(entryActive.sessionLinks.byNodeId[aRootId])
      assert.ok(entryActive.lastActivityAt > 0)

      const entryDebt = byWs.get(realDebt)
      assert.ok(entryDebt)
      assert.equal(entryDebt.isEmpty, false)
      assert.equal(entryDebt.isDormant, false)
      assert.equal(entryDebt.defaultExpanded, false)
      // dRoot depends on unsatisfied cross-workspace node aRootId in wsActive -> genuinely blocked!
      assert.equal(entryDebt.snapshot.nodes[0].status, 'blocked')
      assert.equal(entryDebt.snapshot.nodes[0].unmetCrossDependencies?.length, 1)
      assert.equal(entryDebt.stats.activeRoots, 1)

      const entryDormant = byWs.get(fs.realpathSync(wsDormant))
      assert.ok(entryDormant)
      assert.equal(entryDormant.isEmpty, false)
      assert.equal(entryDormant.isDormant, true)
      assert.equal(entryDormant.defaultExpanded, false)
      assert.equal(entryDormant.stats.activeRoots, 0)
      assert.equal(entryDormant.stats.acceptedCount, 1)

      const entryEmpty = byWs.get(fs.realpathSync(wsEmpty))
      assert.ok(entryEmpty)
      assert.equal(entryEmpty.isEmpty, true)
      assert.equal(entryEmpty.isDormant, false)
      assert.equal(entryEmpty.defaultExpanded, false)

      // Verify crossLinks extraction across global & workspace nodes
      const links = res.json.crossLinks
      assert.equal(links.length, 3)
      assert.ok(links.some(l =>
        l.fromWorkspace === GLOBAL_WORKSPACE_ID &&
        l.fromNodeId === gNodeId &&
        l.toWorkspace === realActive &&
        l.toNodeId === aDecId &&
        l.kind === 'relates_to',
      ))
      assert.ok(links.some(l =>
        l.fromWorkspace === GLOBAL_WORKSPACE_ID &&
        l.fromNodeId === gNodeId &&
        l.toWorkspace === realDebt &&
        l.toNodeId === dRootId &&
        l.kind === 'depends_on',
      ))
      assert.ok(links.some(l =>
        l.fromWorkspace === realDebt &&
        l.fromNodeId === dRootId &&
        l.toWorkspace === realActive &&
        l.toNodeId === aRootId &&
        l.kind === 'depends_on',
      ))
    } finally {
      http.dispose()
      service.dispose()
    }
  } finally {
    for (const dir of [dshHome, wsActive, wsDebt, wsDormant, wsEmpty, wsNoTree]) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})

test('G3. POST /api/dsh-intent-tree.global-view auth, persistence & AI tool scope="global" human-agent isomorphism', async () => {
  const dshHome = mkTmpDir('it-gv-home-')
  const wsHot = mkTmpDir('it-gv-hot-')
  const wsQuiet = mkTmpDir('it-gv-quiet-')

  try {
    const service = new IntentTreeService({
      defaultWorkspace: wsHot,
      dshHome,
      extraWorkspaces: [wsHot, wsQuiet],
    })
    const http = createHttpHarness(service)

    // Register native AI tool `intent_tree`
    let registeredTool = null
    const toolCtx = {
      tools: {
        register(t) {
          registeredTool = t
          return () => { registeredTool = null }
        },
      },
    }
    const disposeTool = registerIntentTreeTool(toolCtx, { service })

    try {
      const realHot = fs.realpathSync(wsHot)
      const realQuiet = fs.realpathSync(wsQuiet)

      // Seed wsHot (running + open) & wsQuiet (debt)
      await service.execute({
        action: 'create',
        workspace: wsHot,
        title: '热区任务',
        status: 'running',
        actorRole: 'user',
      })
      await service.execute({
        action: 'open',
        workspace: wsHot,
        title: '热区灵感',
        text: '热区开放想法',
        actorRole: 'user',
      })
      await service.execute({
        action: 'create',
        workspace: wsQuiet,
        title: '安静欠账',
        status: 'debt',
        actorRole: 'user',
      })

      // 1. Unauthorized POST /api/dsh-intent-tree.global-view must be rejected (403 FORBIDDEN_VIEW_WRITE)
      const unauth = await http.req('/api/dsh-intent-tree.global-view', {
        method: 'POST',
        body: { expandedWorkspaces: [realQuiet] },
      })
      assert.equal(unauth.status, 403)
      assert.equal(unauth.json.error.code, 'FORBIDDEN_VIEW_WRITE')

      const bHeaders = await http.bossHeaders()
      const agentSpoof = await http.req('/api/dsh-intent-tree.global-view', {
        method: 'POST',
        headers: { ...bHeaders, 'x-dsh-agent': 'worker-1' },
        body: { expandedWorkspaces: [realQuiet], actorRole: 'user' },
      })
      assert.equal(agentSpoof.status, 403)
      assert.equal(agentSpoof.json.error.code, 'FORBIDDEN_VIEW_WRITE')

      // 2. Default global horizon (before manual overrides): wsHot expanded, wsQuiet collapsed 1-line summary
      const defaultRes = await http.req('/api/dsh-intent-tree.global', { query: 'detail=horizon' })
      assert.equal(defaultRes.status, 200)
      assert.ok(defaultRes.json.horizon)
      const defHot = defaultRes.json.horizon.workspaces.find(w => w.workspace === realHot)
      const defQuiet = defaultRes.json.horizon.workspaces.find(w => w.workspace === realQuiet)
      assert.equal(defHot.expanded, true)
      assert.ok(Array.isArray(defHot.activeRoots) && defHot.activeRoots.length === 1)
      assert.ok(Array.isArray(defHot.frontier) && defHot.frontier.length === 1)
      assert.ok(Array.isArray(defHot.hotOpens) && defHot.hotOpens.length === 1)
      assert.equal(defQuiet.expanded, false)
      assert.equal(typeof defQuiet.summary, 'string')
      assert.equal(defQuiet.frontier, undefined)

      // 3. Boss persists manual fold overrides: collapse wsHot, expand wsQuiet, toggle expandedArchiveWorkspaces
      const saved1 = await http.req('/api/dsh-intent-tree.global-view', {
        method: 'POST',
        headers: bHeaders,
        body: {
          collapsedWorkspaces: [realHot],
          expandedWorkspaces: [realQuiet],
          expandedArchiveWorkspaces: true,
          collapsedNodes: { [realQuiet]: ['N-fake'] },
        },
      })
      assert.equal(saved1.status, 200)
      assert.equal(saved1.json.ok, true)
      assert.deepEqual(saved1.json.viewState.collapsedWorkspaces, [realHot])
      assert.deepEqual(saved1.json.viewState.expandedWorkspaces, [realQuiet])
      assert.equal(saved1.json.viewState.expandedArchiveWorkspaces, true)
      assert.ok(saved1.json.viewState.updatedAt > 0)

      // Confirm persisted on disk at <dshHome>/intent-tree/global-view.json
      const diskView = loadGlobalViewState({ dshHome })
      assert.deepEqual(diskView.collapsedWorkspaces, [realHot])
      assert.deepEqual(diskView.expandedWorkspaces, [realQuiet])
      assert.equal(fs.existsSync(path.join(dshHome, 'intent-tree', 'global-view.json')), true)

      // 4. AI tool `intent_tree` with scope="global" mutations write to __global__ ledger
      const execCtx = { agent: { session: { id: 'agent-session-1', header: { id: 'agent-session-1', cwd: wsHot } } } }
      const toolTriage = await registeredTool.execute(
        {
          scope: 'global',
          action: 'triage',
          rawMessage: '把跨仓想法记全局，并建一个全局主题',
          nodes: [{ title: '全局架构总览', status: 'running' }],
          open: [{ title: '全局开放火花', text: '跨仓库自动联动灵感' }],
        },
        execCtx,
      )
      assert.equal(toolTriage.ok, true)
      assert.equal(toolTriage.snapshot.workspaceId, GLOBAL_WORKSPACE_ID)
      assert.equal(toolTriage.result.createdNodeIds.length, 1)
      assert.equal(toolTriage.result.createdOpenIds.length, 1)

      // AI tool cannot spoof boss `decide` even on scope="global"
      await assert.rejects(
        () => registeredTool.execute(
          {
            scope: 'global',
            action: 'decide',
            id: toolTriage.result.createdNodeIds[0],
            choice: 'approve',
            actorRole: 'user',
          },
          execCtx,
        ),
        err => err?.code === 'FORBIDDEN_DECIDE',
      )

      // 5. AI tool `intent_tree` with scope="global" + action="read" | "overview" | "snapshot"
      // returns the exact human-agent isomorphic horizon matching global-view.json!
      for (const readAction of ['read', 'overview', 'snapshot']) {
        const aiGlobal = await registeredTool.execute(
          { scope: 'global', action: readAction },
          execCtx,
        )
        assert.equal(aiGlobal.ok, true)
        assert.equal(aiGlobal.scope, 'global')
        assert.equal(aiGlobal.globalWorkspaceId, GLOBAL_WORKSPACE_ID)
        assert.ok(aiGlobal.horizon)

        const aiHot = aiGlobal.horizon.workspaces.find(w => w.workspace === realHot)
        const aiQuiet = aiGlobal.horizon.workspaces.find(w => w.workspace === realQuiet)
        // Human manually collapsed wsHot -> AI sees 1-line summary
        assert.equal(aiHot.expanded, false, `action=${readAction} must collapse wsHot per global-view.json`)
        assert.equal(typeof aiHot.summary, 'string')
        assert.equal(aiHot.frontier, undefined)
        // Human manually expanded wsQuiet -> AI sees wsQuiet activeRoots
        assert.equal(aiQuiet.expanded, true, `action=${readAction} must expand wsQuiet per global-view.json`)
        assert.equal(aiQuiet.activeRoots.length, 1)
        assert.equal(aiQuiet.activeRoots[0].title, '安静欠账')
        // Global ledger node & open created via AI tool appear in horizon.global
        assert.equal(aiGlobal.horizon.global.expanded, true)
        assert.equal(aiGlobal.horizon.global.activeRoots.length, 1)
        assert.equal(aiGlobal.horizon.global.hotOpens.length, 1)
      }

      // 6. AI tool with scope="global" + action="read" + explicit nodeId still drills down into __global__ node!
      const gReadNode = await registeredTool.execute(
        { scope: 'global', action: 'read', nodeId: toolTriage.result.createdNodeIds[0] },
        execCtx,
      )
      assert.equal(gReadNode.ok, true)
      assert.equal(gReadNode.workspaceId, GLOBAL_WORKSPACE_ID)
      assert.equal(gReadNode.node.title, '全局架构总览')
    } finally {
      disposeTool()
      http.dispose()
      service.dispose()
    }
  } finally {
    for (const dir of [dshHome, wsHot, wsQuiet]) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
})
