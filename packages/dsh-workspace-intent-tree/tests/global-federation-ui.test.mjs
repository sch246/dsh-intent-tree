import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createStatefulFakeReact } from './helpers/fake-react.mjs'

const CLIENT_JS_URL = new URL('../client.js', import.meta.url)

function loadClientModule({ fetchImpl = null, localStorageMap = null } = {}) {
  const clientCode = fs.readFileSync(CLIENT_JS_URL, 'utf8')
  let loadedModule = null
  const storage = localStorageMap || new Map()
  const fakeLocalStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)) },
    removeItem: (k) => { storage.delete(k) },
  }

  // Minimal synchronous stateful React harness for pure component tree & interaction tests
  let pendingRender = null
  const harnessReact = createStatefulFakeReact({
    onStateChange: () => {
      if (pendingRender) pendingRender()
    },
  })
  const fakeReact = harnessReact.react

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    },
    document: {
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
      head: { appendChild: () => {} },
      querySelector: () => null,
      createElement: () => ({ setAttribute: () => {}, textContent: '' }),
    },
    localStorage: fakeLocalStorage,
    fetch: fetchImpl || (async () => ({ ok: false, status: 404, json: async () => ({ ok: false }) })),
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
    Date,
    Map,
    Set,
    Math,
    Number,
    String,
    Array,
    Object,
    Promise,
  }

  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })
  assert.ok(loadedModule && typeof loadedModule.factory === 'function')

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })

  function mountComponent(Component, initialProps) {
    let currentProps = initialProps
    let lastTree = null
    let isRendering = false
    let needsRerender = false

    const render = (nextProps = currentProps) => {
      currentProps = nextProps
      if (isRendering) {
        needsRerender = true
        return lastTree
      }
      isRendering = true
      let passes = 0
      try {
        do {
          needsRerender = false
          harnessReact.resetCursor()
          lastTree = Component(currentProps)
          harnessReact.flushEffects()
          passes += 1
        } while (needsRerender && passes < 15)
      } finally {
        isRendering = false
      }
      return lastTree
    }

    pendingRender = () => {
      if (isRendering) {
        needsRerender = true
      } else {
        render(currentProps)
      }
    }

    render(initialProps)

    return {
      getTree: () => lastTree,
      rerender: (nextProps) => render(nextProps),
      getWindow: () => sandbox.window,
    }
  }

  return { plugin, helpers: plugin.__testHelpers, storage, mountComponent, clientCode }
}

function findAll(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  for (const ch of node.children || []) {
    findAll(ch, predicate, out)
  }
  return out
}

function findByTestId(tree, testId) {
  return findAll(tree, (n) => n?.props?.['data-testid'] === testId)[0] || null
}

function collectText(node) {
  if (node == null) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (typeof node !== 'object') return ''
  return (node.children || []).map(collectText).join('')
}

function makeRichFederatedFixture() {
  const globalSnapshot = {
    workspaceId: '__global__',
    workspacePath: '__global__',
    workspaceName: '全局',
    revision: 3,
    nodes: [
      { id: 'g-1', title: '年度产品主线', status: 'running', parentId: null, dependsOn: [], relatesTo: [], updatedAt: '2026-12-23T12:00:00Z' },
    ],
    open: [
      { id: 'go-1', title: '全局跨仓快捷搜索', text: '一键搜全部仓', anchorNodeId: null, createdAt: '2026-12-23T11:00:00Z' },
      { id: 'go-2', title: '统一夜间主题', text: '柔和对比度', anchorNodeId: null, createdAt: '2026-12-23T10:00:00Z' },
    ],
    edges: [],
    counts: { running: 1, open: 2 },
  }

  const activeWsOpens = Array.from({ length: 12 }, (_, idx) => ({
    id: `ao-${idx + 1}`,
    title: `活跃灵感 ${idx + 1}`,
    text: `开放点子 ${idx + 1}`,
    anchorNodeId: null,
    createdAt: `2026-12-${String(10 + idx).padStart(2, '0')}T08:00:00Z`,
  }))

  const activeWsSnapshot = {
    workspaceId: 'ws-active',
    workspacePath: '/work/active-repo',
    workspaceName: 'active-repo',
    revision: 8,
    nodes: [
      { id: 'a-root', title: '联邦画布施工', status: 'running', parentId: null, dependsOn: [], relatesTo: [], updatedAt: '2026-12-23T14:00:00Z' },
      { id: 'a-dec', title: '默认展开策略', status: 'needs_decision', decisionQuestion: '只展开活跃工作区吗？', parentId: 'a-root', dependsOn: [], relatesTo: [], updatedAt: '2026-12-23T14:10:00Z' },
      { id: 'a-done-root', title: '已完工老模块', status: 'accepted', parentId: null, dependsOn: [], relatesTo: [], updatedAt: '2026-12-20T09:00:00Z' },
      { id: 'a-done-child', title: '老模块子项', status: 'accepted', parentId: 'a-done-root', dependsOn: [], relatesTo: [], updatedAt: '2026-12-20T09:30:00Z' },
    ],
    open: activeWsOpens,
    edges: [
      { id: 'e-a1', from: 'a-root', to: 'a-dec', kind: 'owner' },
      { id: 'e-a2', from: 'a-done-root', to: 'a-done-child', kind: 'owner' },
    ],
    counts: { running: 1, needs_decision: 1, accepted: 2, open: 12 },
  }

  const debtWsSnapshot = {
    workspaceId: 'ws-debt',
    workspacePath: '/work/debt-repo',
    workspaceName: 'debt-repo',
    revision: 4,
    nodes: Array.from({ length: 12 }, (_, i) => ({
      id: `d-${i + 1}`,
      title: `待办项 ${i + 1}`,
      status: 'debt',
      parentId: null,
      dependsOn: [],
      relatesTo: [],
      updatedAt: '2026-12-22T10:00:00Z',
    })),
    open: Array.from({ length: 16 }, (_, i) => ({
      id: `do-${i + 1}`,
      title: `远期灵感 ${i + 1}`,
      text: '稍后研究',
      anchorNodeId: null,
      createdAt: '2026-12-22T10:00:00Z',
    })),
    edges: [],
    counts: { debt: 12, open: 16 },
  }

  const emptyWsSnapshot = {
    workspaceId: 'ws-empty',
    workspacePath: '/work/empty-repo',
    workspaceName: 'empty-repo',
    revision: 0,
    nodes: [],
    open: [],
    edges: [],
    counts: {},
  }

  const dormantWsSnapshot = {
    workspaceId: 'ws-dormant',
    workspacePath: '/work/dormant-repo',
    workspaceName: 'dormant-repo',
    revision: 5,
    nodes: [
      { id: 'm-1', title: '上线收官', status: 'accepted', parentId: null, dependsOn: [], relatesTo: [], updatedAt: '2026-12-10T10:00:00Z' },
      { id: 'm-2', title: '灰度验证', status: 'accepted', parentId: 'm-1', dependsOn: [], relatesTo: [], updatedAt: '2026-12-10T11:00:00Z' },
    ],
    open: [],
    edges: [{ id: 'e-m1', from: 'm-1', to: 'm-2', kind: 'owner' }],
    counts: { accepted: 2 },
  }

  return {
    ok: true,
    globalWorkspaceId: '__global__',
    globalSnapshot,
    workspaces: [
      {
        workspace: '/work/debt-repo',
        name: 'debt-repo',
        snapshot: debtWsSnapshot,
        liveRunningIds: [],
        sessionLinks: null,
        stats: { totalNodes: 12, activeRoots: 12, runningCount: 0, needsDecisionCount: 0, debtCount: 12, acceptedCount: 0, openTotal: 16, openUnanchored: 16 },
        defaultExpanded: false,
        isDormant: false,
        isEmpty: false,
        lastActivityAt: '2026-12-22T10:00:00Z',
      },
      {
        workspace: '/work/empty-repo',
        name: 'empty-repo',
        snapshot: emptyWsSnapshot,
        liveRunningIds: [],
        sessionLinks: null,
        stats: { totalNodes: 0, activeRoots: 0, runningCount: 0, needsDecisionCount: 0, debtCount: 0, acceptedCount: 0, openTotal: 0, openUnanchored: 0 },
        defaultExpanded: false,
        isDormant: false,
        isEmpty: true,
        lastActivityAt: '',
      },
      {
        workspace: '/work/active-repo',
        name: 'active-repo',
        snapshot: activeWsSnapshot,
        liveRunningIds: ['sess-live-1'],
        sessionLinks: null,
        stats: { totalNodes: 4, activeRoots: 1, runningCount: 1, needsDecisionCount: 1, debtCount: 0, acceptedCount: 2, openTotal: 12, openUnanchored: 12 },
        defaultExpanded: true,
        isDormant: false,
        isEmpty: false,
        lastActivityAt: '2026-12-23T14:10:00Z',
      },
      {
        workspace: '/work/dormant-repo',
        name: 'dormant-repo',
        snapshot: dormantWsSnapshot,
        liveRunningIds: [],
        sessionLinks: null,
        stats: { totalNodes: 2, activeRoots: 0, runningCount: 0, needsDecisionCount: 0, debtCount: 0, acceptedCount: 2, openTotal: 0, openUnanchored: 0 },
        defaultExpanded: false,
        isDormant: true,
        isEmpty: false,
        lastActivityAt: '2026-12-10T11:00:00Z',
      },
    ],
    crossLinks: [
      { id: 'cl-dep', fromWorkspace: '__global__', fromNodeId: 'g-1', toWorkspace: '/work/active-repo', toNodeId: 'a-root', kind: 'depends_on' },
      { id: 'cl-rel', fromWorkspace: '/work/active-repo', fromNodeId: 'a-dec', toWorkspace: '/work/debt-repo', toNodeId: 'd-1', kind: 'relates_to' },
    ],
    viewState: {
      expandedWorkspaces: [],
      collapsedWorkspaces: [],
      expandedArchiveWorkspaces: [],
      collapsedNodes: [],
      expandedNodes: [],
    },
  }
}

function assertNoBoundingBoxOverlap(layout, viewSnapshot, label) {
  const boxes = []
  const isLR = layout.direction === 'lr'
  const nodeW = isLR ? 96 : 96
  const nodeH = isLR ? 88 : 88
  const openW = isLR ? 136 : 124
  const openH = 34

  for (const n of viewSnapshot.nodes) {
    const pos = layout.positions[n.id]
    assert.ok(pos, `[${label}] missing position for node ${n.id}`)
    boxes.push({
      id: n.id,
      x1: pos[0] - nodeW / 2,
      y1: pos[1] - nodeH / 2,
      x2: pos[0] + nodeW / 2,
      y2: pos[1] + nodeH / 2,
    })
  }
  for (const o of viewSnapshot.open) {
    const pos = layout.positions[o.id]
    assert.ok(pos, `[${label}] missing position for open ${o.id}`)
    boxes.push({
      id: o.id,
      x1: pos[0] - openW / 2,
      y1: pos[1] - openH / 2,
      x2: pos[0] + openW / 2,
      y2: pos[1] + openH / 2,
    })
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      const overlapX = a.x1 < b.x2 && a.x2 > b.x1
      const overlapY = a.y1 < b.y2 && a.y2 > b.y1
      assert.equal(
        overlapX && overlapY,
        false,
        `[${label}] bounding-box overlap between ${a.id} (${a.x1},${a.y1}..${a.x2},${a.y2}) and ${b.id} (${b.x1},${b.y1}..${b.x2},${b.y2})`,
      )
    }
  }
}

test('1. Federated forest layout (LR & TB): global trunk, active expanded, debt collapsed, hidden empty, +N anchored opens, dormant archive root, cross-workspace links, zero overlap', () => {
  const { helpers, clientCode } = loadClientModule()
  assert.equal(/backdrop-filter\s*:/i.test(clientCode), false, 'client.js must contain zero backdrop-filter CSS declarations')

  const fixture = makeRichFederatedFixture()
  const fed = helpers.buildGlobalFederatedViewSnapshot(fixture)
  const snap = fed.viewSnapshot

  assert.equal(snap.isFederated, true)
  const nodeIds = new Set(snap.nodes.map(n => n.id))

  // No giant umbrella root: global, active-repo, debt-repo, and 归档工作区 are peer top-level trunks
  const topRoots = snap.nodes.filter(n => !n.parentId)
  assert.deepEqual(
    Array.from(topRoots, n => n.id),
    [
      'fed:global',
      'fed:ws:/work/active-repo',
      'fed:ws:/work/debt-repo',
      'fed:archive-workspaces',
    ],
  )

  // Empty workspace is completely hidden from canvas
  assert.equal(nodeIds.has('fed:ws:/work/empty-repo'), false)

  // Active workspace is default expanded with its live frontier visible, while its completed root is folded into archive
  assert.equal(nodeIds.has('fed:node:/work/active-repo::a-root'), true)
  assert.equal(nodeIds.has('fed:node:/work/active-repo::a-dec'), true)
  assert.equal(nodeIds.has('fed:node:/work/active-repo::a-done-root'), false, 'completed root in active workspace must stay folded, not flooding global')

  // Debt-only workspace is default collapsed into a crisp capsule (12 debt · 16 灵感)
  const debtWsNode = snap.nodes.find(n => n.id === 'fed:ws:/work/debt-repo')
  assert.equal(debtWsNode.expanded, false)
  assert.match(debtWsNode.capsuleSummary, /12 debt/)
  assert.match(debtWsNode.capsuleSummary, /16 灵感/)
  assert.equal(nodeIds.has('fed:node:/work/debt-repo::d-1'), false)

  // Fractal isomorphism: active workspace's 12 unanchored opens attach directly to ws root capped at 3 + `+9 条灵感` pill
  const activeWsOpens = snap.open.filter(o => o.anchorNodeId === 'fed:ws:/work/active-repo')
  assert.equal(activeWsOpens.length, helpers.MAX_FEDERATED_TRUNK_OPENS + 1)
  const overflowPill = activeWsOpens.find(o => o.isOpenOverflow)
  assert.ok(overflowPill)
  assert.equal(overflowPill.title, '+9 条灵感')
  assert.equal(overflowPill.overflowCount, 9)

  // Dormant all-completed workspace folds into bottom 归档工作区 root (collapsed by default)
  const archiveWsNode = snap.nodes.find(n => n.id === 'fed:archive-workspaces')
  assert.equal(archiveWsNode.archiveCollapsed, true)
  assert.equal(archiveWsNode.archiveTotalTrees, 1)
  assert.equal(nodeIds.has('fed:ws:/work/dormant-repo'), false)

  // Expanding 归档工作区 reveals dormant workspace capsule under it
  const fedExpandedArchive = helpers.buildGlobalFederatedViewSnapshot(fixture, {
    viewStateOverride: { expandedArchiveWorkspaces: ['fed:archive-workspaces'] },
  })
  assert.equal(fedExpandedArchive.viewSnapshot.nodes.some(n => n.id === 'fed:ws:/work/dormant-repo'), true)

  // Cross-workspace links: depends_on (dashed dep) & relates_to (resolves collapsed debt workspace node to its workspace trunk!)
  const crossEdges = snap.edges.filter(e => e.isCrossWorkspace)
  assert.equal(crossEdges.length, 2)
  const depCross = crossEdges.find(e => e.kind === 'dep')
  const relCross = crossEdges.find(e => e.kind === 'relates_to')
  assert.equal(depCross.from, 'fed:node:__global__::g-1')
  assert.equal(depCross.to, 'fed:node:/work/active-repo::a-root')
  assert.equal(relCross.from, 'fed:node:/work/active-repo::a-dec')
  assert.equal(relCross.to, 'fed:ws:/work/debt-repo', 'collapsed target workspace cross-link resolves cleanly to workspace root')

  // Compute BOTH LR and TB layouts and verify alignment + zero bounding-box overlap
  const layoutLR = helpers.computeTreeLayout(snap, { direction: 'lr', federated: true })
  assertNoBoundingBoxOverlap(layoutLR, snap, 'federated-LR')

  // In LR mode, all domain trunks align cleanly on the left spine (same X) and flow top-to-bottom in priority order
  const lrTrunkPositions = topRoots.map(r => layoutLR.positions[r.id])
  assert.equal(lrTrunkPositions[0][0], lrTrunkPositions[1][0])
  assert.equal(lrTrunkPositions[1][0], lrTrunkPositions[2][0])
  assert.equal(lrTrunkPositions[2][0], lrTrunkPositions[3][0])
  assert.ok(lrTrunkPositions[0][1] < lrTrunkPositions[1][1])
  assert.ok(lrTrunkPositions[1][1] < lrTrunkPositions[2][1])
  assert.ok(lrTrunkPositions[2][1] < lrTrunkPositions[3][1])

  const layoutTB = helpers.computeTreeLayout(snap, { direction: 'tb', federated: true })
  assertNoBoundingBoxOverlap(layoutTB, snap, 'federated-TB')

  // In TB mode, top-level trunks align cleanly across the top row in priority order
  const tbTrunkPositions = topRoots.map(r => layoutTB.positions[r.id])
  assert.equal(tbTrunkPositions[0][1], tbTrunkPositions[1][1])
  assert.ok(tbTrunkPositions[0][0] < tbTrunkPositions[1][0])
  assert.ok(tbTrunkPositions[1][0] < tbTrunkPositions[2][0])
})

test('2. Interactive global canvas: default global scope in preferWide, double-click reset & void hint, in-place workspace toggle persistence, drill-in & breadcrumb return', async () => {
  const fixture = makeRichFederatedFixture()
  const postedGlobalViews = []
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    if (u === '/api/dsh-intent-tree.global') {
      return { ok: true, status: 200, json: async () => fixture, headers: new Headers() }
    }
    if (u === '/api/dsh-intent-tree.global-view' && init.method === 'POST') {
      const body = JSON.parse(init.body || '{}')
      postedGlobalViews.push(body)
      return { ok: true, status: 200, json: async () => ({ ok: true, viewState: body }), headers: new Headers() }
    }
    if (u === '/api/dsh-intent-tree.workspaces') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workspaces: fixture.workspaces.map(w => ({ path: w.workspace, name: w.name })),
        }),
        headers: new Headers(),
      }
    }
    if (u.startsWith('/api/dsh-intent-tree.snapshot')) {
      const ws = new URL(u, 'http://localhost').searchParams.get('workspace')
      const matched = fixture.workspaces.find(w => w.workspace === ws)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, snapshot: matched?.snapshot || fixture.workspaces[2].snapshot }),
        headers: new Headers(),
      }
    }
    return { ok: false, status: 404, json: async () => ({ ok: false, error: { code: 'NOT_FOUND', message: '404' } }), headers: new Headers() }
  }

  const { plugin, helpers, storage, mountComponent } = loadClientModule({ fetchImpl })

  // Verify real DSH main slot registration mounts IntentTreeApp with preferWide: true & initialScopeMode: 'global'
  let mainSlotRenderer = null
  const disposePlugin = plugin.apply({
    slots: {
      inject: (_name, fn) => fn(),
      register: (meta, renderer) => {
        if (meta?.name === 'main') mainSlotRenderer = renderer
        return () => {}
      },
    },
    layout: {},
  })
  assert.ok(typeof mainSlotRenderer === 'function', 'main slot must be registered')
  const mainEl = mainSlotRenderer({})
  assert.equal(mainEl.props.preferWide, true)
  assert.equal(mainEl.props.initialScopeMode, 'global')
  disposePlugin()

  const mounted = mountComponent(helpers.IntentTreeApp, mainEl.props)

  await new Promise(r => setTimeout(r, 30))

  // Breadcrumb starts in Global Federated Mode (`✦ 全局意图树`)
  const crumb = findByTestId(mounted.getTree(), 'intent-tree-breadcrumb')
  assert.ok(crumb)
  assert.match(collectText(crumb), /✦ 全局意图树/)

  // Dragging completely off-screen shows centered `双击背景重置视图` void hint in global mode
  const uiBridge = mounted.getWindow().__DSH_INTENT_TREE_UI__
  assert.ok(uiBridge)
  uiBridge.setViewport({ tx: -99999, ty: -99999, scale: 1 }, false)
  const voidHint = findByTestId(mounted.getTree(), 'intent-tree-void-reset-hint')
  assert.ok(voidHint, 'off-screen pan in global mode must show void reset hint')
  assert.equal(collectText(voidHint), '双击背景重置视图')

  // Double-clicking empty canvas background resets viewport back into view
  const canvas = findByTestId(mounted.getTree(), 'intent-tree-canvas')
  assert.ok(canvas && typeof canvas.props.onDoubleClick === 'function')
  canvas.props.onDoubleClick({ target: { closest: () => null } })
  const resetVp = uiBridge.getViewport()
  assert.ok(resetVp.tx > -5000 && resetVp.ty > -5000, 'double-click empty canvas in global mode must reset viewport')
  assert.equal(findByTestId(mounted.getTree(), 'intent-tree-void-reset-hint'), null, 'void hint must disappear after double-click reset')

  // Clicking collapsed debt workspace toggle pill expands it in-place and persists via POST /api/dsh-intent-tree.global-view + localStorage
  const toggleDebtBtn = findByTestId(mounted.getTree(), 'btn-toggle-workspace-/work/debt-repo')
  assert.ok(toggleDebtBtn)
  toggleDebtBtn.props.onClick({ stopPropagation: () => {}, preventDefault: () => {} })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(postedGlobalViews.length >= 1, true)
  assert.equal(postedGlobalViews[postedGlobalViews.length - 1].expandedWorkspaces.includes('/work/debt-repo'), true)
  const savedLocal = JSON.parse(storage.get(helpers.GLOBAL_VIEW_STORAGE_KEY))
  assert.equal(savedLocal.expandedWorkspaces.includes('/work/debt-repo'), true)

  // Double-clicking workspace root drills into single-workspace mode with breadcrumb `✦ 全局意图树 / active-repo`
  const activeWsNodeEl = findAll(mounted.getTree(), n => n?.props?.['data-workspace-root'] === '/work/active-repo')[0]
  assert.ok(activeWsNodeEl && typeof activeWsNodeEl.props.onDoubleClick === 'function')
  activeWsNodeEl.props.onDoubleClick({ stopPropagation: () => {} })
  await new Promise(r => setTimeout(r, 30))

  const drilledCrumb = findByTestId(mounted.getTree(), 'intent-tree-breadcrumb')
  assert.match(collectText(drilledCrumb), /✦ 全局意图树.*active-repo/)

  // 1-click return to global mode via breadcrumb button
  const returnGlobalBtn = findByTestId(mounted.getTree(), 'btn-return-global')
  assert.ok(returnGlobalBtn)
  returnGlobalBtn.props.onClick()
  await new Promise(r => setTimeout(r, 30))
  assert.equal(findByTestId(mounted.getTree(), 'btn-return-global'), null, 'returned cleanly to global mode')
})

test('3. Zero-restart 404 fallback synthesis & Embedded Guild Hub drawer graceful 404 handling', async () => {
  const fixture = makeRichFederatedFixture()
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    calls.push({ url: u, method: init.method || 'GET' })
    // Simulate pre-restart 3082: both /api/dsh-intent-tree.global and /api/dsh-guild/hub/overview return 404!
    if (u === '/api/dsh-intent-tree.global' || u.startsWith('/api/dsh-guild/hub/')) {
      return { ok: false, status: 404, json: async () => ({ ok: false, error: { code: 'NOT_FOUND', message: 'Not Found' } }), headers: new Headers() }
    }
    if (u === '/api/dsh-intent-tree.workspaces') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workspaces: fixture.workspaces.map(w => ({ path: w.workspace, name: w.name })),
        }),
        headers: new Headers(),
      }
    }
    if (u.startsWith('/api/dsh-intent-tree.snapshot')) {
      const ws = new URL(u, 'http://localhost').searchParams.get('workspace')
      const matched = fixture.workspaces.find(w => w.workspace === ws)
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, snapshot: matched?.snapshot }),
        headers: new Headers(),
      }
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }), headers: new Headers() }
  }

  const storage = new Map()
  storage.set('dsh-it:global-view-state', JSON.stringify({ expandedWorkspaces: ['/work/debt-repo'] }))

  const { helpers, mountComponent } = loadClientModule({ fetchImpl, localStorageMap: storage })

  // Pure helper verification: 404 on .global falls back to .workspaces + parallel .snapshot + localStorage viewState
  const synthesized = await helpers.fetchGlobalFederation()
  assert.equal(synthesized.ok, true)
  assert.equal(synthesized.synthesizedFallback, true)
  assert.equal(synthesized.globalWorkspaceId, '__global__')
  assert.equal(synthesized.workspaces.length, 4)
  assert.equal(synthesized.viewState.expandedWorkspaces.includes('/work/debt-repo'), true)

  const activeWs = synthesized.workspaces.find(w => w.workspace === '/work/active-repo')
  const emptyWs = synthesized.workspaces.find(w => w.workspace === '/work/empty-repo')
  const dormantWs = synthesized.workspaces.find(w => w.workspace === '/work/dormant-repo')
  assert.equal(activeWs.defaultExpanded, true)
  assert.equal(emptyWs.isEmpty, true)
  assert.equal(dormantWs.isDormant, true)

  // Embedded Guild Hub helper returns calm unavailable state on 404
  const hubRes = await helpers.fetchHubOverview()
  assert.equal(hubRes.unavailable, true)
  assert.equal(hubRes.status, 404)

  // UI integration: mounts cleanly on 404 fallback, displays calm Hub unavailable notice without errors
  const mounted = mountComponent(helpers.IntentTreeApp, {
    ctx: {},
    preferWide: true,
    initialScopeMode: 'global',
    tabVisible: true,
  })
  await new Promise(r => setTimeout(r, 40))

  // Fallback pill shown, and workspace trunks rendered immediately via fallback synthesis
  assert.ok(findByTestId(mounted.getTree(), 'global-fallback-badge'))
  assert.ok(findAll(mounted.getTree(), n => n?.props?.['data-workspace-root'] === '/work/active-repo').length === 1)

  // Open embedded Guild Hub drawer -> shows calm 1-line notice, zero crash, zero error banner
  const hubToggleBtn = findByTestId(mounted.getTree(), 'btn-toggle-guild-hub')
  assert.ok(hubToggleBtn)
  hubToggleBtn.props.onClick()
  await new Promise(r => setTimeout(r, 30))

  const hubDrawer = findByTestId(mounted.getTree(), 'guild-hub-drawer')
  assert.ok(hubDrawer, 'Guild Hub drawer must open cleanly')
  const unavailableNotice = findByTestId(mounted.getTree(), 'hub-unavailable-notice')
  assert.ok(unavailableNotice, '404 Hub overview must show calm unavailable notice')
  assert.match(collectText(unavailableNotice), /集散枢纽后端路由将在下次重启服务后启用/)
})

test('4. Embedded Guild Hub drawer live wiring: capture inbox, sink status pills, 1-click route, cross-domain query', async () => {
  const fixture = makeRichFederatedFixture()
  const hubCalls = []
  const inboxItems = [
    { id: 'hub-1', title: '排查首屏白屏', summary: '启动时偶发', status: 'inbox' },
  ]
  const fetchImpl = async (url, init = {}) => {
    const u = String(url)
    const method = init.method || 'GET'
    if (u.startsWith('/api/dsh-guild/hub/')) {
      hubCalls.push({ url: u, method, body: init.body ? JSON.parse(init.body) : null })
    }
    if (u === '/api/dsh-intent-tree.global') {
      return { ok: true, status: 200, json: async () => fixture, headers: new Headers() }
    }
    if (u === '/api/dsh-intent-tree.workspaces') {
      return { ok: true, status: 200, json: async () => ({ ok: true, workspaces: [{ path: '/work/active-repo', name: 'active-repo' }] }), headers: new Headers() }
    }
    if (u.startsWith('/api/dsh-guild/hub/overview')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          hub: { inbox: [...inboxItems], routed: [], dormant: [], dismissedCount: 0 },
          workspaces: [{ path: '/work/active-repo', name: 'active-repo' }],
          sediment: { entries: [{ id: 's1' }], targets: [{ id: 'default', path: 'sediment.md' }] },
          sessions: [{ id: 'sess-1' }],
          adapters: [
            { id: 'intent-tree', description: '意图树' },
            { id: 'sediment', description: '沉淀库' },
            { id: 'session', description: '会话' },
          ],
        }),
        headers: new Headers(),
      }
    }
    if (u === '/api/dsh-guild/hub/emit' && method === 'POST') {
      const body = JSON.parse(init.body || '{}')
      inboxItems.unshift({ id: 'hub-2', title: body.text, summary: body.text, status: 'inbox' })
      return { ok: true, status: 200, json: async () => ({ ok: true, entry: inboxItems[0] }), headers: new Headers() }
    }
    if (u === '/api/dsh-guild/hub/route' && method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }), headers: new Headers() }
    }
    if (u.startsWith('/api/dsh-guild/hub/query')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          hits: [{ domain: 'intent-tree', id: 'a-root', title: '联邦画布施工', snippet: '命中节点', workspace: '/work/active-repo' }],
        }),
        headers: new Headers(),
      }
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }), headers: new Headers() }
  }

  const { helpers, mountComponent } = loadClientModule({ fetchImpl })
  const mounted = mountComponent(helpers.IntentTreeApp, { ctx: {}, preferWide: true, initialScopeMode: 'global', tabVisible: true })
  await new Promise(r => setTimeout(r, 30))

  findByTestId(mounted.getTree(), 'btn-toggle-guild-hub').props.onClick()
  await new Promise(r => setTimeout(r, 30))

  // Sink status pills rendered
  const sinkPills = findByTestId(mounted.getTree(), 'hub-sink-pills')
  assert.ok(sinkPills)
  assert.match(collectText(sinkPills), /意图树/)
  assert.match(collectText(sinkPills), /沉淀库/)
  assert.match(collectText(sinkPills), /会话/)

  // Quick capture submit calls /api/dsh-guild/hub/emit
  const captureInput = findByTestId(mounted.getTree(), 'hub-inbox-input')
  captureInput.props.onChange({ target: { value: '随手记：优化启动速度' } })
  const captureForm = findAll(mounted.getTree(), n => n.type === 'form' && n.children?.some(c => c?.props?.['data-testid'] === 'hub-inbox-input'))[0]
  await captureForm.props.onSubmit({ preventDefault: () => {} })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(hubCalls.some(c => c.url === '/api/dsh-guild/hub/emit' && c.body?.text === '随手记：优化启动速度'), true)

  // 1-click route calls /api/dsh-guild/hub/route
  const routeBtn = findByTestId(mounted.getTree(), 'hub-route-intent-hub-1')
  assert.ok(routeBtn)
  routeBtn.props.onClick()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(hubCalls.some(c => c.url === '/api/dsh-guild/hub/route' && c.body?.entryId === 'hub-1' && c.body?.sinkId === 'intent-tree'), true)

  // Cross-domain query calls /api/dsh-guild/hub/query
  const queryInput = findByTestId(mounted.getTree(), 'hub-query-input')
  queryInput.props.onChange({ target: { value: '联邦' } })
  const queryForm = findAll(mounted.getTree(), n => n.type === 'form' && n.children?.some(c => c?.props?.['data-testid'] === 'hub-query-input'))[0]
  await queryForm.props.onSubmit({ preventDefault: () => {} })
  await new Promise(r => setTimeout(r, 20))
  assert.equal(hubCalls.some(c => c.url.startsWith('/api/dsh-guild/hub/query?q=')), true)
  const resultsEl = findByTestId(mounted.getTree(), 'hub-query-results')
  assert.ok(resultsEl)
  assert.match(collectText(resultsEl), /联邦画布施工/)
})

test('5. apiSaveGlobalViewState only swallows 404 fallback and surfaces 403/500 errors', async () => {
  const { helpers } = loadClientModule()
  const makeStatusErr = (status) => {
    const err = new Error(`HTTP ${status}`)
    err.status = status
    err.code = `HTTP_${status}`
    return err
  }
  const origWarn = console.warn
  const warns = []
  console.warn = (...args) => warns.push(args)
  try {
    const res404 = await helpers.apiSaveGlobalViewState(
      { expandedWorkspaces: ['/work/a'] },
      { apiPostFn: async () => { throw makeStatusErr(404) }, writeStorageFn: () => {} },
    )
    assert.equal(res404, null, '404 pre-restart fallback should return null quietly')

    await assert.rejects(
      () => helpers.apiSaveGlobalViewState(
        { expandedWorkspaces: ['/work/a'] },
        { apiPostFn: async () => { throw makeStatusErr(403) }, writeStorageFn: () => {} },
      ),
      (err) => err.status === 403,
    )

    await assert.rejects(
      () => helpers.apiSaveGlobalViewState(
        { expandedWorkspaces: ['/work/a'] },
        { apiPostFn: async () => { throw makeStatusErr(500) }, writeStorageFn: () => {} },
      ),
      (err) => err.status === 500,
    )
    assert.equal(warns.length, 2, '403 and 500 should log warnings instead of silently swallowing')
  } finally {
    console.warn = origWarn
  }
})

test('6. Global federation errors[] surfaces non-blocking warning while healthy workspaces remain visible', async () => {
  const fixture = makeRichFederatedFixture()
  const payloadWithErrors = {
    ...fixture,
    errors: [
      { workspace: '/work/corrupt-repo', name: 'corrupt-repo', code: 'LEDGER_CORRUPT', message: 'Corrupt line 2' },
    ],
  }
  const { helpers, mountComponent } = loadClientModule({
    fetchImpl: async (url) => {
      if (String(url).includes('/api/dsh-intent-tree.global')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => payloadWithErrors }
      }
      if (String(url).includes('/api/dsh-intent-tree.workspaces')) {
        return { ok: true, status: 200, headers: new Map(), json: async () => ({ ok: true, workspaces: [] }) }
      }
      return { ok: false, status: 404, headers: new Map(), json: async () => ({ ok: false }) }
    },
  })

  const mounted = mountComponent(helpers.IntentTreeApp, { preferWide: true, initialScopeMode: 'global' })
  await new Promise(r => setTimeout(r, 40))
  const text = collectText(mounted.getTree())
  assert.match(text, /部分工作区账本读取失败/)
  assert.match(text, /corrupt-repo/)
  assert.match(text, /LEDGER_CORRUPT/)
  // Healthy workspace from fixture must still render
  assert.match(text, /active-repo/)
})
