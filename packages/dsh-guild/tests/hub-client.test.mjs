import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const pkgDir = path.resolve(__dirname, '..')
const clientPath = path.join(pkgDir, 'client.js')
const zhLocalePath = path.join(pkgDir, 'locale', 'zh.json')
const enLocalePath = path.join(pkgDir, 'locale', 'en.json')

const requireFromHere = createRequire(import.meta.url)

function resolveOptional(pkgName) {
  const envPaths = process.env.NODE_PATH
    ? process.env.NODE_PATH.split(path.delimiter).filter(Boolean)
    : []
  const searchPaths = [
    pkgDir,
    path.resolve(pkgDir, '..', '..'),
    process.cwd(),
    ...envPaths,
  ]
  for (const base of searchPaths) {
    try {
      const resolved = requireFromHere.resolve(pkgName, { paths: [base] })
      return requireFromHere(resolved)
    } catch {}
  }
  try {
    return requireFromHere(pkgName)
  } catch {
    return null
  }
}

const jsdomMod = resolveOptional('jsdom')
const JSDOM = jsdomMod?.JSDOM || null

if (JSDOM) {
  // Initialize DOM globals BEFORE requiring react-dom/client so React 18 detects real DOM `oninput` support.
  const bootstrapDom = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: 'http://localhost/' })
  globalThis.window = bootstrapDom.window
  globalThis.document = bootstrapDom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: bootstrapDom.window.navigator, configurable: true, writable: true })
  globalThis.HTMLElement = bootstrapDom.window.HTMLElement
  globalThis.HTMLInputElement = bootstrapDom.window.HTMLInputElement
  globalThis.HTMLSelectElement = bootstrapDom.window.HTMLSelectElement
  globalThis.Event = bootstrapDom.window.Event
  globalThis.KeyboardEvent = bootstrapDom.window.KeyboardEvent
  globalThis.localStorage = bootstrapDom.window.localStorage
}

const React = resolveOptional('react')
const ReactDOMClient = JSDOM ? resolveOptional('react-dom/client') : null
const HAS_REAL_DOM_REACT = Boolean(JSDOM && React && ReactDOMClient)
const act = React?.act || (async (fn) => { await fn() })

function createFakeReact() {
  return {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false),
    }),
    Fragment: Symbol('Fragment'),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useRef: (init) => ({ current: init }),
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useEffect: () => {},
  }
}

function collectVdomText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectVdomText).join(' ')
  if (typeof node === 'object') {
    if (typeof node.type === 'function') {
      return collectVdomText(node.type(node.props || {}))
    }
    return collectVdomText(node.children)
  }
  return ''
}

async function flushUi(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms))
  })
}

function loadGuildClientPlugin(reactImpl = React || createFakeReact()) {
  const clientCode = fs.readFileSync(clientPath, 'utf8')
  let loadedModule = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
      addEventListener() {},
      removeEventListener() {},
      document: globalThis.document,
      localStorage: globalThis.localStorage,
      requestAnimationFrame: (cb) => setTimeout(cb, 0),
    },
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    fetch: (...args) => globalThis.fetch(...args),
    CSS: { escape: (s) => String(s) },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    URLSearchParams,
    encodeURIComponent,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })
  assert.ok(loadedModule && typeof loadedModule.factory === 'function', 'client.js must register via __ModuleLoader__')
  return loadedModule.factory((id) => {
    if (id === 'react') return reactImpl
    throw new Error(`unexpected client require(${id})`)
  })
}

function createSampleOverview() {
  return {
    ok: true,
    revision: 7,
    hub: {
      inbox: [
        {
          id: 'hub-1',
          title: '梳理跨工作区意图流转',
          text: '把零散线索先收拢进集散池，再按需分流到意图树、沉淀或会话',
          sourceKind: 'user',
          suggestedSink: 'workspace-intent-tree',
          createdAt: '2026-12-23T08:00:00+08:00',
        },
        {
          id: 'hub-2',
          title: '沉淀一条设计随笔',
          text: '沉淀既是去处也是来处',
          sourceKind: 'sediment',
          suggestedSink: 'sediment',
          createdAt: '2026-12-23T08:02:00+08:00',
        },
      ],
      routed: [
        {
          id: 'hub-r1',
          title: '修复冷启动索引耗时',
          text: '优化工作区扫描性能',
          sourceKind: 'user',
          routes: [
            {
              sinkId: 'workspace-intent-tree',
              target: '/workspaces/alpha-app',
              mode: 'node',
              peek: { status: 'active', label: '进行中', summary: '已在 alpha-app 意图树施工中' },
            },
          ],
        },
        {
          id: 'hub-r2',
          title: '归档旧配置清单',
          text: '完成历史配置归档',
          sourceKind: 'daily',
          routes: [
            {
              sinkId: 'sediment',
              target: 'inbox.md',
              peek: { status: 'completed', summary: '已写入沉淀河床' },
            },
          ],
        },
        {
          id: 'hub-r3',
          title: '临时探针会话跟进',
          text: '检查探针实验结果',
          sourceKind: 'session',
          routes: [
            {
              sinkId: 'session',
              target: 'sess-alpha-1',
              peek: { status: 'missing', summary: '原会话已归档清理' },
            },
          ],
        },
      ],
      dormant: [
        {
          id: 'hub-d1',
          title: '远期构想：离线索引压缩',
          text: '以后再看也不急',
          sourceKind: 'user',
          updatedAt: '2026-12-20T10:00:00+08:00',
        },
      ],
      dismissedCount: 3,
    },
    workspaces: [
      {
        workspace: '/workspaces/alpha-app',
        name: 'alpha-app',
        counts: { running: 2, needsDecision: 1, total: 6 },
        roots: [
          {
            id: 'root-1',
            title: '全局集散枢纽重构',
            status: 'needs_decision',
            decisionQuestion: '默认收起已流转列表还是常驻显示？',
            children: [
              { id: 'c-1', title: '前端温润手账布局', status: 'running' },
              { id: 'c-2', title: '四动词后端适配器', status: 'accepted' },
            ],
          },
        ],
        ruleRoots: [
          { id: 'rule:completed', title: '全部完成', count: 4 },
          { id: 'rule:backlog', title: '待办池', count: 2 },
        ],
      },
      {
        workspace: '/workspaces/beta-lab',
        name: 'beta-lab',
        counts: { running: 1, needsDecision: 0, total: 2 },
        roots: [
          {
            id: 'root-2',
            title: '实时同步延迟排查',
            status: 'running',
            children: [],
          },
        ],
        ruleRoots: [],
      },
    ],
    daily: {
      latestDate: '2026-12-23',
      latestPath: 'guild/daily/2026-12-23.md',
      pendingItems: [
        {
          key: 'daily-k1',
          title: '跟进插件构建脚本缓存清理',
          text: '⏳ 昨天验证时留下的一条待收口小尾巴',
          sourceFile: 'guild/daily/2026-12-23.md',
          alreadyInHub: false,
        },
        {
          key: 'daily-k2',
          title: '核对旧文档链接',
          text: '已在集散池中等待分流',
          sourceFile: 'guild/daily/2026-12-23.md',
          alreadyInHub: true,
        },
      ],
      reports: [
        { date: '2026-12-23', kind: 'daily', title: '2026-12-23 觉照日报', path: 'guild/daily/2026-12-23.md', excerpt: '主线清晰，有 1 条未完断点。' },
        { date: '2026-W51', kind: 'weekly', title: '2026-W51 周报总结', path: 'guild/weekly/2026-W51.md', excerpt: '完成核心基础设施收敛。' },
      ],
    },
    sediment: {
      entries: [
        {
          id: 'sed-1',
          title: '双视角对偶集散模型笔记',
          kind: 'note',
          path: 'notes/hub-duality.md',
          excerpt: '用户视角把公会当来去口，公会视角把各工作区和会话当来去口。',
          updatedAt: '2026-12-22T22:00:00+08:00',
        },
      ],
      targets: [
        { id: 'inbox.md', label: 'inbox.md 顺手便签' },
        { id: 'notes/ideas.md', label: 'ideas.md 灵感笔记' },
      ],
    },
    sessions: [
      { id: 'sess-alpha-1', title: '主控编排会话', workspace: '/workspaces/alpha-app', updatedAt: '2026-12-23T08:01:00+08:00', isActive: true },
      { id: 'sess-beta-2', title: '实验诊断会话', workspace: '/workspaces/beta-lab', updatedAt: '2026-12-23T07:30:00+08:00', isActive: false },
    ],
    adapters: [
      { id: 'intent-tree', label: '工作区意图树', roles: ['source', 'sink'], summary: '2 个工作区' },
      { id: 'sediment', label: '沉淀整理', roles: ['source', 'sink'], summary: '1 条河床笔记' },
      { id: 'daily-awareness', label: '觉照日报', roles: ['source'], summary: '1 条待收断点' },
      { id: 'session', label: '会话待收', roles: ['source', 'sink'], summary: '2 个近期会话' },
    ],
    query: { q: '', hits: [] },
  }
}

function createSampleLegacyBoard() {
  return {
    ok: true,
    roots: [{ id: 'R-1', kind: 'root', task: '旧版公会示例根目标', amendments: [] }],
    tickets: [
      {
        id: 'T-1',
        kind: 'ticket',
        task: '旧版公海待领委托',
        holder: 'guild',
        epoch: 1,
        intentRevision: 'rev-1',
        intent: [{ id: 'R-1', task: '旧版公会示例根目标', corrections: [] }],
        amendments: [],
      },
    ],
    groups: [{ id: 'G-1', source: 'R-1', members: ['T-1'] }],
    openPool: [
      {
        id: 'T-1',
        kind: 'ticket',
        task: '旧版公海待领委托',
        holder: 'guild',
        epoch: 1,
        intentRevision: 'rev-1',
        intent: [{ id: 'R-1', task: '旧版公会示例根目标', corrections: [] }],
      },
    ],
    completedTickets: [],
    allPending: [],
    frontdesk: { frontdesk: { shiftId: 'shift-1', seq: 1, model: 'test-model' }, shiftProgress: { handled: 1, maxLetters: 10 }, pending: [] },
    presence: { sessions: {} },
    sessionBadges: {},
    sessionTitles: {},
  }
}

function setupDomEnv(fetchImpl) {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  })
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    navigator: globalThis.navigator,
    localStorage: globalThis.localStorage,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLSelectElement: globalThis.HTMLSelectElement,
    Event: globalThis.Event,
    KeyboardEvent: globalThis.KeyboardEvent,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: globalThis.IS_REACT_ACT_ENVIRONMENT,
  }
  globalThis.window = dom.window
  globalThis.document = dom.window.document
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true, writable: true })
  globalThis.localStorage = dom.window.localStorage
  globalThis.HTMLElement = dom.window.HTMLElement
  globalThis.HTMLInputElement = dom.window.HTMLInputElement
  globalThis.HTMLSelectElement = dom.window.HTMLSelectElement
  globalThis.Event = dom.window.Event
  globalThis.KeyboardEvent = dom.window.KeyboardEvent
  globalThis.fetch = fetchImpl
  globalThis.IS_REACT_ACT_ENVIRONMENT = true

  return {
    dom,
    container: dom.window.document.getElementById('root'),
    cleanup() {
      dom.window.close()
      globalThis.window = prev.window
      globalThis.document = prev.document
      Object.defineProperty(globalThis, 'navigator', { value: prev.navigator, configurable: true, writable: true })
      globalThis.localStorage = prev.localStorage
      globalThis.HTMLElement = prev.HTMLElement
      globalThis.HTMLInputElement = prev.HTMLInputElement
      globalThis.HTMLSelectElement = prev.HTMLSelectElement
      globalThis.Event = prev.Event
      globalThis.KeyboardEvent = prev.KeyboardEvent
      globalThis.fetch = prev.fetch
      globalThis.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT
    },
  }
}

function setNativeInputValue(el, value) {
  if (typeof el.focus === 'function') el.focus()
  const isSelect = el.tagName === 'SELECT'
  const proto = isSelect
    ? globalThis.HTMLSelectElement.prototype
    : globalThis.HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
  if (setter) setter.call(el, value)
  else el.value = value
  el.dispatchEvent(new globalThis.Event(isSelect ? 'change' : 'input', { bubbles: true }))
}

function findButtonByText(rootEl, text) {
  return Array.from(rootEl.querySelectorAll('button')).find((b) => b.textContent && b.textContent.includes(text))
}

test('1. Locale files and client.js stay clean (no hardcoded private paths or personal UUIDs)', () => {
  const clientSrc = fs.readFileSync(clientPath, 'utf8')
  const zh = JSON.parse(fs.readFileSync(zhLocalePath, 'utf8'))
  const en = JSON.parse(fs.readFileSync(enLocalePath, 'utf8'))

  assert.equal(zh.panel, '集散枢纽')
  assert.ok(zh.meta.title.includes('集散枢纽'))
  assert.equal(en.panel, 'Guild Hub')
  assert.ok(en.meta.title.includes('Guild Hub'))

  assert.equal(clientSrc.includes('/root/'), false, 'client.js must not hardcode /root/ paths')
  assert.equal(clientSrc.includes('session-26315b1f'), false, 'client.js must not hardcode personal session UUIDs')
})

test('2. Full Hub UI flow: Quick Enter drop, 3-sink inline routing, state transitions, peek lamps, daily pull-in, sediment feedback & piercing search', async () => {
  const overview = createSampleOverview()
  const calls = []
  const openedSessions = []

  const mockFetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase()
    const body = opts.body ? JSON.parse(opts.body) : null
    calls.push({ url: String(url), method, body })

    if (String(url).startsWith('/api/dsh-guild/hub/overview')) {
      return { ok: true, status: 200, async json() { return structuredClone(overview) } }
    }
    if (String(url) === '/api/dsh-guild/hub/emit' && method === 'POST') {
      const entry = {
        id: `hub-new-${overview.hub.inbox.length + 1}`,
        title: body.title || body.text,
        text: body.text,
        sourceKind: body.sourceKind || 'user',
        createdAt: '2026-12-23T08:10:00+08:00',
      }
      overview.hub.inbox.unshift(entry)
      overview.revision += 1
      return { ok: true, status: 200, async json() { return { ok: true, entry, revision: overview.revision } } }
    }
    if (String(url) === '/api/dsh-guild/hub/route' && method === 'POST') {
      const idx = overview.hub.inbox.findIndex((e) => e.id === body.entryId)
      const [moved] = idx >= 0 ? overview.hub.inbox.splice(idx, 1) : [{ id: body.entryId, title: body.entryId }]
      const route = {
        sinkId: body.sinkId,
        target: body.target,
        mode: body.mode,
        note: body.note,
        peek: { status: 'active', summary: `已落到 ${body.sinkId}` },
      }
      moved.routes = [route]
      overview.hub.routed.unshift(moved)
      overview.revision += 1
      return { ok: true, status: 200, async json() { return { ok: true, entry: moved, route, revision: overview.revision } } }
    }
    if (String(url) === '/api/dsh-guild/hub/state' && method === 'POST') {
      const allBuckets = [overview.hub.inbox, overview.hub.routed, overview.hub.dormant]
      let targetEntry = null
      for (const bucket of allBuckets) {
        const i = bucket.findIndex((e) => e.id === body.entryId)
        if (i >= 0) {
          targetEntry = bucket.splice(i, 1)[0]
          break
        }
      }
      if (targetEntry) {
        if (body.status === 'dormant') overview.hub.dormant.unshift(targetEntry)
        else if (body.status === 'dismissed') overview.hub.dismissedCount += 1
        else if (body.status === 'inbox') overview.hub.inbox.unshift(targetEntry)
      }
      overview.revision += 1
      return { ok: true, status: 200, async json() { return { ok: true, entry: targetEntry, revision: overview.revision } } }
    }
    if (String(url) === '/api/dsh-guild/hub/scan-daily' && method === 'POST') {
      const keys = body?.keys || overview.daily.pendingItems.filter((i) => !i.alreadyInHub).map((i) => i.key)
      const added = []
      for (const item of overview.daily.pendingItems) {
        if (keys.includes(item.key) && !item.alreadyInHub) {
          item.alreadyInHub = true
          const e = { id: `hub-${item.key}`, title: item.title, text: item.text, sourceKind: 'daily' }
          overview.hub.inbox.unshift(e)
          added.push(e)
        }
      }
      overview.revision += 1
      return { ok: true, status: 200, async json() { return { ok: true, added, skippedCount: 0, revision: overview.revision } } }
    }
    if (String(url).startsWith('/api/dsh-guild/hub/query')) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            ok: true,
            q: '重构',
            hits: [
              { id: 'hit-ws-1', kind: 'workspace-intent-tree', title: '全局集散枢纽重构', workspaceName: 'alpha-app', excerpt: '待拍板主线' },
              { id: 'sess-alpha-1', kind: 'session', title: '主控编排会话', sessionId: 'sess-alpha-1', workspace: '/workspaces/alpha-app' },
            ],
          }
        },
      }
    }
    if (String(url).includes('dsh-guild.board')) {
      return { ok: true, status: 200, async json() { return createSampleLegacyBoard() } }
    }
    if (String(url).includes('dsh-guild.options')) {
      return { ok: true, status: 200, async json() { return { ok: true, presets: [], workspaces: [], modelCatalog: { groups: [] } } } }
    }
    return { ok: false, status: 404, async json() { return { ok: false, error: { message: 'Not Found' } } } }
  }

  if (!HAS_REAL_DOM_REACT) {
    const prevFetch = globalThis.fetch
    globalThis.fetch = mockFetch
    try {
      const fakeReact = createFakeReact()
      const plugin = loadGuildClientPlugin(fakeReact)
      const { GuildHubApp, createHubStore, createGuildStore, normalizePeek, resolveSinkId } = plugin.__testHelpers
      const hubStore = createHubStore()
      const legacyStore = createGuildStore()

      await hubStore.fetchOverview({ silent: false })
      const renderedTab1 = collectVdomText(GuildHubApp({ hubStore, legacyStore, onOpenSession: () => {} }))
      assert.ok(renderedTab1.includes('意图树 · 公会集散枢纽'))
      assert.ok(renderedTab1.includes('梳理跨工作区意图流转'))
      assert.ok(renderedTab1.includes('alpha-app'))

      assert.equal(resolveSinkId(hubStore.getState().overview.adapters, 'workspace'), 'intent-tree')
      assert.equal(resolveSinkId(hubStore.getState().overview.adapters, 'sediment'), 'sediment')
      assert.equal(resolveSinkId(hubStore.getState().overview.adapters, 'session'), 'session')

      await hubStore.emitEntry({ text: '灵感：支持快捷键一键唤起集散池', sourceKind: 'user' })
      assert.ok(calls.some((c) => c.url === '/api/dsh-guild/hub/emit'))

      await hubStore.routeEntry({ entryId: 'hub-1', sinkId: 'intent-tree', target: '/workspaces/alpha-app', mode: 'open' })
      await hubStore.routeEntry({ entryId: 'hub-2', sinkId: 'sediment', target: 'notes/ideas.md' })
      await hubStore.setEntryState({ entryId: 'hub-d1', status: 'inbox' })
      await hubStore.scanDaily({ keys: ['daily-k1'] })
      const qRes = await hubStore.runQuery('重构')
      assert.equal(qRes.hits.length, 2)

      const peeks = hubStore.getState().overview.hub.routed.map((e) => normalizePeek(e).kind)
      assert.ok(peeks.includes('active') && peeks.includes('done') && peeks.includes('missing'))

      hubStore.setState({ activeTab: 'awareness' })
      const renderedTab2 = collectVdomText(GuildHubApp({ hubStore, legacyStore, onOpenSession: () => {} }))
      assert.ok(renderedTab2.includes('每日 / 每周觉照断点'))
      assert.ok(renderedTab2.includes('双视角对偶集散模型笔记'))

      hubStore.setState({ activeTab: 'legacy' })
      await legacyStore.refresh({ silent: false })
      const renderedTab3 = collectVdomText(GuildHubApp({ hubStore, legacyStore, onOpenSession: () => {} }))
      assert.ok(renderedTab3.includes('旧版公海待领委托'))
    } finally {
      globalThis.fetch = prevFetch
    }
    return
  }

  const env = setupDomEnv(mockFetch)
  let root = null
  try {
    const plugin = loadGuildClientPlugin()
    const { GuildHubApp, createHubStore, createGuildStore } = plugin.__testHelpers
    const hubStore = createHubStore()
    const legacyStore = createGuildStore()

    await act(async () => {
      root = ReactDOMClient.createRoot(env.container)
      root.render(React.createElement(GuildHubApp, {
        hubStore,
        legacyStore,
        onOpenSession: (sid) => openedSessions.push(sid),
      }))
    })
    await flushUi(30)

    // A. Default Tab 1 renders warm parchment Hub, adapters, inbox, and federated workspaces
    assert.equal(hubStore.getState().error, null, `unexpected hub error: ${hubStore.getState().error}`)
    assert.ok(env.container.textContent.includes('意图树 · 公会集散枢纽'))
    assert.equal(env.container.querySelectorAll('[data-adapter-id]').length, 4)
    assert.ok(env.container.textContent.includes('梳理跨工作区意图流转'))
    assert.ok(env.container.textContent.includes('alpha-app'))
    assert.ok(env.container.textContent.includes('待拍板：默认收起已流转列表还是常驻显示？'))
    assert.ok(env.container.textContent.includes('全部完成'))

    // Expand L1 children of federated root & send one back to hub
    const rootTrigger = env.container.querySelector('.dsh-hub-root-trigger')
    await act(async () => { rootTrigger.click() })
    await flushUi(10)
    assert.ok(env.container.textContent.includes('前端温润手账布局'))

    // B. Quick Enter Drop (zero required fields)
    const dropInput = env.container.querySelector('input[aria-label="快速投递到集散池"]')
    assert.ok(dropInput)
    await act(async () => { setNativeInputValue(dropInput, '灵感：支持快捷键一键唤起集散池') })
    await act(async () => {
      dropInput.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await flushUi(30)

    const emitCall = calls.find((c) => c.url === '/api/dsh-guild/hub/emit' && c.body?.text === '灵感：支持快捷键一键唤起集散池')
    assert.ok(emitCall, 'Enter key must submit POST /api/dsh-guild/hub/emit')
    assert.ok(env.container.textContent.includes('灵感：支持快捷键一键唤起集散池'))

    // C. One-click inline routing to Workspace Intent Tree (open mode)
    const firstCard = env.container.querySelector('[data-hub-entry-id="hub-1"]')
    assert.ok(firstCard)
    await act(async () => { findButtonByText(firstCard, '就地分流').click() })
    const modeSelect = firstCard.querySelector('select[aria-label="写入形态"]')
    await act(async () => { setNativeInputValue(modeSelect, 'open') })
    await act(async () => { findButtonByText(firstCard, '确认分流').click() })
    await flushUi(30)

    const routeWsCall = calls.find((c) => c.url === '/api/dsh-guild/hub/route' && c.body?.entryId === 'hub-1')
    assert.ok(routeWsCall, 'must route hub-1 to intent-tree')
    assert.equal(routeWsCall.body.sinkId, 'intent-tree')
    assert.equal(routeWsCall.body.target, '/workspaces/alpha-app')
    assert.equal(routeWsCall.body.mode, 'open')

    // D. One-click inline routing to Sediment
    const secondCard = env.container.querySelector('[data-hub-entry-id="hub-2"]')
    assert.ok(secondCard)
    await act(async () => { findButtonByText(secondCard, '就地分流').click() })
    const sedSelect = secondCard.querySelector('select[aria-label="沉淀去处"]')
    await act(async () => { setNativeInputValue(sedSelect, 'notes/ideas.md') })
    await act(async () => { findButtonByText(secondCard, '确认分流').click() })
    await flushUi(30)

    const routeSedCall = calls.find((c) => c.url === '/api/dsh-guild/hub/route' && c.body?.entryId === 'hub-2')
    assert.ok(routeSedCall, 'must route hub-2 to sediment')
    assert.equal(routeSedCall.body.sinkId, 'sediment')
    assert.equal(routeSedCall.body.target, 'notes/ideas.md')

    // E. Route newly dropped item to Session sink
    const thirdCard = env.container.querySelector('[data-hub-entry-id^="hub-new-"]')
    assert.ok(thirdCard)
    const thirdId = thirdCard.getAttribute('data-hub-entry-id')
    await act(async () => { findButtonByText(thirdCard, '就地分流').click() })
    await act(async () => { findButtonByText(thirdCard, '会话待收').click() })
    await act(async () => { findButtonByText(thirdCard, '确认分流').click() })
    await flushUi(30)

    const routeSessCall = calls.find((c) => c.url === '/api/dsh-guild/hub/route' && c.body?.entryId === thirdId)
    assert.ok(routeSessCall, 'must route entry to session sink')
    assert.equal(routeSessCall.body.sinkId, 'session')
    assert.equal(routeSessCall.body.target, 'sess-alpha-1')

    // F. Expand Routed History & verify live peek status lamps (active, done, missing)
    const routedSection = env.container.querySelector('[data-hub-section="routed"]')
    await act(async () => { routedSection.querySelector('.dsh-hub-collapse-head').click() })
    assert.ok(routedSection.querySelector('[data-peek-status="active"]'), 'must render active peek lamp')
    assert.ok(routedSection.querySelector('[data-peek-status="done"]'), 'must render completed peek lamp')
    assert.ok(routedSection.querySelector('[data-peek-status="missing"]'), 'must render missing peek lamp')

    // Expand Dormant Capsule & wake dormant item back to inbox
    const dormantSection = env.container.querySelector('[data-hub-section="dormant"]')
    await act(async () => { dormantSection.querySelector('.dsh-hub-collapse-head').click() })
    assert.ok(dormantSection.textContent.includes('远期构想：离线索引压缩'))
    await act(async () => { findButtonByText(dormantSection, '唤醒回池').click() })
    await flushUi(30)
    assert.ok(calls.some((c) => c.url === '/api/dsh-guild/hub/state' && c.body?.entryId === 'hub-d1' && c.body?.status === 'inbox'))

    // G. Piercing Global Search
    const searchInput = env.container.querySelector('input[aria-label="全局穿透搜索"]')
    await act(async () => { setNativeInputValue(searchInput, '重构') })
    await act(async () => {
      searchInput.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    })
    await flushUi(30)
    const searchPanel = env.container.querySelector('[data-hub-search-results="1"]')
    assert.ok(searchPanel, 'must show piercing search results panel')
    assert.ok(searchPanel.textContent.includes('全局集散枢纽重构'))
    await act(async () => { findButtonByText(searchPanel, '打开会话 ↗').click() })
    assert.deepEqual(openedSessions, ['sess-alpha-1'])
    await act(async () => { findButtonByText(searchPanel, '关闭结果').click() })

    // H. Tab 2: Awareness & Sediment (daily pull-in + bidirectional sediment feedback)
    await act(async () => { findButtonByText(env.container, '觉照与沉淀').click() })
    const dailySec = env.container.querySelector('[data-hub-section="daily-awareness"]')
    assert.ok(dailySec && dailySec.textContent.includes('跟进插件构建脚本缓存清理'))
    assert.ok(dailySec.textContent.includes('已在集散池'))
    const itemCard = dailySec.querySelector('[data-daily-key="daily-k1"]')
    await act(async () => { findButtonByText(itemCard, '收入集散池').click() })
    await flushUi(30)
    assert.ok(calls.some((c) => c.url === '/api/dsh-guild/hub/scan-daily' && JSON.stringify(c.body?.keys) === JSON.stringify(['daily-k1'])))

    const sedSec = env.container.querySelector('[data-hub-section="sediment-riverbed"]')
    assert.ok(sedSec && sedSec.textContent.includes('双视角对偶集散模型笔记'))
    await act(async () => { findButtonByText(sedSec, '反哺进集散池').click() })
    await flushUi(30)
    assert.ok(calls.some((c) => c.url === '/api/dsh-guild/hub/emit' && c.body?.sourceKind === 'sediment'))

    // I. Tab 3: Legacy Guild Board compatibility
    await act(async () => { findButtonByText(env.container, '公海 / 前台').click() })
    await flushUi(30)
    assert.ok(env.container.querySelector('.dsh-guild-app.is-embedded'), 'legacy board must mount inside Tab 3')
    assert.ok(env.container.textContent.includes('旧版公海待领委托'))
    assert.ok(env.container.textContent.includes('发布委托'))
  } finally {
    if (root) await act(async () => { root.unmount() })
    env.cleanup()
  }
})

test('3. Graceful 404 fallback to legacy Guild Board and smooth recovery on retry', async () => {
  let hubReady = false
  const overview = createSampleOverview()

  const mockFetch = async (url) => {
    if (String(url).startsWith('/api/dsh-guild/hub/overview')) {
      if (!hubReady) {
        return { ok: false, status: 404, async json() { return { ok: false, error: { message: 'Not Found' } } } }
      }
      return { ok: true, status: 200, async json() { return structuredClone(overview) } }
    }
    if (String(url).includes('dsh-guild.board')) {
      return { ok: true, status: 200, async json() { return createSampleLegacyBoard() } }
    }
    if (String(url).includes('dsh-guild.options')) {
      return { ok: true, status: 200, async json() { return { ok: true, presets: [], workspaces: [], modelCatalog: { groups: [] } } } }
    }
    return { ok: false, status: 404, async json() { return {} } }
  }

  if (!HAS_REAL_DOM_REACT) {
    const prevFetch = globalThis.fetch
    globalThis.fetch = mockFetch
    try {
      const fakeReact = createFakeReact()
      const plugin = loadGuildClientPlugin(fakeReact)
      const { GuildHubApp, createHubStore, createGuildStore } = plugin.__testHelpers
      const hubStore = createHubStore()
      const legacyStore = createGuildStore()
      await hubStore.fetchOverview({ silent: false })
      await legacyStore.refresh({ silent: false })
      assert.equal(hubStore.getState().legacyFallback, true)
      const fallbackText = collectVdomText(GuildHubApp({ hubStore, legacyStore, onOpenSession: () => {} }))
      assert.ok(fallbackText.includes('温和回退到旧版公海面板'))
      assert.ok(fallbackText.includes('旧版公海待领委托'))

      hubReady = true
      await hubStore.retryHub()
      assert.equal(hubStore.getState().legacyFallback, false)
      const hubText = collectVdomText(GuildHubApp({ hubStore, legacyStore, onOpenSession: () => {} }))
      assert.ok(hubText.includes('流动集散池'))
    } finally {
      globalThis.fetch = prevFetch
    }
    return
  }

  const env = setupDomEnv(mockFetch)
  let root = null
  try {
    const plugin = loadGuildClientPlugin()
    const { GuildHubApp, createHubStore, createGuildStore } = plugin.__testHelpers
    const hubStore = createHubStore()
    const legacyStore = createGuildStore()

    await act(async () => {
      root = ReactDOMClient.createRoot(env.container)
      root.render(React.createElement(GuildHubApp, {
        hubStore,
        legacyStore,
        onOpenSession: () => {},
      }))
    })
    await flushUi(40)

    // Fallback banner + full legacy board rendered cleanly (no crash / blank screen)
    assert.ok(env.container.querySelector('[data-hub-fallback="legacy"]'), 'must enter legacy fallback on 404')
    assert.ok(env.container.textContent.includes('温和回退到旧版公海面板'))
    assert.ok(env.container.textContent.includes('旧版公海待领委托'))

    // Simulate backend upgrade + retry click
    hubReady = true
    await act(async () => { findButtonByText(env.container, '重试集散枢纽').click() })
    await flushUi(40)

    assert.equal(env.container.querySelector('[data-hub-fallback="legacy"]'), null, 'must exit fallback once hub responds 200')
    assert.ok(env.container.textContent.includes('流动集散池'))
  } finally {
    if (root) await act(async () => { root.unmount() })
    env.cleanup()
  }
})

test('4. Plugin apply(ctx) wires sidebar panel, main slot, and session menu legacy switch cleanly', async () => {
  const registered = []
  const selectedPanels = []
  const mockFetch = async (url) => {
    if (String(url).startsWith('/api/dsh-guild/hub/overview')) {
      return { ok: true, status: 200, async json() { return createSampleOverview() } }
    }
    if (String(url).includes('dsh-guild.board')) {
      return { ok: true, status: 200, async json() { return createSampleLegacyBoard() } }
    }
    return { ok: true, status: 200, async json() { return { ok: true } } }
  }

  if (!HAS_REAL_DOM_REACT) {
    const prevFetch = globalThis.fetch
    globalThis.fetch = mockFetch
    try {
      const plugin = loadGuildClientPlugin(createFakeReact())
      const dispose = plugin.apply({
        slots: {
          inject(_name, fn) { return fn() },
          register(meta, render) {
            registered.push({ meta, render })
            return () => {}
          },
        },
        layout: { selectPanel(id) { selectedPanels.push(id) } },
        uiWorkspace: { openSession() {} },
      })
      const panelIcon = registered.find((r) => r.meta.name === 'sidebar.panellist')
      const mainSlot = registered.find((r) => r.meta.name === 'main')
      assert.ok(panelIcon && panelIcon.meta.id === 'dsh-guild')
      assert.equal(panelIcon.meta.label(), '集散枢纽')
      assert.ok(mainSlot && mainSlot.meta.key === 'dsh-guild')
      dispose()
    } finally {
      globalThis.fetch = prevFetch
    }
    return
  }

  const env = setupDomEnv(mockFetch)
  try {
    const plugin = loadGuildClientPlugin()
    const dispose = plugin.apply({
      slots: {
        inject(_name, fn) { return fn() },
        register(meta, render) {
          registered.push({ meta, render })
          return () => {}
        },
      },
      layout: {
        selectPanel(id) { selectedPanels.push(id) },
      },
      uiWorkspace: {
        openSession() {},
      },
    })
    await flushUi(40)

    const panelIcon = registered.find((r) => r.meta.name === 'sidebar.panellist')
    const mainSlot = registered.find((r) => r.meta.name === 'main')
    assert.ok(panelIcon && panelIcon.meta.id === 'dsh-guild')
    assert.equal(panelIcon.meta.label(), '集散枢纽')
    assert.ok(mainSlot && mainSlot.meta.key === 'dsh-guild')
    assert.ok(env.dom.window.document.head.querySelector('style[data-dsh-guild-styles="1"]'))

    dispose()
    assert.equal(env.dom.window.document.head.querySelector('style[data-dsh-guild-styles="1"]'), null)
  } finally {
    env.cleanup()
  }
})
