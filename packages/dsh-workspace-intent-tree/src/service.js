/**
 * Unified single-source-of-truth IntentTreeService shared by Host HTTP routes and the AI `intent_tree` tool.
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  GLOBAL_WORKSPACE_ID,
  assertExpectedEpoch,
  assertNodeExists,
  buildNodeReadEntry,
  buildOpenReadEntry,
  buildRuleRootReadEntry,
  buildSnapshot,
  ensureWorkspaceLedger,
  generateDemoSeedEvents,
  getGlobalIntentTreeDir,
  isCrossWorkspaceRef,
  isDependencySatisfied,
  isGlobalWorkspaceId,
  isIntentNode,
  loadGlobalViewState,
  loadWorkspaceSnapshot,
  loadWorkspaceViewState,
  mutateWorkspaceLedger,
  normalizeNodeKind,
  normalizeRelationNotes,
  normalizeViewState,
  parseCrossWorkspaceRef,
  parseRelatesToInput,
  projectSnapshot,
  readWorkspaceCanon,
  resolveCrossWorkspaceDepStatus,
  resolveDshHome,
  resolveEffectiveRuleRoots,
  resolveInspectionReportPath,
  resolveWorkspaceIdentity,
  saveGlobalViewState,
  saveWorkspaceViewState,
  validateArchiveReason,
  validateCreatePayload,
  validateDecidePermission,
  validateDependsOn,
  validateFinishInvariants,
  validateInspectPermission,
  validateParent,
  validateRelatesTo,
  verifyInspectionReportFile,
  writeOpenIdeaFile,
} from './ledger.js'
import {
  BUILTIN_RULE_ROOT_MAP,
  IntentTreeError,
  RULE_ROOT_OP_SET,
  normalizeDecisionOptions,
  normalizeNodeStatus,
  normalizeQuoteLinks,
  normalizeRuleRootInput,
  normalizeSessionAnchor,
  normalizeSnapshotDetail,
  normalizeText,
} from './schema.js'
import {
  resolveAnchorLookup,
  resolveCreationAnchor,
  resolveQuoteAnchor,
} from './host/session-anchor.js'
import {
  LiveSessionTracker,
  computeSessionBindings,
  isDispatchableSessionId,
} from './host/live-sessions.js'
import {
  appendActivityEvent,
  appendActivityEvents,
  buildBackfillActivityEvents,
  extractMentionedNodeIds,
  foldActivitySpans,
  isNoiseTurnText,
  loadActivityEvents,
} from './activity.js'

function shortId(prefix) {
  return `${prefix}-${randomUUID().slice(0, 8)}`
}

function getService(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') return ctx.get(name, false)
  return ctx[name]
}

function buildInspectorBrief({ workspacePath, inspectionId, node, scope, reportPath, absReportPath, requestedBy }) {
  const isGlobal = isGlobalWorkspaceId(workspacePath)
  const lines = [
    `[独立只读督察任务 · ${inspectionId}]`,
    '',
    '你是一只**全新、独立、只读、反驳优先**的督察猫（Inspector），职责是对目标节点进行冷血黑盒核查，找出未闭环、假证据、范围漂移或未授权限制。',
    '',
    '### 硬红线（必须遵守）',
    '1. **严格只读业务代码**：禁止修改任何业务源码、配置或账本文件；禁止派生子代理（0 spawn）。',
    `2. **唯一允许写入的路径**：只能将你的核查报告写入 \`${absReportPath}\`（相对路径：\`${reportPath}\`）。`,
    '3. **反驳优先**：先假设宣称的完工/结论存在漏洞，核对实际磁盘文件、测试证据、前置依赖与老板原话锚点，绝不听信口头摘要。',
    '',
    '### 被审目标节点',
    `- 工作区：\`${workspacePath}\`${isGlobal ? '（✦ 全局联邦账本，读写请传 `scope="global"`）' : ''}`,
    `- inspectionId：\`${inspectionId}\``,
    `- nodeId：\`${node.id}\``,
    `- 标题：${node.title}`,
    `- 当前状态：${node.status}`,
    `- 持票人：${node.holder || '（未指派）'}`,
    `- 发起人：${requestedBy}`,
    `- 核查范围：${scope}`,
    `- 摘要：${node.summary || '（无）'}`,
    `- 老板原话（不可篡改锚点）：${node.userQuote ? `「${node.userQuote}」` : '（无）'}`,
    `- 前置依赖 dependsOn：${(node.dependsOn ?? []).length > 0 ? node.dependsOn.join(', ') : '（无）'}`,
    `- 登记交接路径 handoffPath：${node.handoffPath || '（无）'}`,
    `- 登记证据 evidence：${node.evidence || '（无）'}`,
  ]
  if (node.latestDecision) {
    lines.push(`- 老板已落盘裁决：${node.latestDecision.ruling} (${node.latestDecision.action})`)
  }
  if (isGlobal) {
    lines.push(
      '',
      '### 全局联邦账本读取指引',
      '- 查看全局联邦大纲请调用 `intent_tree(action="snapshot", scope="global")`；查看跨工作区依赖节点请传对应 `workspace="<路径>"`。',
    )
  }
  const completePayload = {
    action: 'complete_inspect',
    ...(isGlobal ? { scope: 'global', workspace: GLOBAL_WORKSPACE_ID } : { workspace: workspacePath }),
    inspectionId,
    status: 'completed',
    reportPath,
    summary: '在此填写一句话核心督察结论与判决',
  }
  lines.push(
    '',
    '### 结案回写指引（必须完成两步）',
    `1. 将包含具体证据与判决（PASS / BLOCKED / NEEDS_FIX）的非空 Markdown 报告写入 \`${absReportPath}\`。`,
    '2. 确认报告文件已落盘非空后，调用 `intent_tree` 工具回写结案：',
    '```json',
    JSON.stringify(completePayload, null, 2),
    '```',
    '若遇到无法完成核查的硬阻塞，请传 `status: "failed"` 并如实说明原因。',
  )
  return lines.join('\n')
}

function buildDecisionNotificationText({
  workspacePath,
  decisionId,
  node,
  nextStatus = 'running',
  decideAction,
  optionLabel = '',
  optionSummary = '',
  effect = 'approve',
  ruling,
  unlockedNodes = [],
  readyChildNodes = [],
  isCrossWorkspace = false,
}) {
  const isGlobal = isGlobalWorkspaceId(workspacePath)
  const snapshotCmd = isGlobal
    ? 'intent_tree(action="snapshot", scope="global")'
    : (isCrossWorkspace && workspacePath
        ? `intent_tree(action="snapshot", workspace=${JSON.stringify(workspacePath)})`
        : 'intent_tree(action="snapshot")')
  const questionText = (typeof node.decisionQuestion === 'string' && node.decisionQuestion.trim())
    || (typeof node.needsDecision === 'string' && node.needsDecision.trim())
    || ''
  const isTopRootDirection = !node.parentId && effect === 'approve' && readyChildNodes.length > 0
  const lines = [
    `[工作区意图树 · 老板裁决通知 ${decisionId}]`,
    '',
    `老板已对工作区 \`${workspacePath}\` 的节点 \`${node.id}\`（「${node.title}」）拍板裁决：`,
  ]
  if (questionText) {
    lines.push(`- 待拍板问题：${questionText}`)
  }
  if (optionLabel) {
    lines.push(`- 老板选定方案：${optionLabel}${optionSummary ? `（${optionSummary}）` : ''}`)
  }
  lines.push(`- 裁决结论：${ruling}`)
  if (isTopRootDirection) {
    lines.push(`- 已批准顶层方向：节点 \`${node.id}\` 已进入 \`${nextStatus}\`（已拍板待施工交付），可按此总方向推进下属施工切片`)
  } else if (effect === 'approve') {
    lines.push(
      nextStatus === 'accepted'
        ? `- 节点状态：纯裁决门已通过并标为 \`accepted\``
        : `- 节点状态：已进入 \`${nextStatus}\`（已获老板拍板批准，待施工交付并通过实盘证据验收 \`finish\`）`,
    )
  }
  if (node.userQuote) {
    lines.push(`- 老板原始原话（不可篡改）：「${node.userQuote}」`)
  }
  if (unlockedNodes.length > 0) {
    lines.push(`- 本次自动解锁的下游节点：${unlockedNodes.map(n => `\`${n.id}\`（${n.title}）`).join('、')}`)
  }
  if (readyChildNodes.length > 0) {
    lines.push(`- 已就绪的直系施工子节点：${readyChildNodes.map(n => `\`${n.id}\`（${n.title} · ${n.status}）`).join('、')}`)
  }
  if (effect === 'reject' || decideAction === 'revise') {
    lines.push(
      '',
      `本次裁决为**退回重拟**，下游依赖保持锁定未放行。请调用 \`${snapshotCmd}\` 查看最新状态，按老板意见调整方案并补齐差异说明后再提交拍板。`,
    )
  } else if (effect === 'defer') {
    lines.push(
      '',
      `本次裁决为**暂缓/保持阻塞**，请勿盲目推进下游，先通过 \`${snapshotCmd}\` 核对最新状态。`,
    )
  } else if (effect === 'open') {
    lines.push(
      '',
      `该节点已转入 90% 开放灵感池并释放下游阻塞。请调用 \`${snapshotCmd}\` 查看最新树状态并推进已解锁工作。`,
    )
  } else {
    lines.push(
      '',
      `请调用 \`${snapshotCmd}\` 查看最新树状态，并严格遵循上述老板裁决推进后续工作。`,
    )
  }
  return lines.join('\n')
}

export const DEFAULT_INSPECTOR_MODEL = Object.freeze({
  provider: 'acp-antigravity',
  model: 'gemini-4-neon',
  reasoningEffort: 'xhigh',
})

function normalizeInspectorModelSpec(raw, fallback = null) {
  if (raw === false) return null
  if (raw === undefined || raw === null || raw === '') return fallback ? { ...fallback } : null

  let provider = fallback?.provider || ''
  let model = fallback?.model || ''
  let reasoningEffort = fallback?.reasoningEffort || ''

  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return fallback ? { ...fallback } : null
    const [modelPart, effortPart] = trimmed.split('@')
    if (effortPart !== undefined) reasoningEffort = effortPart.trim()
    const slashIdx = modelPart.indexOf('/')
    if (slashIdx > 0) {
      provider = modelPart.slice(0, slashIdx).trim()
      model = modelPart.slice(slashIdx + 1).trim()
    } else {
      model = modelPart.trim()
    }
  } else if (typeof raw === 'object') {
    if (typeof raw.provider === 'string' && raw.provider.trim()) {
      provider = raw.provider.trim()
    }
    if (typeof raw.model === 'string' && raw.model.trim()) {
      const mRaw = raw.model.trim()
      const [modelPart, effortPart] = mRaw.split('@')
      if (effortPart !== undefined && !raw.reasoningEffort) {
        reasoningEffort = effortPart.trim()
      }
      const slashIdx = modelPart.indexOf('/')
      if (slashIdx > 0 && !raw.provider) {
        provider = modelPart.slice(0, slashIdx).trim()
        model = modelPart.slice(slashIdx + 1).trim()
      } else {
        model = modelPart.trim()
      }
    }
    if (raw.reasoningEffort !== undefined) {
      reasoningEffort = raw.reasoningEffort === null ? '' : String(raw.reasoningEffort).trim()
    }
  }

  if (!provider || !model) return null
  return {
    provider,
    model,
    ...(reasoningEffort ? { reasoningEffort } : {}),
  }
}

export class IntentTreeService {
  constructor({
    ctx = null,
    defaultWorkspace = null,
    dshHome = null,
    extraWorkspaces = [],
    inspectorDispatcher = null,
    inspectorModel = undefined,
    sessionNotifier = null,
    trackLiveSessions = true,
    provideService = true,
  } = {}) {
    this.ctx = ctx
    this.defaultWorkspace = defaultWorkspace || process.cwd()
    this.dshHome = dshHome || null
    this.extraWorkspaces = Array.isArray(extraWorkspaces) ? [...extraWorkspaces] : []
    this.inspectorDispatcher = typeof inspectorDispatcher === 'function' ? inspectorDispatcher : null
    const envInspectorModel = process.env.DSH_INTENT_TREE_INSPECTOR_MODEL
    const configuredModel = inspectorModel !== undefined
      ? inspectorModel
      : (envInspectorModel && envInspectorModel.trim() ? envInspectorModel.trim() : DEFAULT_INSPECTOR_MODEL)
    this.inspectorModel = normalizeInspectorModelSpec(configuredModel, DEFAULT_INSPECTOR_MODEL)
    this.sessionNotifier = typeof sessionNotifier === 'function' ? sessionNotifier : null
    this._listeners = new Map()
    this._allListeners = new Set()
    this._backfillCache = new Map()
    this._sessionHeaderCwdCache = new Map()
    this._disposeProvide = null
    this.liveSessionTracker = new LiveSessionTracker(ctx, {
      onTurnClaimed: (info) => this._handleLiveTurnClaimed(info),
      onAgentCreated: (info) => this._handleLiveAgentCreated(info),
    })
    if (trackLiveSessions !== false) {
      this.liveSessionTracker.start()
    }
    if (provideService !== false && ctx) {
      if (typeof ctx.provide === 'function') {
        if (!getService(ctx, 'intentTree')) {
          try {
            const dispose = ctx.provide('intentTree', this)
            if (typeof dispose === 'function') this._disposeProvide = dispose
          } catch {}
        }
      } else if (typeof ctx === 'object' && !('intentTree' in ctx)) {
        try {
          ctx.intentTree = this
          this._disposeProvide = () => {
            if (this.ctx && this.ctx.intentTree === this) {
              delete this.ctx.intentTree
            }
          }
        } catch {}
      }
    }
  }

  getDshHome() {
    return resolveDshHome({ dshHome: this.dshHome, ctx: this.ctx })
  }

  _resolveCreationAnchor({ sessionId = null, callId = null, createdAt = null, explicit = null } = {}) {
    const parsedExplicit = normalizeSessionAnchor(explicit)
    if (parsedExplicit) return parsedExplicit
    if (!sessionId) return null
    return resolveCreationAnchor({
      dshHome: this.getDshHome(),
      sessionId,
      callId,
      createdAt,
    })
  }

  _resolveQuoteAnchor({ sessionId = null, quote = '', createdAt = null, explicit = null, fallback = null, fallbackLatest = true } = {}) {
    const parsedExplicit = normalizeSessionAnchor(explicit)
    if (parsedExplicit) return parsedExplicit
    const cleanQuote = typeof quote === 'string' ? quote.trim() : ''
    if (!cleanQuote) return null
    const parsedFallback = normalizeSessionAnchor(fallback)
    if (parsedFallback && (!sessionId || parsedFallback.sessionId === sessionId)) {
      return parsedFallback
    }
    if (sessionId) {
      const resolved = resolveQuoteAnchor({
        dshHome: this.getDshHome(),
        sessionId,
        quote: cleanQuote,
        createdAt,
        fallbackLatest,
      })
      if (resolved) return resolved
    }
    return parsedFallback
  }

  resolveAnchor({ sessionId, quote = '', callId = null, createdAt = null, role = '' } = {}) {
    return resolveAnchorLookup({
      dshHome: this.getDshHome(),
      sessionId,
      quote,
      callId,
      createdAt,
      role,
    })
  }

  _ledgerOpts() {
    return { dshHome: this.dshHome, ctx: this.ctx }
  }

  getIntentTreeDir(workspacePath) {
    if (isGlobalWorkspaceId(workspacePath)) {
      return getGlobalIntentTreeDir(this._ledgerOpts())
    }
    const canonical = this._canonicalizePath(workspacePath)
    return canonical ? path.join(canonical, '.intent-tree') : ''
  }

  dispose() {
    if (this._disposeProvide) {
      try { this._disposeProvide() } catch {}
      this._disposeProvide = null
    }
    this.liveSessionTracker.dispose()
    this._listeners.clear()
    this._allListeners.clear()
  }

  subscribeLiveSessions(listener) {
    return this.liveSessionTracker.subscribe(listener)
  }

  getLiveSessionState() {
    return this.liveSessionTracker.getLiveState()
  }

  _resolveLiveWorkspaceForSession(sid, cwd = null) {
    const raw = (typeof cwd === 'string' && cwd.trim())
      ? cwd.trim()
      : this.resolveWorkspaceBySessionId(sid)
    if (!raw) return null
    const canonical = this._canonicalizePath(raw)
    if (!canonical) return null
    const intentDir = this.getIntentTreeDir(canonical)
    if (!intentDir || !fs.existsSync(intentDir)) return null
    return { workspacePath: canonical, intentDir }
  }

  _tryAutoBindSubagentBirth({ workspacePath, intentDir, sid, turn = 1, userMessageId = null, title = '', text = '', observedAt = null }) {
    if (!isDispatchableSessionId(sid) || !intentDir) return false
    const existing = loadActivityEvents(intentDir, { sessionId: sid })
    if (existing.some(ev => ev.type === 'claim')) return false

    let snapshot = null
    try {
      snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
    } catch {
      return false
    }
    const activeNodes = (Array.isArray(snapshot?.nodes) ? snapshot.nodes : [])
      .filter(n => n && n.id && !n.archivedReason && n.status !== 'accepted')
    if (activeNodes.length === 0) return false
    const activeNodeMap = new Map(activeNodes.map(n => [n.id, n]))
    const validSet = new Set(activeNodeMap.keys())

    const combined = [title || '', text || ''].filter(Boolean).join('\n')
    let matchedIds = extractMentionedNodeIds(combined, validSet, activeNodeMap)
    if (matchedIds.length === 0) {
      matchedIds = activeNodes
        .filter(n => typeof n.holder === 'string' && n.holder.trim() === sid)
        .map(n => n.id)
    }
    if (matchedIds.length === 0) return false

    appendActivityEvent(intentDir, {
      type: 'claim',
      sid,
      turn: Math.max(1, Number(turn) || 1),
      ...(userMessageId ? { userMessageId } : {}),
      nodeIds: matchedIds,
      mode: 'replace',
      source: 'subagent-birth',
      ...(title ? { note: String(title).trim().slice(0, 120) } : {}),
      at: observedAt || new Date().toISOString(),
    })
    this.liveSessionTracker.notifyActivityChanged(workspacePath)
    return true
  }

  _handleLiveTurnClaimed(info) {
    if (!info || !isDispatchableSessionId(info.sid)) return
    const resolved = this._resolveLiveWorkspaceForSession(info.sid, info.cwd)
    if (!resolved) return
    const noise = isNoiseTurnText(info.messageText || '')
    appendActivityEvent(resolved.intentDir, {
      type: 'turn',
      sid: info.sid,
      turn: info.turn,
      ...(info.userMessageId ? { userMessageId: info.userMessageId } : {}),
      ...(noise ? { noise: true } : {}),
      source: 'live',
      at: info.observedAt || new Date().toISOString(),
    })
    if (info.isSubagent && !noise) {
      this._tryAutoBindSubagentBirth({
        workspacePath: resolved.workspacePath,
        intentDir: resolved.intentDir,
        sid: info.sid,
        turn: info.turn,
        userMessageId: info.userMessageId,
        title: info.title || '',
        text: info.messageText || '',
        observedAt: info.observedAt,
      })
    }
  }

  _handleLiveAgentCreated(info) {
    if (!info || !info.isSubagent || !isDispatchableSessionId(info.sessionId)) return
    const resolved = this._resolveLiveWorkspaceForSession(info.sessionId, info.cwd)
    if (!resolved) return
    this._tryAutoBindSubagentBirth({
      workspacePath: resolved.workspacePath,
      intentDir: resolved.intentDir,
      sid: info.sessionId,
      turn: 1,
      title: info.title || '',
      observedAt: info.observedAt,
    })
  }

  _getBackfillEventsCached(workspacePath, intentDir, snapshot, { sessionId = null } = {}) {
    if (!intentDir || !fs.existsSync(intentDir)) return []
    const ledgerPath = path.join(intentDir, 'ledger.events.jsonl')
    let sig = 'no-ledger'
    try {
      if (fs.existsSync(ledgerPath)) {
        const st = fs.statSync(ledgerPath)
        sig = `${st.mtimeMs}:${st.size}`
      }
    } catch {}
    const cacheKey = `${intentDir}::${sessionId || '*'}::${sig}`
    const hit = this._backfillCache.get(cacheKey)
    if (hit) return hit

    const events = buildBackfillActivityEvents({
      intentDir,
      dshHome: this.getDshHome(),
      snapshot,
      sessionIds: sessionId ? [sessionId] : null,
      extraSessionIds: sessionId ? [sessionId] : [],
    })
    this._backfillCache.set(cacheKey, events)
    while (this._backfillCache.size > 24) {
      const oldest = this._backfillCache.keys().next().value
      this._backfillCache.delete(oldest)
    }
    return events
  }

  _getFoldedActivity(workspacePath, snapshot, { sessionId = null, sinceTurn = null, includeBackfill = true } = {}) {
    const intentDir = this.getIntentTreeDir(workspacePath)
    const liveState = this.liveSessionTracker.getLiveState()
    const liveEvents = intentDir ? loadActivityEvents(intentDir, { sessionId, sinceTurn }) : []
    let mergedEvents = liveEvents
    if (includeBackfill && intentDir && !isGlobalWorkspaceId(workspacePath)) {
      const liveSids = new Set(liveEvents.map(e => e.sid))
      const backfilled = this._getBackfillEventsCached(workspacePath, intentDir, snapshot, { sessionId })
      const missingBackfill = backfilled.filter(ev => {
        if (liveSids.has(ev.sid)) return false
        if (sinceTurn && ev.turn && ev.turn < sinceTurn) return false
        return true
      })
      if (missingBackfill.length > 0) {
        mergedEvents = [...missingBackfill, ...liveEvents]
      }
    }
    return foldActivitySpans(mergedEvents, snapshot, {
      runningSessionIds: liveState.runningSet,
      targetWorkspace: workspacePath,
    })
  }

  _resolveTurnForActivity(sessionId, sourceAnchor = null) {
    const liveInfo = this.liveSessionTracker.getSessionTurnInfo(sessionId)
    if (liveInfo?.turn) {
      return {
        turn: liveInfo.turn,
        userMessageId: liveInfo.userMessageId || sourceAnchor?.messageId || null,
      }
    }
    if (sourceAnchor?.turn) {
      return {
        turn: sourceAnchor.turn,
        userMessageId: sourceAnchor.messageId || null,
      }
    }
    const anchor = this._resolveCreationAnchor({ sessionId })
    return {
      turn: anchor?.turn || 1,
      userMessageId: anchor?.messageId || null,
    }
  }

  getActivity(args = {}) {
    const liveState = this.liveSessionTracker.getLiveState()
    const runningSessionIds = liveState.runningIds
    let rawWs = ''
    try {
      rawWs = this.resolveWorkspacePath(args) || ''
    } catch {
      rawWs = typeof args.workspace === 'string' ? args.workspace.trim() : ''
    }
    const canonicalWs = rawWs ? this._canonicalizePath(rawWs) : ''
    if (!canonicalWs) {
      return {
        ok: true,
        workspace: '',
        revision: 0,
        runningSessionIds,
        currentTurnBySession: {},
        activeSpanBySession: {},
        spansBySession: {},
        touchesBySession: {},
        noiseTurnsBySession: {},
        trajectoryByNodeId: {},
      }
    }

    const intentDir = this.getIntentTreeDir(canonicalWs)
    const hasLedger =
      fs.existsSync(path.join(intentDir, 'ledger.events.jsonl')) ||
      fs.existsSync(path.join(intentDir, 'snapshot.json')) ||
      fs.existsSync(path.join(intentDir, 'activity.jsonl'))
    if (!hasLedger) {
      return {
        ok: true,
        workspace: canonicalWs,
        revision: 0,
        runningSessionIds,
        currentTurnBySession: {},
        activeSpanBySession: {},
        spansBySession: {},
        touchesBySession: {},
        noiseTurnsBySession: {},
        trajectoryByNodeId: {},
      }
    }

    try {
      const snapshot = loadWorkspaceSnapshot(canonicalWs, this._ledgerOpts())
      const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim() ? args.sessionId.trim() : null
      const sinceTurn = Number.isInteger(Number(args.sinceTurn)) && Number(args.sinceTurn) > 0
        ? Number(args.sinceTurn)
        : null
      const includeBackfill = args.includeBackfill !== false
      const folded = this._getFoldedActivity(canonicalWs, snapshot, {
        sessionId,
        sinceTurn,
        includeBackfill,
      })
      return {
        ok: true,
        workspace: snapshot.workspacePath || canonicalWs,
        revision: typeof snapshot.revision === 'number' ? snapshot.revision : 0,
        runningSessionIds,
        currentTurnBySession: folded.currentTurnBySession,
        activeSpanBySession: folded.activeSpanBySession,
        spansBySession: folded.spansBySession,
        touchesBySession: folded.touchesBySession,
        noiseTurnsBySession: folded.noiseTurnsBySession,
        trajectoryByNodeId: folded.trajectoryByNodeId,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.ctx?.logger?.warn?.(`[dsh-workspace-intent-tree] Failed to load activity for ${canonicalWs}: ${message}`)
      return {
        ok: false,
        error: {
          code: err?.code ?? 'ACTIVITY_LOAD_FAILED',
          message,
        },
        workspace: canonicalWs,
        revision: 0,
        runningSessionIds,
        currentTurnBySession: {},
        activeSpanBySession: {},
        spansBySession: {},
        touchesBySession: {},
        noiseTurnsBySession: {},
        trajectoryByNodeId: {},
      }
    }
  }

  computeSnapshotSessionLinks(snapshot) {
    const liveState = this.liveSessionTracker.getLiveState()
    const wsPath = snapshot?.workspacePath || ''
    const activityState = wsPath && !isGlobalWorkspaceId(wsPath)
      ? this._getFoldedActivity(wsPath, snapshot, { includeBackfill: true })
      : null
    const bindings = computeSessionBindings(
      snapshot,
      liveState.runningSet,
      liveState.metaBySession,
      liveState.focusBySession,
      activityState,
    )
    return {
      liveSessions: {
        runningIds: bindings.runningSessionIds,
        focusBySession: bindings.focusBySession,
        activeSpanBySession: activityState?.activeSpanBySession || {},
      },
      sessionBindings: {
        byNodeId: bindings.byNodeId,
        bySessionId: bindings.bySessionId,
        trajectoryByNodeId: activityState?.trajectoryByNodeId || {},
      },
      runningSessionIds: bindings.runningSessionIds,
      focusBySession: bindings.focusBySession,
      activeSpanBySession: activityState?.activeSpanBySession || {},
    }
  }

  getSessionLinks(args = {}) {
    const liveState = this.liveSessionTracker.getLiveState()
    const runningSessionIds = liveState.runningIds
    let rawWs = ''
    try {
      rawWs = this.resolveWorkspacePath(args) || ''
    } catch {
      rawWs = typeof args.workspace === 'string' ? args.workspace.trim() : ''
    }
    const canonicalWs = rawWs ? this._canonicalizePath(rawWs) : ''
    if (!canonicalWs) {
      return {
        ok: true,
        workspace: '',
        revision: 0,
        runningSessionIds,
        bySessionId: {},
        byNodeId: {},
      }
    }

    const intentDir = this.getIntentTreeDir(canonicalWs)
    const hasLedger =
      fs.existsSync(path.join(intentDir, 'ledger.events.jsonl')) ||
      fs.existsSync(path.join(intentDir, 'snapshot.json'))
    if (!hasLedger) {
      return {
        ok: true,
        workspace: canonicalWs,
        revision: 0,
        runningSessionIds,
        bySessionId: {},
        byNodeId: {},
      }
    }

    try {
      const snapshot = loadWorkspaceSnapshot(canonicalWs, this._ledgerOpts())
      const activityState = this._getFoldedActivity(canonicalWs, snapshot, { includeBackfill: true })
      const bindings = computeSessionBindings(
        snapshot,
        liveState.runningSet,
        liveState.metaBySession,
        liveState.focusBySession,
        activityState,
      )
      return {
        ok: true,
        workspace: snapshot.workspacePath || canonicalWs,
        revision: typeof snapshot.revision === 'number' ? snapshot.revision : 0,
        runningSessionIds: bindings.runningSessionIds,
        focusBySession: bindings.focusBySession,
        activeSpanBySession: activityState?.activeSpanBySession || {},
        bySessionId: bindings.bySessionId,
        byNodeId: bindings.byNodeId,
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.ctx?.logger?.warn?.(`[dsh-workspace-intent-tree] Failed to load session links for ${canonicalWs}: ${message}`)
      return {
        ok: false,
        error: {
          code: err?.code ?? 'SNAPSHOT_LOAD_FAILED',
          message,
          ...(err?.details ? { details: err.details } : {}),
        },
        workspace: canonicalWs,
        revision: 0,
        runningSessionIds,
        bySessionId: {},
        byNodeId: {},
      }
    }
  }

  _canonicalizePath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return ''
    const trimmed = rawPath.trim()
    if (!trimmed) return ''
    if (isGlobalWorkspaceId(trimmed)) return GLOBAL_WORKSPACE_ID
    try {
      return fs.realpathSync(path.resolve(trimmed))
    } catch {
      return path.resolve(trimmed)
    }
  }

  subscribe(workspacePath, listener) {
    if (typeof workspacePath === 'function') {
      listener = workspacePath
      workspacePath = '*'
    }
    if (typeof listener !== 'function') return () => {}

    let active = true
    if (!workspacePath || workspacePath === '*') {
      this._allListeners.add(listener)
      return () => {
        if (!active) return
        active = false
        this._allListeners.delete(listener)
      }
    }

    const key = this._canonicalizePath(workspacePath)
    let bucket = this._listeners.get(key)
    if (!bucket) {
      bucket = new Set()
      this._listeners.set(key, bucket)
    }
    bucket.add(listener)
    return () => {
      if (!active) return
      active = false
      const set = this._listeners.get(key)
      if (!set) return
      set.delete(listener)
      if (set.size === 0) this._listeners.delete(key)
    }
  }

  subscribeGlobal(listener) {
    return this.subscribe('*', listener)
  }

  _emitChange(event) {
    if (!event || !event.workspacePath) return
    const key = this._canonicalizePath(event.workspacePath)
    const enriched = {
      ...event,
      workspace: event.workspace || event.workspacePath,
      rev: typeof event.rev === 'number' ? event.rev : (typeof event.revision === 'number' ? event.revision : 0),
      ts: typeof event.ts === 'number' ? event.ts : Date.now(),
    }
    const scoped = this._listeners.get(key)
    if (scoped) {
      for (const fn of [...scoped]) {
        try { fn(enriched) } catch {}
      }
    }
    for (const fn of [...this._allListeners]) {
      try { fn(enriched) } catch {}
    }
  }

  async _mutate(workspacePath, opts, mutator, actionName = null) {
    const res = await mutateWorkspaceLedger(workspacePath, { ...this._ledgerOpts(), ...opts }, mutator)
    if (res && !res.idempotent && res.snapshot?.workspacePath) {
      const ts = Date.now()
      this._emitChange({
        type: 'revision',
        workspace: res.snapshot.workspacePath,
        workspacePath: res.snapshot.workspacePath,
        workspaceId: res.snapshot.workspaceId,
        rev: res.revision,
        revision: res.revision,
        action: actionName || opts?.action || 'mutation',
        actor: opts?.actor || 'system',
        ts,
        updatedAt: res.snapshot.updatedAt || new Date(ts).toISOString(),
      })
    }
    return res
  }

  resolveWorkspaceBySessionId(sessionId) {
    if (!sessionId || typeof sessionId !== 'string') return null
    const sid = sessionId.trim()
    if (!sid) return null

    // 1. Live agents registry
    const agents = getService(this.ctx, 'agents')
    if (agents) {
      try {
        if (typeof agents.get === 'function') {
          const ag = agents.get(sid)
          const cwd = ag?.session?.header?.cwd || ag?.cwd
          if (cwd && String(cwd).trim()) return String(cwd).trim()
        }
        if (typeof agents.list === 'function') {
          for (const ag of agents.list() ?? []) {
            const agId = ag?.id ?? ag?.session?.id ?? ag?.session?.header?.id
            if (agId === sid) {
              const cwd = ag?.session?.header?.cwd || ag?.cwd
              if (cwd && String(cwd).trim()) return String(cwd).trim()
            }
          }
        }
      } catch {}
    }

    // 2. Durable workspaceRegistry membership
    const wsReg = getService(this.ctx, 'workspaceRegistry')
    if (wsReg && typeof wsReg.list === 'function') {
      try {
        for (const ws of wsReg.list() ?? []) {
          if (ws?.path && Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sid)) {
            return String(ws.path).trim()
          }
        }
      } catch {}
    }

    // 3. Host sessions store / persistence
    const sessions = getService(this.ctx, 'sessions')
    if (sessions) {
      try {
        if (typeof sessions.get === 'function') {
          const s = sessions.get(sid)
          const cwd = s?.header?.cwd || s?.cwd
          if (cwd && String(cwd).trim()) return String(cwd).trim()
        }
        if (typeof sessions.list === 'function') {
          for (const s of sessions.list() ?? []) {
            const sId = s?.id ?? s?.header?.id
            if (sId === sid) {
              const cwd = s?.header?.cwd || s?.cwd
              if (cwd && String(cwd).trim()) return String(cwd).trim()
            }
          }
        }
      } catch {}
    }

    return null
  }

  _readSessionHeaderCwd(filePath) {
    const MAX_ZSTD_SYNC_BYTES = 2 * 1024 * 1024
    try {
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) return null
      const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`
      if (this._sessionHeaderCwdCache.has(cacheKey)) {
        return this._sessionHeaderCwdCache.get(cacheKey)
      }
      if (this._sessionHeaderCwdCache.size > 400) {
        this._sessionHeaderCwdCache.clear()
      }

      let firstLine = ''
      if (filePath.endsWith('.zstd')) {
        // Avoid synchronous full-file decompression of multi-MB compressed logs on the Node event loop.
        if (stat.size > MAX_ZSTD_SYNC_BYTES) {
          this._sessionHeaderCwdCache.set(cacheKey, null)
          return null
        }
        let rawText = ''
        if (typeof zlib.zstdDecompressSync === 'function') {
          try {
            const compressed = fs.readFileSync(filePath)
            const out = zlib.zstdDecompressSync(compressed)
            rawText = out.subarray(0, Math.min(out.length, 8192)).toString('utf8')
          } catch {}
        }
        if (!rawText) {
          try {
            const out = execFileSync('zstd', ['-dc', filePath], {
              maxBuffer: 8 * 1024 * 1024,
              stdio: ['ignore', 'pipe', 'ignore'],
            })
            rawText = out.subarray(0, Math.min(out.length, 8192)).toString('utf8')
          } catch {}
        }
        firstLine = rawText.split('\n')[0] || ''
      } else {
        const fd = fs.openSync(filePath, 'r')
        try {
          const buf = Buffer.alloc(4096)
          const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0)
          firstLine = buf.subarray(0, bytesRead).toString('utf8').split('\n')[0] || ''
        } finally {
          fs.closeSync(fd)
        }
      }

      let result = null
      if (firstLine && firstLine.trim().startsWith('{')) {
        const header = JSON.parse(firstLine)
        const cwd = header?.cwd || header?.header?.cwd
        const sessionId = header?.sessionId || header?.id || header?.header?.sessionId || null
        if (typeof cwd === 'string' && cwd.trim()) {
          result = {
            cwd: cwd.trim(),
            sessionId: typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : null,
          }
        }
      }
      this._sessionHeaderCwdCache.set(cacheKey, result)
      return result
    } catch {
      return null
    }
  }

  _collectKnownWorkspaceEntries() {
    const map = new Map()
    const add = (rawPath, extra = {}) => {
      if (!rawPath || typeof rawPath !== 'string') return
      const trimmed = rawPath.trim()
      if (!trimmed || isGlobalWorkspaceId(trimmed)) return
      try {
        const resolved = path.resolve(trimmed)
        if (!fs.existsSync(resolved)) return
        const real = fs.realpathSync(resolved)
        if (!fs.statSync(real).isDirectory()) return
        let entry = map.get(real)
        if (!entry) {
          const fallbackTitle = path.basename(real) || real
          const title = (typeof extra.title === 'string' && extra.title.trim())
            || (typeof extra.name === 'string' && extra.name.trim())
            || fallbackTitle
          entry = {
            path: real,
            title,
            name: title,
            workspaceId: (typeof extra.workspaceId === 'string' && extra.workspaceId.trim()) ? extra.workspaceId.trim() : null,
            sessionIds: new Set(),
            hasCustomTitle: Boolean((extra.title && String(extra.title).trim()) || (extra.name && String(extra.name).trim())),
          }
          map.set(real, entry)
        } else {
          if (!entry.workspaceId && extra.workspaceId && String(extra.workspaceId).trim()) {
            entry.workspaceId = String(extra.workspaceId).trim()
          }
          const incomingTitle = (typeof extra.title === 'string' && extra.title.trim())
            || (typeof extra.name === 'string' && extra.name.trim())
            || ''
          if (!entry.hasCustomTitle && incomingTitle) {
            entry.title = incomingTitle
            entry.name = incomingTitle
            entry.hasCustomTitle = true
          }
        }
        if (extra.sessionId && String(extra.sessionId).trim()) {
          entry.sessionIds.add(String(extra.sessionId).trim())
        }
        if (Array.isArray(extra.sessionIds)) {
          for (const sid of extra.sessionIds) {
            if (sid && String(sid).trim()) entry.sessionIds.add(String(sid).trim())
          }
        }
      } catch {}
    }

    // 1. Live DSH workspaceRegistry (preserves user-defined ordering & workspaceId/title)
    const wsReg = getService(this.ctx, 'workspaceRegistry')
    if (wsReg && typeof wsReg.list === 'function') {
      try {
        for (const ws of wsReg.list() ?? []) {
          if (ws?.path) {
            add(ws.path, {
              title: ws.title || ws.name || '',
              workspaceId: ws.id || ws.workspaceId || null,
              sessionIds: Array.isArray(ws.sessionIds) ? ws.sessionIds : [],
            })
          }
        }
      } catch {}
    }

    // 2. Durable <dshHome>/storages/workspace.json + <dshHome>/workspaces/ + <dshHome>/sessions/
    for (const item of this._discoverDshHomeWorkspaces()) {
      add(item.path, {
        title: item.title || item.name || '',
        workspaceId: item.workspaceId || null,
        sessionId: item.sessionId || null,
        sessionIds: item.sessionIds || [],
      })
    }

    // 3. Live agents & sessions
    const agents = getService(this.ctx, 'agents')
    if (agents && typeof agents.list === 'function') {
      try {
        for (const ag of agents.list() ?? []) {
          const cwd = ag?.session?.header?.cwd || ag?.cwd
          const sid = ag?.session?.id || ag?.sessionId || ag?.id || null
          if (cwd) add(cwd, { sessionId: sid })
        }
      } catch {}
    }

    const sessions = getService(this.ctx, 'sessions')
    if (sessions && typeof sessions.list === 'function') {
      try {
        for (const s of sessions.list() ?? []) {
          const cwd = s?.header?.cwd || s?.cwd
          const sid = s?.id || s?.sessionId || null
          if (cwd) add(cwd, { sessionId: sid })
        }
      } catch {}
    }

    // 4. Configured extraWorkspaces
    for (const p of this.extraWorkspaces) {
      if (typeof p === 'string') add(p)
      else if (p && typeof p === 'object' && p.path) {
        add(p.path, {
          title: p.title || p.name || '',
          workspaceId: p.workspaceId || p.id || null,
        })
      }
    }

    // 5. Fallback defaultWorkspace
    add(this.defaultWorkspace)

    return Array.from(map.values())
  }

  listKnownWorkspaces() {
    const entries = this._collectKnownWorkspaceEntries()
    const ledgerOpts = this._ledgerOpts()
    const liveState = this.liveSessionTracker.getLiveState()
    const liveRunningByWs = new Map()
    for (const sid of liveState.runningIds ?? []) {
      const meta = liveState.metaBySession?.get(sid)
      const cwd = meta?.cwd ? this._canonicalizePath(meta.cwd) : null
      if (!cwd) continue
      let list = liveRunningByWs.get(cwd)
      if (!list) {
        list = []
        liveRunningByWs.set(cwd, list)
      }
      list.push(sid)
    }
    const result = []

    for (const entry of entries) {
      const real = entry.path
      const eventsPath = path.join(real, '.intent-tree', 'ledger.events.jsonl')
      const snapshotPath = path.join(real, '.intent-tree', 'snapshot.json')
      const initialized = fs.existsSync(eventsPath) || fs.existsSync(snapshotPath)
      const hasCatnest = fs.existsSync(path.join(real, 'boot.md')) || fs.existsSync(path.join(real, '.catnest', 'boot.md'))

      let resolvedWsId = entry.workspaceId
      if (!resolvedWsId) {
        try {
          resolvedWsId = resolveWorkspaceIdentity(real, ledgerOpts).workspaceId
        } catch {
          resolvedWsId = null
        }
      }

      const liveRunningSet = new Set(liveRunningByWs.get(real) ?? [])
      for (const sid of entry.sessionIds) {
        if (liveState.runningSet?.has(sid)) liveRunningSet.add(sid)
      }
      const liveRunningIds = Array.from(liveRunningSet).sort()
      for (const sid of liveRunningIds) entry.sessionIds.add(sid)

      let revision = 0
      let intentCount = 0
      let runningCount = 0
      let needsDecisionCount = 0
      let correctionCount = 0
      let blockedCount = 0
      let debtCount = 0
      let acceptedCount = 0
      let openCount = 0
      let totalCount = 0
      let activeCount = 0
      let activeRoots = 0
      let isEmpty = true
      let isDormant = false
      let lastActivityAt = 0

      if (initialized) {
        try {
          const snap = loadWorkspaceSnapshot(real, { ...ledgerOpts, createIfMissing: false })
          const computed = this._computeWorkspaceStats(snap)
          revision = typeof snap.revision === 'number' ? snap.revision : 0
          intentCount = computed.stats.intentCount
          runningCount = computed.stats.runningCount
          needsDecisionCount = computed.stats.needsDecisionCount
          debtCount = computed.stats.debtCount
          acceptedCount = computed.stats.acceptedCount
          correctionCount = snap?.counts?.correction ?? (snap.nodes ?? []).filter(n => n.status === 'correction').length
          blockedCount = snap?.counts?.blocked ?? (snap.nodes ?? []).filter(n => n.status === 'blocked').length
          openCount = computed.stats.openTotal
          totalCount = computed.stats.totalNodes
          activeCount = runningCount + needsDecisionCount + correctionCount + blockedCount
          activeRoots = computed.stats.activeRoots
          isEmpty = computed.isEmpty
          isDormant = computed.isDormant
          lastActivityAt = this._computeLastActivityAt(snap, real)
        } catch {}
      }

      result.push({
        workspaceId: resolvedWsId,
        path: real,
        title: entry.title,
        name: entry.name,
        initialized,
        hasIntentTree: initialized,
        hasCatnest,
        revision,
        activeCount,
        intentCount,
        runningCount,
        debtCount,
        needsDecisionCount,
        correctionCount,
        blockedCount,
        acceptedCount,
        openCount,
        totalCount,
        activeRoots,
        isEmpty,
        isDormant,
        lastActivityAt,
        sessionIds: Array.from(entry.sessionIds),
        liveRunningIds,
      })
    }

    return result
  }

  _formatWorkspaceCandidates(entries = null) {
    const list = entries || this._collectKnownWorkspaceEntries()
    return list.slice(0, 30).map(w => ({
      workspaceId: w.workspaceId || null,
      title: w.title || w.name || path.basename(w.path),
      path: w.path,
    }))
  }

  _listKnownWorkspaceMetas() {
    const entries = this._collectKnownWorkspaceEntries()
    const ledgerOpts = this._ledgerOpts()
    return entries.map(entry => {
      let workspaceId = entry.workspaceId
      if (!workspaceId) {
        try {
          workspaceId = resolveWorkspaceIdentity(entry.path, ledgerOpts).workspaceId
        } catch {
          workspaceId = null
        }
      }
      return {
        workspaceId,
        path: entry.path,
        title: entry.title,
        name: entry.name,
      }
    })
  }

  resolveWorkspacePath(args = {}) {
    if (isGlobalWorkspaceId(args.workspace) || isGlobalWorkspaceId(args.workspaceId)) {
      return GLOBAL_WORKSPACE_ID
    }
    if (typeof args.scope === 'string' && args.scope.trim().toLowerCase() === 'global') {
      return GLOBAL_WORKSPACE_ID
    }

    const callerCwd = (typeof args.cwd === 'string' && args.cwd.trim()) ? args.cwd.trim() : null

    if (args.workspace && String(args.workspace).trim()) {
      const raw = String(args.workspace).trim()

      // 1. Absolute path -> validate directly on disk
      if (path.isAbsolute(raw)) {
        const resolved = path.resolve(raw)
        if (fs.existsSync(resolved)) {
          const real = fs.realpathSync(resolved)
          if (!fs.statSync(real).isDirectory()) {
            throw new IntentTreeError('INVALID_INPUT', `Workspace path is not a directory: ${real}`)
          }
          return real
        }
        throw new IntentTreeError(
          'UNKNOWN_WORKSPACE',
          `Workspace directory does not exist: ${resolved}`,
          { requested: raw, candidates: this._formatWorkspaceCandidates() },
        )
      }

      // 2. Explicit relative path syntax (".", "..", "./x", "../x", "a/b") -> resolve against caller session cwd (never arbitrary host cwd)
      const looksLikeRelPath = raw === '.' || raw === '..' || raw.startsWith('./') || raw.startsWith('../') || raw.includes('/') || raw.includes(path.sep)
      if (looksLikeRelPath) {
        const anchor = callerCwd
          || (args.sessionId ? this.resolveWorkspaceBySessionId(String(args.sessionId).trim()) : null)
          || this.defaultWorkspace
        const resolved = path.resolve(anchor, raw)
        if (fs.existsSync(resolved)) {
          const real = fs.realpathSync(resolved)
          if (!fs.statSync(real).isDirectory()) {
            throw new IntentTreeError('INVALID_INPUT', `Workspace path is not a directory: ${real}`)
          }
          return real
        }
        throw new IntentTreeError(
          'UNKNOWN_WORKSPACE',
          `Workspace path "${raw}" (resolved from "${anchor}" -> "${resolved}") does not exist`,
          { requested: raw, resolved, baseCwd: anchor, candidates: this._formatWorkspaceCandidates() },
        )
      }

      // 3. Bare identifier: workspaceId -> relative subdirectory of callerCwd -> unique directory basename or title
      // Use lightweight metadata entries (no full-machine snapshot replay).
      const known = this._listKnownWorkspaceMetas()

      const exactIdMatch = known.find(w => w.workspaceId === raw)
      if (exactIdMatch) return exactIdMatch.path

      const wsReg = getService(this.ctx, 'workspaceRegistry')
      if (wsReg && typeof wsReg.get === 'function') {
        try {
          const regWs = wsReg.get(raw)
          if (regWs?.path && fs.existsSync(regWs.path) && fs.statSync(regWs.path).isDirectory()) {
            return fs.realpathSync(regWs.path)
          }
        } catch {}
      }

      if (callerCwd) {
        const subCandidate = path.resolve(callerCwd, raw)
        if (fs.existsSync(subCandidate) && fs.statSync(subCandidate).isDirectory()) {
          return fs.realpathSync(subCandidate)
        }
      }

      const exactMatches = known.filter(w =>
        w.title === raw || w.name === raw || path.basename(w.path) === raw,
      )
      if (exactMatches.length === 1) return exactMatches[0].path
      if (exactMatches.length > 1) {
        throw new IntentTreeError(
          'AMBIGUOUS_WORKSPACE',
          `Workspace "${raw}" matches ${exactMatches.length} workspaces; please specify full path or workspaceId`,
          { requested: raw, matches: this._formatWorkspaceCandidates(exactMatches) },
        )
      }

      const lower = raw.toLowerCase()
      const ciMatches = known.filter(w =>
        (w.title && w.title.toLowerCase() === lower)
        || (w.name && w.name.toLowerCase() === lower)
        || path.basename(w.path).toLowerCase() === lower,
      )
      if (ciMatches.length === 1) return ciMatches[0].path
      if (ciMatches.length > 1) {
        throw new IntentTreeError(
          'AMBIGUOUS_WORKSPACE',
          `Workspace "${raw}" matches ${ciMatches.length} workspaces; please specify full path or workspaceId`,
          { requested: raw, matches: this._formatWorkspaceCandidates(ciMatches) },
        )
      }

      throw new IntentTreeError(
        'UNKNOWN_WORKSPACE',
        `Workspace "${raw}" not found (call action="list_workspaces" to inspect available workspaces)`,
        { requested: raw, candidates: this._formatWorkspaceCandidates(known) },
      )
    }

    if (args.workspaceId && String(args.workspaceId).trim()) {
      const targetWsId = String(args.workspaceId).trim()
      const wsReg = getService(this.ctx, 'workspaceRegistry')
      if (wsReg) {
        try {
          if (typeof wsReg.get === 'function') {
            const ws = wsReg.get(targetWsId)
            if (ws?.path && fs.existsSync(ws.path) && fs.statSync(ws.path).isDirectory()) {
              return fs.realpathSync(ws.path)
            }
          }
          if (typeof wsReg.list === 'function') {
            const match = (wsReg.list() ?? []).find(
              w => w?.id === targetWsId || w?.workspaceId === targetWsId,
            )
            if (match?.path && fs.existsSync(match.path) && fs.statSync(match.path).isDirectory()) {
              return fs.realpathSync(match.path)
            }
          }
        } catch {}
      }
      const known = this._listKnownWorkspaceMetas()
      const byKnown = known.find(w => w.workspaceId === targetWsId)
      if (byKnown) return byKnown.path
      throw new IntentTreeError(
        'UNKNOWN_WORKSPACE',
        `Workspace ID "${targetWsId}" not found (call action="list_workspaces" to inspect available workspaces)`,
        { requestedWorkspaceId: targetWsId, candidates: this._formatWorkspaceCandidates(known) },
      )
    }

    if (args.sessionId && String(args.sessionId).trim()) {
      const bySession = this.resolveWorkspaceBySessionId(String(args.sessionId).trim())
      if (bySession) return bySession
    }
    if (callerCwd) {
      try {
        if (fs.existsSync(callerCwd) && fs.statSync(callerCwd).isDirectory()) {
          return fs.realpathSync(callerCwd)
        }
      } catch {}
      return callerCwd
    }
    const known = this._collectKnownWorkspaceEntries()
    if (known.length > 0) return known[0].path
    return this.defaultWorkspace
  }

  async _dispatchInspectorSession(dispatchCtx) {
    if (this.inspectorDispatcher) {
      return this.inspectorDispatcher(dispatchCtx)
    }

    const sc = getService(this.ctx, 'sessionController')
    if (!sc || typeof sc.create !== 'function' || typeof sc.prompt !== 'function') {
      throw new IntentTreeError(
        'INSPECTOR_DISPATCH_UNAVAILABLE',
        'DSH Host 会话调度器（sessionController）不可用，无法派驻独立督察猫会话；拒绝伪造静态报告',
      )
    }

    // Never pass virtual sentinel '__global__' as a filesystem cwd to sessionController.create!
    const isGlobal = isGlobalWorkspaceId(dispatchCtx.workspacePath)
    let createReq
    if (isGlobal) {
      const candidates = [
        dispatchCtx.callerCwd,
        this.defaultWorkspace,
        process.cwd(),
      ].filter(p => typeof p === 'string' && p.trim() && !isGlobalWorkspaceId(p))
      let safeCwd = null
      for (const c of candidates) {
        try {
          const real = fs.realpathSync(path.resolve(c))
          if (fs.statSync(real).isDirectory()) {
            safeCwd = real
            break
          }
        } catch {}
      }
      if (!safeCwd) {
        safeCwd = getGlobalIntentTreeDir(this._ledgerOpts())
        if (!fs.existsSync(safeCwd)) fs.mkdirSync(safeCwd, { recursive: true })
      }
      createReq = { cwd: safeCwd }
    } else {
      // Match registered workspaceId if available; never pass an existing sessionId so the inspector is strictly brand-new.
      let workspaceId
      const wsReg = getService(this.ctx, 'workspaceRegistry')
      if (wsReg && typeof wsReg.list === 'function') {
        try {
          const match = (wsReg.list() ?? []).find(w => {
            if (!w?.path) return false
            try { return fs.realpathSync(w.path) === dispatchCtx.workspacePath } catch { return w.path === dispatchCtx.workspacePath }
          })
          if (match?.id) workspaceId = match.id
        } catch {}
      }

      createReq = workspaceId
        ? { workspaceId }
        : { cwd: dispatchCtx.workspacePath }
    }

    const created = await sc.create(createReq)
    const inspectorSessionId = created?.sessionId ? String(created.sessionId).trim() : ''
    if (!inspectorSessionId) {
      throw new IntentTreeError(
        'INSPECTOR_DISPATCH_UNAVAILABLE',
        'DSH Host sessionController.create 未返回有效 inspectorSessionId',
      )
    }

    // Guard against accidental session reuse of the inspected holder or requester
    if (
      (dispatchCtx.node.holder && inspectorSessionId === dispatchCtx.node.holder) ||
      (dispatchCtx.requestedBy && inspectorSessionId === dispatchCtx.requestedBy)
    ) {
      throw new IntentTreeError(
        'FORBIDDEN_SELF_INSPECT',
        `调度器返回了非独立会话 (${inspectorSessionId})，拒绝复用被审会话`,
      )
    }

    const title = `🐾 督察 · ${dispatchCtx.node.title}`
    if (typeof sc.rename === 'function') {
      try {
        await sc.rename({ sessionId: inspectorSessionId, title })
      } catch {}
    }

    const overrideSpec = dispatchCtx.inspectorModel
      || dispatchCtx.inspectorProvider
      || dispatchCtx.inspectorReasoningEffort !== undefined
      ? {
          provider: dispatchCtx.inspectorProvider,
          model: dispatchCtx.inspectorModel,
          reasoningEffort: dispatchCtx.inspectorReasoningEffort,
        }
      : null
    const targetModel = overrideSpec
      ? normalizeInspectorModelSpec(overrideSpec, this.inspectorModel || DEFAULT_INSPECTOR_MODEL)
      : (this.inspectorModel ? { ...this.inspectorModel } : null)

    let selectedModel = null
    if (targetModel && typeof sc.selectModel === 'function') {
      await sc.selectModel({
        sessionId: inspectorSessionId,
        provider: targetModel.provider,
        model: targetModel.model,
        ...(targetModel.reasoningEffort ? { reasoningEffort: targetModel.reasoningEffort } : {}),
      })
      selectedModel = targetModel
    }

    const promptText = buildInspectorBrief(dispatchCtx)
    const requestId = `intent-tree-inspect-${dispatchCtx.inspectionId}-${randomUUID().slice(0, 8)}`
    const abort = new AbortController()
    await sc.prompt(
      {
        requestId,
        sessionId: inspectorSessionId,
        mode: 'queue',
        content: [{ type: 'text', text: promptText }],
        clientTimeZone: 'Asia/Shanghai',
      },
      abort.signal,
    )

    return { inspectorSessionId, title, selectedModel }
  }

  async _notifySession(sessionId, text, meta = {}) {
    if (this.sessionNotifier) {
      const custom = await this.sessionNotifier({ sessionId, text, ...meta })
      if (custom && typeof custom === 'object' && custom.status) return custom
      return { status: custom ? 'notified' : 'session_inactive' }
    }

    const sc = getService(this.ctx, 'sessionController')
    if (!sc || typeof sc.prompt !== 'function') {
      return { status: 'session_inactive', reason: 'session_controller_unavailable' }
    }

    try {
      const requestId = `intent-tree-decide-${meta.decisionId || shortId('NTF')}-${randomUUID().slice(0, 8)}`
      const abort = new AbortController()
      await sc.prompt(
        {
          requestId,
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
          clientTimeZone: 'Asia/Shanghai',
        },
        abort.signal,
      )
      return { status: 'notified' }
    } catch (err) {
      return {
        status: 'session_inactive',
        reason: err instanceof Error ? err.message : String(err),
      }
    }
  }

  saveViewState(args = {}) {
    const workspacePath = this.resolveWorkspacePath(args)
    const viewState = saveWorkspaceViewState(workspacePath, {
      expandedRuleRootIds: args.expandedRuleRootIds,
      collapsedNodeIds: args.collapsedNodeIds,
      expandedOverrideNodeIds: args.expandedOverrideNodeIds,
    }, this._ledgerOpts())
    return { ok: true, workspacePath, viewState }
  }

  saveGlobalViewState(patch = {}) {
    const viewState = saveGlobalViewState(patch, this._ledgerOpts())
    return { ok: true, viewState }
  }

  loadGlobalViewState() {
    return loadGlobalViewState(this._ledgerOpts())
  }

  _discoverDshHomeWorkspaces() {
    const found = []
    const dshHome = this.getDshHome()
    if (!dshHome || !fs.existsSync(dshHome)) return found

    // 1. <dshHome>/storages/workspace.json (DSH durable workspace registry)
    const wsJsonPath = path.join(dshHome, 'storages', 'workspace.json')
    if (fs.existsSync(wsJsonPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(wsJsonPath, 'utf8'))
        const tableWs = parsed?.tables?.workspaces
        if (tableWs && typeof tableWs === 'object') {
          for (const [key, rec] of Object.entries(tableWs)) {
            if (rec?.path && typeof rec.path === 'string') {
              found.push({
                path: rec.path,
                title: rec.title || rec.name || '',
                name: rec.title || rec.name || '',
                workspaceId: rec.id || rec.workspaceId || key || null,
                sessionIds: Array.isArray(rec.sessionIds) ? rec.sessionIds : [],
              })
            }
          }
        }
        if (Array.isArray(parsed?.workspaces)) {
          for (const rec of parsed.workspaces) {
            if (rec?.path && typeof rec.path === 'string') {
              found.push({
                path: rec.path,
                title: rec.title || rec.name || '',
                name: rec.title || rec.name || '',
                workspaceId: rec.id || rec.workspaceId || null,
                sessionIds: Array.isArray(rec.sessionIds) ? rec.sessionIds : [],
              })
            }
          }
        }
      } catch {}
    }

    // 2. <dshHome>/workspaces/ (optional workspace metadata/dirs)
    const wsDir = path.join(dshHome, 'workspaces')
    if (fs.existsSync(wsDir)) {
      try {
        const entries = fs.readdirSync(wsDir, { withFileTypes: true }).slice(0, 80)
        for (const ent of entries) {
          const full = path.join(wsDir, ent.name)
          if (ent.isFile() && ent.name.endsWith('.json')) {
            try {
              const rec = JSON.parse(fs.readFileSync(full, 'utf8'))
              if (rec?.path && typeof rec.path === 'string') {
                found.push({
                  path: rec.path,
                  title: rec.title || rec.name || '',
                  name: rec.title || rec.name || '',
                  workspaceId: rec.id || rec.workspaceId || null,
                })
              }
            } catch {}
          } else if (ent.isDirectory() && fs.existsSync(path.join(full, '.intent-tree'))) {
            found.push({ path: full, title: ent.name, name: ent.name })
          }
        }
      } catch {}
    }

    // 3. <dshHome>/sessions/ (supports DSH v4 workspace-slug buckets `--slug--/<sid>/session.v4.jsonl(.zstd)`,
    //    hash buckets `<2-char>/<sid>/session.v4.jsonl(.zstd)`, direct `<sid>/session.v4.jsonl(.zstd)`, and legacy `<dir>/*.jsonl`)
    const sessionsDir = path.join(dshHome, 'sessions')
    if (fs.existsSync(sessionsDir)) {
      try {
        const MAX_TOP_BUCKETS = 200
        const MAX_PER_HASH_BUCKET = 24
        const topDirs = fs.readdirSync(sessionsDir, { withFileTypes: true })
          .filter(ent => ent.isDirectory() && !ent.name.startsWith('.'))
          .slice(0, MAX_TOP_BUCKETS)

        const collectV4Candidates = (parentDir, childNames) => {
          const candidates = []
          for (const childName of childNames) {
            const sessDir = path.join(parentDir, childName)
            const v4Path = path.join(sessDir, 'session.v4.jsonl')
            if (fs.existsSync(v4Path)) {
              try {
                const st = fs.statSync(v4Path)
                if (st.isFile() && st.size > 0) {
                  candidates.push({ filePath: v4Path, sid: childName, isZstd: false, size: st.size })
                  continue
                }
              } catch {}
            }
            const v4ZstdPath = path.join(sessDir, 'session.v4.jsonl.zstd')
            if (fs.existsSync(v4ZstdPath)) {
              try {
                const st = fs.statSync(v4ZstdPath)
                if (st.isFile() && st.size > 0) {
                  candidates.push({ filePath: v4ZstdPath, sid: childName, isZstd: true, size: st.size })
                }
              } catch {}
            }
          }
          // Prefer uncompressed .jsonl first, then smallest .zstd file to keep header parsing instant.
          candidates.sort((a, b) => {
            if (a.isZstd !== b.isZstd) return a.isZstd ? 1 : -1
            return a.size - b.size
          })
          return candidates
        }

        for (const ent of topDirs) {
          const subDir = path.join(sessionsDir, ent.name)
          try {
            // 3a. Direct v4 session folder: <sessions>/<sessionId>/session.v4.jsonl(.zstd)
            const directV4 = path.join(subDir, 'session.v4.jsonl')
            const directV4Zstd = path.join(subDir, 'session.v4.jsonl.zstd')
            if (fs.existsSync(directV4)) {
              const parsed = this._readSessionHeaderCwd(directV4)
              if (parsed?.cwd) found.push({ path: parsed.cwd, name: '', sessionId: parsed.sessionId || ent.name })
              continue
            }
            if (fs.existsSync(directV4Zstd)) {
              const parsed = this._readSessionHeaderCwd(directV4Zstd)
              if (parsed?.cwd) found.push({ path: parsed.cwd, name: '', sessionId: parsed.sessionId || ent.name })
              continue
            }

            const entries = fs.readdirSync(subDir, { withFileTypes: true })
            // 3b. Legacy <sessions>/<dir>/*.jsonl
            const legacyJsonls = entries
              .filter(e => e.isFile() && e.name.endsWith('.jsonl'))
              .map(e => e.name)
              .sort()
              .reverse()
            if (legacyJsonls.length > 0) {
              const parsed = this._readSessionHeaderCwd(path.join(subDir, legacyJsonls[0]))
              if (parsed?.cwd) found.push({ path: parsed.cwd, name: '', sessionId: parsed.sessionId || ent.name })
            }

            const childDirs = entries
              .filter(e => e.isDirectory() && !e.name.startsWith('.'))
              .map(e => e.name)
            if (childDirs.length === 0) continue

            // 3c. Workspace-slug bucket (e.g. `--root-pvz--`): all sessions inside share one workspace cwd ->
            //     pick the fastest header (plain .jsonl or smallest .zstd) and stop on the first valid cwd!
            const isWorkspaceSlugBucket = ent.name.startsWith('--')
            if (isWorkspaceSlugBucket) {
              const candidates = collectV4Candidates(subDir, childDirs.slice(0, 120))
              for (const cand of candidates) {
                const parsed = this._readSessionHeaderCwd(cand.filePath)
                if (parsed?.cwd) {
                  found.push({
                    path: parsed.cwd,
                    name: '',
                    sessionId: parsed.sessionId || cand.sid,
                  })
                  break
                }
              }
            } else {
              // 3d. Generic/hash bucket (e.g. `<2-char>/<sid>/session.v4.jsonl(.zstd)`): per-bucket cap prevents cross-bucket starvation.
              const candidates = collectV4Candidates(subDir, childDirs.slice(0, MAX_PER_HASH_BUCKET))
              for (const cand of candidates) {
                const parsed = this._readSessionHeaderCwd(cand.filePath)
                if (parsed?.cwd) {
                  found.push({
                    path: parsed.cwd,
                    name: '',
                    sessionId: parsed.sessionId || cand.sid,
                  })
                }
              }
            }
          } catch {}
        }
      } catch {}
    }

    return found
  }

  discoverFederatedWorkspaces(globalSnapshot = null) {
    const map = new Map()
    const tryAdd = (rawPath, name = '') => {
      if (!rawPath || typeof rawPath !== 'string') return
      const trimmed = rawPath.trim()
      if (!trimmed || isGlobalWorkspaceId(trimmed)) return
      try {
        const real = fs.realpathSync(path.resolve(trimmed))
        const stat = fs.statSync(real)
        if (!stat.isDirectory()) return
        const intentDir = path.join(real, '.intent-tree')
        if (!fs.existsSync(intentDir) || !fs.statSync(intentDir).isDirectory()) return
        if (!map.has(real)) {
          map.set(real, {
            workspace: real,
            name: (typeof name === 'string' && name.trim()) ? name.trim() : (path.basename(real) || real),
          })
        }
      } catch {}
    }

    for (const kw of this._collectKnownWorkspaceEntries()) {
      tryAdd(kw.path, kw.title || kw.name)
    }

    // Also include any existing workspace referenced via ws:<ws>::<nodeId> in the global ledger
    if (globalSnapshot && Array.isArray(globalSnapshot.nodes)) {
      for (const n of globalSnapshot.nodes) {
        for (const ref of [...(n.dependsOn ?? []), ...(n.relatesTo ?? [])]) {
          const parsed = parseCrossWorkspaceRef(ref)
          if (parsed && !isGlobalWorkspaceId(parsed.workspace)) {
            tryAdd(parsed.workspace)
          }
        }
      }
    }

    return Array.from(map.values())
  }

  _computeLastActivityAt(snapshot, workspacePath) {
    let maxMs = 0
    const bumpIso = (iso) => {
      if (!iso || typeof iso !== 'string') return
      const ms = Date.parse(iso)
      if (Number.isFinite(ms) && ms > maxMs) maxMs = ms
    }
    for (const n of snapshot?.nodes ?? []) {
      bumpIso(n.updatedAt)
      bumpIso(n.createdAt)
    }
    for (const n of snapshot?.archivedNodes ?? []) {
      bumpIso(n.archivedAt)
      bumpIso(n.updatedAt)
      bumpIso(n.createdAt)
    }
    for (const o of snapshot?.open ?? []) {
      bumpIso(o.createdAt)
    }
    if ((snapshot?.revision ?? 0) > 0) {
      try {
        const intentDir = this.getIntentTreeDir(workspacePath)
        const eventsFile = path.join(intentDir, 'ledger.events.jsonl')
        if (fs.existsSync(eventsFile)) {
          const mtimeMs = Math.floor(fs.statSync(eventsFile).mtimeMs)
          if (mtimeMs > maxMs) maxMs = mtimeMs
        }
      } catch {}
    }
    return maxMs
  }

  _computeWorkspaceStats(snapshot) {
    const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
    const open = Array.isArray(snapshot?.open) ? snapshot.open : []
    const activeIdSet = new Set(activeNodes.map(n => n.id))
    const openUnanchored = open.filter(o => !o?.anchorNodeId || !activeIdSet.has(o.anchorNodeId)).length
    const activeRoots = Array.isArray(snapshot?.mainRootIds)
      ? snapshot.mainRootIds.length
      : activeNodes.filter(n => !n.parentId || !activeIdSet.has(n.parentId)).length

    const intentCount = snapshot?.counts?.intent ?? activeNodes.filter(n => isIntentNode(n)).length
    const runningCount = snapshot?.counts?.running ?? activeNodes.filter(n => !isIntentNode(n) && n.status === 'running').length
    const needsDecisionCount = snapshot?.counts?.needs_decision ?? activeNodes.filter(n => n.status === 'needs_decision').length
    const debtCount = snapshot?.counts?.debt ?? activeNodes.filter(n => !isIntentNode(n) && n.status === 'debt').length
    const acceptedCount = snapshot?.counts?.accepted ?? activeNodes.filter(n => !isIntentNode(n) && n.status === 'accepted').length

    const stats = {
      totalNodes: activeNodes.length,
      activeRoots,
      intentCount,
      runningCount,
      needsDecisionCount,
      debtCount,
      acceptedCount,
      openTotal: open.length,
      openUnanchored,
    }
    const isEmpty = stats.totalNodes === 0 && stats.openTotal === 0
    const isDormant = !isEmpty &&
      stats.intentCount === 0 &&
      stats.runningCount === 0 &&
      stats.needsDecisionCount === 0 &&
      stats.activeRoots === 0 &&
      stats.openUnanchored === 0
    const defaultExpanded = stats.runningCount > 0 || stats.needsDecisionCount > 0 || stats.intentCount > 0

    return { stats, isEmpty, isDormant, defaultExpanded }
  }

  _extractCrossWorkspaceLinks(globalSnapshot, workspaceEntries) {
    const links = []
    const seen = new Set()
    const sources = [
      { workspace: GLOBAL_WORKSPACE_ID, snapshot: globalSnapshot },
      ...workspaceEntries.map(w => ({ workspace: w.workspace, snapshot: w.snapshot })),
    ]

    const nodeLookup = new Map()
    for (const src of sources) {
      const wsMap = new Map()
      for (const n of src.snapshot?.nodes ?? []) {
        if (n?.id) wsMap.set(n.id, n)
      }
      for (const n of src.snapshot?.archivedNodes ?? []) {
        if (n?.id && !wsMap.has(n.id)) wsMap.set(n.id, n)
      }
      nodeLookup.set(src.workspace, wsMap)
    }

    const depCache = new Map()
    const ledgerOpts = this._ledgerOpts()

    for (const src of sources) {
      const nodes = Array.isArray(src.snapshot?.nodes) ? src.snapshot.nodes : []
      for (const n of nodes) {
        if (!n || !n.id || n.archivedReason) continue
        const pushRef = (rawRef, kind) => {
          const parsed = parseCrossWorkspaceRef(rawRef)
          if (!parsed) return
          const toWorkspace = isGlobalWorkspaceId(parsed.workspace)
            ? GLOBAL_WORKSPACE_ID
            : this._canonicalizePath(parsed.workspace)
          const prefix = kind === 'depends_on' ? 'xdep' : 'xrel'
          const id = `${prefix}:${src.workspace}::${n.id}->${toWorkspace}::${parsed.nodeId}`
          if (seen.has(id)) return
          seen.add(id)

          let toNode = nodeLookup.get(toWorkspace)?.get(parsed.nodeId) || null
          let toTitle = toNode?.title || null
          let toStatus = toNode
            ? (toNode.archivedReason ? `archived:${toNode.archivedReason}` : toNode.status)
            : null
          let satisfied
          if (kind === 'depends_on') {
            if (toNode) {
              satisfied = isDependencySatisfied(toNode, null)
            } else {
              const checked = resolveCrossWorkspaceDepStatus(rawRef, { ...ledgerOpts, cache: depCache })
              satisfied = Boolean(checked.satisfied)
              toTitle = toTitle || checked.title || null
              toStatus = toStatus || checked.status || null
            }
          } else if (!toNode) {
            const checked = resolveCrossWorkspaceDepStatus(rawRef, { ...ledgerOpts, cache: depCache })
            toTitle = toTitle || checked.title || null
            toStatus = toStatus || checked.status || null
          }

          links.push({
            id,
            fromWorkspace: src.workspace,
            fromNodeId: n.id,
            ...(n.title ? { fromTitle: n.title } : {}),
            toWorkspace,
            toNodeId: parsed.nodeId,
            ...(toTitle ? { toTitle } : {}),
            ...(toStatus ? { toStatus } : {}),
            ...(satisfied !== undefined ? { satisfied } : {}),
            kind,
          })
        }
        for (const dep of n.dependsOn ?? []) pushRef(dep, 'depends_on')
        for (const rel of n.relatesTo ?? []) pushRef(rel, 'relates_to')
      }
    }
    return links
  }

  _buildWorkspaceOneLineSummary(name, stats, { isEmpty, isDormant, liveRunningCount = 0 } = {}) {
    if (isEmpty) return `${name} · 空工作区`
    const parts = []
    if (stats.intentCount > 0) parts.push(`${stats.intentCount}意图`)
    if (stats.runningCount > 0) parts.push(`${stats.runningCount}施工`)
    if (stats.needsDecisionCount > 0) parts.push(`${stats.needsDecisionCount}待拍板`)
    if (stats.debtCount > 0) parts.push(`${stats.debtCount}待点亮`)
    if (stats.acceptedCount > 0) parts.push(`${stats.acceptedCount}已完工`)
    if (stats.openTotal > 0) parts.push(`${stats.openTotal}灵感`)
    if (liveRunningCount > 0) parts.push(`${liveRunningCount}在线会话`)
    if (isDormant) parts.push('静默归档')
    return `${name} · ${parts.join(' · ') || '0活跃'}`
  }

  _buildExpandedWorkspaceHorizon(wsEntry, viewState) {
    const snap = wsEntry.snapshot
    const activeNodes = Array.isArray(snap?.nodes) ? snap.nodes : []
    const byId = new Map(activeNodes.map(n => [n.id, n]))
    const wsKey = wsEntry.workspace

    // Merge workspace-local view.json with global-view.json node-level overrides
    let localView = normalizeViewState(null)
    try {
      localView = loadWorkspaceViewState(wsKey, this._ledgerOpts())
    } catch {}

    const globalCollapsed = Array.isArray(viewState?.collapsedNodes?.[wsKey])
      ? viewState.collapsedNodes[wsKey]
      : []
    const globalExpanded = Array.isArray(viewState?.expandedNodes?.[wsKey])
      ? viewState.expandedNodes[wsKey]
      : []
    const mergedCollapsed = [...new Set([...localView.collapsedNodeIds, ...globalCollapsed])]
      .filter(id => !globalExpanded.includes(id))
    const mergedExpanded = [...new Set([...localView.expandedOverrideNodeIds, ...globalExpanded])]
      .filter(id => !globalCollapsed.includes(id))

    const mergedViewState = normalizeViewState({
      ...localView,
      collapsedNodeIds: mergedCollapsed,
      expandedOverrideNodeIds: mergedExpanded,
    })

    const horizonSnap = projectSnapshot(snap, 'horizon', { viewState: mergedViewState })

    const mainRootIds = Array.isArray(horizonSnap.mainRootIds) ? horizonSnap.mainRootIds : []
    const activeRoots = mainRootIds
      .map(rid => byId.get(rid))
      .filter(Boolean)
      .map(r => {
        const entry = {
          id: r.id,
          title: r.title,
          status: r.status,
        }
        if (r.summary) entry.summary = r.summary.length > 90 ? `${r.summary.slice(0, 89)}…` : r.summary
        if (mergedCollapsed.includes(r.id)) entry.collapsed = true
        return entry
      })

    const frontier = activeNodes
      .filter(n => n.status === 'running' || n.status === 'needs_decision' || n.status === 'correction' || n.status === 'blocked')
      .map(n => {
        const item = {
          id: n.id,
          title: n.title,
          status: n.status,
          parentId: n.parentId ?? null,
        }
        if (n.holder) item.holder = n.holder
        if (n.summary) item.summary = n.summary.length > 120 ? `${n.summary.slice(0, 119)}…` : n.summary
        if (n.status === 'needs_decision') {
          const dq = (n.decisionQuestion || n.needsDecision || '').trim()
          if (dq) item.decisionQuestion = dq
          if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) {
            item.decisionOptions = n.decisionOptions
          }
        }
        if (Array.isArray(n.unmetDependencies) && n.unmetDependencies.length > 0) {
          item.unmetDependencies = n.unmetDependencies
        }
        return item
      })

    const hotOpens = (Array.isArray(horizonSnap.open) ? horizonSnap.open : [])
      .slice(0, 8)

    return {
      workspace: wsEntry.workspace,
      name: wsEntry.name,
      expanded: true,
      isEmpty: wsEntry.isEmpty,
      isDormant: wsEntry.isDormant,
      defaultExpanded: wsEntry.defaultExpanded,
      stats: wsEntry.stats,
      liveRunningIds: wsEntry.liveRunningIds,
      lastActivityAt: wsEntry.lastActivityAt,
      activeRoots,
      frontier,
      hotOpens,
      visibleTree: horizonSnap.visibleTree ?? [],
      ...(Array.isArray(horizonSnap.archiveRoots) && horizonSnap.archiveRoots.length > 0
        ? { archiveRoots: horizonSnap.archiveRoots }
        : {}),
    }
  }

  buildGlobalHorizonProjection({ globalSnapshot, workspaces, crossLinks, viewState }) {
    const expandedSet = new Set(viewState?.expandedWorkspaces ?? [])
    const collapsedSet = new Set(viewState?.collapsedWorkspaces ?? [])

    const isWorkspaceExpanded = (wsEntry) => {
      if (expandedSet.has(wsEntry.workspace)) return true
      if (collapsedSet.has(wsEntry.workspace)) return false
      return Boolean(wsEntry.defaultExpanded)
    }

    // Global ledger projection (expanded by default unless explicitly collapsed)
    const globalMeta = this._computeWorkspaceStats(globalSnapshot)
    const globalExpanded = expandedSet.has(GLOBAL_WORKSPACE_ID)
      ? true
      : (collapsedSet.has(GLOBAL_WORKSPACE_ID) ? false : true)
    const globalEntryBase = {
      workspace: GLOBAL_WORKSPACE_ID,
      name: '✦ 全局',
      snapshot: globalSnapshot,
      liveRunningIds: [],
      lastActivityAt: this._computeLastActivityAt(globalSnapshot, GLOBAL_WORKSPACE_ID),
      ...globalMeta,
    }
    const globalHorizon = globalExpanded
      ? this._buildExpandedWorkspaceHorizon(globalEntryBase, viewState)
      : {
          workspace: GLOBAL_WORKSPACE_ID,
          name: '✦ 全局',
          expanded: false,
          isEmpty: globalMeta.isEmpty,
          isDormant: globalMeta.isDormant,
          stats: globalMeta.stats,
          lastActivityAt: globalEntryBase.lastActivityAt,
          summary: this._buildWorkspaceOneLineSummary('✦ 全局', globalMeta.stats, globalMeta),
        }

    let expandedCount = 0
    let collapsedCount = 0
    let dormantCount = 0
    let emptyCount = 0
    let totalRunning = globalMeta.stats.runningCount
    let totalNeedsDecision = globalMeta.stats.needsDecisionCount

    const projectedWorkspaces = workspaces.map(ws => {
      totalRunning += ws.stats.runningCount
      totalNeedsDecision += ws.stats.needsDecisionCount
      if (ws.isEmpty) emptyCount += 1
      if (ws.isDormant) dormantCount += 1

      const expanded = isWorkspaceExpanded(ws)
      if (expanded) {
        expandedCount += 1
        return this._buildExpandedWorkspaceHorizon(ws, viewState)
      }
      collapsedCount += 1
      return {
        workspace: ws.workspace,
        name: ws.name,
        expanded: false,
        isEmpty: ws.isEmpty,
        isDormant: ws.isDormant,
        defaultExpanded: ws.defaultExpanded,
        stats: ws.stats,
        liveRunningCount: ws.liveRunningIds.length,
        lastActivityAt: ws.lastActivityAt,
        summary: this._buildWorkspaceOneLineSummary(ws.name, ws.stats, {
          isEmpty: ws.isEmpty,
          isDormant: ws.isDormant,
          liveRunningCount: ws.liveRunningIds.length,
        }),
      }
    })

    return {
      detail: 'horizon',
      globalWorkspaceId: GLOBAL_WORKSPACE_ID,
      global: globalHorizon,
      workspaces: projectedWorkspaces,
      crossLinks,
      viewState,
      summary: {
        totalWorkspaces: workspaces.length,
        expandedCount,
        collapsedCount,
        dormantCount,
        emptyCount,
        totalRunning,
        totalNeedsDecision,
        globalNodes: globalMeta.stats.totalNodes,
        globalOpens: globalMeta.stats.openTotal,
        crossLinkCount: crossLinks.length,
      },
      drilldownHint: 'Human-agent isomorphic global horizon matching global-view.json. Collapsed workspaces are 1-line summaries; call intent_tree(action="snapshot", workspace="<path>") or intent_tree(action="read", workspace="<path>", nodeId="...") to inspect any collapsed workspace, or use scope="global" to create/triage global intents & opens.',
    }
  }

  getGlobalFederation({ detail = 'full', refresh = false } = {}) {
    const normalizedDetail = normalizeSnapshotDetail(detail, 'full')
    const opts = this._ledgerOpts()
    const liveState = this.liveSessionTracker.getLiveState()

    const rawGlobalSnapshot = loadWorkspaceSnapshot(GLOBAL_WORKSPACE_ID, opts)
    const globalLinks = this.computeSnapshotSessionLinks(rawGlobalSnapshot)
    const globalSnapshot = {
      ...rawGlobalSnapshot,
      liveSessions: globalLinks.liveSessions,
      sessionBindings: globalLinks.sessionBindings,
    }

    const viewState = loadGlobalViewState(opts)
    const discovered = this.discoverFederatedWorkspaces(globalSnapshot)

    const workspaces = []
    const errors = []
    for (const item of discovered) {
      try {
        const snapshot = loadWorkspaceSnapshot(item.workspace, opts)
        const activityState = this._getFoldedActivity(item.workspace, snapshot, { includeBackfill: true })
        const bindings = computeSessionBindings(
          snapshot,
          liveState.runningSet,
          liveState.metaBySession,
          liveState.focusBySession,
          activityState,
        )

        const wsRunningSet = new Set()
        for (const sid of Object.keys(bindings.bySessionId)) {
          if (liveState.runningSet.has(sid)) wsRunningSet.add(sid)
        }
        for (const sid of liveState.runningIds) {
          const meta = liveState.metaBySession.get(sid)
          if (meta?.cwd && this._canonicalizePath(meta.cwd) === item.workspace) {
            wsRunningSet.add(sid)
          }
        }
        const liveRunningIds = Array.from(wsRunningSet).sort()
        const { stats, isEmpty, isDormant, defaultExpanded } = this._computeWorkspaceStats(snapshot)
        const lastActivityAt = this._computeLastActivityAt(snapshot, item.workspace)

        workspaces.push({
          workspace: item.workspace,
          name: path.basename(item.workspace) || item.name || item.workspace,
          snapshot: {
            ...snapshot,
            liveSessions: { runningIds: liveRunningIds, focusBySession: bindings.focusBySession },
            sessionBindings: { byNodeId: bindings.byNodeId, bySessionId: bindings.bySessionId },
          },
          liveRunningIds,
          sessionLinks: {
            byNodeId: bindings.byNodeId,
            bySessionId: bindings.bySessionId,
            runningSessionIds: liveRunningIds,
            focusBySession: bindings.focusBySession,
          },
          stats,
          isEmpty,
          isDormant,
          defaultExpanded,
          lastActivityAt,
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const name = path.basename(item.workspace) || item.name || item.workspace
        this.ctx?.logger?.warn?.(`[dsh-workspace-intent-tree] Failed to load federated workspace ${item.workspace}: ${message}`)
        errors.push({
          workspace: item.workspace,
          name,
          code: err?.code ?? 'WORKSPACE_LOAD_FAILED',
          message,
        })
      }
    }

    // Order: active/defaultExpanded first, then non-dormant non-empty, then dormant, then empty; tie-break by lastActivityAt desc
    const rankOf = (w) => {
      if (w.defaultExpanded) return 0
      if (!w.isEmpty && !w.isDormant) return 1
      if (w.isDormant) return 2
      return 3
    }
    workspaces.sort((a, b) => {
      const dr = rankOf(a) - rankOf(b)
      if (dr !== 0) return dr
      if (b.lastActivityAt !== a.lastActivityAt) return b.lastActivityAt - a.lastActivityAt
      return a.name.localeCompare(b.name)
    })

    const crossLinks = this._extractCrossWorkspaceLinks(globalSnapshot, workspaces)

    const result = {
      ok: true,
      globalWorkspaceId: GLOBAL_WORKSPACE_ID,
      globalSnapshot,
      workspaces,
      crossLinks,
      viewState,
      ...(errors.length > 0 ? { errors } : {}),
    }

    if (normalizedDetail === 'horizon') {
      result.horizon = this.buildGlobalHorizonProjection({
        globalSnapshot,
        workspaces,
        crossLinks,
        viewState,
      })
    }

    return result
  }

  async execute(args = {}) {
    const rawAction = String(args.action || 'snapshot').trim()
    const isGlobalScope = typeof args.scope === 'string' && args.scope.trim().toLowerCase() === 'global'
    const hasSpecificReadTarget = Boolean(
      args.nodeId || args.id || (Array.isArray(args.nodeIds) && args.nodeIds.length > 0) ||
      args.openId || (Array.isArray(args.openIds) && args.openIds.length > 0) ||
      args.ruleRootId || args.ruleId,
    )

    // Global federated horizon read via scope="global" + action="snapshot"|"overview"|"read" (without specific node/open ID)
    // or action="overview" on workspace="__global__"
    if (
      (isGlobalScope && (rawAction === 'snapshot' || rawAction === 'overview' || (rawAction === 'read' && !hasSpecificReadTarget))) ||
      (rawAction === 'overview' && isGlobalWorkspaceId(args.workspace))
    ) {
      const fed = this.getGlobalFederation({ detail: 'horizon', refresh: Boolean(args.refresh) })
      return {
        ok: true,
        action: rawAction,
        scope: 'global',
        globalWorkspaceId: GLOBAL_WORKSPACE_ID,
        horizon: fed.horizon,
        viewState: fed.viewState,
        crossLinks: fed.crossLinks,
        ...(Array.isArray(fed.errors) && fed.errors.length > 0 ? { errors: fed.errors } : {}),
      }
    }

    if (rawAction === 'list_workspaces') {
      const workspaces = this.listKnownWorkspaces()
      let currentWorkspace = null
      if (args.cwd && String(args.cwd).trim()) {
        currentWorkspace = this._canonicalizePath(String(args.cwd).trim())
      } else if (args.sessionId && String(args.sessionId).trim()) {
        currentWorkspace = this.resolveWorkspaceBySessionId(String(args.sessionId).trim())
      }
      return {
        ok: true,
        action: 'list_workspaces',
        globalWorkspaceId: GLOBAL_WORKSPACE_ID,
        ...(currentWorkspace ? { currentWorkspace } : {}),
        workspaces,
      }
    }

    if (rawAction === 'overview') {
      // Single-workspace overview maps to horizon snapshot
      return this.execute({ ...args, action: 'snapshot', detail: args.detail || 'horizon' })
    }

    if (rawAction === 'claim' || rawAction === 'focus') {
      const workspacePath = this.resolveWorkspacePath(args)
      const sessionId = typeof args.sessionId === 'string' && args.sessionId.trim()
        ? args.sessionId.trim()
        : (typeof args.actor === 'string' ? args.actor.trim() : '')
      if (!isDispatchableSessionId(sessionId)) {
        throw new IntentTreeError(
          'INVALID_INPUT',
          `action="${rawAction}" requires a real sessionId (cannot bind generic actor)`,
        )
      }
      const mode = String(args.mode || 'replace').trim().toLowerCase()
      if (!['replace', 'add', 'clear'].includes(mode)) {
        throw new IntentTreeError('INVALID_INPUT', `Unsupported claim/focus mode: "${mode}" (expected replace | add | clear)`)
      }
      const requested = []
      if (Array.isArray(args.nodeIds)) requested.push(...args.nodeIds)
      if (typeof args.nodeId === 'string' && args.nodeId.trim()) requested.push(args.nodeId.trim())
      if (typeof args.id === 'string' && args.id.trim()) requested.push(args.id.trim())
      const uniqueRequested = Array.from(
        new Set(requested.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim())),
      )

      const snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
      const canonicalWs = snapshot.workspacePath || workspacePath
      const intentDir = this.getIntentTreeDir(canonicalWs)
      const activeNodeMap = new Map(
        (Array.isArray(snapshot.nodes) ? snapshot.nodes : [])
          .filter(n => n && n.id && !n.archivedReason)
          .map(n => [n.id, n]),
      )
      const validIds = []
      const ignoredIds = []
      for (const nid of uniqueRequested) {
        const node = activeNodeMap.get(nid)
        if (node && node.status !== 'accepted') {
          validIds.push(nid)
        } else {
          ignoredIds.push(nid)
        }
      }
      const note = typeof args.note === 'string' ? args.note.trim().slice(0, 140) : ''
      const { turn, userMessageId } = this._resolveTurnForActivity(sessionId, args.sourceAnchor || null)
      const effectiveTurn = Number.isInteger(Number(args.turn)) && Number(args.turn) > 0
        ? Number(args.turn)
        : turn
      const rawOriginWs = args.originWorkspace || args.originCwd || args.cwd || this.resolveWorkspaceBySessionId(sessionId)
      const originWorkspace = rawOriginWs && !isGlobalWorkspaceId(rawOriginWs)
        ? this._canonicalizePath(rawOriginWs)
        : null

      if (intentDir && (snapshot.initialized || fs.existsSync(intentDir))) {
        appendActivityEvent(intentDir, {
          type: 'claim',
          sid: sessionId,
          turn: effectiveTurn,
          ...(userMessageId ? { userMessageId } : {}),
          ...(originWorkspace ? { originWorkspace } : {}),
          nodeIds: mode === 'clear' ? [] : validIds,
          mode,
          source: 'agent',
          ...(note ? { note } : {}),
          at: new Date().toISOString(),
        })
      }
      this.liveSessionTracker.notifyActivityChanged(canonicalWs)
      const folded = this._getFoldedActivity(canonicalWs, snapshot, { sessionId, includeBackfill: false })
      const activeSpan = folded.activeSpanBySession[sessionId] || null
      return {
        ok: true,
        action: rawAction,
        workspace: canonicalWs,
        initialized: Boolean(snapshot.initialized),
        sessionId,
        turn: effectiveTurn,
        mode,
        focusNodeIds: activeSpan?.activeNodeIds ?? [],
        activeSpan,
        ...(activeSpan?.note ? { note: activeSpan.note } : (note ? { note } : {})),
        ...(ignoredIds.length > 0 ? { ignoredNodeIds: ignoredIds } : {}),
      }
    }

    const detail = normalizeSnapshotDetail(args.detail, 'full')
    const res = await this._executeCore(args)
    if (res && typeof res === 'object' && res.snapshot) {
      const changedNodeIds = []
      const pushChanged = (val) => {
        if (typeof val === 'string' && val.trim() && !changedNodeIds.includes(val.trim())) {
          changedNodeIds.push(val.trim())
        }
      }
      if (res.action !== 'snapshot' && res.result && typeof res.result === 'object') {
        pushChanged(res.result.nodeId)
        pushChanged(res.result.targetId)
        pushChanged(res.result.parentId)
        for (const arrKey of ['createdNodeIds', 'createdDebtIds', 'createdIds', 'childIds', 'unlockedNodeIds']) {
          if (Array.isArray(res.result[arrKey])) {
            for (const cid of res.result[arrKey]) pushChanged(cid)
          }
        }
      }

      // Append atomic `touch` fact(s) to `.intent-tree/activity.jsonl` (zero ledger revision bumps)
      let activityHint = null
      const turnSessionId = typeof args.sessionId === 'string' && args.sessionId.trim()
        ? args.sessionId.trim()
        : (typeof args.actor === 'string' ? args.actor.trim() : '')
      const touchActions = ['create', 'update', 'assign', 'split', 'triage', 'wrap', 'merge', 'promote_open', 'finish', 'archive', 'handoff']
      if (
        args.actorRole === 'agent' &&
        isDispatchableSessionId(turnSessionId) &&
        !res.idempotent &&
        touchActions.includes(res.action) &&
        res.snapshot?.workspacePath &&
        !isGlobalWorkspaceId(res.snapshot.workspacePath)
      ) {
        const canonicalWs = res.snapshot.workspacePath
        const intentDir = this.getIntentTreeDir(canonicalWs)
        const preFold = this._getFoldedActivity(canonicalWs, res.snapshot, {
          sessionId: turnSessionId,
          includeBackfill: false,
        })
        const preActiveSpan = preFold.activeSpanBySession[turnSessionId] || null
        const preClaimedSet = new Set(preActiveSpan?.claimedNodeIds || [])

        const { turn, userMessageId } = this._resolveTurnForActivity(turnSessionId, args.sourceAnchor || null)
        const rawTouchOriginWs = args.originWorkspace || args.originCwd || args.cwd || this.resolveWorkspaceBySessionId(turnSessionId)
        const touchOriginWorkspace = rawTouchOriginWs && !isGlobalWorkspaceId(rawTouchOriginWs)
          ? this._canonicalizePath(rawTouchOriginWs)
          : null
        const at = new Date().toISOString()
        const touchEvents = []
        const driftNodeIds = []
        const snapNodeById = new Map((res.snapshot.nodes || []).map(n => [n.id, n]))

        const pushTouch = (nid, { action = res.action, status = undefined, explicitRunning = false } = {}) => {
          if (!nid || typeof nid !== 'string') return
          const clean = nid.trim()
          if (!clean) return
          touchEvents.push({
            type: 'touch',
            sid: turnSessionId,
            turn,
            ...(userMessageId ? { userMessageId } : {}),
            ...(touchOriginWorkspace ? { originWorkspace: touchOriginWorkspace } : {}),
            nodeId: clean,
            action,
            ...(status ? { status } : {}),
            ...(explicitRunning ? { explicitRunning: true } : {}),
            ...(args.callId ? { callId: String(args.callId).trim() } : {}),
            source: 'live',
            at,
          })
          if (
            preClaimedSet.size > 0 &&
            !preClaimedSet.has(clean) &&
            action !== 'finish' &&
            action !== 'archive' &&
            (explicitRunning || action === 'assign' || status === 'running')
          ) {
            if (!driftNodeIds.includes(clean)) driftNodeIds.push(clean)
          }
        }

        if (res.action === 'create') {
          const nid = res.result?.nodeId
          const snapN = snapNodeById.get(nid)
          const explicitRunning = String(args.status || '').trim().toLowerCase() === 'running'
          pushTouch(nid, { status: snapN?.status, explicitRunning })
        } else if (res.action === 'triage') {
          const createdNodeIds = Array.isArray(res.result?.createdNodeIds) ? res.result.createdNodeIds : []
          const rawNodesInput = Array.isArray(args.nodes) ? args.nodes : []
          for (let i = 0; i < createdNodeIds.length; i++) {
            const nid = createdNodeIds[i]
            const snapN = snapNodeById.get(nid)
            const rawEntry = rawNodesInput[i]
            const rawStatus = typeof rawEntry === 'object' && rawEntry?.status
              ? String(rawEntry.status).trim().toLowerCase()
              : 'running'
            pushTouch(nid, {
              status: snapN?.status || rawStatus,
              explicitRunning: rawStatus === 'running',
            })
          }
          const createdDebtIds = Array.isArray(res.result?.createdDebtIds) ? res.result.createdDebtIds : []
          for (const nid of createdDebtIds) {
            pushTouch(nid, { status: 'debt', explicitRunning: false })
          }
        } else if (res.action === 'split') {
          const createdIds = Array.isArray(res.result?.createdIds) ? res.result.createdIds : []
          const rawTasks = Array.isArray(args.tasks) ? args.tasks : []
          for (let i = 0; i < createdIds.length; i++) {
            const nid = createdIds[i]
            const snapN = snapNodeById.get(nid)
            const rawEntry = rawTasks[i]
            const explicitRunning = typeof rawEntry === 'object' && String(rawEntry?.status || '').trim().toLowerCase() === 'running'
            pushTouch(nid, { status: snapN?.status, explicitRunning })
          }
        } else if (res.action === 'update') {
          const nid = res.result?.nodeId
          const explicitStatus = args.status !== undefined ? normalizeNodeStatus(args.status) : undefined
          pushTouch(nid, {
            status: explicitStatus,
            explicitRunning: explicitStatus === 'running',
          })
        } else if (res.action === 'assign') {
          const nid = res.result?.nodeId
          const st = res.result?.status || snapNodeById.get(nid)?.status
          pushTouch(nid, { status: st, explicitRunning: st === 'running' })
        } else if (res.action === 'finish' || res.action === 'archive') {
          const nid = res.result?.nodeId
          pushTouch(nid, { status: res.action === 'finish' ? 'accepted' : 'archived' })
        } else if (res.action === 'handoff') {
          pushTouch(res.result?.nodeId, { status: snapNodeById.get(res.result?.nodeId)?.status })
        } else if (res.action === 'wrap' || res.action === 'promote_open') {
          const nid = res.result?.nodeId
          const explicitRunning = String(args.status || '').trim().toLowerCase() === 'running'
          pushTouch(nid, { status: snapNodeById.get(nid)?.status, explicitRunning })
        } else if (res.action === 'merge') {
          if (res.result?.sourceId) pushTouch(res.result.sourceId, { action: 'archive', status: 'merged' })
          if (res.result?.targetId) pushTouch(res.result.targetId, { action: 'update', status: snapNodeById.get(res.result.targetId)?.status })
        }

        if (intentDir && touchEvents.length > 0) {
          appendActivityEvents(intentDir, touchEvents)
          // Note: ledger mutations already push `event: revision` on SSE, so we avoid emitting a duplicate `live_sessions` frame.
        }
        if (driftNodeIds.length > 0) {
          const claimedList = Array.from(preClaimedSet).join(', ')
          activityHint = `当前会话已声明焦点 [${claimedList}]，本次改动涉及范围外节点 ${driftNodeIds.join(', ')}；若已切轨可调 action="claim" (mode="replace" 或 "add") 更新范围。`
        }
      }
      const viewState = args.viewState !== undefined
        ? normalizeViewState(args.viewState)
        : loadWorkspaceViewState(res.snapshot.workspacePath, this._ledgerOpts())
      const snapshotWithView = { ...res.snapshot, viewState }
      const projected = projectSnapshot(snapshotWithView, detail, {
        focusId: args.focusId,
        focusIds: args.focusIds,
        includeChildren: args.includeChildren,
        changedNodeIds,
        viewState,
      })
      if (detail === 'full') {
        const links = this.computeSnapshotSessionLinks(snapshotWithView)
        return {
          ...res,
          ...(activityHint ? { activityHint } : {}),
          snapshot: {
            ...projected,
            liveSessions: links.liveSessions,
            sessionBindings: links.sessionBindings,
          },
        }
      }
      return {
        ...res,
        ...(activityHint ? { activityHint } : {}),
        snapshot: projected,
      }
    }
    return res
  }

  async _executeCore(args = {}) {
    const rawAction = String(args.action || 'snapshot').trim()
    const action = rawAction === 'create_node' || rawAction === 'add_node'
      ? 'create'
      : (rawAction === 'set_status' ? 'update' : rawAction)
    const workspacePath = this.resolveWorkspacePath(args)
    const originCwdRaw = args.originCwd || args.cwd || (args.sessionId ? this.resolveWorkspaceBySessionId(String(args.sessionId).trim()) : null)
    const originCwd = (typeof originCwdRaw === 'string' && originCwdRaw.trim() && !isGlobalWorkspaceId(originCwdRaw))
      ? originCwdRaw.trim()
      : null
    const actor = String(args.actor || args.sessionId || (args.actorRole === 'user' ? 'user' : 'agent')).trim()
    const actorRole = args.actorRole || 'agent'
    const isReadOnlyAction =
      action === 'snapshot' ||
      action === 'read' ||
      action === 'inbox' ||
      action === 'canon' ||
      (action === 'open' && !((args.title && String(args.title).trim()) || (args.text && String(args.text).trim()))) ||
      (action === 'rule_root' && String(args.op || 'list').trim().toLowerCase() === 'list')
    const mutationSessionId = args.sessionId
      ? String(args.sessionId).trim()
      : (args.activeSessionId ? String(args.activeSessionId).trim() : null)
    const sourceAnchor = isReadOnlyAction
      ? null
      : this._resolveCreationAnchor({
          sessionId: mutationSessionId,
          callId: args.callId || null,
          explicit: args.sourceAnchor,
        })
    const baseOpts = {
      actor,
      actorRole,
      action,
      sourceAnchor,
      expectedRevision: args.expectedRevision,
      idempotencyKey: args.idempotencyKey,
    }

    if (action === 'snapshot') {
      const snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
      return { ok: true, action, snapshot }
    }

    if (action === 'read') {
      const ruleRootId = String(args.ruleRootId ?? args.ruleId ?? '').trim()
      const singleId = String(args.nodeId ?? args.id ?? '').trim()
      const explicitOpenId = String(args.openId ?? '').trim()
      const hasNodeBatch = Array.isArray(args.nodeIds)
      const hasOpenBatch = Array.isArray(args.openIds)

      const requestedNodeIds = []
      const seenNodeIds = new Set()
      const requestedOpenIds = []
      const seenOpenIds = new Set()

      const isOpenStyleId = (id) => /^O-/i.test(id)
      const pushNodeId = (raw) => {
        const clean = String(raw ?? '').trim()
        if (!clean || clean.startsWith('rule:')) return
        if (isOpenStyleId(clean)) {
          if (!seenOpenIds.has(clean)) {
            seenOpenIds.add(clean)
            requestedOpenIds.push(clean)
          }
          return
        }
        if (!seenNodeIds.has(clean)) {
          seenNodeIds.add(clean)
          requestedNodeIds.push(clean)
        }
      }
      const pushOpenId = (raw) => {
        const clean = String(raw ?? '').trim()
        if (!clean || seenOpenIds.has(clean)) return
        seenOpenIds.add(clean)
        requestedOpenIds.push(clean)
      }

      if (singleId && !singleId.startsWith('rule:')) pushNodeId(singleId)
      if (hasNodeBatch) {
        for (const item of args.nodeIds) pushNodeId(item)
      }
      if (explicitOpenId) pushOpenId(explicitOpenId)
      if (hasOpenBatch) {
        for (const item of args.openIds) pushOpenId(item)
      }
      const effectiveRuleRootId = ruleRootId || (singleId.startsWith('rule:') ? singleId : '')

      if (requestedNodeIds.length === 0 && requestedOpenIds.length === 0 && !effectiveRuleRootId) {
        throw new IntentTreeError('INVALID_INPUT', 'read requires id, nodeId, nodeIds[], openId, openIds[], or ruleRootId')
      }

      const fullSnapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())

      if (effectiveRuleRootId && requestedNodeIds.length === 0 && requestedOpenIds.length === 0) {
        const ruleRoot = buildRuleRootReadEntry(fullSnapshot, effectiveRuleRootId)
        if (!ruleRoot) {
          throw new IntentTreeError('UNKNOWN_RULE_ROOT', `Rule root "${effectiveRuleRootId}" not found in this workspace`)
        }
        return {
          ok: true,
          action,
          workspaceId: fullSnapshot.workspaceId,
          workspacePath: fullSnapshot.workspacePath,
          initialized: Boolean(fullSnapshot.initialized),
          revision: fullSnapshot.revision,
          ruleRoot,
        }
      }

      const depth = args.depth !== undefined ? Number(args.depth) : 0
      const includeCompletedChildren = Boolean(args.includeCompletedChildren)
      const items = []
      const missingIds = []
      for (const targetId of requestedNodeIds) {
        const entry = buildNodeReadEntry(fullSnapshot, targetId, { depth, includeCompletedChildren })
        if (entry) {
          items.push(entry)
        } else {
          // Fallback: if caller passed a non-O- prefixed open ID via nodeId/id, try open lookup
          const openFallback = buildOpenReadEntry(fullSnapshot, targetId)
          if (openFallback) {
            if (!seenOpenIds.has(targetId)) {
              seenOpenIds.add(targetId)
              requestedOpenIds.push(targetId)
            }
          } else {
            missingIds.push(targetId)
          }
        }
      }

      const openItems = []
      const missingOpenIds = []
      for (const targetOpenId of requestedOpenIds) {
        const entry = buildOpenReadEntry(fullSnapshot, targetOpenId)
        if (entry) {
          openItems.push(entry)
        } else {
          missingOpenIds.push(targetOpenId)
        }
      }

      if (items.length === 0 && openItems.length === 0) {
        if (requestedOpenIds.length > 0 && requestedNodeIds.length === 0) {
          throw new IntentTreeError(
            'UNKNOWN_OPEN',
            `Open idea ${requestedOpenIds.length === 1 ? `"${requestedOpenIds[0]}"` : `[${requestedOpenIds.join(', ')}]`} not found in this workspace`,
            { missingOpenIds },
          )
        }
        throw new IntentTreeError(
          'UNKNOWN_NODE',
          `Node ${requestedNodeIds.length === 1 ? `"${requestedNodeIds[0]}"` : `[${requestedNodeIds.join(', ')}]`} not found in this workspace`,
          { missingIds, ...(missingOpenIds.length > 0 ? { missingOpenIds } : {}) },
        )
      }

      const singleConveniences = requestedNodeIds.length === 1 && items.length === 1
        ? {
            node: items[0].node,
            ancestors: items[0].ancestors,
            backlinks: items[0].backlinks,
            referencedAccepted: items[0].referencedAccepted,
            ...(items[0].children !== undefined ? { children: items[0].children, childStats: items[0].childStats } : {}),
          }
        : {}

      const singleOpenConvenience = requestedOpenIds.length === 1 && openItems.length === 1
        ? {
            open: openItems[0].open,
            ...(openItems[0].anchorNode ? { anchorNode: openItems[0].anchorNode } : {}),
          }
        : {}

      const ruleRoot = effectiveRuleRootId ? buildRuleRootReadEntry(fullSnapshot, effectiveRuleRootId) : undefined

      return {
        ok: true,
        action,
        workspaceId: fullSnapshot.workspaceId,
        workspacePath: fullSnapshot.workspacePath,
        initialized: Boolean(fullSnapshot.initialized),
        revision: fullSnapshot.revision,
        ...singleConveniences,
        ...singleOpenConvenience,
        ...(ruleRoot ? { ruleRoot } : {}),
        ...(items.length > 0 || requestedNodeIds.length > 0 ? { items } : {}),
        ...(openItems.length > 0 ? { openItems } : {}),
        ...(missingIds.length > 0 ? { missingIds } : {}),
        ...(missingOpenIds.length > 0 ? { missingOpenIds } : {}),
      }
    }

    if (action === 'rule_root') {
      const op = String(args.op || 'list').trim().toLowerCase()
      if (!RULE_ROOT_OP_SET.has(op)) {
        throw new IntentTreeError('INVALID_INPUT', `Unsupported rule_root op "${op}". Expected one of list, upsert, delete, reset`)
      }

      if (op === 'list') {
        const snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
        return {
          ok: true,
          action,
          op,
          workspaceId: snapshot.workspaceId,
          workspacePath: snapshot.workspacePath,
          revision: snapshot.revision,
          mainRootIds: snapshot.mainRootIds,
          foldedRootIds: snapshot.foldedRootIds,
          ruleRoots: snapshot.ruleRoots,
          ruleRootDefs: snapshot.ruleRootDefs,
        }
      }

      if (op === 'upsert') {
        const res = await this._mutate(workspacePath, baseOpts, (state) => {
          const existingList = resolveEffectiveRuleRoots(state)
          const rawId = args.ruleId ?? args.ruleRootId ?? args.id ?? null
          const existing = rawId ? existingList.find(r => r.id === String(rawId).trim()) || null : null
          const generatedId = rawId ? null : `rule:custom-${randomUUID().slice(0, 8)}`
      const ruleRoot = normalizeRuleRootInput(
            args.scope === 'global' ? { ...args, scope: undefined } : args,
            existing,
            generatedId,
          )
          return {
            event: {
              type: 'rule_root.upserted',
              payload: { ruleRoot },
            },
            resultSummary: {
              ruleId: ruleRoot.id,
              title: ruleRoot.title,
              scope: ruleRoot.scope,
              foldFromMain: ruleRoot.foldFromMain,
              enabled: ruleRoot.enabled,
              builtin: ruleRoot.builtin,
            },
          }
        })
        return { ok: true, action, op, ...res }
      }

      if (op === 'delete') {
        const ruleId = String(args.ruleId ?? args.ruleRootId ?? args.id ?? '').trim()
        if (!ruleId) {
          throw new IntentTreeError('INVALID_INPUT', 'rule_root delete requires ruleId (or id)')
        }
        const res = await this._mutate(workspacePath, baseOpts, (state) => {
          const existingList = resolveEffectiveRuleRoots(state)
          const exists = existingList.some(r => r.id === ruleId)
          if (!exists) {
            throw new IntentTreeError('UNKNOWN_RULE_ROOT', `Rule root "${ruleId}" not found in this workspace`)
          }
          return {
            event: {
              type: 'rule_root.deleted',
              payload: { ruleId },
            },
            resultSummary: {
              ruleId,
              deleted: !BUILTIN_RULE_ROOT_MAP.has(ruleId),
              disabled: BUILTIN_RULE_ROOT_MAP.has(ruleId),
            },
          }
        })
        return { ok: true, action, op, ...res }
      }

      if (op === 'reset') {
        const ruleId = String(args.ruleId ?? args.ruleRootId ?? args.id ?? '').trim()
        if (!ruleId || !BUILTIN_RULE_ROOT_MAP.has(ruleId)) {
          throw new IntentTreeError('INVALID_INPUT', 'rule_root reset requires a built-in ruleId (e.g. rule:completed)')
        }
        const res = await this._mutate(workspacePath, baseOpts, () => ({
          event: {
            type: 'rule_root.reset',
            payload: { ruleId },
          },
          resultSummary: { ruleId, reset: true },
        }))
        return { ok: true, action, op, ...res }
      }
    }

    if (action === 'canon') {
      if (args.write || args.content || args.text) {
        throw new IntentTreeError('FORBIDDEN_CANON_WRITE', 'canon/ is read-only via intent_tree; workers cannot mutate canon directly')
      }
      const canon = readWorkspaceCanon(workspacePath, this._ledgerOpts())
      return { ok: true, action, canon }
    }

    if (action === 'inbox') {
      const snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
      return {
        ok: true,
        action,
        workspaceId: snapshot.workspaceId,
        workspacePath: snapshot.workspacePath,
        initialized: Boolean(snapshot.initialized),
        revision: snapshot.revision,
        catnestCompat: snapshot.catnestCompat,
        inbox: snapshot.inbox,
        open: snapshot.open,
      }
    }

    if (action === 'triage') {
      const openList = Array.isArray(args.open) ? args.open : []
      const nodeList = Array.isArray(args.nodes) ? args.nodes : []
      const debtList = Array.isArray(args.debt) ? args.debt : []
      if (openList.length === 0 && nodeList.length === 0 && debtList.length === 0) {
        throw new IntentTreeError('INVALID_INPUT', 'triage requires at least one non-empty array among open[], nodes[], or debt[]')
      }

      const topQuote = normalizeText(args.userQuote ?? args.rawMessage ?? args.message ?? '', { maxLen: 300 })
      const defaultParentId = args.defaultParentId ? String(args.defaultParentId).trim() : null

      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        const events = []
        const shadowNodes = new Map(state.nodesById)
        const createdNodeIds = []
        const createdDebtIds = []
        const createdOpenIds = []

        if (defaultParentId && !shadowNodes.has(defaultParentId)) {
          throw new IntentTreeError('UNKNOWN_NODE', `defaultParentId "${defaultParentId}" does not exist`)
        }

        // 1. Formal active / decision nodes
        const defaultOriginSession = args.originSession !== undefined
          ? args.originSession
          : (args.sessionId ? String(args.sessionId).trim() : null)
        const defaultOriginAnchor = this._resolveCreationAnchor({
          sessionId: defaultOriginSession,
          callId: args.callId || null,
          explicit: args.originAnchor,
        })
        for (const item of nodeList) {
          const entry = typeof item === 'string' ? { title: item } : (item && typeof item === 'object' ? item : null)
          if (!entry) throw new IntentTreeError('INVALID_INPUT', 'triage nodes[] entries must be objects or strings')
          const itemOriginSession = entry.originSession !== undefined ? entry.originSession : defaultOriginSession
          const itemQuote = entry.userQuote || entry.quote || topQuote
          const itemOriginAnchor = entry.originAnchor !== undefined
            ? this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null, explicit: entry.originAnchor })
            : (itemOriginSession === defaultOriginSession
                ? defaultOriginAnchor
                : this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null }))
          const itemQuoteAnchor = this._resolveQuoteAnchor({
            sessionId: itemOriginSession,
            quote: itemQuote,
            explicit: entry.userQuoteAnchor,
          })
          const payload = validateCreatePayload(
            { nodesById: shadowNodes, meta },
            {
              ...entry,
              parentId: entry.parentId !== undefined ? entry.parentId : defaultParentId,
              userQuote: itemQuote,
              originSession: itemOriginSession,
              originAnchor: itemOriginAnchor,
              userQuoteAnchor: itemQuoteAnchor,
              status: entry.status || 'running',
            },
          )
          shadowNodes.set(payload.id, { ...payload, dependsOn: payload.dependsOn, relatesTo: payload.relatesTo })
          events.push({ type: 'node.created', payload })
          createdNodeIds.push(payload.id)
        }

        // 2. Explicit debt nodes (deferred work)
        for (const item of debtList) {
          const entry = typeof item === 'string' ? { title: item } : (item && typeof item === 'object' ? item : null)
          if (!entry) throw new IntentTreeError('INVALID_INPUT', 'triage debt[] entries must be objects or strings')
          const itemOriginSession = entry.originSession !== undefined ? entry.originSession : defaultOriginSession
          const itemQuote = entry.userQuote || entry.quote || topQuote
          const itemOriginAnchor = entry.originAnchor !== undefined
            ? this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null, explicit: entry.originAnchor })
            : (itemOriginSession === defaultOriginSession
                ? defaultOriginAnchor
                : this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null }))
          const itemQuoteAnchor = this._resolveQuoteAnchor({
            sessionId: itemOriginSession,
            quote: itemQuote,
            explicit: entry.userQuoteAnchor,
          })
          const payload = validateCreatePayload(
            { nodesById: shadowNodes, meta },
            {
              ...entry,
              parentId: entry.parentId !== undefined ? entry.parentId : defaultParentId,
              userQuote: itemQuote,
              originSession: itemOriginSession,
              originAnchor: itemOriginAnchor,
              userQuoteAnchor: itemQuoteAnchor,
              status: 'debt',
            },
          )
          shadowNodes.set(payload.id, { ...payload, dependsOn: payload.dependsOn, relatesTo: payload.relatesTo })
          events.push({ type: 'node.created', payload })
          createdDebtIds.push(payload.id)
        }

        // 3. 90% Open inspiration ideas (never forced into engineering tickets)
        for (const item of openList) {
          const entry = typeof item === 'string' ? { title: item, text: item } : (item && typeof item === 'object' ? item : null)
          if (!entry) throw new IntentTreeError('INVALID_INPUT', 'triage open[] entries must be objects or strings')
          const title = normalizeText(entry.title || entry.text, { maxLen: 28, field: 'open.title', required: true })
          const text = normalizeText(entry.text || entry.summary || title, { maxLen: 400, field: 'open.text', required: true })
          const quote = normalizeText(entry.userQuote ?? entry.quote ?? topQuote, { maxLen: 260 })
          const anchorNodeId = entry.anchorNodeId
            ? String(entry.anchorNodeId).trim()
            : (entry.parentId ? String(entry.parentId).trim() : null)
          if (anchorNodeId && !shadowNodes.has(anchorNodeId)) {
            throw new IntentTreeError('UNKNOWN_NODE', `open anchorNodeId "${anchorNodeId}" does not exist`)
          }
          const openId = entry.id ? String(entry.id).trim() : shortId('O')
          const relPath = writeOpenIdeaFile(meta, { id: openId, title, text, userQuote: quote, source: actor })
          const openOriginSession = entry.originSession !== undefined ? entry.originSession : defaultOriginSession
          const openOriginAnchor = entry.originAnchor !== undefined
            ? this._resolveCreationAnchor({ sessionId: openOriginSession, callId: args.callId || null, explicit: entry.originAnchor })
            : (openOriginSession === defaultOriginSession
                ? defaultOriginAnchor
                : this._resolveCreationAnchor({ sessionId: openOriginSession, callId: args.callId || null }))
          const openQuoteAnchor = this._resolveQuoteAnchor({
            sessionId: openOriginSession,
            quote,
            explicit: entry.userQuoteAnchor,
          })
          events.push({
            type: 'open.added',
            payload: {
              id: openId,
              title,
              text,
              userQuote: quote,
              originSession: openOriginSession,
              originAnchor: openOriginAnchor,
              userQuoteAnchor: openQuoteAnchor,
              anchorNodeId,
              path: relPath,
              source: actor,
              icon: entry.icon || 'iceFire',
            },
          })
          createdOpenIds.push(openId)
        }

        return {
          events,
          resultSummary: {
            userQuote: topQuote,
            createdOpenIds,
            createdNodeIds,
            createdDebtIds,
            totalCreated: createdOpenIds.length + createdNodeIds.length + createdDebtIds.length,
          },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'open') {
      const hasWriteText = Boolean((args.title && String(args.title).trim()) || (args.text && String(args.text).trim()))
      if (!hasWriteText) {
        const snapshot = loadWorkspaceSnapshot(workspacePath, this._ledgerOpts())
        return {
          ok: true,
          action,
          workspaceId: snapshot.workspaceId,
          workspacePath: snapshot.workspacePath,
          initialized: Boolean(snapshot.initialized),
          revision: snapshot.revision,
          open: snapshot.open,
        }
      }
      const title = normalizeText(args.title || args.text, { maxLen: 28, field: 'title', required: true })
      const text = normalizeText(args.text || args.summary || title, { maxLen: 400, field: 'text', required: true })
      const userQuote = normalizeText(args.userQuote ?? args.quote ?? '', { maxLen: 260 })
      const anchorNodeId = args.anchorNodeId ? String(args.anchorNodeId).trim() : (args.parentId ? String(args.parentId).trim() : null)

      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        if (anchorNodeId && !state.nodesById.has(anchorNodeId)) {
          throw new IntentTreeError('UNKNOWN_NODE', `anchorNodeId "${anchorNodeId}" does not exist`)
        }
        const openId = args.id ? String(args.id).trim() : shortId('O')
        const relPath = writeOpenIdeaFile(meta, { id: openId, title, text, userQuote, source: actor })
        const originSession = args.originSession !== undefined
          ? args.originSession
          : (args.sessionId ? String(args.sessionId).trim() : null)
        const originAnchor = this._resolveCreationAnchor({
          sessionId: originSession,
          callId: args.callId || null,
          explicit: args.originAnchor,
        })
        const userQuoteAnchor = this._resolveQuoteAnchor({
          sessionId: originSession,
          quote: userQuote,
          explicit: args.userQuoteAnchor,
        })
        return {
          event: {
            type: 'open.added',
            payload: {
              id: openId,
              title,
              text,
              userQuote,
              originSession,
              originAnchor,
              userQuoteAnchor,
              anchorNodeId,
              path: relPath,
              source: actor,
              icon: args.icon || 'iceFire',
            },
          },
          resultSummary: { openId, path: relPath },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'create') {
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const originSession = args.originSession !== undefined
          ? args.originSession
          : (args.sessionId ? String(args.sessionId).trim() : null)
        const originAnchor = this._resolveCreationAnchor({
          sessionId: originSession,
          callId: args.callId || null,
          explicit: args.originAnchor,
        })
        const userQuoteAnchor = this._resolveQuoteAnchor({
          sessionId: originSession,
          quote: args.userQuote ?? args.quote ?? '',
          explicit: args.userQuoteAnchor,
        })
        const payload = validateCreatePayload(state, {
          ...args,
          originSession,
          originAnchor,
          userQuoteAnchor,
        })
        return {
          event: { type: 'node.created', payload },
          resultSummary: { nodeId: payload.id, title: payload.title },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'wrap') {
      const rawChildIds = Array.isArray(args.childIds) ? args.childIds : []
      const childIds = [...new Set(rawChildIds.map(id => String(id ?? '').trim()).filter(Boolean))]
      if (childIds.length === 0) {
        throw new IntentTreeError('INVALID_INPUT', 'wrap requires a non-empty childIds[] array with at least one existing node ID')
      }
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const children = childIds.map(cid => {
          const node = assertNodeExists(state, cid)
          if (node.archivedReason) {
            throw new IntentTreeError('INVALID_INPUT', `Cannot wrap archived node "${cid}"`)
          }
          return node
        })
        const childSet = new Set(childIds)
        const parentId = args.parentId !== undefined && args.parentId !== null && String(args.parentId).trim() !== ''
          ? String(args.parentId).trim()
          : null
        if (parentId) {
          const parentNode = assertNodeExists(state, parentId)
          if (parentNode.archivedReason) {
            throw new IntentTreeError('INVALID_INPUT', `Cannot attach wrapped parent under archived node "${parentId}"`)
          }
          if (childSet.has(parentId)) {
            throw new IntentTreeError('DEPENDENCY_CYCLE', `parentId "${parentId}" cannot be one of childIds being wrapped`)
          }
          // Ensure parentId is not a descendant of any child being wrapped
          let cursor = parentId
          const seen = new Set()
          while (cursor && !seen.has(cursor)) {
            if (childSet.has(cursor)) {
              throw new IntentTreeError('DEPENDENCY_CYCLE', `parentId "${parentId}" is a descendant of wrapped child "${cursor}"`)
            }
            seen.add(cursor)
            cursor = state.nodesById.get(cursor)?.parentId ?? null
          }
        }

        const explicitQuote = normalizeText(args.userQuote ?? args.quote ?? '', { maxLen: 300 })
        const firstQuotedChild = children.find(c => (c.userQuote || '').trim()) || null
        const firstChildQuote = firstQuotedChild ? (firstQuotedChild.userQuote || '').trim() : ''
        const aggregatedQuote = explicitQuote || firstChildQuote || `上提归拢：${children.map(c => c.title).join(' / ')}`
        const kind = normalizeNodeKind(args.kind, 'task')
        const allDebt = children.every(c => c.status === 'debt')
        const defaultStatus = kind === 'intent' ? 'running' : (allDebt ? 'debt' : 'running')
        const status = args.status ? normalizeNodeStatus(args.status, defaultStatus) : defaultStatus
        if (status === 'accepted') {
          throw new IntentTreeError('INVALID_INPUT', 'Wrapped parent cannot start directly as accepted; use finish with verifiable evidence')
        }
        const originSession = args.originSession !== undefined
          ? args.originSession
          : (args.sessionId ? String(args.sessionId).trim() : null)
        const originAnchor = this._resolveCreationAnchor({
          sessionId: originSession,
          callId: args.callId || null,
          explicit: args.originAnchor,
        })
        const inheritedQuoteAnchor = !explicitQuote && firstQuotedChild
          ? (firstQuotedChild.userQuoteAnchor || (firstQuotedChild.originSession
              ? this._resolveQuoteAnchor({
                  sessionId: firstQuotedChild.originSession,
                  quote: firstChildQuote,
                  createdAt: firstQuotedChild.createdAt,
                  fallbackLatest: false,
                })
              : null))
          : null
        const userQuoteAnchor = this._resolveQuoteAnchor({
          sessionId: explicitQuote ? originSession : (inheritedQuoteAnchor?.sessionId || originSession),
          quote: aggregatedQuote,
          explicit: args.userQuoteAnchor || inheritedQuoteAnchor,
          fallbackLatest: Boolean(explicitQuote),
        })

        const payload = validateCreatePayload(state, {
          id: args.id,
          title: args.title,
          summary: args.summary ?? '',
          userQuote: aggregatedQuote,
          parentId,
          belongsTo: parentId,
          dependsOn: args.dependsOn ?? [],
          relatesTo: args.relatesTo ?? [],
          relationNotes: args.relationNotes,
          kind,
          status,
          icon: args.icon || 'spark',
          originSession,
          originAnchor,
          userQuoteAnchor,
        })

        const events = [{ type: 'node.created', payload }]
        for (const child of children) {
          events.push({
            type: 'node.updated',
            payload: {
              id: child.id,
              parentId: payload.id,
              belongsTo: payload.id,
            },
          })
        }
        return {
          events,
          resultSummary: {
            nodeId: payload.id,
            title: payload.title,
            parentId: payload.parentId,
            childIds,
            status: payload.status,
          },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'merge') {
      const sourceId = String(args.sourceId ?? args.fromId ?? '').trim()
      const targetId = String(args.targetId ?? args.intoId ?? '').trim()
      if (!sourceId || !targetId) {
        throw new IntentTreeError('INVALID_INPUT', 'merge requires both sourceId and targetId')
      }
      if (sourceId === targetId) {
        throw new IntentTreeError('DEPENDENCY_SELF', `Cannot merge node "${sourceId}" into itself`)
      }
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const source = assertNodeExists(state, sourceId)
        const target = assertNodeExists(state, targetId)
        if (source.archivedReason) {
          throw new IntentTreeError('INVALID_INPUT', `Source node "${sourceId}" is already archived`)
        }
        if (target.archivedReason) {
          throw new IntentTreeError('INVALID_INPUT', `Target node "${targetId}" is already archived`)
        }
        assertExpectedEpoch(target, args.expectedEpoch)

        const events = []
        const reparentedChildIds = []
        const migratedRefNodeIds = []

        // Check if target is currently a descendant of source; if so, lift target to source.parentId first
        let targetUnderSource = false
        let curAncestor = target.parentId
        const ancestorSeen = new Set()
        while (curAncestor && !ancestorSeen.has(curAncestor)) {
          if (curAncestor === sourceId) {
            targetUnderSource = true
            break
          }
          ancestorSeen.add(curAncestor)
          curAncestor = state.nodesById.get(curAncestor)?.parentId ?? null
        }

        // Helper to test whether candidateDep transitively depends on nodeId (to prevent introducing cycles during merge)
        const dependsReach = (startId, goalId) => {
          const stack = [startId]
          const visited = new Set()
          while (stack.length > 0) {
            const cur = stack.pop()
            if (cur === goalId) return true
            if (visited.has(cur)) continue
            visited.add(cur)
            const curNode = state.nodesById.get(cur)
            for (const d of curNode?.dependsOn ?? []) {
              if (d !== sourceId) stack.push(d)
            }
          }
          return false
        }

        // 1. Reparent source's active direct children to targetId
        for (const n of state.nodesById.values()) {
          if (n.archivedReason || n.id === sourceId || n.id === targetId) continue
          if (n.parentId === sourceId) {
            events.push({
              type: 'node.updated',
              payload: { id: n.id, parentId: targetId, belongsTo: targetId },
            })
            reparentedChildIds.push(n.id)
          }
        }

        // 2. Migrate inbound dependsOn / relatesTo pointing at sourceId -> targetId (deduped, no self, no cycle)
        for (const n of state.nodesById.values()) {
          if (n.archivedReason || n.id === sourceId || n.id === targetId) continue
          const patch = { id: n.id }
          let changed = false
          if (Array.isArray(n.dependsOn) && n.dependsOn.includes(sourceId)) {
            const nextDeps = []
            const seen = new Set()
            for (const depId of n.dependsOn) {
              const mapped = depId === sourceId ? targetId : depId
              if (mapped === n.id || seen.has(mapped)) continue
              if (mapped === targetId && dependsReach(targetId, n.id)) continue
              seen.add(mapped)
              nextDeps.push(mapped)
            }
            patch.dependsOn = nextDeps
            changed = true
          }
          if (Array.isArray(n.relatesTo) && n.relatesTo.includes(sourceId)) {
            const nextRels = []
            const seen = new Set()
            for (const relId of n.relatesTo) {
              const mapped = relId === sourceId ? targetId : relId
              if (mapped === n.id || seen.has(mapped)) continue
              seen.add(mapped)
              nextRels.push(mapped)
            }
            patch.relatesTo = nextRels
            if (n.relationNotes && typeof n.relationNotes === 'object' && Object.keys(n.relationNotes).length > 0) {
              const nextNotes = { ...n.relationNotes }
              if (nextNotes[sourceId] && !nextNotes[targetId] && nextRels.includes(targetId)) {
                nextNotes[targetId] = nextNotes[sourceId]
              }
              delete nextNotes[sourceId]
              patch.relationNotes = normalizeRelationNotes(nextNotes, nextRels)
            }
            changed = true
          }
          if (changed) {
            events.push({ type: 'node.updated', payload: patch })
            migratedRefNodeIds.push(n.id)
          }
        }

        // 3. Update targetId: preserve immutable target.userQuote, append source's quote(s) into mergedQuotes + mergedQuoteLinks, clean refs
        const nextMergedQuotes = Array.isArray(target.mergedQuotes) ? [...target.mergedQuotes] : []
        const linkByQuote = new Map()
        const existingTargetLinks = Array.isArray(target.mergedQuoteLinks) ? target.mergedQuoteLinks : []
        for (const item of existingTargetLinks) {
          if (item && typeof item.quote === 'string' && item.quote.trim()) {
            linkByQuote.set(item.quote.trim(), normalizeSessionAnchor(item.anchor))
          }
        }
        for (const q of nextMergedQuotes) {
          const clean = typeof q === 'string' ? q.trim() : ''
          if (clean && !linkByQuote.has(clean)) {
            linkByQuote.set(clean, null)
          }
        }

        const addQuoteWithAnchor = (q, anchor = null) => {
          const clean = typeof q === 'string' ? q.trim() : ''
          if (!clean) return
          if (clean === (target.userQuote || '').trim()) return
          const normAnchor = normalizeSessionAnchor(anchor)
          if (!nextMergedQuotes.includes(clean)) {
            nextMergedQuotes.push(clean)
            linkByQuote.set(clean, normAnchor)
          } else if (normAnchor && !linkByQuote.get(clean)) {
            linkByQuote.set(clean, normAnchor)
          }
        }

        const sourcePrimaryQuoteAnchor = source.userQuoteAnchor
          || (source.originSession && source.userQuote
              ? this._resolveQuoteAnchor({
                  sessionId: source.originSession,
                  quote: source.userQuote,
                  createdAt: source.createdAt,
                  fallbackLatest: false,
                })
              : null)
          || source.originAnchor
          || null
        addQuoteWithAnchor(source.userQuote, sourcePrimaryQuoteAnchor)

        const sourceLinkMap = new Map(
          (Array.isArray(source.mergedQuoteLinks) ? source.mergedQuoteLinks : [])
            .filter(item => item && typeof item.quote === 'string' && item.quote.trim())
            .map(item => [item.quote.trim(), normalizeSessionAnchor(item.anchor)]),
        )
        for (const sq of source.mergedQuotes ?? []) {
          const cleanSq = typeof sq === 'string' ? sq.trim() : ''
          const sqAnchor = sourceLinkMap.get(cleanSq)
            || (source.originSession && cleanSq
                ? this._resolveQuoteAnchor({
                    sessionId: source.originSession,
                    quote: cleanSq,
                    createdAt: source.createdAt,
                    fallbackLatest: false,
                  })
                : null)
          addQuoteWithAnchor(cleanSq, sqAnchor)
        }

        const nextMergedQuoteLinks = normalizeQuoteLinks(
          nextMergedQuotes.map(q => ({ quote: q, anchor: linkByQuote.get(q) ?? null })),
        )

        const targetPatch = {
          id: targetId,
          mergedQuotes: nextMergedQuotes,
          mergedQuoteLinks: nextMergedQuoteLinks,
        }
        if (targetUnderSource) {
          const liftedParent = source.parentId && source.parentId !== targetId ? source.parentId : null
          targetPatch.parentId = liftedParent
          targetPatch.belongsTo = liftedParent
        }
        if (args.title !== undefined && String(args.title).trim()) {
          targetPatch.title = normalizeText(args.title, { maxLen: 40, field: 'title', required: true })
        }
        if (args.summary !== undefined) {
          targetPatch.summary = normalizeText(args.summary, { maxLen: 400 })
        }
        if (Array.isArray(target.dependsOn) && target.dependsOn.includes(sourceId)) {
          targetPatch.dependsOn = target.dependsOn.filter(d => d !== sourceId)
        }
        const mergedRelSet = new Set((target.relatesTo ?? []).filter(r => r !== sourceId && r !== targetId))
        for (const sr of source.relatesTo ?? []) {
          if (sr !== sourceId && sr !== targetId && (isCrossWorkspaceRef(sr) || (state.nodesById.has(sr) && !state.nodesById.get(sr).archivedReason))) {
            mergedRelSet.add(sr)
          }
        }
        const mergedRelList = Array.from(mergedRelSet)
        if (
          mergedRelList.length !== (target.relatesTo ?? []).length ||
          (target.relatesTo ?? []).includes(sourceId)
        ) {
          targetPatch.relatesTo = mergedRelList
        }
        const hasSourceNotes = source.relationNotes && Object.keys(source.relationNotes).length > 0
        const hasTargetNotes = target.relationNotes && Object.keys(target.relationNotes).length > 0
        if (hasSourceNotes || hasTargetNotes) {
          const combinedNotes = { ...(source.relationNotes || {}), ...(target.relationNotes || {}) }
          delete combinedNotes[sourceId]
          delete combinedNotes[targetId]
          const cleanedNotes = normalizeRelationNotes(combinedNotes, mergedRelList)
          if (Object.keys(cleanedNotes).length > 0 || hasTargetNotes) {
            targetPatch.relationNotes = cleanedNotes
          }
        }
        events.push({ type: 'node.updated', payload: targetPatch })

        // 4. Archive sourceId with archivedReason: 'merged'
        const mergeReasonNote = args.reason
          ? normalizeText(args.reason, { maxLen: 240 })
          : `已合并入「${targetPatch.title || target.title}」(${targetId})`
        events.push({
          type: 'node.archived',
          payload: {
            id: sourceId,
            reason: 'merged',
            mergedInto: targetId,
            summary: mergeReasonNote,
            waiveDownstream: true,
          },
        })

        return {
          events,
          resultSummary: {
            sourceId,
            targetId,
            archivedReason: 'merged',
            reparentedChildIds,
            migratedRefNodeIds,
            mergedQuotesCount: nextMergedQuotes.length,
          },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'anchor_open') {
      const openId = String(args.openId ?? args.id ?? '').trim()
      if (!openId) {
        throw new IntentTreeError('INVALID_INPUT', 'anchor_open requires openId (or id)')
      }
      const rawAnchor = args.anchorNodeId
      const cleanAnchor = rawAnchor === null || rawAnchor === undefined || String(rawAnchor).trim() === ''
        ? null
        : String(rawAnchor).trim()

      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const hasLedgerOpen = state.openById.has(openId)
        if (!hasLedgerOpen) {
          // Also allow anchoring disk-scanned open items if present in current snapshot
          const snap = buildSnapshot(state)
          const existsInSnap = (snap.open ?? []).some(o => o.id === openId)
          if (!existsInSnap) {
            throw new IntentTreeError('UNKNOWN_OPEN', `Open idea "${openId}" not found in this workspace`)
          }
        }
        if (cleanAnchor) {
          const anchorNode = assertNodeExists(state, cleanAnchor)
          if (anchorNode.archivedReason) {
            throw new IntentTreeError('INVALID_INPUT', `Cannot anchor open idea to archived node "${cleanAnchor}"`)
          }
        }
        return {
          event: {
            type: 'open.anchored',
            payload: {
              openId,
              anchorNodeId: cleanAnchor,
            },
          },
          resultSummary: { openId, anchorNodeId: cleanAnchor },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'assign') {
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        const holder = normalizeText(args.holder ?? actor, { maxLen: 80, field: 'holder', required: true })
        const status = args.status ? normalizeNodeStatus(args.status) : (node.status === 'debt' ? 'running' : node.status)
        if (status === 'accepted') {
          throw new IntentTreeError('INVALID_INPUT', 'Use action="finish" to mark a node accepted')
        }
        const assignPayload = {
          id: node.id,
          holder,
          holderLabel: args.holderLabel ? normalizeText(args.holderLabel, { maxLen: 60 }) : `${holder} 施工中`,
          status,
        }
        const leavingNeedsDecision = node.status === 'needs_decision' && status !== 'needs_decision'
        if (leavingNeedsDecision) {
          assignPayload.needsDecision = null
          assignPayload.decisionQuestion = ''
          assignPayload.decisionOptions = []
        } else {
          if (args.decisionQuestion !== undefined || args.question !== undefined) {
            const dq = normalizeText(args.decisionQuestion ?? args.question ?? '', { maxLen: 240 })
            assignPayload.decisionQuestion = dq
            if (status === 'needs_decision') assignPayload.needsDecision = dq || node.summary || node.title
          } else if (status === 'needs_decision') {
            assignPayload.needsDecision = normalizeText(args.needsDecision ?? node.decisionQuestion ?? node.needsDecision ?? node.summary ?? node.title, { maxLen: 240 })
          }
          if (args.decisionOptions !== undefined) {
            assignPayload.decisionOptions = normalizeDecisionOptions(args.decisionOptions)
          }
        }
        return {
          event: {
            type: 'node.assigned',
            payload: assignPayload,
          },
          resultSummary: { nodeId: node.id, holder, status },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'split') {
      const tasks = Array.isArray(args.tasks) ? args.tasks : []
      if (tasks.length === 0) {
        throw new IntentTreeError('INVALID_INPUT', 'split requires a non-empty tasks[] array')
      }
      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        const parent = assertNodeExists(state, args.id || args.parentId)
        assertExpectedEpoch(parent, args.expectedEpoch)
        const events = []
        const createdIds = []
        const shadowNodes = new Map(state.nodesById)

        const defaultOriginSession = args.originSession !== undefined
          ? args.originSession
          : (args.sessionId ? String(args.sessionId).trim() : (parent.originSession ?? null))
        const defaultOriginAnchor = this._resolveCreationAnchor({
          sessionId: defaultOriginSession,
          callId: args.callId || null,
          explicit: args.originAnchor,
        })

        for (const item of tasks) {
          const entry = typeof item === 'string' ? { title: item } : item
          const itemOriginSession = entry.originSession !== undefined ? entry.originSession : defaultOriginSession
          const itemQuote = entry.userQuote ?? entry.quote ?? ''
          const itemOriginAnchor = entry.originAnchor !== undefined
            ? this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null, explicit: entry.originAnchor })
            : (itemOriginSession === defaultOriginSession
                ? defaultOriginAnchor
                : this._resolveCreationAnchor({ sessionId: itemOriginSession, callId: args.callId || null }))
          const inheritParentQuoteAnchor = itemQuote && parent.userQuote && itemQuote.trim() === parent.userQuote.trim()
            ? parent.userQuoteAnchor
            : null
          const itemQuoteAnchor = this._resolveQuoteAnchor({
            sessionId: itemOriginSession,
            quote: itemQuote,
            explicit: entry.userQuoteAnchor || inheritParentQuoteAnchor,
          })
          const payload = validateCreatePayload(
            { nodesById: shadowNodes, meta },
            {
              ...entry,
              originSession: itemOriginSession,
              originAnchor: itemOriginAnchor,
              userQuoteAnchor: itemQuoteAnchor,
              parentId: parent.id,
              belongsTo: parent.id,
            },
          )
          shadowNodes.set(payload.id, { ...payload, dependsOn: payload.dependsOn })
          events.push({ type: 'node.created', payload })
          createdIds.push(payload.id)
        }

        return {
          events,
          resultSummary: { parentId: parent.id, createdIds },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'update') {
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        const patch = { id: node.id }
        if (args.title !== undefined) patch.title = normalizeText(args.title, { maxLen: 40, field: 'title', required: true })
        if (args.summary !== undefined) patch.summary = normalizeText(args.summary, { maxLen: 400 })
        if (args.icon !== undefined) patch.icon = String(args.icon).trim()
        if (args.parentId !== undefined) {
          const nextParentId = validateParent(state.nodesById, node.id, args.parentId)
          patch.parentId = nextParentId
          patch.belongsTo = nextParentId
        }
        if (args.relatesTo !== undefined) {
          const existingNotes = node.relationNotes && typeof node.relationNotes === 'object' ? { ...node.relationNotes } : {}
          const mergedNoteInput = args.relationNotes && typeof args.relationNotes === 'object' && !Array.isArray(args.relationNotes)
            ? { ...existingNotes, ...args.relationNotes }
            : existingNotes
          const parsedRel = parseRelatesToInput(
            state.nodesById,
            node.id,
            args.relatesTo,
            mergedNoteInput,
            { workspacePath: state.meta?.workspacePath },
          )
          patch.relatesTo = parsedRel.relatesTo
          patch.relationNotes = parsedRel.relationNotes
        } else if (args.relationNotes !== undefined) {
          if (args.relationNotes === null || typeof args.relationNotes !== 'object' || Array.isArray(args.relationNotes)) {
            throw new IntentTreeError('INVALID_INPUT', 'relationNotes must be an object mapping target node ID to a short note')
          }
          const nextNotes = { ...(node.relationNotes || {}) }
          for (const [k, v] of Object.entries(args.relationNotes)) {
            const key = String(k ?? '').trim()
            if (!key) continue
            if (v === null || v === '' || (typeof v === 'string' && !v.trim())) {
              delete nextNotes[key]
            } else if (typeof v === 'string') {
              nextNotes[key] = v
            }
          }
          patch.relationNotes = normalizeRelationNotes(nextNotes, node.relatesTo ?? [])
        }
        if (args.originSession !== undefined) {
          patch.originSession = args.originSession ? normalizeText(args.originSession, { maxLen: 120 }) : null
        }
        if (args.originAnchor !== undefined) {
          patch.originAnchor = normalizeSessionAnchor(args.originAnchor)
        }
        if (args.userQuoteAnchor !== undefined) {
          patch.userQuoteAnchor = normalizeSessionAnchor(args.userQuoteAnchor)
        }
        if (Array.isArray(args.mergedQuoteLinks)) {
          patch.mergedQuoteLinks = normalizeQuoteLinks(args.mergedQuoteLinks)
          if (args.mergedQuotes === undefined) {
            patch.mergedQuotes = patch.mergedQuoteLinks.map(item => item.quote)
          }
        }
        if (args.externalRef !== undefined) patch.externalRef = args.externalRef ? normalizeText(args.externalRef, { maxLen: 160 }) : null
        if (args.guildTicketId !== undefined) patch.guildTicketId = args.guildTicketId ? normalizeText(args.guildTicketId, { maxLen: 80 }) : null
        if (args.correctionOld !== undefined) patch.correctionOld = normalizeText(args.correctionOld, { maxLen: 240 })
        if (args.correctionNew !== undefined) patch.correctionNew = normalizeText(args.correctionNew, { maxLen: 240 })
        if (args.pinned !== undefined) patch.pinned = Boolean(args.pinned)
        if (args.restricted !== undefined) patch.restricted = Boolean(args.restricted)
        if (args.decisionOnly !== undefined) patch.decisionOnly = Boolean(args.decisionOnly)
        if (args.kind !== undefined) {
          patch.kind = normalizeNodeKind(args.kind, 'task')
          if (args.decisionOnly === undefined) {
            patch.decisionOnly = patch.kind === 'decision'
          }
          if (patch.kind === 'intent' && node.status === 'accepted' && args.status === undefined) {
            patch.status = 'running'
          }
        }
        if (args.dependsOn !== undefined) {
          patch.dependsOn = validateDependsOn(state.nodesById, node.id, args.dependsOn, { workspacePath: state.meta?.workspacePath })
        }
        if (args.decisionQuestion !== undefined || args.question !== undefined) {
          patch.decisionQuestion = normalizeText(args.decisionQuestion ?? args.question ?? '', { maxLen: 240 })
        }
        if (args.decisionOptions !== undefined) {
          patch.decisionOptions = normalizeDecisionOptions(args.decisionOptions)
        }
        if (args.status !== undefined) {
          const nextStatus = normalizeNodeStatus(args.status)
          if (nextStatus === 'accepted') {
            throw new IntentTreeError('INVALID_INPUT', 'Use action="finish" (or action="decide" on a decisionOnly gate) to transition a node to accepted')
          }
          patch.status = nextStatus
          if (nextStatus === 'needs_decision') {
            const explicitQ = patch.decisionQuestion !== undefined
              ? patch.decisionQuestion
              : (args.needsDecision !== undefined ? normalizeText(args.needsDecision, { maxLen: 240 }) : '')
            patch.needsDecision = explicitQ || node.decisionQuestion || node.needsDecision || node.summary || node.title
          } else if (node.status === 'needs_decision') {
            // Automatically clear stale decision fields when leaving needs_decision
            patch.needsDecision = null
            patch.decisionQuestion = ''
            patch.decisionOptions = []
          }
        }
        if (args.needsDecision !== undefined && !(node.status === 'needs_decision' && patch.status && patch.status !== 'needs_decision')) {
          patch.needsDecision = args.needsDecision ? normalizeText(args.needsDecision, { maxLen: 240 }) : null
          if (patch.decisionQuestion === undefined && args.needsDecision) {
            patch.decisionQuestion = normalizeText(args.needsDecision, { maxLen: 240 })
          }
        }
        return {
          event: { type: 'node.updated', payload: patch },
          resultSummary: { nodeId: node.id },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'finish') {
      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        if (isIntentNode(node)) {
          throw new IntentTreeError(
            'INVALID_TRANSITION',
            `Node "${node.id}" is an evergreen architectural intent (kind="intent") and cannot be marked finished; finish concrete child nodes, archive it, or switch kind="task" first.`,
          )
        }
        const { reply, evidence, handoffPath, verifiedEvidence } = validateFinishInvariants(state, node, {
          ...args,
          actor,
          actorRole,
          originCwd,
          dshHome: this.getDshHome(),
          ctx: this.ctx,
        }, meta)
        return {
          event: {
            type: 'node.finished',
            payload: {
              id: node.id,
              status: 'accepted',
              reply,
              evidence,
              handoffPath: handoffPath || node.handoffPath,
              summary: args.summary ? normalizeText(args.summary, { maxLen: 400 }) : (reply || node.summary),
            },
          },
          resultSummary: { nodeId: node.id, status: 'accepted', verifiedEvidence },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'decide') {
      const decideAction = validateDecidePermission({ ...args, actorRole })
      let decidedNodeSnapshot = null
      let prevBlockedIds = new Set()
      let resolvedWorkspacePath = workspacePath
      let resolvedOptionLabel = ''
      let resolvedOptionSummary = ''
      let resolvedEffect = 'approve'

      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        resolvedWorkspacePath = meta.workspacePath
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        decidedNodeSnapshot = { ...node }
        prevBlockedIds = new Set(
          Array.from(state.nodesById.values())
            .filter(n => !n.archivedReason && n.status === 'blocked')
            .map(n => n.id),
        )
        const decisionId = shortId('DEC')
        let optionId = null
        let optionLabel = ''
        let optionSummary = ''
        let effect = 'approve'
        let defaultRuling = '老板已拍板裁决。'

        if (decideAction === 'option') {
          const wantedId = String(args.optionId).trim()
          const matched = (node.decisionOptions ?? []).find(o => o.id === wantedId)
          if (!matched) {
            throw new IntentTreeError(
              'INVALID_INPUT',
              `Option "${wantedId}" does not exist on node "${node.id}"`,
              { nodeId: node.id, optionId: wantedId },
            )
          }
          optionId = matched.id
          optionLabel = matched.label
          optionSummary = matched.summary || ''
          effect = matched.effect || 'approve'
          defaultRuling = optionSummary
            ? `选定「${optionLabel}」：${optionSummary}`
            : `选定「${optionLabel}」`
        } else {
          const defaultRulings = {
            approve: '老板拍板：批准按当前方案推进。',
            revise: '老板拍板：退回重拟方案，请调整并补充差异说明后再提交。',
            to_open: '老板拍板：暂不设硬约束，转入 90% 开放灵感池并释放下游阻塞。',
            move_to_open: '老板拍板：暂不设硬约束，转入 90% 开放灵感池并释放下游阻塞。',
            custom: '老板已拍板裁决。',
            // Backward-compatible legacy actions
            approve_unrestricted: '老板拍板：按无限制方案放行推进。',
            allow_unrestricted: '老板拍板：按无限制方案放行推进。',
            keep_limit: '老板拍板：保留既有约束并继续推进。',
            keep_restriction: '老板拍板：保留既有约束并继续推进。',
          }
          defaultRuling = defaultRulings[decideAction] || '老板已拍板裁决。'
          if (decideAction === 'to_open' || decideAction === 'move_to_open') {
            effect = 'open'
          } else if (decideAction === 'revise') {
            effect = 'reject'
          } else if (args.effect && ['approve', 'defer', 'reject', 'open'].includes(String(args.effect).trim().toLowerCase())) {
            effect = String(args.effect).trim().toLowerCase()
          } else {
            effect = 'approve'
          }
        }

        resolvedOptionLabel = optionLabel
        resolvedOptionSummary = optionSummary
        resolvedEffect = effect

        const ruling = normalizeText(args.ruling || args.reply || args.summary || defaultRuling, {
          maxLen: 360,
          field: 'ruling',
          required: true,
        })
        let openItem = null
        if (effect === 'open') {
          const openId = shortId('O')
          const relPath = writeOpenIdeaFile(meta, {
            id: openId,
            title: node.title,
            text: `${ruling}（原说明：${node.summary || node.title}）`,
            userQuote: node.userQuote,
            source: actor,
          })
          openItem = {
            id: openId,
            title: node.title,
            text: ruling,
            userQuote: node.userQuote,
            anchorNodeId: node.parentId,
            path: relPath,
            source: actor,
            icon: 'iceFire',
            promotedNodeId: null,
            createdAt: new Date().toISOString(),
          }
        }
        const targetStatus = args.targetStatus
          ? normalizeNodeStatus(args.targetStatus)
          : undefined

        return {
          event: {
            type: 'decision.recorded',
            payload: {
              decisionId,
              nodeId: node.id,
              action: decideAction,
              choice: decideAction,
              optionId,
              optionLabel,
              optionSummary,
              effect,
              ruling,
              actor,
              originalQuote: node.userQuote || '',
              evidence: normalizeText(args.evidence ?? '', { maxLen: 240 }),
              summary: args.summary ? normalizeText(args.summary, { maxLen: 400 }) : ruling,
              targetStatus,
              openItem,
            },
          },
          resultSummary: {
            decisionId,
            nodeId: node.id,
            decideAction,
            choice: decideAction,
            optionId,
            optionLabel,
            effect,
            ruling,
          },
        }
      })

      if (res.idempotent || !decidedNodeSnapshot) {
        return { ok: true, action, ...res }
      }

      // Identify newly unlocked downstream nodes & ready direct execution children (top-level direction approval)
      const snapNodes = res.snapshot?.nodes ?? []
      const updatedTargetNode = snapNodes.find(n => n.id === decidedNodeSnapshot.id) || null
      const nextStatus = updatedTargetNode?.status || (resolvedEffect === 'open' ? 'archived' : 'running')
      const unlockedNodes = snapNodes.filter(
        n => prevBlockedIds.has(n.id) && n.status !== 'blocked',
      )
      const isTopRootApprove = !decidedNodeSnapshot.parentId && resolvedEffect === 'approve'
      const readyChildNodes = isTopRootApprove
        ? snapNodes.filter(
            n => n.parentId === decidedNodeSnapshot.id &&
              n.status !== 'blocked' &&
              n.status !== 'needs_decision' &&
              n.status !== 'accepted',
          )
        : []
      const sessionTargets = new Map()
      const addTarget = (sid, nodeId, role) => {
        if (!isDispatchableSessionId(sid)) return
        const clean = sid.trim()
        if (!sessionTargets.has(clean)) {
          sessionTargets.set(clean, { sessionId: clean, nodeIds: [], roles: [] })
        }
        const entry = sessionTargets.get(clean)
        if (!entry.nodeIds.includes(nodeId)) entry.nodeIds.push(nodeId)
        if (!entry.roles.includes(role)) entry.roles.push(role)
      }

      addTarget(decidedNodeSnapshot.holder, decidedNodeSnapshot.id, 'target')
      for (const un of unlockedNodes) {
        addTarget(un.holder, un.id, 'unlocked_downstream')
      }
      for (const rc of readyChildNodes) {
        addTarget(rc.holder, rc.id, 'ready_child')
      }

      let notifyStatus = 'no_holder'
      let notifiedSessionId = null
      const notifications = []

      if (sessionTargets.size > 0) {
        const canonicalTargetWs = isGlobalWorkspaceId(resolvedWorkspacePath)
          ? GLOBAL_WORKSPACE_ID
          : this._canonicalizePath(resolvedWorkspacePath)

        for (const target of sessionTargets.values()) {
          const holderWs = this.resolveWorkspaceBySessionId(target.sessionId)
          const canonicalHolderWs = holderWs ? this._canonicalizePath(holderWs) : null
          const isCrossWorkspace = isGlobalWorkspaceId(canonicalTargetWs)
            || !canonicalHolderWs
            || canonicalHolderWs !== canonicalTargetWs
          const noticeText = buildDecisionNotificationText({
            workspacePath: resolvedWorkspacePath,
            decisionId: res.result.decisionId,
            node: decidedNodeSnapshot,
            nextStatus,
            decideAction,
            optionLabel: resolvedOptionLabel,
            optionSummary: resolvedOptionSummary,
            effect: resolvedEffect,
            ruling: res.result.ruling,
            unlockedNodes,
            readyChildNodes,
            isCrossWorkspace,
          })
          const delivery = await this._notifySession(target.sessionId, noticeText, {
            decisionId: res.result.decisionId,
            nodeId: decidedNodeSnapshot.id,
            nodeIds: target.nodeIds,
            workspacePath: resolvedWorkspacePath,
            isCrossWorkspace,
          })
          notifications.push({
            sessionId: target.sessionId,
            nodeIds: target.nodeIds,
            roles: target.roles,
            status: delivery.status,
            ...(isCrossWorkspace ? { crossWorkspace: true } : {}),
            ...(delivery.reason ? { reason: delivery.reason } : {}),
          })
        }

        const firstNotified = notifications.find(n => n.status === 'notified')
        if (firstNotified) {
          notifyStatus = 'notified'
          notifiedSessionId = firstNotified.sessionId
        } else {
          notifyStatus = 'session_inactive'
          notifiedSessionId = notifications[0]?.sessionId ?? null
        }
      }

      const notifiedRes = await this._mutate(
        workspacePath,
        { actor },
        () => ({
          event: {
            type: 'decision.notified',
            payload: {
              decisionId: res.result.decisionId,
              nodeId: decidedNodeSnapshot.id,
              notifiedSessionId,
              notifyStatus,
              notifications,
            },
          },
          resultSummary: {
            ...res.result,
            nextStatus,
            notifiedSessionId,
            notifyStatus,
            notifications,
            unlockedNodeIds: unlockedNodes.map(n => n.id),
            readyChildNodeIds: readyChildNodes.map(n => n.id),
          },
        }),
      )

      return {
        ok: true,
        action,
        idempotent: false,
        revision: notifiedRes.revision,
        notifiedSessionId,
        notifyStatus,
        notifications,
        result: notifiedRes.result,
        snapshot: notifiedRes.snapshot,
      }
    }

    if (action === 'inspect') {
      let targetNodeSnapshot = null
      let plannedInspectionId = null
      let plannedReportPath = null
      let plannedAbsReportPath = null
      let resolvedWorkspacePath = workspacePath
      let plannedInspector = null
      let plannedRequestedBy = null
      let plannedScope = null

      // Step 1: Atomically persist a `pending` inspection ticket (NEVER write fake report or mark completed)
      const createdRes = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        resolvedWorkspacePath = meta.workspacePath
        const node = assertNodeExists(state, args.id)
        const { inspector, requestedBy } = validateInspectPermission(node, {
          ...args,
          actor,
          actorRole,
        })
        const inspectionId = shortId('INSP')
        const rawInspectScope = args.scope && String(args.scope).trim().toLowerCase() !== 'global'
          ? args.scope
          : ''
        const scope = normalizeText(
          rawInspectScope || '核查目标范围守恒、前置依赖、老板原话锚点与未授权限制',
          { maxLen: 240 },
        )
        const reportPath = resolveInspectionReportPath(meta, { inspectionId, nodeId: node.id })
        targetNodeSnapshot = { ...node }
        plannedInspectionId = inspectionId
        plannedReportPath = reportPath
        plannedAbsReportPath = path.join(meta.baseDir || meta.workspacePath, reportPath)
        plannedInspector = inspector
        plannedRequestedBy = requestedBy
        plannedScope = scope

        return {
          event: {
            type: 'inspection.created',
            payload: {
              inspectionId,
              nodeId: node.id,
              inspector,
              inspectorSessionId: null,
              requestedBy,
              scope,
              summary: '已创建独立督察单，正在派驻只读督察会话…',
              reportPath,
              status: 'pending',
            },
          },
          resultSummary: {
            inspectionId,
            nodeId: node.id,
            inspector,
            inspectorSessionId: null,
            reportPath,
            status: 'pending',
          },
        }
      })

      if (createdRes.idempotent || !targetNodeSnapshot) {
        return { ok: true, action, ...createdRes }
      }

      // Step 2: Dispatch a brand-new, independent, read-only inspector session through DSH Host
      try {
        const dispatched = await this._dispatchInspectorSession({
          workspacePath: resolvedWorkspacePath,
          callerCwd: originCwd,
          inspectionId: plannedInspectionId,
          node: targetNodeSnapshot,
          inspector: plannedInspector,
          requestedBy: plannedRequestedBy,
          scope: plannedScope,
          reportPath: plannedReportPath,
          absReportPath: plannedAbsReportPath,
          inspectorProvider: args.inspectorProvider,
          inspectorModel: args.inspectorModel,
          inspectorReasoningEffort: args.inspectorReasoningEffort,
        })

        const inspectorSessionId = dispatched?.inspectorSessionId ? String(dispatched.inspectorSessionId).trim() : ''
        if (!inspectorSessionId) {
          throw new IntentTreeError(
            'INSPECTOR_DISPATCH_UNAVAILABLE',
            '督察会话调度未返回有效 inspectorSessionId',
          )
        }
        const selectedModel = dispatched?.selectedModel || null
        const modelLabel = selectedModel
          ? `${selectedModel.provider}/${selectedModel.model}${selectedModel.reasoningEffort ? `@${selectedModel.reasoningEffort}` : ''}`
          : null

        const updatedRes = await this._mutate(
          workspacePath,
          { actor },
          () => ({
            event: {
              type: 'inspection.updated',
              payload: {
                inspectionId: plannedInspectionId,
                status: 'pending',
                inspectorSessionId,
                ...(selectedModel ? { model: selectedModel } : {}),
                dispatchedAt: new Date().toISOString(),
                summary: modelLabel
                  ? `独立督察猫会话（${inspectorSessionId} · ${modelLabel}）已启动，只读巡检中…`
                  : `独立督察猫会话（${inspectorSessionId}）已启动，只读巡检中…`,
              },
            },
            resultSummary: {
              inspectionId: plannedInspectionId,
              nodeId: targetNodeSnapshot.id,
              inspector: plannedInspector,
              inspectorSessionId,
              ...(selectedModel ? { model: selectedModel } : {}),
              reportPath: plannedReportPath,
              status: 'pending',
            },
          }),
        )

        return { ok: true, action, ...updatedRes }
      } catch (err) {
        const errorCode = err?.code || 'INSPECTOR_DISPATCH_UNAVAILABLE'
        const errorMessage = err instanceof Error ? err.message : String(err)

        // Honestly mark inspection as `failed` — NEVER fabricate a report or mark `completed`!
        const failedRes = await this._mutate(
          workspacePath,
          { actor },
          () => ({
            event: {
              type: 'inspection.updated',
              payload: {
                inspectionId: plannedInspectionId,
                status: 'failed',
                errorCode,
                errorMessage,
                summary: `独立督察调度失败（${errorCode}）：${errorMessage}`,
              },
            },
            resultSummary: {
              inspectionId: plannedInspectionId,
              nodeId: targetNodeSnapshot.id,
              status: 'failed',
              errorCode,
              errorMessage,
            },
          }),
        )

        throw new IntentTreeError(
          errorCode === 'FORBIDDEN_SELF_INSPECT' ? 'FORBIDDEN_SELF_INSPECT' : 'INSPECTOR_DISPATCH_UNAVAILABLE',
          errorMessage,
          {
            inspectionId: plannedInspectionId,
            nodeId: targetNodeSnapshot.id,
            status: 'failed',
            reportPath: plannedReportPath,
            revision: failedRes.revision,
          },
        )
      }
    }

    if (action === 'complete_inspect') {
      const inspectionId = String(args.inspectionId || args.id || '').trim()
      if (!inspectionId) {
        throw new IntentTreeError('INVALID_INPUT', 'complete_inspect requires inspectionId')
      }
      const nextStatus = String(args.status || 'completed').trim()
      if (nextStatus !== 'completed' && nextStatus !== 'failed') {
        throw new IntentTreeError('INVALID_INPUT', `complete_inspect status must be "completed" or "failed", got "${nextStatus}"`)
      }

      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        const insp = state.inspectionsById.get(inspectionId)
        if (!insp) {
          throw new IntentTreeError('UNKNOWN_INSPECTION', `Inspection "${inspectionId}" not found in this workspace`)
        }
        const node = state.nodesById.get(insp.nodeId)
        const isBoss = actorRole === 'user' || actorRole === 'boss'

        const rawArchivedBy = args.archivedBy !== undefined && args.archivedBy !== null
          ? String(args.archivedBy).trim()
          : ''
        const rawTakeoverReason = args.takeoverReason !== undefined && args.takeoverReason !== null
          ? String(args.takeoverReason).trim()
          : ''
        const requestedFallbackArchive = Boolean(rawArchivedBy && (rawTakeoverReason || args.fallbackArchive === true))
        const isSessionMismatch = Boolean(insp.inspectorSessionId && actor && actor !== insp.inspectorSessionId)

        let usedFallbackArchive = false
        let archivedBy = null
        let takeoverReason = null
        let archivedAt = null

        if (!isBoss) {
          if (node?.holder && actor === node.holder && actor !== insp.inspectorSessionId) {
            throw new IntentTreeError(
              'FORBIDDEN_SELF_INSPECT',
              `禁止被审节点持票人「${node.holder}」代督察猫回写 complete_inspect`,
              { inspectionId, nodeId: insp.nodeId, actor },
            )
          }
          if (isSessionMismatch) {
            if (requestedFallbackArchive && insp.status === 'pending') {
              usedFallbackArchive = true
            } else {
              throw new IntentTreeError(
                'FORBIDDEN_INSPECT_COMPLETE',
                `督察单 ${inspectionId} 仅允许独立督察会话 ${insp.inspectorSessionId} 回写，拒绝 ${actor}`,
                { inspectionId, expectedSessionId: insp.inspectorSessionId, actor },
              )
            }
          }
        } else if (requestedFallbackArchive && insp.status === 'pending') {
          usedFallbackArchive = true
        }

        const reportPathCandidate = args.reportPath ?? args.path ?? insp.reportPath
        let finalReportPath = insp.reportPath
        if (nextStatus === 'completed' || usedFallbackArchive) {
          // Strict disk check: fallback archival MUST also verify an existing non-empty report file on disk
          const checked = verifyInspectionReportFile(meta, reportPathCandidate, { originCwd })
          finalReportPath = checked.relPath
        } else if (reportPathCandidate) {
          finalReportPath = String(reportPathCandidate).trim()
        }

        if (usedFallbackArchive) {
          archivedBy = normalizeText(rawArchivedBy, { maxLen: 80, field: 'archivedBy', required: true })
          takeoverReason = normalizeText(
            rawTakeoverReason || '原督察会话已不可继续，已核验落盘报告归档',
            { maxLen: 240, field: 'takeoverReason' },
          )
          archivedAt = new Date().toISOString()
        }

        const summary = normalizeText(
          args.summary ?? args.reply ?? (nextStatus === 'completed' ? '独立督察已完成并落盘报告' : '独立督察未通过或中断'),
          { maxLen: 400, field: 'summary', required: true },
        )
        const verdict = args.verdict ? normalizeText(args.verdict, { maxLen: 40 }) : null

        return {
          event: {
            type: 'inspection.updated',
            payload: {
              inspectionId,
              status: nextStatus,
              reportPath: finalReportPath,
              summary,
              verdict,
              completedAt: new Date().toISOString(),
              completedBy: usedFallbackArchive ? archivedBy : actor,
              ...(usedFallbackArchive
                ? {
                    archivedBy,
                    takeoverReason,
                    archivedAt,
                    fallbackArchived: true,
                  }
                : {}),
              ...(nextStatus === 'failed' && args.errorMessage
                ? { errorMessage: normalizeText(args.errorMessage, { maxLen: 240 }) }
                : {}),
            },
          },
          resultSummary: {
            inspectionId,
            nodeId: insp.nodeId,
            status: nextStatus,
            reportPath: finalReportPath,
            summary,
            verdict,
            inspectorSessionId: insp.inspectorSessionId,
            ...(usedFallbackArchive
              ? {
                  archivedBy,
                  takeoverReason,
                  archivedAt,
                  fallbackArchived: true,
                }
              : {}),
          },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'handoff') {
      const res = await this._mutate(workspacePath, baseOpts, (state, meta) => {
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        const rawPath = String(args.handoffPath ?? args.path ?? '').trim()
        if (!rawPath) {
          throw new IntentTreeError('INVALID_INPUT', 'handoff requires a file path (handoffPath or path)')
        }
        if (rawPath.includes('\n') || rawPath.length > 260) {
          throw new IntentTreeError('INVALID_INPUT', 'handoffPath must be a concise file path, not file contents')
        }
        const relPath = path.isAbsolute(rawPath)
          ? path.relative(meta.baseDir || meta.workspacePath, rawPath)
          : rawPath
        const summary = normalizeText(args.summary ?? args.reply ?? '', { maxLen: 320 })
        const evidence = normalizeText(args.evidence ?? '', { maxLen: 240 })
        return {
          event: {
            type: 'handoff.recorded',
            payload: {
              id: node.id,
              handoffPath: relPath,
              summary,
              evidence,
            },
          },
          resultSummary: { nodeId: node.id, handoffPath: relPath },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'promote_open') {
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const openId = String(args.openId || args.id || '').trim()
        if (!openId) throw new IntentTreeError('INVALID_INPUT', 'openId is required')
        const openItem = state.openById.get(openId)
        if (!openItem) {
          throw new IntentTreeError('UNKNOWN_OPEN', `Open idea "${openId}" not found in ledger`)
        }
        const newNodeId = shortId('N')
        const parentId = args.parentId !== undefined
          ? args.parentId
          : (openItem.anchorNodeId && state.nodesById.has(openItem.anchorNodeId) ? openItem.anchorNodeId : null)
        const originSession = args.originSession !== undefined
          ? args.originSession
          : (openItem.originSession || (args.sessionId ? String(args.sessionId).trim() : null))
        const originAnchor = openItem.originAnchor
          || this._resolveCreationAnchor({
            sessionId: originSession,
            callId: args.callId || null,
            explicit: args.originAnchor,
          })
        const userQuoteAnchor = openItem.userQuoteAnchor
          || this._resolveQuoteAnchor({
            sessionId: originSession,
            quote: openItem.userQuote || '',
            createdAt: openItem.createdAt,
            explicit: args.userQuoteAnchor,
            fallbackLatest: false,
          })
        const payload = validateCreatePayload(state, {
          id: newNodeId,
          title: args.title || openItem.title,
          summary: args.summary || openItem.text || '',
          userQuote: openItem.userQuote || '',
          originSession,
          originAnchor,
          userQuoteAnchor,
          parentId,
          status: 'debt',
          icon: openItem.icon || 'spark',
          holderLabel: '',
        })
        return {
          events: [
            { type: 'node.created', payload },
            { type: 'open.promoted', payload: { openId, nodeId: newNodeId } },
          ],
          resultSummary: { openId, nodeId: newNodeId },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'archive') {
      const reason = validateArchiveReason(args.reason || args.archivedReason)
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        const node = assertNodeExists(state, args.id)
        assertExpectedEpoch(node, args.expectedEpoch)
        return {
          event: {
            type: 'node.archived',
            payload: {
              id: node.id,
              reason,
              summary: args.summary ? normalizeText(args.summary, { maxLen: 360 }) : node.summary,
              waiveDownstream: Boolean(args.waiveDownstream),
            },
          },
          resultSummary: { nodeId: node.id, archivedReason: reason },
        }
      })
      return { ok: true, action, ...res }
    }

    if (action === 'seed_demo') {
      const res = await this._mutate(workspacePath, baseOpts, (state) => {
        if (state.nodesById.size > 0 && !args.force) {
          throw new IntentTreeError('INVALID_INPUT', 'Workspace already contains intent-tree nodes; refusing to overwrite with demo seed')
        }
        const events = generateDemoSeedEvents()
        return {
          events,
          resultSummary: { seededNodes: events.filter(e => e.type === 'node.created').length },
        }
      })
      return { ok: true, action, ...res }
    }

    throw new IntentTreeError('INVALID_INPUT', `Unsupported intent_tree action: "${action}"`)
  }
}
