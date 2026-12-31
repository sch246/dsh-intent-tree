/**
 * Event-sourced workspace Intent Tree ledger.
 *
 * Single source of truth per workspace:
 *   <workspace>/.intent-tree/
 *     ledger.events.jsonl   (append-only immutable event log)
 *     snapshot.json         (rebuilt deterministically from ledger.events.jsonl)
 *     open/                 (open ideas when workspace has no existing catnest open/)
 *     reports/              (inspector reports)
 *
 * Compatible with existing catnest workspaces:
 *   If <workspace>/boot.md or <workspace>/.catnest/boot.md exists, reads and appends
 *   its existing open/ and logs/inbox-*.md rather than creating a second open pool.
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import {
  ARCHIVE_REASON_SET,
  BUILTIN_RULE_ROOTS,
  BUILTIN_RULE_ROOT_MAP,
  DECIDE_ACTION_SET,
  GLOBAL_WORKSPACE_ID,
  INSPECTION_STATUS_SET,
  NODE_KINDS,
  NODE_STATUS_SET,
  SCHEMA_VERSION,
  IntentTreeError,
  cloneRuleRootDef,
  isCrossWorkspaceRef,
  isGlobalWorkspaceId,
  isIntentNode,
  normalizeDecisionOptions,
  normalizeHorizonChildrenMode,
  normalizeNodeKind,
  normalizeNodeStatus,
  normalizeQuoteLinks,
  normalizeRelationNotes,
  normalizeSessionAnchor,
  normalizeSnapshotDetail,
  normalizeText,
  parseCrossWorkspaceRef,
} from './schema.js'

export { GLOBAL_WORKSPACE_ID, isGlobalWorkspaceId, isCrossWorkspaceRef, parseCrossWorkspaceRef, isIntentNode, normalizeNodeKind, normalizeRelationNotes }

const LOCK_TIMEOUT_MS = 4000
const STALE_LOCK_MS = 15000
const MAX_OPEN_SNIPPET = 280
const MAX_CANON_FILES = 30
const MAX_CANON_PREVIEW = 1200

function nowIso() {
  return new Date().toISOString()
}

function makeShortId(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8)}`
}

/**
 * Resolve DSH home directory for storing the global ledger & global-view.json.
 * Precedence: explicit opts.dshHome -> process.env.DSH_HOME -> ctx.dshHome -> ~/.dsh
 */
export function resolveDshHome(opts = {}) {
  if (opts && typeof opts.dshHome === 'string' && opts.dshHome.trim()) {
    return path.resolve(opts.dshHome.trim())
  }
  if (typeof process.env.DSH_HOME === 'string' && process.env.DSH_HOME.trim()) {
    return path.resolve(process.env.DSH_HOME.trim())
  }
  const ctx = opts?.ctx
  if (ctx) {
    let fromCtx = null
    if (typeof ctx.get === 'function') {
      fromCtx = ctx.get('dshHome', false)
    } else if (typeof ctx.dshHome === 'string') {
      fromCtx = ctx.dshHome
    }
    if (typeof fromCtx === 'string' && fromCtx.trim()) {
      return path.resolve(fromCtx.trim())
    }
  }
  return path.join(os.homedir(), '.dsh')
}

export function getGlobalIntentTreeDir(opts = {}) {
  return path.join(resolveDshHome(opts), 'intent-tree')
}

/**
 * Resolve canonical workspace identity using fs.realpathSync (or global sentinel).
 */
export function resolveWorkspaceIdentity(workspacePath, opts = {}) {
  if (!workspacePath || typeof workspacePath !== 'string' || !workspacePath.trim()) {
    throw new IntentTreeError('INVALID_INPUT', 'workspace path is required')
  }
  if (isGlobalWorkspaceId(workspacePath)) {
    const intentTreeDir = getGlobalIntentTreeDir(opts)
    return {
      workspacePath: GLOBAL_WORKSPACE_ID,
      workspaceId: GLOBAL_WORKSPACE_ID,
      workspaceName: '全局',
      isGlobal: true,
      baseDir: intentTreeDir,
      intentTreeDir,
    }
  }
  const resolvedInput = path.resolve(workspacePath.trim())
  if (!fs.existsSync(resolvedInput)) {
    throw new IntentTreeError('UNKNOWN_WORKSPACE', `Workspace directory does not exist: ${resolvedInput}`)
  }
  const realPath = fs.realpathSync(resolvedInput)
  const stat = fs.statSync(realPath)
  if (!stat.isDirectory()) {
    throw new IntentTreeError('INVALID_INPUT', `Workspace path is not a directory: ${realPath}`)
  }
  const slug = path.basename(realPath).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 28) || 'ws'
  const hash = createHash('sha256').update(realPath).digest('hex').slice(0, 10)
  return {
    workspacePath: realPath,
    workspaceId: `${slug}-${hash}`,
    workspaceName: path.basename(realPath) || realPath,
    isGlobal: false,
    baseDir: realPath,
    intentTreeDir: path.join(realPath, '.intent-tree'),
  }
}

/**
 * Detect existing catnest root inside a workspace without mutating it.
 */
export function detectCatnestRoot(workspacePath) {
  if (isGlobalWorkspaceId(workspacePath)) return null
  const dotCatnestBoot = path.join(workspacePath, '.catnest', 'boot.md')
  if (fs.existsSync(dotCatnestBoot)) {
    return path.join(workspacePath, '.catnest')
  }
  const rootBoot = path.join(workspacePath, 'boot.md')
  if (fs.existsSync(rootBoot)) {
    return workspacePath
  }
  return null
}

/**
 * Pure read-only inspection of workspace ledger paths and initialization state.
 * Never creates any directories or files on disk.
 */
export function inspectWorkspaceLedgerMeta(workspacePath, opts = {}) {
  const identity = resolveWorkspaceIdentity(workspacePath, opts)
  const intentTreeDir = identity.intentTreeDir
  const baseDir = identity.baseDir
  const eventsFile = path.join(intentTreeDir, 'ledger.events.jsonl')
  const snapshotFile = path.join(intentTreeDir, 'snapshot.json')
  const horizonFile = path.join(intentTreeDir, 'horizon.json')
  const viewFile = path.join(intentTreeDir, 'view.json')
  const reportsDir = path.join(intentTreeDir, 'reports')
  const lockFile = path.join(intentTreeDir, '.ledger.lock')

  const catnestRoot = identity.isGlobal ? null : detectCatnestRoot(identity.workspacePath)
  const catnestOpenDir = catnestRoot ? path.join(catnestRoot, 'open') : null
  const usesCatnestOpen = Boolean(catnestRoot && fs.existsSync(catnestOpenDir))
  const openDir = usesCatnestOpen ? catnestOpenDir : path.join(intentTreeDir, 'open')
  const existsOnDisk = fs.existsSync(eventsFile) || fs.existsSync(snapshotFile)

  return {
    ...identity,
    baseDir,
    intentTreeDir,
    eventsFile,
    snapshotFile,
    horizonFile,
    viewFile,
    openDir,
    reportsDir,
    lockFile,
    catnestRoot,
    usesCatnestOpen,
    existsOnDisk,
    initialized: existsOnDisk,
  }
}

/**
 * Ensure <workspace>/.intent-tree/ (or <dshHome>/intent-tree/ for __global__) exists idempotently.
 * When `opts.createIfMissing === false`, behaves strictly read-only and never touches disk.
 * Never copies business source files.
 */
export function ensureWorkspaceLedger(workspacePath, opts = {}) {
  const meta = inspectWorkspaceLedgerMeta(workspacePath, opts)
  if (opts?.createIfMissing === false) {
    return meta
  }

  let justCreated = false
  if (!fs.existsSync(meta.intentTreeDir)) {
    fs.mkdirSync(meta.intentTreeDir, { recursive: true })
    justCreated = true
  }
  if (!fs.existsSync(meta.reportsDir)) {
    fs.mkdirSync(meta.reportsDir, { recursive: true })
  }
  if (!meta.usesCatnestOpen && !fs.existsSync(meta.openDir)) {
    fs.mkdirSync(meta.openDir, { recursive: true })
  }
  if (!fs.existsSync(meta.eventsFile)) {
    fs.writeFileSync(meta.eventsFile, '', 'utf8')
    justCreated = true
  }

  return {
    ...meta,
    existsOnDisk: true,
    initialized: true,
    justCreated,
  }
}

function normalizeIdArray(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    const s = String(item ?? '').trim()
    if (s && !seen.has(s)) {
      seen.add(s)
      out.push(s)
    }
  }
  return out
}

export function normalizeViewState(raw = null) {
  return {
    version: 1,
    expandedRuleRootIds: normalizeIdArray(raw?.expandedRuleRootIds),
    collapsedNodeIds: normalizeIdArray(raw?.collapsedNodeIds),
    expandedOverrideNodeIds: normalizeIdArray(raw?.expandedOverrideNodeIds),
    updatedAt: typeof raw?.updatedAt === 'string' && raw.updatedAt.trim() ? raw.updatedAt : null,
  }
}

/**
 * Load lightweight canvas fold view state from <workspace>/.intent-tree/view.json
 * (or <dshHome>/intent-tree/view.json for __global__).
 * Kept strictly separate from ledger.events.jsonl so folding/unfolding never bumps revision.
 */
export function loadWorkspaceViewState(workspacePath, opts = {}) {
  const identity = resolveWorkspaceIdentity(workspacePath, opts)
  const viewFile = path.join(identity.intentTreeDir, 'view.json')
  if (!fs.existsSync(viewFile)) {
    return normalizeViewState(null)
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(viewFile, 'utf8'))
    return normalizeViewState(parsed)
  } catch {
    return normalizeViewState(null)
  }
}

/**
 * Persist lightweight canvas fold view state to <workspace>/.intent-tree/view.json.
 * Never appends ledger events and never modifies ledger revision.
 */
export function saveWorkspaceViewState(workspacePath, patch = {}, opts = {}) {
  const meta = ensureWorkspaceLedger(workspacePath, opts)
  const existing = loadWorkspaceViewState(meta.workspacePath, opts)
  const next = normalizeViewState({
    version: 1,
    expandedRuleRootIds: patch.expandedRuleRootIds !== undefined ? patch.expandedRuleRootIds : existing.expandedRuleRootIds,
    collapsedNodeIds: patch.collapsedNodeIds !== undefined ? patch.collapsedNodeIds : existing.collapsedNodeIds,
    expandedOverrideNodeIds: patch.expandedOverrideNodeIds !== undefined ? patch.expandedOverrideNodeIds : existing.expandedOverrideNodeIds,
    updatedAt: nowIso(),
  })
  atomicWriteJson(meta.viewFile, next)
  try {
    if (fs.existsSync(meta.snapshotFile)) {
      const snap = JSON.parse(fs.readFileSync(meta.snapshotFile, 'utf8'))
      if (snap && typeof snap === 'object') {
        writeHorizonSnapshot(meta, snap, next)
      }
    }
  } catch {}
  return next
}

function normalizeNodeIdMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out = {}
  for (const [k, v] of Object.entries(raw)) {
    const cleanKey = String(k ?? '').trim()
    if (!cleanKey) continue
    const list = normalizeIdArray(v)
    if (list.length > 0) out[cleanKey] = list
  }
  return out
}

export function normalizeGlobalViewState(raw = null) {
  const updatedAt = typeof raw?.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
    ? raw.updatedAt
    : 0
  return {
    expandedWorkspaces: normalizeIdArray(raw?.expandedWorkspaces),
    collapsedWorkspaces: normalizeIdArray(raw?.collapsedWorkspaces),
    expandedArchiveWorkspaces: Boolean(raw?.expandedArchiveWorkspaces),
    collapsedNodes: normalizeNodeIdMap(raw?.collapsedNodes),
    expandedNodes: normalizeNodeIdMap(raw?.expandedNodes),
    updatedAt,
  }
}

export function loadGlobalViewState(opts = {}) {
  const globalDir = getGlobalIntentTreeDir(opts)
  const viewFile = path.join(globalDir, 'global-view.json')
  if (!fs.existsSync(viewFile)) {
    return normalizeGlobalViewState(null)
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(viewFile, 'utf8'))
    return normalizeGlobalViewState(parsed)
  } catch {
    return normalizeGlobalViewState(null)
  }
}

export function saveGlobalViewState(patch = {}, opts = {}) {
  const globalDir = getGlobalIntentTreeDir(opts)
  if (!fs.existsSync(globalDir)) {
    fs.mkdirSync(globalDir, { recursive: true })
  }
  const existing = loadGlobalViewState(opts)

  let nextExpanded = patch.expandedWorkspaces !== undefined
    ? normalizeIdArray(patch.expandedWorkspaces)
    : existing.expandedWorkspaces
  let nextCollapsed = patch.collapsedWorkspaces !== undefined
    ? normalizeIdArray(patch.collapsedWorkspaces)
    : existing.collapsedWorkspaces

  // Keep partial workspace toggle patches mutually consistent
  if (patch.expandedWorkspaces !== undefined && patch.collapsedWorkspaces === undefined) {
    const expSet = new Set(nextExpanded)
    nextCollapsed = nextCollapsed.filter(w => !expSet.has(w))
  } else if (patch.collapsedWorkspaces !== undefined && patch.expandedWorkspaces === undefined) {
    const colSet = new Set(nextCollapsed)
    nextExpanded = nextExpanded.filter(w => !colSet.has(w))
  }

  const next = normalizeGlobalViewState({
    expandedWorkspaces: nextExpanded,
    collapsedWorkspaces: nextCollapsed,
    expandedArchiveWorkspaces: patch.expandedArchiveWorkspaces !== undefined
      ? Boolean(patch.expandedArchiveWorkspaces)
      : existing.expandedArchiveWorkspaces,
    collapsedNodes: patch.collapsedNodes !== undefined ? patch.collapsedNodes : existing.collapsedNodes,
    expandedNodes: patch.expandedNodes !== undefined ? patch.expandedNodes : existing.expandedNodes,
    updatedAt: Date.now(),
  })

  const viewFile = path.join(globalDir, 'global-view.json')
  atomicWriteJson(viewFile, next)
  return next
}

async function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

async function withFileLock(lockFile, fn) {
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  let fd = null
  let attempt = 0

  while (true) {
    try {
      fd = fs.openSync(lockFile, 'wx')
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: Date.now() }), 'utf8')
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
      // Reclaim stale lock left behind by a crashed process
      try {
        const st = fs.statSync(lockFile)
        if (Date.now() - st.mtimeMs > STALE_LOCK_MS) {
          fs.unlinkSync(lockFile)
          continue
        }
      } catch {}
      if (Date.now() >= deadline) {
        throw new IntentTreeError('LOCK_TIMEOUT', 'Timed out waiting for workspace intent-tree ledger lock')
      }
      attempt += 1
      await sleep(Math.min(80, 10 + attempt * 10))
    }
  }

  try {
    return await fn()
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch {}
    }
    try { fs.unlinkSync(lockFile) } catch {}
  }
}

function readEventsWithRecovery(eventsFile) {
  if (!fs.existsSync(eventsFile)) {
    return { events: [], tornLine: null, needsNewline: false }
  }
  const buf = fs.readFileSync(eventsFile)
  if (buf.length === 0) {
    return { events: [], tornLine: null, needsNewline: false }
  }

  // Split buffer into lines while preserving exact UTF-8 byte offsets for safe truncation.
  const lines = []
  let start = 0
  while (start < buf.length) {
    const nlIdx = buf.indexOf(0x0a, start)
    const end = nlIdx === -1 ? buf.length : nlIdx
    lines.push({
      lineNo: lines.length + 1,
      byteStart: start,
      byteEnd: end,
      text: buf.subarray(start, end).toString('utf8'),
    })
    if (nlIdx === -1) break
    start = nlIdx + 1
  }

  let lastNonEmptyIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].text.trim()) {
      lastNonEmptyIdx = i
      break
    }
  }
  if (lastNonEmptyIdx === -1) {
    return { events: [], tornLine: null, needsNewline: false }
  }

  const events = []
  let tornLine = null
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].text.trim()
    if (!trimmed) continue
    try {
      events.push(JSON.parse(trimmed))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (i === lastNonEmptyIdx) {
        // Tolerate only a torn trailing line (e.g. crash mid-append); earlier corruption must fail loudly.
        tornLine = {
          line: lines[i].lineNo,
          byteStart: lines[i].byteStart,
          rawPreview: trimmed.slice(0, 120),
          message: msg,
        }
        break
      }
      throw new IntentTreeError(
        'LEDGER_CORRUPT',
        `Corrupt event log line ${lines[i].lineNo} in ${eventsFile}: ${msg}`,
        { eventsFile, line: lines[i].lineNo },
      )
    }
  }

  const needsNewline = !tornLine && buf[buf.length - 1] !== 0x0a
  return { events, tornLine, needsNewline }
}

function readEvents(eventsFile) {
  return readEventsWithRecovery(eventsFile).events
}

function appendEvent(eventsFile, event) {
  fs.appendFileSync(eventsFile, `${JSON.stringify(event)}\n`, 'utf8')
}

function atomicWriteJson(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${randomUUID().slice(0, 6)}.tmp`
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
  fs.renameSync(tmpPath, filePath)
}

/**
 * Validate dependsOn edges: same-workspace existing nodes (or ws:<workspace>::<nodeId> cross-workspace refs),
 * no self-edge, no duplicates, no local cycles.
 */
export function validateDependsOn(nodesById, nodeId, dependsOn, opts = {}) {
  if (!Array.isArray(dependsOn)) {
    throw new IntentTreeError('INVALID_INPUT', 'dependsOn must be an array of node IDs')
  }
  const currentWs = opts?.workspacePath || null
  const seen = new Set()
  const cleaned = []
  const localDeps = []
  for (const rawDep of dependsOn) {
    const depId = String(rawDep ?? '').trim()
    if (!depId) continue
    if (depId === nodeId) {
      throw new IntentTreeError('DEPENDENCY_SELF', `Node "${nodeId}" cannot depend on itself`)
    }
    const cross = parseCrossWorkspaceRef(depId)
    if (cross) {
      if (currentWs && cross.workspace === currentWs && cross.nodeId === nodeId) {
        throw new IntentTreeError('DEPENDENCY_SELF', `Node "${nodeId}" cannot depend on itself`)
      }
      if (seen.has(cross.raw)) {
        throw new IntentTreeError('DEPENDENCY_DUPLICATE', `Duplicate dependency "${cross.raw}" on node "${nodeId}"`)
      }
      seen.add(cross.raw)
      cleaned.push(cross.raw)
      continue
    }
    if (seen.has(depId)) {
      throw new IntentTreeError('DEPENDENCY_DUPLICATE', `Duplicate dependency "${depId}" on node "${nodeId}"`)
    }
    if (!nodesById.has(depId)) {
      throw new IntentTreeError('DEPENDENCY_MISSING', `Dependency "${depId}" does not exist in this workspace`)
    }
    seen.add(depId)
    cleaned.push(depId)
    localDeps.push(depId)
  }

  // Cycle detection: if adding edges (dep -> nodeId) makes nodeId reachable from itself, reject.
  // Equivalently, walking upstream from each depId via existing dependsOn must not reach nodeId.
  const visiting = new Set()
  const visited = new Set()
  const reachesNode = (curId) => {
    if (curId === nodeId) return true
    if (visited.has(curId)) return false
    if (visiting.has(curId)) return false
    visiting.add(curId)
    const curNode = nodesById.get(curId)
    if (curNode) {
      for (const nextDep of curNode.dependsOn ?? []) {
        if (isCrossWorkspaceRef(nextDep)) continue
        if (reachesNode(nextDep)) return true
      }
    }
    visiting.delete(curId)
    visited.add(curId)
    return false
  }

  for (const depId of localDeps) {
    if (reachesNode(depId)) {
      throw new IntentTreeError(
        'DEPENDENCY_CYCLE',
        `Adding dependency "${depId}" -> "${nodeId}" would introduce a cycle`,
        { nodeId, depId },
      )
    }
  }

  return cleaned
}

/**
 * Parse & validate relatesTo soft-relation edges along with optional short relationNotes.
 * Accepts string refs ("N-xxx" / "ws:...") or rich objects ({ id | targetId, note? }),
 * plus an optional relationNotes map ({ [targetId]: shortNote }).
 */
export function parseRelatesToInput(nodesById, nodeId, relatesTo, rawRelationNotes = undefined, opts = {}) {
  if (relatesTo === undefined || relatesTo === null) {
    return {
      relatesTo: [],
      relationNotes: {},
    }
  }
  if (!Array.isArray(relatesTo)) {
    throw new IntentTreeError('INVALID_INPUT', 'relatesTo must be an array of node IDs or { id, note } items')
  }
  const currentWs = opts?.workspacePath || null
  const seen = new Set()
  const cleaned = []
  const inlineNotes = {}

  for (const rawRel of relatesTo) {
    let rawId = rawRel
    let inlineNote = ''
    if (rawRel && typeof rawRel === 'object' && !Array.isArray(rawRel)) {
      rawId = rawRel.id ?? rawRel.targetId ?? rawRel.ref ?? ''
      if (typeof rawRel.note === 'string') inlineNote = rawRel.note
    }
    const relId = String(rawId ?? '').trim()
    if (!relId || relId === nodeId) continue
    const cross = parseCrossWorkspaceRef(relId)
    if (cross) {
      if (currentWs && cross.workspace === currentWs && cross.nodeId === nodeId) continue
      if (!seen.has(cross.raw)) {
        seen.add(cross.raw)
        cleaned.push(cross.raw)
      }
      if (inlineNote.trim()) inlineNotes[cross.raw] = inlineNote
      continue
    }
    if (!nodesById.has(relId)) {
      throw new IntentTreeError('DEPENDENCY_MISSING', `Related node "${relId}" does not exist in this workspace`)
    }
    if (!seen.has(relId)) {
      seen.add(relId)
      cleaned.push(relId)
    }
    if (inlineNote.trim()) inlineNotes[relId] = inlineNote
  }

  const mergedRawNotes = { ...inlineNotes }
  if (rawRelationNotes && typeof rawRelationNotes === 'object' && !Array.isArray(rawRelationNotes)) {
    for (const [k, v] of Object.entries(rawRelationNotes)) {
      const key = String(k ?? '').trim()
      if (!key) continue
      if (v === null || v === '' || (typeof v === 'string' && !v.trim())) {
        delete mergedRawNotes[key]
      } else if (typeof v === 'string') {
        mergedRawNotes[key] = v
      }
    }
  }

  return {
    relatesTo: cleaned,
    relationNotes: normalizeRelationNotes(mergedRawNotes, cleaned),
  }
}

/**
 * Validate relatesTo soft-relation edges: same-workspace existing nodes (or ws:<workspace>::<nodeId>
 * cross-workspace refs), deduped, never self, never blocks.
 */
export function validateRelatesTo(nodesById, nodeId, relatesTo, opts = {}) {
  return parseRelatesToInput(nodesById, nodeId, relatesTo, undefined, opts).relatesTo
}

/**
 * Check if adding parentId -> nodeId would create a parent-child cycle.
 */
export function validateParent(nodesById, nodeId, parentId) {
  if (parentId === null || parentId === undefined || parentId === '') return null
  const pid = String(parentId).trim()
  if (pid === nodeId) {
    throw new IntentTreeError('DEPENDENCY_SELF', `Node "${nodeId}" cannot be its own parent`)
  }
  if (!nodesById.has(pid)) {
    throw new IntentTreeError('UNKNOWN_NODE', `Parent node "${pid}" does not exist in this workspace`)
  }
  let cursor = pid
  const seen = new Set([nodeId])
  while (cursor) {
    if (seen.has(cursor)) {
      throw new IntentTreeError('DEPENDENCY_CYCLE', `Parent link "${pid}" -> "${nodeId}" creates a hierarchy cycle`)
    }
    seen.add(cursor)
    cursor = nodesById.get(cursor)?.parentId ?? null
  }
  return pid
}

export function isDecisionOnlyNode(node) {
  return Boolean(node && (node.decisionOnly === true || node.kind === 'decision'))
}

export function resolveNodeDecisionQuestion(node) {
  if (!node) return ''
  const dq = typeof node.decisionQuestion === 'string' ? node.decisionQuestion.trim() : ''
  if (dq) return dq
  const nd = typeof node.needsDecision === 'string' ? node.needsDecision.trim() : ''
  if (nd) return nd
  return ''
}

export function isDependencySatisfied(dep, dependentNode = null) {
  if (!dep) return true
  if (dep.status === 'accepted' || dep.waivedForDownstream) return true
  // Top-level root direction approval unblocks direct child execution slices that depended on root decision
  if (
    dep.parentId === null &&
    dep.decisionApproved === true &&
    dep.status === 'running' &&
    dependentNode &&
    dependentNode.parentId === dep.id
  ) {
    return true
  }
  return false
}

/**
 * Recompute automatic dependency-lock status for all active (non-archived) nodes.
 * - If any active dependsOn is not satisfied, node is locked ('blocked').
 * - Once all dependsOn are satisfied, a dependency-locked node automatically unlocks back to its readyStatus.
 */
function recomputeDependencyLocks(nodesById, timestamp) {
  const unlockedIds = []
  for (const node of nodesById.values()) {
    if (node.archivedReason) continue
    const unmet = []
    for (const depId of node.dependsOn ?? []) {
      const dep = nodesById.get(depId)
      if (!dep) continue
      if (isDependencySatisfied(dep, node)) continue
      unmet.push(depId)
    }

    node.unmetDependencies = unmet
    if (unmet.length > 0) {
      if (node.status !== 'blocked') {
        node.readyStatus = node.status === 'accepted' ? 'debt' : node.status
        node.status = 'blocked'
        node.updatedAt = timestamp || node.updatedAt
      }
      node.lockedByDeps = true
    } else if (node.lockedByDeps) {
      node.lockedByDeps = false
      if (node.status === 'blocked') {
        const nextStatus = node.readyStatus && node.readyStatus !== 'blocked' ? node.readyStatus : 'debt'
        node.status = nextStatus
        node.unlockedAt = timestamp || nowIso()
        node.updatedAt = node.unlockedAt
        unlockedIds.push(node.id)
      }
    }
  }
  return unlockedIds
}

/**
 * Read-only lookup of a single cross-workspace dependency `ws:<workspace>::<nodeId>`.
 * Strictly never initializes `.intent-tree/` on disk and never recurses into remote cross-workspace deps
 * (eliminating cross-workspace cycle deadlocks). Reuses `opts.cache` across a pass.
 */
export function resolveCrossWorkspaceDepStatus(depRef, opts = {}) {
  const parsed = parseCrossWorkspaceRef(depRef)
  if (!parsed) {
    return {
      ref: String(depRef ?? ''),
      workspace: null,
      nodeId: null,
      satisfied: false,
      status: 'invalid_ref',
      reason: '无效的跨工作区依赖引用',
    }
  }

  const isGlobal = isGlobalWorkspaceId(parsed.workspace)
  let resolvedWs = GLOBAL_WORKSPACE_ID
  if (!isGlobal) {
    let absWs
    try {
      absWs = path.resolve(parsed.workspace)
      if (!fs.existsSync(absWs) || !fs.statSync(absWs).isDirectory()) {
        return {
          ref: parsed.raw,
          workspace: parsed.workspace,
          nodeId: parsed.nodeId,
          satisfied: false,
          status: 'missing_workspace',
          reason: `远端工作区目录不存在：${parsed.workspace}`,
        }
      }
      resolvedWs = fs.realpathSync(absWs)
    } catch {
      return {
        ref: parsed.raw,
        workspace: parsed.workspace,
        nodeId: parsed.nodeId,
        satisfied: false,
        status: 'missing_workspace',
        reason: `远端工作区目录无法访问：${parsed.workspace}`,
      }
    }
  }

  const cache = opts.cache instanceof Map ? opts.cache : null
  let remoteEntry = cache ? cache.get(resolvedWs) : null
  if (!remoteEntry) {
    try {
      const remoteMeta = inspectWorkspaceLedgerMeta(resolvedWs, { dshHome: opts.dshHome, ctx: opts.ctx })
      if (!remoteMeta.existsOnDisk) {
        remoteEntry = { initialized: false, workspace: remoteMeta.workspacePath, nodesById: new Map() }
      } else {
        const remoteEvents = readEvents(remoteMeta.eventsFile)
        // Strictly disable recursive cross-workspace dependency resolution to guarantee termination.
        const remoteState = replayEvents(remoteMeta, remoteEvents, {
          dshHome: opts.dshHome,
          ctx: opts.ctx,
          resolveCrossDeps: false,
        })
        remoteEntry = {
          initialized: true,
          workspace: remoteMeta.workspacePath,
          nodesById: remoteState.nodesById,
        }
      }
    } catch (err) {
      remoteEntry = {
        initialized: false,
        workspace: resolvedWs,
        nodesById: new Map(),
        error: err instanceof Error ? err.message : String(err),
      }
    }
    if (cache) cache.set(resolvedWs, remoteEntry)
  }

  if (remoteEntry.error) {
    return {
      ref: parsed.raw,
      workspace: remoteEntry.workspace,
      nodeId: parsed.nodeId,
      satisfied: false,
      status: 'unreadable_workspace',
      reason: `远端工作区账本不可读：${remoteEntry.error}`,
    }
  }

  if (!remoteEntry.initialized) {
    return {
      ref: parsed.raw,
      workspace: remoteEntry.workspace,
      nodeId: parsed.nodeId,
      satisfied: false,
      status: 'uninitialized_workspace',
      reason: `远端工作区尚未初始化意图树：${remoteEntry.workspace}`,
    }
  }

  const remoteNode = remoteEntry.nodesById.get(parsed.nodeId)
  if (!remoteNode) {
    return {
      ref: parsed.raw,
      workspace: remoteEntry.workspace,
      nodeId: parsed.nodeId,
      satisfied: false,
      status: 'missing_node',
      reason: `远端节点不存在：${parsed.nodeId}`,
    }
  }

  const satisfied = isDependencySatisfied(remoteNode, null)
  return {
    ref: parsed.raw,
    workspace: remoteEntry.workspace,
    nodeId: parsed.nodeId,
    satisfied,
    status: remoteNode.archivedReason ? `archived:${remoteNode.archivedReason}` : remoteNode.status,
    title: remoteNode.title || null,
    archivedReason: remoteNode.archivedReason || null,
  }
}

/**
 * Apply read-only cross-workspace `dependsOn` (`ws:<workspace>::<nodeId>`) blocking across active nodes.
 * Uses a single per-pass remote workspace cache and never mutates remote disks.
 */
function applyCrossWorkspaceDependencyLocks(nodesById, opts = {}) {
  const cache = opts.cache instanceof Map ? opts.cache : new Map()
  for (const node of nodesById.values()) {
    if (node.archivedReason) continue
    const crossDeps = (node.dependsOn ?? []).filter(d => isCrossWorkspaceRef(d))
    if (crossDeps.length === 0) {
      if (node.unmetCrossDependencies) delete node.unmetCrossDependencies
      continue
    }

    const unmetCross = []
    const unmetSet = new Set(Array.isArray(node.unmetDependencies) ? node.unmetDependencies : [])
    for (const depRef of crossDeps) {
      const check = resolveCrossWorkspaceDepStatus(depRef, {
        dshHome: opts.dshHome,
        ctx: opts.ctx,
        cache,
      })
      if (!check.satisfied) {
        unmetSet.add(depRef)
        unmetCross.push({
          ref: depRef,
          workspace: check.workspace,
          nodeId: check.nodeId,
          status: check.status,
          ...(check.title ? { title: check.title } : {}),
          ...(check.reason ? { reason: check.reason } : {}),
        })
      }
    }

    node.unmetDependencies = Array.from(unmetSet)
    if (unmetCross.length > 0) {
      node.unmetCrossDependencies = unmetCross
      if (node.status !== 'accepted') {
        if (node.status !== 'blocked') {
          node.readyStatus = node.status
          node.status = 'blocked'
        }
        node.lockedByDeps = true
      }
    } else {
      if (node.unmetCrossDependencies) delete node.unmetCrossDependencies
      if (node.unmetDependencies.length === 0 && node.lockedByDeps && node.status === 'blocked') {
        node.lockedByDeps = false
        node.status = node.readyStatus && node.readyStatus !== 'blocked' ? node.readyStatus : 'debt'
      }
    }
  }
}

/**
 * Replay all events deterministically into in-memory state.
 */
export function replayEvents(meta, events, opts = {}) {
  const nodesById = new Map()
  const openById = new Map()
  const openAnchorsById = new Map()
  const ruleRootOverridesById = new Map()
  const deletedRuleRootIds = new Set()
  const decisions = []
  const decisionsById = new Map()
  const inspections = []
  const inspectionsById = new Map()
  const idempotencyResults = new Map()
const NON_SESSION_ACTORS = new Set(['user', 'boss', 'agent', 'http-agent', 'ledger', 'lead', 'system', 'web-ui'])
const MAX_STATUS_HISTORY_ITEMS = 12

function resolveEventSourceAnchor(ev, fallbackAnchor = null) {
  const explicit = normalizeSessionAnchor(ev?.sourceAnchor ?? ev?.payload?.sourceAnchor ?? fallbackAnchor)
  if (explicit) return explicit
  const actor = typeof ev?.actor === 'string' ? ev.actor.trim() : ''
  if (
    actor &&
    !NON_SESSION_ACTORS.has(actor.toLowerCase()) &&
    actor.length <= 120 &&
    !actor.includes('/') &&
    !actor.includes('\\') &&
    !actor.includes('..')
  ) {
    return normalizeSessionAnchor({
      sessionId: actor,
      role: 'assistant',
      timestamp: ev?.timestamp || undefined,
    })
  }
  return null
}

function recordStatusTransition(node, { action, from, to, ev, ts, anchor = null, note = '' }) {
  const resolvedAnchor = normalizeSessionAnchor(anchor) || resolveEventSourceAnchor(ev)
  const actor = typeof ev?.actor === 'string' && ev.actor.trim() ? ev.actor.trim() : 'agent'
  const actorRole = typeof ev?.actorRole === 'string' && ev.actorRole.trim()
    ? ev.actorRole.trim()
    : (actor === 'boss' || actor === 'user' ? 'user' : 'agent')
  const entry = {
    action,
    from: from ?? null,
    to,
    actor,
    actorRole,
    timestamp: ts,
    ...(resolvedAnchor ? { anchor: resolvedAnchor } : {}),
    ...(note ? { note: String(note).slice(0, 80) } : {}),
  }
  if (!Array.isArray(node.statusHistory)) node.statusHistory = []
  node.statusHistory.push(entry)
  if (node.statusHistory.length > MAX_STATUS_HISTORY_ITEMS) {
    node.statusHistory = node.statusHistory.slice(-MAX_STATUS_HISTORY_ITEMS)
  }
  if (action !== 'created') {
    node.statusAnchor = resolvedAnchor
    node.statusChangedAt = ts
    node.statusChangedBy = actor
    node.statusChangedRole = actorRole
    node.statusChangedAction = action
  }
}

  let revision = 0

  for (const ev of events) {
    if (!ev || typeof ev !== 'object') continue
    revision = typeof ev.revision === 'number' ? ev.revision : revision + 1
    const p = ev.payload ?? {}
    const ts = ev.timestamp || nowIso()

    if (ev.type === 'node.created') {
      const legacyNeedsDecision = typeof p.needsDecision === 'string' ? p.needsDecision.trim() : ''
      const initialQuestion = typeof p.decisionQuestion === 'string' && p.decisionQuestion.trim()
        ? p.decisionQuestion
        : (p.decisionQuestion === undefined && legacyNeedsDecision ? legacyNeedsDecision : '')
      const node = {
        id: p.id,
        title: p.title,
        summary: p.summary || '',
        userQuote: p.userQuote || '',
        parentId: p.parentId ?? null,
        belongsTo: p.belongsTo ?? p.parentId ?? null,
        dependsOn: Array.isArray(p.dependsOn) ? [...p.dependsOn] : [],
        relatesTo: Array.isArray(p.relatesTo) ? [...p.relatesTo] : [],
        relationNotes: normalizeRelationNotes(p.relationNotes, Array.isArray(p.relatesTo) ? p.relatesTo : []),
        originSession: p.originSession ?? null,
        originAnchor: normalizeSessionAnchor(p.originAnchor),
        userQuoteAnchor: normalizeSessionAnchor(p.userQuoteAnchor),
        mergedQuotes: Array.isArray(p.mergedQuotes) ? [...p.mergedQuotes] : [],
        mergedQuoteLinks: normalizeQuoteLinks(
          Array.isArray(p.mergedQuoteLinks)
            ? p.mergedQuoteLinks
            : (Array.isArray(p.mergedQuotes) ? p.mergedQuotes : []),
        ),
        externalRef: p.externalRef || null,
        guildTicketId: p.guildTicketId || null,
        kind: p.kind === 'decision' ? 'decision' : (p.kind === 'intent' ? 'intent' : 'task'),
        decisionOnly: Boolean(p.decisionOnly || p.kind === 'decision'),
        status: p.status || 'debt',
        readyStatus: p.status && p.status !== 'blocked' ? p.status : 'debt',
        lockedByDeps: false,
        unmetDependencies: [],
        icon: p.icon || 'spark',
        holder: p.holder ?? null,
        holderLabel: p.holderLabel || '',
        epoch: typeof p.epoch === 'number' ? p.epoch : 1,
        needsDecision: p.needsDecision ?? null,
        decisionQuestion: initialQuestion,
        decisionOptions: Array.isArray(p.decisionOptions) ? p.decisionOptions.map(o => ({ ...o })) : [],
        decisionApproved: Boolean(p.decisionApproved),
        correctionOld: p.correctionOld || '',
        correctionNew: p.correctionNew || '',
        handoffPath: p.handoffPath ?? null,
        handoffSummary: p.handoffSummary || '',
        evidence: p.evidence || '',
        reply: p.reply || '',
        pinned: Boolean(p.pinned),
        restricted: Boolean(p.restricted),
        restrictionApproved: Boolean(p.restrictionApproved),
        waivedForDownstream: false,
        archivedReason: null,
        archivedAt: null,
        latestDecision: null,
        lastDecision: null,
        inspections: [],
        statusAnchor: null,
        statusChangedAt: null,
        statusChangedBy: null,
        statusChangedRole: null,
        statusChangedAction: null,
        statusHistory: [],
        createdAt: ts,
        updatedAt: ts,
      }
      recordStatusTransition(node, {
        action: 'created',
        from: null,
        to: node.status,
        ev,
        ts,
        anchor: node.originAnchor,
      })
      nodesById.set(node.id, node)
      recomputeDependencyLocks(nodesById, ts)
    } else if (ev.type === 'node.assigned') {
      const node = nodesById.get(p.id)
      if (node) {
        const prevStatus = node.status
        const leavingNeedsDecision = prevStatus === 'needs_decision' && p.status && p.status !== 'needs_decision'
        node.holder = p.holder ?? node.holder
        if (p.holderLabel !== undefined) {
          node.holderLabel = p.holderLabel
        } else if (
          (node.holderLabel === '已转入正式欠账槽' || node.holderLabel === 'Phase 2 欠账槽') &&
          p.status && p.status !== 'debt'
        ) {
          node.holderLabel = ''
        }
        if (leavingNeedsDecision) {
          node.needsDecision = p.needsDecision !== undefined ? p.needsDecision : null
          node.decisionQuestion = p.decisionQuestion !== undefined ? p.decisionQuestion : ''
          node.decisionOptions = Array.isArray(p.decisionOptions) ? p.decisionOptions.map(o => ({ ...o })) : []
        } else {
          if (p.needsDecision !== undefined) node.needsDecision = p.needsDecision
          if (p.decisionQuestion !== undefined) {
            node.decisionQuestion = p.decisionQuestion
          } else if (typeof p.needsDecision === 'string' && p.needsDecision.trim()) {
            node.decisionQuestion = p.needsDecision.trim()
          }
          if (Array.isArray(p.decisionOptions)) node.decisionOptions = p.decisionOptions.map(o => ({ ...o }))
        }
        if (p.status) {
          node.status = p.status
          if (p.status !== 'blocked') node.readyStatus = p.status
          if (p.status === 'needs_decision') node.decisionApproved = false
        }
        if (node.status !== prevStatus) {
          recordStatusTransition(node, {
            action: 'assigned',
            from: prevStatus,
            to: node.status,
            ev,
            ts,
          })
        }
        node.epoch += 1
        node.updatedAt = ts
        recomputeDependencyLocks(nodesById, ts)
      }
    } else if (ev.type === 'node.updated') {
      const node = nodesById.get(p.id)
      if (node) {
        const prevStatus = node.status
        const leavingNeedsDecision = prevStatus === 'needs_decision' && p.status !== undefined && p.status !== 'needs_decision'
        if (p.title !== undefined) node.title = p.title
        if (p.summary !== undefined) node.summary = p.summary
        if (p.icon !== undefined) node.icon = p.icon
        if (p.parentId !== undefined) node.parentId = p.parentId
        if (p.belongsTo !== undefined) node.belongsTo = p.belongsTo
        if (Array.isArray(p.dependsOn)) node.dependsOn = [...p.dependsOn]
        if (Array.isArray(p.relatesTo)) {
          node.relatesTo = [...p.relatesTo]
          node.relationNotes = normalizeRelationNotes(
            p.relationNotes !== undefined ? p.relationNotes : node.relationNotes,
            node.relatesTo,
          )
        } else if (p.relationNotes !== undefined) {
          node.relationNotes = normalizeRelationNotes(p.relationNotes, node.relatesTo)
        }
        if (p.originSession !== undefined) node.originSession = p.originSession
        if (p.originAnchor !== undefined) node.originAnchor = normalizeSessionAnchor(p.originAnchor)
        if (p.userQuoteAnchor !== undefined) node.userQuoteAnchor = normalizeSessionAnchor(p.userQuoteAnchor)
        if (Array.isArray(p.mergedQuotes)) node.mergedQuotes = [...p.mergedQuotes]
        if (Array.isArray(p.mergedQuoteLinks)) {
          node.mergedQuoteLinks = normalizeQuoteLinks(p.mergedQuoteLinks)
        } else if (Array.isArray(p.mergedQuotes)) {
          const prevByQuote = new Map(
            (Array.isArray(node.mergedQuoteLinks) ? node.mergedQuoteLinks : []).map(item => [item.quote, item.anchor ?? null]),
          )
          node.mergedQuoteLinks = normalizeQuoteLinks(
            p.mergedQuotes.map(q => ({
              quote: q,
              anchor: prevByQuote.get(typeof q === 'string' ? q.trim() : '') ?? null,
            })),
          )
        }
        if (p.externalRef !== undefined) node.externalRef = p.externalRef
        if (p.guildTicketId !== undefined) node.guildTicketId = p.guildTicketId
        if (p.kind !== undefined) {
          node.kind = p.kind === 'decision' ? 'decision' : (p.kind === 'intent' ? 'intent' : 'task')
          node.decisionOnly = node.kind === 'decision' ? true : Boolean(p.decisionOnly ?? false)
        }
        if (p.decisionOnly !== undefined) node.decisionOnly = Boolean(p.decisionOnly)
        if (leavingNeedsDecision) {
          node.needsDecision = p.needsDecision !== undefined ? p.needsDecision : null
          node.decisionQuestion = p.decisionQuestion !== undefined ? p.decisionQuestion : ''
          node.decisionOptions = Array.isArray(p.decisionOptions) ? p.decisionOptions.map(o => ({ ...o })) : []
        } else {
          if (p.needsDecision !== undefined) node.needsDecision = p.needsDecision
          if (p.decisionQuestion !== undefined) {
            node.decisionQuestion = p.decisionQuestion
          } else if (typeof p.needsDecision === 'string' && p.needsDecision.trim()) {
            node.decisionQuestion = p.needsDecision.trim()
          }
          if (Array.isArray(p.decisionOptions)) node.decisionOptions = p.decisionOptions.map(o => ({ ...o }))
        }
        if (p.correctionOld !== undefined) node.correctionOld = p.correctionOld
        if (p.correctionNew !== undefined) node.correctionNew = p.correctionNew
        if (p.pinned !== undefined) node.pinned = Boolean(p.pinned)
        if (p.restricted !== undefined) node.restricted = Boolean(p.restricted)
        if (p.restrictionApproved !== undefined) node.restrictionApproved = Boolean(p.restrictionApproved)
        if (p.status !== undefined) {
          node.status = p.status
          if (p.status !== 'blocked') node.readyStatus = p.status
          if (p.status === 'needs_decision') node.decisionApproved = false
        }
        if (p.status !== undefined && node.status !== prevStatus) {
          recordStatusTransition(node, {
            action: 'updated',
            from: prevStatus,
            to: node.status,
            ev,
            ts,
          })
        }
        node.epoch += 1
        node.updatedAt = ts
        recomputeDependencyLocks(nodesById, ts)
      }
    } else if (ev.type === 'node.finished') {
      const node = nodesById.get(p.id)
      if (node) {
        const prevStatus = node.status
        node.status = p.status || 'accepted'
        node.readyStatus = node.status
        if (p.reply) node.reply = p.reply
        if (p.evidence) node.evidence = p.evidence
        if (p.handoffPath) node.handoffPath = p.handoffPath
        if (p.summary) node.summary = p.summary
        node.needsDecision = null
        node.decisionQuestion = ''
        node.decisionOptions = []
        recordStatusTransition(node, {
          action: 'finished',
          from: prevStatus,
          to: node.status,
          ev,
          ts,
          note: p.reply ? String(p.reply).slice(0, 60) : '',
        })
        node.epoch += 1
        node.updatedAt = ts
        recomputeDependencyLocks(nodesById, ts)
      }
    } else if (ev.type === 'node.archived') {
      const node = nodesById.get(p.id)
      if (node) {
        const prevStatus = node.status
        node.archivedReason = p.reason
        node.archivedAt = ts
        if (p.summary) node.summary = p.summary
        if (p.waiveDownstream) node.waivedForDownstream = true
        recordStatusTransition(node, {
          action: 'archived',
          from: prevStatus,
          to: `archived:${p.reason || 'cancelled'}`,
          ev,
          ts,
          note: p.summary ? String(p.summary).slice(0, 60) : '',
        })
        node.epoch += 1
        node.updatedAt = ts
        recomputeDependencyLocks(nodesById, ts)
      }
    } else if (ev.type === 'decision.recorded') {
      const dec = {
        id: p.decisionId,
        nodeId: p.nodeId,
        action: p.action,
        choice: p.choice ?? p.action,
        optionId: p.optionId ?? null,
        optionLabel: p.optionLabel || '',
        optionSummary: p.optionSummary || '',
        effect: p.effect ?? null,
        ruling: p.ruling,
        actor: p.actor,
        originalQuote: p.originalQuote || '',
        evidence: p.evidence || '',
        notifiedSessionId: p.notifiedSessionId ?? null,
        notifyStatus: p.notifyStatus ?? null,
        notifications: Array.isArray(p.notifications) ? p.notifications : [],
        timestamp: ts,
        revision,
      }
      decisions.push(dec)
      decisionsById.set(dec.id, dec)
      const node = nodesById.get(p.nodeId)
      if (node) {
        const prevStatus = node.status
        const prevArchived = node.archivedReason
        // NEVER overwrite node.userQuote! Append immutable decision ruling.
        node.latestDecision = dec
        node.lastDecision = dec
        node.needsDecision = null
        const approvedDefaultStatus = isDecisionOnlyNode(node) ? 'accepted' : 'running'
        const effectiveEffect = p.effect || (
          p.action === 'move_to_open' || p.action === 'to_open'
            ? 'open'
            : p.action === 'revise'
              ? 'reject'
              : 'approve'
        )
        if (p.action === 'approve_unrestricted' || p.action === 'allow_unrestricted') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : approvedDefaultStatus
          node.status = targetStatus
          if (targetStatus !== 'blocked') node.readyStatus = targetStatus
          node.restricted = false
          node.restrictionApproved = true
          node.decisionApproved = true
          node.holderLabel = targetStatus === 'accepted'
            ? '已拍板 · 已放行推进'
            : '已拍板 · 待施工落地'
          if (p.summary) node.summary = p.summary
        } else if (p.action === 'keep_limit' || p.action === 'keep_restriction') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : approvedDefaultStatus
          node.status = targetStatus
          if (targetStatus !== 'blocked') node.readyStatus = targetStatus
          node.restrictionApproved = true
          node.decisionApproved = true
          node.holderLabel = targetStatus === 'accepted'
            ? '已拍板 · 保留既有约束'
            : '已拍板 · 按约束施工'
          if (p.summary) node.summary = p.summary
        } else if (effectiveEffect === 'open') {
          node.archivedReason = 'cancelled'
          node.archivedAt = ts
          node.waivedForDownstream = true
          node.decisionApproved = false
          node.holderLabel = '已转入开放灵感'
          if (p.openItem) {
            openById.set(p.openItem.id, p.openItem)
          }
        } else if (effectiveEffect === 'reject') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : 'running'
          node.status = targetStatus
          if (targetStatus !== 'blocked') node.readyStatus = targetStatus
          node.decisionApproved = false
          node.holderLabel = p.optionLabel
            ? `退回重拟 · ${p.optionLabel.slice(0, 14)}`
            : '已退回重拟'
          if (p.summary) node.summary = p.summary
        } else if (effectiveEffect === 'defer') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : 'blocked'
          node.status = targetStatus
          node.decisionApproved = false
          node.holderLabel = p.optionLabel
            ? `已暂缓 · ${p.optionLabel.slice(0, 14)}`
            : '已暂缓阻塞'
          if (p.summary) node.summary = p.summary
        } else if (p.action === 'option' || p.action === 'approve') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : approvedDefaultStatus
          node.status = targetStatus
          if (targetStatus !== 'blocked') node.readyStatus = targetStatus
          node.restrictionApproved = true
          node.decisionApproved = true
          node.holderLabel = p.optionLabel
            ? `已拍板 · ${p.optionLabel.slice(0, 18)}`
            : (targetStatus === 'accepted' ? '已拍板 · 已通过' : '已拍板 · 待施工交付')
          if (p.summary) node.summary = p.summary
        } else if (p.action === 'custom') {
          const targetStatus = p.targetStatus && NODE_STATUS_SET.has(p.targetStatus) ? p.targetStatus : approvedDefaultStatus
          node.status = targetStatus
          if (targetStatus !== 'blocked') node.readyStatus = targetStatus
          node.restrictionApproved = true
          node.decisionApproved = true
          node.holderLabel = `已拍板 · ${p.ruling.slice(0, 18)}`
          if (p.summary) node.summary = p.summary
        }
        const nextStateTag = node.archivedReason && node.archivedReason !== prevArchived
          ? `archived:${node.archivedReason}`
          : node.status
        if (nextStateTag !== prevStatus || dec.action) {
          recordStatusTransition(node, {
            action: 'decided',
            from: prevStatus,
            to: nextStateTag,
            ev,
            ts,
            note: dec.optionLabel || (dec.ruling ? String(dec.ruling).slice(0, 48) : ''),
          })
        }
        node.epoch += 1
        node.updatedAt = ts
        recomputeDependencyLocks(nodesById, ts)
      }
    } else if (ev.type === 'decision.notified') {
      const dec = decisionsById.get(p.decisionId)
      if (dec) {
        dec.notifiedSessionId = p.notifiedSessionId ?? null
        dec.notifyStatus = p.notifyStatus ?? 'no_holder'
        dec.notifications = Array.isArray(p.notifications) ? p.notifications : []
        dec.notifiedAt = ts
      }
    } else if (ev.type === 'inspection.created') {
      const insp = {
        id: p.inspectionId,
        nodeId: p.nodeId,
        inspector: p.inspector,
        inspectorSessionId: p.inspectorSessionId ?? null,
        requestedBy: p.requestedBy,
        scope: p.scope || '',
        summary: p.summary || '',
        verdict: p.verdict ?? null,
        reportPath: p.reportPath || null,
        status: INSPECTION_STATUS_SET.has(p.status) ? p.status : 'pending',
        errorCode: p.errorCode ?? null,
        errorMessage: p.errorMessage ?? null,
        dispatchedAt: p.dispatchedAt ?? null,
        completedAt: p.completedAt ?? null,
        completedBy: p.completedBy ?? null,
        archivedBy: p.archivedBy ?? null,
        takeoverReason: p.takeoverReason ?? null,
        archivedAt: p.archivedAt ?? null,
        fallbackArchived: Boolean(p.fallbackArchived),
        timestamp: ts,
        updatedAt: ts,
      }
      inspections.push(insp)
      inspectionsById.set(insp.id, insp)
      const node = nodesById.get(p.nodeId)
      if (node) {
        node.inspections.push(insp)
        node.updatedAt = ts
      }
    } else if (ev.type === 'inspection.updated') {
      const insp = inspectionsById.get(p.inspectionId)
      if (insp) {
        if (p.status && INSPECTION_STATUS_SET.has(p.status)) insp.status = p.status
        if (p.inspectorSessionId !== undefined) insp.inspectorSessionId = p.inspectorSessionId
        if (p.reportPath !== undefined) insp.reportPath = p.reportPath
        if (p.summary !== undefined) insp.summary = p.summary
        if (p.verdict !== undefined) insp.verdict = p.verdict
        if (p.errorCode !== undefined) insp.errorCode = p.errorCode
        if (p.errorMessage !== undefined) insp.errorMessage = p.errorMessage
        if (p.dispatchedAt !== undefined) insp.dispatchedAt = p.dispatchedAt
        if (p.completedAt !== undefined) insp.completedAt = p.completedAt
        if (p.completedBy !== undefined) insp.completedBy = p.completedBy
        if (p.archivedBy !== undefined) insp.archivedBy = p.archivedBy
        if (p.takeoverReason !== undefined) insp.takeoverReason = p.takeoverReason
        if (p.archivedAt !== undefined) insp.archivedAt = p.archivedAt
        if (p.fallbackArchived !== undefined) insp.fallbackArchived = Boolean(p.fallbackArchived)
        insp.updatedAt = ts
        const node = nodesById.get(insp.nodeId)
        if (node) node.updatedAt = ts
      }
    } else if (ev.type === 'handoff.recorded') {
      const node = nodesById.get(p.id)
      if (node) {
        node.handoffPath = p.handoffPath
        node.handoffSummary = p.summary || ''
        if (p.evidence) node.evidence = p.evidence
        node.updatedAt = ts
      }
    } else if (ev.type === 'open.added') {
      openById.set(p.id, {
        id: p.id,
        title: p.title,
        text: p.text,
        userQuote: p.userQuote || '',
        originSession: p.originSession ?? null,
        originAnchor: normalizeSessionAnchor(p.originAnchor),
        userQuoteAnchor: normalizeSessionAnchor(p.userQuoteAnchor),
        anchorNodeId: p.anchorNodeId ?? null,
        path: p.path || null,
        source: p.source || 'ledger',
        icon: p.icon || 'iceFire',
        promotedNodeId: null,
        createdAt: ts,
      })
    } else if (ev.type === 'open.promoted') {
      const openItem = openById.get(p.openId)
      if (openItem) {
        openItem.promotedNodeId = p.nodeId
      }
    } else if (ev.type === 'open.anchored') {
      openAnchorsById.set(p.openId, p.anchorNodeId ?? null)
      const openItem = openById.get(p.openId)
      if (openItem) {
        openItem.anchorNodeId = p.anchorNodeId ?? null
      }
    } else if (ev.type === 'rule_root.upserted') {
      const def = cloneRuleRootDef(p.ruleRoot || p)
      if (def && def.id) {
        deletedRuleRootIds.delete(def.id)
        ruleRootOverridesById.set(def.id, {
          ...def,
          builtin: BUILTIN_RULE_ROOT_MAP.has(def.id),
          updatedAt: ts,
        })
      }
    } else if (ev.type === 'rule_root.deleted') {
      const rid = String(p.ruleId ?? p.id ?? '').trim()
      if (rid) {
        if (BUILTIN_RULE_ROOT_MAP.has(rid)) {
          const base = ruleRootOverridesById.get(rid) || cloneRuleRootDef(BUILTIN_RULE_ROOT_MAP.get(rid))
          ruleRootOverridesById.set(rid, {
            ...base,
            enabled: false,
            updatedAt: ts,
          })
        } else {
          ruleRootOverridesById.delete(rid)
          deletedRuleRootIds.add(rid)
        }
      }
    } else if (ev.type === 'rule_root.reset') {
      const rid = String(p.ruleId ?? p.id ?? '').trim()
      if (rid) {
        ruleRootOverridesById.delete(rid)
        deletedRuleRootIds.delete(rid)
      }
    }

    if (ev.idempotencyKey) {
      idempotencyResults.set(ev.idempotencyKey, {
        eventId: ev.eventId,
        revision,
        resultSummary: ev.resultSummary ?? null,
      })
    }
  }

  if (opts?.resolveCrossDeps !== false) {
    const resolvedDshHome = opts?.dshHome ?? (meta?.isGlobal ? path.dirname(meta.intentTreeDir) : undefined)
    applyCrossWorkspaceDependencyLocks(nodesById, {
      dshHome: resolvedDshHome,
      ctx: opts?.ctx,
    })
  }

  return {
    meta,
    revision,
    nodesById,
    openById,
    openAnchorsById,
    ruleRootOverridesById,
    deletedRuleRootIds,
    decisions,
    decisionsById,
    inspections,
    inspectionsById,
    idempotencyResults,
    eventCount: events.length,
  }
}

/**
 * Scan workspace external open/ and catnest logs/inbox-*.md (bounded summaries, never full source).
 */
function scanFilesystemOpenAndInbox(meta, existingOpenById) {
  const diskOpen = []
  const inboxItems = []
  const existingPaths = new Set(
    Array.from(existingOpenById.values())
      .map(o => o.path)
      .filter(Boolean),
  )

  const baseDir = meta.baseDir || meta.workspacePath
  if (fs.existsSync(meta.openDir)) {
    try {
      const files = fs.readdirSync(meta.openDir)
        .filter(f => f.endsWith('.md') && !f.startsWith('.'))
        .sort()
        .slice(0, 40)
      for (const file of files) {
        const absPath = path.join(meta.openDir, file)
        const relPath = path.relative(baseDir, absPath)
        if (existingPaths.has(relPath)) continue
        const raw = fs.readFileSync(absPath, 'utf8')
        const lines = raw.split('\n').map(l => l.trim()).filter(Boolean)
        const heading = lines.find(l => l.startsWith('#'))?.replace(/^#+\s*/, '') || file.replace(/\.md$/, '')
        const body = lines.filter(l => !l.startsWith('#')).join(' ').slice(0, MAX_OPEN_SNIPPET)
        diskOpen.push({
          id: `O-file-${createHash('sha1').update(relPath).digest('hex').slice(0, 8)}`,
          title: heading.slice(0, 24),
          text: body || heading,
          userQuote: '',
          anchorNodeId: null,
          path: relPath,
          source: meta.usesCatnestOpen ? 'catnest-open' : 'intent-tree-open',
          icon: 'roadArch',
          promotedNodeId: null,
          createdAt: fs.statSync(absPath).mtime.toISOString(),
        })
      }
    } catch {}
  }

  if (meta.catnestRoot) {
    const logsDir = path.join(meta.catnestRoot, 'logs')
    if (fs.existsSync(logsDir)) {
      try {
        const files = fs.readdirSync(logsDir)
          .filter(f => /^inbox-.*\.md$/i.test(f))
          .sort()
          .reverse()
          .slice(0, 10)
        for (const file of files) {
          const absPath = path.join(logsDir, file)
          const relPath = path.relative(meta.workspacePath, absPath)
          const raw = fs.readFileSync(absPath, 'utf8')
          const preview = raw.replace(/\s+/g, ' ').trim().slice(0, MAX_OPEN_SNIPPET)
          inboxItems.push({
            file,
            path: relPath,
            preview,
            updatedAt: fs.statSync(absPath).mtime.toISOString(),
          })
        }
      } catch {}
    }
  }

  return { diskOpen, inboxItems }
}

/**
 * Read-only bounded listing of workspace canon/ (catnest compatible).
 */
export function readWorkspaceCanon(workspacePath, opts = {}) {
  const meta = inspectWorkspaceLedgerMeta(workspacePath, opts)
  const baseDir = meta.baseDir || meta.workspacePath
  const canonRoot = meta.catnestRoot ? path.join(meta.catnestRoot, 'canon') : path.join(baseDir, 'canon')
  if (!fs.existsSync(canonRoot)) {
    return {
      workspaceId: meta.workspaceId,
      workspacePath: meta.workspacePath,
      initialized: Boolean(meta.initialized),
      catnestRoot: meta.catnestRoot,
      canonPath: path.relative(baseDir, canonRoot),
      exists: false,
      items: [],
    }
  }

  const items = []
  const walk = (dir) => {
    if (items.length >= MAX_CANON_FILES) return
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const ent of entries) {
      if (items.length >= MAX_CANON_FILES) break
      if (ent.name.startsWith('.')) continue
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) {
        walk(full)
      } else if (ent.isFile() && /\.(md|txt|json|yml|yaml)$/i.test(ent.name)) {
        const rel = path.relative(baseDir, full)
        let preview = ''
        try {
          preview = fs.readFileSync(full, 'utf8').slice(0, MAX_CANON_PREVIEW)
        } catch {}
        items.push({
          path: rel,
          name: ent.name,
          preview,
        })
      }
    }
  }
  walk(canonRoot)

  return {
    workspaceId: meta.workspaceId,
    workspacePath: meta.workspacePath,
    initialized: Boolean(meta.initialized),
    catnestRoot: meta.catnestRoot,
    canonPath: path.relative(baseDir, canonRoot),
    exists: true,
    readOnly: true,
    items,
  }
}

/**
 * Resolve effective rule-root definitions (built-ins + ledger overrides + custom rule roots).
 */
export function resolveEffectiveRuleRoots(state) {
  const overrides = state?.ruleRootOverridesById instanceof Map ? state.ruleRootOverridesById : new Map()
  const deleted = state?.deletedRuleRootIds instanceof Set ? state.deletedRuleRootIds : new Set()
  const defs = []
  const seen = new Set()

  for (const builtin of BUILTIN_RULE_ROOTS) {
    seen.add(builtin.id)
    const override = overrides.get(builtin.id)
    defs.push(override ? cloneRuleRootDef(override) : cloneRuleRootDef(builtin))
  }
  for (const [id, custom] of overrides.entries()) {
    if (seen.has(id) || deleted.has(id)) continue
    if (custom?.builtin && !BUILTIN_RULE_ROOT_MAP.has(id)) continue
    const cloned = cloneRuleRootDef(custom)
    if (cloned) {
      seen.add(id)
      defs.push(cloned)
    }
  }
  return defs
}

function buildHierarchyMaps(activeNodes) {
  const byId = new Map(activeNodes.map(n => [n.id, n]))
  const childrenByParent = new Map()
  for (const n of activeNodes) childrenByParent.set(n.id, [])
  for (const n of activeNodes) {
    if (n.parentId && byId.has(n.parentId) && n.parentId !== n.id) {
      childrenByParent.get(n.parentId).push(n)
    }
  }

  const descendantsById = new Map()
  const collectDesc = (id, seen = new Set([id])) => {
    const out = []
    for (const child of childrenByParent.get(id) ?? []) {
      if (seen.has(child.id)) continue
      seen.add(child.id)
      out.push(child)
      out.push(...collectDesc(child.id, seen))
    }
    return out
  }
  for (const n of activeNodes) {
    descendantsById.set(n.id, collectDesc(n.id))
  }

  const rootNodes = activeNodes.filter(n => !n.parentId || !byId.has(n.parentId))
  return { byId, childrenByParent, descendantsById, rootNodes }
}

function parseTimestampMs(iso) {
  if (!iso || typeof iso !== 'string') return 0
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : 0
}

function matchesRuleRoot(match, { targetNode, subtreeNodes, refCountOf, nowMs }) {
  if (!match || typeof match !== 'object') return false
  const scopeNodes = subtreeNodes || [targetNode]
  const idSet = new Set(scopeNodes.map(n => n.id))

  if (Array.isArray(match.excludeNodeIds) && match.excludeNodeIds.length > 0) {
    if (match.excludeNodeIds.includes(targetNode.id)) return false
  }
  if (Array.isArray(match.nodeIds) && match.nodeIds.length > 0) {
    const wanted = new Set(match.nodeIds)
    const hit = Array.from(idSet).some(id => wanted.has(id))
    if (!hit) return false
  }
  if (match.excludePinned) {
    if (scopeNodes.some(n => Boolean(n.pinned))) return false
  }
  if (match.pinnedOnly) {
    if (!scopeNodes.some(n => Boolean(n.pinned))) return false
  }
  if (Array.isArray(match.statuses) && match.statuses.length > 0) {
    if (!match.statuses.includes(targetNode.status)) return false
  }
  if (Array.isArray(match.allStatuses) && match.allStatuses.length > 0) {
    const allowed = new Set(match.allStatuses)
    if (!scopeNodes.every(n => allowed.has(n.status))) return false
    // Evergreen architectural intent trees are never auto-archived as completed task trees
    if (allowed.size === 1 && allowed.has('accepted') && scopeNodes.some(n => isIntentNode(n))) {
      return false
    }
  }
  if (Array.isArray(match.anyStatuses) && match.anyStatuses.length > 0) {
    const wanted = new Set(match.anyStatuses)
    if (!scopeNodes.some(n => wanted.has(n.status))) return false
  }
  if (Array.isArray(match.excludeStatuses) && match.excludeStatuses.length > 0) {
    const forbidden = new Set(match.excludeStatuses)
    if (scopeNodes.some(n => forbidden.has(n.status))) return false
  }
  if (typeof match.minRefCount === 'number' && match.minRefCount > 0) {
    const maxRef = Math.max(0, ...scopeNodes.map(n => refCountOf(n)))
    if (maxRef < match.minRefCount) return false
  }
  if (typeof match.dormantDays === 'number' && match.dormantDays > 0) {
    const latestMs = Math.max(0, ...scopeNodes.map(n => Math.max(parseTimestampMs(n.updatedAt), parseTimestampMs(n.createdAt))))
    if (!latestMs) return false
    const ageMs = nowMs - latestMs
    if (ageMs < match.dormantDays * 86400000) return false
  }
  if (typeof match.titleContains === 'string' && match.titleContains.trim()) {
    const needle = match.titleContains.trim().toLowerCase()
    const hayHit = scopeNodes.some(n => (
      `${n.title || ''} ${n.summary || ''}`.toLowerCase().includes(needle)
    ))
    if (!hayHit) return false
  }
  return true
}

/**
 * Evaluate all rule roots non-exclusively against active nodes.
 * Pure derived references — never mutates node status or physical parentId.
 */
export function evaluateRuleRoots(activeNodes, ruleRootDefs, { nowMs = Date.now(), refCountById = null } = {}) {
  const { descendantsById, rootNodes } = buildHierarchyMaps(activeNodes)
  const defs = Array.isArray(ruleRootDefs) && ruleRootDefs.length > 0
    ? ruleRootDefs.map(cloneRuleRootDef).filter(Boolean)
    : BUILTIN_RULE_ROOTS.map(cloneRuleRootDef)
  const refCountOf = (n) => {
    if (typeof n.refCount === 'number') return n.refCount
    return refCountById ? (refCountById.get(n.id) ?? 0) : 0
  }

  const evaluated = []
  const foldedRootIdSet = new Set()

  for (const def of defs) {
    const matchedRootIds = []
    const matchedNodeIdSet = new Set()
    const items = []

    if (def.enabled) {
      if (def.scope === 'roots') {
        for (const root of rootNodes) {
          const desc = descendantsById.get(root.id) ?? []
          const subtree = [root, ...desc]
          if (matchesRuleRoot(def.match, { targetNode: root, subtreeNodes: subtree, refCountOf, nowMs })) {
            matchedRootIds.push(root.id)
            for (const s of subtree) matchedNodeIdSet.add(s.id)
            const acceptedCount = subtree.filter(s => s.status === 'accepted').length
            const latestUpdatedAt = subtree
              .map(s => String(s.updatedAt || s.createdAt || ''))
              .sort()
              .pop() || root.updatedAt || root.createdAt || ''
            items.push({
              id: root.id,
              title: root.title,
              status: root.status,
              totalCount: subtree.length,
              descendantCount: desc.length,
              acceptedCount,
              refCount: refCountOf(root),
              updatedAt: latestUpdatedAt,
              descendantIds: desc.map(d => d.id),
            })
            if (def.foldFromMain) {
              foldedRootIdSet.add(root.id)
            }
          }
        }
      } else {
        for (const node of activeNodes) {
          if (matchesRuleRoot(def.match, { targetNode: node, subtreeNodes: [node], refCountOf, nowMs })) {
            matchedNodeIdSet.add(node.id)
            items.push({
              id: node.id,
              title: node.title,
              status: node.status,
              parentId: node.parentId ?? null,
              totalCount: 1,
              descendantCount: 0,
              acceptedCount: node.status === 'accepted' ? 1 : 0,
              refCount: refCountOf(node),
              evidence: node.evidence || '',
              updatedAt: node.updatedAt || node.createdAt || '',
            })
          }
        }
      }
    }

    items.sort((a, b) => {
      if (def.id === 'rule:foundations' && b.refCount !== a.refCount) {
        return b.refCount - a.refCount
      }
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
    })

    evaluated.push({
      ...def,
      matchedRootIds,
      matchedNodeIds: Array.from(matchedNodeIdSet),
      totalTrees: def.scope === 'roots' ? matchedRootIds.length : 0,
      totalNodes: matchedNodeIdSet.size,
      items,
    })
  }

  const foldedRootIds = Array.from(foldedRootIdSet)
  const mainRootIds = rootNodes.filter(r => !foldedRootIdSet.has(r.id)).map(r => r.id)

  return {
    ruleRootDefs: defs,
    ruleRoots: evaluated,
    foldedRootIds,
    mainRootIds,
  }
}

export function buildSnapshot(state) {
  const { meta, revision, nodesById, openById, openAnchorsById, decisions, inspections, eventCount } = state
  const nodes = Array.from(nodesById.values())
  const activeNodes = nodes.filter(n => !n.archivedReason)
  const archivedNodes = nodes.filter(n => Boolean(n.archivedReason))

  const { diskOpen, inboxItems } = scanFilesystemOpenAndInbox(meta, openById)
  const patchedDiskOpen = diskOpen.map(o => (
    openAnchorsById && openAnchorsById.has(o.id)
      ? { ...o, anchorNodeId: openAnchorsById.get(o.id) }
      : o
  ))
  const ledgerOpen = Array.from(openById.values()).filter(o => !o.promotedNodeId)
  const open = [...ledgerOpen, ...patchedDiskOpen]

  const counts = {
    total: activeNodes.length,
    intent: 0,
    debt: 0,
    running: 0,
    needs_decision: 0,
    correction: 0,
    blocked: 0,
    accepted: 0,
    open: open.length,
    archived: archivedNodes.length,
  }
  for (const n of activeNodes) {
    if (isIntentNode(n)) {
      counts.intent += 1
      // Evergreen intent nodes in their calm state ('running' / 'debt') belong to counts.intent,
      // not active task execution counts; urgent states still surface in their urgent counters.
      if (n.status === 'needs_decision' || n.status === 'correction' || n.status === 'blocked') {
        counts[n.status] += 1
      }
      continue
    }
    if (counts[n.status] !== undefined) counts[n.status] += 1
  }

  const childrenByParent = new Map()
  for (const n of activeNodes) {
    if (n.parentId && nodesById.has(n.parentId) && !nodesById.get(n.parentId).archivedReason) {
      let bucket = childrenByParent.get(n.parentId)
      if (!bucket) {
        bucket = []
        childrenByParent.set(n.parentId, bucket)
      }
      bucket.push(n)
    }
  }

  const collectPendingDecisionChildren = (rootId) => {
    const found = []
    const queue = [...(childrenByParent.get(rootId) ?? [])]
    const visited = new Set([rootId])
    while (queue.length > 0) {
      const child = queue.shift()
      if (!child || visited.has(child.id)) continue
      visited.add(child.id)
      if (child.status === 'needs_decision') {
        found.push({
          id: child.id,
          title: child.title,
          decisionQuestion: resolveNodeDecisionQuestion(child),
        })
      }
      const next = childrenByParent.get(child.id)
      if (next && next.length > 0) {
        queue.push(...next)
      }
    }
    return found
  }

  const activeIdSet = new Set(activeNodes.map(n => n.id))
  const refCountById = new Map()
  for (const n of activeNodes) {
    const referenced = new Set()
    for (const depId of n.dependsOn ?? []) {
      if (depId && depId !== n.id && activeIdSet.has(depId)) referenced.add(depId)
    }
    for (const relId of n.relatesTo ?? []) {
      if (relId && relId !== n.id && activeIdSet.has(relId)) referenced.add(relId)
    }
    for (const targetId of referenced) {
      refCountById.set(targetId, (refCountById.get(targetId) ?? 0) + 1)
    }
  }

  const heatResult = computeNodeHeatMap(activeNodes, { refCountById })

  const projectedActiveNodes = activeNodes.map(n => {
    const activeRelates = Array.isArray(n.relatesTo)
      ? n.relatesTo.filter(rid => rid !== n.id && (isCrossWorkspaceRef(rid) || (nodesById.has(rid) && !nodesById.get(rid).archivedReason)))
      : []
    const activeRelNotes = normalizeRelationNotes(n.relationNotes, activeRelates)
    return {
      ...n,
      pinned: Boolean(n.pinned),
      refCount: refCountById.get(n.id) ?? 0,
      heat: heatResult.heatById.get(n.id) ?? 'cold',
      relatesTo: activeRelates,
      ...(Object.keys(activeRelNotes).length > 0 ? { relationNotes: activeRelNotes } : {}),
      originSession: n.originSession ?? null,
      originAnchor: n.originAnchor ?? null,
      userQuoteAnchor: n.userQuoteAnchor ?? null,
      statusAnchor: n.statusAnchor ?? null,
      statusChangedAt: n.statusChangedAt ?? null,
      statusChangedBy: n.statusChangedBy ?? null,
      statusChangedRole: n.statusChangedRole ?? null,
      statusChangedAction: n.statusChangedAction ?? null,
      statusHistory: Array.isArray(n.statusHistory)
        ? n.statusHistory.map(item => ({ ...item, ...(item.anchor ? { anchor: { ...item.anchor } } : {}) }))
        : [],
      mergedQuotes: Array.isArray(n.mergedQuotes) ? [...n.mergedQuotes] : [],
      mergedQuoteLinks: Array.isArray(n.mergedQuoteLinks)
        ? n.mergedQuoteLinks.map(item => ({ quote: item.quote, anchor: item.anchor ? { ...item.anchor } : null }))
        : [],
      decisionOnly: isDecisionOnlyNode(n),
      decisionApproved: Boolean(n.decisionApproved),
      lastDecision: n.lastDecision ?? n.latestDecision ?? null,
      pendingDecisionChildren: collectPendingDecisionChildren(n.id),
    }
  })

  const projectedArchivedNodes = archivedNodes.map(n => ({
    ...n,
    heat: 'cold',
  }))

  const ruleEval = evaluateRuleRoots(
    projectedActiveNodes,
    resolveEffectiveRuleRoots(state),
    { refCountById },
  )

  const edges = []
  const seenRelPairs = new Set()
  for (const n of activeNodes) {
    if (n.parentId && nodesById.has(n.parentId) && !nodesById.get(n.parentId).archivedReason) {
      edges.push({
        id: `own:${n.parentId}->${n.id}`,
        from: n.parentId,
        to: n.id,
        kind: 'owner',
        toDebt: n.status === 'debt',
      })
    }
    for (const depId of n.dependsOn ?? []) {
      const dep = nodesById.get(depId)
      if (!dep || dep.archivedReason) continue
      edges.push({
        id: `dep:${depId}->${n.id}`,
        from: depId,
        to: n.id,
        kind: 'dep',
        satisfied: isDependencySatisfied(dep, n),
      })
    }
    for (const relId of n.relatesTo ?? []) {
      if (relId === n.id) continue
      const target = nodesById.get(relId)
      if (!target || target.archivedReason) continue
      const pairKey = n.id < relId ? `${n.id}<->${relId}` : `${relId}<->${n.id}`
      if (seenRelPairs.has(pairKey)) continue
      seenRelPairs.add(pairKey)
      const note = (n.relationNotes && n.relationNotes[relId]) || (target.relationNotes && target.relationNotes[n.id]) || ''
      edges.push({
        id: `rel:${pairKey}`,
        from: n.id,
        to: relId,
        kind: 'relates_to',
        ...(note ? { note } : {}),
      })
    }
  }
  for (const o of open) {
    if (o.anchorNodeId && nodesById.has(o.anchorNodeId) && !nodesById.get(o.anchorNodeId).archivedReason) {
      edges.push({
        id: `open:${o.anchorNodeId}->${o.id}`,
        from: o.anchorNodeId,
        to: o.id,
        kind: 'tether',
      })
    }
  }

  const baseDir = meta.baseDir || meta.workspacePath
  return {
    schemaVersion: SCHEMA_VERSION,
    detail: 'full',
    workspaceId: meta.workspaceId,
    workspaceName: meta.workspaceName,
    workspacePath: meta.workspacePath,
    storagePath: meta.isGlobal ? meta.intentTreeDir : path.relative(meta.workspacePath, meta.intentTreeDir),
    eventsFile: 'ledger.events.jsonl',
    catnestCompat: {
      detected: Boolean(meta.catnestRoot),
      catnestRoot: meta.catnestRoot ? path.relative(baseDir, meta.catnestRoot) || '.' : null,
      usesCatnestOpen: meta.usesCatnestOpen,
      openDir: path.relative(baseDir, meta.openDir),
    },
    initialized: meta.initialized,
    revision,
    eventCount,
    counts,
    mainRootIds: ruleEval.mainRootIds,
    foldedRootIds: ruleEval.foldedRootIds,
    ruleRootDefs: ruleEval.ruleRootDefs,
    ruleRoots: ruleEval.ruleRoots,
    nodes: projectedActiveNodes,
    archivedNodes: projectedArchivedNodes,
    edges,
    open,
    inbox: inboxItems,
    decisions: decisions.slice(-50),
    inspections: inspections.slice(-50),
    updatedAt: nowIso(),
  }
}

const HOT_PRIMARY_STATUS_SET = new Set(['running', 'needs_decision', 'correction', 'blocked'])
const WARM_ACCEPTED_WINDOW_MS = 24 * 60 * 60 * 1000
const OPEN_COMPACT_PREVIEW_MAX = 72

/**
 * Pure read-only runtime heat derivation ('hot' | 'warm' | 'cold').
 * Never written to event logs; implements Splay promotion when any hot node
 * directly references a node via relatesTo or dependsOn.
 */
export function computeNodeHeatMap(nodes, { nowMs = Date.now(), refCountById = null } = {}) {
  const list = Array.isArray(nodes) ? nodes : []
  const byId = new Map(list.map(n => [n.id, n]))
  const resolvedRefCountById = refCountById instanceof Map ? refCountById : computeRefCountMap(list, byId)

  const primaryHotIds = new Set()
  for (const n of list) {
    if (!n || n.archivedReason) continue
    if (HOT_PRIMARY_STATUS_SET.has(n.status) || isIntentNode(n) || Boolean(n.pinned)) {
      primaryHotIds.add(n.id)
    }
  }

  // Splay promotion: any active node directly referenced by a primary hot node via relatesTo / dependsOn floats to 'hot'
  const hotNodeIds = new Set(primaryHotIds)
  const splayedNodeIds = new Set()
  for (const hotId of primaryHotIds) {
    const hotNode = byId.get(hotId)
    if (!hotNode) continue
    for (const refId of [...(hotNode.relatesTo ?? []), ...(hotNode.dependsOn ?? [])]) {
      const target = refId ? byId.get(refId) : null
      if (!target || target.archivedReason) continue
      if (!primaryHotIds.has(refId)) {
        splayedNodeIds.add(refId)
      }
      hotNodeIds.add(refId)
    }
  }

  const heatById = new Map()
  for (const n of list) {
    if (!n) continue
    if (n.archivedReason) {
      heatById.set(n.id, 'cold')
      continue
    }
    if (hotNodeIds.has(n.id)) {
      heatById.set(n.id, 'hot')
      continue
    }
    if (n.status === 'debt') {
      heatById.set(n.id, 'warm')
      continue
    }
    if (n.status === 'accepted') {
      const rc = typeof n.refCount === 'number' ? n.refCount : (resolvedRefCountById.get(n.id) ?? 0)
      const latestMs = Math.max(parseTimestampMs(n.updatedAt), parseTimestampMs(n.createdAt))
      const isRecent = latestMs > 0 && (nowMs - latestMs) <= WARM_ACCEPTED_WINDOW_MS
      heatById.set(n.id, (rc > 0 || isRecent) ? 'warm' : 'cold')
      continue
    }
    heatById.set(n.id, 'cold')
  }

  return { heatById, primaryHotIds, hotNodeIds, splayedNodeIds, refCountById: resolvedRefCountById }
}

function projectOpenItemCompact(o) {
  const previewSource = (typeof o.text === 'string' && o.text.trim())
    ? o.text
    : ((typeof o.userQuote === 'string' && o.userQuote.trim()) ? o.userQuote : (o.title || ''))
  return {
    id: o.id,
    title: o.title,
    anchorNodeId: o.anchorNodeId ?? null,
    promotedNodeId: o.promotedNodeId ?? null,
    createdAt: o.createdAt ?? null,
    compact: true,
    preview: clipText(previewSource, OPEN_COMPACT_PREVIEW_MAX),
  }
}

function compactDebtNode(n, refCount, heat = 'warm') {
  const out = {
    id: n.id,
    title: n.title,
    summary: n.summary || '',
    parentId: n.parentId ?? null,
    belongsTo: n.belongsTo ?? n.parentId ?? null,
    dependsOn: Array.isArray(n.dependsOn) ? n.dependsOn : [],
    relatesTo: Array.isArray(n.relatesTo) ? n.relatesTo : [],
    status: n.status,
    heat,
    epoch: n.epoch,
    refCount,
    updatedAt: n.updatedAt,
    createdAt: n.createdAt,
  }
  if (n.userQuote) out.userQuote = n.userQuote
  if (n.holder) out.holder = n.holder
  if (n.holderLabel) out.holderLabel = n.holderLabel
  if (n.evidence) out.evidence = n.evidence
  if (n.handoffPath) out.handoffPath = n.handoffPath
  if (n.decisionQuestion) out.decisionQuestion = n.decisionQuestion
  if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) out.decisionOptions = n.decisionOptions
  if (Array.isArray(n.unmetDependencies) && n.unmetDependencies.length > 0) out.unmetDependencies = n.unmetDependencies
  if (Array.isArray(n.pendingDecisionChildren) && n.pendingDecisionChildren.length > 0) {
    out.pendingDecisionChildren = n.pendingDecisionChildren
  }
  if (n.originSession) out.originSession = n.originSession
  if (n.originAnchor) out.originAnchor = n.originAnchor
  if (n.userQuoteAnchor) out.userQuoteAnchor = n.userQuoteAnchor
  if (n.externalRef) out.externalRef = n.externalRef
  if (n.guildTicketId) out.guildTicketId = n.guildTicketId
  if (Array.isArray(n.mergedQuotes) && n.mergedQuotes.length > 0) out.mergedQuotes = n.mergedQuotes
  if (Array.isArray(n.mergedQuoteLinks) && n.mergedQuoteLinks.length > 0) out.mergedQuoteLinks = n.mergedQuoteLinks
  return out
}

function compactAcceptedNode(n, refCount, heat = 'cold') {
  return {
    id: n.id,
    title: n.title,
    parentId: n.parentId ?? null,
    belongsTo: n.belongsTo ?? n.parentId ?? null,
    status: n.status,
    heat,
    evidence: n.evidence || '',
    updatedAt: n.updatedAt,
    createdAt: n.createdAt,
    refCount,
    compact: true,
  }
}

function clipText(str, maxLen) {
  if (!str || typeof str !== 'string') return ''
  const clean = str.trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`
}

function summarizeChildStats(node, childrenByParent, descendantsById) {
  const direct = childrenByParent.get(node.id) ?? []
  const desc = descendantsById.get(node.id) ?? []
  const stats = {
    total: desc.length,
    direct: direct.length,
    intent: 0,
    running: 0,
    needs_decision: 0,
    blocked: 0,
    correction: 0,
    debt: 0,
    accepted: 0,
    allChildrenAccepted: direct.length > 0 && desc.length > 0 && desc.every(d => !isIntentNode(d) && d.status === 'accepted'),
  }
  for (const d of desc) {
    if (isIntentNode(d)) {
      stats.intent += 1
      if (d.status === 'needs_decision' || d.status === 'correction' || d.status === 'blocked') {
        stats[d.status] += 1
      }
      continue
    }
    if (stats[d.status] !== undefined) stats[d.status] += 1
  }
  return stats
}

function buildOneLineChild(node, childrenByParent, descendantsById, refCountOf) {
  const stats = summarizeChildStats(node, childrenByParent, descendantsById)
  const row = {
    id: node.id,
    title: node.title,
    status: node.status,
  }
  if (stats.total > 0) {
    row.childCount = stats.total
    row.acceptedCount = stats.accepted
    if (stats.allChildrenAccepted) row.allChildrenAccepted = true
  }
  if (node.status === 'needs_decision' || stats.needs_decision > 0) {
    row.hasDecision = true
  }
  if (node.pinned) row.pinned = true
  const rc = refCountOf(node)
  if (rc > 0) row.refCount = rc
  return row
}

function buildCompactRuleRootSummary(rule, { maxItems = 12 } = {}) {
  const allItems = Array.isArray(rule.items) ? rule.items : []
  const shown = allItems.slice(0, maxItems).map(it => {
    const row = {
      id: it.id,
      title: it.title,
      status: it.status,
    }
    if (it.totalCount > 1) row.totalCount = it.totalCount
    if (it.refCount > 0) row.refCount = it.refCount
    if (it.evidence) row.evidence = it.evidence
    if (it.updatedAt) row.updatedAt = it.updatedAt
    return row
  })
  const out = {
    id: rule.id,
    title: rule.title,
    builtin: Boolean(rule.builtin),
    enabled: rule.enabled !== false,
    scope: rule.scope,
    foldFromMain: Boolean(rule.foldFromMain),
    totalTrees: rule.totalTrees ?? 0,
    totalNodes: rule.totalNodes ?? 0,
    items: shown,
  }
  if (allItems.length > shown.length) {
    out.truncatedCount = allItems.length - shown.length
  }
  return out
}

function computeRefCountMap(allNodes, byId) {
  const refCountById = new Map()
  for (const n of allNodes) {
    const referenced = new Set()
    for (const depId of n.dependsOn ?? []) {
      if (depId && depId !== n.id && byId.has(depId)) referenced.add(depId)
    }
    for (const relId of n.relatesTo ?? []) {
      if (relId && relId !== n.id && byId.has(relId)) referenced.add(relId)
    }
    for (const targetId of referenced) {
      refCountById.set(targetId, (refCountById.get(targetId) ?? 0) + 1)
    }
  }
  return refCountById
}

/**
 * Single pure fold engine shared by both human canvas view and agent detail="horizon" projection.
 */
export function computeSharedFoldState(snapshot, rawViewState = null) {
  const allNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const { byId, childrenByParent, descendantsById, rootNodes } = buildHierarchyMaps(allNodes)
  const refCountById = computeRefCountMap(allNodes, byId)
  const refCountOf = (n) => (typeof n?.refCount === 'number' ? n.refCount : (refCountById.get(n?.id) ?? 0))

  const viewState = normalizeViewState(
    rawViewState !== undefined && rawViewState !== null ? rawViewState : snapshot?.viewState,
  )

  const hasValidRuleRoots =
    Array.isArray(snapshot?.ruleRoots) &&
    snapshot.ruleRoots.length > 0 &&
    !snapshot.ruleRoots.some(r => r?.builtin && !BUILTIN_RULE_ROOT_MAP.has(r.id))

  const ruleEval = hasValidRuleRoots
    ? {
        ruleRoots: snapshot.ruleRoots,
        foldedRootIds: Array.isArray(snapshot.foldedRootIds) ? snapshot.foldedRootIds : [],
        mainRootIds: Array.isArray(snapshot.mainRootIds) ? snapshot.mainRootIds : rootNodes.map(r => r.id),
      }
    : evaluateRuleRoots(
        allNodes,
        Array.isArray(snapshot?.ruleRootDefs)
          ? snapshot.ruleRootDefs.filter(d => !d?.builtin || BUILTIN_RULE_ROOT_MAP.has(d.id))
          : undefined,
        { refCountById },
      )

  const expandedRuleRootIdSet = new Set(viewState.expandedRuleRootIds)
  const collapsedNodeIdSet = new Set(viewState.collapsedNodeIds)
  const expandedOverrideNodeIdSet = new Set(viewState.expandedOverrideNodeIds)

  const descendantStats = {}
  const effectiveCollapsedIds = new Set()
  const autoCollapsedIds = new Set()

  for (const n of allNodes) {
    const stats = summarizeChildStats(n, childrenByParent, descendantsById)
    const hasChildren = stats.direct > 0
    descendantStats[n.id] = {
      ...stats,
      hasChildren,
      allAccepted: n.status === 'accepted' && (descendantsById.get(n.id) ?? []).every(d => d.status === 'accepted'),
    }
    if (!hasChildren) continue
    if (collapsedNodeIdSet.has(n.id)) {
      effectiveCollapsedIds.add(n.id)
    } else if (!isIntentNode(n) && stats.allChildrenAccepted && !expandedOverrideNodeIdSet.has(n.id)) {
      effectiveCollapsedIds.add(n.id)
      autoCollapsedIds.add(n.id)
    }
  }

  const archivedRootIdSet = new Set()
  const activeArchiveRuleRoots = []
  for (const rule of ruleEval.ruleRoots) {
    if (!rule || rule.enabled === false || rule.scope !== 'roots' || !rule.foldFromMain) continue
    const matched = Array.isArray(rule.matchedRootIds) ? rule.matchedRootIds.filter(id => byId.has(id)) : []
    for (const rid of matched) archivedRootIdSet.add(rid)
    if (matched.length > 0 || !rule.builtin) {
      activeArchiveRuleRoots.push({
        ...rule,
        matchedRootIds: matched,
        collapsed: !expandedRuleRootIdSet.has(rule.id),
      })
    }
  }

  const mainRootIds = rootNodes.filter(r => !archivedRootIdSet.has(r.id)).map(r => r.id)
  const foldedRootIds = Array.from(archivedRootIdSet)

  const buildSkeletonNode = (nodeId, visited = new Set()) => {
    if (visited.has(nodeId) || !byId.has(nodeId)) return null
    const nextVisited = new Set(visited)
    nextVisited.add(nodeId)
    const stat = descendantStats[nodeId]
    const collapsed = effectiveCollapsedIds.has(nodeId)
    if (collapsed) {
      return {
        id: nodeId,
        collapsed: true,
        autoCollapsed: autoCollapsedIds.has(nodeId),
        childCount: stat?.total ?? 0,
        acceptedCount: stat?.accepted ?? 0,
      }
    }
    const kids = (childrenByParent.get(nodeId) ?? [])
      .map(ch => buildSkeletonNode(ch.id, nextVisited))
      .filter(Boolean)
    return {
      id: nodeId,
      collapsed: false,
      ...(kids.length > 0 ? { children: kids } : {}),
    }
  }

  const mainVisibleTree = mainRootIds.map(id => buildSkeletonNode(id)).filter(Boolean)
  const archiveVisibleRoots = activeArchiveRuleRoots.map(rule => ({
    rule,
    id: rule.id,
    title: rule.title,
    collapsed: rule.collapsed,
    matchedRootIds: rule.matchedRootIds,
    totalTrees: rule.matchedRootIds.length,
    totalNodes: rule.totalNodes ?? 0,
    children: rule.collapsed
      ? []
      : rule.matchedRootIds.map(rid => buildSkeletonNode(rid)).filter(Boolean),
  }))

  return {
    viewState,
    byId,
    childrenByParent,
    descendantsById,
    rootNodes,
    refCountById,
    refCountOf,
    descendantStats,
    ruleRoots: ruleEval.ruleRoots,
    activeArchiveRuleRoots,
    archivedRootIds: foldedRootIds,
    foldedRootIds,
    mainRootIds,
    effectiveCollapsedIds,
    autoCollapsedIds,
    mainVisibleTree,
    archiveVisibleRoots,
  }
}

/**
 * Pure architectural topology signals derived from node kinds, parentship, and relatesTo/dependsOn links.
 * Zero mandatory metadata required: surfaces cross-direction tensions and liminal (uncategorized or
 * cross-direction) intermediate nodes directly from existing structure.
 */
export function computeArchitectureSignals(activeNodes, byId, childrenByParent) {
  const list = Array.isArray(activeNodes) ? activeNodes : []
  const intentNodes = list.filter(n => isIntentNode(n))
  if (intentNodes.length === 0) {
    return {
      intentNodeIds: new Set(),
      containerIntentIds: new Set(),
      tensions: [],
      liminalNodes: [],
      liminalById: new Map(),
    }
  }

  const intentNodeIds = new Set(intentNodes.map(n => n.id))
  const containerIntentIds = new Set()
  for (const n of intentNodes) {
    const kids = childrenByParent.get(n.id) ?? []
    if (kids.some(ch => isIntentNode(ch))) {
      containerIntentIds.add(n.id)
    }
  }

  const resolveNote = (a, b) => (
    (a?.relationNotes && a.relationNotes[b.id]) ||
    (b?.relationNotes && b.relationNotes[a.id]) ||
    ''
  )

  // 1. Cross-direction tensions: undirected intent <-> intent relatesTo pairs (excluding direct parent-child)
  const tensions = []
  const seenTensionPairs = new Set()
  for (const n of intentNodes) {
    for (const relId of n.relatesTo ?? []) {
      if (!intentNodeIds.has(relId) || relId === n.id) continue
      const target = byId.get(relId)
      if (!target) continue
      if (n.parentId === target.id || target.parentId === n.id) continue
      const pairKey = n.id < relId ? `${n.id}<->${relId}` : `${relId}<->${n.id}`
      if (seenTensionPairs.has(pairKey)) continue
      seenTensionPairs.add(pairKey)
      const note = resolveNote(n, target)
      tensions.push({
        from: n.id,
        fromTitle: n.title,
        to: target.id,
        toTitle: target.title,
        ...(note ? { note } : {}),
      })
    }
  }

  // 2. Inbound links from intent directions to non-intent nodes
  const inboundIntentsByTarget = new Map()
  for (const intentNode of intentNodes) {
    for (const refId of [...(intentNode.relatesTo ?? []), ...(intentNode.dependsOn ?? [])]) {
      if (!byId.has(refId) || intentNodeIds.has(refId)) continue
      let bucket = inboundIntentsByTarget.get(refId)
      if (!bucket) {
        bucket = new Set()
        inboundIntentsByTarget.set(refId, bucket)
      }
      bucket.add(intentNode.id)
    }
  }

  const findNearestDirectionAncestor = (node) => {
    let cursor = node.parentId
    const seen = new Set([node.id])
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor)
      const anc = byId.get(cursor)
      if (!anc) break
      if (intentNodeIds.has(anc.id)) {
        return containerIntentIds.has(anc.id) ? null : anc.id
      }
      cursor = anc.parentId
    }
    return null
  }

  const isAncestorOf = (ancestorId, nodeId) => {
    let cursor = byId.get(nodeId)?.parentId ?? null
    const seen = new Set([nodeId])
    while (cursor && !seen.has(cursor)) {
      if (cursor === ancestorId) return true
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
    return false
  }

  // 3. Liminal nodes: uncategorized under an intent container, or pulled across >= 2 distinct directions
  const liminalNodes = []
  const liminalById = new Map()
  for (const n of list) {
    if (intentNodeIds.has(n.id)) continue
    const uncategorized = Boolean(n.parentId && containerIntentIds.has(n.parentId))
    const rawDirections = new Set()

    const nearestDir = findNearestDirectionAncestor(n)
    if (nearestDir) rawDirections.add(nearestDir)

    for (const refId of [...(n.relatesTo ?? []), ...(n.dependsOn ?? [])]) {
      if (intentNodeIds.has(refId)) rawDirections.add(refId)
    }
    const inbound = inboundIntentsByTarget.get(n.id)
    if (inbound) {
      for (const id of inbound) rawDirections.add(id)
    }

    // Prefer concrete directions over an enclosing intent container
    const dirList = Array.from(rawDirections).filter(id => {
      if (!containerIntentIds.has(id)) return true
      return !Array.from(rawDirections).some(otherId => otherId !== id && isAncestorOf(id, otherId))
    })

    const crossDirection = dirList.length >= 2
    if (!uncategorized && !crossDirection) continue

    const directions = dirList.map(id => ({
      id,
      title: byId.get(id)?.title || id,
    }))
    const entry = {
      id: n.id,
      title: n.title,
      status: n.status,
      ...(n.parentId ? { parentId: n.parentId } : {}),
      uncategorized,
      crossDirection,
      directions,
    }
    liminalNodes.push(entry)
    liminalById.set(n.id, entry)
  }

  liminalNodes.sort((a, b) => {
    if (a.crossDirection !== b.crossDirection) return a.crossDirection ? -1 : 1
    if (b.directions.length !== a.directions.length) return b.directions.length - a.directions.length
    const aActive = a.status !== 'accepted' ? 1 : 0
    const bActive = b.status !== 'accepted' ? 1 : 0
    if (bActive !== aActive) return bActive - aActive
    return a.title.localeCompare(b.title)
  })

  return {
    intentNodeIds,
    containerIntentIds,
    tensions,
    liminalNodes,
    liminalById,
  }
}

function buildHorizonProjection(snapshot, opts = {}) {
  const allNodes = Array.isArray(snapshot.nodes) ? snapshot.nodes : []
  const fold = computeSharedFoldState(snapshot, opts.viewState !== undefined ? opts.viewState : snapshot?.viewState)
  const {
    viewState,
    byId,
    childrenByParent,
    descendantsById,
    refCountById,
    refCountOf,
    descendantStats,
    ruleRoots,
    mainRootIds,
    foldedRootIds,
    effectiveCollapsedIds,
    autoCollapsedIds,
    archiveVisibleRoots,
  } = fold

  const { heatById, splayedNodeIds } = computeNodeHeatMap(allNodes, {
    nowMs: typeof opts.nowMs === 'number' ? opts.nowMs : Date.now(),
    refCountById,
  })
  const heatOf = (n) => heatById.get(n?.id) ?? 'cold'
  const archSignals = computeArchitectureSignals(allNodes, byId, childrenByParent)

  const resolveRelNote = (sourceNode, targetId) => {
    const direct = sourceNode?.relationNotes?.[targetId]
    if (direct) return direct
    const target = byId.get(targetId)
    return target?.relationNotes?.[sourceNode?.id] || ''
  }

  const collectNodeRelSummary = (n) => {
    const peerLinks = []
    let foundationCount = 0
    for (const relId of n.relatesTo ?? []) {
      const cross = parseCrossWorkspaceRef(relId)
      if (cross) {
        const note = n.relationNotes?.[cross.raw] || ''
        peerLinks.push({ id: cross.raw, title: cross.raw, crossWorkspace: true, ...(note ? { note } : {}) })
        continue
      }
      const target = byId.get(relId)
      if (!target) continue
      if (target.status === 'accepted' && !isIntentNode(target)) {
        foundationCount += 1
        continue
      }
      const note = resolveRelNote(n, target.id)
      peerLinks.push({
        id: target.id,
        title: target.title,
        ...(isIntentNode(target) ? { kind: 'intent' } : {}),
        ...(note ? { note } : {}),
      })
    }
    return { peerLinks, foundationCount }
  }

  const rawFocusIds = []
  if (opts.focusId) rawFocusIds.push(String(opts.focusId).trim())
  if (Array.isArray(opts.focusIds)) {
    for (const fid of opts.focusIds) {
      const clean = String(fid ?? '').trim()
      if (clean) rawFocusIds.push(clean)
    }
  }
  const changedNodeIds = Array.isArray(opts.changedNodeIds)
    ? [...new Set(opts.changedNodeIds.map(id => String(id ?? '').trim()).filter(id => byId.has(id)))]
    : []
  const focusNodeIdSet = new Set([...rawFocusIds, ...changedNodeIds].filter(id => byId.has(id)))

  const projectVisibleNode = (nodeId, visited = new Set()) => {
    const n = byId.get(nodeId)
    if (!n || visited.has(nodeId)) return null
    const nextVisited = new Set(visited)
    nextVisited.add(nodeId)
    const stat = descendantStats[nodeId]
    const rc = refCountOf(n)
    const heat = heatOf(n)
    const isIntent = isIntentNode(n)
    const { peerLinks, foundationCount } = collectNodeRelSummary(n)
    const liminal = archSignals.liminalById.get(nodeId) || null

    if (effectiveCollapsedIds.has(nodeId)) {
      const compact = {
        id: n.id,
        title: n.title,
        ...(isIntent ? { kind: 'intent' } : (n.kind === 'decision' ? { kind: 'decision' } : {})),
        status: n.status,
        heat,
        collapsed: true,
        childCount: stat?.total ?? 0,
        acceptedCount: stat?.accepted ?? 0,
      }
      if (isIntent && stat) {
        compact.settledCount = stat.accepted
        compact.activeCount = (stat.running || 0) + (stat.needs_decision || 0) + (stat.correction || 0) + (stat.blocked || 0)
        compact.debtCount = stat.debt || 0
      }
      if (autoCollapsedIds.has(nodeId)) compact.autoCollapsed = true
      if (n.pinned) compact.pinned = true
      if (rc > 0) compact.refCount = rc
      if (peerLinks.length > 0) compact.peerLinks = peerLinks.slice(0, 6)
      if (foundationCount > 0) compact.foundationCount = foundationCount
      if (liminal) {
        compact.liminal = true
        if (liminal.uncategorized) compact.uncategorized = true
        if (liminal.directions.length > 0) compact.pulledByDirections = liminal.directions
      }
      if (n.status === 'needs_decision') {
        const dq = resolveNodeDecisionQuestion(n)
        if (dq) compact.decisionQuestion = dq
        if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) {
          compact.decisionOptions = n.decisionOptions
        }
      }
      return compact
    }

    const row = {
      id: n.id,
      title: n.title,
      ...(isIntent ? { kind: 'intent' } : (n.kind === 'decision' ? { kind: 'decision' } : {})),
      status: n.status,
      heat,
    }
    if (isIntent && stat && stat.total > 0) {
      row.settledCount = stat.accepted
      row.activeCount = (stat.running || 0) + (stat.needs_decision || 0) + (stat.correction || 0) + (stat.blocked || 0)
      row.debtCount = stat.debt || 0
    }
    if (n.summary) row.summary = clipText(n.summary, 90)
    if (!isIntent && n.status === 'running' && n.holder) row.holder = n.holder
    if (n.status === 'needs_decision') {
      const dq = resolveNodeDecisionQuestion(n)
      if (dq) row.decisionQuestion = dq
      if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) {
        row.decisionOptions = n.decisionOptions
      }
    }
    if (Array.isArray(n.unmetDependencies) && n.unmetDependencies.length > 0) {
      row.unmetDependencies = n.unmetDependencies
    }
    if (n.pinned) row.pinned = true
    if (rc > 0) row.refCount = rc
    if (peerLinks.length > 0) row.peerLinks = peerLinks.slice(0, 6)
    if (foundationCount > 0) row.foundationCount = foundationCount
    if (liminal) {
      row.liminal = true
      if (liminal.uncategorized) row.uncategorized = true
      if (liminal.directions.length > 0) row.pulledByDirections = liminal.directions
    }
    const kids = childrenByParent.get(nodeId) ?? []
    if (kids.length > 0) {
      row.children = kids.map(ch => projectVisibleNode(ch.id, nextVisited)).filter(Boolean)
    }
    return row
  }

  const visibleTree = mainRootIds.map(rid => projectVisibleNode(rid)).filter(Boolean)

  const archiveRoots = archiveVisibleRoots.map(ar => {
    if (ar.collapsed) {
      return {
        id: ar.id,
        title: ar.title,
        kind: 'archive_root',
        collapsed: true,
        totalTrees: ar.totalTrees,
        totalNodes: ar.totalNodes,
      }
    }
    return {
      id: ar.id,
      title: ar.title,
      kind: 'archive_root',
      collapsed: false,
      totalTrees: ar.totalTrees,
      totalNodes: ar.totalNodes,
      children: ar.matchedRootIds.map(rid => projectVisibleNode(rid)).filter(Boolean),
    }
  })

  const archiveRootById = new Map(archiveRoots.map(a => [a.id, a]))
  const compactRuleRoots = ruleRoots
    .filter(r => r && r.enabled !== false && (r.totalNodes > 0 || !r.builtin))
    .map(r => {
      if (r.scope === 'roots' && r.foldFromMain && archiveRootById.has(r.id)) {
        const ar = archiveRootById.get(r.id)
        return {
          id: r.id,
          title: r.title,
          builtin: Boolean(r.builtin),
          enabled: true,
          scope: r.scope,
          foldFromMain: true,
          collapsed: ar.collapsed,
          totalTrees: ar.totalTrees,
          totalNodes: ar.totalNodes,
          ...(!ar.collapsed ? { children: ar.children } : {}),
        }
      }
      return buildCompactRuleRootSummary(r, { maxItems: 12 })
    })

  // Urgent & focused nodes carry full actionable context (userQuote, decisionQuestion, decisionOptions, unmetDependencies)
  const urgent = []
  for (const n of allNodes) {
    if (n.status !== 'needs_decision' && n.status !== 'blocked' && n.status !== 'correction') continue
    const item = {
      id: n.id,
      title: n.title,
      status: n.status,
      heat: heatOf(n),
      parentId: n.parentId ?? null,
    }
    if (n.summary) item.summary = clipText(n.summary, 180)
    if (n.userQuote) item.userQuote = n.userQuote
    if (n.holder) item.holder = n.holder
    if (n.status === 'needs_decision') {
      const dq = resolveNodeDecisionQuestion(n)
      if (dq) item.decisionQuestion = dq
      if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) {
        item.decisionOptions = n.decisionOptions
      }
    }
    if (Array.isArray(n.unmetDependencies) && n.unmetDependencies.length > 0) {
      item.unmetDependencies = n.unmetDependencies
    }
    urgent.push(item)
  }

  // Surface accepted foundations referenced by active nodes (including Splay-promoted hot accepted nodes)
  const refAccMap = new Map()
  for (const n of allNodes) {
    if (n.status === 'accepted' && !isIntentNode(n)) continue
    const nHeat = heatOf(n)
    const isMainOrHot = nHeat === 'hot' || isIntentNode(n) || mainRootIds.includes(n.id) || (n.parentId && byId.has(n.parentId))
    if (!isMainOrHot) continue
    for (const refId of [...(n.dependsOn ?? []), ...(n.relatesTo ?? [])]) {
      const target = byId.get(refId)
      if (!target || target.status !== 'accepted' || isIntentNode(target)) continue
      let entry = refAccMap.get(target.id)
      if (!entry) {
        const targetHeat = heatOf(target)
        entry = {
          id: target.id,
          title: target.title,
          heat: targetHeat,
          ...(splayedNodeIds.has(target.id) ? { splayed: true } : {}),
          ...(target.summary || target.reply ? { summary: clipText(target.summary || target.reply || '', 120) } : {}),
          evidence: target.evidence || '',
          refCount: refCountOf(target),
          referencedBy: [],
          referencedByDetails: [],
        }
        refAccMap.set(target.id, entry)
      }
      if (!entry.referencedBy.includes(n.id)) {
        entry.referencedBy.push(n.id)
        const note = resolveRelNote(n, target.id)
        entry.referencedByDetails.push({
          id: n.id,
          title: n.title,
          ...(isIntentNode(n) ? { kind: 'intent' } : {}),
          ...(note ? { note } : {}),
        })
      }
    }
  }
  const referencedAccepted = Array.from(refAccMap.values()).sort((a, b) => (b.refCount || 0) - (a.refCount || 0))

  // Light open pool projection (compact preview without full text/userQuote/source/path)
  const projectedOpen = (Array.isArray(snapshot.open) ? snapshot.open : []).map(projectOpenItemCompact)

  // Optional local focus neighborhood for write mutations or explicit focusId
  let focusNeighborhood
  const neighborhoodIds = changedNodeIds.length > 0
    ? changedNodeIds
    : Array.from(focusNodeIdSet)
  if (neighborhoodIds.length > 0) {
    focusNeighborhood = neighborhoodIds.slice(0, 8).map(id => {
      const n = byId.get(id)
      const parent = n.parentId ? byId.get(n.parentId) : null
      const directKids = childrenByParent.get(n.id) ?? []
      return {
        node: compactDebtNode(n, refCountOf(n), heatOf(n)),
        parent: parent ? { id: parent.id, title: parent.title, status: parent.status, heat: heatOf(parent) } : null,
        children: directKids.map(ch => ({ ...buildOneLineChild(ch, childrenByParent, descendantsById, refCountOf), heat: heatOf(ch) })),
      }
    })
  }

  return {
    schemaVersion: snapshot.schemaVersion,
    detail: 'horizon',
    workspaceId: snapshot.workspaceId,
    workspaceName: snapshot.workspaceName,
    workspacePath: snapshot.workspacePath,
    storagePath: snapshot.storagePath,
    initialized: Boolean(snapshot.initialized),
    revision: snapshot.revision,
    eventCount: snapshot.eventCount,
    counts: snapshot.counts,
    viewState,
    mainRootIds,
    foldedRootIds,
    visibleTree,
    archiveRoots,
    ruleRoots: compactRuleRoots,
    ...(archSignals.tensions.length > 0 ? { tensions: archSignals.tensions } : {}),
    ...(archSignals.liminalNodes.length > 0 ? { liminalNodes: archSignals.liminalNodes } : {}),
    ...(urgent.length > 0 ? { urgent } : {}),
    referencedAccepted,
    open: projectedOpen,
    ...(focusNeighborhood ? { focusNeighborhood } : {}),
    updatedAt: snapshot.updatedAt,
    drilldownHint: 'visibleTree[] and archiveRoots[] mirror the canvas fold state (.intent-tree/view.json). Use action="read" with nodeId (and optional depth=1..2) or ruleRootId to inspect any collapsed subtree without changing canvas view state.',
  }
}

/**
 * Project a full workspace snapshot into 'full' (lossless), 'tiered' (flat hot/cold), or 'horizon' (L0 roots + focus L1 + ruleRoots).
 * Does not mutate the input snapshot or on-disk snapshot.json.
 */
export function projectSnapshot(snapshot, rawDetail = 'full', opts = {}) {
  const detail = normalizeSnapshotDetail(rawDetail, 'full')
  if (!snapshot || typeof snapshot !== 'object') return snapshot
  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now()
  if (detail === 'full') {
    const allNodes = Array.isArray(snapshot.nodes) ? snapshot.nodes : []
    const { heatById, refCountById } = computeNodeHeatMap(allNodes, { nowMs })
    const projectedNodes = allNodes.map(n => ({
      ...n,
      refCount: typeof n.refCount === 'number' ? n.refCount : (refCountById.get(n.id) ?? 0),
      heat: heatById.get(n.id) ?? 'cold',
    }))
    const projectedArchived = (Array.isArray(snapshot.archivedNodes) ? snapshot.archivedNodes : []).map(n => ({
      ...n,
      heat: 'cold',
    }))
    return {
      ...snapshot,
      detail: 'full',
      nodes: projectedNodes,
      archivedNodes: projectedArchived,
    }
  }
  if (detail === 'horizon') {
    return buildHorizonProjection(snapshot, opts)
  }

  const allNodes = Array.isArray(snapshot.nodes) ? snapshot.nodes : []
  const { heatById, hotNodeIds, refCountById } = computeNodeHeatMap(allNodes, { nowMs })

  let compactedAcceptedCount = 0
  const projectedNodes = allNodes.map(n => {
    const refCount = typeof n.refCount === 'number' ? n.refCount : (refCountById.get(n.id) ?? 0)
    const heat = heatById.get(n.id) ?? 'cold'
    if (hotNodeIds.has(n.id)) {
      return { ...n, refCount, heat }
    }
    if (n.status === 'accepted') {
      compactedAcceptedCount += 1
      return compactAcceptedNode(n, refCount, heat)
    }
    if (n.status === 'debt') {
      return compactDebtNode(n, refCount, heat)
    }
    return { ...n, refCount, heat }
  })

  const projectedArchivedNodes = (Array.isArray(snapshot.archivedNodes) ? snapshot.archivedNodes : []).map(n => ({
    id: n.id,
    title: n.title,
    heat: 'cold',
    archivedReason: n.archivedReason ?? null,
    archivedAt: n.archivedAt ?? null,
    compact: true,
  }))

  const projectedOpen = (Array.isArray(snapshot.open) ? snapshot.open : []).map(projectOpenItemCompact)

  const projectedDecisions = (Array.isArray(snapshot.decisions) ? snapshot.decisions : [])
    .filter(d => hotNodeIds.has(d.nodeId))
  const projectedInspections = (Array.isArray(snapshot.inspections) ? snapshot.inspections : [])
    .filter(i => i.status === 'pending' || hotNodeIds.has(i.nodeId))

  const compactRuleRoots = Array.isArray(snapshot.ruleRoots)
    ? snapshot.ruleRoots.filter(r => r.enabled && (r.totalNodes > 0 || !r.builtin)).map(r => buildCompactRuleRootSummary(r))
    : undefined

  return {
    ...snapshot,
    detail: 'tiered',
    hotNodeCount: hotNodeIds.size,
    compactedAcceptedCount,
    ...(compactRuleRoots ? { ruleRoots: compactRuleRoots } : {}),
    nodes: projectedNodes,
    archivedNodes: projectedArchivedNodes,
    open: projectedOpen,
    decisions: projectedDecisions,
    inspections: projectedInspections,
  }
}

/**
 * Build a full-detail read entry for a target node with ancestors, backlinks, referencedAccepted, and optional depth subtree drilldown.
 */
export function buildNodeReadEntry(snapshot, nodeId, opts = {}) {
  const cleanId = String(nodeId ?? '').trim()
  const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const archivedNodes = Array.isArray(snapshot?.archivedNodes) ? snapshot.archivedNodes : []
  const activeById = new Map(activeNodes.map(n => [n.id, n]))
  const archivedById = new Map(archivedNodes.map(n => [n.id, n]))
  const node = activeById.get(cleanId) ?? archivedById.get(cleanId) ?? null
  if (!node) return null

  const lookupNode = (id) => activeById.get(id) ?? archivedById.get(id) ?? null

  // 1. Ancestors: ordered from top-level root down to direct parent
  const ancestors = []
  const visitedAncestors = new Set([node.id])
  let cursorId = node.parentId ?? null
  while (cursorId && !visitedAncestors.has(cursorId)) {
    visitedAncestors.add(cursorId)
    const anc = lookupNode(cursorId)
    if (!anc) break
    ancestors.push({
      id: anc.id,
      title: anc.title,
      status: anc.status,
    })
    cursorId = anc.parentId ?? null
  }
  ancestors.reverse()

  // 2. Backlinks: other active (non-archived, including accepted) nodes referencing this node
  const backlinks = []
  for (const other of activeNodes) {
    if (other.id === node.id) continue
    if (Array.isArray(other.dependsOn) && other.dependsOn.includes(node.id)) {
      backlinks.push({
        id: other.id,
        title: other.title,
        status: other.status,
        edgeKind: 'depends_on',
      })
    }
    if (Array.isArray(other.relatesTo) && other.relatesTo.includes(node.id)) {
      const note = (other.relationNotes && other.relationNotes[node.id]) || (node.relationNotes && node.relationNotes[other.id]) || ''
      backlinks.push({
        id: other.id,
        title: other.title,
        ...(isIntentNode(other) ? { kind: 'intent' } : {}),
        status: other.status,
        edgeKind: 'relates_to',
        ...(note ? { note } : {}),
      })
    }
  }

  // 3. Referenced accepted foundation nodes (via dependsOn or relatesTo)
  const referencedAccepted = []
  const seenAccepted = new Set()
  for (const refId of [...(node.dependsOn ?? []), ...(node.relatesTo ?? [])]) {
    if (!refId || refId === node.id || seenAccepted.has(refId)) continue
    const target = activeById.get(refId)
    if (!target || target.status !== 'accepted' || isIntentNode(target)) continue
    seenAccepted.add(refId)
    const note = (node.relationNotes && node.relationNotes[target.id]) || (target.relationNotes && target.relationNotes[node.id]) || ''
    referencedAccepted.push({
      id: target.id,
      title: target.title,
      userQuote: target.userQuote || '',
      summary: target.summary || '',
      reply: target.reply || '',
      evidence: target.evidence || '',
      updatedAt: target.updatedAt,
      ...(note ? { note } : {}),
    })
  }

  // 3b. Related non-accepted peers (with optional note)
  const relatedPeers = []
  for (const relId of node.relatesTo ?? []) {
    if (!relId || relId === node.id) continue
    const target = activeById.get(relId)
    if (!target || (target.status === 'accepted' && !isIntentNode(target))) continue
    const note = (node.relationNotes && node.relationNotes[target.id]) || (target.relationNotes && target.relationNotes[node.id]) || ''
    relatedPeers.push({
      id: target.id,
      title: target.title,
      ...(isIntentNode(target) ? { kind: 'intent' } : {}),
      status: target.status,
      ...(note ? { note } : {}),
    })
  }

  const depth = Math.max(0, Math.min(3, Number.isInteger(opts.depth) ? opts.depth : (Number(opts.depth) || 0)))
  const includeCompletedChildren = Boolean(opts.includeCompletedChildren)
  const entry = {
    node,
    ancestors,
    backlinks,
    referencedAccepted,
    ...(relatedPeers.length > 0 ? { relatedPeers } : {}),
  }

  if (depth >= 1 && activeById.has(node.id)) {
    const { childrenByParent, descendantsById } = buildHierarchyMaps(activeNodes)
    const refCountOf = (n) => (typeof n.refCount === 'number' ? n.refCount : 0)
    const buildChildrenTree = (parentId, remainingDepth) => {
      const directKids = childrenByParent.get(parentId) ?? []
      return directKids.map(ch => {
        const row = buildOneLineChild(ch, childrenByParent, descendantsById, refCountOf)
        if (ch.summary) row.summary = clipText(ch.summary, 140)
        if (remainingDepth > 1) {
          const chStats = summarizeChildStats(ch, childrenByParent, descendantsById)
          if (chStats.direct > 0 && (!chStats.allChildrenAccepted || includeCompletedChildren)) {
            row.children = buildChildrenTree(ch.id, remainingDepth - 1)
          }
        }
        return row
      })
    }
    entry.childStats = summarizeChildStats(node, childrenByParent, descendantsById)
    entry.children = buildChildrenTree(node.id, depth)
  }

  return entry
}

/**
 * Read a full uncompressed open inspiration item by ID (with optional anchor node summary).
 */
export function buildOpenReadEntry(snapshot, openId) {
  const cleanId = String(openId ?? '').trim()
  if (!cleanId) return null
  const openList = Array.isArray(snapshot?.open) ? snapshot.open : []
  const item = openList.find(o => o && o.id === cleanId) || null
  if (!item) return null

  const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const anchorNode = item.anchorNodeId
    ? activeNodes.find(n => n && n.id === item.anchorNodeId) || null
    : null

  return {
    open: {
      id: item.id,
      title: item.title,
      text: item.text || '',
      userQuote: item.userQuote || '',
      ...(item.originSession ? { originSession: item.originSession } : {}),
      ...(item.originAnchor ? { originAnchor: item.originAnchor } : {}),
      ...(item.userQuoteAnchor ? { userQuoteAnchor: item.userQuoteAnchor } : {}),
      anchorNodeId: item.anchorNodeId ?? null,
      promotedNodeId: item.promotedNodeId ?? null,
      source: item.source || 'ledger',
      path: item.path ?? null,
      icon: item.icon || 'iceFire',
      createdAt: item.createdAt ?? null,
    },
    ...(anchorNode
      ? {
          anchorNode: {
            id: anchorNode.id,
            title: anchorNode.title,
            status: anchorNode.status,
            heat: anchorNode.heat ?? 'cold',
          },
        }
      : {}),
  }
}

/**
 * Expand a rule root by ID to inspect all matched trees/nodes with concise summaries.
 */
export function buildRuleRootReadEntry(snapshot, ruleRootId) {
  const cleanId = String(ruleRootId ?? '').trim()
  if (!cleanId) return null
  const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
  const byId = new Map(activeNodes.map(n => [n.id, n]))
  const rules = Array.isArray(snapshot?.ruleRoots)
    ? snapshot.ruleRoots
    : evaluateRuleRoots(activeNodes, snapshot?.ruleRootDefs).ruleRoots
  const rule = rules.find(r => r.id === cleanId)
  if (!rule) return null

  return {
    id: rule.id,
    title: rule.title,
    description: rule.description || '',
    builtin: Boolean(rule.builtin),
    enabled: rule.enabled !== false,
    scope: rule.scope,
    foldFromMain: Boolean(rule.foldFromMain),
    match: rule.match,
    totalTrees: rule.totalTrees ?? 0,
    totalNodes: rule.totalNodes ?? 0,
    items: (rule.items ?? []).map(it => {
      const full = byId.get(it.id)
      return {
        ...it,
        summary: full ? clipText(full.summary || '', 180) : '',
        evidence: full?.evidence || it.evidence || '',
        reply: full ? clipText(full.reply || '', 160) : '',
      }
    }),
  }
}

function writeHorizonSnapshot(meta, snapshot, viewState = null) {
  try {
    const resolvedView = viewState || loadWorkspaceViewState(meta.workspacePath, {
      dshHome: meta.isGlobal ? path.dirname(meta.intentTreeDir) : undefined,
    })
    const horizon = projectSnapshot(snapshot, 'horizon', { viewState: resolvedView })
    atomicWriteJson(meta.horizonFile, horizon)
  } catch {}
}

export function loadWorkspaceSnapshot(workspacePath, opts = {}) {
  const createIfMissing = opts?.createIfMissing === true
  const meta = ensureWorkspaceLedger(workspacePath, { ...opts, createIfMissing })
  if (!meta.existsOnDisk && !createIfMissing) {
    const state = replayEvents(meta, [], opts)
    return buildSnapshot(state)
  }
  const events = readEvents(meta.eventsFile)
  const state = replayEvents(meta, events, opts)
  const snapshot = buildSnapshot(state)
  // Auto-rebuild snapshot.json if missing or out of sync with event log
  let needsWrite = !fs.existsSync(meta.snapshotFile)
  if (!needsWrite) {
    try {
      const existing = JSON.parse(fs.readFileSync(meta.snapshotFile, 'utf8'))
      if (existing?.revision !== snapshot.revision || existing?.schemaVersion !== SCHEMA_VERSION) {
        needsWrite = true
      }
    } catch {
      needsWrite = true
    }
  }
  if (needsWrite) {
    try {
      atomicWriteJson(meta.snapshotFile, snapshot)
    } catch {}
  }
  // Keep compact human-agent isomorphic horizon.json in sync alongside snapshot.json
  let needsHorizon = needsWrite || !fs.existsSync(meta.horizonFile)
  if (!needsHorizon) {
    try {
      const existingH = JSON.parse(fs.readFileSync(meta.horizonFile, 'utf8'))
      if (existingH?.revision !== snapshot.revision || existingH?.schemaVersion !== SCHEMA_VERSION) {
        needsHorizon = true
      }
    } catch {
      needsHorizon = true
    }
  }
  if (needsHorizon) {
    writeHorizonSnapshot(meta, snapshot)
  }
  return snapshot
}

/**
 * Execute an atomic, locked, optimistic-concurrency guarded mutation on the workspace ledger.
 */
export async function mutateWorkspaceLedger(workspacePath, options, mutator) {
  const meta = ensureWorkspaceLedger(workspacePath, { dshHome: options?.dshHome, ctx: options?.ctx, createIfMissing: true })
  const replayOpts = { dshHome: options?.dshHome, ctx: options?.ctx }
  return withFileLock(meta.lockFile, async () => {
    const { events, tornLine, needsNewline } = readEventsWithRecovery(meta.eventsFile)
    const state = replayEvents(meta, events, replayOpts)

    const idempotencyKey = options?.idempotencyKey ? String(options.idempotencyKey).trim() : ''
    if (idempotencyKey && state.idempotencyResults.has(idempotencyKey)) {
      const prev = state.idempotencyResults.get(idempotencyKey)
      const snapshot = buildSnapshot(state)
      return {
        idempotent: true,
        revision: snapshot.revision,
        result: prev.resultSummary,
        snapshot,
      }
    }

    if (options?.expectedRevision !== undefined && options?.expectedRevision !== null && options?.expectedRevision !== '') {
      const expected = Number(options.expectedRevision)
      if (!Number.isInteger(expected) || expected !== state.revision) {
        throw new IntentTreeError(
          'STALE_REVISION',
          `账本版本已变更（当前 rev ${state.revision}，提交预期 rev ${options.expectedRevision}），请刷新后再试`,
          {
            currentRevision: state.revision,
            expectedRevision: expected,
          },
        )
      }
    }

    const planned = await mutator(state, meta)
    const eventsToAppend = Array.isArray(planned.events) ? planned.events : [planned.event].filter(Boolean)
    let currentRev = state.revision

    if (eventsToAppend.length > 0) {
      if (tornLine) {
        const warnMsg = `[dsh-workspace-intent-tree] Truncating torn trailing ledger line ${tornLine.line} in ${meta.eventsFile} (${tornLine.message}): ${tornLine.rawPreview}`
        if (options?.ctx?.logger?.warn) {
          options.ctx.logger.warn(warnMsg)
        } else {
          console.warn(warnMsg)
        }
        fs.truncateSync(meta.eventsFile, tornLine.byteStart)
      } else if (needsNewline) {
        fs.appendFileSync(meta.eventsFile, '\n', 'utf8')
      }
    }

    for (let i = 0; i < eventsToAppend.length; i++) {
      currentRev += 1
      const normalizedSourceAnchor = normalizeSessionAnchor(options?.sourceAnchor)
      const ev = {
        eventId: makeShortId('E'),
        revision: currentRev,
        timestamp: nowIso(),
        actor: options?.actor || 'user',
        ...(options?.actorRole ? { actorRole: options.actorRole } : {}),
        ...(normalizedSourceAnchor ? { sourceAnchor: normalizedSourceAnchor } : {}),
        ...(i === 0 && idempotencyKey ? { idempotencyKey } : {}),
        ...(i === eventsToAppend.length - 1 && planned.resultSummary ? { resultSummary: planned.resultSummary } : {}),
        ...eventsToAppend[i],
      }
      appendEvent(meta.eventsFile, ev)
      events.push(ev)
    }

    const nextState = replayEvents(meta, events, replayOpts)
    const snapshot = buildSnapshot(nextState)
    atomicWriteJson(meta.snapshotFile, snapshot)
    writeHorizonSnapshot(meta, snapshot)

    return {
      idempotent: false,
      revision: snapshot.revision,
      result: planned.resultSummary ?? null,
      snapshot,
    }
  })
}

export function assertExpectedEpoch(node, expectedEpoch) {
  if (expectedEpoch === undefined || expectedEpoch === null || expectedEpoch === '') return
  const expected = Number(expectedEpoch)
  if (!Number.isInteger(expected) || expected !== node.epoch) {
    throw new IntentTreeError(
      'STALE_EPOCH',
      `节点「${node.title}」代次已变更（当前 epoch ${node.epoch}，预期 ${expectedEpoch}），请刷新后再试`,
      { nodeId: node.id, currentEpoch: node.epoch, expectedEpoch: expected },
    )
  }
}

export function assertNodeExists(state, id) {
  const cleanId = String(id ?? '').trim()
  if (!cleanId) throw new IntentTreeError('INVALID_INPUT', 'node id is required')
  const node = state.nodesById.get(cleanId)
  if (!node) throw new IntentTreeError('UNKNOWN_NODE', `Node "${cleanId}" not found in this workspace`)
  return node
}

export function validateCreatePayload(state, args) {
  const id = args.id ? String(args.id).trim() : makeShortId('N')
  if (state.nodesById.has(id)) {
    throw new IntentTreeError('INVALID_INPUT', `Node ID "${id}" already exists`)
  }
  const title = normalizeText(args.title, { maxLen: 40, field: 'title', required: true })
  const summary = normalizeText(args.summary ?? '', { maxLen: 400, field: 'summary' })
  const userQuote = normalizeText(args.userQuote ?? args.quote ?? '', { maxLen: 300, field: 'userQuote' })
  const parentId = validateParent(state.nodesById, id, args.parentId)
  const belongsTo = args.belongsTo !== undefined ? validateParent(state.nodesById, id, args.belongsTo) : parentId
  const depOpts = { workspacePath: state.meta?.workspacePath || null }
  const dependsOn = args.dependsOn ? validateDependsOn(state.nodesById, id, args.dependsOn, depOpts) : []
  const parsedRelates = args.relatesTo
    ? parseRelatesToInput(state.nodesById, id, args.relatesTo, args.relationNotes, depOpts)
    : { relatesTo: [], relationNotes: {} }
  const relatesTo = parsedRelates.relatesTo
  const relationNotes = parsedRelates.relationNotes
  const originSession = args.originSession !== undefined && args.originSession !== null && String(args.originSession).trim()
    ? normalizeText(args.originSession, { maxLen: 120 })
    : null
  const originAnchor = normalizeSessionAnchor(args.originAnchor)
  const userQuoteAnchor = normalizeSessionAnchor(args.userQuoteAnchor)
  const mergedQuotes = Array.isArray(args.mergedQuotes)
    ? args.mergedQuotes.map(q => (typeof q === 'string' ? q.trim() : '')).filter(Boolean)
    : []
  const mergedQuoteLinks = normalizeQuoteLinks(
    Array.isArray(args.mergedQuoteLinks) ? args.mergedQuoteLinks : mergedQuotes,
  )
  const kind = normalizeNodeKind(args.kind, 'task')
  const decisionOnly = Boolean(args.decisionOnly || kind === 'decision')
  const defaultStatus = kind === 'intent' ? 'running' : 'debt'
  const status = normalizeNodeStatus(args.status, defaultStatus)
  const rawQuestion = args.decisionQuestion !== undefined
    ? args.decisionQuestion
    : (args.question !== undefined ? args.question : (args.needsDecision !== undefined ? args.needsDecision : ''))
  const decisionQuestion = rawQuestion ? normalizeText(rawQuestion, { maxLen: 240, field: 'decisionQuestion' }) : ''
  const decisionOptions = normalizeDecisionOptions(args.decisionOptions)
  const needsDecision = status === 'needs_decision'
    ? (decisionQuestion || normalizeText(summary || title, { maxLen: 240 }) || title)
    : (args.needsDecision ? normalizeText(args.needsDecision, { maxLen: 240 }) : null)

  return {
    id,
    title,
    summary,
    userQuote,
    parentId,
    belongsTo,
    dependsOn,
    relatesTo,
    ...(Object.keys(relationNotes).length > 0 ? { relationNotes } : {}),
    originSession,
    originAnchor,
    userQuoteAnchor,
    ...(mergedQuotes.length > 0 ? { mergedQuotes } : {}),
    ...(mergedQuoteLinks.length > 0 ? { mergedQuoteLinks } : {}),
    externalRef: args.externalRef ? normalizeText(args.externalRef, { maxLen: 160 }) : null,
    guildTicketId: args.guildTicketId ? normalizeText(args.guildTicketId, { maxLen: 80 }) : null,
    kind,
    decisionOnly,
    status,
    icon: args.icon ? String(args.icon).trim() : 'spark',
    holder: args.holder ? String(args.holder).trim() : null,
    holderLabel: args.holderLabel ? normalizeText(args.holderLabel, { maxLen: 60 }) : '',
    needsDecision,
    decisionQuestion,
    decisionOptions,
    correctionOld: args.correctionOld ? normalizeText(args.correctionOld, { maxLen: 240 }) : '',
    correctionNew: args.correctionNew ? normalizeText(args.correctionNew, { maxLen: 240 }) : '',
    pinned: Boolean(args.pinned),
    restricted: Boolean(args.restricted),
    restrictionApproved: Boolean(args.restrictionApproved),
  }
}

function isPathInside(parentDir, childPath) {
  const rel = path.relative(parentDir, childPath)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

function isBinaryEvidenceExt(filePath) {
  return /\.(png|jpe?g|webp|gif|bmp|ico|pdf|mp4|webm|ogg|mp3|wav)$/i.test(filePath)
}

function stripLineAnchor(raw) {
  let clean = String(raw ?? '').trim().replace(/^['"`(]+|['"`),;]+$/g, '')
  if (!clean) return ''
  // Strip markdown anchor #L12-L34 or file:line:col suffix
  clean = clean.replace(/#L\d+(?:-L?\d+)?$/i, '')
  clean = clean.replace(/:\d+(?::\d+)?$/, '')
  return clean.trim()
}

function normalizeExtraEvidenceRoots(baseDir, extraRoots = []) {
  const out = []
  const seen = new Set()
  const addRoot = (raw) => {
    if (!raw || typeof raw !== 'string') return
    const trimmed = raw.trim()
    if (!trimmed || isGlobalWorkspaceId(trimmed)) return
    try {
      const resolved = path.resolve(trimmed)
      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return
      const real = fs.realpathSync(resolved)
      // Never allow filesystem root (e.g. "/") as an evidence sandbox root
      if (path.dirname(real) === real) return
      if (real === baseDir || seen.has(real)) return
      seen.add(real)
      out.push(real)
    } catch {}
  }
  for (const item of Array.isArray(extraRoots) ? extraRoots : [extraRoots]) {
    addRoot(item)
  }
  return out
}

function getAllowedEvidenceRoots(meta, extraRoots = []) {
  const baseDir = meta.baseDir || meta.workspacePath
  const roots = [baseDir]
  for (const extra of normalizeExtraEvidenceRoots(baseDir, extraRoots)) {
    roots.push(extra)
  }
  try {
    roots.push(fs.realpathSync(os.tmpdir()))
  } catch {
    roots.push(path.resolve(os.tmpdir()))
  }
  const brainDir = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain')
  if (fs.existsSync(brainDir)) {
    try { roots.push(fs.realpathSync(brainDir)) } catch { roots.push(brainDir) }
  }
  return roots
}

export function resolveVerifiedFileEvidence(meta, rawCandidate, opts = {}) {
  const candidate = stripLineAnchor(rawCandidate)
  if (!candidate || candidate.includes('\n')) return null
  const baseDir = meta.baseDir || meta.workspacePath
  const extraRoots = normalizeExtraEvidenceRoots(baseDir, opts?.extraRoots ?? opts?.originCwd ?? [])

  let absPath = null
  if (path.isAbsolute(candidate)) {
    const resolved = path.resolve(candidate)
    if (!fs.existsSync(resolved)) return null
    let realPath
    try { realPath = fs.realpathSync(resolved) } catch { return null }
    const allowedRoots = getAllowedEvidenceRoots(meta, extraRoots)
    const inAllowed = allowedRoots.some(root => realPath === root || isPathInside(root, realPath))
    if (!inAllowed) return null
    absPath = realPath
  } else {
    const searchRoots = [baseDir, ...extraRoots]
    for (const root of searchRoots) {
      const resolved = path.resolve(root, candidate)
      if (!isPathInside(root, resolved)) continue
      if (!fs.existsSync(resolved)) continue
      let realPath
      try { realPath = fs.realpathSync(resolved) } catch { continue }
      if (!isPathInside(root, realPath)) continue
      absPath = realPath
      break
    }
    if (!absPath) return null
  }

  let stat
  try { stat = fs.statSync(absPath) } catch { return null }
  if (!stat.isFile() || stat.size <= 0) return null

  if (!isBinaryEvidenceExt(absPath)) {
    try {
      const sample = fs.readFileSync(absPath, 'utf8')
      if (!sample.trim()) return null
    } catch {
      return null
    }
  }

  return isPathInside(baseDir, absPath)
    ? path.relative(baseDir, absPath)
    : absPath
}

export function verifyInspectionReportFile(meta, rawReportPath, opts = {}) {
  const candidate = String(rawReportPath ?? '').trim()
  if (!candidate || candidate.includes('\n')) {
    throw new IntentTreeError(
      'INSPECTION_REPORT_MISSING',
      'complete_inspect(completed) requires a valid non-empty reportPath on disk',
      { reportPath: rawReportPath ?? null },
    )
  }
  const baseDir = meta.baseDir || meta.workspacePath
  const extraRoots = normalizeExtraEvidenceRoots(baseDir, opts?.extraRoots ?? opts?.originCwd ?? [])
  const allowedRoots = [baseDir, ...extraRoots]

  let resolved = null
  if (path.isAbsolute(candidate)) {
    const absCandidate = path.resolve(candidate)
    if (!fs.existsSync(absCandidate)) {
      throw new IntentTreeError(
        'INSPECTION_REPORT_MISSING',
        `督察报告文件在磁盘上不存在，禁止推进为 completed：${candidate}`,
        { reportPath: candidate },
      )
    }
    const realCandidate = fs.realpathSync(absCandidate)
    if (!allowedRoots.some(root => isPathInside(root, realCandidate))) {
      throw new IntentTreeError(
        'INSPECTION_REPORT_MISSING',
        `督察报告路径必须位于目标工作区或调用会话工作区内：${candidate}`,
        { reportPath: candidate },
      )
    }
    resolved = realCandidate
  } else {
    let matchedRoot = null
    for (const root of allowedRoots) {
      const trial = path.resolve(root, candidate)
      if (!isPathInside(root, trial)) continue
      if (fs.existsSync(trial)) {
        matchedRoot = root
        resolved = trial
        break
      }
      if (!resolved) {
        matchedRoot = root
        resolved = trial
      }
    }
    if (!matchedRoot || !resolved) {
      throw new IntentTreeError(
        'INSPECTION_REPORT_MISSING',
        `督察报告路径必须位于目标工作区或调用会话工作区内：${candidate}`,
        { reportPath: candidate },
      )
    }
    if (!fs.existsSync(resolved)) {
      throw new IntentTreeError(
        'INSPECTION_REPORT_MISSING',
        `督察报告文件在磁盘上不存在，禁止推进为 completed：${candidate}`,
        { reportPath: candidate },
      )
    }
  }

  const realPath = fs.realpathSync(resolved)
  if (!allowedRoots.some(root => isPathInside(root, realPath))) {
    throw new IntentTreeError(
      'INSPECTION_REPORT_MISSING',
      `督察报告符号链接越界工作区：${candidate}`,
      { reportPath: candidate },
    )
  }
  const stat = fs.statSync(realPath)
  if (!stat.isFile() || stat.size <= 0) {
    throw new IntentTreeError(
      'INSPECTION_REPORT_MISSING',
      `督察报告文件为空或不是常规文件，禁止推进为 completed：${candidate}`,
      { reportPath: candidate },
    )
  }
  const text = fs.readFileSync(realPath, 'utf8')
  if (!text.trim()) {
    throw new IntentTreeError(
      'INSPECTION_REPORT_MISSING',
      `督察报告内容为空白，禁止推进为 completed：${candidate}`,
      { reportPath: candidate },
    )
  }

  return {
    absPath: realPath,
    relPath: isPathInside(baseDir, realPath) ? path.relative(baseDir, realPath) : realPath,
    size: stat.size,
  }
}

export function verifyFinishEvidence(state, node, args, meta) {
  const verified = []
  const extraRoots = normalizeExtraEvidenceRoots(
    meta.baseDir || meta.workspacePath,
    [args.originCwd, args.cwd].filter(Boolean),
  )

  // 1. Check explicit inspectionId or INSP-... token inside evidence
  const inspectionIds = new Set()
  if (args.inspectionId && String(args.inspectionId).trim()) {
    inspectionIds.add(String(args.inspectionId).trim())
  }
  const rawEvidenceText = String(args.evidence ?? '')
  for (const m of rawEvidenceText.matchAll(/\b(INSP-[a-zA-Z0-9_-]+)\b/g)) {
    inspectionIds.add(m[1])
  }

  for (const inspId of inspectionIds) {
    const insp = state.inspectionsById?.get(inspId)
      ?? (node.inspections ?? []).find(i => i.id === inspId)
    if (!insp || insp.nodeId !== node.id || insp.status !== 'completed' || !insp.reportPath) {
      continue
    }
    try {
      const checked = verifyInspectionReportFile(meta, insp.reportPath, { extraRoots })
      verified.push({ kind: 'inspection', inspectionId: insp.id, reportPath: checked.relPath })
    } catch {}
  }

  // 2. Check concrete file paths in evidence / evidencePaths / handoffPath / node.handoffPath
  const pathCandidates = []
  if (Array.isArray(args.evidencePaths)) {
    for (const p of args.evidencePaths) {
      if (typeof p === 'string' && p.trim()) pathCandidates.push(p.trim())
    }
  }
  if (rawEvidenceText.trim()) {
    for (const seg of rawEvidenceText.split(/[\n,;]+/)) {
      const trimmed = seg.trim()
      if (!trimmed) continue
      pathCandidates.push(trimmed)
      // Also inspect individual whitespace tokens so phrases like "see reports/a.md" still resolve real files
      for (const tok of trimmed.split(/\s+/)) {
        if (tok && tok !== trimmed) pathCandidates.push(tok)
      }
    }
  }
  const explicitHandoff = args.handoffPath ?? args.path ?? ''
  if (String(explicitHandoff).trim()) {
    pathCandidates.push(String(explicitHandoff).trim())
  }
  if (node.handoffPath && String(node.handoffPath).trim()) {
    pathCandidates.push(String(node.handoffPath).trim())
  }

  const seenPaths = new Set()
  for (const cand of pathCandidates) {
    const resolved = resolveVerifiedFileEvidence(meta, cand, { extraRoots })
    if (resolved && !seenPaths.has(resolved)) {
      seenPaths.add(resolved)
      verified.push({ kind: 'file', path: resolved })
    }
  }

  if (verified.length === 0) {
    throw new IntentTreeError(
      'EVIDENCE_REQUIRED',
      `节点「${node.title}」验收完工（finish）必须提供至少一条真实可定位的外部证据（目标工作区或调用会话工作区内已存在且非空的文件/截图/测试输出路径，或关联一条已 completed 的独立督察单 inspectionId），拒绝空证据或纯口头结论`,
      {
        nodeId: node.id,
        providedEvidence: rawEvidenceText || null,
        providedInspectionId: args.inspectionId || null,
      },
    )
  }

  return verified
}

export function validateFinishInvariants(state, node, args, meta = state.meta) {
  const actor = String(args.actor || '').trim()
  const actorRole = args.actorRole || 'agent'
  const isBoss = actorRole === 'boss' || actorRole === 'user'

  // Invariant 1: Only current holder (or boss/user) may finish when a holder is assigned
  if (node.holder && !isBoss && actor && node.holder !== actor) {
    throw new IntentTreeError(
      'NOT_HOLDER',
      `节点「${node.title}」当前持票人为 ${node.holder}，不允许 ${actor} 代为交卷`,
      { nodeId: node.id, holder: node.holder, actor },
    )
  }

  const reply = normalizeText(args.reply ?? '', { maxLen: 500 })
  const evidence = normalizeText(args.evidence ?? '', { maxLen: 300 })
  const handoffPath = args.handoffPath ?? args.path ? normalizeText(args.handoffPath ?? args.path, { maxLen: 240 }) : ''
  const inspectionId = args.inspectionId ? String(args.inspectionId).trim() : ''
  if (!isBoss && !reply && !evidence && !handoffPath && !inspectionId && !Array.isArray(args.evidencePaths)) {
    throw new IntentTreeError('EVIDENCE_REQUIRED', 'finish requires verifiable external evidence (existing file path or completed inspectionId)')
  }

  // Invariant 2: Unfinished direct children or unmet hard dependsOn reject finish(accepted)
  const unfinishedChildren = Array.from(state.nodesById.values())
    .filter(c => c.parentId === node.id && !c.archivedReason && c.status !== 'accepted')
    .map(c => c.id)
  if (unfinishedChildren.length > 0) {
    throw new IntentTreeError(
      'UNFINISHED_CHILDREN',
      `节点「${node.title}」仍有未完工子项（${unfinishedChildren.join(', ')}），拒绝标为已验收`,
      { nodeId: node.id, unfinishedChildren },
    )
  }

  const unmetDeps = []
  const unmetCrossDependencies = []
  const crossDepCache = new Map()
  const resolvedDshHome = args.dshHome ?? (meta?.isGlobal ? path.dirname(meta.intentTreeDir) : undefined)
  for (const depId of node.dependsOn ?? []) {
    if (isCrossWorkspaceRef(depId)) {
      const check = resolveCrossWorkspaceDepStatus(depId, {
        dshHome: resolvedDshHome,
        ctx: args.ctx,
        cache: crossDepCache,
      })
      if (!check.satisfied) {
        unmetDeps.push(`${depId} (${check.status})`)
        unmetCrossDependencies.push({
          ref: depId,
          workspace: check.workspace,
          nodeId: check.nodeId,
          status: check.status,
          ...(check.title ? { title: check.title } : {}),
          ...(check.reason ? { reason: check.reason } : {}),
        })
      }
    } else {
      const dep = state.nodesById.get(depId)
      if (dep && !isDependencySatisfied(dep, node)) {
        unmetDeps.push(depId)
      }
    }
  }
  if (unmetDeps.length > 0) {
    throw new IntentTreeError(
      'DEPENDENCY_UNMET',
      `节点「${node.title}」前置依赖尚未验收（${unmetDeps.join(', ')}），拒绝标为已验收`,
      {
        nodeId: node.id,
        unmetDeps,
        ...(unmetCrossDependencies.length > 0 ? { unmetCrossDependencies } : {}),
      },
    )
  }

  // Invariant 3: Unresolved needs_decision, [UNCLOSED], or unapproved restrictions reject finish(accepted)
  if (node.status === 'needs_decision' || (node.needsDecision && !node.latestDecision)) {
    throw new IntentTreeError(
      'UNRESOLVED_DECISION',
      `节点「${node.title}」存在未裁决的老板拍板项，拒绝标为已验收`,
      { nodeId: node.id },
    )
  }

  if (/\[UNCLOSED\]/i.test(reply) || /\[UNCLOSED\]/i.test(evidence)) {
    throw new IntentTreeError(
      'UNRESOLVED_DECISION',
      `交卷内容包含 [UNCLOSED] 未闭合项，请先上传拍板而不要宣告完成`,
      { nodeId: node.id },
    )
  }

  const hasUnauthorizedRestrictions = Boolean(args.hasUnauthorizedRestrictions) || (node.restricted && !node.restrictionApproved)
  if (hasUnauthorizedRestrictions && !isBoss) {
    throw new IntentTreeError(
      'UNDECLARED_RESTRICTIONS',
      `节点「${node.title}」包含未经老板授权的限制/特判，请先上传拍板`,
      { nodeId: node.id },
    )
  }

  // Invariant 4: External verifiable evidence check for agents (boss/user direct acceptance is exempt)
  const hasExplicitEvidenceInput = Boolean(
    evidence || handoffPath || inspectionId || (Array.isArray(args.evidencePaths) && args.evidencePaths.length > 0),
  )
  let verifiedEvidence = []
  let normalizedEvidence = evidence
  if (!isBoss) {
    verifiedEvidence = verifyFinishEvidence(state, node, args, meta)
    normalizedEvidence = evidence
      || (verifiedEvidence[0]?.kind === 'inspection'
        ? `${verifiedEvidence[0].inspectionId} (${verifiedEvidence[0].reportPath})`
        : verifiedEvidence[0]?.path || '')
  } else if (hasExplicitEvidenceInput || node.handoffPath) {
    try {
      verifiedEvidence = verifyFinishEvidence(state, node, args, meta)
      normalizedEvidence = evidence
        || (verifiedEvidence[0]?.kind === 'inspection'
          ? `${verifiedEvidence[0].inspectionId} (${verifiedEvidence[0].reportPath})`
          : verifiedEvidence[0]?.path || '')
    } catch {
      verifiedEvidence = []
    }
  }

  return {
    reply: reply || (isBoss ? '已确认完工' : ''),
    evidence: normalizedEvidence,
    handoffPath,
    verifiedEvidence,
  }
}

export function validateDecidePermission(args) {
  const role = String(args.actorRole || 'agent').toLowerCase()
  if (role !== 'user' && role !== 'boss') {
    throw new IntentTreeError(
      'FORBIDDEN_DECIDE',
      '拍板裁决（decide）仅限老板在 Web UI 或显式用户身份下执行，AI 不得代老板拍板',
    )
  }
  if (args.optionId !== undefined && args.optionId !== null && String(args.optionId).trim() !== '') {
    return 'option'
  }
  const action = String(args.choice || args.decideAction || args.decisionAction || 'custom').trim()
  if (!DECIDE_ACTION_SET.has(action)) {
    throw new IntentTreeError('INVALID_INPUT', `Unsupported decide choice/action "${action}"`)
  }
  return action
}

export function validateInspectPermission(node, args) {
  const inspector = normalizeText(args.inspector || 'inspector-cat', { maxLen: 80, field: 'inspector', required: true })
  const requestedBy = normalizeText(args.actor || 'user', { maxLen: 80 })
  // Prohibit self-inspection: inspector cannot be the node's own holder or the requesting worker/lead
  if (node.holder && inspector === node.holder) {
    throw new IntentTreeError(
      'FORBIDDEN_SELF_INSPECT',
      `督察猫必须独立只读：禁止节点持票人「${node.holder}」自审`,
      { nodeId: node.id, inspector, holder: node.holder },
    )
  }
  if (args.actorRole === 'agent' && requestedBy && inspector === requestedBy) {
    throw new IntentTreeError(
      'FORBIDDEN_SELF_INSPECT',
      `督察猫必须独立只读：禁止主控或执行者「${requestedBy}」兼任自己的 inspector`,
      { nodeId: node.id, inspector, requestedBy },
    )
  }
  return { inspector, requestedBy }
}

export function writeOpenIdeaFile(meta, { id, title, text, userQuote, source }) {
  const safeSlug = title.replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]/g, '-').replace(/-+/g, '-').slice(0, 24) || id
  const fileName = `${id.toLowerCase()}-${safeSlug}.md`
  const absPath = path.join(meta.openDir, fileName)
  const lines = [
    `# ${title}`,
    '',
    `- id: \`${id}\``,
    `- source: ${source || 'user'}`,
    `- createdAt: ${nowIso()}`,
    '',
    text || title,
  ]
  if (userQuote) {
    lines.push('', `> ${userQuote}`)
  }
  fs.writeFileSync(absPath, `${lines.join('\n')}\n`, 'utf8')
  return path.relative(meta.baseDir || meta.workspacePath, absPath)
}

export function resolveInspectionReportPath(meta, { inspectionId, nodeId }) {
  const fileName = `${String(inspectionId).toLowerCase()}-${String(nodeId).toLowerCase()}.md`
  const absPath = path.join(meta.reportsDir, fileName)
  return path.relative(meta.baseDir || meta.workspacePath, absPath)
}

export function validateArchiveReason(reason) {
  const clean = String(reason || 'cancelled').trim()
  if (!ARCHIVE_REASON_SET.has(clean)) {
    throw new IntentTreeError('INVALID_INPUT', `Unsupported archive reason: "${clean}" (expected cancelled | failed | merged)`)
  }
  return clean
}

export function generateDemoSeedEvents() {
  return [
    {
      type: 'node.created',
      payload: {
        id: 'N-root',
        title: '花铃小院 · P1.7 收口',
        summary: 'P1.7 体验收口总目标：收拢战斗反馈、选卡铲子手感与实机整体验证，欠账与远期灵感保持分层。',
        userQuote: '把体验毛刺收干净，别让细节把节奏拖垮。',
        parentId: null,
        belongsTo: null,
        dependsOn: [],
        status: 'running',
        icon: 'bellCrown',
        holder: 'lead-session',
        holderLabel: '总控统筹',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-icedmg',
        title: '冰花伤害=1',
        summary: '冰花命中稳定结算 1 点基础伤害并叠加温降，45 项不变量全绿，实机手感已确认验收。',
        userQuote: '寒冰不是纯辅助，冰花也要有明确的基础伤害感。',
        parentId: 'N-root',
        dependsOn: [],
        status: 'accepted',
        icon: 'snowflake',
        holder: 'combat-worker',
        holderLabel: '战斗 worker · 已实机核验',
        handoffPath: 'bellgarden/src/garden.js',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-cardbar',
        title: '选卡去挡条',
        summary: '左侧竖排横向卡槽与 16:10 选关图卡墙均已去挡条，1280×800 实拍零遮挡通过。',
        userQuote: '选卡界面干净点，别让多余挡条盖住小院草坪。',
        parentId: 'N-root',
        dependsOn: [],
        status: 'accepted',
        icon: 'cards',
        holder: 'ui-worker',
        holderLabel: 'UI worker · 已实拍审图',
        handoffPath: 'bellgarden/src/page.html',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-28cap',
        title: '28槽上限?',
        summary: '执行者拟保留 28 槽势能保护上限以防极端卡顿，但此前方向倾向自由衰减——等你拍板放开还是限制。',
        userQuote: '先看自然衰减效果，不要悄悄写死一个奇怪的数字上限。',
        parentId: 'N-root',
        dependsOn: [],
        kind: 'decision',
        decisionOnly: true,
        status: 'needs_decision',
        icon: 'scaleDecision',
        holder: 'worker-04b2',
        holderLabel: '执行者请求老板拍板',
        needsDecision: '势能槽位超过 28 个时，改用自然衰减还是保留 28 槽硬上限？',
        decisionQuestion: '势能槽位超过 28 个时，改用自然衰减还是保留 28 槽硬上限？',
        decisionOptions: [
          {
            id: 'natural-decay',
            label: '改用自然衰减（不设硬上限）',
            summary: '贴合原话方向，避免突兀的数字硬顶；后续由实机帧率观测兜底。',
            recommended: true,
            effect: 'approve',
          },
          {
            id: 'keep-28-cap',
            label: '保留 28 槽性能保护上限',
            summary: '优先保证极端同屏场景不掉帧，接受存在显式上限边界并放行联调。',
            recommended: false,
            effect: 'approve',
          },
          {
            id: 'benchmark-first',
            label: '退回先补 28+ 槽压测对照',
            summary: '暂不放行下游联调，先让执行者补一组帧率对比数据后再拍板。',
            recommended: false,
            effect: 'reject',
          },
        ],
        restricted: true,
        restrictionApproved: false,
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-temp',
        title: '物理温度场',
        summary: '早期文档写着「寒冰纯降温无伤」，已在实战复盘中推翻，现统一按物理温度场 + 冰花伤害=1 口径推进。',
        userQuote: '别把寒冰当孤立减速 debuff，它背后是一套统一温度规则。',
        parentId: 'N-icedmg',
        dependsOn: [],
        status: 'correction',
        icon: 'thermoWave',
        holder: 'inspector-cat',
        holderLabel: '督察猫标注事实更正',
        correctionOld: '旧前提：寒冰纯降温减速，不参与基础伤害结算',
        correctionNew: '新事实：统一物理温度场模型，冰花基础伤害=1 且与火焰耦合',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-shovel',
        title: '铲子点选',
        summary: '正在收尾铲子不锁格命中判定与悬停高亮反馈，完成后立即汇入下游实机整体验证。',
        userQuote: '格点模式铲植物别强行吸附错格，点哪棵铲哪棵才顺手。',
        parentId: 'N-cardbar',
        dependsOn: [],
        status: 'running',
        icon: 'shovel',
        holder: 'ui-worker-62e7',
        holderLabel: '交互 worker 施工中',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-verify',
        title: '实机整体验证',
        summary: '当前被「28槽上限?」硬前置锁住。老板拍板 28 槽口径后立即解锁进入真机联调。',
        userQuote: '所有手感改动必须跑真机看画面，不能光靠单测说通过。',
        parentId: 'N-shovel',
        dependsOn: ['N-28cap'],
        status: 'debt',
        icon: 'shieldVerify',
        holder: null,
        holderLabel: '待前置放行后启动',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-pole',
        title: '撑杆僵尸',
        summary: '暂未开工的后续欠账槽：待 P1.7 实机验完后，复用管线抽取原生撑杆僵尸骨骼动画。',
        userQuote: '等这波收口稳了，再去抽原生撑杆骨骼慢打磨。',
        parentId: 'N-verify',
        dependsOn: [],
        status: 'debt',
        icon: 'poleVault',
        holder: null,
        holderLabel: 'Phase 2 欠账槽',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-ash',
        title: '灰烬动画',
        summary: '暂未开工的后续欠账槽：补全全系焦炭眨眼化灰过渡帧与爆炸残留烟尘层次。',
        userQuote: '焦炭化灰的节奏要脆，别拖泥带水。',
        parentId: 'N-verify',
        dependsOn: [],
        status: 'debt',
        icon: 'ashSpark',
        holder: null,
        holderLabel: 'Phase 2 欠账槽',
      },
    },
    {
      type: 'node.created',
      payload: {
        id: 'N-bgm',
        title: '一代音乐包',
        summary: '暂未开工的后续欠账槽：基于双轨同步大潮路由，逐首编配与听审对照音轨。',
        userQuote: '音乐路由先通着，曲包慢工出细活。',
        parentId: 'N-verify',
        dependsOn: [],
        status: 'debt',
        icon: 'musicNote',
        holder: null,
        holderLabel: 'Phase 2 欠账槽',
      },
    },
    {
      type: 'open.added',
      payload: {
        id: 'O-icefire',
        title: '冰火淬火爆伤',
        text: '轻飘在物理温度场旁的设计火花：极寒目标遭烈焰击中是否触发「淬火」瞬爆？保持开放态，不压成硬任务。',
        userQuote: '先别急着定死数值，留着看温度场玩起来之后有没有自然火花。',
        anchorNodeId: 'N-temp',
        source: 'seed',
        icon: 'iceFire',
      },
    },
    {
      type: 'open.added',
      payload: {
        id: 'O-ch3road',
        title: '第三章王国大道',
        text: '漂浮在远期视野旁的灵感气泡：尝试王国大道式弯折路径与高台视野，当前不进正式工期。',
        userQuote: '多路径折线先别硬塞进直线引擎，想清楚氛围再说。',
        anchorNodeId: 'N-bgm',
        source: 'seed',
        icon: 'roadArch',
      },
    },
  ]
}
