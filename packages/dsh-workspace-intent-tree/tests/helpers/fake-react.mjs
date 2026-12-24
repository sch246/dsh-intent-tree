/**
 * Shared test helpers for @local/dsh-workspace-intent-tree client & layout tests.
 * Keeps tests self-contained without depending on external live workspaces.
 */

export function createStatelessFakeReact() {
  return {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== true),
    }),
    Fragment: Symbol('Fragment'),
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useMemo: (fn) => fn(),
    useRef: (init) => ({ current: init }),
    useCallback: (fn) => fn,
  }
}

export function createStatefulFakeReact({ onStateChange = null } = {}) {
  let hookCursor = 0
  const hookSlots = []
  let activeEffects = []

  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]))

  const react = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false && c !== true),
    }),
    Fragment: Symbol('Fragment'),
    useState: (init) => {
      const idx = hookCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = typeof init === 'function' ? init() : init
      }
      const setState = (val) => {
        const next = typeof val === 'function' ? val(hookSlots[idx]) : val
        if (Object.is(next, hookSlots[idx])) return
        hookSlots[idx] = next
        if (onStateChange) onStateChange()
      }
      return [hookSlots[idx], setState]
    },
    useEffect: (fn, deps) => {
      const idx = hookCursor++
      const prev = hookSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        activeEffects.push({ idx, fn, deps, prevCleanup: prev?.cleanup })
      }
    },
    useMemo: (fn, deps) => {
      const idx = hookCursor++
      const prev = hookSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = fn()
        hookSlots[idx] = { value, deps }
        return value
      }
      return prev.value
    },
    useRef: (init) => {
      const idx = hookCursor++
      if (!(idx in hookSlots)) {
        hookSlots[idx] = { current: init }
      }
      return hookSlots[idx]
    },
    useCallback: (fn, deps) => {
      const idx = hookCursor++
      const prev = hookSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        hookSlots[idx] = { fn, deps }
        return fn
      }
      return prev.fn
    },
  }

  return {
    react,
    resetCursor() {
      hookCursor = 0
    },
    flushEffects() {
      const toRun = activeEffects
      activeEffects = []
      for (const eff of toRun) {
        if (typeof eff.prevCleanup === 'function') {
          try { eff.prevCleanup() } catch {}
        }
        hookSlots[eff.idx] = { deps: eff.deps, cleanup: null }
        const cleanup = eff.fn()
        hookSlots[eff.idx] = { deps: eff.deps, cleanup }
      }
    },
    cleanupAll() {
      for (const slot of hookSlots) {
        if (slot && typeof slot.cleanup === 'function') {
          try { slot.cleanup() } catch {}
        }
      }
    },
  }
}

/**
 * Deterministic multi-root workspace snapshot fixture used in place of external live
 * workspace snapshots (/root/pvz, /root/dsh-context-os). Covers:
 * - 1 active root with running/debt/needs_decision/accepted descendants
 * - 3 fully-accepted completed roots (auto-folded under rule:completed)
 * - 2 unstarted debt roots (must remain visible on main canvas)
 * - anchored & free open inspirations with realistic verbose fields
 */
export function buildRealisticSnapshotFixture(name = 'fixture-ws') {
  const verboseQuote = '这是一段用于模拟真实工作区对话锚点的原始需求描述，包含完整背景、边界约束、历史纠偏上下文与预期验收体验，确保分层压缩和视界投影的字节压缩率可以被稳定复现而无需依赖外部活仓库。同时保留决策讨论中的权衡点与关联节点线索，方便回溯。'
  const verboseSummary = '已完成实现并通过独立端到端验证，涉及主链路状态流转、持久化快照、事件日志重放、跨会话绑定与界面渲染同步，核验无未授权限制且已附可复查证据路径。'
  const nodes = []
  const edges = []

  const addNode = (n) => {
    nodes.push({
      summary: verboseSummary,
      userQuote: verboseQuote,
      dependsOn: [],
      relatesTo: [],
      createdAt: '2026-11-10T08:00:00.000Z',
      updatedAt: '2026-11-12T09:00:00.000Z',
      evidence: 'proofs/report.md',
      handoffPath: 'src/module.js',
      reply: '已按要求完成并通过独立督察核查，附完整运行输出与回归测试日志供后续回溯。',
      holderLabel: '施工 worker · 已验收',
      ...(n.status === 'accepted'
        ? {
            inspections: [
              {
                id: `INSP-${n.id}`,
                status: 'completed',
                verdict: 'PASS',
                reportPath: '.intent-tree/reports/insp.md',
                summary: '黑盒核查通过：证据文件非空、状态机流转一致、无未授权限制。',
              },
            ],
          }
        : {}),
      ...n,
    })
    if (n.parentId) {
      edges.push({ id: `e-${n.parentId}-${n.id}`, from: n.parentId, to: n.id, kind: 'owner' })
    }
  }

  // Active root with mixed subtree
  addNode({ id: 'F-act-root', parentId: null, title: '主线重构', status: 'running', updatedAt: '2026-12-23T10:00:00.000Z' })
  addNode({ id: 'F-act-run', parentId: 'F-act-root', title: '事件契约修正', status: 'running', holder: 'sess-worker-1', updatedAt: '2026-12-23T11:00:00.000Z' })
  addNode({
    id: 'F-act-dec',
    parentId: 'F-act-root',
    title: '鉴权边界拍板',
    status: 'needs_decision',
    decisionQuestion: '是否仅允许同源头并拒绝裸 Cookie？',
    decisionOptions: [
      { id: 'strict', label: '拒绝裸 Cookie', summary: '只接受 sec-fetch-site/origin/referer 同源证明', recommended: true, effect: 'approve' },
      { id: 'keep', label: '保持兼容', summary: '维持现状', recommended: false, effect: 'defer' },
    ],
    updatedAt: '2026-12-23T11:30:00.000Z',
  })
  addNode({ id: 'F-act-debt', parentId: 'F-act-run', title: '补全单测夹具', status: 'debt', updatedAt: '2026-12-23T10:30:00.000Z' })
  addNode({ id: 'F-act-done', parentId: 'F-act-root', title: '基线梳理', status: 'accepted', updatedAt: '2026-11-01T08:00:00.000Z' })

  // 3 fully-accepted roots -> folded under built-in rule:completed
  for (let r = 1; r <= 3; r++) {
    const rid = `F-done-root-${r}`
    addNode({ id: rid, parentId: null, title: `已完工阶段${r}`, status: 'accepted', updatedAt: `2026-11-0${r}T08:00:00.000Z` })
    for (let c = 1; c <= 4; c++) {
      const cid = `F-done-${r}-${c}`
      addNode({ id: cid, parentId: rid, title: `子项${r}-${c}`, status: 'accepted', updatedAt: `2026-11-0${r}T09:00:00.000Z` })
      addNode({ id: `F-done-${r}-${c}-leaf`, parentId: cid, title: `明细${r}-${c}`, status: 'accepted', updatedAt: `2026-11-0${r}T10:00:00.000Z` })
    }
  }

  // 2 unstarted debt roots -> stay visible on main canvas
  addNode({ id: 'F-debt-root-1', parentId: null, title: '远期性能优化', status: 'debt', updatedAt: '2026-12-20T08:00:00.000Z' })
  addNode({ id: 'F-debt-1-1', parentId: 'F-debt-root-1', title: '渲染批次合并', status: 'debt', updatedAt: '2026-12-20T09:00:00.000Z' })
  addNode({ id: 'F-debt-root-2', parentId: null, title: '文档与引导', status: 'debt', updatedAt: '2026-12-19T08:00:00.000Z' })

  const open = []
  for (let i = 1; i <= 8; i++) {
      open.push({
        id: `O-fix-${i}`,
        title: `灵感火花${i}`,
        text: `这是一段较为详细的开放灵感正文内容（第 ${i} 条），记录可能探索的交互与架构思路，不压成硬任务，保持 90% 开放态。补充背景说明、候选实验方式、可能涉及的边界与后续再议条件，便于将来翻阅时无需翻聊天记录即可还原完整语境。`,
        userQuote: verboseQuote,
        anchorNodeId: i <= 3 ? 'F-act-root' : (i === 4 ? 'F-done-root-1' : null),
        source: 'fixture',
        path: `open/idea-${i}.md`,
        createdAt: `2026-12-${String(10 + i).padStart(2, '0')}T08:00:00.000Z`,
      })
  }

  const counts = nodes.reduce((acc, n) => {
    acc[n.status] = (acc[n.status] || 0) + 1
    acc.total += 1
    return acc
  }, { running: 0, debt: 0, accepted: 0, needs_decision: 0, blocked: 0, correction: 0, archived: 0, open: open.length, total: 0 })

  return {
    workspaceId: `${name}-fixture`,
    workspaceName: name,
    workspacePath: `/tmp/${name}`,
    revision: 42,
    updatedAt: '2026-12-23T12:00:00.000Z',
    nodes,
    edges,
    open,
    decisions: [],
    inspections: [],
    counts,
  }
}
