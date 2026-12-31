import fs from 'node:fs'
import path from 'node:path'
import { GuildHubError, cleanText } from '../store.js'

const INTENT_TREE_REF_PREFIX = 'intent:'

let intentTreeModulePromise = null

async function loadIntentTreeModules() {
  if (!intentTreeModulePromise) {
    intentTreeModulePromise = (async () => {
      const [serviceMod, ledgerMod] = await Promise.all([
        import('../../../../dsh-workspace-intent-tree/src/service.js'),
        import('../../../../dsh-workspace-intent-tree/src/ledger.js'),
      ])
      return {
        IntentTreeService: serviceMod.IntentTreeService,
        loadWorkspaceSnapshot: ledgerMod.loadWorkspaceSnapshot,
      }
    })().catch((err) => {
      intentTreeModulePromise = null
      throw err
    })
  }
  return intentTreeModulePromise
}

function getService(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') {
    try {
      const val = ctx.get(name, false)
      if (val !== undefined) return val
    } catch {}
  }
  return ctx[name]
}

function canonicalDir(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  if (!trimmed) return null
  try {
    const resolved = fs.realpathSync(path.resolve(trimmed))
    if (!fs.statSync(resolved).isDirectory()) return null
    return resolved
  } catch {
    return null
  }
}

export function parseIntentTreeRef(ref) {
  const str = String(ref ?? '').trim()
  if (!str.startsWith(INTENT_TREE_REF_PREFIX)) return null
  const rest = str.slice(INTENT_TREE_REF_PREFIX.length)
  const sepIdx = rest.lastIndexOf(':')
  if (sepIdx <= 0 || sepIdx === rest.length - 1) return null
  return {
    workspace: rest.slice(0, sepIdx),
    id: rest.slice(sepIdx + 1),
  }
}

export function formatIntentTreeRef(workspace, id) {
  return `${INTENT_TREE_REF_PREFIX}${workspace}:${id}`
}

function summarizeRootCard(node, allNodes) {
  const childCount = allNodes.filter(n => n.parentId === node.id).length
  return {
    id: node.id,
    title: node.title,
    status: node.status,
    summary: node.summary || '',
    pinned: Boolean(node.pinned),
    childCount,
    updatedAt: node.updatedAt || node.createdAt || null,
  }
}

function summarizeRuleRoot(rr) {
  return {
    id: rr.id,
    title: rr.title,
    scope: rr.scope,
    foldFromMain: Boolean(rr.foldFromMain),
    totalTrees: rr.totalTrees ?? (Array.isArray(rr.matchedRootIds) ? rr.matchedRootIds.length : 0),
    totalNodes: rr.totalNodes ?? (Array.isArray(rr.matchedNodeIds) ? rr.matchedNodeIds.length : 0),
    matchedRootIds: Array.isArray(rr.matchedRootIds) ? [...rr.matchedRootIds] : [],
    matchedNodeIds: Array.isArray(rr.matchedNodeIds) ? [...rr.matchedNodeIds] : [],
  }
}

function collectCandidateWorkspaces({ ctx, config, hubEntries = [] }) {
  const found = new Map()
  const add = (rawPath, nameHint = null) => {
    const real = canonicalDir(rawPath)
    if (!real) return
    if (!found.has(real)) {
      found.set(real, {
        workspace: real,
        name: nameHint || path.basename(real) || real,
      })
    }
  }

  // 1. Explicit configured workspaces (ideal for tests & custom setups)
  if (Array.isArray(config?.workspaces)) {
    for (const ws of config.workspaces) {
      if (typeof ws === 'string') add(ws)
      else if (ws && typeof ws === 'object' && (ws.path || ws.workspace)) {
        add(ws.path || ws.workspace, ws.name || ws.title || null)
      }
    }
  }

  // 1b. Host IntentTreeService singleton (unified workspace discovery)
  const intentTreeSvc = getService(ctx, 'intentTree')
  if (intentTreeSvc && typeof intentTreeSvc.listKnownWorkspaces === 'function') {
    try {
      for (const ws of intentTreeSvc.listKnownWorkspaces() ?? []) {
        if (ws?.path) add(ws.path, ws.title || ws.name || null)
      }
    } catch {}
  }

  // 2. Host workspaceRegistry
  const wsReg = getService(ctx, 'workspaceRegistry')
  if (wsReg && typeof wsReg.list === 'function') {
    try {
      for (const ws of wsReg.list() ?? []) {
        if (ws?.path) add(ws.path, ws.title || ws.name || null)
      }
    } catch {}
  }

  // 3. Active agents / sessions
  const agents = getService(ctx, 'agents')
  if (agents && typeof agents.list === 'function') {
    try {
      for (const ag of agents.list() ?? []) {
        const cwd = ag?.session?.header?.cwd || ag?.cwd
        if (cwd) add(cwd)
      }
    } catch {}
  }

  const sessions = getService(ctx, 'sessions')
  if (sessions && typeof sessions.list === 'function') {
    try {
      for (const s of sessions.list() ?? []) {
        const cwd = s?.header?.cwd || s?.cwd
        if (cwd) add(cwd)
      }
    } catch {}
  }

  // 4. Workspaces referenced in hub entries or routes
  for (const entry of hubEntries) {
    if (entry.originCwd) add(entry.originCwd)
    for (const r of entry.routes ?? []) {
      if (r.sinkId === 'intent-tree' && r.target) add(r.target)
      const parsed = parseIntentTreeRef(r.ref)
      if (parsed?.workspace) add(parsed.workspace)
    }
  }

  return Array.from(found.values())
}

/**
 * Dual-role adapter for workspace `.intent-tree/` ledgers:
 * - As a source/index: exposes L0 workspace overview (counts, roots, ruleRoots) and queryable items.
 * - As a sink: routes hub entries into a target workspace's intent tree as a node (`mode="node"`) or open inspiration (`mode="open"`).
 * - Peek: read-only status lookup by `intent:<workspace>:<id>` without mutating or initializing ledgers.
 */
export function createIntentTreeAdapter({ ctx = null, config = {} } = {}) {
  return {
    id: 'intent-tree',
    aliases: ['workspace-intent-tree', 'workspace'],
    label: '工作区意图树',
    roles: ['source', 'sink'],
    summary: '把条目落入目标工作区 .intent-tree/（任务节点或开放灵感），并提供 L0 全局意图鸟瞰与只读穿透查询',
    refPrefixes: [INTENT_TREE_REF_PREFIX],

    async index({ hubEntries = [] } = {}) {
      const { loadWorkspaceSnapshot } = await loadIntentTreeModules()
      const candidates = collectCandidateWorkspaces({ ctx, config, hubEntries })
      const workspaces = []
      const queryItems = []

      for (const item of candidates) {
        const ledgerFile = path.join(item.workspace, '.intent-tree', 'ledger.events.jsonl')
        const snapshotFile = path.join(item.workspace, '.intent-tree', 'snapshot.json')
        const hasLedger = fs.existsSync(ledgerFile) || fs.existsSync(snapshotFile)
        if (!hasLedger && !config?.includeUninitializedWorkspaces) {
          // Still expose explicitly configured or registered workspaces with zero counts so UI can route to them.
          workspaces.push({
            workspace: item.workspace,
            name: item.name,
            initialized: false,
            counts: {
              total: 0,
              debt: 0,
              running: 0,
              needs_decision: 0,
              correction: 0,
              blocked: 0,
              accepted: 0,
              open: 0,
              archived: 0,
            },
            roots: [],
            ruleRoots: [],
          })
          continue
        }

        try {
          const snap = loadWorkspaceSnapshot(item.workspace, { createIfMissing: false })
          const allNodes = Array.isArray(snap.nodes) ? snap.nodes : []
          const mainRootIdSet = new Set(Array.isArray(snap.mainRootIds) ? snap.mainRootIds : [])
          const rootNodes = mainRootIdSet.size > 0
            ? allNodes.filter(n => mainRootIdSet.has(n.id))
            : allNodes.filter(n => !n.parentId)

          workspaces.push({
            workspace: snap.workspacePath || item.workspace,
            name: item.name || snap.workspaceName || path.basename(item.workspace),
            initialized: Boolean(snap.initialized || hasLedger),
            revision: snap.revision ?? 0,
            counts: snap.counts || {
              total: allNodes.length,
              debt: 0,
              running: 0,
              needs_decision: 0,
              correction: 0,
              blocked: 0,
              accepted: 0,
              open: Array.isArray(snap.open) ? snap.open.length : 0,
              archived: Array.isArray(snap.archivedNodes) ? snap.archivedNodes.length : 0,
            },
            roots: rootNodes.map(n => summarizeRootCard(n, allNodes)),
            ruleRoots: (Array.isArray(snap.ruleRoots) ? snap.ruleRoots : []).map(summarizeRuleRoot),
          })

          const wsReal = snap.workspacePath || item.workspace
          for (const n of allNodes) {
            queryItems.push({
              domain: 'intent-tree',
              kind: 'node',
              id: n.id,
              title: n.title || n.id,
              snippet: cleanText([n.summary, n.userQuote].filter(Boolean).join(' · '), { maxLen: 220 }),
              workspace: wsReal,
              path: path.join(wsReal, '.intent-tree', 'snapshot.json'),
              status: n.status,
              ref: formatIntentTreeRef(wsReal, n.id),
              updatedAt: n.updatedAt || n.createdAt || null,
            })
          }
          for (const o of Array.isArray(snap.open) ? snap.open : []) {
            queryItems.push({
              domain: 'intent-tree',
              kind: 'open',
              id: o.id,
              title: o.title || o.id,
              snippet: cleanText([o.text, o.userQuote].filter(Boolean).join(' · '), { maxLen: 220 }),
              workspace: wsReal,
              path: o.path ? path.join(wsReal, o.path) : path.join(wsReal, '.intent-tree', 'open'),
              status: o.promotedNodeId ? 'promoted' : 'open',
              ref: formatIntentTreeRef(wsReal, o.id),
              updatedAt: o.createdAt || null,
            })
          }
        } catch {
          // Skip unreadable workspace cleanly without breaking global overview.
        }
      }

      return { workspaces, queryItems }
    },

    async route({ entry, target, mode = 'node', note = '', actor = 'guild-hub' }) {
      const workspacePath = canonicalDir(target)
      if (!workspacePath) {
        throw new GuildHubError('INVALID_INPUT', `Target workspace directory does not exist: "${target}"`)
      }

      const routeMode = String(mode || 'node').trim().toLowerCase()
      if (routeMode !== 'node' && routeMode !== 'open') {
        throw new GuildHubError('INVALID_INPUT', `Unsupported intent-tree mode "${mode}". Expected "node" or "open"`)
      }

      const hostSvc = getService(ctx, 'intentTree')
      let svc = hostSvc && typeof hostSvc.execute === 'function' ? hostSvc : null
      let ephemeralSvc = null
      if (!svc) {
        const { IntentTreeService } = await loadIntentTreeModules()
        ephemeralSvc = new IntentTreeService({
          ctx,
          defaultWorkspace: workspacePath,
          trackLiveSessions: false,
          provideService: false,
        })
        svc = ephemeralSvc
      }

      const title = cleanText(entry.title || entry.summary || entry.userQuote, { maxLen: 28, fallback: '来自公会' })
      const summaryParts = [entry.summary || entry.userQuote]
      if (note && String(note).trim()) summaryParts.push(`投递备注：${String(note).trim()}`)
      const summary = cleanText(summaryParts.filter(Boolean).join('\n'), { maxLen: 360 })
      const userQuote = cleanText(entry.userQuote || entry.summary || entry.title, { maxLen: 250 })

      try {
        if (routeMode === 'open') {
          const res = await svc.execute({
            action: 'open',
            workspace: workspacePath,
            actor,
            actorRole: 'user',
            sessionId: entry.originSession || actor,
            title,
            text: summary || title,
            userQuote,
          })
          const openId = res?.result?.openId || res?.snapshot?.open?.at(-1)?.id
          if (!openId) {
            throw new GuildHubError('INTERNAL_ERROR', 'Failed to obtain created open idea ID from workspace intent tree')
          }
          return {
            ref: formatIntentTreeRef(workspacePath, openId),
            target: workspacePath,
            mode: 'open',
            createdId: openId,
          }
        }

        const res = await svc.execute({
          action: 'create',
          workspace: workspacePath,
          actor,
          actorRole: 'user',
          sessionId: entry.originSession || actor,
          originSession: entry.originSession || undefined,
          title,
          summary,
          userQuote,
          status: 'debt',
          externalRef: `hub:${entry.id}`,
        })
        const nodeId = res?.result?.nodeId
        if (!nodeId) {
          throw new GuildHubError('INTERNAL_ERROR', 'Failed to obtain created node ID from workspace intent tree')
        }
        return {
          ref: formatIntentTreeRef(workspacePath, nodeId),
          target: workspacePath,
          mode: 'node',
          createdId: nodeId,
        }
      } finally {
        if (ephemeralSvc) {
          try { ephemeralSvc.dispose() } catch {}
        }
      }
    },

    async peek(ref) {
      const parsed = parseIntentTreeRef(ref)
      if (!parsed) {
        return { ok: false, ref: String(ref ?? ''), exists: false, reason: 'invalid_ref' }
      }
      const wsReal = canonicalDir(parsed.workspace)
      if (!wsReal) {
        return { ok: true, ref, exists: false, workspace: parsed.workspace, id: parsed.id, kind: 'missing', status: 'missing' }
      }
      const ledgerFile = path.join(wsReal, '.intent-tree', 'ledger.events.jsonl')
      const snapshotFile = path.join(wsReal, '.intent-tree', 'snapshot.json')
      if (!fs.existsSync(ledgerFile) && !fs.existsSync(snapshotFile)) {
        return { ok: true, ref, exists: false, workspace: wsReal, id: parsed.id, kind: 'missing', status: 'uninitialized' }
      }

      const { loadWorkspaceSnapshot } = await loadIntentTreeModules()
      const snap = loadWorkspaceSnapshot(wsReal, { createIfMissing: false })

      const activeNode = (snap.nodes || []).find(n => n.id === parsed.id)
      if (activeNode) {
        return {
          ok: true,
          ref,
          exists: true,
          kind: 'node',
          workspace: wsReal,
          id: activeNode.id,
          title: activeNode.title,
          status: activeNode.status,
          summary: activeNode.summary || '',
          holder: activeNode.holder || null,
          updatedAt: activeNode.updatedAt || activeNode.createdAt || null,
        }
      }

      const archivedNode = (snap.archivedNodes || []).find(n => n.id === parsed.id)
      if (archivedNode) {
        return {
          ok: true,
          ref,
          exists: true,
          kind: 'archived',
          workspace: wsReal,
          id: archivedNode.id,
          title: archivedNode.title,
          status: archivedNode.archivedReason || 'archived',
          summary: archivedNode.summary || '',
          updatedAt: archivedNode.archivedAt || archivedNode.updatedAt || null,
        }
      }

      const openItem = (snap.open || []).find(o => o.id === parsed.id)
      if (openItem) {
        return {
          ok: true,
          ref,
          exists: true,
          kind: 'open',
          workspace: wsReal,
          id: openItem.id,
          title: openItem.title,
          status: openItem.promotedNodeId ? 'promoted' : 'open',
          promotedNodeId: openItem.promotedNodeId || null,
          summary: cleanText(openItem.text || '', { maxLen: 200 }),
          updatedAt: openItem.createdAt || null,
        }
      }

      return { ok: true, ref, exists: false, workspace: wsReal, id: parsed.id, kind: 'missing', status: 'missing' }
    },
  }
}
