/**
 * Central schema & status constants for @local/dsh-workspace-intent-tree.
 *
 * Per lead-decisions.md:
 * - Primary tree node statuses (6): debt | running | needs_decision | correction | blocked | accepted
 * - 7th visual state: open (stored in workspace open[] list, never mixed into task status)
 * - Cancelled / failed are folded via archivedReason + archivedAt rather than polluting main statuses.
 *
 * Kept centralized so any future status migration only edits one file.
 */

export const SCHEMA_VERSION = 1

export const GLOBAL_WORKSPACE_ID = '__global__'

export function isGlobalWorkspaceId(value) {
  return typeof value === 'string' && value.trim() === GLOBAL_WORKSPACE_ID
}

export function parseCrossWorkspaceRef(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('ws:')) return null
  const rest = trimmed.slice(3)
  const sepIdx = rest.lastIndexOf('::')
  if (sepIdx <= 0) return null
  const workspace = rest.slice(0, sepIdx).trim()
  const nodeId = rest.slice(sepIdx + 2).trim()
  if (!workspace || !nodeId) return null
  return {
    workspace,
    nodeId,
    raw: `ws:${workspace}::${nodeId}`,
  }
}

export function isCrossWorkspaceRef(raw) {
  return parseCrossWorkspaceRef(raw) !== null
}

export const NODE_STATUSES = Object.freeze([
  'debt',
  'running',
  'needs_decision',
  'correction',
  'blocked',
  'accepted',
])

export const NODE_STATUS_SET = new Set(NODE_STATUSES)

export const NODE_KINDS = Object.freeze(['task', 'decision', 'intent'])
export const NODE_KIND_SET = new Set(NODE_KINDS)

export function normalizeNodeKind(kind, fallback = 'task') {
  if (kind === undefined || kind === null || kind === '') return fallback
  const raw = String(kind).trim().toLowerCase()
  if (NODE_KIND_SET.has(raw)) return raw
  throw new IntentTreeError('INVALID_INPUT', `Unsupported node kind: "${kind}". Expected one of ${NODE_KINDS.join(', ')}`)
}

export function isIntentNode(node) {
  return Boolean(node && node.kind === 'intent')
}

export function normalizeRelationNotes(rawNotes, allowedRefs = null) {
  if (!rawNotes || typeof rawNotes !== 'object' || Array.isArray(rawNotes)) return {}
  const allowSet = allowedRefs ? new Set(allowedRefs) : null
  const out = {}
  for (const [rawKey, rawVal] of Object.entries(rawNotes)) {
    const key = String(rawKey ?? '').trim()
    if (!key) continue
    if (allowSet && !allowSet.has(key)) continue
    if (typeof rawVal !== 'string') continue
    const clean = rawVal.replace(/\s+/g, ' ').trim().slice(0, 60)
    if (clean) out[key] = clean
  }
  return out
}

export const NODE_HEATS = Object.freeze(['hot', 'warm', 'cold'])
export const NODE_HEAT_SET = new Set(NODE_HEATS)

export const ARCHIVE_REASONS = Object.freeze(['cancelled', 'failed', 'merged'])
export const ARCHIVE_REASON_SET = new Set(ARCHIVE_REASONS)

export const DECISION_OPTION_EFFECTS = Object.freeze(['approve', 'defer', 'reject', 'open'])
export const DECISION_OPTION_EFFECT_SET = new Set(DECISION_OPTION_EFFECTS)

export const DECIDE_ACTIONS = Object.freeze([
  'option',
  'approve',
  'revise',
  'to_open',
  'custom',
  // Legacy choices retained strictly for backward-compatible event replay & older callers
  'approve_unrestricted',
  'allow_unrestricted',
  'keep_limit',
  'keep_restriction',
  'move_to_open',
])
export const DECIDE_ACTION_SET = new Set(DECIDE_ACTIONS)

export const INSPECTION_STATUSES = Object.freeze(['pending', 'completed', 'failed'])
export const INSPECTION_STATUS_SET = new Set(INSPECTION_STATUSES)

export const SNAPSHOT_DETAILS = Object.freeze(['full', 'tiered', 'horizon'])
export const SNAPSHOT_DETAIL_SET = new Set(SNAPSHOT_DETAILS)

export const HORIZON_CHILDREN_MODES = Object.freeze(['focus', 'roots', 'none'])
export const HORIZON_CHILDREN_MODE_SET = new Set(HORIZON_CHILDREN_MODES)

export const RULE_ROOT_SCOPES = Object.freeze(['roots', 'nodes'])
export const RULE_ROOT_SCOPE_SET = new Set(RULE_ROOT_SCOPES)

export const RULE_ROOT_OPS = Object.freeze(['list', 'upsert', 'delete', 'reset'])
export const RULE_ROOT_OP_SET = new Set(RULE_ROOT_OPS)

export const BUILTIN_RULE_ROOTS = Object.freeze([
  Object.freeze({
    id: 'rule:completed',
    title: '已完成',
    description: '整棵子树已全部完工，默认在画布中收起为单个归档根。',
    builtin: true,
    enabled: true,
    scope: 'roots',
    foldFromMain: true,
    icon: 'check',
    color: '#10b981',
    match: Object.freeze({
      allStatuses: Object.freeze(['accepted']),
    }),
  }),
])

export const BUILTIN_RULE_ROOT_MAP = new Map(BUILTIN_RULE_ROOTS.map(r => [r.id, r]))

export const INTENT_TREE_ACTIONS = Object.freeze([
  'list_workspaces',
  'snapshot',
  'overview',
  'read',
  'claim',
  'focus',
  'inbox',
  'open',
  'canon',
  'rule_root',
  'triage',
  'create',
  'assign',
  'split',
  'wrap',
  'merge',
  'anchor_open',
  'finish',
  'decide',
  'inspect',
  'complete_inspect',
  'handoff',
  'update',
  'promote_open',
  'archive',
  'seed_demo',
])

export const STATUS_META = Object.freeze({
  root: { label: '阶段主目标', short: '主目标', color: '#a97728' },
  intent: { label: '架构意图', short: '意图', color: '#7c65d6' },
  accepted: { label: '已完工', short: '已完工', color: '#10b981' },
  running: { label: '施工中', short: '施工', color: '#38bdf8' },
  needs_decision: { label: '待拍板', short: '待拍板', color: '#f59e0b' },
  correction: { label: '事实更正', short: '更正', color: '#c084fc' },
  blocked: { label: '阻塞等前置', short: '阻塞', color: '#f87171' },
  debt: { label: '待点亮', short: '待点亮', color: '#94a3b8' },
  open: { label: '开放灵感', short: '灵感', color: '#94a3b8' },
})

export const ALLOWED_ICONS = Object.freeze([
  'bellCrown',
  'snowflake',
  'cards',
  'scaleDecision',
  'thermoWave',
  'shovel',
  'shieldVerify',
  'poleVault',
  'ashSpark',
  'musicNote',
  'iceFire',
  'roadArch',
  'compass',
  'spark',
])

export class IntentTreeError extends Error {
  constructor(code, message, details = undefined) {
    super(message)
    this.name = 'IntentTreeError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}

export function httpStatusForError(err) {
  const code = err?.code
  if (
    code === 'INVALID_INPUT' ||
    code === 'AMBIGUOUS_WORKSPACE' ||
    code === 'DEPENDENCY_SELF' ||
    code === 'DEPENDENCY_DUPLICATE' ||
    code === 'DEPENDENCY_MISSING' ||
    code === 'DEPENDENCY_CYCLE' ||
    code === 'EVIDENCE_REQUIRED' ||
    code === 'INSPECTION_REPORT_MISSING'
  ) {
    return 400
  }
  if (
    code === 'FORBIDDEN_DECIDE' ||
    code === 'FORBIDDEN_VIEW_WRITE' ||
    code === 'FORBIDDEN_SELF_INSPECT' ||
    code === 'FORBIDDEN_INSPECT_COMPLETE' ||
    code === 'FORBIDDEN_CANON_WRITE' ||
    code === 'NOT_HOLDER'
  ) {
    return 403
  }
  if (code === 'UNKNOWN_NODE' || code === 'UNKNOWN_OPEN' || code === 'UNKNOWN_WORKSPACE' || code === 'UNKNOWN_INSPECTION' || code === 'UNKNOWN_RULE_ROOT') {
    return 404
  }
  if (code === 'INSPECTOR_DISPATCH_UNAVAILABLE') {
    return 503
  }
  if (
    code === 'STALE_REVISION' ||
    code === 'STALE_EPOCH' ||
    code === 'DEPENDENCY_UNMET' ||
    code === 'UNRESOLVED_DECISION' ||
    code === 'UNFINISHED_CHILDREN' ||
    code === 'UNDECLARED_RESTRICTIONS' ||
    code === 'LOCK_TIMEOUT'
  ) {
    return 409
  }
  return 500
}

export function normalizeText(value, { maxLen = 500, field = 'text', required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) throw new IntentTreeError('INVALID_INPUT', `${field} is required`)
    return ''
  }
  const clean = String(value).trim()
  if (required && !clean) {
    throw new IntentTreeError('INVALID_INPUT', `${field} must not be empty`)
  }
  if (clean.length > maxLen) {
    return `${clean.slice(0, Math.max(1, maxLen - 1))}…`
  }
  return clean
}

export function normalizeNodeStatus(status, fallback = 'debt') {
  if (status === undefined || status === null || status === '') return fallback
  const raw = String(status).trim().replace(/-/g, '_')
  if (NODE_STATUS_SET.has(raw)) return raw
  throw new IntentTreeError('INVALID_INPUT', `Unsupported node status: "${status}". Expected one of ${NODE_STATUSES.join(', ')}`)
}

export function normalizeSnapshotDetail(detail, fallback = 'full') {
  if (detail === undefined || detail === null || detail === '') return fallback
  const raw = String(detail).trim().toLowerCase()
  if (SNAPSHOT_DETAIL_SET.has(raw)) return raw
  throw new IntentTreeError('INVALID_INPUT', `Unsupported snapshot detail: "${detail}". Expected one of ${SNAPSHOT_DETAILS.join(', ')}`)
}

export function normalizeHorizonChildrenMode(mode, fallback = 'focus') {
  if (mode === undefined || mode === null || mode === '') return fallback
  const raw = String(mode).trim().toLowerCase()
  if (HORIZON_CHILDREN_MODE_SET.has(raw)) return raw
  throw new IntentTreeError(
    'INVALID_INPUT',
    `Unsupported includeChildren mode: "${mode}". Expected one of ${HORIZON_CHILDREN_MODES.join(', ')}`,
  )
}

export function cloneRuleRootDef(rule) {
  if (!rule || typeof rule !== 'object') return null
  const m = rule.match && typeof rule.match === 'object' ? rule.match : {}
  const match = {}
  if (Array.isArray(m.statuses) && m.statuses.length > 0) match.statuses = [...m.statuses]
  if (Array.isArray(m.allStatuses) && m.allStatuses.length > 0) match.allStatuses = [...m.allStatuses]
  if (Array.isArray(m.anyStatuses) && m.anyStatuses.length > 0) match.anyStatuses = [...m.anyStatuses]
  if (Array.isArray(m.excludeStatuses) && m.excludeStatuses.length > 0) match.excludeStatuses = [...m.excludeStatuses]
  if (m.excludePinned) match.excludePinned = true
  if (m.pinnedOnly) match.pinnedOnly = true
  if (typeof m.minRefCount === 'number' && Number.isFinite(m.minRefCount) && m.minRefCount > 0) {
    match.minRefCount = Math.floor(m.minRefCount)
  }
  if (typeof m.dormantDays === 'number' && Number.isFinite(m.dormantDays) && m.dormantDays > 0) {
    match.dormantDays = Number(m.dormantDays)
  }
  if (typeof m.titleContains === 'string' && m.titleContains.trim()) {
    match.titleContains = m.titleContains.trim()
  }
  if (Array.isArray(m.nodeIds) && m.nodeIds.length > 0) match.nodeIds = [...m.nodeIds]
  if (Array.isArray(m.excludeNodeIds) && m.excludeNodeIds.length > 0) match.excludeNodeIds = [...m.excludeNodeIds]
  return {
    id: String(rule.id),
    title: String(rule.title),
    description: String(rule.description || ''),
    builtin: Boolean(rule.builtin),
    enabled: rule.enabled !== false,
    scope: rule.scope === 'nodes' ? 'nodes' : 'roots',
    foldFromMain: rule.scope === 'nodes' ? false : Boolean(rule.foldFromMain),
    icon: String(rule.icon || 'folder'),
    color: String(rule.color || '#64748b'),
    match,
  }
}

function normalizeStatusList(raw, field) {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw)) {
    throw new IntentTreeError('INVALID_INPUT', `${field} must be an array of node statuses`)
  }
  const out = []
  const seen = new Set()
  for (const item of raw) {
    const st = normalizeNodeStatus(item)
    if (!seen.has(st)) {
      seen.add(st)
      out.push(st)
    }
  }
  return out
}

function normalizeIdList(raw, field) {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw)) {
    throw new IntentTreeError('INVALID_INPUT', `${field} must be an array of node IDs`)
  }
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

export function normalizeRuleRootMatch(rawMatch) {
  if (!rawMatch || typeof rawMatch !== 'object' || Array.isArray(rawMatch)) {
    throw new IntentTreeError('INVALID_INPUT', 'rule root match must be an object with at least one filter criterion')
  }
  const out = {}
  const statuses = normalizeStatusList(rawMatch.statuses, 'match.statuses')
  if (statuses && statuses.length > 0) out.statuses = statuses
  const allStatuses = normalizeStatusList(rawMatch.allStatuses, 'match.allStatuses')
  if (allStatuses && allStatuses.length > 0) out.allStatuses = allStatuses
  const anyStatuses = normalizeStatusList(rawMatch.anyStatuses, 'match.anyStatuses')
  if (anyStatuses && anyStatuses.length > 0) out.anyStatuses = anyStatuses
  const excludeStatuses = normalizeStatusList(rawMatch.excludeStatuses, 'match.excludeStatuses')
  if (excludeStatuses && excludeStatuses.length > 0) out.excludeStatuses = excludeStatuses
  if (rawMatch.excludePinned) out.excludePinned = true
  if (rawMatch.pinnedOnly) out.pinnedOnly = true
  if (rawMatch.minRefCount !== undefined && rawMatch.minRefCount !== null && rawMatch.minRefCount !== '') {
    const n = Number(rawMatch.minRefCount)
    if (!Number.isFinite(n) || n < 0) {
      throw new IntentTreeError('INVALID_INPUT', 'match.minRefCount must be a non-negative number')
    }
    if (n > 0) out.minRefCount = Math.floor(n)
  }
  if (rawMatch.dormantDays !== undefined && rawMatch.dormantDays !== null && rawMatch.dormantDays !== '') {
    const d = Number(rawMatch.dormantDays)
    if (!Number.isFinite(d) || d <= 0) {
      throw new IntentTreeError('INVALID_INPUT', 'match.dormantDays must be a positive number')
    }
    out.dormantDays = d
  }
  if (rawMatch.titleContains !== undefined && rawMatch.titleContains !== null && String(rawMatch.titleContains).trim()) {
    out.titleContains = normalizeText(rawMatch.titleContains, { maxLen: 60, field: 'match.titleContains' })
  }
  const nodeIds = normalizeIdList(rawMatch.nodeIds, 'match.nodeIds')
  if (nodeIds && nodeIds.length > 0) out.nodeIds = nodeIds
  const excludeNodeIds = normalizeIdList(rawMatch.excludeNodeIds, 'match.excludeNodeIds')
  if (excludeNodeIds && excludeNodeIds.length > 0) out.excludeNodeIds = excludeNodeIds

  if (Object.keys(out).length === 0) {
    throw new IntentTreeError(
      'INVALID_INPUT',
      'rule root match must specify at least one condition (e.g. allStatuses, statuses, anyStatuses, titleContains, dormantDays, minRefCount, pinnedOnly, or nodeIds)',
    )
  }
  return out
}

export function normalizeRuleRootInput(input = {}, existing = null, generatedId = null) {
  const rawId = input.ruleId ?? input.ruleRootId ?? input.id ?? existing?.id ?? generatedId ?? ''
  const id = normalizeText(rawId, { maxLen: 64, field: 'ruleId', required: true })
  const builtinBase = BUILTIN_RULE_ROOT_MAP.get(id) || null
  const base = existing || (builtinBase ? cloneRuleRootDef(builtinBase) : null)

  const title = input.title !== undefined
    ? normalizeText(input.title, { maxLen: 28, field: 'title', required: true })
    : (base?.title ? base.title : normalizeText('', { maxLen: 28, field: 'title', required: true }))
  const description = input.description !== undefined
    ? normalizeText(input.description, { maxLen: 200, field: 'description' })
    : (base?.description || '')
  const rawScope = input.scope !== undefined && input.scope !== null && String(input.scope).trim() !== ''
    ? String(input.scope).trim().toLowerCase()
    : (base?.scope || 'roots')
  if (!RULE_ROOT_SCOPE_SET.has(rawScope)) {
    throw new IntentTreeError('INVALID_INPUT', `Unsupported rule root scope "${rawScope}". Expected one of ${RULE_ROOT_SCOPES.join(', ')}`)
  }
  const enabled = input.enabled !== undefined ? Boolean(input.enabled) : (base ? base.enabled !== false : true)
  const foldFromMain = rawScope === 'nodes'
    ? false
    : (input.foldFromMain !== undefined ? Boolean(input.foldFromMain) : (base ? Boolean(base.foldFromMain) : true))
  const match = input.match !== undefined
    ? normalizeRuleRootMatch(input.match)
    : (base?.match ? normalizeRuleRootMatch(base.match) : normalizeRuleRootMatch(null))
  const icon = input.icon !== undefined && String(input.icon).trim()
    ? normalizeText(input.icon, { maxLen: 24 })
    : (base?.icon || (rawScope === 'roots' ? 'archive' : 'tag'))
  const color = input.color !== undefined && String(input.color).trim()
    ? normalizeText(input.color, { maxLen: 24 })
    : (base?.color || (foldFromMain ? '#64748b' : '#0d9488'))

  return {
    id,
    title,
    description,
    builtin: Boolean(builtinBase),
    enabled,
    scope: rawScope,
    foldFromMain,
    icon,
    color,
    match,
  }
}

export function normalizeDecisionOptions(rawOptions, { field = 'decisionOptions' } = {}) {
  if (rawOptions === undefined || rawOptions === null) return []
  if (!Array.isArray(rawOptions)) {
    throw new IntentTreeError('INVALID_INPUT', `${field} must be an array of option objects`)
  }
  const seenIds = new Set()
  const result = []
  for (let i = 0; i < rawOptions.length && result.length < 4; i++) {
    const item = rawOptions[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new IntentTreeError('INVALID_INPUT', `${field}[${i}] must be an object with at least a label`)
    }
    const label = normalizeText(item.label, { maxLen: 48, field: `${field}[${i}].label`, required: true })
    let id = item.id !== undefined && item.id !== null && String(item.id).trim()
      ? normalizeText(item.id, { maxLen: 48, field: `${field}[${i}].id` })
      : `opt-${result.length + 1}`
    if (seenIds.has(id)) {
      id = `${id}-${result.length + 1}`
    }
    seenIds.add(id)
    const summary = normalizeText(item.summary ?? '', { maxLen: 180, field: `${field}[${i}].summary` })
    const recommended = Boolean(item.recommended)
    const rawEffect = item.effect !== undefined && item.effect !== null && String(item.effect).trim() !== ''
      ? String(item.effect).trim().toLowerCase()
      : 'approve'
    if (!DECISION_OPTION_EFFECT_SET.has(rawEffect)) {
      throw new IntentTreeError(
        'INVALID_INPUT',
        `Unsupported ${field}[${i}].effect: "${item.effect}". Expected one of ${DECISION_OPTION_EFFECTS.join(', ')}`,
      )
    }
    result.push({
      id,
      label,
      summary,
      recommended,
      effect: rawEffect,
    })
  }
  return result
}

export const SESSION_ANCHOR_ROLES = Object.freeze(['user', 'assistant', 'tool'])
export const SESSION_ANCHOR_ROLE_SET = new Set(SESSION_ANCHOR_ROLES)

export function normalizeSessionAnchor(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const sessionId = typeof raw.sessionId === 'string' ? raw.sessionId.trim() : ''
  if (!sessionId) return null
  const out = {
    sessionId: sessionId.slice(0, 120),
  }
  const turn = Number(raw.turn)
  if (Number.isInteger(turn) && turn > 0) out.turn = turn
  const step = Number(raw.step)
  if (Number.isInteger(step) && step > 0) out.step = step
  const seq = Number(raw.seq)
  if (Number.isInteger(seq) && seq >= 0) out.seq = seq
  if (typeof raw.callId === 'string' && raw.callId.trim()) {
    out.callId = raw.callId.trim().slice(0, 160)
  }
  if (typeof raw.messageId === 'string' && raw.messageId.trim()) {
    out.messageId = raw.messageId.trim().slice(0, 160)
  }
  if (typeof raw.role === 'string') {
    const r = raw.role.trim().toLowerCase()
    if (SESSION_ANCHOR_ROLE_SET.has(r)) out.role = r
  }
  if (typeof raw.excerpt === 'string' && raw.excerpt.trim()) {
    out.excerpt = raw.excerpt.replace(/\s+/g, ' ').trim().slice(0, 140)
  }
  if (typeof raw.timestamp === 'string' && raw.timestamp.trim()) {
    out.timestamp = raw.timestamp.trim().slice(0, 48)
  }
  return out
}

export function normalizeQuoteLinks(rawList) {
  if (!Array.isArray(rawList) || rawList.length === 0) return []
  const out = []
  const seen = new Set()
  for (const item of rawList) {
    if (!item) continue
    if (typeof item === 'string') {
      const quote = item.trim()
      if (!quote || seen.has(quote)) continue
      seen.add(quote)
      out.push({ quote: quote.slice(0, 300), anchor: null })
      continue
    }
    if (typeof item === 'object' && !Array.isArray(item)) {
      const quote = typeof item.quote === 'string' ? item.quote.trim() : ''
      if (!quote || seen.has(quote)) continue
      seen.add(quote)
      out.push({
        quote: quote.slice(0, 300),
        anchor: normalizeSessionAnchor(item.anchor),
      })
    }
  }
  return out
}
