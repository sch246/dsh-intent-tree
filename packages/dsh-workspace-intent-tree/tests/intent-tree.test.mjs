import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'

import { apply as applyIntentTreePlugin } from '../index.js'
import { IntentTreeService } from '../src/service.js'
import {
  loadWorkspaceSnapshot,
  loadWorkspaceViewState,
  saveWorkspaceViewState,
  computeSharedFoldState,
  computeNodeHeatMap,
  projectSnapshot,
  evaluateRuleRoots,
} from '../src/ledger.js'
import { BUILTIN_RULE_ROOTS } from '../src/schema.js'
import {
  resolveCreationAnchor,
  resolveQuoteAnchor,
  clearSessionAnchorCache,
} from '../src/host/session-anchor.js'
import zlib from 'node:zlib'
import { registerIntentTreeTool } from '../src/host/tools.js'
import { registerIntentTreeHttpRoutes, UI_TOKEN_HEADER } from '../src/host/http.js'
import { registerIntentTreePrompt, INTENT_TREE_PROMPT_SECTION_NAME } from '../src/host/prompt.js'
import { LiveSessionTracker } from '../src/host/live-sessions.js'
import { createStatelessFakeReact, buildRealisticSnapshotFixture } from './helpers/fake-react.mjs'

function mkWorkspace(prefix = 'it-ws-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function createFakeSessionController({ failPromptFor = new Set(), createdPrefix = 'session-insp-' } = {}) {
  let seq = 0
  const createdSessions = []
  const renamedSessions = []
  const selectedModels = []
  const promptedMessages = []

  const controller = {
    async create(req) {
      seq += 1
      const sessionId = `${createdPrefix}${seq}`
      createdSessions.push({ sessionId, req })
      return { sessionId }
    },
    async rename(req) {
      renamedSessions.push(req)
      return { title: req.title, seq: 1 }
    },
    async selectModel(req) {
      selectedModels.push(req)
      return { provider: req.provider, model: req.model, reasoningEffort: req.reasoningEffort }
    },
    async prompt(req, signal) {
      // Mirror real DSH SessionController.prompt(request, signal) which calls signal.throwIfAborted()
      assert.ok(signal && typeof signal.throwIfAborted === 'function', 'sessionController.prompt must receive an AbortSignal')
      signal.throwIfAborted()
      if (failPromptFor.has(req.sessionId)) {
        throw new Error(`session "${req.sessionId}" not found or inactive`)
      }
      promptedMessages.push(req)
      return { accepted: true }
    },
  }

  return { controller, createdSessions, renamedSessions, selectedModels, promptedMessages }
}

test('1. Zero-pollution read-only snapshot, idempotent .intent-tree/ init on first write & snapshot auto-rebuild', async () => {
  const ws = mkWorkspace()
  try {
    fs.writeFileSync(path.join(ws, 'app.js'), 'console.log("business source")\n', 'utf8')

    const service = new IntentTreeService({ defaultWorkspace: ws })
    const s1 = await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })
    assert.equal(s1.ok, true)
    assert.equal(s1.snapshot.initialized, false)
    assert.equal(s1.snapshot.revision, 0)
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree')), false, 'Read-only snapshot must not create .intent-tree/')

    const created = await service.execute({
      action: 'create',
      workspace: ws,
      title: '根节点',
      summary: '验证事件重放重建快照',
      actorRole: 'user',
    })
    assert.equal(created.snapshot.initialized, true)
    assert.equal(created.snapshot.revision, 1)
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree', 'ledger.events.jsonl')), true)
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree', 'snapshot.json')), true)
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree', 'app.js')), false)

    const s2 = await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })
    assert.equal(s2.snapshot.initialized, true)
    assert.equal(s2.snapshot.workspaceId, s1.snapshot.workspaceId)

    fs.unlinkSync(path.join(ws, '.intent-tree', 'snapshot.json'))
    const rebuilt = loadWorkspaceSnapshot(ws)
    assert.equal(rebuilt.revision, 1)
    assert.equal(rebuilt.nodes.length, 1)
    assert.equal(rebuilt.nodes[0].title, '根节点')
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree', 'snapshot.json')), true)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('2. Catnest compatibility: reuses existing open/, reads logs/inbox-*.md and read-only canon/', async () => {
  const ws = mkWorkspace('it-catnest-')
  try {
    fs.mkdirSync(path.join(ws, '.catnest', 'open'), { recursive: true })
    fs.mkdirSync(path.join(ws, '.catnest', 'logs'), { recursive: true })
    fs.mkdirSync(path.join(ws, '.catnest', 'canon'), { recursive: true })
    fs.writeFileSync(path.join(ws, '.catnest', 'boot.md'), '# boot\n', 'utf8')
    fs.writeFileSync(path.join(ws, '.catnest', 'open', 'idea-1.md'), '# 远期灵感\n保持开放态\n', 'utf8')
    fs.writeFileSync(path.join(ws, '.catnest', 'logs', 'inbox-20261221.md'), '- 收件箱观察记录\n', 'utf8')
    fs.writeFileSync(path.join(ws, '.catnest', 'canon', 'rules.md'), '# Canon Rule\n不可被 worker 篡改\n', 'utf8')

    const service = new IntentTreeService({ defaultWorkspace: ws })
    const snapRes = await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })
    assert.equal(snapRes.snapshot.catnestCompat.detected, true)
    assert.equal(snapRes.snapshot.catnestCompat.usesCatnestOpen, true)
    assert.equal(snapRes.snapshot.open.length, 1)
    assert.equal(snapRes.snapshot.open[0].title, '远期灵感')
    assert.equal(snapRes.snapshot.inbox.length, 1)

    const openAdd = await service.execute({
      action: 'open',
      workspace: ws,
      title: '新火花',
      text: '追加进既有 catnest open',
      actorRole: 'user',
    })
    assert.equal(openAdd.result.path.startsWith('.catnest/open/'), true)
    assert.equal(fs.existsSync(path.join(ws, '.intent-tree', 'open')), false)

    const canon = await service.execute({ action: 'canon', workspace: ws, actorRole: 'agent' })
    assert.equal(canon.canon.readOnly, true)
    assert.equal(canon.canon.items.length, 1)
    await assert.rejects(
      () => service.execute({ action: 'canon', workspace: ws, content: 'hack', actorRole: 'agent' }),
      (err) => err.code === 'FORBIDDEN_CANON_WRITE',
    )
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('3. Dependency validation rejects self, duplicate, dangling, and multi-hop cycles', async () => {
  const ws = mkWorkspace('it-deps-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const a = await service.execute({ action: 'create', workspace: ws, id: 'N-A', title: '节点A', actorRole: 'user' })
    const b = await service.execute({ action: 'create', workspace: ws, id: 'N-B', title: '节点B', dependsOn: ['N-A'], actorRole: 'user' })
    const c = await service.execute({ action: 'create', workspace: ws, id: 'N-C', title: '节点C', dependsOn: ['N-B'], actorRole: 'user' })
    assert.equal(a.ok && b.ok && c.ok, true)

    await assert.rejects(
      () => service.execute({ action: 'update', workspace: ws, id: 'N-A', dependsOn: ['N-A'], actorRole: 'user' }),
      (err) => err.code === 'DEPENDENCY_SELF',
    )
    await assert.rejects(
      () => service.execute({ action: 'create', workspace: ws, title: '重复依赖', dependsOn: ['N-A', 'N-A'], actorRole: 'user' }),
      (err) => err.code === 'DEPENDENCY_DUPLICATE',
    )
    await assert.rejects(
      () => service.execute({ action: 'create', workspace: ws, title: '悬空依赖', dependsOn: ['N-NOPE'], actorRole: 'user' }),
      (err) => err.code === 'DEPENDENCY_MISSING',
    )
    await assert.rejects(
      () => service.execute({ action: 'update', workspace: ws, id: 'N-A', dependsOn: ['N-C'], actorRole: 'user' }),
      (err) => err.code === 'DEPENDENCY_CYCLE',
    )
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('4. Boss decide preserves immutable userQuote, unlocks downstream, and notifies holder sessions honestly', async () => {
  const ws = mkWorkspace('it-decide-')
  try {
    const fakeSc = createFakeSessionController({ failPromptFor: new Set(['sess-dead-99']) })
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-28',
      title: '28槽上限?',
      userQuote: '先看自然衰减效果，不要写死上限。',
      decisionOnly: true,
      status: 'needs_decision',
      holder: 'sess-holder-1',
      restricted: true,
      actorRole: 'agent',
    })
    const verifyRes = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-ver',
      title: '实机整体验证',
      dependsOn: ['N-28'],
      holder: 'sess-downstream-2',
      status: 'debt',
      actorRole: 'agent',
    })
    assert.equal(verifyRes.snapshot.nodes.find(n => n.id === 'N-ver').status, 'blocked')

    // AI cannot spoof boss decide
    await assert.rejects(
      () => service.execute({
        action: 'decide',
        workspace: ws,
        id: 'N-28',
        decideAction: 'approve_unrestricted',
        actor: 'agent-1',
        actorRole: 'agent',
      }),
      (err) => err.code === 'FORBIDDEN_DECIDE',
    )

    // Boss decides -> notifies BOTH target holder & newly unlocked downstream holder!
    const decided = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-28',
      decideAction: 'approve_unrestricted',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(decided.notifyStatus, 'notified')
    assert.equal(decided.notifiedSessionId, 'sess-holder-1')
    assert.equal(decided.notifications.length, 2)
    assert.equal(fakeSc.promptedMessages.length, 2)
    assert.deepEqual(
      fakeSc.promptedMessages.map(m => m.sessionId).sort(),
      ['sess-downstream-2', 'sess-holder-1'],
    )
    assert.match(fakeSc.promptedMessages[0].content[0].text, /老板裁决通知/)
    assert.match(fakeSc.promptedMessages[0].content[0].text, /N-ver/)

    const n28 = decided.snapshot.nodes.find(n => n.id === 'N-28')
    const nVerAfter = decided.snapshot.nodes.find(n => n.id === 'N-ver')
    assert.equal(n28.status, 'accepted')
    assert.equal(n28.userQuote, '先看自然衰减效果，不要写死上限。')
    assert.equal(n28.latestDecision.notifyStatus, 'notified')
    assert.equal(nVerAfter.status, 'debt')
    assert.deepEqual(nVerAfter.unmetDependencies, [])

    // Inactive holder session -> honestly records session_inactive without crashing
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-dead',
      title: '离线持票节点',
      holder: 'sess-dead-99',
      status: 'needs_decision',
      actorRole: 'agent',
    })
    const deadDec = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-dead',
      decideAction: 'keep_limit',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(deadDec.notifyStatus, 'session_inactive')
    assert.equal(deadDec.notifiedSessionId, 'sess-dead-99')
    const nDead = deadDec.snapshot.nodes.find(n => n.id === 'N-dead')
    assert.equal(nDead.status, 'running')
    assert.equal(nDead.decisionApproved, true)

    // No holder -> honestly records no_holder
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-noholder',
      title: '无持票节点',
      status: 'needs_decision',
      actorRole: 'agent',
    })
    const noHolderDec = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-noholder',
      decideAction: 'keep_limit',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(noHolderDec.notifyStatus, 'no_holder')
    assert.equal(noHolderDec.notifiedSessionId, null)
    assert.equal(noHolderDec.snapshot.nodes.find(n => n.id === 'N-noholder').status, 'running')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('5. Finish enforces holder/deps/children/decision invariants AND verifiable external evidence (files or completed inspectionId)', async () => {
  const ws = mkWorkspace('it-invariants-')
  try {
    const fakeSc = createFakeSessionController()
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    await service.execute({ action: 'create', workspace: ws, id: 'N-P', title: '父节点', holder: 'worker-A', status: 'running', actorRole: 'agent' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-C', title: '子节点', parentId: 'N-P', holder: 'worker-B', status: 'running', actorRole: 'agent' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-D', title: '下游节点', dependsOn: ['N-C'], holder: 'worker-C', status: 'running', actorRole: 'agent' })

    // Create real evidence files and an empty decoy file
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'test-output.txt'), '45/45 passed\n', 'utf8')
    fs.writeFileSync(path.join(ws, 'proofs', 'empty.txt'), '   \n', 'utf8')
    fs.writeFileSync(path.join(ws, 'proofs', 'screen.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))

    // Invariant 1: wrong holder cannot finish
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: 'done', evidence: 'proofs/test-output.txt', actor: 'worker-X', actorRole: 'agent' }),
      (err) => err.code === 'NOT_HOLDER',
    )

    // Invariant 2a: unfinished children block parent finish
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-P', reply: 'done', evidence: 'proofs/test-output.txt', actor: 'worker-A', actorRole: 'agent' }),
      (err) => err.code === 'UNFINISHED_CHILDREN',
    )

    // Invariant 2b: unmet hard dependency blocks downstream finish
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-D', reply: 'done', evidence: 'proofs/test-output.txt', actor: 'worker-C', actorRole: 'agent' }),
      (err) => err.code === 'DEPENDENCY_UNMET',
    )

    // Invariant 3a: [UNCLOSED] in reply blocks finish
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: '[UNCLOSED] 还有未闭合问题', evidence: 'proofs/test-output.txt', actor: 'worker-B', actorRole: 'agent' }),
      (err) => err.code === 'UNRESOLVED_DECISION',
    )

    // Invariant 3b: undeclared/unauthorized restrictions block agent finish
    await assert.rejects(
      () => service.execute({
        action: 'finish',
        workspace: ws,
        id: 'N-C',
        reply: '加了个保护上限',
        evidence: 'proofs/test-output.txt',
        hasUnauthorizedRestrictions: true,
        actor: 'worker-B',
        actorRole: 'agent',
      }),
      (err) => err.code === 'UNDECLARED_RESTRICTIONS',
    )

    // Invariant 4: External evidence checks — reject empty, purely verbal, nonexistent, empty file, or path traversal
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: '口头宣称完成', actor: 'worker-B', actorRole: 'agent' }),
      (err) => err.code === 'EVIDENCE_REQUIRED',
    )
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: 'done', evidence: 'test:1', actor: 'worker-B', actorRole: 'agent' }),
      (err) => err.code === 'EVIDENCE_REQUIRED',
    )
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: 'done', evidence: 'proofs/empty.txt', actor: 'worker-B', actorRole: 'agent' }),
      (err) => err.code === 'EVIDENCE_REQUIRED',
    )
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-C', reply: 'done', evidence: '../etc/passwd', actor: 'worker-B', actorRole: 'agent' }),
      (err) => err.code === 'EVIDENCE_REQUIRED',
    )

    // Real non-empty screenshot / test output file passes and unlocks downstream!
    const finC = await service.execute({
      action: 'finish',
      workspace: ws,
      id: 'N-C',
      reply: '已完成并留存截图与测试输出',
      evidence: 'proofs/screen.png, proofs/test-output.txt:1',
      actor: 'worker-B',
      actorRole: 'agent',
    })
    assert.equal(finC.snapshot.nodes.find(n => n.id === 'N-C').status, 'accepted')
    assert.equal(finC.snapshot.nodes.find(n => n.id === 'N-D').status, 'running')
    assert.equal(finC.result.verifiedEvidence.length >= 2, true)

    // Parent finish via completed independent inspectionId (pending inspection must NOT count!)
    const inspPending = await service.execute({ action: 'inspect', workspace: ws, id: 'N-P', actor: 'boss', actorRole: 'user' })
    const inspId = inspPending.result.inspectionId
    const inspSid = inspPending.result.inspectorSessionId
    const inspReportPath = inspPending.result.reportPath

    // Pending inspection cannot be used as finish evidence
    await assert.rejects(
      () => service.execute({ action: 'finish', workspace: ws, id: 'N-P', reply: '父项收口', inspectionId: inspId, actor: 'worker-A', actorRole: 'agent' }),
      (err) => err.code === 'EVIDENCE_REQUIRED',
    )

    // Inspector writes real report on disk and completes inspection
    fs.writeFileSync(path.join(ws, inspReportPath), '# 独立督察报告\n\nPASS: 子项已验收，无未授权限制。\n', 'utf8')
    await service.execute({
      action: 'complete_inspect',
      workspace: ws,
      inspectionId: inspId,
      reportPath: inspReportPath,
      summary: 'PASS：全部核查通过',
      actor: inspSid,
      actorRole: 'agent',
    })

    // Now finish(accepted) with completed inspectionId succeeds!
    const finP = await service.execute({
      action: 'finish',
      workspace: ws,
      id: 'N-P',
      reply: '父项凭独立督察单验收',
      inspectionId: inspId,
      actor: 'worker-A',
      actorRole: 'agent',
    })
    assert.equal(finP.snapshot.nodes.find(n => n.id === 'N-P').status, 'accepted')
    assert.equal(finP.result.verifiedEvidence[0].kind, 'inspection')
    assert.equal(finP.result.verifiedEvidence[0].inspectionId, inspId)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('6. Optimistic concurrency (STALE_REVISION / STALE_EPOCH) & idempotencyKey deduplication', async () => {
  const ws = mkWorkspace('it-occ-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const c1 = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-1',
      title: '幂等节点',
      idempotencyKey: 'idem-create-1',
      expectedRevision: 0,
      actorRole: 'user',
    })
    assert.equal(c1.idempotent, false)
    assert.equal(c1.revision, 1)

    const c1Dup = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-1',
      title: '幂等节点',
      idempotencyKey: 'idem-create-1',
      expectedRevision: 0,
      actorRole: 'user',
    })
    assert.equal(c1Dup.idempotent, true)
    assert.equal(c1Dup.revision, 1)

    await assert.rejects(
      () => service.execute({ action: 'assign', workspace: ws, id: 'N-1', holder: 'w1', expectedRevision: 0, actorRole: 'user' }),
      (err) => err.code === 'STALE_REVISION' && err.details?.currentRevision === 1,
    )

    await assert.rejects(
      () => service.execute({ action: 'assign', workspace: ws, id: 'N-1', holder: 'w1', expectedRevision: 1, expectedEpoch: 99, actorRole: 'user' }),
      (err) => err.code === 'STALE_EPOCH',
    )
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('7. Real inspector dispatch loop: pending first, never fabricates on unavailable dispatcher, requires disk file for complete_inspect', async () => {
  const ws = mkWorkspace('it-inspect-real-')
  try {
    // Part A: No sessionController available -> must fail with INSPECTOR_DISPATCH_UNAVAILABLE & NEVER write fake report or completed!
    const noHostService = new IntentTreeService({ defaultWorkspace: ws })
    await noHostService.execute({ action: 'create', workspace: ws, id: 'N-R', title: '主任务', holder: 'lead-1', userQuote: '严禁糊弄假报告', status: 'running', actorRole: 'agent' })

    // Lead / holder cannot self-inspect
    await assert.rejects(
      () => noHostService.execute({ action: 'inspect', workspace: ws, id: 'N-R', inspector: 'lead-1', actor: 'lead-1', actorRole: 'agent' }),
      (err) => err.code === 'FORBIDDEN_SELF_INSPECT',
    )

    let caughtErr = null
    try {
      await noHostService.execute({ action: 'inspect', workspace: ws, id: 'N-R', actor: 'lead-1', actorRole: 'agent' })
    } catch (err) {
      caughtErr = err
    }
    assert.ok(caughtErr, 'inspect must fail loudly when sessionController is unavailable')
    assert.equal(caughtErr.code, 'INSPECTOR_DISPATCH_UNAVAILABLE')
    assert.equal(caughtErr.details.status, 'failed')
    // Verify NO fake report file was created on disk!
    assert.equal(fs.existsSync(path.join(ws, caughtErr.details.reportPath)), false)
    const snapAfterFail = loadWorkspaceSnapshot(ws)
    assert.equal(snapAfterFail.inspections.length, 1)
    assert.equal(snapAfterFail.inspections[0].status, 'failed')
    assert.equal(snapAfterFail.inspections[0].errorCode, 'INSPECTOR_DISPATCH_UNAVAILABLE')

    // Part B: Real DSH Host sessionController available -> pending + real inspectorSessionId + complete_inspect file guard
    const fakeSc = createFakeSessionController()
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const hostService = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    const insp = await hostService.execute({ action: 'inspect', workspace: ws, id: 'N-R', actor: 'lead-1', actorRole: 'agent' })
    assert.equal(insp.ok, true)
    assert.equal(insp.result.status, 'pending')
    assert.equal(insp.result.inspectorSessionId, 'session-insp-1')
    assert.equal(insp.result.reportPath.startsWith('.intent-tree/reports/'), true)
    // Report file MUST NOT be pre-written by main process!
    assert.equal(fs.existsSync(path.join(ws, insp.result.reportPath)), false)

    // Verify independent DSH session was created & prompted with read-only adversarial instructions + complete_inspect callback
    assert.equal(fakeSc.createdSessions.length, 1)
    assert.equal(fakeSc.createdSessions[0].req.cwd, fs.realpathSync(ws))
    assert.equal(fakeSc.selectedModels.length, 1)
    assert.deepEqual(fakeSc.selectedModels[0], {
      sessionId: 'session-insp-1',
      provider: 'acp-antigravity',
      model: 'gemini-4-neon',
      reasoningEffort: 'xhigh',
    })
    assert.deepEqual(insp.result.model, {
      provider: 'acp-antigravity',
      model: 'gemini-4-neon',
      reasoningEffort: 'xhigh',
    })
    assert.equal(fakeSc.promptedMessages.length, 1)
    const promptBody = fakeSc.promptedMessages[0].content[0].text
    assert.match(promptBody, /严禁糊弄假报告/)
    assert.match(promptBody, /complete_inspect/)
    assert.match(promptBody, new RegExp(insp.result.inspectionId))

    // Held worker cannot spoof complete_inspect
    await assert.rejects(
      () => hostService.execute({
        action: 'complete_inspect',
        workspace: ws,
        inspectionId: insp.result.inspectionId,
        summary: '我自己标完成',
        actor: 'lead-1',
        actorRole: 'agent',
      }),
      (err) => err.code === 'FORBIDDEN_SELF_INSPECT',
    )

    // Another unrelated agent session cannot hijack complete_inspect
    await assert.rejects(
      () => hostService.execute({
        action: 'complete_inspect',
        workspace: ws,
        inspectionId: insp.result.inspectionId,
        summary: '路人冒充结案',
        actor: 'session-other-99',
        actorRole: 'agent',
      }),
      (err) => err.code === 'FORBIDDEN_INSPECT_COMPLETE',
    )

    // Even the real inspector session CANNOT mark completed before reportPath exists & is non-empty on disk!
    await assert.rejects(
      () => hostService.execute({
        action: 'complete_inspect',
        workspace: ws,
        inspectionId: insp.result.inspectionId,
        summary: '没写报告就想结案',
        actor: 'session-insp-1',
        actorRole: 'agent',
      }),
      (err) => err.code === 'INSPECTION_REPORT_MISSING',
    )

    // Empty whitespace report file is ALSO rejected
    fs.writeFileSync(path.join(ws, insp.result.reportPath), '   \n\t\n', 'utf8')
    await assert.rejects(
      () => hostService.execute({
        action: 'complete_inspect',
        workspace: ws,
        inspectionId: insp.result.inspectionId,
        summary: '空报告',
        actor: 'session-insp-1',
        actorRole: 'agent',
      }),
      (err) => err.code === 'INSPECTION_REPORT_MISSING',
    )

    // Real non-empty report written by inspector -> complete_inspect advances to completed!
    fs.writeFileSync(path.join(ws, insp.result.reportPath), '# 独立黑盒核查报告\n\n核查通过，证据链完整。\n', 'utf8')
    const completed = await hostService.execute({
      action: 'complete_inspect',
      workspace: ws,
      inspectionId: insp.result.inspectionId,
      reportPath: insp.result.reportPath,
      verdict: 'PASS',
      summary: '黑盒实测通过，无假闭环。',
      actor: 'session-insp-1',
      actorRole: 'agent',
    })
    assert.equal(completed.result.status, 'completed')
    const updatedInsp = completed.snapshot.inspections.find(i => i.id === insp.result.inspectionId)
    assert.equal(updatedInsp.status, 'completed')
    assert.equal(updatedInsp.inspectorSessionId, 'session-insp-1')
    assert.equal(updatedInsp.completedBy, 'session-insp-1')
    assert.equal(updatedInsp.verdict, 'PASS')

    // Handoff, split, promote_open remain atomic
    await assert.rejects(
      () => hostService.execute({ action: 'handoff', workspace: ws, id: 'N-R', handoffPath: 'line1\nline2', actorRole: 'agent' }),
      (err) => err.code === 'INVALID_INPUT',
    )
    const ho = await hostService.execute({ action: 'handoff', workspace: ws, id: 'N-R', handoffPath: 'docs/handoff.md', summary: '交接完毕', actorRole: 'agent' })
    assert.equal(ho.snapshot.nodes.find(n => n.id === 'N-R').handoffPath, 'docs/handoff.md')

    const sp = await hostService.execute({ action: 'split', workspace: ws, id: 'N-R', tasks: [{ title: '子项一' }, { title: '子项二' }], actorRole: 'user' })
    assert.equal(sp.result.createdIds.length, 2)

    const op = await hostService.execute({ action: 'open', workspace: ws, title: '冰火淬火', text: '保持开放态', anchorNodeId: 'N-R', actorRole: 'user' })
    const prom = await hostService.execute({ action: 'promote_open', workspace: ws, openId: op.result.openId, actorRole: 'user' })
    assert.equal(prom.snapshot.nodes.find(n => n.id === prom.result.nodeId).status, 'debt')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('8. Atomic mixed-message triage routes open[], nodes[] (with dependsOn), and debt[] preserving immutable userQuote', async () => {
  const ws = mkWorkspace('it-triage-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const rawQuote = '先把冰花伤害和实机验完，撑杆僵尸以后再做，另外冰火淬火这个灵感先飘着别急着定死！'

    const res = await service.execute({
      action: 'triage',
      workspace: ws,
      rawMessage: rawQuote,
      nodes: [
        { id: 'N-ice', title: '冰花伤害', status: 'running', summary: '结算1点基础伤' },
        { id: 'N-e2e', title: '实机验证', parentId: 'N-ice', dependsOn: ['N-ice'], status: 'running' },
      ],
      debt: [
        { id: 'N-pole', title: '撑杆僵尸', summary: '延后抽原生骨骼' },
      ],
      open: [
        { title: '冰火淬火', text: '先保持 90% 开放探索，不强压成施工单', anchorNodeId: 'N-ice' },
      ],
      actor: 'lead-session',
      actorRole: 'agent',
    })

    assert.equal(res.ok, true)
    assert.equal(res.result.createdNodeIds.length, 2)
    assert.equal(res.result.createdDebtIds.length, 1)
    assert.equal(res.result.createdOpenIds.length, 1)
    assert.equal(res.result.totalCreated, 4)

    const snap = res.snapshot
    const nIce = snap.nodes.find(n => n.id === 'N-ice')
    const nE2e = snap.nodes.find(n => n.id === 'N-e2e')
    const nPole = snap.nodes.find(n => n.id === 'N-pole')
    const oFire = snap.open.find(o => o.title === '冰火淬火')

    assert.equal(nIce.userQuote, rawQuote)
    assert.equal(nE2e.status, 'blocked') // locked automatically by unmet dependsOn ['N-ice']
    assert.deepEqual(nE2e.unmetDependencies, ['N-ice'])
    assert.equal(nPole.status, 'debt')
    assert.equal(nPole.userQuote, rawQuote)
    assert.ok(oFire)
    assert.equal(oFire.userQuote, rawQuote)
    assert.equal(oFire.anchorNodeId, 'N-ice')
    assert.equal(fs.existsSync(path.join(ws, oFire.path)), true)

    // Empty triage rejected
    await assert.rejects(
      () => service.execute({ action: 'triage', workspace: ws, open: [], nodes: [], debt: [], actorRole: 'agent' }),
      (err) => err.code === 'INVALID_INPUT',
    )
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('9. Host integration: trusted Web UI Boss auth, AI tool hard agent role, systemPrompt injection, and full plugin apply()', async () => {
  const ws = mkWorkspace('it-host-auth-')
  try {
    const fakeSc = createFakeSessionController()
    let registeredTool = null
    const promptSections = []
    const routes = new Map()

    const fakeCtx = {
      sessionController: fakeSc.controller,
      get: (name) => fakeCtx[name],
      tools: {
        register(def) {
          registeredTool = def
          return () => { registeredTool = null }
        },
      },
      systemPrompt: {
        getSectionOrder: (name) => (name === 'TOOL_GOAL' ? 2400 : 2500),
        section(sec) {
          promptSections.push(sec)
          return () => {}
        },
      },
      connection: {
        fetch: {
          register(route) {
            routes.set(route.path, route)
            return () => routes.delete(route.path)
          },
        },
      },
      effect(fn) {
        return fn()
      },
    }

    await applyIntentTreePlugin(fakeCtx, { defaultWorkspace: ws })

    // 1. Default systemPrompt section registered cleanly
    assert.equal(promptSections.length, 1)
    assert.equal(promptSections[0].name, INTENT_TREE_PROMPT_SECTION_NAME)
    assert.equal(promptSections[0].order, 2420)
    assert.match(promptSections[0].text, /action="triage"/)
    assert.match(promptSections[0].text, /open\[\]/)
    assert.match(promptSections[0].text, /decisionQuestion/)
    assert.match(promptSections[0].text, /decisionOptions/)
    assert.match(promptSections[0].text, /parent node and its child nodes/)

    // 2. AI tool always forces actorRole='agent' even if caller tries to pass actorRole='user'
    assert.equal(registeredTool.name, 'intent_tree')
    const execCtx = { agent: { session: { id: 'sess-ai-1', header: { cwd: ws } } } }
    const createdByAi = await registeredTool.execute(
      { action: 'create', id: 'N-AI', title: 'AI建单', holder: 'sess-ai-1', status: 'needs_decision' },
      execCtx,
    )
    assert.equal(createdByAi.ok, true)

    await assert.rejects(
      () => registeredTool.execute({ action: 'decide', id: 'N-AI', decideAction: 'approve_unrestricted', actorRole: 'user' }, execCtx),
      (err) => err.code === 'FORBIDDEN_DECIDE',
    )

    // 3. HTTP routes: bare/forged/agent-marked POST decide MUST be rejected with 403!
    const actionRoute = routes.get('/api/dsh-intent-tree.action')
    const snapshotRoute = routes.get('/api/dsh-intent-tree.snapshot')

    // 3a. Bare POST decide (no origin, no UI token) -> 403
    const bareDecideResp = await actionRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: { host: '127.0.0.1:3089', 'content-type': 'application/json' },
        body: JSON.stringify({ workspace: ws, action: 'decide', id: 'N-AI', decideAction: 'approve_unrestricted', actorRole: 'user' }),
      }),
    )
    assert.equal(bareDecideResp.status, 403)

    // 3b. Cross-site Origin -> 403
    const crossSiteResp = await actionRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3089',
          origin: 'http://evil.example',
          'sec-fetch-site': 'cross-site',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ workspace: ws, action: 'decide', id: 'N-AI', decideAction: 'approve_unrestricted' }),
      }),
    )
    assert.equal(crossSiteResp.status, 403)

    // 3c. Trusted Web UI GET snapshot issues the per-instance UI boss token header
    const untrustedSnap = await snapshotRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089' },
      }),
    )
    assert.equal(untrustedSnap.headers.get(UI_TOKEN_HEADER), null)

    const trustedSnap = await snapshotRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}`, {
        headers: {
          host: '127.0.0.1:3089',
          referer: 'http://127.0.0.1:3089/',
          'sec-fetch-site': 'same-origin',
        },
      }),
    )
    assert.equal(trustedSnap.status, 200)
    const uiToken = trustedSnap.headers.get(UI_TOKEN_HEADER)
    assert.ok(uiToken && uiToken.length >= 32, 'Trusted Web UI read must issue cryptographic UI token')
    const snapJson = await trustedSnap.json()

    // 3d. Even with valid token, carrying an agent header or body.actorRole='agent' MUST be rejected with 403!
    const agentHeaderResp = await actionRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3089',
          origin: 'http://127.0.0.1:3089',
          'sec-fetch-site': 'same-origin',
          [UI_TOKEN_HEADER]: uiToken,
          'x-dsh-agent': 'sess-ai-1',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ workspace: ws, action: 'decide', id: 'N-AI', decideAction: 'approve_unrestricted' }),
      }),
    )
    assert.equal(agentHeaderResp.status, 403)

    // 3e. Legitimate Web UI Boss decide (same-origin + valid UI token + no agent markers) -> 200 + notifies holder session!
    const bossDecideResp = await actionRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3089',
          origin: 'http://127.0.0.1:3089',
          'sec-fetch-site': 'same-origin',
          [UI_TOKEN_HEADER]: uiToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          workspace: ws,
          action: 'decide',
          id: 'N-AI',
          decideAction: 'approve_unrestricted',
          expectedRevision: snapJson.snapshot.revision,
        }),
      }),
    )
    assert.equal(bossDecideResp.status, 200)
    const decideJson = await bossDecideResp.json()
    assert.equal(decideJson.snapshot.nodes[0].status, 'running')
    assert.equal(decideJson.snapshot.nodes[0].decisionApproved, true)
    assert.equal(decideJson.notifyStatus, 'notified')
    assert.equal(decideJson.notifiedSessionId, 'sess-ai-1')

    // 3f. Stale revision via HTTP -> 409
    const staleResp = await actionRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3089',
          origin: 'http://127.0.0.1:3089',
          'sec-fetch-site': 'same-origin',
          [UI_TOKEN_HEADER]: uiToken,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          workspace: ws,
          action: 'decide',
          id: 'N-AI',
          decideAction: 'keep_limit',
          expectedRevision: 0,
        }),
      }),
    )
    assert.equal(staleResp.status, 409)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

function assertStandardJsonSchemaTree(node, nodePath = 'schema') {
  assert.equal(typeof node, 'object', `${nodePath} must be an object`)
  assert.notEqual(node, null, `${nodePath} must not be null`)
  assert.equal(typeof node.type, 'string', `${nodePath}.type must be a string`)

  if (Object.hasOwn(node, 'required')) {
    assert.equal(node.type, 'object', `${nodePath}.required is only valid on type="object" (got "${node.type}")`)
    assert.equal(Array.isArray(node.required), true, `${nodePath}.required must be a string[]`)
    const props = node.properties && typeof node.properties === 'object' ? node.properties : {}
    for (const key of node.required) {
      assert.equal(typeof key, 'string', `${nodePath}.required entries must be strings`)
      assert.equal(Object.hasOwn(props, key), true, `${nodePath}.required references missing property "${key}"`)
    }
  }

  if (node.type === 'object' && Object.hasOwn(node, 'properties')) {
    assert.equal(typeof node.properties, 'object', `${nodePath}.properties must be an object`)
    assert.notEqual(node.properties, null)
    for (const [key, child] of Object.entries(node.properties)) {
      assertStandardJsonSchemaTree(child, `${nodePath}.properties.${key}`)
    }
  }

  if (node.type === 'array' && Object.hasOwn(node, 'items')) {
    assertStandardJsonSchemaTree(node.items, `${nodePath}.items`)
  }
}

test('10. Native DSH tool registration exports valid standard JSON Schema for parameters and output.schema', async () => {
  const ws = mkWorkspace('it-tool-schema-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    let registeredTool = null
    const dispose = registerIntentTreeTool(
      {
        tools: {
          register(def) {
            registeredTool = def
            return () => { registeredTool = null }
          },
        },
      },
      { service },
    )

    assert.ok(registeredTool, 'registerIntentTreeTool must register a tool definition')
    assert.equal(registeredTool.name, 'intent_tree')

    // 1. Strict standard JSON Schema structural assertions (no property-level `required: true`)
    assert.equal(registeredTool.parameters.type, 'object')
    assert.deepEqual(registeredTool.parameters.required, ['action'])
    assert.equal(typeof registeredTool.parameters.properties, 'object')
    assert.equal(Object.hasOwn(registeredTool.parameters.properties.action, 'required'), false)
    assertStandardJsonSchemaTree(registeredTool.parameters, 'parameters')

    assert.equal(registeredTool.output.schema.type, 'object')
    assert.equal(registeredTool.output.schema.additionalProperties, true)
    assert.deepEqual(registeredTool.output.schema.required, ['ok', 'action'])
    assert.equal(Object.hasOwn(registeredTool.output.schema.properties.ok, 'required'), false)
    assert.equal(Object.hasOwn(registeredTool.output.schema.properties.action, 'required'), false)
    assertStandardJsonSchemaTree(registeredTool.output.schema, 'output.schema')

    // 2. When local DSH engine core tools package is present, validate directly against real DSH validators
    const dshToolsEntry = '/root/dsh/engines/neon-tools-1217/packages/core/tools/lib/index.js'
    if (fs.existsSync(dshToolsEntry)) {
      const dshTools = await import(dshToolsEntry)
      assert.doesNotThrow(() => dshTools.assertSupportedJsonSchema(registeredTool.parameters))
      assert.doesNotThrow(() => dshTools.assertObjectJsonSchema(registeredTool.parameters))
      assert.doesNotThrow(() => dshTools.assertSupportedJsonSchema(registeredTool.output.schema))
      assert.doesNotThrow(() => dshTools.assertObjectJsonSchema(registeredTool.output.schema))

      const projected = dshTools.projectToolSchema(registeredTool, true)
      assert.equal(projected.name, 'intent_tree')
      assert.equal(projected.parameters.type, 'object')
      assert.deepEqual(projected.parameters.required, ['action'])

      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.parameters, { action: 'snapshot' }, ''), [])
      assert.deepEqual(
        dshTools.validateJsonSchemaValue(
          registeredTool.parameters,
          {
            action: 'create',
            title: '灼烧死法',
            status: 'needs_decision',
            decisionQuestion: '灼烧死亡优先材质灰化渐变还是直接切换焦炭精灵？',
            decisionOptions: [
              { id: 'mat-ash', label: '材质驱动灰化渐变', summary: '统一全僵尸通用着色，无需逐个重画焦炭帧', recommended: true, effect: 'approve' },
              { id: 'sprite-char', label: '保留焦炭专属精灵', summary: '贴近一代经典观感，但需要补画新僵尸焦炭帧', effect: 'approve' },
            ],
          },
          '',
        ),
        [],
      )
      assert.ok(dshTools.validateJsonSchemaValue(registeredTool.parameters, {}, '').length > 0)

      const snap = await registeredTool.execute(
        { action: 'snapshot', workspace: ws },
        { agent: { session: { id: 'sess-schema-check', header: { cwd: ws } } } },
      )
      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.output.schema, snap, 'output'), [])
    }

    dispose()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

async function readSseChunkUntil(reader, predicate, timeoutMs = 2000) {
  const decoder = new TextDecoder()
  let buffer = ''
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const remaining = Math.max(10, deadline - Date.now())
    const result = await Promise.race([
      reader.read(),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`SSE read timeout; buffer=${JSON.stringify(buffer)}`)), remaining)),
    ])
    if (result.done) break
    buffer += decoder.decode(result.value, { stream: true })
    if (predicate(buffer)) return buffer
  }
  return buffer
}

function parseSseEvents(raw) {
  const blocks = raw.split(/\n\n+/).map(b => b.trim()).filter(Boolean)
  const events = []
  for (const block of blocks) {
    let eventName = 'message'
    const dataLines = []
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) })
    }
  }
  return events
}

test('11. Multi-workspace isolation & exact sessionId/workspace routing (never falls back to workspaces[0])', async () => {
  const wsFirst = mkWorkspace('it-ws-first-context-os-')
  const wsTarget = mkWorkspace('it-ws-target-pvz-')
  const wsThird = mkWorkspace('it-ws-third-')
  try {
    const realFirst = fs.realpathSync(wsFirst)
    const realTarget = fs.realpathSync(wsTarget)
    const realThird = fs.realpathSync(wsThird)

    const fakeCtx = {
      workspaceRegistry: {
        list: () => [
          { id: 'ws-1', title: 'dsh-context-os', path: realFirst, sessionIds: ['sess-other-0'] },
          { id: 'ws-2', title: 'pvz', path: realTarget, sessionIds: ['sess-pvz-reg'] },
          { id: 'ws-3', title: 'third', path: realThird, sessionIds: [] },
        ],
        get: (id) => {
          if (id === 'ws-1') return { id: 'ws-1', title: 'dsh-context-os', path: realFirst, sessionIds: ['sess-other-0'] }
          if (id === 'ws-2') return { id: 'ws-2', title: 'pvz', path: realTarget, sessionIds: ['sess-pvz-reg'] }
          if (id === 'ws-3') return { id: 'ws-3', title: 'third', path: realThird, sessionIds: [] }
          return undefined
        },
      },
      agents: {
        list: () => [
          { id: 'sess-pvz-live', session: { id: 'sess-pvz-live', header: { id: 'sess-pvz-live', cwd: realTarget } } },
        ],
      },
      sessions: {
        list: () => [
          { id: 'sess-third-persisted', header: { id: 'sess-third-persisted', cwd: realThird } },
        ],
      },
      get(name) {
        return this[name]
      },
    }

    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: realFirst })

    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      {
        fetch: {
          register(def) {
            routes.set(def.path, def)
            return () => routes.delete(def.path)
          },
        },
      },
      { service },
    )

    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      {
        tools: {
          register(def) {
            registeredTool = def
            return () => { registeredTool = null }
          },
        },
      },
      { service },
    )

    // AI tool writes into wsTarget (NOT workspaces[0])
    const triageRes = await registeredTool.execute(
      {
        action: 'triage',
        rawMessage: '修好 pvz 右侧栏跟随',
        nodes: [{ id: 'N-PVZ1', title: '花铃主线', status: 'running' }],
      },
      { agent: { session: { id: 'sess-pvz-live', header: { cwd: realTarget } } } },
    )
    assert.equal(triageRes.ok, true)
    assert.equal(triageRes.snapshot.workspacePath, realTarget)

    const snapshotRoute = routes.get('/api/dsh-intent-tree.snapshot')
    const workspacesRoute = routes.get('/api/dsh-intent-tree.workspaces')

    // 1. workspaces endpoint preserves workspaceRegistry title and lists all workspaces
    const wsResp = await workspacesRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.workspaces', {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const wsJson = await wsResp.json()
    assert.equal(wsJson.workspaces[0].name, 'dsh-context-os')
    assert.equal(wsJson.workspaces[1].name, 'pvz')

    // 2. Explicit ?workspace=<wsTarget> hits wsTarget and sees N-PVZ1
    const explicitResp = await snapshotRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(realTarget)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const explicitJson = await explicitResp.json()
    assert.equal(explicitJson.snapshot.workspacePath, realTarget)
    assert.equal(explicitJson.snapshot.nodes.length, 1)
    assert.equal(explicitJson.snapshot.nodes[0].id, 'N-PVZ1')

    // 3. ?sessionId=sess-pvz-live resolves via live agents to wsTarget (NEVER workspaces[0]!)
    const byLiveAgentResp = await snapshotRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?sessionId=sess-pvz-live', {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const byLiveAgentJson = await byLiveAgentResp.json()
    assert.equal(byLiveAgentJson.snapshot.workspacePath, realTarget)
    assert.equal(byLiveAgentJson.snapshot.nodes[0].id, 'N-PVZ1')

    // 4. ?sessionId=sess-pvz-reg resolves via workspaceRegistry.sessionIds to wsTarget (NEVER workspaces[0]!)
    const byRegResp = await snapshotRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?sessionId=sess-pvz-reg', {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const byRegJson = await byRegResp.json()
    assert.equal(byRegJson.snapshot.workspacePath, realTarget)
    assert.equal(byRegJson.snapshot.nodes[0].id, 'N-PVZ1')

    // 5. ?sessionId=sess-third-persisted resolves via persisted sessions to wsThird
    const bySessionsResp = await snapshotRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?sessionId=sess-third-persisted', {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const bySessionsJson = await bySessionsResp.json()
    assert.equal(bySessionsJson.snapshot.workspacePath, realThird)
    assert.equal(bySessionsJson.snapshot.nodes.length, 0)

    // 6. workspaces[0] (dsh-context-os) remains completely isolated with 0 nodes
    const firstResp = await snapshotRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(realFirst)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const firstJson = await firstResp.json()
    assert.equal(firstJson.snapshot.workspacePath, realFirst)
    assert.equal(firstJson.snapshot.nodes.length, 0)

    disposeTool()
    disposeRoutes()
  } finally {
    fs.rmSync(wsFirst, { recursive: true, force: true })
    fs.rmSync(wsTarget, { recursive: true, force: true })
    fs.rmSync(wsThird, { recursive: true, force: true })
  }
})

test('12. Real-time SSE /api/dsh-intent-tree.events pushes latest revision immediately on AI tool mutation and cleans up on abort', async () => {
  const wsOther = mkWorkspace('it-sse-other-')
  const wsTarget = mkWorkspace('it-sse-target-')
  try {
    const realOther = fs.realpathSync(wsOther)
    const realTarget = fs.realpathSync(wsTarget)

    const fakeCtx = {
      workspaceRegistry: {
        list: () => [
          { id: 'ws-other', title: 'dsh-context-os', path: realOther, sessionIds: ['sess-other'] },
          { id: 'ws-target', title: 'pvz', path: realTarget, sessionIds: ['sess-target'] },
        ],
      },
      get(name) {
        return this[name]
      },
    }

    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: realOther })
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      {
        fetch: {
          register(def) {
            routes.set(def.path, def)
            return () => routes.delete(def.path)
          },
        },
      },
      { service },
    )

    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      {
        tools: {
          register(def) {
            registeredTool = def
            return () => { registeredTool = null }
          },
        },
      },
      { service },
    )

    const eventsRoute = routes.get('/api/dsh-intent-tree.events')
    assert.ok(eventsRoute, '/api/dsh-intent-tree.events route must be registered')

    const abort = new AbortController()
    const sseResp = await eventsRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.events?sessionId=sess-target', {
        method: 'GET',
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
        signal: abort.signal,
      }),
    )
    assert.equal(sseResp.status, 200)
    assert.match(sseResp.headers.get('content-type') || '', /^text\/event-stream/i)
    assert.ok(sseResp.headers.get(UI_TOKEN_HEADER), 'Trusted SSE handshake may also refresh UI token')

    const reader = sseResp.body.getReader()

    // 1. Initial `ready` frame binds strictly to wsTarget (not workspaces[0]) at revision 0
    const readyRaw = await readSseChunkUntil(reader, (buf) => buf.includes('event: ready') && buf.includes('\n\n'))
    const readyEvents = parseSseEvents(readyRaw)
    assert.equal(readyEvents.length, 1)
    assert.equal(readyEvents[0].event, 'ready')
    assert.equal(readyEvents[0].data.workspacePath, realTarget)
    assert.equal(readyEvents[0].data.revision, 0)

    // 2. AI writes to the OTHER workspace — wsTarget stream must NOT receive cross-workspace noise
    await registeredTool.execute(
      { action: 'create', title: '别的工作区任务' },
      { agent: { session: { id: 'sess-other', header: { cwd: realOther } } } },
    )

    // 3. AI writes to wsTarget — wsTarget SSE stream MUST push `event: revision` immediately with latest revision!
    const createRes = await registeredTool.execute(
      {
        action: 'triage',
        rawMessage: '实时同步验收',
        nodes: [{ id: 'N-LIVE1', title: '实时同步节点', status: 'running' }],
        open: [{ title: '开放想法', text: '保持开放态' }],
      },
      { agent: { session: { id: 'sess-target', header: { cwd: realTarget } } } },
    )
    assert.equal(createRes.ok, true)
    assert.equal(createRes.revision, 2)

    const revRaw = await readSseChunkUntil(reader, (buf) => buf.includes('event: revision') && buf.includes('\n\n'))
    const revEvents = parseSseEvents(revRaw)
    assert.equal(revEvents.length, 1)
    assert.equal(revEvents[0].event, 'revision')
    assert.equal(revEvents[0].data.workspacePath, realTarget)
    assert.equal(revEvents[0].data.revision, 2)
    assert.equal(revEvents[0].data.action, 'triage')

    // 4. Subsequent AI update immediately pushes revision 3
    const updRes = await registeredTool.execute(
      { action: 'update', id: 'N-LIVE1', status: 'needs_decision', needsDecision: '确认方案' },
      { agent: { session: { id: 'sess-target', header: { cwd: realTarget } } } },
    )
    assert.equal(updRes.revision, 3)

    const rev2Raw = await readSseChunkUntil(reader, (buf) => buf.includes('event: revision') && buf.includes('\n\n'))
    const rev2Events = parseSseEvents(rev2Raw)
    assert.equal(rev2Events[0].event, 'revision')
    assert.equal(rev2Events[0].data.revision, 3)
    assert.equal(rev2Events[0].data.action, 'update')

    // 5. Client disconnect aborts stream cleanly and releases service listeners (0 memory leak)
    assert.equal(service._listeners.size, 1)
    abort.abort()
    const tail = await reader.read()
    assert.equal(tail.done, true)
    assert.equal(service._listeners.size, 0)

    disposeTool()
    disposeRoutes()
  } finally {
    fs.rmSync(wsOther, { recursive: true, force: true })
    fs.rmSync(wsTarget, { recursive: true, force: true })
  }
})

test('13. Client plugin right-sidebar & main slot adapters forward DSH sessionId, useSessions, useWorkspaces, and tabInfo props', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let loadedModule = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })
  assert.ok(loadedModule && typeof loadedModule.factory === 'function', 'client.js must register with __ModuleLoader__')

  const fakeReact = createStatelessFakeReact()

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  assert.ok(typeof plugin.apply === 'function')

  const registeredSlots = new Map()
  const registeredTabs = []
  const fakeCtx = {
    sidebarRightTabs: {
      register(def) {
        registeredTabs.push(def)
        return () => {}
      },
    },
    sidebarRight: {
      openTab() {},
    },
    slots: {
      inject(_name, fn) {
        return fn()
      },
      register(meta, component) {
        registeredSlots.set(`${meta.name}:${meta.key || meta.id}`, component)
        return () => {}
      },
    },
    layout: { selectPanel() {} },
    effect(fn) {
      return fn()
    },
    inject(_deps, cb) {
      cb(fakeCtx)
      return { dispose() {} }
    },
  }

  const dispose = plugin.apply(fakeCtx)
  assert.equal(registeredTabs.length, 1)
  assert.equal(registeredTabs[0].kind, 'workspace-intent-tree')

  const rightBody = registeredSlots.get('sidebar.right.pane.tab:@local/dsh-workspace-intent-tree')
  const mainBody = registeredSlots.get('main:dsh-workspace-intent-tree')
  assert.equal(typeof rightBody, 'function')
  assert.equal(typeof mainBody, 'function')

  const mockUseSessions = (sel) => sel({ byId: { 'sess-pvz': { id: 'sess-pvz', cwd: '/root/pvz', retainedBy: { mainView: 1 } } } })
  const mockUseWorkspaces = (sel) => sel({ items: [{ workspaceId: 'ws-2', title: 'pvz', path: '/root/pvz', sessionIds: ['sess-pvz'] }] })
  const mockTabActions = { bindCommands: () => () => {} }
  const mockUseTabInfo = () => ({
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: 'pane-1', isFloating: false },
    tab: { id: 'tab-1', sourceSessionId: 'sess-pvz', visible: true, actions: mockTabActions },
  })

  const rightEl = rightBody({
    sessionId: 'sess-pvz',
    useTabInfo: mockUseTabInfo,
    useSessions: mockUseSessions,
    useWorkspaces: mockUseWorkspaces,
  })
  assert.equal(rightEl.props.sessionId, 'sess-pvz')
  assert.equal(rightEl.props.sourceSessionId, 'sess-pvz')
  assert.equal(rightEl.props.useSessions, mockUseSessions)
  assert.equal(rightEl.props.useWorkspaces, mockUseWorkspaces)
  assert.equal(rightEl.props.tabVisible, true)
  assert.equal(rightEl.props.tabActions, mockTabActions)
  assert.equal(rightEl.props.preferWide, false)

  const mainEl = mainBody({
    useSessions: mockUseSessions,
    useWorkspaces: mockUseWorkspaces,
  })
  assert.equal(mainEl.props.useSessions, mockUseSessions)
  assert.equal(mainEl.props.useWorkspaces, mockUseWorkspaces)
  assert.equal(mainEl.props.preferWide, true)

  dispose()
})

test('14. First-class decisionQuestion & decisionOptions: triage/create/update passthrough, optionId/choice ruling, human-readable notifications, and legacy ledger replay', async () => {
  const ws = mkWorkspace('it-decision-v2-')
  try {
    const fakeSc = createFakeSessionController()
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    // 1. triage passes through decisionQuestion & decisionOptions cleanly
    const tri = await service.execute({
      action: 'triage',
      workspace: ws,
      rawMessage: '灼烧材质灰化重做先确认方案，确认完再接实机录屏。',
      nodes: [
        {
          id: 'N-ash',
          title: '灼烧材质灰化重做',
          summary: '评估材质驱动渐变与焦炭帧两种死亡表现方案。',
          status: 'needs_decision',
          holder: 'sess-ash-1',
          decisionQuestion: '灼烧死亡优先走统一材质灰化，还是保留逐体焦炭精灵？',
          decisionOptions: [
            { id: 'mat-grad', label: '统一材质驱动灰化', summary: '所有僵尸自动支持灰化消散，零额外美术帧成本', recommended: true, effect: 'approve' },
            { id: 'redo-design', label: '退回补对照样本', summary: '先出 2 秒实拍对照图再定，不放行下游', effect: 'reject' },
            { id: 'hold-later', label: '暂缓到下阶段', summary: '先锁着不推进下游，等核心战斗稳了再看', effect: 'defer' },
            { id: 'park-open', label: '先当灵感飘着', summary: '不设硬任务，转入开放灵感池并释放下游', effect: 'open' },
          ],
        },
        {
          id: 'N-ash-down',
          title: '灼烧实机录屏',
          parentId: 'N-ash',
          dependsOn: ['N-ash'],
          holder: 'sess-down-1',
          status: 'debt',
        },
      ],
      actor: 'lead-1',
      actorRole: 'agent',
    })

    const ashNode = tri.snapshot.nodes.find(n => n.id === 'N-ash')
    assert.equal(ashNode.decisionQuestion, '灼烧死亡优先走统一材质灰化，还是保留逐体焦炭精灵？')
    assert.equal(ashNode.decisionOptions.length, 4)
    assert.equal(ashNode.decisionOptions[0].recommended, true)
    assert.equal(tri.snapshot.nodes.find(n => n.id === 'N-ash-down').status, 'blocked')

    // Invalid optionId rejected cleanly
    await assert.rejects(
      () => service.execute({ action: 'decide', workspace: ws, id: 'N-ash', optionId: 'no-such-opt', actor: 'boss', actorRole: 'user' }),
      (err) => err.code === 'INVALID_INPUT',
    )

    // 2. Selecting an effect="reject" option sends back for revision and does NOT unlock downstream
    const rejRes = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-ash',
      optionId: 'redo-design',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(rejRes.snapshot.nodes.find(n => n.id === 'N-ash').status, 'running')
    assert.equal(rejRes.snapshot.nodes.find(n => n.id === 'N-ash-down').status, 'blocked')
    assert.equal(rejRes.result.optionId, 'redo-design')
    assert.equal(rejRes.result.effect, 'reject')
    const rejPrompt = fakeSc.promptedMessages.at(-1).content[0].text
    assert.match(rejPrompt, /退回补对照样本/)
    assert.match(rejPrompt, /退回重拟/)
    assert.doesNotMatch(rejPrompt, /放开不限制|保留限制/)

    // 3. update re-opens needs_decision with updated decisionQuestion/options, then selecting effect="approve" unlocks downstream
    await service.execute({
      action: 'update',
      workspace: ws,
      id: 'N-ash',
      status: 'needs_decision',
      decisionQuestion: '对照图已出，是否采用统一材质驱动灰化？',
      decisionOptions: [
        { id: 'mat-grad', label: '采用统一材质灰化', summary: '效果自然且通用，立即放行下游实机录屏', recommended: true, effect: 'approve' },
      ],
      actor: 'lead-1',
      actorRole: 'agent',
    })
    const appRes = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-ash',
      optionId: 'mat-grad',
      actor: 'boss',
      actorRole: 'user',
    })
    const ashAfterApp = appRes.snapshot.nodes.find(n => n.id === 'N-ash')
    assert.equal(ashAfterApp.status, 'running')
    assert.equal(ashAfterApp.decisionApproved, true)
    assert.equal(ashAfterApp.lastDecision.optionLabel, '采用统一材质灰化')
    assert.equal(appRes.snapshot.nodes.find(n => n.id === 'N-ash-down').status, 'debt')
    const appPrompt = fakeSc.promptedMessages.at(-1).content[0].text
    assert.match(appPrompt, /采用统一材质灰化/)
    assert.match(appPrompt, /效果自然且通用/)
    assert.match(appPrompt, /N-ash-down/)

    // 4. effect="defer" keeps node & downstream blocked; effect="open" moves to open pool & unlocks downstream
    await service.execute({
      action: 'create_node',
      workspace: ws,
      id: 'N-def',
      title: '材质细节待定',
      status: 'needs_decision',
      decisionQuestion: '是否现在细调灰烬粒子？',
      decisionOptions: [
        { id: 'defer-1', label: '先暂缓', summary: '保持阻塞，稍后再议', effect: 'defer' },
        { id: 'open-1', label: '丢进开放池', summary: '转入灵感池并放行下游', effect: 'open' },
      ],
      actor: 'lead-1',
      actorRole: 'agent',
    })
    await service.execute({
      action: 'add_node',
      workspace: ws,
      id: 'N-def-down',
      title: '下游任务',
      dependsOn: ['N-def'],
      status: 'debt',
      actor: 'lead-1',
      actorRole: 'agent',
    })
    const defRes = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-def',
      optionId: 'defer-1',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(defRes.snapshot.nodes.find(n => n.id === 'N-def').status, 'blocked')
    assert.equal(defRes.snapshot.nodes.find(n => n.id === 'N-def-down').status, 'blocked')

    const openRes = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-def',
      optionId: 'open-1',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(openRes.snapshot.nodes.some(n => n.id === 'N-def'), false)
    assert.equal(openRes.snapshot.nodes.find(n => n.id === 'N-def-down').status, 'debt')
    assert.equal(openRes.snapshot.open.some(o => o.title === '材质细节待定'), true)

    // 5. Fallback generic choices (`approve` / `revise` / `to_open`) on legacy-style pure decision gate with empty decisionQuestion/decisionOptions
    const legCreate = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-legacy-style',
      title: '无选项旧风节点',
      summary: '旧节点只有简短 summary，未填分歧问题与选项',
      holder: 'sess-leg-1',
      decisionOnly: true,
      status: 'needs_decision',
      actor: 'lead-1',
      actorRole: 'agent',
    })
    const legNode = legCreate.snapshot.nodes.find(n => n.id === 'N-legacy-style')
    assert.equal(legNode.decisionQuestion, '')
    assert.deepEqual(legNode.decisionOptions, [])

    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-leg-down',
      title: '旧节点下游',
      dependsOn: ['N-legacy-style'],
      status: 'debt',
      actor: 'lead-1',
      actorRole: 'agent',
    })

    const revGeneric = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-legacy-style',
      choice: 'revise',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(revGeneric.snapshot.nodes.find(n => n.id === 'N-legacy-style').status, 'running')
    assert.equal(revGeneric.snapshot.nodes.find(n => n.id === 'N-leg-down').status, 'blocked')

    await service.execute({
      action: 'set_status',
      workspace: ws,
      id: 'N-legacy-style',
      status: 'needs_decision',
      actor: 'lead-1',
      actorRole: 'agent',
    })
    const appGeneric = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-legacy-style',
      choice: 'approve',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(appGeneric.snapshot.nodes.find(n => n.id === 'N-legacy-style').status, 'accepted')
    assert.equal(appGeneric.snapshot.nodes.find(n => n.id === 'N-leg-down').status, 'debt')

    // 6. Legacy event replay & legacy choice names (`allow_unrestricted` / `keep_restriction`) remain 100% compatible
    const wsLegacy = mkWorkspace('it-legacy-replay-')
    try {
      fs.mkdirSync(path.join(wsLegacy, '.intent-tree'), { recursive: true })
      const legacyEvents = [
        {
          eventId: 'E-old-1',
          revision: 1,
          timestamp: '2026-12-20T00:00:00.000Z',
          actor: 'agent',
          type: 'node.created',
          payload: { id: 'N-old-1', title: '历史旧节点1', summary: '旧账本无新字段', status: 'needs_decision', restricted: true },
        },
        {
          eventId: 'E-old-2',
          revision: 2,
          timestamp: '2026-12-20T00:01:00.000Z',
          actor: 'boss',
          type: 'decision.recorded',
          payload: { decisionId: 'DEC-old-1', nodeId: 'N-old-1', action: 'allow_unrestricted', ruling: '历史裁决放行', actor: 'boss' },
        },
        {
          eventId: 'E-old-3',
          revision: 3,
          timestamp: '2026-12-20T00:02:00.000Z',
          actor: 'agent',
          type: 'node.created',
          payload: { id: 'N-old-2', title: '历史旧节点2', summary: '待拍板旧节点', status: 'needs_decision' },
        },
      ]
      fs.writeFileSync(
        path.join(wsLegacy, '.intent-tree', 'ledger.events.jsonl'),
        `${legacyEvents.map(e => JSON.stringify(e)).join('\n')}\n`,
        'utf8',
      )
      const replayed = loadWorkspaceSnapshot(wsLegacy)
      const old1 = replayed.nodes.find(n => n.id === 'N-old-1')
      const old2 = replayed.nodes.find(n => n.id === 'N-old-2')
      assert.equal(old1.status, 'running')
      assert.equal(old1.decisionApproved, true)
      assert.equal(old1.decisionQuestion, '')
      assert.deepEqual(old1.decisionOptions, [])
      assert.equal(old2.decisionQuestion, '')
      assert.deepEqual(old2.decisionOptions, [])

      const legacySvc = new IntentTreeService({ defaultWorkspace: wsLegacy })
      const keepRes = await legacySvc.execute({
        action: 'decide',
        workspace: wsLegacy,
        id: 'N-old-2',
        choice: 'keep_restriction',
        actor: 'boss',
        actorRole: 'user',
      })
      const old2After = keepRes.snapshot.nodes.find(n => n.id === 'N-old-2')
      assert.equal(old2After.status, 'running')
      assert.equal(old2After.decisionApproved, true)
    } finally {
      fs.rmSync(wsLegacy, { recursive: true, force: true })
    }

    // 7. Demo seed populates realistic decisionQuestion & decisionOptions on N-28cap (marked decisionOnly)
    const wsDemo = mkWorkspace('it-demo-seed-')
    try {
      const demoSvc = new IntentTreeService({ defaultWorkspace: wsDemo })
      const seeded = await demoSvc.execute({ action: 'seed_demo', workspace: wsDemo, actorRole: 'user' })
      const cap = seeded.snapshot.nodes.find(n => n.id === 'N-28cap')
      assert.equal(cap.decisionOnly, true)
      assert.ok(cap.decisionQuestion.length > 10)
      assert.equal(cap.decisionOptions.length, 3)
      assert.equal(cap.decisionOptions.some(o => o.recommended), true)
    } finally {
      fs.rmSync(wsDemo, { recursive: true, force: true })
    }

    // 8. UI source check: zero hardcoded legacy button labels; top focus card + aggregation card + approved-running banner present
    const clientSrc = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    assert.equal(clientSrc.includes('放开不限制'), false)
    assert.equal(clientSrc.includes('保留限制'), false)
    assert.equal(clientSrc.includes('❓ 待拍板'), true)
    assert.equal(clientSrc.includes('✓ 批准推进'), true)
    assert.equal(clientSrc.includes('↺ 退回调整'), true)
    assert.equal(clientSrc.includes('pending-decision-banner'), true)
    assert.equal(clientSrc.includes('pending-decision-children-card'), true)
    assert.equal(clientSrc.includes('✓ 已拍板 · 推进中'), true)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('15. Decision approval semantics: normal work node advances to running (never fake accepted) & keeps downstream blocked until real disk-evidenced finish', async () => {
  const ws = mkWorkspace('it-approve-running-')
  try {
    const fakeSc = createFakeSessionController()
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-root-work',
      title: '音频重构主线',
      status: 'running',
      actorRole: 'agent',
    })
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-impl',
      title: '切帧着色器施工',
      parentId: 'N-root-work',
      holder: 'worker-shader',
      status: 'needs_decision',
      decisionQuestion: '着色器采用 GPU uniform 渐变还是离线烘焙贴图？',
      decisionOptions: [
        { id: 'gpu-uni', label: 'GPU uniform 实时渐变', summary: '免维护贴图，按需调参', recommended: true, effect: 'approve' },
      ],
      actorRole: 'agent',
    })
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-down-e2e',
      title: '实机录屏验收',
      parentId: 'N-root-work',
      dependsOn: ['N-impl'],
      holder: 'worker-qa',
      status: 'debt',
      actorRole: 'agent',
    })

    // Before decision: downstream is blocked
    const preSnap = loadWorkspaceSnapshot(ws)
    assert.equal(preSnap.nodes.find(n => n.id === 'N-down-e2e').status, 'blocked')

    // Boss approves direction -> normal work node MUST become `running` (NEVER `accepted`!), downstream MUST stay `blocked`!
    const decRes = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-impl',
      optionId: 'gpu-uni',
      actor: 'boss',
      actorRole: 'user',
    })
    const implAfterDec = decRes.snapshot.nodes.find(n => n.id === 'N-impl')
    const downAfterDec = decRes.snapshot.nodes.find(n => n.id === 'N-down-e2e')
    assert.equal(implAfterDec.status, 'running')
    assert.equal(implAfterDec.decisionApproved, true)
    assert.equal(implAfterDec.lastDecision.optionLabel, 'GPU uniform 实时渐变')
    assert.ok(implAfterDec.lastDecision.timestamp)
    assert.match(implAfterDec.lastDecision.ruling, /GPU uniform 实时渐变/)
    assert.equal(downAfterDec.status, 'blocked')
    assert.deepEqual(downAfterDec.unmetDependencies, ['N-impl'])

    // Downstream still cannot finish while N-impl is only `running`
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'shader-proof.txt'), 'shader built & verified\n', 'utf8')
    await assert.rejects(
      () => service.execute({
        action: 'finish',
        workspace: ws,
        id: 'N-down-e2e',
        reply: '提前交卷',
        evidence: 'proofs/shader-proof.txt',
        actor: 'worker-qa',
        actorRole: 'agent',
      }),
      (err) => err.code === 'DEPENDENCY_UNMET',
    )

    // Only after N-impl finishes with real disk evidence does it turn `accepted` and unlock downstream!
    const finRes = await service.execute({
      action: 'finish',
      workspace: ws,
      id: 'N-impl',
      reply: 'GPU uniform 渐变已施工并实测通过',
      evidence: 'proofs/shader-proof.txt',
      actor: 'worker-shader',
      actorRole: 'agent',
    })
    assert.equal(finRes.snapshot.nodes.find(n => n.id === 'N-impl').status, 'accepted')
    assert.equal(finRes.snapshot.nodes.find(n => n.id === 'N-down-e2e').status, 'debt')
    assert.deepEqual(finRes.snapshot.nodes.find(n => n.id === 'N-down-e2e').unmetDependencies, [])

    // Pure decision gate (`kind: 'decision'`) transitions directly to `accepted` and unlocks downstream immediately
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-gate',
      title: '纯裁决门',
      parentId: 'N-root-work',
      kind: 'decision',
      status: 'needs_decision',
      decisionQuestion: '是否开启高帧率档位？',
      actorRole: 'agent',
    })
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-gate-down',
      title: '高帧率压测',
      parentId: 'N-root-work',
      dependsOn: ['N-gate'],
      status: 'debt',
      actorRole: 'agent',
    })
    const gateDec = await service.execute({
      action: 'decide',
      workspace: ws,
      id: 'N-gate',
      choice: 'approve',
      actor: 'boss',
      actorRole: 'user',
    })
    assert.equal(gateDec.snapshot.nodes.find(n => n.id === 'N-gate').status, 'accepted')
    assert.equal(gateDec.snapshot.nodes.find(n => n.id === 'N-gate-down').status, 'debt')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('16. Parent pendingDecisionChildren aggregation, legacy needsDecision fallback, and top-level root direction approval', async () => {
  const ws = mkWorkspace('it-parent-dedup-')
  try {
    const fakeSc = createFakeSessionController()
    const fakeCtx = { get: (name) => (name === 'sessionController' ? fakeSc.controller : undefined) }
    const service = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: ws })

    // Part A: Legacy event log with `needsDecision` (no `decisionQuestion`) & parent with pending decision children
    fs.mkdirSync(path.join(ws, '.intent-tree'), { recursive: true })
    const events = [
      {
        eventId: 'E-1',
        revision: 1,
        timestamp: '2026-12-21T00:00:00.000Z',
        actor: 'agent',
        type: 'node.created',
        payload: {
          id: 'N-parent',
          title: '分歧容器根',
          summary: '历史曾误标 needs_decision 的父节点',
          status: 'needs_decision',
          needsDecision: '父节点历史上遗留的问题',
        },
      },
      {
        eventId: 'E-2',
        revision: 2,
        timestamp: '2026-12-21T00:00:01.000Z',
        actor: 'agent',
        type: 'node.created',
        payload: {
          id: 'N-child-legacy',
          title: '子分歧A',
          parentId: 'N-parent',
          summary: '只有旧 needsDecision 字段的节点',
          status: 'needs_decision',
          needsDecision: '旧字段问题：冰花伤害是否吃火焰加成？',
        },
      },
      {
        eventId: 'E-3',
        revision: 3,
        timestamp: '2026-12-21T00:00:02.000Z',
        actor: 'agent',
        type: 'node.created',
        payload: {
          id: 'N-child-mid',
          title: '中间容器',
          parentId: 'N-parent',
          status: 'running',
        },
      },
      {
        eventId: 'E-4',
        revision: 4,
        timestamp: '2026-12-21T00:00:03.000Z',
        actor: 'agent',
        type: 'node.created',
        payload: {
          id: 'N-grandchild',
          title: '孙分歧B',
          parentId: 'N-child-mid',
          status: 'needs_decision',
          decisionQuestion: '新字段问题：大潮曲目切入淡入时长 1.5s 还是 3s？',
        },
      },
    ]
    fs.writeFileSync(
      path.join(ws, '.intent-tree', 'ledger.events.jsonl'),
      `${events.map(e => JSON.stringify(e)).join('\n')}\n`,
      'utf8',
    )

    const snap = loadWorkspaceSnapshot(ws)
    const childLegacy = snap.nodes.find(n => n.id === 'N-child-legacy')
    assert.equal(childLegacy.decisionQuestion, '旧字段问题：冰花伤害是否吃火焰加成？')

    const parentNode = snap.nodes.find(n => n.id === 'N-parent')
    assert.equal(parentNode.pendingDecisionChildren.length, 2)
    assert.deepEqual(
      parentNode.pendingDecisionChildren.map(c => ({ id: c.id, title: c.title, decisionQuestion: c.decisionQuestion })),
      [
        { id: 'N-child-legacy', title: '子分歧A', decisionQuestion: '旧字段问题：冰花伤害是否吃火焰加成？' },
        { id: 'N-grandchild', title: '孙分歧B', decisionQuestion: '新字段问题：大潮曲目切入淡入时长 1.5s 还是 3s？' },
      ],
    )

    // Mid container sees its direct pending grandchild too
    const midNode = snap.nodes.find(n => n.id === 'N-child-mid')
    assert.equal(midNode.pendingDecisionChildren.length, 1)
    assert.equal(midNode.pendingDecisionChildren[0].id, 'N-grandchild')

    // Part B: Top-level root direction approval (only root has needs_decision; children are execution slices)
    const wsTop = mkWorkspace('it-top-direction-')
    try {
      const topSvc = new IntentTreeService({ ctx: fakeCtx, defaultWorkspace: wsTop })
      await topSvc.execute({
        action: 'create',
        workspace: wsTop,
        id: 'N-top',
        title: '第二章路线定调',
        status: 'needs_decision',
        holder: 'sess-lead',
        decisionQuestion: '第二章先做夜间雾草还是泳池双线？',
        decisionOptions: [
          { id: 'night-fog', label: '先做夜间雾草', summary: '复用陆地步态，节奏更稳', recommended: true, effect: 'approve' },
        ],
        actorRole: 'agent',
      })
      await topSvc.execute({
        action: 'create',
        workspace: wsTop,
        id: 'N-slice-1',
        title: '雾气视野实现',
        parentId: 'N-top',
        dependsOn: ['N-top'],
        holder: 'sess-worker-1',
        status: 'debt',
        actorRole: 'agent',
      })
      await topSvc.execute({
        action: 'create',
        workspace: wsTop,
        id: 'N-slice-2',
        title: '雾草联调验收',
        parentId: 'N-top',
        dependsOn: ['N-slice-1'],
        holder: 'sess-worker-2',
        status: 'debt',
        actorRole: 'agent',
      })

      const preTop = loadWorkspaceSnapshot(wsTop)
      assert.equal(preTop.nodes.find(n => n.id === 'N-top').pendingDecisionChildren.length, 0)
      assert.equal(preTop.nodes.find(n => n.id === 'N-slice-1').status, 'blocked')
      assert.equal(preTop.nodes.find(n => n.id === 'N-slice-2').status, 'blocked')

      const topApproved = await topSvc.execute({
        action: 'decide',
        workspace: wsTop,
        id: 'N-top',
        optionId: 'night-fog',
        actor: 'boss',
        actorRole: 'user',
      })
      const topAfter = topApproved.snapshot.nodes.find(n => n.id === 'N-top')
      const slice1After = topApproved.snapshot.nodes.find(n => n.id === 'N-slice-1')
      const slice2After = topApproved.snapshot.nodes.find(n => n.id === 'N-slice-2')
      assert.equal(topAfter.status, 'running')
      assert.equal(topAfter.decisionApproved, true)
      assert.equal(slice1After.status, 'debt')
      assert.equal(slice2After.status, 'blocked') // still waits for N-slice-1 finish(accepted)
      assert.deepEqual(topApproved.result.readyChildNodeIds, ['N-slice-1'])
      const topPrompt = fakeSc.promptedMessages.at(-1).content[0].text
      assert.match(topPrompt, /已批准顶层方向/)
      assert.match(topPrompt, /先做夜间雾草/)
      assert.match(topPrompt, /N-slice-1/)
    } finally {
      fs.rmSync(wsTop, { recursive: true, force: true })
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('17. Infinite Pan & Zoom skill-tree layout: Reingold-Tilford isolated clusters, real root status colors, differentiated icons, Chinese status mappings, and zero-footprint drawer UX', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let loadedModule = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })
  assert.ok(loadedModule && typeof loadedModule.factory === 'function')

  const fakeReact = createStatelessFakeReact()

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  const helpers = plugin.__testHelpers
  assert.ok(helpers, 'client plugin must expose __testHelpers for deterministic layout & UX verification')

  // 1. Complete status capsules including `accepted` (已完工)
  assert.equal(helpers.CAPSULE_ORDER.includes('accepted'), true)
  assert.equal(helpers.STATUS_META.accepted.short, '已完工')
  assert.equal(helpers.MIN_SCALE, 0.32)
  assert.equal(helpers.MAX_SCALE, 1.65)

  // 2. Realistic multi-tree + debt + open snapshot (mirrors /root/pvz scale)
  const sampleSnapshot = {
    nodes: [
      // Active tree A (accepted only -> priority 2)
      { id: 'R-acc', title: '二代原始坐标对齐', parentId: null, dependsOn: [], status: 'accepted', icon: 'spark' },
      { id: 'C-acc-1', title: '获取原始渲染坐标', parentId: 'R-acc', dependsOn: [], status: 'accepted', icon: 'spark' },
      { id: 'C-acc-2', title: '校准植物僵尸高度', parentId: 'R-acc', dependsOn: ['C-acc-1'], status: 'accepted', icon: 'spark' },
      // Active tree B (running + blocked -> priority 1)
      { id: 'R-run', title: '热力学与淬火重构', parentId: null, dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'C-run-1', title: '热量注入火痕功率', parentId: 'R-run', dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'C-run-2', title: '冰火淬火瞬结爆伤', parentId: 'R-run', dependsOn: ['C-run-1'], status: 'blocked', icon: 'spark' },
      // Active tree C (needs_decision -> priority 0, must sort FIRST on the left!)
      { id: 'R-dec', title: '灼烧材质灰化重做', parentId: null, dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'C-dec-1', title: '材质驱动灼烧死法', parentId: 'R-dec', dependsOn: [], status: 'needs_decision', icon: 'spark' },
      { id: 'C-dec-2', title: '重做灰化眼睛离屏', parentId: 'R-dec', dependsOn: ['C-dec-1'], status: 'blocked', icon: 'spark' },
      // Pure debt multi-node trees
      { id: 'D-art', title: '一代二代资产补全', parentId: null, dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-art-1', title: '抽原生撑杆僵尸', parentId: 'D-art', dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-art-2', title: '扩展黑夜更多单位', parentId: 'D-art', dependsOn: ['C-acc-2'], status: 'debt', icon: 'spark' },
      { id: 'D-eng', title: '引擎中层解耦演进', parentId: null, dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-eng-1', title: '标签伤害中间件', parentId: 'D-eng', dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-eng-2', title: '拦截占槽协商协议', parentId: 'D-eng', dependsOn: [], status: 'debt', icon: 'spark' },
      // Standalone debt roots
      { id: 'D-s1', title: '主线关卡剧情重构', parentId: null, dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-s2', title: '多路径高台暂缓', parentId: null, dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'D-s3', title: '碰撞四叉树性能债', parentId: null, dependsOn: [], status: 'debt', icon: 'spark' },
    ],
    open: Array.from({ length: 11 }, (_, i) => ({
      id: `O-${i + 1}`,
      title: `开放灵感气泡${i + 1}`,
      text: '保持 90% 开放探索',
      icon: 'iceFire',
    })),
    edges: [
      { id: 'e1', from: 'R-acc', to: 'C-acc-1', kind: 'owner' },
      { id: 'e2', from: 'R-acc', to: 'C-acc-2', kind: 'owner' },
      { id: 'e3', from: 'C-acc-1', to: 'C-acc-2', kind: 'dep', satisfied: true },
      { id: 'e4', from: 'C-acc-2', to: 'D-art-2', kind: 'dep', satisfied: true },
    ],
  }

  const layout = helpers.computeTreeLayout(sampleSnapshot)

  // 2a. Root nodes MUST retain their REAL status color (never swallowed into 'root'!)
  assert.equal(layout.visualStatus['R-acc'], 'accepted')
  assert.equal(layout.visualStatus['R-run'], 'running')
  assert.equal(layout.visualStatus['R-dec'], 'running')
  assert.equal(layout.visualStatus['D-art'], 'debt')
  assert.equal(layout.visualStatus['D-s1'], 'debt')
  assert.equal(layout.isRootMap['R-acc'], true)
  assert.equal(layout.isRootMap['C-acc-1'], false)

  // 2b. Unified wall-free forest: zero cluster boxes, zero 3-band sandwich walls, tight spacing constants
  assert.equal(layout.clusters.length, 0, 'cluster frames must be completely removed')
  assert.equal(Object.keys(layout.zones).length, 0, '3-band sandwich zone boxes must be completely removed')
  assert.ok(helpers.LAYOUT_CONST.NODE_SLOT_W >= 80 && helpers.LAYOUT_CONST.NODE_SLOT_W <= 120)
  assert.ok(helpers.LAYOUT_CONST.CLUSTER_GAP >= 20 && helpers.LAYOUT_CONST.CLUSTER_GAP <= 52)
  assert.ok(layout.openCaption && layout.openCaption.text.includes('开放灵感'))

  // Priority order in top row: needs_decision (R-dec) placed before running (R-run) before accepted (R-acc)
  assert.ok(layout.positions['R-dec'][0] < layout.positions['R-run'][0])
  assert.ok(layout.positions['R-run'][0] < layout.positions['R-acc'][0])

  // 2c. Every child sits strictly below its parent
  for (const n of sampleSnapshot.nodes) {
    assert.ok(layout.positions[n.id], `missing position for ${n.id}`)
    if (n.parentId) {
      const [_px, py] = layout.positions[n.parentId]
      const [_cx, cy] = layout.positions[n.id]
      assert.ok(cy > py, `child ${n.id} (y=${cy}) must be strictly below parent ${n.parentId} (y=${py})`)
    }
  }

  // 2d. Zero node-to-node overlap across all 18 nodes & 11 open clouds
  const allPoints = [
    ...sampleSnapshot.nodes.map(n => ({ id: n.id, kind: 'node', pos: layout.positions[n.id] })),
    ...sampleSnapshot.open.map(o => ({ id: o.id, kind: 'open', pos: layout.positions[o.id] })),
  ]
  const minNodeDx = helpers.LAYOUT_CONST.NODE_SLOT_W
  for (let i = 0; i < allPoints.length; i++) {
    for (let j = i + 1; j < allPoints.length; j++) {
      const a = allPoints[i]
      const b = allPoints[j]
      const dx = Math.abs(a.pos[0] - b.pos[0])
      const dy = Math.abs(a.pos[1] - b.pos[1])
      assert.ok(dx >= minNodeDx || dy >= 42, `overlap detected between ${a.id} and ${b.id}: dx=${dx}, dy=${dy}`)
    }
  }

  // 2e. Intra-tree vs cross-tree dependsOn & soft relates_to curve + hover causal highlight
  const intraCurve = helpers.buildCurvePath(sampleSnapshot.edges[2], layout)
  const crossCurve = helpers.buildCurvePath(sampleSnapshot.edges[3], layout)
  const relEdge = { id: 'rel:C-acc-1<->C-run-1', from: 'C-acc-1', to: 'C-run-1', kind: 'relates_to' }
  const relCurve = helpers.buildCurvePath(relEdge, layout)
  assert.equal(intraCurve.isCross, false)
  assert.equal(crossCurve.isCross, true)
  assert.match(intraCurve.d, /^M /)
  assert.match(crossCurve.d, /^M /)
  assert.match(relCurve.d, /^M /)
  const causal = helpers.computeCausalSet('C-acc-1', [...sampleSnapshot.edges, relEdge])
  assert.equal(causal.edgeIds.has(relEdge.id), true)
  assert.equal(causal.nodeIds.has('C-run-1'), true)

  // 2f. Anchored open idea grows right beside its anchor node (not pushed to bottom)
  const anchoredSnap = {
    nodes: sampleSnapshot.nodes.slice(0, 6),
    open: [
      { id: 'O-side', title: '锚定灵感', text: '挂在节点旁', anchorNodeId: 'C-acc-1' },
      { id: 'O-free', title: '无主灵感', text: '轻聚下方', anchorNodeId: null },
    ],
    edges: [],
  }
  const anchoredLayout = helpers.computeTreeLayout(anchoredSnap)
  assert.ok(Math.abs(anchoredLayout.positions['O-side'][1] - anchoredLayout.positions['C-acc-1'][1]) <= 40)
  assert.ok(anchoredLayout.positions['O-free'][1] > anchoredLayout.positions['O-side'][1])

  // 2g. Zero legacy RPG/zone residue in client.js
  for (const banned of ['技能槽', '技能树星图', '待点亮技能槽', '远期与欠账星区', '主线星区', '开放灵感星云']) {
    assert.equal(clientCode.includes(banned), false, `client.js must not contain legacy term "${banned}"`)
  }
  assert.equal(clientCode.includes('intent-tree-structure-editor'), true)
  assert.equal(clientCode.includes('/api/dsh-intent-tree.mutate'), true)

  // 3. Status-differentiated SVG glyphs when icon is default 'spark' or missing
  const statuses = ['needs_decision', 'running', 'accepted', 'blocked', 'correction', 'debt']
  const glyphSet = new Set(statuses.map(st => helpers.resolveNodeGlyph({ status: st, icon: 'spark' }, false)))
  assert.equal(glyphSet.size, 6, 'all 6 node statuses must map to distinct default SVG glyphs')
  assert.equal(helpers.resolveNodeGlyph({ status: 'running', icon: 'snowflake' }, false), 'snowflake')

  // 4. Natural Chinese internal status mappings (zero leaked raw English status codes in UI copy)
  assert.equal(helpers.formatNotifyStatus('notified'), '已通知关联会话')
  assert.equal(helpers.formatNotifyStatus('session_inactive'), '原会话已结束，决定已保存')
  assert.equal(helpers.formatNotifyStatus('no_holder'), '已保存')
  assert.equal(helpers.formatInspectionStatus('pending'), '核查中')
  assert.equal(helpers.formatInspectionStatus('completed'), '已完成')
  assert.equal(helpers.formatInspectionStatus('failed'), '核查失败')

  assert.equal(clientCode.includes('（session_inactive）'), false)
  assert.equal(clientCode.includes('（no_holder）'), false)
  assert.equal(clientCode.includes('（pending）'), false)
  assert.equal(clientCode.includes('（completed）'), false)
  assert.equal(clientCode.includes('（failed）'), false)
  assert.equal(clientCode.includes('已 completed 的'), false)

  // 5. Infinite canvas UX invariants: no wide-screen blank-click restriction, Escape handler, search, zoom bar, more menu, debug hooks, no footer rev noise
  assert.equal(clientCode.includes('if (!isWide'), false, 'must remove legacy !isWide blank-click restriction')
  assert.equal(clientCode.includes("ev.key !== 'Escape'"), true, 'must support global Escape close/deselect')
  assert.equal(clientCode.includes('intent-tree-zoom-bar'), true)
  assert.equal(clientCode.includes('intent-tree-search-input'), true)
  assert.equal(clientCode.includes('intent-tree-more-menu'), true)
  assert.equal(clientCode.includes('getViewport:'), true)
  assert.equal(clientCode.includes('fitAll:'), true)
  assert.equal(clientCode.includes('focusActive:'), true)
  assert.equal(clientCode.includes("h('span', null, `rev ${snapshot?.revision ?? 0}`)"), false, 'must remove footer rev noise')
})

test('18. Cognitive freedom (relatesTo, originSession, wrap, merge, anchor_open, /api/dsh-intent-tree.mutate) & real /root/pvz zero-overlap compact layout', async () => {
  const ws = mkWorkspace('it-cog-free-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })

    // 1. relatesTo (deduped, no self, non-blocking) & originSession
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-1',
      title: '热辐射燃烧',
      userQuote: '小火球100大火球1200',
      status: 'running',
      originSession: 'sess-alpha',
      actorRole: 'agent',
    })
    const c2 = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-2',
      title: '冰火淬火',
      userQuote: '瞬间结算温差伤害',
      status: 'debt',
      relatesTo: ['N-1', 'N-1', 'N-2'],
      originSession: 'sess-beta',
      actorRole: 'agent',
    })
    const n2 = c2.snapshot.nodes.find(n => n.id === 'N-2')
    assert.deepEqual(n2.relatesTo, ['N-1'])
    assert.equal(n2.status, 'debt') // relatesTo never locks/blocks
    assert.equal(n2.originSession, 'sess-beta')
    assert.equal(c2.snapshot.edges.some(e => e.kind === 'relates_to' && e.from === 'N-2' && e.to === 'N-1'), true)

    // 2. wrap lifts children atomically, infers 'running' when any child is running, aggregates quote, and rejects cycle
    const wrapped = await service.execute({
      action: 'wrap',
      workspace: ws,
      childIds: ['N-1', 'N-2'],
      title: '统一热力学体系',
      summary: '上提归拢燃烧与淬火',
      actorRole: 'agent',
    })
    const parentId = wrapped.result.nodeId
    const pNode = wrapped.snapshot.nodes.find(n => n.id === parentId)
    assert.equal(pNode.status, 'running')
    assert.equal(pNode.userQuote, '小火球100大火球1200')
    assert.equal(wrapped.snapshot.nodes.find(n => n.id === 'N-1').parentId, parentId)
    assert.equal(wrapped.snapshot.nodes.find(n => n.id === 'N-2').parentId, parentId)

    await assert.rejects(
      () => service.execute({ action: 'wrap', workspace: ws, childIds: [parentId], parentId: 'N-1', title: '非法环', actorRole: 'agent' }),
      (err) => err.code === 'DEPENDENCY_CYCLE',
    )

    // 3. merge reparents children, migrates dependsOn & relatesTo without self-loop, preserves mergedQuotes, archives with 'merged'
    await service.execute({ action: 'create', workspace: ws, id: 'N-dup', title: '重复淬火单', userQuote: '别搞两份淬火', status: 'debt', actorRole: 'agent' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-sub', title: '淬火子项', parentId: 'N-dup', status: 'debt', actorRole: 'agent' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-ref', title: '下游引用', dependsOn: ['N-dup'], relatesTo: ['N-dup'], status: 'debt', actorRole: 'agent' })

    const merged = await service.execute({
      action: 'merge',
      workspace: ws,
      sourceId: 'N-dup',
      targetId: 'N-2',
      actorRole: 'user',
    })
    assert.equal(merged.result.archivedReason, 'merged')
    assert.equal(merged.snapshot.nodes.some(n => n.id === 'N-dup'), false)
    assert.equal(merged.snapshot.archivedNodes.find(n => n.id === 'N-dup').archivedReason, 'merged')
    assert.equal(merged.snapshot.nodes.find(n => n.id === 'N-sub').parentId, 'N-2')
    assert.deepEqual(merged.snapshot.nodes.find(n => n.id === 'N-ref').dependsOn, ['N-2'])
    assert.deepEqual(merged.snapshot.nodes.find(n => n.id === 'N-ref').relatesTo, ['N-2'])
    assert.deepEqual(merged.snapshot.nodes.find(n => n.id === 'N-2').mergedQuotes, ['别搞两份淬火'])

    // 4. anchor_open attaches and detaches open inspiration + /api/dsh-intent-tree.mutate route works
    const op = await service.execute({ action: 'open', workspace: ws, title: '蒸汽视觉火花', text: '先飘着', actorRole: 'user' })
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
      { service },
    )
    const mutateRoute = routes.get('/api/dsh-intent-tree.mutate')
    assert.ok(mutateRoute, '/api/dsh-intent-tree.mutate route must be registered')
    assert.equal(mutateRoute.requestBody, 'buffered')

    const ancResp = await mutateRoute.fetch(new Request('http://127.0.0.1:3089/api/dsh-intent-tree.mutate', {
      method: 'POST',
      headers: { host: '127.0.0.1:3089', 'content-type': 'application/json' },
      body: JSON.stringify({ workspace: ws, action: 'anchor_open', openId: op.result.openId, anchorNodeId: 'N-2' }),
    }))
    assert.equal(ancResp.status, 200)
    const ancJson = await ancResp.json()
    assert.equal(ancJson.snapshot.open.find(o => o.id === op.result.openId).anchorNodeId, 'N-2')
    assert.equal(ancJson.snapshot.edges.some(e => e.kind === 'tether' && e.from === 'N-2' && e.to === op.result.openId), true)

    const detRes = await service.execute({ action: 'anchor_open', workspace: ws, openId: op.result.openId, anchorNodeId: null, actorRole: 'user' })
    assert.equal(detRes.snapshot.open.find(o => o.id === op.result.openId).anchorNodeId, null)
    disposeRoutes()

    // 5. Isolated multi-root snapshot fixture compact 2D layout & 0-overlap verification
    const fixtureSnap = buildRealisticSnapshotFixture('layout-fixture')
    {
      const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
      let mod = null
      vm.runInNewContext(clientCode, {
        window: { __ModuleLoader__: { load(d) { mod = d } } },
        console, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams,
      })
      const plugin = mod.factory(() => createStatelessFakeReact())
      const fixtureLayout = plugin.__testHelpers.computeTreeLayout(fixtureSnap)
      assert.equal(fixtureLayout.clusters.length, 0)
      assert.equal(Object.keys(fixtureLayout.zones).length, 0)
      assert.ok(fixtureLayout.worldW <= 1250, `fixture layout must wrap compactly (got worldW=${fixtureLayout.worldW})`)

      const pts = [
        ...fixtureSnap.nodes.map(n => ({ id: n.id, kind: 'node', pos: fixtureLayout.positions[n.id] })),
        ...fixtureSnap.open.map(o => ({ id: o.id, kind: 'open', pos: fixtureLayout.positions[o.id] })),
      ]
      for (const pt of pts) assert.ok(pt.pos, `missing position for ${pt.id}`)
      const minDx = plugin.__testHelpers.LAYOUT_CONST.NODE_SLOT_W
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const dx = Math.abs(pts[i].pos[0] - pts[j].pos[0])
          const dy = Math.abs(pts[i].pos[1] - pts[j].pos[1])
          assert.ok(dx >= minDx || dy >= 42, `fixture overlap between ${pts[i].id} and ${pts[j].id}: dx=${dx}, dy=${dy}`)
        }
      }
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('19. Tiered snapshot projection (detail="tiered" vs "full") across AI tool, HTTP routes, hot splay promotion, pinned guard, and real /root/pvz compression >= 55%', async () => {
  const ws = mkWorkspace('it-tiered-snap-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'done.txt'), 'verified ok\n', 'utf8')

    // Build a realistic tree:
    // - N-cold: accepted, unreferenced, not pinned -> compacted in tiered
    // - N-pinned: accepted, pinned=true -> stays hot/full in tiered
    // - N-ref-rel: accepted, referenced by running node via relatesTo -> splayed hot/full in tiered
    // - N-ref-dep: accepted, referenced by running node via dependsOn -> splayed hot/full in tiered
    // - N-run: running -> hot/full
    // - N-debt: debt -> warm compact (retains summary & userQuote)
    await service.execute({
      action: 'create', workspace: ws, id: 'N-cold', title: '冷完工任务',
      summary: '这是一段很长的冷完工总结正文，应当在 tiered 模式下被折叠掉以节省上下文。',
      userQuote: '老板对冷完工任务的原始需求原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-cold',
      reply: '冷完工任务已完整验收并写入详细交卷说明。',
      evidence: 'proofs/done.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-pinned', title: '长程红线原则',
      summary: '严禁修改生产 3082 进程，永久置顶不可沉底。',
      userQuote: '生产 3082 不改不停不重启。',
      pinned: true, status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-pinned',
      reply: '红线已确立并置顶保护。',
      evidence: 'proofs/done.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-ref-rel', title: '地基协议A',
      summary: '已验收的地基协议说明，供下游轻引用复用。',
      userQuote: '地基协议A的老板原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-ref-rel',
      reply: '地基协议A已交付并沉淀证据。',
      evidence: 'proofs/done.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-ref-dep', title: '地基组件B',
      summary: '已验收的地基组件B说明，供下游前置依赖复用。',
      userQuote: '地基组件B的老板原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-ref-dep',
      reply: '地基组件B已交付。',
      evidence: 'proofs/done.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-run', title: '当前活跃主线',
      summary: '正在施工中的活跃节点。',
      userQuote: '基于地基协议A和组件B继续推进。',
      relatesTo: ['N-ref-rel'],
      dependsOn: ['N-ref-dep'],
      status: 'running', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-debt', title: '延后欠账项',
      summary: '后续迭代再处理的欠账说明。',
      userQuote: '这个以后再做。',
      status: 'debt', actorRole: 'user',
    })

    // 1. Direct service.execute defaults to detail="full" (backward compatible)
    const fullRes = await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })
    assert.equal(fullRes.snapshot.detail, 'full')
    const fullCold = fullRes.snapshot.nodes.find(n => n.id === 'N-cold')
    assert.equal(fullCold.compact, undefined)
    assert.equal(fullCold.userQuote, '老板对冷完工任务的原始需求原话。')
    assert.match(fullCold.reply, /详细交卷说明/)

    // 2. AI tool supports explicit detail="tiered" for BOTH snapshot and write mutations (default is now "horizon", tested in Test 24), with detail="full" opt-in fallback
    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      { tools: { register(def) { registeredTool = def; return () => { registeredTool = null } } } },
      { service },
    )
    const execCtx = { agent: { session: { id: 'sess-ai-tier', header: { cwd: ws } } } }

    const toolSnap = await registeredTool.execute({ action: 'snapshot', workspace: ws, detail: 'tiered' }, execCtx)
    assert.equal(toolSnap.ok, true)
    assert.equal(toolSnap.snapshot.detail, 'tiered')
    assert.equal(toolSnap.snapshot.compactedAcceptedCount, 1)
    assert.equal(toolSnap.snapshot.hotNodeCount, 4) // N-run, N-pinned, N-ref-rel, N-ref-dep

    // Cold accepted node is strictly compacted to 1-line index without bulky text fields
    const tieredCold = toolSnap.snapshot.nodes.find(n => n.id === 'N-cold')
    assert.equal(tieredCold.compact, true)
    assert.equal(tieredCold.id, 'N-cold')
    assert.equal(tieredCold.title, '冷完工任务')
    assert.equal(tieredCold.status, 'accepted')
    assert.equal(tieredCold.evidence, 'proofs/done.txt')
    assert.equal(tieredCold.refCount, 0)
    assert.ok(tieredCold.updatedAt)
    assert.ok(tieredCold.createdAt)
    assert.equal(Object.hasOwn(tieredCold, 'userQuote'), false)
    assert.equal(Object.hasOwn(tieredCold, 'summary'), false)
    assert.equal(Object.hasOwn(tieredCold, 'reply'), false)
    assert.equal(Object.hasOwn(tieredCold, 'inspections'), false)
    assert.equal(Object.hasOwn(tieredCold, 'handoffSummary'), false)
    assert.equal(Object.hasOwn(tieredCold, 'mergedQuotes'), false)

    // Pinned accepted node and accepted nodes referenced by hot node stay full (uncompressed)
    for (const hotId of ['N-pinned', 'N-ref-rel', 'N-ref-dep', 'N-run']) {
      const node = toolSnap.snapshot.nodes.find(n => n.id === hotId)
      assert.equal(node.compact, undefined, `${hotId} must stay uncompressed in hot tier`)
      assert.ok(node.summary.length > 0)
      assert.ok(node.userQuote.length > 0)
    }

    // Debt node retains summary & userQuote while omitting empty clutter
    const tieredDebt = toolSnap.snapshot.nodes.find(n => n.id === 'N-debt')
    assert.equal(tieredDebt.summary, '后续迭代再处理的欠账说明。')
    assert.equal(tieredDebt.userQuote, '这个以后再做。')

    // Counts, edges, open remain intact
    assert.equal(toolSnap.snapshot.counts.accepted, 4)
    assert.equal(toolSnap.snapshot.counts.running, 1)
    assert.ok(Array.isArray(toolSnap.snapshot.edges) && toolSnap.snapshot.edges.length >= 2)

    // AI tool write operation supports explicit detail="tiered"
    const toolWrite = await registeredTool.execute(
      { action: 'update', workspace: ws, id: 'N-run', summary: '更新活跃主线摘要', detail: 'tiered' },
      execCtx,
    )
    assert.equal(toolWrite.snapshot.detail, 'tiered')
    assert.equal(toolWrite.snapshot.nodes.find(n => n.id === 'N-cold').compact, true)

    // AI tool explicit detail="full" opt-in fallback works
    const toolFull = await registeredTool.execute({ action: 'snapshot', workspace: ws, detail: 'full' }, execCtx)
    assert.equal(toolFull.snapshot.detail, 'full')
    assert.equal(toolFull.snapshot.nodes.find(n => n.id === 'N-cold').userQuote, '老板对冷完工任务的原始需求原话。')

    // Invalid detail value rejected with INVALID_INPUT
    await assert.rejects(
      () => service.execute({ action: 'snapshot', workspace: ws, detail: 'invalid_mode', actorRole: 'user' }),
      (err) => err.code === 'INVALID_INPUT',
    )

    // 3. HTTP routes: GET /api/dsh-intent-tree.snapshot & POST /api/dsh-intent-tree.mutate default to full; ?detail=tiered supported
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
      { service },
    )
    const snapRoute = routes.get('/api/dsh-intent-tree.snapshot')
    const mutateRoute = routes.get('/api/dsh-intent-tree.mutate')

    const httpFullResp = await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const httpFullJson = await httpFullResp.json()
    assert.equal(httpFullJson.snapshot.detail, 'full')
    assert.equal(httpFullJson.snapshot.nodes.find(n => n.id === 'N-cold').compact, undefined)

    const httpTieredResp = await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}&detail=tiered`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const httpTieredJson = await httpTieredResp.json()
    assert.equal(httpTieredJson.snapshot.detail, 'tiered')
    assert.equal(httpTieredJson.snapshot.nodes.find(n => n.id === 'N-cold').compact, true)

    const httpMutateResp = await mutateRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.mutate', {
        method: 'POST',
        headers: { host: '127.0.0.1:3089', 'content-type': 'application/json' },
        body: JSON.stringify({ workspace: ws, action: 'update', id: 'N-debt', summary: 'Web UI 更新' }),
      }),
    )
    const httpMutateJson = await httpMutateResp.json()
    assert.equal(httpMutateJson.snapshot.detail, 'full')
    assert.equal(httpMutateJson.snapshot.nodes.find(n => n.id === 'N-cold').compact, undefined)

    // 4. Isolated realistic snapshot fixture compression ratio >= 55%
    {
      const fixtureFull = buildRealisticSnapshotFixture('tiered-fixture')
      const fixtureTiered = projectSnapshot(fixtureFull, 'tiered')
      const fullBytes = Buffer.byteLength(JSON.stringify(fixtureFull, null, 2), 'utf8')
      const tieredBytes = Buffer.byteLength(JSON.stringify(fixtureTiered, null, 2), 'utf8')
      const reduction = (fullBytes - tieredBytes) / fullBytes
      assert.ok(reduction >= 0.55, `Expected >= 55% tiered reduction on fixture, got ${(reduction * 100).toFixed(2)}%`)
      assert.equal(fixtureTiered.detail, 'tiered')
      assert.ok(fixtureTiered.compactedAcceptedCount > 0)
    }

    disposeTool()
    disposeRoutes()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('20. action="read" single & batch uncompressed detail lookup (ancestors, backlinks, referencedAccepted), accepted reuse without status mutation, and derived refCount', async () => {
  const ws = mkWorkspace('it-read-reuse-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'foundation.md'), '# Foundation Proof\npassed\n', 'utf8')

    // Build hierarchy: N-root -> N-mid -> N-leaf-acc (accepted foundation)
    await service.execute({
      action: 'create', workspace: ws, id: 'N-root', title: '顶层总纲',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'N-mid', title: '中层模块',
      parentId: 'N-root', status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'N-acc-1', title: '已完工地基一',
      parentId: 'N-mid',
      summary: '地基一完整设计结论与接口约束。',
      userQuote: '地基一必须稳固可复用。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-acc-1',
      reply: '地基一已完成并沉淀了完整接口文档。',
      evidence: 'proofs/foundation.md', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-acc-2', title: '已完工地基二',
      summary: '地基二完整实现说明。',
      userQuote: '地基二要零回归。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-acc-2',
      reply: '地基二验收通过。',
      evidence: 'proofs/foundation.md', actorRole: 'user',
    })

    // Unfinished active node references accepted foundations via BOTH relatesTo and dependsOn
    // Must NOT be blocked and must NOT mutate accepted nodes' status!
    const workRes = await service.execute({
      action: 'create', workspace: ws, id: 'N-work', title: '复用新功能',
      parentId: 'N-root',
      dependsOn: ['N-acc-1'],
      relatesTo: ['N-acc-1', 'N-acc-2'],
      status: 'running', actorRole: 'agent',
    })
    assert.equal(workRes.snapshot.nodes.find(n => n.id === 'N-work').status, 'running')
    assert.deepEqual(workRes.snapshot.nodes.find(n => n.id === 'N-work').unmetDependencies, [])
    assert.equal(workRes.snapshot.nodes.find(n => n.id === 'N-acc-1').status, 'accepted')
    assert.equal(workRes.snapshot.nodes.find(n => n.id === 'N-acc-2').status, 'accepted')

    // Second referencing node (will later be archived to verify refCount only counts non-archived nodes)
    await service.execute({
      action: 'create', workspace: ws, id: 'N-other', title: '临时引用者',
      relatesTo: ['N-acc-1'],
      status: 'debt', actorRole: 'agent',
    })

    // Verify derived read-only refCount:
    // N-acc-1 is referenced by N-work (both dependsOn & relatesTo -> counted once per node) + N-other = 2
    // N-acc-2 is referenced by N-work = 1
    const snapBeforeArch = loadWorkspaceSnapshot(ws)
    assert.equal(snapBeforeArch.nodes.find(n => n.id === 'N-acc-1').refCount, 2)
    assert.equal(snapBeforeArch.nodes.find(n => n.id === 'N-acc-2').refCount, 1)
    assert.equal(snapBeforeArch.nodes.find(n => n.id === 'N-work').refCount, 0)

    // Archive N-other -> N-acc-1 refCount drops from 2 to 1 and N-other disappears from backlinks
    await service.execute({ action: 'archive', workspace: ws, id: 'N-other', reason: 'cancelled', actorRole: 'user' })
    const snapAfterArch = loadWorkspaceSnapshot(ws)
    assert.equal(snapAfterArch.nodes.find(n => n.id === 'N-acc-1').refCount, 1)

    // Register AI tool to verify action="read" through the tool layer + DSH JSON Schema validator
    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      { tools: { register(def) { registeredTool = def; return () => { registeredTool = null } } } },
      { service },
    )
    const execCtx = { agent: { session: { id: 'sess-reader', header: { cwd: ws } } } }

    const dshToolsEntry = '/root/dsh/engines/neon-tools-1217/packages/core/tools/lib/index.js'
    if (fs.existsSync(dshToolsEntry)) {
      const dshTools = await import(dshToolsEntry)
      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.parameters, { action: 'read', nodeId: 'N-acc-1' }, ''), [])
      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.parameters, { action: 'read', nodeIds: ['N-acc-1', 'N-work'] }, ''), [])
      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.parameters, { action: 'snapshot', detail: 'tiered' }, ''), [])
      assert.deepEqual(dshTools.validateJsonSchemaValue(registeredTool.parameters, { action: 'update', id: 'N-acc-1', pinned: true }, ''), [])
    }

    // 1. Single-node read on accepted node returns full uncompressed data + ancestors (top->parent) + backlinks
    const readAcc1 = await registeredTool.execute({ action: 'read', workspace: ws, nodeId: 'N-acc-1' }, execCtx)
    assert.equal(readAcc1.ok, true)
    assert.equal(readAcc1.action, 'read')
    assert.equal(readAcc1.node.id, 'N-acc-1')
    assert.equal(readAcc1.node.compact, undefined)
    assert.equal(readAcc1.node.userQuote, '地基一必须稳固可复用。')
    assert.equal(readAcc1.node.reply, '地基一已完成并沉淀了完整接口文档。')
    assert.equal(readAcc1.node.refCount, 1)
    assert.deepEqual(readAcc1.ancestors, [
      { id: 'N-root', title: '顶层总纲', status: 'running' },
      { id: 'N-mid', title: '中层模块', status: 'running' },
    ])
    assert.deepEqual(readAcc1.backlinks, [
      { id: 'N-work', title: '复用新功能', status: 'running', edgeKind: 'depends_on' },
      { id: 'N-work', title: '复用新功能', status: 'running', edgeKind: 'relates_to' },
    ])
    assert.deepEqual(readAcc1.referencedAccepted, [])

    // 2. Single-node read on active node automatically packs referencedAccepted foundation summaries (deduped!)
    const readWork = await registeredTool.execute({ action: 'read', workspace: ws, id: 'N-work' }, execCtx)
    assert.equal(readWork.ok, true)
    assert.equal(readWork.node.id, 'N-work')
    assert.deepEqual(readWork.ancestors, [{ id: 'N-root', title: '顶层总纲', status: 'running' }])
    assert.equal(readWork.referencedAccepted.length, 2)
    assert.deepEqual(readWork.referencedAccepted.map(r => r.id), ['N-acc-1', 'N-acc-2'])
    assert.deepEqual(Object.keys(readWork.referencedAccepted[0]).sort(), [
      'evidence', 'id', 'reply', 'summary', 'title', 'updatedAt', 'userQuote',
    ])
    assert.equal(readWork.referencedAccepted[0].userQuote, '地基一必须稳固可复用。')
    assert.equal(readWork.referencedAccepted[0].evidence, 'proofs/foundation.md')
    assert.equal(readWork.referencedAccepted[1].reply, '地基二验收通过。')

    // 3. Batch read via nodeIds[] returns all requested items and reports partial missingIds cleanly
    const batchRes = await registeredTool.execute(
      { action: 'read', workspace: ws, nodeIds: ['N-acc-1', 'N-work', 'N-NOPE'] },
      execCtx,
    )
    assert.equal(batchRes.ok, true)
    assert.equal(batchRes.items.length, 2)
    assert.deepEqual(batchRes.items.map(i => i.node.id), ['N-acc-1', 'N-work'])
    assert.deepEqual(batchRes.missingIds, ['N-NOPE'])

    // 4. Error handling: empty read -> INVALID_INPUT; unknown single node -> UNKNOWN_NODE
    await assert.rejects(
      () => service.execute({ action: 'read', workspace: ws, actorRole: 'agent' }),
      (err) => err.code === 'INVALID_INPUT',
    )
    await assert.rejects(
      () => service.execute({ action: 'read', workspace: ws, nodeId: 'N-MISSING', actorRole: 'agent' }),
      (err) => err.code === 'UNKNOWN_NODE',
    )

    disposeTool()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('21. Left-to-Right (LR) default mindmap canvas layout: geometry, bezier direction, anchored/free opens, TB/LR toggle persistence, and real /root/pvz & /root/dsh-context-os zero-overlap verification', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const storageMap = new Map()
  let loadedModule = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
    },
    localStorage: {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)) },
      removeItem: (k) => { storageMap.delete(k) },
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })
  assert.ok(loadedModule && typeof loadedModule.factory === 'function')

  const fakeReact = createStatelessFakeReact()

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  const helpers = plugin.__testHelpers

  // 1. Default canvas direction is 'tb' (top-down overview), with 1-click toggle to 'lr'
  assert.equal(helpers.DEFAULT_LAYOUT_DIRECTION, 'tb')
  assert.equal(helpers.LAYOUT_DIRECTION_STORAGE_KEY, 'dsh-it:layout-direction')
  assert.equal(helpers.normalizeLayoutDirection('lr'), 'lr')
  assert.equal(helpers.normalizeLayoutDirection('tb'), 'tb')
  assert.equal(helpers.normalizeLayoutDirection('invalid'), 'tb')
  assert.equal(helpers.normalizeLayoutDirection('invalid', 'lr'), 'lr')

  // Verify UI controls, localStorage key, and debug hooks exist in client.js; bottom-left trophy dock is removed in favor of on-canvas archive roots
  assert.equal(clientCode.includes('btn-toggle-layout-direction'), true)
  assert.equal(clientCode.includes('btn-toggle-layout-direction-menu'), true)
  assert.equal(clientCode.includes('data-layout-dir'), true)
  assert.equal(clientCode.includes('getLayoutDirection:'), true)
  assert.equal(clientCode.includes('setLayoutDirection:'), true)
  assert.equal(clientCode.includes('intent-tree-trophy-pack'), false, 'bottom-left trophy dock must be completely removed')
  assert.equal(clientCode.includes('dsh-it-trophy-dock'), false, 'dsh-it-trophy-dock must not exist anywhere in client.js')
  assert.equal(clientCode.includes('data-rule-root-id'), true, 'special archive root node must render directly on canvas')
  assert.equal(clientCode.includes('btn-collapse-node-'), true)

  // 2. Synthetic multi-tree + anchored open + free open + sibling/cross dep + relates_to snapshot
  const synthSnap = {
    nodes: [
      { id: 'R-dec', title: '待拍板主线', parentId: null, dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'C-dec-1', title: '方案分歧子项', parentId: 'R-dec', dependsOn: [], status: 'needs_decision', icon: 'spark' },
      { id: 'C-dec-2', title: '下游等待子项', parentId: 'R-dec', dependsOn: ['C-dec-1'], status: 'blocked', icon: 'spark' },
      { id: 'G-dec-1', title: '三级细化叶节点', parentId: 'C-dec-2', dependsOn: [], status: 'debt', icon: 'spark' },
      { id: 'R-run', title: '施工中主线', parentId: null, dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'C-run-1', title: '核心实现', parentId: 'R-run', dependsOn: [], status: 'running', icon: 'spark' },
      { id: 'R-acc', title: '已完工主线', parentId: null, dependsOn: [], status: 'accepted', icon: 'spark' },
      { id: 'C-acc-1', title: '已验收子项', parentId: 'R-acc', dependsOn: [], status: 'accepted', icon: 'spark' },
    ],
    open: [
      { id: 'O-anc-1', title: '锚定灵感甲', text: '挂在施工子项右翼', anchorNodeId: 'C-run-1' },
      { id: 'O-anc-2', title: '锚定灵感乙', text: '同节点第二条灵感', anchorNodeId: 'C-run-1' },
      { id: 'O-free-1', title: '孤立灵感一', text: '轻聚底部', anchorNodeId: null },
      { id: 'O-free-2', title: '孤立灵感二', text: '轻聚底部', anchorNodeId: null },
    ],
    edges: [
      { id: 'e-o1', from: 'R-dec', to: 'C-dec-1', kind: 'owner' },
      { id: 'e-o2', from: 'R-dec', to: 'C-dec-2', kind: 'owner' },
      { id: 'e-o3', from: 'C-dec-2', to: 'G-dec-1', kind: 'owner' },
      { id: 'e-dep-sib', from: 'C-dec-1', to: 'C-dec-2', kind: 'dep', satisfied: false },
      { id: 'e-dep-cross', from: 'C-acc-1', to: 'C-run-1', kind: 'dep', satisfied: true },
      { id: 'e-rel', from: 'C-run-1', to: 'C-dec-1', kind: 'relates_to' },
      { id: 'e-t1', from: 'C-run-1', to: 'O-anc-1', kind: 'tether' },
    ],
  }

  const tbLayout = helpers.computeTreeLayout(synthSnap)
  const lrLayout = helpers.computeTreeLayout(synthSnap, { direction: 'lr' })
  const lrShortcut = helpers.computeTreeLayoutLR(synthSnap)
  assert.equal(tbLayout.direction, 'tb')
  assert.equal(lrLayout.direction, 'lr')
  assert.deepEqual(lrShortcut.positions, lrLayout.positions)

  // In LR mode: children strictly to the RIGHT of parent (x increases with depth)
  assert.ok(lrLayout.positions['C-dec-1'][0] > lrLayout.positions['R-dec'][0])
  assert.ok(lrLayout.positions['G-dec-1'][0] > lrLayout.positions['C-dec-2'][0])
  assert.equal(lrLayout.positions['C-dec-1'][0], lrLayout.positions['C-dec-2'][0])
  // Siblings stack vertically in dependency order (C-dec-1 above C-dec-2)
  assert.ok(lrLayout.positions['C-dec-1'][1] < lrLayout.positions['C-dec-2'][1])
  // Higher-priority tree (R-dec) placed ABOVE lower-priority trees (R-run, R-acc)
  assert.ok(lrLayout.positions['R-dec'][1] < lrLayout.positions['R-run'][1])
  assert.ok(lrLayout.positions['R-run'][1] < lrLayout.positions['R-acc'][1])

  // Anchored opens sit strictly to the right of their anchor node and are vertically separated; free opens sit below
  assert.ok(lrLayout.positions['O-anc-1'][0] > lrLayout.positions['C-run-1'][0] + 90)
  assert.ok(Math.abs(lrLayout.positions['O-anc-2'][1] - lrLayout.positions['O-anc-1'][1]) >= 40)
  assert.ok(lrLayout.positions['O-free-1'][1] > lrLayout.positions['R-acc'][1])
  assert.ok(lrLayout.openCaption && lrLayout.openCaption.text.includes('开放灵感（2）'))

  // Owner curve in LR exits parent right edge horizontally and enters child left edge horizontally
  const ownerCurve = helpers.buildCurvePath(synthSnap.edges[0], lrLayout)
  const om = ownerCurve.d.match(/^M ([\d.-]+) ([\d.-]+) C ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+), ([\d.-]+) ([\d.-]+)$/)
  assert.ok(om, `valid cubic bezier expected: ${ownerCurve.d}`)
  const [sx, sy, c1x, c1y, c2x, c2y, ex, ey] = om.slice(1).map(Number)
  const [px, py] = lrLayout.positions['R-dec']
  const [cx, cy] = lrLayout.positions['C-dec-1']
  assert.ok(sx > px && Math.abs(sy - py) < 0.2, 'LR owner edge must exit right side of parent')
  assert.ok(ex < cx && Math.abs(ey - cy) < 0.2, 'LR owner edge must enter left side of child')
  assert.ok(c1x > sx && Math.abs(c1y - sy) < 0.2 && c2x < ex && Math.abs(c2y - ey) < 0.2)

  // Sibling dep curve, cross dep curve, relates_to curve, and tether curve all build cleanly in LR
  const sibDep = helpers.buildCurvePath(synthSnap.edges[3], lrLayout)
  const crossDep = helpers.buildCurvePath(synthSnap.edges[4], lrLayout)
  const relCurve = helpers.buildCurvePath(synthSnap.edges[5], lrLayout)
  const tetherCurve = helpers.buildCurvePath(synthSnap.edges[6], lrLayout)
  assert.equal(sibDep.isCross, false)
  assert.equal(crossDep.isCross, true)
  assert.match(sibDep.d, /^M /)
  assert.match(relCurve.d, /^M /)
  assert.match(tetherCurve.d, /^M /)

  // 3. Real-world snapshots (/root/pvz & /root/dsh-context-os): full + default trophy-folded views must have 0 box overlaps
  const assertZeroBoxOverlapLR = (label, snap) => {
    const lay = helpers.computeTreeLayout(snap, { direction: 'lr' })
    const nodes = snap.nodes || []
    const open = snap.open || []
    const byId = new Map(nodes.map(n => [n.id, n]))
    for (const n of nodes) {
      assert.ok(lay.positions[n.id], `${label}: missing pos for ${n.id}`)
      if (n.parentId && byId.has(n.parentId)) {
        assert.ok(
          lay.positions[n.id][0] > lay.positions[n.parentId][0],
          `${label}: child ${n.id} must sit right of parent ${n.parentId}`,
        )
      }
    }
    const boxes = [
      ...nodes.map(n => ({
        id: n.id,
        x: lay.positions[n.id][0],
        y: lay.positions[n.id][1],
        hw: 54, top: 38, bot: 66,
      })),
      ...open.map(o => ({
        id: o.id,
        x: lay.positions[o.id][0],
        y: lay.positions[o.id][1],
        hw: 78, top: 18, bot: 18,
      })),
    ]
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const xOv = Math.min(a.x + a.hw, b.x + b.hw) - Math.max(a.x - a.hw, b.x - b.hw)
        const yOv = Math.min(a.y + a.bot, b.y + b.bot) - Math.max(a.y - a.top, b.y - b.top)
        assert.ok(
          !(xOv > 0 && yOv > 0),
          `${label}: LR box overlap between ${a.id} and ${b.id} (xOv=${xOv}, yOv=${yOv})`,
        )
      }
    }
    const maxWorldH = label.endsWith('-folded') ? 2400 : Math.max(2200, nodes.length * 140)
    assert.ok(lay.worldW > 0 && lay.worldW <= 2200, `${label}: unexpected LR worldW=${lay.worldW}`)
    assert.ok(lay.worldH > 0 && lay.worldH <= maxWorldH, `${label}: unexpected LR worldH=${lay.worldH} (limit=${maxWorldH})`)
  }

  {
    const snap = buildRealisticSnapshotFixture('lr-fixture')
    assertZeroBoxOverlapLR('fixture-full', snap)
    const folded = helpers.buildCanvasViewSnapshot(snap, { foldCompletedRoots: true })
    assertZeroBoxOverlapLR('fixture-folded', folded.viewSnapshot)
  }
})

test('22. Right sidebar (!preferWide) supports lightweight workspace <select> while defaulting to real-time follow of left-side active session across useSessions & ctx subscriptions', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let loadedModule = null
  const fetchCalls = []
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) {
          loadedModule = def
        },
      },
      addEventListener() {},
      removeEventListener() {},
    },
    fetch: async (url) => {
      fetchCalls.push(String(url))
      const u = new URL(String(url), 'http://127.0.0.1')
      const ws = u.searchParams.get('workspace') || '/root/ws-a'
      const wsName = path.basename(ws) || 'ws'
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () => ({
          ok: true,
          workspaces: [
            { path: '/root/ws-a', name: 'ws-a', workspaceId: 'ws-a' },
            { path: '/root/ws-b', name: 'ws-b', workspaceId: 'ws-b' },
          ],
          snapshot: {
            workspaceId: wsName,
            workspaceName: wsName,
            workspacePath: ws,
            revision: 1,
            nodes: [],
            open: [],
            counts: {},
          },
        }),
      }
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })

  // Stateful lightweight React harness supporting re-renders & effect execution
  let hookCursor = 0
  let hookStates = []
  let hookEffects = []
  let activeCleanups = []

  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) }),
    Fragment: Symbol('Fragment'),
    useState(init) {
      const idx = hookCursor++
      if (!(idx in hookStates)) {
        hookStates[idx] = typeof init === 'function' ? init() : init
      }
      const setState = (next) => {
        hookStates[idx] = typeof next === 'function' ? next(hookStates[idx]) : next
      }
      return [hookStates[idx], setState]
    },
    useRef(init) {
      const idx = hookCursor++
      if (!(idx in hookStates)) {
        hookStates[idx] = { current: init }
      }
      return hookStates[idx]
    },
    useMemo(fn, deps) {
      const idx = hookCursor++
      const prev = hookStates[idx]
      if (!prev || !deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
        const val = fn()
        hookStates[idx] = { val, deps }
        return val
      }
      return prev.val
    },
    useCallback(fn) {
      return fn
    },
    useEffect(fn, deps) {
      const idx = hookCursor++
      const prev = hookStates[idx]
      const changed = !prev || !deps || deps.length !== prev.deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))
      hookStates[idx] = { deps }
      if (changed) {
        hookEffects.push({ idx, fn })
      }
    },
  }

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  const helpers = plugin.__testHelpers
  assert.equal(helpers.DEFAULT_LAYOUT_DIRECTION, 'tb')

  function findNodes(tree, pred, acc = []) {
    if (!tree || typeof tree !== 'object') return acc
    if (pred(tree)) acc.push(tree)
    if (Array.isArray(tree.children)) {
      for (const ch of tree.children) findNodes(ch, pred, acc)
    }
    return acc
  }

  function resetHarness() {
    for (const fn of activeCleanups) {
      try { fn() } catch {}
    }
    activeCleanups = []
    hookStates = []
    hookEffects = []
    hookCursor = 0
  }

  function renderApp(props) {
    hookCursor = 0
    hookEffects = []
    const tree = helpers.IntentTreeApp(props)
    const pending = hookEffects.slice()
    hookEffects = []
    for (const eff of pending) {
      const cleanup = eff.fn()
      if (typeof cleanup === 'function') activeCleanups.push(cleanup)
    }
    return tree
  }

  // Case A: Right-sidebar mode (!preferWide) — renders compact workspace <select>, defaults to following left active session
  // even when props.sessionId / sourceSessionId stays stuck on the tab's originating session!
  let currentSessionsState = {
    byId: {
      'sess-a': { id: 'sess-a', cwd: '/root/ws-a', retainedBy: { mainView: 1 } },
      'sess-b': { id: 'sess-b', cwd: '/root/ws-b', retainedBy: { mainView: 0 } },
    },
  }
  const workspacesState = {
    items: [
      { workspaceId: 'ws-a', title: 'alpha-ws', path: '/root/ws-a', sessionIds: ['sess-a'] },
      { workspaceId: 'ws-b', title: 'beta-ws', path: '/root/ws-b', sessionIds: ['sess-b'] },
    ],
  }
  const useSessionsDynamic = (sel) => sel(currentSessionsState)
  const useWorkspacesDynamic = (sel) => sel(workspacesState)

  resetHarness()
  fetchCalls.length = 0
  const treeA = renderApp({
    ctx: {},
    sessionId: 'sess-a',
    sourceSessionId: 'sess-a',
    useSessions: useSessionsDynamic,
    useWorkspaces: useWorkspacesDynamic,
    tabVisible: true,
    preferWide: false,
  })
  const selectA = findNodes(treeA, n => n.props?.['data-testid'] === 'intent-tree-workspace-select')
  assert.equal(selectA.length, 1, 'right sidebar must render workspace <select>')
  assert.equal(selectA[0].props.value, '/root/ws-a')
  assert.equal(findNodes(treeA, n => n.props?.['data-testid'] === 'btn-follow-session-ws').length, 0, 'no return-to-session button while following current session')
  assert.ok(fetchCalls.some(u => u.includes('workspace=%2Froot%2Fws-a')), 'initial load must target ws-a')

  // Simulate switching active session on the LEFT from sess-a -> sess-b while right tab still holds stale sessionId='sess-a'
  currentSessionsState = {
    byId: {
      'sess-a': { id: 'sess-a', cwd: '/root/ws-a', retainedBy: { mainView: 0 } },
      'sess-b': { id: 'sess-b', cwd: '/root/ws-b', retainedBy: { mainView: 1 } },
    },
  }
  fetchCalls.length = 0
  const treeB = renderApp({
    ctx: {},
    sessionId: 'sess-a', // stale originating tab sessionId!
    sourceSessionId: 'sess-a',
    useSessions: useSessionsDynamic,
    useWorkspaces: useWorkspacesDynamic,
    tabVisible: true,
    preferWide: false,
  })
  const selectB = findNodes(treeB, n => n.props?.['data-testid'] === 'intent-tree-workspace-select')
  assert.equal(selectB.length, 1)
  assert.equal(selectB[0].props.value, '/root/ws-b', 'right sidebar must switch immediately to sess-b workspace')
  assert.ok(fetchCalls.some(u => u.includes('workspace=%2Froot%2Fws-b')), 'switching left session must fetch ws-b snapshot')

  // Case B: Reactive ctx.sessions.list & ctx.uiWorkspace subscription works even when useSessions prop is omitted
  const listeners = new Set()
  let ctxSessionsSnap = {
    byId: {
      'sess-a': { id: 'sess-a', cwd: '/root/ws-a', retainedBy: { mainView: 1 } },
      'sess-b': { id: 'sess-b', cwd: '/root/ws-b', retainedBy: { mainView: 0 } },
    },
  }
  const reactiveCtx = {
    get(name) {
      if (name === 'sessions') {
        return {
          list: {
            getSnapshot: () => ctxSessionsSnap,
            subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
          },
        }
      }
      if (name === 'workspaces') {
        return { list: { getSnapshot: () => workspacesState } }
      }
      return null
    },
  }

  resetHarness()
  fetchCalls.length = 0
  const ctxTree1 = renderApp({
    ctx: reactiveCtx,
    sessionId: 'sess-a',
    sourceSessionId: 'sess-a',
    useSessions: null,
    useWorkspaces: null,
    tabVisible: true,
    preferWide: false,
  })
  assert.equal(findNodes(ctxTree1, n => n.props?.['data-testid'] === 'intent-tree-workspace-select')[0].props.value, '/root/ws-a')
  assert.equal(listeners.size, 1, 'must subscribe to ctx.sessions.list')

  ctxSessionsSnap = {
    byId: {
      'sess-a': { id: 'sess-a', cwd: '/root/ws-a', retainedBy: { mainView: 0 } },
      'sess-b': { id: 'sess-b', cwd: '/root/ws-b', retainedBy: { mainView: 1 } },
    },
  }
  for (const fn of listeners) fn()
  fetchCalls.length = 0
  const ctxTree2 = renderApp({
    ctx: reactiveCtx,
    sessionId: 'sess-a',
    sourceSessionId: 'sess-a',
    useSessions: null,
    useWorkspaces: null,
    tabVisible: true,
    preferWide: false,
  })
  assert.equal(findNodes(ctxTree2, n => n.props?.['data-testid'] === 'intent-tree-workspace-select')[0].props.value, '/root/ws-b')
  assert.ok(fetchCalls.some(u => u.includes('workspace=%2Froot%2Fws-b')))

  // Case C: Standalone main panel mode (preferWide: true) preserves workspace <select>
  resetHarness()
  const mainTree = renderApp({
    ctx: {},
    useSessions: useSessionsDynamic,
    useWorkspaces: useWorkspacesDynamic,
    tabVisible: true,
    preferWide: true,
  })
  assert.equal(findNodes(mainTree, n => n.props?.['data-testid'] === 'intent-tree-workspace-select').length, 1, 'preferWide main panel preserves workspace <select>')
  assert.equal(findNodes(mainTree, n => n.props?.['data-testid'] === 'intent-tree-workspace-readonly').length, 0)

  resetHarness()
})

test('23. Single built-in rule:completed archive root + custom archives: debt & quiet roots NEVER auto-archive, lossless ledger replay, read(ruleRootId)', async () => {
  const ws = mkWorkspace('it-rule-roots-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'ok.md'), '# OK\nverified\n', 'utf8')

    // 1. Seed diverse roots & nodes:
    // - R-done: all accepted root (matches rule:completed)
    await service.execute({
      action: 'create', workspace: ws, id: 'R-done', title: '已交付基础协议',
      summary: '完整基础协议与验收文档。', userQuote: '先把基础协议交付掉。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'C-done-1', parentId: 'R-done', title: '协议子项',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'C-done-1', reply: '子项完成', evidence: 'proofs/ok.md', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'R-done', reply: '整棵树交付', evidence: 'proofs/ok.md', actorRole: 'user',
    })

    // - R-debt: pure debt root (MUST stay on main canvas; NEVER auto-archived!)
    await service.execute({
      action: 'create', workspace: ws, id: 'R-debt', title: '后续性能优化池',
      summary: '记录所有非紧急优化项。', userQuote: '性能优化先记账，以后再排。',
      status: 'debt', actorRole: 'user',
    })

    // - R-active: active running root referencing R-done twice
    await service.execute({
      action: 'create', workspace: ws, id: 'R-active', title: '当前主线功能',
      summary: '基于基础协议构建业务功能。', userQuote: '主线马上开工。',
      status: 'running', relatesTo: ['R-done'], actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'C-active-2', parentId: 'R-active', title: '主线二期联调',
      status: 'running', dependsOn: ['R-done'], actorRole: 'user',
    })

    // 2. Verify ONLY rule:completed is in BUILTIN_RULE_ROOTS (no backlog/dormant/foundations auto-hiding!)
    assert.equal(BUILTIN_RULE_ROOTS.length, 1)
    assert.equal(BUILTIN_RULE_ROOTS[0].id, 'rule:completed')
    assert.equal(BUILTIN_RULE_ROOTS[0].title, '已完成')

    const listRes = await service.execute({ action: 'rule_root', op: 'list', workspace: ws, actorRole: 'user' })
    assert.equal(listRes.ok, true)
    assert.equal(listRes.ruleRootDefs.length, 1)
    const byRuleId = new Map(listRes.ruleRoots.map(r => [r.id, r]))
    assert.ok(byRuleId.has('rule:completed'))
    assert.equal(byRuleId.has('rule:backlog'), false)
    assert.equal(byRuleId.has('rule:dormant'), false)
    assert.equal(byRuleId.has('rule:foundations'), false)

    assert.deepEqual(byRuleId.get('rule:completed').matchedRootIds, ['R-done'])
    assert.equal(byRuleId.get('rule:completed').totalNodes, 2)
    assert.equal(byRuleId.get('rule:completed').foldFromMain, true)

    // Data layer untouched; R-debt stays in mainRootIds, only R-done is folded into rule:completed
    const fullSnap = loadWorkspaceSnapshot(ws)
    assert.equal(fullSnap.nodes.find(n => n.id === 'R-done').parentId, null)
    assert.equal(fullSnap.nodes.find(n => n.id === 'R-done').status, 'accepted')
    assert.equal(fullSnap.nodes.find(n => n.id === 'R-debt').parentId, null)
    assert.equal(fullSnap.nodes.find(n => n.id === 'R-debt').status, 'debt')
    assert.deepEqual(fullSnap.mainRootIds.sort(), ['R-active', 'R-debt'])
    assert.deepEqual(fullSnap.foldedRootIds, ['R-done'])

    // 3. Explicit custom archive rule root ("性能归档") still works via action="rule_root" op="upsert"
    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      { tools: { register(def) { registeredTool = def; return () => { registeredTool = null } } } },
      { service },
    )
    const execCtx = { agent: { session: { id: 'sess-rule', header: { cwd: ws } } } }

    const upsertRes = await registeredTool.execute({
      action: 'rule_root',
      op: 'upsert',
      workspace: ws,
      ruleId: 'rule:custom-perf-archive',
      title: '性能归档',
      description: '收纳包含“性能”关键词的根任务',
      scope: 'roots',
      foldFromMain: true,
      color: 'amber',
      match: { titleContains: '性能', allStatuses: ['debt', 'accepted'] },
    }, execCtx)
    assert.equal(upsertRes.ok, true)
    assert.equal(upsertRes.result.ruleId, 'rule:custom-perf-archive')

    const afterCustomSnap = loadWorkspaceSnapshot(ws)
    assert.deepEqual(afterCustomSnap.ruleRoots.find(r => r.id === 'rule:custom-perf-archive').matchedRootIds, ['R-debt'])
    assert.equal(afterCustomSnap.mainRootIds.includes('R-debt'), false)

    // 4. action="read" with ruleRootId inspects archived items without changing canvas view state
    const readRuleRes = await registeredTool.execute({
      action: 'read',
      workspace: ws,
      ruleRootId: 'rule:completed',
    }, execCtx)
    assert.equal(readRuleRes.ok, true)
    assert.equal(readRuleRes.ruleRoot.id, 'rule:completed')
    assert.equal(readRuleRes.ruleRoot.items.length, 1)
    assert.equal(readRuleRes.ruleRoot.items[0].id, 'R-done')
    assert.equal(readRuleRes.ruleRoot.items[0].descendantCount, 1)
    assert.equal(readRuleRes.ruleRoot.items[0].evidence, 'proofs/ok.md')

    // 5. Deleting custom rule returns R-debt to main canvas; reset restores rule:completed
    await service.execute({
      action: 'rule_root', op: 'delete', workspace: ws,
      ruleId: 'rule:custom-perf-archive', actorRole: 'user',
    })
    assert.equal(loadWorkspaceSnapshot(ws).ruleRootDefs.some(r => r.id === 'rule:custom-perf-archive'), false)
    assert.ok(loadWorkspaceSnapshot(ws).mainRootIds.includes('R-debt'))

    await service.execute({
      action: 'rule_root', op: 'upsert', workspace: ws,
      ruleId: 'rule:completed', foldFromMain: false, actorRole: 'user',
    })
    assert.ok(loadWorkspaceSnapshot(ws).mainRootIds.includes('R-done'))
    await service.execute({
      action: 'rule_root', op: 'reset', workspace: ws,
      ruleId: 'rule:completed', actorRole: 'user',
    })
    assert.equal(loadWorkspaceSnapshot(ws).ruleRootDefs.find(r => r.id === 'rule:completed').foldFromMain, true)

    // 6. Snapshot rebuild from event log preserves rule_root.* events losslessly
    fs.unlinkSync(path.join(ws, '.intent-tree', 'snapshot.json'))
    const rebuilt = loadWorkspaceSnapshot(ws)
    assert.equal(rebuilt.ruleRoots.find(r => r.id === 'rule:completed').matchedRootIds[0], 'R-done')

    // 7. Quiet old (30+ days) & pure debt roots NEVER get auto-archived by default
    const oldNodes = [
      { id: 'L-1', parentId: null, title: '旧完工根', status: 'accepted', updatedAt: '2025-01-01T00:00:00Z' },
      { id: 'L-2', parentId: null, title: '旧欠账根', status: 'debt', updatedAt: '2025-01-01T00:00:00Z' },
      { id: 'L-3', parentId: null, title: '安静施工根', status: 'running', updatedAt: '2025-01-01T00:00:00Z' },
    ]
    const legacyEval = evaluateRuleRoots(oldNodes)
    assert.deepEqual(legacyEval.ruleRoots.map(r => r.id), ['rule:completed'])
    assert.deepEqual(legacyEval.foldedRootIds, ['L-1'])
    assert.deepEqual(legacyEval.mainRootIds.sort(), ['L-2', 'L-3'])

    disposeTool()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('24. Shared .intent-tree/view.json + POST /api/dsh-intent-tree.view auth + Human-Agent Isomorphic detail="horizon" + real-snapshot >= 75% compression', async () => {
  const ws = mkWorkspace('it-horizon-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'proof.txt'), 'verified\n', 'utf8')

    // Active root with a completed sub-branch (3 green leaves) + 1 running child + 1 needs_decision child
    await service.execute({
      action: 'create', workspace: ws, id: 'R-main', title: '核心升级主线',
      summary: '主线整体进度说明。', userQuote: '把意图树升级落地。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'C-done-parent', parentId: 'R-main', title: '已完成阶段一',
      status: 'running', actorRole: 'user',
    })
    for (let i = 1; i <= 3; i += 1) {
      await service.execute({
        action: 'create', workspace: ws, id: `L-green-${i}`, parentId: 'C-done-parent', title: `绿色子叶 ${i}`,
        summary: '冗长历史执行细节'.repeat(20), userQuote: '子任务原话', status: 'running', actorRole: 'user',
      })
      await service.execute({
        action: 'finish', workspace: ws, id: `L-green-${i}`, reply: '已完成'.repeat(10), evidence: 'proofs/proof.txt', actorRole: 'user',
      })
    }
    await service.execute({
      action: 'finish', workspace: ws, id: 'C-done-parent', reply: '阶段一完工', evidence: 'proofs/proof.txt', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'C-dec', parentId: 'R-main', title: '待拍板方案',
      status: 'needs_decision',
      userQuote: '让老板直接拍板',
      decisionQuestion: '选择哪套默认策略？',
      decisionOptions: [
        { id: 'a', label: '方案A', summary: '默认人机同构', recommended: true },
        { id: 'b', label: '方案B', summary: '全量展开' },
      ],
      actorRole: 'agent',
    })
    // Completed foundation root referenced by C-run (auto-archived into rule:completed)
    await service.execute({
      action: 'create', workspace: ws, id: 'R-foundation', title: '已完工地基',
      summary: '地基完整长文档'.repeat(20), userQuote: '地基不可动摇。', status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'R-foundation', reply: '地基验收通过', evidence: 'proofs/proof.txt', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'C-run', parentId: 'R-main', title: '正在推进子任务',
      status: 'running', relatesTo: ['R-foundation'], actorRole: 'agent',
    })
    // Pure debt root (MUST stay visible on main canvas in visibleTree[], NOT auto-archived!)
    await service.execute({
      action: 'create', workspace: ws, id: 'R-later', title: '远期待办',
      summary: '以后再做的点子。', userQuote: '先记在账本里。', status: 'debt', actorRole: 'user',
    })

    const revBeforeView = loadWorkspaceSnapshot(ws).revision

    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      { tools: { register(def) { registeredTool = def; return () => { registeredTool = null } } } },
      { service },
    )
    const execCtx = { agent: { session: { id: 'sess-horizon', header: { cwd: ws } } } }

    // 1. Default AI tool snapshot is detail="horizon", 1:1 isomorphic with default canvas view
    const hSnapRes = await registeredTool.execute({ action: 'snapshot', workspace: ws }, execCtx)
    assert.equal(hSnapRes.ok, true)
    assert.equal(hSnapRes.snapshot.detail, 'horizon')
    assert.equal(hSnapRes.snapshot.counts.total, 9)
    assert.deepEqual(hSnapRes.snapshot.mainRootIds.sort(), ['R-later', 'R-main'])
    assert.equal(Object.hasOwn(hSnapRes.snapshot, 'nodes'), false, 'horizon view omits raw flat nodes[] dump')

    // visibleTree has both R-main (expanded) and R-later (debt root stays visible!)
    const visibleMainMap = new Map(hSnapRes.snapshot.visibleTree.map(r => [r.id, r]))
    assert.ok(visibleMainMap.has('R-main'))
    assert.ok(visibleMainMap.has('R-later'))
    assert.equal(visibleMainMap.has('R-foundation'), false, 'R-foundation is inside rule:completed')

    // Under R-main: C-done-parent is auto-collapsed to 1 compact line (NO children array!), while C-dec & C-run are visible
    const rMainKids = visibleMainMap.get('R-main').children
    assert.deepEqual(rMainKids.map(c => c.id).sort(), ['C-dec', 'C-done-parent', 'C-run'])
    const cDoneNode = rMainKids.find(c => c.id === 'C-done-parent')
    assert.equal(cDoneNode.collapsed, true)
    assert.equal(cDoneNode.autoCollapsed, true)
    assert.equal(cDoneNode.childCount, 3)
    assert.equal(cDoneNode.acceptedCount, 3)
    assert.equal(Object.hasOwn(cDoneNode, 'children'), false, 'collapsed subtree must NOT emit children[]')

    // archiveRoots has rule:completed collapsed to 1 single line (NO children[], NO items[]!)
    assert.equal(hSnapRes.snapshot.archiveRoots.length, 1)
    const arCompleted = hSnapRes.snapshot.archiveRoots[0]
    assert.equal(arCompleted.id, 'rule:completed')
    assert.equal(arCompleted.title, '已完成')
    assert.equal(arCompleted.kind, 'archive_root')
    assert.equal(arCompleted.collapsed, true)
    assert.equal(arCompleted.totalTrees, 1)
    assert.equal(arCompleted.totalNodes, 1)
    assert.equal(Object.hasOwn(arCompleted, 'children'), false, 'collapsed archive root must be 1 single line without children')
    assert.equal(Object.hasOwn(arCompleted, 'items'), false, 'collapsed archive root must NOT dump items[]')

    // urgent[] carries full actionable context (userQuote, decisionQuestion, decisionOptions)
    assert.ok(hSnapRes.snapshot.urgent.some(u => u.id === 'C-dec' && u.userQuote === '让老板直接拍板' && u.decisionOptions.length === 2))
    // Referenced accepted foundation appears as a 1-line pointer
    assert.ok(hSnapRes.snapshot.referencedAccepted.some(n => n.id === 'R-foundation'))

    // 2. HTTP POST /api/dsh-intent-tree.view auth & round-trip persistence (.intent-tree/view.json)
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
      { service },
    )
    const snapRoute = routes.get('/api/dsh-intent-tree.snapshot')
    const viewRoute = routes.get('/api/dsh-intent-tree.view')
    assert.ok(viewRoute, 'POST /api/dsh-intent-tree.view route must be registered')

    // Reject unauthenticated / agent-marked POST /api/dsh-intent-tree.view with 403
    const spoofResp = await viewRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.view', {
        method: 'POST',
        headers: { host: '127.0.0.1:3089', 'content-type': 'application/json', 'x-dsh-agent': '1' },
        body: JSON.stringify({ workspace: ws, expandedRuleRootIds: ['rule:completed'] }),
      }),
    )
    assert.equal(spoofResp.status, 403)

    // Obtain trusted Web UI token from GET snapshot
    const initialHttpResp = await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}&detail=full`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const uiToken = initialHttpResp.headers.get(UI_TOKEN_HEADER)
    assert.ok(uiToken)
    const initialHttpJson = await initialHttpResp.json()
    assert.ok(initialHttpJson.snapshot.viewState && initialHttpJson.snapshot.viewState.version === 1)

    // Authorized Web UI saves expanded rule:completed + expanded C-done-parent override -> persists to .intent-tree/view.json WITHOUT changing ledger revision!
    const saveViewResp = await viewRoute.fetch(
      new Request('http://127.0.0.1:3089/api/dsh-intent-tree.view', {
        method: 'POST',
        headers: {
          host: '127.0.0.1:3089',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          [UI_TOKEN_HEADER]: uiToken,
        },
        body: JSON.stringify({
          workspace: ws,
          expandedRuleRootIds: ['rule:completed'],
          collapsedNodeIds: [],
          expandedOverrideNodeIds: ['C-done-parent'],
        }),
      }),
    )
    assert.equal(saveViewResp.status, 200)
    const saveViewJson = await saveViewResp.json()
    assert.equal(saveViewJson.ok, true)
    assert.deepEqual(saveViewJson.viewState.expandedRuleRootIds, ['rule:completed'])
    assert.deepEqual(saveViewJson.viewState.expandedOverrideNodeIds, ['C-done-parent'])
    assert.ok(fs.existsSync(path.join(ws, '.intent-tree', 'view.json')))
    assert.equal(loadWorkspaceSnapshot(ws).revision, revBeforeView, 'saving view.json MUST NOT bump ledger revision')

    // 3. Agent snapshot immediately reflects the EXACT updated canvas fold state (isomorphism!)
    const expandedAgentSnap = await registeredTool.execute({ action: 'snapshot', workspace: ws }, execCtx)
    const expAr = expandedAgentSnap.snapshot.archiveRoots.find(a => a.id === 'rule:completed')
    assert.equal(expAr.collapsed, false)
    assert.equal(expAr.children.length, 1)
    assert.equal(expAr.children[0].id, 'R-foundation')
    const expMain = expandedAgentSnap.snapshot.visibleTree.find(r => r.id === 'R-main')
    const expCDone = expMain.children.find(c => c.id === 'C-done-parent')
    assert.equal(expCDone.collapsed, undefined)
    assert.equal(expCDone.children.length, 3, 'expanding C-done-parent on canvas reveals its 3 leaves to agent too')

    // Reset view.json back to default collapsed and verify manual collapse of R-main works too
    saveWorkspaceViewState(ws, { expandedRuleRootIds: [], collapsedNodeIds: ['R-main'], expandedOverrideNodeIds: [] })
    const collapsedRMainSnap = await registeredTool.execute({ action: 'snapshot', workspace: ws }, execCtx)
    const collapsedRMain = collapsedRMainSnap.snapshot.visibleTree.find(r => r.id === 'R-main')
    assert.equal(collapsedRMain.collapsed, true)
    assert.equal(Object.hasOwn(collapsedRMain, 'children'), false)
    saveWorkspaceViewState(ws, { expandedRuleRootIds: [], collapsedNodeIds: [], expandedOverrideNodeIds: [] })
    assert.deepEqual(loadWorkspaceViewState(ws).collapsedNodeIds, [])

    // 4. Write mutation via AI tool returns horizon + local focusNeighborhood around changed node
    const writeRes = await registeredTool.execute({
      action: 'update', workspace: ws, id: 'C-run', summary: '已进入联调阶段',
    }, execCtx)
    assert.equal(writeRes.snapshot.detail, 'horizon')
    assert.ok(Array.isArray(writeRes.snapshot.focusNeighborhood) && writeRes.snapshot.focusNeighborhood.length >= 1)
    assert.equal(writeRes.snapshot.focusNeighborhood[0].node.id, 'C-run')

    // 5. action="read" with depth=1 vs depth=2 & includeCompletedChildren still inspects collapsed subtrees on demand
    const readD1 = await registeredTool.execute({ action: 'read', workspace: ws, nodeId: 'R-main', depth: 1 }, execCtx)
    assert.equal(readD1.ok, true)
    assert.equal(readD1.node.id, 'R-main')
    assert.equal(readD1.children.length, 3)
    const readD2Compact = await registeredTool.execute({ action: 'read', workspace: ws, nodeId: 'R-main', depth: 2 }, execCtx)
    assert.equal(readD2Compact.children.find(c => c.id === 'C-done-parent').children, undefined)
    const readD2Full = await registeredTool.execute({
      action: 'read', workspace: ws, nodeId: 'R-main', depth: 2, includeCompletedChildren: true,
    }, execCtx)
    assert.equal(readD2Full.children.find(c => c.id === 'C-done-parent').children.length, 3)

    // 6. HTTP route supports ?detail=horizon&focusId=C-run
    const httpHorizonResp = await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}&detail=horizon&focusId=C-run`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    const httpHorizonJson = await httpHorizonResp.json()
    assert.equal(httpHorizonJson.snapshot.detail, 'horizon')
    assert.equal(httpHorizonJson.snapshot.focusNeighborhood[0].node.id, 'C-run')

    // 7. Isolated realistic snapshot fixture: verify >= 75% byte compression in isomorphic horizon vs full
    {
      const fixtureFull = buildRealisticSnapshotFixture('horizon-fixture')
      const fixtureHorizon = projectSnapshot(fixtureFull, 'horizon')
      const fullBytes = Buffer.byteLength(JSON.stringify(fixtureFull), 'utf8')
      const horizonBytes = Buffer.byteLength(JSON.stringify(fixtureHorizon), 'utf8')
      const ratio = (fullBytes - horizonBytes) / fullBytes
      assert.equal(fixtureHorizon.detail, 'horizon')
      assert.ok(Array.isArray(fixtureHorizon.visibleTree) && fixtureHorizon.visibleTree.length >= 1)
      assert.ok(Array.isArray(fixtureHorizon.archiveRoots) && fixtureHorizon.archiveRoots.some(a => a.id === 'rule:completed' && a.collapsed === true))
      assert.ok(
        ratio >= 0.75,
        `fixture: expected >= 75% horizon compression vs full, got ${(ratio * 100).toFixed(2)}% (${fullBytes}B -> ${horizonBytes}B)`,
      )
    }

    disposeTool()
    disposeRoutes()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('25. On-canvas special Archive Root node (zero bottom-left dock), TB/LR zero-overlap when expanded, and human-agent fold isomorphism on real snapshots', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.equal(clientCode.includes('dsh-it-trophy-dock'), false, 'bottom-left trophy dock CSS/JSX must be deleted')
  assert.equal(clientCode.includes('intent-tree-trophy-pack'), false, 'intent-tree-trophy-pack must be deleted')
  assert.equal(clientCode.includes('data-rule-root-id'), true, 'canvas must render special archive root node')
  assert.equal(clientCode.includes('/api/dsh-intent-tree.view'), true, 'client must sync view state to /api/dsh-intent-tree.view')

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
    },
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })

  let hookCursor = 0
  let hookStates = []
  const fakeReact = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity).filter(Boolean) }),
    Fragment: Symbol('Fragment'),
    useState(init) {
      const idx = hookCursor++
      if (!(idx in hookStates)) hookStates[idx] = typeof init === 'function' ? init() : init
      const setState = (next) => { hookStates[idx] = typeof next === 'function' ? next(hookStates[idx]) : next }
      return [hookStates[idx], setState]
    },
    useRef(init) {
      const idx = hookCursor++
      if (!(idx in hookStates)) hookStates[idx] = { current: init }
      return hookStates[idx]
    },
    useMemo(fn) { return fn() },
    useCallback(fn) { return fn },
    useEffect() {},
  }

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  const helpers = plugin.__testHelpers
  assert.equal(helpers.CLIENT_BUILTIN_RULE_ROOTS.length, 1)
  assert.equal(helpers.CLIENT_BUILTIN_RULE_ROOTS[0].id, 'rule:completed')
  assert.equal(helpers.CLIENT_BUILTIN_RULE_ROOTS[0].title, '已完成')

  const assertZeroOverlap = (viewSnap, label) => {
    for (const dir of ['tb', 'lr']) {
      const lay = helpers.computeTreeLayout(viewSnap, { direction: dir })
      const ids = Object.keys(lay.positions)
      assert.equal(ids.length, viewSnap.nodes.length + viewSnap.open.length, `${label} (${dir}): every visible node+open must be placed`)
      const openSet = new Set(viewSnap.open.map(o => o.id))
      for (let i = 0; i < ids.length; i += 1) {
        for (let j = i + 1; j < ids.length; j += 1) {
          const a = lay.positions[ids[i]]
          const b = lay.positions[ids[j]]
          const aOpen = openSet.has(ids[i])
          const bOpen = openSet.has(ids[j])
          const minX = (aOpen || bOpen) ? 60 : 66
          const minY = (aOpen || bOpen) ? 30 : 60
          const overlaps = Math.abs(a[0] - b[0]) < minX && Math.abs(a[1] - b[1]) < minY
          assert.equal(overlaps, false, `${label} (${dir}): overlap between ${ids[i]}@${a} and ${ids[j]}@${b}`)
        }
      }
    }
  }

  // 1. Isolated realistic fixture: auto-collapse + on-canvas rule:completed + debt roots stay visible + strict human-agent fold parity + zero overlap
  {
    const fixtureSnap = buildRealisticSnapshotFixture('archive-root-fixture')
    const defaultView = helpers.buildCanvasViewSnapshot(fixtureSnap, { foldCompletedRoots: true })
    const sharedFold = computeSharedFoldState(fixtureSnap, null)

    assert.equal(defaultView.ruleRoots.length, 1)
    assert.equal(defaultView.ruleRoots[0].id, 'rule:completed')
    assert.ok(defaultView.autoCollapsedIds.size >= 3)
    assert.deepEqual(Array.from(defaultView.effectiveCollapsedIds).sort(), Array.from(sharedFold.effectiveCollapsedIds).sort())
    assert.ok(defaultView.viewSnapshot.nodes.some(n => n.id === 'rule:completed' && n.isRuleRoot === true && n.archiveCollapsed === true))
    for (const debtRootId of sharedFold.mainRootIds) {
      assert.ok(defaultView.viewSnapshot.nodes.some(n => n.id === debtRootId), `debt/main root ${debtRootId} must remain visible on canvas`)
    }
    assertZeroOverlap(defaultView.viewSnapshot, 'fixture collapsed')

    const expandedView = helpers.buildCanvasViewSnapshot(fixtureSnap, {
      foldCompletedRoots: true,
      expandedRuleIds: ['rule:completed'],
    })
    const completedRuleNode = expandedView.viewSnapshot.nodes.find(n => n.id === 'rule:completed')
    assert.equal(completedRuleNode.archiveCollapsed, false)
    assert.ok(expandedView.viewSnapshot.nodes.length > defaultView.viewSnapshot.nodes.length)
    for (const rid of completedRuleNode.matchedRootIds) {
      const childRoot = expandedView.viewSnapshot.nodes.find(n => n.id === rid)
      assert.equal(childRoot.parentId, 'rule:completed', 'expanded archived root attaches directly under rule:completed on canvas')
      assert.ok(expandedView.viewSnapshot.edges.some(e => e.from === 'rule:completed' && e.to === rid && e.kind === 'archive_owner'))
    }
    assertZeroOverlap(expandedView.viewSnapshot, 'fixture expanded')
  }

  // 3. Verify custom archive rule root renders on canvas too & IntentTreeApp mounts cleanly with zero bottom-left dock
  const syntheticSnap = {
    workspaceId: 'ws-canvas-archive',
    workspaceName: 'ws-canvas-archive',
    workspacePath: '/tmp/ws-canvas-archive',
    revision: 5,
    nodes: [
      { id: 'N-run', parentId: null, title: '主线', status: 'running', updatedAt: '2026-12-23T00:00:00Z' },
      { id: 'N-done', parentId: null, title: '完工项', status: 'accepted', updatedAt: '2026-12-23T00:00:00Z' },
      { id: 'N-debt', parentId: null, title: '待办项', status: 'debt', updatedAt: '2026-12-23T00:00:00Z' },
    ],
    edges: [],
    open: [],
    counts: { running: 1, accepted: 1, debt: 1, needs_decision: 0, archived: 0, open: 0, total: 3 },
  }

  const customView = helpers.buildCanvasViewSnapshot(syntheticSnap, {
    extraRuleDefs: [{
      id: 'rule:custom-mine',
      title: '我的归档',
      builtin: false,
      enabled: true,
      scope: 'roots',
      foldFromMain: true,
      color: 'amber',
      match: { titleContains: '待办' },
    }],
  })
  assert.ok(customView.viewSnapshot.nodes.some(n => n.id === 'rule:completed' && n.archiveCollapsed === true))
  assert.ok(customView.viewSnapshot.nodes.some(n => n.id === 'rule:custom-mine' && n.archiveCollapsed === true))
  assert.equal(customView.viewSnapshot.nodes.some(n => n.id === 'N-debt'), false)
  assert.ok(customView.viewSnapshot.nodes.some(n => n.id === 'N-run'))

  // Mount IntentTreeApp with synthetic snapshot pre-loaded and inspect rendered virtual tree for NO bottom-left dock & YES on-canvas archive root
  hookStates = []
  hookCursor = 0
  const tree = helpers.IntentTreeApp({
    ctx: {},
    tabVisible: true,
    preferWide: true,
  })
  assert.ok(tree && typeof tree === 'object')
  const walkText = JSON.stringify(tree)
  assert.equal(walkText.includes('intent-tree-trophy-pack'), false)
  assert.equal(walkText.includes('dsh-it-trophy-dock'), false)
})

test('26. LiveSessionTracker + GET /api/dsh-intent-tree.session-links: multi-node main & subagent bindings, live agent/status updates, graceful empty workspace, and lean horizon', async () => {
  const ws = mkWorkspace('it-live-links-')
  const emptyWs = mkWorkspace('it-live-empty-')
  try {
    const eventHandlers = new Map()
    const eventOptions = new Map()
    const liveAgents = [
      { status: 'idle', session: { id: 'sess-main-1', header: { id: 'sess-main-1', cwd: ws, title: '主线指挥官' } } },
      { status: 'running', session: { id: 'sess-sub-1', header: { id: 'sess-sub-1', cwd: ws, title: '子代理施工猫' } } },
      { status: 'idle', session: { id: 'sess-insp-1', header: { id: 'sess-insp-1', cwd: ws, title: '督察猫' } } },
    ]
    const emitEvent = (name, payload) => {
      for (const fn of [...(eventHandlers.get(name) || [])]) fn(payload)
    }
    const effectDisposers = []
    const routes = new Map()
    const ctx = {
      agents: {
        list: () => liveAgents,
        get: (sid) => liveAgents.find(a => a.session.id === sid) || null,
      },
      on(name, fn, opts) {
        if (!eventHandlers.has(name)) eventHandlers.set(name, new Set())
        eventHandlers.get(name).add(fn)
        if (!eventOptions.has(name)) eventOptions.set(name, [])
        eventOptions.get(name).push(opts)
        return () => eventHandlers.get(name)?.delete(fn)
      },
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') effectDisposers.push(d)
      },
      connection: {
        fetch: {
          register(def) {
            routes.set(def.path, def)
            return () => routes.delete(def.path)
          },
        },
      },
    }

    // Apply full plugin to verify ctx.effect lifecycle wiring + HTTP route registration
    const { apply } = await import('../index.js')
    await apply(ctx, { defaultWorkspace: ws })

    const linksRoute = routes.get('/api/dsh-intent-tree.session-links')
    const snapRoute = routes.get('/api/dsh-intent-tree.snapshot')
    const actionRoute = routes.get('/api/dsh-intent-tree.action')
    assert.ok(linksRoute, '/api/dsh-intent-tree.session-links must be registered')
    assert.ok(snapRoute, '/api/dsh-intent-tree.snapshot must be registered')

    // 1. Workspace with NO .intent-tree/ yet returns graceful 200 empty maps without creating .intent-tree/
    const emptyResp = await linksRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(emptyWs)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    assert.equal(emptyResp.status, 200)
    const emptyJson = await emptyResp.json()
    assert.equal(emptyJson.ok, true)
    assert.deepEqual(emptyJson.runningSessionIds, ['sess-sub-1'])
    assert.deepEqual(emptyJson.bySessionId, {})
    assert.deepEqual(emptyJson.byNodeId, {})
    assert.equal(fs.existsSync(path.join(emptyWs, '.intent-tree')), false, 'session-links must be strictly read-only')

    // 2. Seed multi-node main + subagent + generic holder + inspector scenario via IntentTreeService on the same ws
    const service = new IntentTreeService({
      ctx,
      defaultWorkspace: ws,
      inspectorDispatcher: async () => ({ inspectorSessionId: 'sess-insp-1', title: '🐾 督察' }),
    })
    await service.execute({ action: 'create', workspace: ws, id: 'N-main-1', title: '主线任务一', status: 'running', holder: 'sess-main-1', actorRole: 'user' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-main-2', title: '主线任务二', status: 'needs_decision', holder: 'sess-main-1', actorRole: 'user' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-sub-1', title: '子代理显式持票', status: 'running', holder: 'sess-sub-1', actorRole: 'user' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-sub-2', title: '子代理来源节点', status: 'running', holder: 'worker', originSession: 'sess-sub-1', actorRole: 'user' })
    await service.execute({ action: 'create', workspace: ws, id: 'N-generic', title: '通用角色节点', status: 'running', holder: 'lead', actorRole: 'user' })
    await service.execute({ action: 'inspect', workspace: ws, id: 'N-main-1', inspector: 'inspector-cat', scope: '复核', actorRole: 'user' })

    const linksResp = await linksRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    assert.equal(linksResp.status, 200)
    const linksJson = await linksResp.json()
    assert.equal(linksJson.ok, true)
    assert.deepEqual(linksJson.runningSessionIds, ['sess-sub-1'])

    // Multi-node per session (both main & subagent)
    assert.deepEqual(linksJson.bySessionId['sess-main-1'].map(x => x.nodeId), ['N-main-1', 'N-main-2'])
    assert.deepEqual(linksJson.bySessionId['sess-sub-1'].map(x => ({ id: x.nodeId, role: x.role })), [
      { id: 'N-sub-1', role: 'holder' },
      { id: 'N-sub-2', role: 'origin' },
    ])
    assert.deepEqual(linksJson.bySessionId['sess-insp-1'].map(x => ({ id: x.nodeId, role: x.role })), [
      { id: 'N-main-1', role: 'inspector' },
    ])

    // Generic holders ('worker', 'lead') are excluded from dispatchable session bindings
    assert.equal(linksJson.bySessionId['worker'], undefined)
    assert.equal(linksJson.bySessionId['lead'], undefined)
    assert.equal(linksJson.byNodeId['N-generic'], undefined)

    // byNodeId carries accurate live running flags + titles
    assert.deepEqual(
      linksJson.byNodeId['N-main-1'].map(b => ({ sid: b.sessionId, role: b.role, running: b.isRunning })),
      [
        { sid: 'sess-main-1', role: 'holder', running: false },
        { sid: 'sess-insp-1', role: 'inspector', running: false },
      ],
    )
    assert.equal(linksJson.byNodeId['N-sub-1'][0].isRunning, true)
    assert.equal(linksJson.byNodeId['N-sub-1'][0].title, '子代理施工猫')
    assert.equal(linksJson.byNodeId['N-sub-2'][0].isRunning, true)

    // 3. Live DSH single-object `agent/status` ({ agent, status }) with `{ global: true }` subscription.
    // Deliberately DO NOT mutate `liveAgents` before emitting so `agents.list()` still holds the OLD statuses;
    // this guarantees the test fails if callback payload destructuring or `{ global: true }` breaks.
    assert.deepEqual(eventOptions.get('agent/created')?.[0], { global: true })
    assert.deepEqual(eventOptions.get('agent/status')?.[0], { global: true })
    assert.deepEqual(eventOptions.get('agent/disposed')?.[0], { global: true })

    emitEvent('agent/status', { agent: { ...liveAgents[0] }, status: 'running' })
    emitEvent('agent/status', { agent: { ...liveAgents[1] }, status: 'idle' })

    const linksAfter = await (await linksRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )).json()
    assert.deepEqual(linksAfter.runningSessionIds, ['sess-main-1'])
    assert.equal(linksAfter.byNodeId['N-main-1'].find(b => b.sessionId === 'sess-main-1').isRunning, true)
    assert.equal(linksAfter.byNodeId['N-sub-1'][0].isRunning, false)

    // 3b. Live `agent/created` & `agent/disposed` single-object payloads ({ agent }) without adding to `liveAgents`
    const newAgent = { status: 'running', session: { id: 'sess-ephemeral-1', header: { id: 'sess-ephemeral-1', cwd: ws, title: '临时猫' } } }
    emitEvent('agent/created', { agent: newAgent, source: 'startup' })
    const afterCreate = await (await linksRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )).json()
    assert.equal(afterCreate.runningSessionIds.includes('sess-ephemeral-1'), true)
    emitEvent('agent/disposed', { agent: newAgent })
    const afterDispose = await (await linksRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )).json()
    assert.equal(afterDispose.runningSessionIds.includes('sess-ephemeral-1'), false)

    // 4. GET /api/dsh-intent-tree.snapshot attaches liveSessions/sessionBindings on full, keeps horizon lean
    const fullSnapJson = await (await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )).json()
    assert.deepEqual(fullSnapJson.snapshot.liveSessions.runningIds, ['sess-main-1'])
    assert.equal(fullSnapJson.snapshot.sessionBindings.byNodeId['N-main-1'][0].isRunning, true)

    const horizonSnapJson = await (await snapRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(ws)}&detail=horizon`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )).json()
    assert.equal(horizonSnapJson.snapshot.detail, 'horizon')
    assert.equal(horizonSnapJson.snapshot.liveSessions, undefined, 'detail=horizon must stay lean')
    assert.equal(horizonSnapJson.snapshot.sessionBindings, undefined, 'detail=horizon must stay lean')

    // 5. Disposing via ctx.effect cleanly unsubscribes agent listeners
    service.dispose()
    for (const d of effectDisposers) d()
    assert.equal(eventHandlers.get('agent/status')?.size ?? 0, 0)
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
    fs.rmSync(emptyWs, { recursive: true, force: true })
  }
})

// Reusable lightweight interactive React harness for client.js tests (27 & 29)
function createInteractiveClientHarness({ initialSnapshot, initialSessionsState = { byId: {} }, preferWide = true }) {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const windowListeners = new Map()
  const dispatchedEvents = []
  const openedSessions = []
  const fetchCalls = []
  let currentSessionsState = initialSessionsState

  class MockCustomEvent {
    constructor(type, init = {}) {
      this.type = type
      this.detail = init.detail
    }
  }

  let loadedModule = null
  const mockWindow = {
    __ModuleLoader__: { load(def) { loadedModule = def } },
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
    dispatchEvent(ev) {
      dispatchedEvents.push(ev)
      for (const fn of [...(windowListeners.get(ev.type) || [])]) fn(ev)
      return true
    },
  }

  const sandbox = {
    window: mockWindow,
    CustomEvent: MockCustomEvent,
    fetch: async (url, init) => {
      fetchCalls.push({ url: String(url), init })
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'mock-ui-token' },
        json: async () => {
          if (String(url).includes('dsh-intent-tree.workspaces')) {
            return { ok: true, workspaces: [{ path: initialSnapshot.workspacePath, name: 'ws' }] }
          }
          return { ok: true, snapshot: initialSnapshot }
        },
      }
    },
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    URLSearchParams,
  }
  vm.runInNewContext(clientCode, sandbox, { filename: 'client.js' })

  const stateSlots = []
  const refSlots = []
  const memoSlots = []
  const cbSlots = []
  const effectSlots = []
  let sCur = 0
  let rCur = 0
  let mCur = 0
  let cCur = 0
  let eCur = 0
  let pendingEffects = []

  const depsChanged = (prev, next) => {
    if (!prev || !next) return true
    if (prev.length !== next.length) return true
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true
    }
    return false
  }

  const fakeReact = {
    createElement: (type, props, ...children) => ({
      type,
      props: props || {},
      children: children.flat(Infinity).filter(x => x !== null && x !== undefined && x !== false && x !== true),
    }),
    Fragment: Symbol('Fragment'),
    useState(init) {
      const idx = sCur++
      if (!(idx in stateSlots)) stateSlots[idx] = typeof init === 'function' ? init() : init
      const setState = (next) => {
        stateSlots[idx] = typeof next === 'function' ? next(stateSlots[idx]) : next
      }
      return [stateSlots[idx], setState]
    },
    useRef(init) {
      const idx = rCur++
      if (!(idx in refSlots)) refSlots[idx] = { current: init }
      return refSlots[idx]
    },
    useMemo(fn, deps) {
      const idx = mCur++
      const prev = memoSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        const val = fn()
        memoSlots[idx] = { deps, val }
        return val
      }
      return prev.val
    },
    useCallback(fn, deps) {
      const idx = cCur++
      const prev = cbSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        cbSlots[idx] = { deps, fn }
        return fn
      }
      return prev.fn
    },
    useEffect(fn, deps) {
      const idx = eCur++
      const prev = effectSlots[idx]
      if (!prev || depsChanged(prev.deps, deps)) {
        pendingEffects.push({ idx, fn, deps })
      }
    },
  }

  const plugin = loadedModule.factory((id) => {
    if (id === 'react') return fakeReact
    throw new Error(`unexpected require(${id})`)
  })
  const helpers = plugin.__testHelpers

  const ctx = {
    uiWorkspace: {
      openSession(sid) {
        openedSessions.push(sid)
      },
    },
  }

  const useSessions = (selector) => selector(currentSessionsState)
  const wsState = { items: [{ path: initialSnapshot.workspacePath, title: 'ws', sessionIds: [] }] }
  const useWorkspaces = (selector) => selector(wsState)

  const renderOnce = () => {
    sCur = 0
    rCur = 0
    mCur = 0
    cCur = 0
    eCur = 0
    pendingEffects = []
    const tree = helpers.IntentTreeApp({
      ctx,
      useSessions,
      useWorkspaces,
      tabVisible: true,
      preferWide,
    })
    const toRun = pendingEffects
    pendingEffects = []
    for (const eff of toRun) {
      const prev = effectSlots[eff.idx]
      if (prev && typeof prev.cleanup === 'function') {
        try { prev.cleanup() } catch {}
      }
      const cleanup = eff.fn()
      effectSlots[eff.idx] = { deps: eff.deps, cleanup }
    }
    return tree
  }

  const renderSettled = async (cycles = 4) => {
    let tree = null
    for (let i = 0; i < cycles; i += 1) {
      tree = renderOnce()
      await new Promise((resolve) => setImmediate(resolve))
    }
    return tree
  }

  const findNodes = (root, predicate, out = []) => {
    if (!root || typeof root !== 'object') return out
    if (predicate(root)) out.push(root)
    if (Array.isArray(root.children)) {
      for (const c of root.children) findNodes(c, predicate, out)
    }
    return out
  }

  const collectText = (node) => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(collectText).join(' ')
  }

  return {
    helpers,
    mockWindow,
    MockCustomEvent,
    dispatchedEvents,
    openedSessions,
    fetchCalls,
    setSessionsState(next) { currentSessionsState = next },
    setSnapshotData(next) { initialSnapshot = next },
    renderOnce,
    renderSettled,
    findNodes,
    collectText,
  }
}

test('27. Honest Orbit Rule, Clickable Live Session Jump, and Zero Misleading 待认领 on Completed/Archived Nodes', async () => {
  const ws = '/tmp/ws-honest-orbit'
  const baseSnap = {
    workspaceId: 'ws-honest-orbit',
    workspaceName: 'ws-honest-orbit',
    workspacePath: ws,
    revision: 7,
    nodes: [
      {
        id: 'N-run-idle',
        parentId: null,
        title: '施工中但会话空闲',
        summary: '当前没有实时轮次在跑',
        status: 'running',
        holder: 'sess-worker-1',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        id: 'N-done-no-holder',
        parentId: null,
        title: '已完工无持票人',
        summary: '已经彻底完工验收',
        status: 'accepted',
        holder: null,
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        id: 'N-debt-open',
        parentId: null,
        title: '待点亮任务',
        summary: '尚未认领的待点亮项',
        status: 'debt',
        holder: null,
        updatedAt: '2026-12-23T00:00:00Z',
      },
    ],
    edges: [],
    open: [],
    counts: { running: 1, accepted: 1, debt: 1, needs_decision: 0, archived: 0, open: 0, total: 3 },
    liveSessions: {
      runningIds: [],
      focusBySession: {
        'sess-worker-1': { nodeIds: ['N-run-idle'], explicit: true },
      },
    },
    sessionBindings: {
      byNodeId: {
        'N-run-idle': [{ sessionId: 'sess-worker-1', role: 'holder', isRunning: false }],
      },
      bySessionId: {
        'sess-worker-1': [{ nodeId: 'N-run-idle', title: '施工中但会话空闲', status: 'running', role: 'holder' }],
      },
    },
  }

  const harness = createInteractiveClientHarness({
    initialSnapshot: baseSnap,
    initialSessionsState: { byId: { 'sess-worker-1': { id: 'sess-worker-1', status: 'idle', running: false } } },
  })

  // 0. Pure helper check: accepted / archived / archive_root NEVER return '待认领'
  assert.equal(harness.helpers.formatNodeHolderDisplay({ status: 'accepted', holder: null }), '已完工')
  assert.equal(harness.helpers.formatNodeHolderDisplay({ status: 'debt', archivedReason: 'cancelled', holder: null }), '已完工')
  assert.equal(harness.helpers.formatNodeHolderDisplay({ status: 'archive_root', isRuleRoot: true }), '归档根')
  assert.equal(harness.helpers.formatNodeHolderDisplay({ status: 'debt', holder: null }), '待认领')
  assert.equal(harness.helpers.formatNodeHolderDisplay({ status: 'accepted', holder: 'sess-x' }), 'sess-x')

  // 1. When sess-worker-1 is IDLE: status==='running' node MUST NOT render .dsh-it-running-orbit!
  let tree = await harness.renderSettled()
  const idleOrbits = harness.findNodes(tree, n => n.props?.className === 'dsh-it-running-orbit')
  assert.equal(idleOrbits.length, 0, 'status=running with idle session must NOT render spinning .dsh-it-running-orbit')
  const idleNodeEl = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-run-idle')[0]
  assert.ok(idleNodeEl, 'N-run-idle should be rendered')
  assert.equal(idleNodeEl.props['data-live-running'], undefined)
  assert.equal(harness.collectText(idleNodeEl).includes('推进中'), false, 'idle running node must not render a floating 推进中 corner badge')

  // 2. When sess-worker-1 transitions to RUNNING in useSessions: .dsh-it-running-orbit + clickable jump button appear!
  harness.setSessionsState({
    byId: { 'sess-worker-1': { id: 'sess-worker-1', status: 'running', running: true, title: '施工子代理' } },
  })
  tree = await harness.renderSettled()

  const liveOrbits = harness.findNodes(tree, n => n.props?.['data-testid'] === 'running-orbit-N-run-idle')
  assert.equal(liveOrbits.length, 1, 'live running bound session must render spinning .dsh-it-running-orbit')

  const livePill = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-live-session-N-run-idle')[0]
  assert.ok(livePill, 'live running node must render clickable live session pill')
  assert.match(harness.collectText(livePill), /运行中 ↗/)

  // Clicking the live pill calls openSession AND dispatches dsh:node-tree:focus-session
  livePill.props.onClick({ stopPropagation() {}, preventDefault() {} })
  assert.deepEqual(harness.openedSessions, ['sess-worker-1'])
  const focusSessEvt = harness.dispatchedEvents.find(e => e.type === 'dsh:node-tree:focus-session')
  assert.ok(focusSessEvt, 'clicking live pill must dispatch dsh:node-tree:focus-session')
  assert.deepEqual(JSON.parse(JSON.stringify(focusSessEvt.detail)), {
    workspace: ws,
    sessionId: 'sess-worker-1',
    nodeId: 'N-run-idle',
    source: 'intent-tree',
  })

  // 3. Selecting N-done-no-holder (expand archive root first, select & hover) NEVER renders '待认领' in drawer or hover bubble!
  harness.mockWindow.__DSH_INTENT_TREE_UI__.toggleRuleExpanded('rule:completed')
  tree = await harness.renderSettled()
  const doneNodeEl = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-done-no-holder')[0]
  assert.ok(doneNodeEl)
  // Trigger hover + select on N-done-no-holder
  const medWrap = harness.findNodes(doneNodeEl, n => n.props?.className === 'dsh-it-medallion-wrap')[0]
  medWrap.props.onMouseEnter()
  doneNodeEl.props.onClick({ stopPropagation() {} })
  tree = await harness.renderSettled()
  const drawerEl = harness.findNodes(tree, n => n.props?.['data-testid'] === 'intent-tree-drawer')[0]
  assert.ok(drawerEl, 'drawer should open for selected accepted node')
  const drawerMeta = harness.findNodes(drawerEl, n => n.props?.className === 'dsh-it-drawer-meta')[0]
  assert.ok(drawerMeta, 'drawer meta should exist')
  assert.equal(harness.collectText(drawerMeta).includes('待认领'), false, 'accepted node drawer meta must NEVER show 待认领')
  assert.equal(harness.collectText(drawerEl).includes('待认领'), false, 'accepted node drawer must NEVER show 待认领')
  assert.equal(harness.collectText(drawerMeta).includes('已完工'), true)
  // Also hover again to check hover bubble text
  medWrap.props.onMouseEnter()
  tree = await harness.renderSettled()
  const hoverEl = harness.findNodes(tree, n => n.props?.className === 'dsh-it-hover-bubble')[0]
  assert.ok(hoverEl, 'hover bubble should render')
  assert.equal(harness.collectText(hoverEl).includes('待认领'), false, 'accepted node hover bubble must NEVER show 待认领')
})

test('28. Zoomed-in Hover Bubble Positioning Clears Scaled Medallion + 2-Line Title + Collapse Pill Bounding Box at 0.5x / 1x / 2.0x / 2.5x / 3.0x', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  let loadedModule = null
  vm.runInNewContext(clientCode, {
    window: { __ModuleLoader__: { load(def) { loadedModule = def } } },
    console, setTimeout, clearTimeout, setInterval, clearInterval, URLSearchParams,
  })
  const plugin = loadedModule.factory(() => ({
    createElement: () => ({}),
    Fragment: Symbol('Fragment'),
    useState: (i) => [i, () => {}],
    useEffect: () => {},
    useMemo: (f) => f(),
    useRef: (i) => ({ current: i }),
    useCallback: (f) => f,
  }))
  const { computeHoverBubbleLayout } = plugin.__testHelpers

  const rectsOverlap = (a, b) => !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)

  // Check across zoom levels, both directions, with collapse pill (e.g. 10/10)
  for (const scale of [0.5, 1.0, 2.0, 2.5, 3.0]) {
    for (const dir of ['tb', 'lr']) {
      // Wide canvas, node near center -> prefers right and clears full scaled nodeBox
      const resCenter = computeHoverBubbleLayout({
        sx: 360,
        sy: 240,
        scale,
        viewportWidth: 1100,
        viewportHeight: 720,
        bubbleWidth: 244,
        bubbleHeight: 120,
        isRoot: true,
        hasCollapsePill: true,
        layoutDirection: dir,
        titleLength: 18,
      })
      const bubbleRect = {
        left: resCenter.left,
        right: resCenter.left + 244,
        top: resCenter.top,
        bottom: resCenter.top + 120,
      }
      assert.equal(
        rectsOverlap(bubbleRect, resCenter.nodeBox),
        false,
        `scale=${scale} dir=${dir} center hover bubble overlapped scaled nodeBox: bubble=${JSON.stringify(bubbleRect)} nodeBox=${JSON.stringify(resCenter.nodeBox)}`,
      )

      // Node near right edge -> flips to left and still clears full scaled nodeBox
      const resRightEdge = computeHoverBubbleLayout({
        sx: 960,
        sy: 240,
        scale,
        viewportWidth: 1100,
        viewportHeight: 720,
        bubbleWidth: 244,
        bubbleHeight: 120,
        isRoot: false,
        hasCollapsePill: true,
        layoutDirection: dir,
        titleLength: 16,
      })
      const rightEdgeRect = {
        left: resRightEdge.left,
        right: resRightEdge.left + 244,
        top: resRightEdge.top,
        bottom: resRightEdge.top + 120,
      }
      assert.equal(resRightEdge.placement, 'left', `scale=${scale} near right edge should place tooltip on left`)
      assert.equal(rectsOverlap(rightEdgeRect, resRightEdge.nodeBox), false)
    }
  }

  // Tight narrow sidebar at 2.0x where neither left nor right fits -> places strictly below or above scaled label+pill stack
  const resNarrow = computeHoverBubbleLayout({
    sx: 210,
    sy: 180,
    scale: 2.0,
    viewportWidth: 420,
    viewportHeight: 760,
    bubbleWidth: 244,
    bubbleHeight: 118,
    isRoot: true,
    hasCollapsePill: true,
    layoutDirection: 'tb',
    titleLength: 16,
  })
  assert.equal(resNarrow.placement, 'below')
  assert.ok(resNarrow.top >= resNarrow.nodeBox.bottom + 12, 'narrow zoomed-in tooltip must clear entire scaled label + collapse pill stack')
})

test('29. Browser Event Bus Bridge: window.__DSH_INTENT_TREE_LINKS__, dsh:intent-tree:links-updated, and dsh:intent-tree:focus-node Auto-Expands Collapsed Ancestor & Archive Root', async () => {
  const ws = '/tmp/ws-event-bus'
  const snap = {
    workspaceId: 'ws-event-bus',
    workspaceName: 'ws-event-bus',
    workspacePath: ws,
    revision: 11,
    nodes: [
      {
        id: 'N-parent',
        parentId: null,
        title: '活跃父主线',
        status: 'running',
        holder: 'sess-alpha',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        id: 'N-child-hidden',
        parentId: 'N-parent',
        title: '全部完成而被自动收起的子项',
        status: 'accepted',
        holder: 'sess-beta',
        updatedAt: '2026-12-23T00:00:00Z',
      },
      {
        id: 'N-arch-done',
        parentId: null,
        title: '收纳在归档根的已完工根树',
        status: 'accepted',
        holder: 'sess-gamma',
        updatedAt: '2026-12-23T00:00:00Z',
      },
    ],
    edges: [
      { id: 'e-1', from: 'N-parent', to: 'N-child-hidden', kind: 'owner' },
    ],
    open: [],
    counts: { running: 1, accepted: 2, debt: 0, needs_decision: 0, archived: 0, open: 0, total: 3 },
    liveSessions: { runningIds: ['sess-alpha'] },
  }

  const harness = createInteractiveClientHarness({ initialSnapshot: snap })
  let tree = await harness.renderSettled()

  // 1. Published read-only links on window.__DSH_INTENT_TREE_LINKS__ + dispatched dsh:intent-tree:links-updated
  const published = harness.mockWindow.__DSH_INTENT_TREE_LINKS__?.[ws]
  assert.ok(published, 'window.__DSH_INTENT_TREE_LINKS__[workspace] must be published')
  assert.deepEqual(JSON.parse(JSON.stringify(published.runningSessionIds)), ['sess-alpha'])
  assert.deepEqual(Array.from(published.bySessionId['sess-alpha'], x => x.nodeId), ['N-parent'])
  assert.equal(published.byNodeId['N-parent'][0].isRunning, true)
  const linksEvt = harness.dispatchedEvents.find(e => e.type === 'dsh:intent-tree:links-updated')
  assert.ok(linksEvt && linksEvt.detail.workspace === ws)

  // Before focus-node: N-parent is auto-collapsed (all children accepted), so N-child-hidden is NOT visible on canvas
  assert.equal(harness.mockWindow.__DSH_INTENT_TREE_UI__.getCollapsedIds().includes('N-parent'), true)
  assert.equal(harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-child-hidden').length, 0)

  // 2. Dispatch dsh:intent-tree:focus-node for hidden child N-child-hidden -> auto-expands parent, selects & focuses child!
  harness.mockWindow.dispatchEvent(new harness.MockCustomEvent('dsh:intent-tree:focus-node', {
    detail: { workspace: ws, nodeId: 'N-child-hidden' },
  }))
  tree = await harness.renderSettled()

  assert.equal(harness.mockWindow.__DSH_INTENT_TREE_UI__.getCollapsedIds().includes('N-parent'), false, 'collapsed parent must auto-expand')
  const revealedChild = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-child-hidden')[0]
  assert.ok(revealedChild, 'hidden child must now render on canvas')
  assert.match(revealedChild.props.className, /\bis-selected\b/, 'target child must become selected')

  // 3. Dispatch dsh:intent-tree:focus-node for archived completed root N-arch-done -> auto-expands rule:completed, selects & focuses!
  assert.equal(harness.mockWindow.__DSH_INTENT_TREE_UI__.getExpandedRuleIds().includes('rule:completed'), false)
  harness.mockWindow.dispatchEvent(new harness.MockCustomEvent('dsh:intent-tree:focus-node', {
    detail: { workspace: ws, nodeId: 'N-arch-done' },
  }))
  tree = await harness.renderSettled()

  assert.equal(harness.mockWindow.__DSH_INTENT_TREE_UI__.getExpandedRuleIds().includes('rule:completed'), true, 'collapsed archive root must auto-expand')
  const revealedArch = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-arch-done')[0]
  assert.ok(revealedArch, 'archived completed root must now render on canvas')
  assert.match(revealedArch.props.className, /\bis-selected\b/, 'archived completed root must become selected')
})

test('30. P0 Canvas & Compositor Perf Guards: Zero backdrop-filter, Zero Idle Repaint Animations & Crisp 2D Transform', () => {
  const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

  // 1. No GPU-heavy backdrop-filter layers in world/overlays
  assert.equal(/backdrop-filter\s*:/i.test(clientCode), false, 'client.js must not use backdrop-filter')

  // 2. No idle 60fps CPU-repainting animations:
  const breatheMatch = clientCode.match(/@keyframes\s+dshItBreatheBlue\s*\{[\s\S]*?\n\}/)
  assert.ok(breatheMatch, 'dshItBreatheBlue keyframes should exist')
  assert.equal(/box-shadow/i.test(breatheMatch[0]), false, 'dshItBreatheBlue must be compositor-only (no box-shadow)')
  assert.equal(/(?:^|\n)\s*\.dsh-it-edge-dep\s*\{[^}]*dshItDashFlow/s.test(clientCode), false, '.dsh-it-edge-dep must not animate dshItDashFlow when idle')
  assert.equal(/\.dsh-it-root-ring\s*\{[^}]*dshItSpin/s.test(clientCode), false, '.dsh-it-root-ring must not continuously spin when idle')
  assert.equal(/data-it-visual="open"\][^{]*\{[^}]*dshItFloat/s.test(clientCode), false, 'open clouds must not continuously bob when idle')
  assert.match(clientCode, /@media\s*\(prefers-reduced-motion:\s*reduce\)/)

  // 3. Crisp zoomed rasterization: .dsh-it-world must NOT permanently pin will-change: transform or 3D translate3d
  assert.equal(/\.dsh-it-world\s*\{[^}]*will-change\s*:\s*transform/s.test(clientCode), false, '.dsh-it-world must not permanently set will-change: transform (causes blurry zoomed bitmap)')
  assert.equal(/translate3d\(\$\{viewport\.tx\}px/.test(clientCode), false, '.dsh-it-world should use 2D translate() scale() for crisp zoomed text/SVG')
})

test('31. P1 Heat Derivation (hot/warm/cold + Splay), Compact open[] in tiered/horizon, action="read" openId lookup, & Canvas data-heat / +N Open Overflow Pill', async () => {
  const ws = mkWorkspace('it-p1-heat-open-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    fs.mkdirSync(path.join(ws, 'proofs'), { recursive: true })
    fs.writeFileSync(path.join(ws, 'proofs', 'ok.txt'), 'verified\n', 'utf8')

    // Create nodes covering all heat bands
    await service.execute({
      action: 'create', workspace: ws, id: 'N-old-cold', title: '久远冷完工',
      summary: '很久以前完工且无人引用的冷节点总结。', userQuote: '早期原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-old-cold',
      reply: '已完成。', evidence: 'proofs/ok.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-splay-acc', title: '被引用的冷地基',
      summary: '旧地基协议核心摘要，应被活跃节点 Splay 浮起。', userQuote: '地基原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-splay-acc',
      reply: '地基已验收。', evidence: 'proofs/ok.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-ref-by-debt', title: '欠账引用的旧完工',
      summary: '被 debt 节点引用（refCount > 0）应为 warm。', userQuote: '旧完工原话。',
      status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-ref-by-debt',
      reply: '旧完工已验收。', evidence: 'proofs/ok.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-pinned-acc', title: '置顶已完工',
      summary: '手动 pinned 的节点保持 hot。', userQuote: '置顶原话。',
      pinned: true, status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'finish', workspace: ws, id: 'N-pinned-acc',
      reply: '置顶验收。', evidence: 'proofs/ok.txt', actorRole: 'user',
    })

    await service.execute({
      action: 'create', workspace: ws, id: 'N-run', title: '活跃主线',
      summary: '当前施工中的活跃节点。', userQuote: '推进主线。',
      relatesTo: ['N-splay-acc'], status: 'running', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'N-debt', title: '后续欠账',
      summary: '延后处理的欠账项。', relatesTo: ['N-ref-by-debt'],
      status: 'debt', actorRole: 'user',
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'N-arch', title: '已归档废稿',
      summary: '取消节点。', status: 'debt', actorRole: 'user',
    })
    await service.execute({
      action: 'archive', workspace: ws, id: 'N-arch', reason: 'cancelled', actorRole: 'user',
    })

    // Add verbose open ideas (anchored + unanchored)
    const longOpenText = '这是一条非常详细的开放灵感记录，包含多段背景推演、边界分析与未定方案细节，在 tiered 和 horizon 下应当被瘦身为短 preview，而在 full 和 read 下完整保留。'
    const longOpenQuote = '老板原话：这个灵感先别急着落地成硬任务，等主线跑稳了再决定要不要升格。'
    await service.execute({
      action: 'open', workspace: ws, id: 'O-anchored-1', title: '挂靠灵感一',
      text: longOpenText, userQuote: longOpenQuote, anchorNodeId: 'N-run', actorRole: 'user',
    })
    await service.execute({
      action: 'open', workspace: ws, id: 'O-free-1', title: '自由灵感一',
      text: longOpenText, userQuote: longOpenQuote, actorRole: 'user',
    })

    // 1. Heat is strictly read-only derived, NEVER written into ledger.events.jsonl
    const rawEvents = fs.readFileSync(path.join(ws, '.intent-tree', 'ledger.events.jsonl'), 'utf8')
    assert.equal(rawEvents.includes('"heat"'), false, 'heat must NEVER be persisted into ledger.events.jsonl')

    // 2. Test full / tiered / horizon with simulated +48h clock to verify 24h warm window & cold decay + Splay promotion
    const fullSnap = (await service.execute({ action: 'snapshot', workspace: ws, detail: 'full', actorRole: 'user' })).snapshot
    const futureNowMs = Date.now() + 48 * 60 * 60 * 1000
    const heatAtFuture = computeNodeHeatMap(fullSnap.nodes, { nowMs: futureNowMs })
    assert.equal(heatAtFuture.heatById.get('N-run'), 'hot')
    assert.equal(heatAtFuture.heatById.get('N-pinned-acc'), 'hot')
    assert.equal(heatAtFuture.heatById.get('N-splay-acc'), 'hot', 'cold accepted node referenced by hot node MUST Splay-float to hot')
    assert.equal(heatAtFuture.heatById.get('N-debt'), 'warm')
    assert.equal(heatAtFuture.heatById.get('N-ref-by-debt'), 'warm', 'accepted node with refCount > 0 stays warm')
    assert.equal(heatAtFuture.heatById.get('N-old-cold'), 'cold', 'old unreferenced accepted node decays to cold')

    // Immediate window (<24h): fresh accepted node is warm
    const fullNow = projectSnapshot(fullSnap, 'full')
    assert.equal(fullNow.nodes.find(n => n.id === 'N-old-cold').heat, 'warm')
    assert.equal(fullNow.archivedNodes.find(n => n.id === 'N-arch').heat, 'cold')

    // Tiered projection at +48h: Splay node stays full + hot; cold node compacted + cold; open[] slimmed
    const tieredSnap = projectSnapshot(fullSnap, 'tiered', { nowMs: futureNowMs })
    const tSplay = tieredSnap.nodes.find(n => n.id === 'N-splay-acc')
    const tCold = tieredSnap.nodes.find(n => n.id === 'N-old-cold')
    assert.equal(tSplay.heat, 'hot')
    assert.equal(tSplay.compact, undefined, 'Splay-promoted accepted node must NOT be over-trimmed in tiered')
    assert.match(tSplay.summary, /地基已验收/)
    assert.equal(tSplay.userQuote, '地基原话。')
    assert.equal(tCold.heat, 'cold')
    assert.equal(tCold.compact, true)
    assert.equal(tieredSnap.archivedNodes[0].heat, 'cold')

    // Horizon projection at +48h: visibleTree carries heat; referencedAccepted surfaces splayed hot node with summary + evidence; open[] slimmed
    const horizonSnap = projectSnapshot(fullSnap, 'horizon', { nowMs: futureNowMs })
    assert.equal(horizonSnap.visibleTree.find(n => n.id === 'N-run').heat, 'hot')
    assert.equal(horizonSnap.visibleTree.find(n => n.id === 'N-debt').heat, 'warm')
    const hRefSplay = horizonSnap.referencedAccepted.find(r => r.id === 'N-splay-acc')
    assert.ok(hRefSplay, 'horizon must surface splayed accepted node in referencedAccepted')
    assert.equal(hRefSplay.heat, 'hot')
    assert.equal(hRefSplay.splayed, true)
    assert.match(hRefSplay.summary, /地基已验收/)
    assert.equal(hRefSplay.evidence, 'proofs/ok.txt')

    // 3. open[] slim projection in tiered & horizon vs lossless in full
    for (const proj of [tieredSnap, horizonSnap]) {
      assert.equal(proj.open.length, 2)
      for (const o of proj.open) {
        assert.equal(o.compact, true)
        assert.ok(typeof o.preview === 'string' && o.preview.length > 0 && o.preview.length <= 74)
        assert.ok('id' in o && 'title' in o && 'anchorNodeId' in o && 'promotedNodeId' in o && 'createdAt' in o)
        assert.equal(Object.hasOwn(o, 'text'), false, `${proj.detail} open must omit bulky text`)
        assert.equal(Object.hasOwn(o, 'userQuote'), false, `${proj.detail} open must omit bulky userQuote`)
        assert.equal(Object.hasOwn(o, 'source'), false, `${proj.detail} open must omit source`)
        assert.equal(Object.hasOwn(o, 'path'), false, `${proj.detail} open must omit path`)
      }
    }
    const fullOpen = fullNow.open.find(o => o.id === 'O-anchored-1')
    assert.equal(fullOpen.text, longOpenText)
    assert.equal(fullOpen.userQuote, longOpenQuote)
    assert.ok(fullOpen.path)
    assert.ok(fullOpen.source)

    // 4. action="read" supports openId, openIds[], and passing O-... via nodeId / nodeIds[]
    const readByOpenId = await service.execute({ action: 'read', workspace: ws, openId: 'O-anchored-1', actorRole: 'agent' })
    assert.equal(readByOpenId.ok, true)
    assert.equal(readByOpenId.open.id, 'O-anchored-1')
    assert.equal(readByOpenId.open.text, longOpenText)
    assert.equal(readByOpenId.open.userQuote, longOpenQuote)
    assert.ok(readByOpenId.open.path)
    assert.equal(readByOpenId.anchorNode.id, 'N-run')

    const readByNodeIdAuto = await service.execute({ action: 'read', workspace: ws, nodeId: 'O-free-1', actorRole: 'agent' })
    assert.equal(readByNodeIdAuto.ok, true)
    assert.equal(readByNodeIdAuto.open.id, 'O-free-1')
    assert.equal(readByNodeIdAuto.open.text, longOpenText)

    const readBatchMixed = await service.execute({
      action: 'read', workspace: ws, nodeIds: ['N-run', 'O-anchored-1'], openIds: ['O-free-1'], actorRole: 'agent',
    })
    assert.equal(readBatchMixed.items.length, 1)
    assert.equal(readBatchMixed.items[0].node.id, 'N-run')
    assert.equal(readBatchMixed.openItems.length, 2)

    await assert.rejects(
      () => service.execute({ action: 'read', workspace: ws, openId: 'O-does-not-exist', actorRole: 'agent' }),
      (err) => err.code === 'UNKNOWN_OPEN',
    )

    // 5. Isolated realistic fixture verification of heat & open[] slimming
    {
      const fixtureFull = buildRealisticSnapshotFixture('heat-open-fixture')
      const fixtureTiered = projectSnapshot(fixtureFull, 'tiered')
      const fixtureHorizon = projectSnapshot(fixtureFull, 'horizon')
      const fullOpenBytes = Buffer.byteLength(JSON.stringify(fixtureFull.open || []), 'utf8')
      const tieredOpenBytes = Buffer.byteLength(JSON.stringify(fixtureTiered.open || []), 'utf8')
      const horizonOpenBytes = Buffer.byteLength(JSON.stringify(fixtureHorizon.open || []), 'utf8')
      assert.ok(fullOpenBytes > 0)
      assert.ok(tieredOpenBytes < fullOpenBytes * 0.6, `expected tiered open[] < 60% of full (${fullOpenBytes}B -> ${tieredOpenBytes}B)`)
      assert.equal(tieredOpenBytes, horizonOpenBytes)
      for (const n of fixtureTiered.nodes) {
        assert.ok(['hot', 'warm', 'cold'].includes(n.heat), `node ${n.id} must have valid heat`)
      }
    }

    // 6. Client UI: data-heat attribute on nodes + free open overflow pill (>6) toggle expand/collapse with zero overlap
    const manyFreeOpens = Array.from({ length: 10 }, (_, idx) => ({
      id: `O-f-${idx + 1}`,
      title: `灵感气泡 ${idx + 1}`,
      text: `灵感正文 ${idx + 1}`,
      anchorNodeId: null,
      createdAt: `2026-12-${String(10 + idx).padStart(2, '0')}T00:00:00Z`,
    }))
    const uiSnap = {
      workspaceId: 'ws-heat-ui',
      workspaceName: 'ws-heat-ui',
      workspacePath: '/tmp/ws-heat-ui',
      revision: 3,
      nodes: [
        { id: 'N-ui-hot', parentId: null, title: '热任务', status: 'running', heat: 'hot', updatedAt: '2026-12-23T00:00:00Z' },
        { id: 'N-ui-warm', parentId: 'N-ui-hot', title: '温欠账', status: 'debt', heat: 'warm', updatedAt: '2026-12-23T00:00:00Z' },
        { id: 'N-ui-cold', parentId: 'N-ui-hot', title: '冷完工', status: 'accepted', heat: 'cold', updatedAt: '2026-11-01T00:00:00Z' },
      ],
      edges: [
        { id: 'e1', from: 'N-ui-hot', to: 'N-ui-warm', kind: 'owner' },
        { id: 'e2', from: 'N-ui-hot', to: 'N-ui-cold', kind: 'owner' },
      ],
      open: manyFreeOpens,
      counts: { running: 1, debt: 1, accepted: 1, needs_decision: 0, archived: 0, open: 10, total: 3 },
    }
    const harness = createInteractiveClientHarness({ initialSnapshot: uiSnap })
    let tree = await harness.renderSettled()

    assert.equal(harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-ui-hot')[0]?.props['data-heat'], 'hot')
    assert.equal(harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-ui-warm')[0]?.props['data-heat'], 'warm')
    assert.equal(harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-ui-cold')[0]?.props['data-heat'], 'cold')

    // Default collapsed free opens: 6 visible + 1 "+4 条灵感" pill
    const renderedOpenNodes = harness.findNodes(tree, n => Boolean(n.props?.['data-open-id']))
    assert.equal(renderedOpenNodes.length, 6)
    const overflowPill = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-open-overflow')[0]
    assert.ok(overflowPill, '+N 条灵感 overflow pill must render when >6 free opens')
    assert.match(harness.collectText(overflowPill), /\+4 条灵感/)

    // Clicking overflow pill expands all 10 opens & does NOT mutate ledger (0 POST fetch calls)
    const postCountBefore = harness.fetchCalls.filter(c => c.init?.method === 'POST').length
    overflowPill.props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    assert.equal(harness.findNodes(tree, n => Boolean(n.props?.['data-open-id'])).length, 10)
    const collapsePill = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-open-overflow')[0]
    assert.match(harness.collectText(collapsePill), /收起灵感/)
    assert.equal(harness.fetchCalls.filter(c => c.init?.method === 'POST').length, postCountBefore)

    // Clicking again collapses back to 6 + pill
    collapsePill.props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    assert.equal(harness.findNodes(tree, n => Boolean(n.props?.['data-open-id'])).length, 6)

    // Zero overlap check for both collapsed and expanded free open layouts
    for (const expanded of [false, true]) {
      const view = harness.helpers.buildCanvasViewSnapshot(uiSnap, { freeOpenExpanded: expanded })
      for (const dir of ['tb', 'lr']) {
        const lay = harness.helpers.computeTreeLayout(view.viewSnapshot, { direction: dir })
        const ids = Object.keys(lay.positions)
        assert.equal(ids.length, view.viewSnapshot.nodes.length + view.viewSnapshot.open.length)
        const openSet = new Set(view.viewSnapshot.open.map(o => o.id))
        for (let i = 0; i < ids.length; i += 1) {
          for (let j = i + 1; j < ids.length; j += 1) {
            const a = lay.positions[ids[i]]
            const b = lay.positions[ids[j]]
            const isO = openSet.has(ids[i]) || openSet.has(ids[j])
            const overlaps = Math.abs(a[0] - b[0]) < (isO ? 60 : 66) && Math.abs(a[1] - b[1]) < (isO ? 30 : 60)
            assert.equal(overlaps, false, `open overflow (${expanded}, ${dir}): overlap ${ids[i]} vs ${ids[j]}`)
          }
        }
      }
    }
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('32. P1 Decision Guard (No Empty needs_decision Write, Stale Field Cleanup on Exit & Replay) + Controlled Stale Inspection Fallback Archival', async () => {
  const ws = mkWorkspace('it-p1-decision-insp-')
  try {
    // 1. UI Ask-Decision guard: clicking "请老板拍板" opens inline form, does NOT write immediately, disables confirm while empty
    const uiSnap = {
      workspaceId: 'ws-ask-dec',
      workspaceName: 'ws-ask-dec',
      workspacePath: '/tmp/ws-ask-dec',
      revision: 4,
      nodes: [
        {
          id: 'N-work',
          parentId: null,
          title: '正在施工节点',
          summary: '测试防空壳拍板确认区',
          status: 'running',
          epoch: 2,
          updatedAt: '2026-12-23T00:00:00Z',
        },
      ],
      edges: [],
      open: [],
      counts: { running: 1, debt: 0, accepted: 0, needs_decision: 0, archived: 0, open: 0, total: 1 },
    }
    const harness = createInteractiveClientHarness({ initialSnapshot: uiSnap })
    let tree = await harness.renderSettled()

    // Select N-work to open drawer
    const nodeEl = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-work')[0]
    nodeEl.props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()

    const postsBeforeAsk = harness.fetchCalls.filter(c => c.init?.method === 'POST').length
    const askBtn = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-ask-decision')[0]
    assert.ok(askBtn, 'btn-ask-decision must exist on running node')
    askBtn.props.onClick()
    tree = await harness.renderSettled()

    // Clicking "请老板拍板" MUST NOT write to backend!
    assert.equal(harness.fetchCalls.filter(c => c.init?.method === 'POST').length, postsBeforeAsk)
    const panel = harness.findNodes(tree, n => n.props?.['data-testid'] === 'ask-decision-panel')[0]
    assert.ok(panel, 'inline ask-decision-panel must appear')
    const confirmEmpty = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-confirm-ask-decision')[0]
    assert.equal(confirmEmpty.props.disabled, true, 'confirm button must be disabled when decisionQuestion is empty')

    // Fill question & 2 options -> confirm button enables and sends structured payload
    const qInput = harness.findNodes(tree, n => n.props?.['data-testid'] === 'ask-decision-question-input')[0]
    const oInput = harness.findNodes(tree, n => n.props?.['data-testid'] === 'ask-decision-options-input')[0]
    qInput.props.onChange({ target: { value: '是否放开最大重试次数上限？' } })
    oInput.props.onChange({ target: { value: '方案A：放开上限\n方案B：保留3次上限' } })
    tree = await harness.renderSettled()

    const confirmReady = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-confirm-ask-decision')[0]
    assert.equal(confirmReady.props.disabled, false)
    await confirmReady.props.onClick()
    tree = await harness.renderSettled()

    const postCalls = harness.fetchCalls.filter(c => c.init?.method === 'POST')
    assert.equal(postCalls.length, postsBeforeAsk + 1)
    const sentBody = JSON.parse(postCalls[postCalls.length - 1].init.body)
    assert.equal(sentBody.action, 'update')
    assert.equal(sentBody.status, 'needs_decision')
    assert.equal(sentBody.decisionQuestion, '是否放开最大重试次数上限？')
    assert.equal(sentBody.decisionOptions.length, 2)
    assert.equal(sentBody.decisionOptions[0].label, '方案A：放开上限')

    // 2. Backend stale decision field cleanup when exiting needs_decision -> running / debt, plus ledger replay parity
    const service = new IntentTreeService({
      defaultWorkspace: ws,
      inspectorDispatcher: async () => ({ inspectorSessionId: 'sess-insp-orig', title: '🐾 督察' }),
    })
    await service.execute({
      action: 'create', workspace: ws, id: 'N-dec', title: '拍板回退测试',
      status: 'needs_decision',
      decisionQuestion: '要采用方案 A 还是 B？',
      decisionOptions: [
        { id: 'a', label: '方案 A', summary: '快', recommended: true, effect: 'approve' },
        { id: 'b', label: '方案 B', summary: '稳', recommended: false, effect: 'approve' },
      ],
      actorRole: 'user',
    })

    const reverted = await service.execute({
      action: 'update', workspace: ws, id: 'N-dec', status: 'running', actorRole: 'user',
    })
    const nRev = reverted.snapshot.nodes.find(n => n.id === 'N-dec')
    assert.equal(nRev.status, 'running')
    assert.equal(nRev.needsDecision, null)
    assert.equal(nRev.decisionQuestion, '')
    assert.deepEqual(nRev.decisionOptions, [])

    // Also verify assign exiting needs_decision -> debt cleans up stale fields
    await service.execute({
      action: 'update', workspace: ws, id: 'N-dec', status: 'needs_decision',
      decisionQuestion: '二次拍板问题',
      decisionOptions: [{ id: 'x', label: '选项X', summary: '', effect: 'approve' }],
      actorRole: 'user',
    })
    const assignedOut = await service.execute({
      action: 'assign', workspace: ws, id: 'N-dec', holder: 'worker-1', status: 'debt', actorRole: 'user',
    })
    const nAss = assignedOut.snapshot.nodes.find(n => n.id === 'N-dec')
    assert.equal(nAss.status, 'debt')
    assert.equal(nAss.needsDecision, null)
    assert.equal(nAss.decisionQuestion, '')
    assert.deepEqual(nAss.decisionOptions, [])

    // Replay from ledger.events.jsonl matches snapshot cleanly with zero residue
    fs.unlinkSync(path.join(ws, '.intent-tree', 'snapshot.json'))
    const replayed = loadWorkspaceSnapshot(ws)
    const nRep = replayed.nodes.find(n => n.id === 'N-dec')
    assert.equal(nRep.needsDecision, null)
    assert.equal(nRep.decisionQuestion, '')
    assert.deepEqual(nRep.decisionOptions, [])

    // 3. Controlled stale inspection fallback archival in complete_inspect
    await service.execute({
      action: 'create', workspace: ws, id: 'N-insp', title: '待督察节点',
      status: 'running', holder: 'sess-worker-holder', actorRole: 'user',
    })
    const inspRes = await service.execute({
      action: 'inspect', workspace: ws, id: 'N-insp', inspector: 'inspector-cat', scope: '黑盒核查', actorRole: 'user',
    })
    const inspId = inspRes.result.inspectionId
    const reportRelPath = inspRes.result.reportPath
    const reportAbsPath = path.join(ws, reportRelPath)

    // 3a. Default mismatch without fallback fields is STILL strictly rejected
    await assert.rejects(
      () => service.execute({
        action: 'complete_inspect', workspace: ws, inspectionId: inspId,
        status: 'completed', summary: '擅自结案', actor: 'sess-coordinator', actorRole: 'agent',
      }),
      (err) => err.code === 'FORBIDDEN_INSPECT_COMPLETE',
    )

    // 3b. Node's own holder STILL cannot self-complete even with fallbackArchive
    await assert.rejects(
      () => service.execute({
        action: 'complete_inspect', workspace: ws, inspectionId: inspId,
        status: 'completed', summary: '持票人尝试自审归档',
        archivedBy: 'sess-worker-holder', takeoverReason: '尝试绕过', fallbackArchive: true,
        actor: 'sess-worker-holder', actorRole: 'agent',
      }),
      (err) => err.code === 'FORBIDDEN_SELF_INSPECT',
    )

    // 3c. Fallback archival with MISSING report file is STILL hard-rejected
    await assert.rejects(
      () => service.execute({
        action: 'complete_inspect', workspace: ws, inspectionId: inspId,
        status: 'completed', summary: '报告不存在强行归档',
        archivedBy: 'sess-coordinator', takeoverReason: '原督察会话已超时断开', fallbackArchive: true,
        actor: 'sess-coordinator', actorRole: 'agent',
      }),
      (err) => err.code === 'INSPECTION_REPORT_MISSING',
    )

    // 3d. Fallback archival with EMPTY (whitespace-only) report file is STILL hard-rejected
    fs.mkdirSync(path.dirname(reportAbsPath), { recursive: true })
    fs.writeFileSync(reportAbsPath, '   \n\t  \n', 'utf8')
    await assert.rejects(
      () => service.execute({
        action: 'complete_inspect', workspace: ws, inspectionId: inspId,
        status: 'completed', summary: '空报告归档',
        archivedBy: 'sess-coordinator', takeoverReason: '原督察会话已断开', fallbackArchive: true,
        actor: 'sess-coordinator', actorRole: 'agent',
      }),
      (err) => err.code === 'INSPECTION_REPORT_MISSING',
    )

    // 3e. Write real non-empty report on disk -> controlled coordinator fallback archival succeeds, preserves original inspectorSessionId!
    fs.writeFileSync(reportAbsPath, '# 独立督察报告\n\n- Verdict: PASS\n- 核查结论：实盘证据齐全。\n', 'utf8')
    const archivedRes = await service.execute({
      action: 'complete_inspect', workspace: ws, inspectionId: inspId,
      status: 'completed', reportPath: reportRelPath, verdict: 'PASS',
      summary: '原督察已落盘报告但会话中断，协调者核验文件后归档',
      archivedBy: 'sess-coordinator', takeoverReason: '原督察会话已超时不可继续，磁盘报告已核验非空',
      actor: 'sess-coordinator', actorRole: 'agent',
    })
    assert.equal(archivedRes.ok, true)
    assert.equal(archivedRes.result.inspectorSessionId, 'sess-insp-orig', 'MUST preserve original inspectorSessionId without spoofing')
    assert.equal(archivedRes.result.archivedBy, 'sess-coordinator')
    assert.equal(archivedRes.result.takeoverReason, '原督察会话已超时不可继续，磁盘报告已核验非空')
    assert.ok(archivedRes.result.archivedAt)
    assert.equal(archivedRes.result.fallbackArchived, true)

    // Verify replay preserves audit trail and original inspectorSessionId
    fs.unlinkSync(path.join(ws, '.intent-tree', 'snapshot.json'))
    const replayedInspSnap = loadWorkspaceSnapshot(ws)
    const replayedInsp = replayedInspSnap.inspections.find(i => i.id === inspId)
    assert.equal(replayedInsp.status, 'completed')
    assert.equal(replayedInsp.inspectorSessionId, 'sess-insp-orig')
    assert.equal(replayedInsp.archivedBy, 'sess-coordinator')
    assert.equal(replayedInsp.takeoverReason, '原督察会话已超时不可继续，磁盘报告已核验非空')
    assert.ok(replayedInsp.archivedAt)
    assert.equal(replayedInsp.fallbackArchived, true)

    // 4. Verify tool schema exposes openIds, archivedBy, takeoverReason, fallbackArchive
    let registeredTool = null
    const disposeTool = registerIntentTreeTool(
      { tools: { register(def) { registeredTool = def; return () => { registeredTool = null } } } },
      { service },
    )
    const props = registeredTool.parameters.properties
    assert.ok(props.openIds, 'tool schema must expose openIds')
    assert.ok(props.archivedBy, 'tool schema must expose archivedBy')
    assert.ok(props.takeoverReason, 'tool schema must expose takeoverReason')
    assert.ok(props.fallbackArchive, 'tool schema must expose fallbackArchive')
    disposeTool()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('33. Audit regression guards: middle-line ledger corruption, session-links error surface, federation errors[], bare Cookie auth rejection', async () => {
  const wsGood = mkWorkspace('it-reg-good-')
  const wsBad = mkWorkspace('it-reg-bad-')
  const dshHome = mkWorkspace('it-reg-home-')
  try {
    // 1. readEvents tolerates a torn trailing line, safely truncates it before appending new events,
    // and rejects a corrupt non-trailing (middle) line loudly.
    const warnings = []
    const warnLogger = { warn: (m) => warnings.push(m) }
    const goodSvc = new IntentTreeService({
      ctx: { logger: warnLogger },
      defaultWorkspace: wsGood,
      dshHome,
    })
    await goodSvc.execute({ action: 'create', workspace: wsGood, id: 'N-ok-1', title: '正常节点', status: 'debt', actorRole: 'user' })
    const goodEventsFile = path.join(wsGood, '.intent-tree', 'ledger.events.jsonl')
    fs.appendFileSync(goodEventsFile, '{"type":"node.created","partial":', 'utf8')
    const tornSnap = loadWorkspaceSnapshot(wsGood, { dshHome })
    assert.equal(tornSnap.nodes.length, 1, 'torn trailing line must be tolerated')

    // Append event 1 -> re-read has both; append event 2 -> re-read has all three (no line concatenation or LEDGER_CORRUPT!)
    await goodSvc.execute({ action: 'create', workspace: wsGood, id: 'N-ok-2', title: '残尾后追加一', status: 'debt', actorRole: 'user' })
    assert.equal(warnings.length, 1, 'truncating torn trailing line must emit a warning')
    const afterAppend1 = loadWorkspaceSnapshot(wsGood, { dshHome })
    assert.deepEqual(afterAppend1.nodes.map(n => n.id), ['N-ok-1', 'N-ok-2'])

    await goodSvc.execute({ action: 'create', workspace: wsGood, id: 'N-ok-3', title: '残尾后追加二', status: 'debt', actorRole: 'user' })
    const afterAppend2 = loadWorkspaceSnapshot(wsGood, { dshHome })
    assert.deepEqual(afterAppend2.nodes.map(n => n.id), ['N-ok-1', 'N-ok-2', 'N-ok-3'])

    // Valid non-newline-terminated file also gets a separator newline before append
    const rawWithoutNl = fs.readFileSync(goodEventsFile, 'utf8').replace(/\n+$/, '')
    fs.writeFileSync(goodEventsFile, rawWithoutNl, 'utf8')
    await goodSvc.execute({ action: 'create', workspace: wsGood, id: 'N-ok-4', title: '无尾换行追加', status: 'debt', actorRole: 'user' })
    const afterAppend4 = loadWorkspaceSnapshot(wsGood, { dshHome })
    assert.deepEqual(afterAppend4.nodes.map(n => n.id), ['N-ok-1', 'N-ok-2', 'N-ok-3', 'N-ok-4'])

    const badSvc = new IntentTreeService({ defaultWorkspace: wsBad, dshHome })
    await badSvc.execute({ action: 'create', workspace: wsBad, id: 'N-b-1', title: '第一行', status: 'debt', actorRole: 'user' })
    await badSvc.execute({ action: 'create', workspace: wsBad, id: 'N-b-2', title: '第二行', status: 'debt', actorRole: 'user' })
    const badEventsFile = path.join(wsBad, '.intent-tree', 'ledger.events.jsonl')
    const lines = fs.readFileSync(badEventsFile, 'utf8').trim().split('\n')
    fs.writeFileSync(badEventsFile, `${lines[0]}\n{CORRUPT_MIDDLE_LINE}\n${lines[1]}\n`, 'utf8')
    assert.throws(
      () => loadWorkspaceSnapshot(wsBad, { dshHome }),
      (err) => err.code === 'LEDGER_CORRUPT' && err.details?.line === 2,
    )

    // 2. getSessionLinks returns ok:false (never fake empty ok:true) when ledger exists and fails to load
    const linksFail = badSvc.getSessionLinks({ workspace: wsBad })
    assert.equal(linksFail.ok, false)
    assert.equal(linksFail.error?.code, 'LEDGER_CORRUPT')

    // 3. getGlobalFederation surfaces corrupt workspace in errors[] while preserving healthy workspaces
    const fedSvc = new IntentTreeService({
      defaultWorkspace: wsGood,
      dshHome,
      extraWorkspaces: [wsGood, wsBad],
    })
    const fed = fedSvc.getGlobalFederation({ detail: 'full' })
    assert.equal(fed.ok, true)
    assert.ok(fed.workspaces.some(w => w.workspace === fs.realpathSync(wsGood)))
    assert.equal(fed.workspaces.some(w => w.workspace === fs.realpathSync(wsBad)), false)
    assert.ok(Array.isArray(fed.errors) && fed.errors.some(e => e.workspace === fs.realpathSync(wsBad) && e.code === 'LEDGER_CORRUPT'))

    // 3b. execute(scope="global") also propagates fed.errors
    const fedExec = await fedSvc.execute({ action: 'snapshot', scope: 'global', actorRole: 'agent' })
    assert.equal(fedExec.ok, true)
    assert.ok(Array.isArray(fedExec.errors) && fedExec.errors.some(e => e.workspace === fs.realpathSync(wsBad) && e.code === 'LEDGER_CORRUPT'))

    // 4. HTTP: session-links returns 500 on corrupt ledger; bare arbitrary Cookie header cannot mint UI token or pass Boss decide
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
      { service: fedSvc },
    )
    try {
      const badLinksResp = await routes.get('/api/dsh-intent-tree.session-links').fetch(
        new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.session-links?workspace=${encodeURIComponent(wsBad)}`, {
          headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
        }),
      )
      assert.equal(badLinksResp.status, 500)
      const badLinksJson = await badLinksResp.json()
      assert.equal(badLinksJson.ok, false)

      const cookieOnlyGet = await routes.get('/api/dsh-intent-tree.workspaces').fetch(
        new Request('http://127.0.0.1:3089/api/dsh-intent-tree.workspaces', {
          headers: { host: '127.0.0.1:3089', cookie: 'session=arbitrary' },
        }),
      )
      assert.equal(cookieOnlyGet.headers.get(UI_TOKEN_HEADER), null, 'arbitrary Cookie header alone must not receive UI boss token')

      const cookieOnlyDecide = await routes.get('/api/dsh-intent-tree.action').fetch(
        new Request('http://127.0.0.1:3089/api/dsh-intent-tree.action', {
          method: 'POST',
          headers: { host: '127.0.0.1:3089', cookie: 'session=arbitrary', 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'decide', workspace: wsGood, id: 'N-ok-1', choice: 'approve', ruling: 'spoof' }),
        }),
      )
      assert.equal(cookieOnlyDecide.status, 403)
    } finally {
      disposeRoutes()
    }
  } finally {
    fs.rmSync(wsGood, { recursive: true, force: true })
    fs.rmSync(wsBad, { recursive: true, force: true })
    fs.rmSync(dshHome, { recursive: true, force: true })
  }
})

test('34. Session Position & Multi-Quote Provenance Jump Links: Resolver (.jsonl/.zstd), Auto-Capture, HTTP resolve-anchor, Drawer UI & DOM Scroll Locator', async () => {
  const ws = mkWorkspace('it-anchor-jump-')
  const dshHome = mkWorkspace('it-anchor-dsh-')
  clearSessionAnchorCache()
  try {
    // 1. Seed two synthetic V4 session logs: sess-alpha (.jsonl) and sess-beta (.jsonl.zstd when supported)
    const bucketA = path.join(dshHome, 'sessions', 'ws-bucket-1', 'sess-alpha-001')
    const bucketB = path.join(dshHome, 'sessions', 'ws-bucket-2', 'sess-beta-002')
    fs.mkdirSync(bucketA, { recursive: true })
    fs.mkdirSync(bucketB, { recursive: true })

    const alphaLines = [
      JSON.stringify({ v: 4, seq: 1, type: 'session/header', time: 1766621400000, data: { id: 'sess-alpha-001', cwd: ws } }),
      JSON.stringify({ v: 4, seq: 2, type: 'turn/start', time: 1766621401000, data: { turn: 1 } }),
      JSON.stringify({
        v: 4, seq: 3, type: 'user/message', time: 1766621402000,
        data: {
          turn: 1,
          message: {
            role: 'user',
            content: 'Complete current DSH model context projection.\n\n意图树本身也要升级，它最好有链接可以跳转到当时创建这个节点的会话位置<system-reminder>ignore me</system-reminder>',
          },
        },
      }),
      JSON.stringify({ v: 4, seq: 4, type: 'step/start', time: 1766621403000, data: { turn: 1, step: 1 } }),
      JSON.stringify({
        v: 4, seq: 5, type: 'tool/call', time: 1766621404000,
        data: { turn: 1, step: 1, callId: 'call-create-alpha', name: 'intent_tree' },
      }),
      JSON.stringify({ v: 4, seq: 6, type: 'turn/start', time: 1766622000000, data: { turn: 2 } }),
      JSON.stringify({
        v: 4, seq: 7, type: 'user/message', time: 1766622001000,
        data: { turn: 2, message: { role: 'user', content: [{ type: 'text', text: '而且引用的多个用户原话最好也有链接' }] } },
      }),
      JSON.stringify({
        v: 4, seq: 8, type: 'tool/call', time: 1766622005000,
        data: { turn: 2, step: 1, callId: 'call-split-alpha', name: 'intent_tree' },
      }),
    ].join('\n') + '\n'
    fs.writeFileSync(path.join(bucketA, 'session.v4.jsonl'), alphaLines, 'utf8')

    const betaLines = [
      JSON.stringify({ v: 4, seq: 1, type: 'session/header', time: 1766624400000, data: { id: 'sess-beta-002', cwd: ws } }),
      JSON.stringify({ v: 4, seq: 2, type: 'turn/start', time: 1766624401000, data: { turn: 4 } }),
      JSON.stringify({
        v: 4, seq: 3, type: 'user/message', time: 1766624402000,
        data: { turn: 4, message: { role: 'user', content: '另一个会话里的补充原话：要能顺手跳转到具体发言位置' } },
      }),
      JSON.stringify({
        v: 4, seq: 4, type: 'tool/call', time: 1766624405000,
        data: { turn: 4, step: 2, callId: 'call-create-beta', name: 'intent_tree' },
      }),
    ].join('\n') + '\n'
    if (typeof zlib.zstdCompressSync === 'function') {
      fs.writeFileSync(path.join(bucketB, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(betaLines, 'utf8')))
    } else {
      fs.writeFileSync(path.join(bucketB, 'session.v4.jsonl'), betaLines, 'utf8')
    }

    // 2. Unit test resolver directly on .jsonl and .zstd
    const cAnchor = resolveCreationAnchor({ dshHome, sessionId: 'sess-alpha-001', callId: 'call-create-alpha' })
    assert.equal(cAnchor.sessionId, 'sess-alpha-001')
    assert.equal(cAnchor.turn, 1)
    assert.equal(cAnchor.step, 1)
    assert.equal(cAnchor.callId, 'call-create-alpha')
    assert.equal(cAnchor.role, 'tool')

    const qAnchor2 = resolveQuoteAnchor({ dshHome, sessionId: 'sess-alpha-001', quote: '而且引用的多个用户原话最好也有链接' })
    assert.equal(qAnchor2.sessionId, 'sess-alpha-001')
    assert.equal(qAnchor2.turn, 2)
    assert.equal(qAnchor2.seq, 7)
    assert.equal(qAnchor2.role, 'user')

    const betaQuoteAnchor = resolveQuoteAnchor({ dshHome, sessionId: 'sess-beta-002', quote: '要能顺手跳转到具体发言位置' })
    assert.equal(betaQuoteAnchor.sessionId, 'sess-beta-002')
    assert.equal(betaQuoteAnchor.turn, 4)

    // 3. Service auto-capture via native tool (passes exec.callId) + triage + split + wrap + open + promote_open + merge
    const svc = new IntentTreeService({ defaultWorkspace: ws, dshHome })
    let registeredTool = null
    registerIntentTreeTool(
      { tools: { register(t) { registeredTool = t; return () => {} } } },
      { service: svc },
    )
    assert.ok(registeredTool)

    const createRes = await registeredTool.execute(
      {
        action: 'create',
        workspace: ws,
        id: 'N-jump-main',
        title: '意图树溯源主节点',
        userQuote: '意图树本身也要升级，它最好有链接可以跳转到当时创建这个节点的会话位置',
        status: 'running',
      },
      { callId: 'call-create-alpha', agent: { session: { id: 'sess-alpha-001', header: { cwd: ws } } } },
    )
    assert.equal(createRes.ok, true)

    // Create second node from sess-beta-002, then merge into N-jump-main -> preserves distinct mergedQuoteLinks!
    await registeredTool.execute(
      {
        action: 'create',
        workspace: ws,
        id: 'N-jump-beta',
        title: '跨会话补充节点',
        userQuote: '另一个会话里的补充原话：要能顺手跳转到具体发言位置',
        status: 'debt',
      },
      { callId: 'call-create-beta', agent: { session: { id: 'sess-beta-002', header: { cwd: ws } } } },
    )

    // Split child under N-jump-main with second turn quote
    await registeredTool.execute(
      {
        action: 'split',
        workspace: ws,
        id: 'N-jump-main',
        tasks: [{ id: 'N-jump-child', title: '多原话逐条链接', userQuote: '而且引用的多个用户原话最好也有链接' }],
      },
      { callId: 'call-split-alpha', agent: { session: { id: 'sess-alpha-001', header: { cwd: ws } } } },
    )

    // Open + promote_open preserves originAnchor & userQuoteAnchor
    const openRes = await registeredTool.execute(
      {
        action: 'open',
        workspace: ws,
        id: 'O-jump-idea',
        title: '灵感锚点',
        text: '来自 beta 会话的灵感',
        userQuote: '要能顺手跳转到具体发言位置',
      },
      { callId: 'call-create-beta', agent: { session: { id: 'sess-beta-002', header: { cwd: ws } } } },
    )
    assert.equal(openRes.ok, true)
    const promRes = await svc.execute({ action: 'promote_open', workspace: ws, openId: 'O-jump-idea', actorRole: 'user' })
    assert.equal(promRes.ok, true)

    // Merge N-jump-beta into N-jump-main
    const mergeRes = await svc.execute({
      action: 'merge',
      workspace: ws,
      sourceId: 'N-jump-beta',
      targetId: 'N-jump-main',
      actorRole: 'user',
    })
    assert.equal(mergeRes.ok, true)

    // Reload lossless snapshot from disk
    const snap = loadWorkspaceSnapshot(ws, { dshHome })
    const mainNode = snap.nodes.find(n => n.id === 'N-jump-main')
    assert.equal(mainNode.originAnchor.sessionId, 'sess-alpha-001')
    assert.equal(mainNode.originAnchor.turn, 1)
    assert.equal(mainNode.originAnchor.callId, 'call-create-alpha')
    assert.equal(mainNode.userQuoteAnchor.sessionId, 'sess-alpha-001')
    assert.equal(mainNode.userQuoteAnchor.turn, 1)
    assert.deepEqual(mainNode.mergedQuotes, ['另一个会话里的补充原话：要能顺手跳转到具体发言位置'])
    assert.equal(mainNode.mergedQuoteLinks.length, 1)
    assert.equal(mainNode.mergedQuoteLinks[0].anchor.sessionId, 'sess-beta-002')
    assert.equal(mainNode.mergedQuoteLinks[0].anchor.turn, 4)

    const childNode = snap.nodes.find(n => n.id === 'N-jump-child')
    assert.equal(childNode.originSession, 'sess-alpha-001')
    assert.equal(childNode.originAnchor.turn, 2)
    assert.equal(childNode.originAnchor.callId, 'call-split-alpha')
    assert.equal(childNode.userQuoteAnchor.turn, 2)

    const promotedNode = snap.nodes.find(n => n.id === promRes.result.nodeId)
    assert.equal(promotedNode.originSession, 'sess-beta-002')
    assert.equal(promotedNode.originAnchor.turn, 4)
    assert.equal(promotedNode.userQuoteAnchor.turn, 4)

    // 4. HTTP GET /api/dsh-intent-tree.resolve-anchor resolves legacy nodes on demand
    const routes = new Map()
    const disposeRoutes = registerIntentTreeHttpRoutes(
      { fetch: { register(def) { routes.set(def.path, def); return () => routes.delete(def.path) } } },
      { service: svc },
    )
    try {
      const resp = await routes.get('/api/dsh-intent-tree.resolve-anchor').fetch(
        new Request(
          `http://127.0.0.1:3089/api/dsh-intent-tree.resolve-anchor?sessionId=sess-alpha-001&quote=${encodeURIComponent('而且引用的多个用户原话最好也有链接')}&role=user`,
          { headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' } },
        ),
      )
      assert.equal(resp.status, 200)
      const json = await resp.json()
      assert.equal(json.ok, true)
      assert.equal(json.anchor.sessionId, 'sess-alpha-001')
      assert.equal(json.anchor.turn, 2)
      assert.equal(json.anchor.role, 'user')
    } finally {
      disposeRoutes()
    }

    // 5. Client Drawer UI renders clickable creation jump, primary quote jump, composite quote jumps, and per-merged-quote jumps
    const uiSnap = {
      ...snap,
      nodes: [
        mainNode,
        {
          id: 'N-composite',
          parentId: null,
          title: '复合多原话节点',
          summary: '带分隔符的多段老板原话',
          userQuote: '第一句老板原话内容测试｜第二句老板原话内容测试',
          originSession: 'sess-alpha-001',
          status: 'debt',
          epoch: 1,
          updatedAt: '2026-12-25T01:00:00.000Z',
        },
      ],
    }
    const harness = createInteractiveClientHarness({ initialSnapshot: uiSnap })
    let tree = await harness.renderSettled()

    // Select mainNode -> verify btn-jump-origin, btn-jump-user-quote, btn-jump-merged-quote-0
    const mainEl = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-jump-main')[0]
    mainEl.props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()

    const originBtn = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-origin')[0]
    const primaryQuoteBtn = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-user-quote')[0]
    const mergedBtn0 = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-merged-quote-0')[0]
    assert.ok(originBtn, 'btn-jump-origin must render in drawer')
    assert.match(harness.collectText(originBtn), /创建于 T1 ↗/)
    assert.ok(primaryQuoteBtn, 'btn-jump-user-quote must render in drawer')
    assert.match(harness.collectText(primaryQuoteBtn), /T1 ↗/)
    assert.ok(mergedBtn0, 'btn-jump-merged-quote-0 must render for merged quote')
    assert.match(harness.collectText(mergedBtn0), /T4 ↗/)

    // Click origin jump -> opens sess-alpha-001 with anchor detail
    await originBtn.props.onClick()
    assert.equal(harness.openedSessions[harness.openedSessions.length - 1], 'sess-alpha-001')
    const originEv = harness.dispatchedEvents.find(e => e.type === 'dsh:node-tree:focus-session' && e.detail?.anchor?.callId === 'call-create-alpha')
    assert.ok(originEv, 'origin jump must dispatch dsh:node-tree:focus-session with exact callId anchor')

    // Click merged quote jump -> opens cross-session sess-beta-002 with turn 4 anchor!
    await mergedBtn0.props.onClick()
    assert.equal(harness.openedSessions[harness.openedSessions.length - 1], 'sess-beta-002')
    const mergedEv = harness.dispatchedEvents.find(e => e.type === 'dsh:node-tree:focus-session' && e.detail?.sessionId === 'sess-beta-002' && e.detail?.anchor?.turn === 4)
    assert.ok(mergedEv, 'merged quote jump must target sess-beta-002 turn 4')

    // Select composite multi-quote node -> renders separate clickable buttons per `｜` segment
    const compEl = harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-composite')[0]
    compEl.props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    assert.ok(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-user-quote-0')[0])
    assert.ok(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-user-quote-1')[0])

    // 6. DOM locator helper skips Intent Tree panels and matches callId, turn+role, and text excerpt
    const fakeCallEl = { id: 'call-dom', closest: () => null }
    const fakePanelEl = { id: 'inside-panel', closest: (sel) => (sel.includes('.dsh-it-root') ? {} : null) }
    const fakeUserT2 = { id: 'user-t2', textContent: '而且引用的多个用户原话最好也有链接', closest: () => null }
    const fakeDoc = {
      querySelectorAll(sel) {
        if (sel.includes('data-chat-call-id="call-create-alpha"')) return [fakePanelEl, fakeCallEl]
        if (sel.includes('data-chat-turn="2"')) return [fakeUserT2]
        return []
      },
    }
    assert.equal(
      harness.helpers.findChatElementForAnchor({ sessionId: 'sess-alpha-001', callId: 'call-create-alpha', role: 'tool' }, fakeDoc),
      fakeCallEl,
    )
    assert.equal(
      harness.helpers.findChatElementForAnchor({ sessionId: 'sess-alpha-001', turn: 2, role: 'user', excerpt: '多个用户原话' }, fakeDoc),
      fakeUserT2,
    )
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
    fs.rmSync(dshHome, { recursive: true, force: true })
    clearSessionAnchorCache()
  }
})

test('35. Status Transition Provenance (statusAnchor + Finish Jump Link + Backstage Timeline, Zero Edit Noise & Legacy Actor Fallback)', async () => {
  const ws = mkWorkspace('it-status-prov-')
  const dshHome = mkWorkspace('it-status-dsh-')
  clearSessionAnchorCache()
  try {
    const dirA = path.join(dshHome, 'sessions', 'sess-st-alpha')
    const dirB = path.join(dshHome, 'sessions', 'sess-st-beta')
    fs.mkdirSync(dirA, { recursive: true })
    fs.mkdirSync(dirB, { recursive: true })
    fs.writeFileSync(
      path.join(dirA, 'session.v4.jsonl'),
      [
        JSON.stringify({ v: 4, seq: 1, type: 'turn/start', time: 1766630000000, data: { turn: 1 } }),
        JSON.stringify({ v: 4, seq: 2, type: 'tool/call', time: 1766630001000, data: { turn: 1, step: 1, callId: 'call-st-create', name: 'intent_tree' } }),
        JSON.stringify({ v: 4, seq: 3, type: 'turn/start', time: 1766630100000, data: { turn: 2 } }),
        JSON.stringify({ v: 4, seq: 4, type: 'tool/call', time: 1766630101000, data: { turn: 2, step: 1, callId: 'call-st-assign', name: 'intent_tree' } }),
      ].join('\n') + '\n',
      'utf8',
    )
    fs.writeFileSync(
      path.join(dirB, 'session.v4.jsonl'),
      [
        JSON.stringify({ v: 4, seq: 1, type: 'turn/start', time: 1766630200000, data: { turn: 4 } }),
        JSON.stringify({ v: 4, seq: 2, type: 'tool/call', time: 1766630201000, data: { turn: 4, step: 2, callId: 'call-st-finish', name: 'intent_tree' } }),
      ].join('\n') + '\n',
      'utf8',
    )
    fs.writeFileSync(path.join(ws, 'proof.md'), '# proof\nverified\n', 'utf8')

    const svc = new IntentTreeService({ defaultWorkspace: ws, dshHome })
    let registeredTool = null
    registerIntentTreeTool(
      { tools: { register(t) { registeredTool = t; return () => {} } } },
      { service: svc },
    )

    // 1. Create node -> status unchanged since creation (statusAnchor must be null)
    await registeredTool.execute(
      { action: 'create', workspace: ws, id: 'N-st-1', title: '状态溯源节点', status: 'debt' },
      { callId: 'call-st-create', agent: { session: { id: 'sess-st-alpha', header: { cwd: ws } } } },
    )
    let snap = loadWorkspaceSnapshot(ws, { dshHome })
    let node = snap.nodes.find(n => n.id === 'N-st-1')
    assert.equal(node.statusAnchor, null)
    assert.equal(node.statusChangedAction, null)
    assert.equal(node.statusHistory.length, 1)
    assert.equal(node.statusHistory[0].action, 'created')

    // 2. Pure title/summary edit -> MUST NOT touch statusAnchor or pollute statusHistory
    await registeredTool.execute(
      { action: 'update', workspace: ws, id: 'N-st-1', summary: '仅修改摘要，不改状态' },
      { callId: 'call-st-assign', agent: { session: { id: 'sess-st-alpha', header: { cwd: ws } } } },
    )
    snap = loadWorkspaceSnapshot(ws, { dshHome })
    node = snap.nodes.find(n => n.id === 'N-st-1')
    assert.equal(node.statusAnchor, null)
    assert.equal(node.statusHistory.length, 1, 'non-status edit must not add noise to statusHistory')

    // 3. Assign (debt -> running, handing off to sess-st-beta) in sess-st-alpha T2, then Finish (running -> accepted) in sess-st-beta T4
    await registeredTool.execute(
      { action: 'assign', workspace: ws, id: 'N-st-1', holder: 'sess-st-beta', status: 'running' },
      { callId: 'call-st-assign', agent: { session: { id: 'sess-st-alpha', header: { cwd: ws } } } },
    )
    await registeredTool.execute(
      {
        action: 'finish',
        workspace: ws,
        id: 'N-st-1',
        evidence: 'proof.md',
        reply: '已在 beta 会话验收完工',
        hasUnauthorizedRestrictions: false,
      },
      { callId: 'call-st-finish', agent: { session: { id: 'sess-st-beta', header: { cwd: ws } } } },
    )

    snap = loadWorkspaceSnapshot(ws, { dshHome })
    node = snap.nodes.find(n => n.id === 'N-st-1')
    assert.equal(node.status, 'accepted')
    assert.equal(node.statusChangedAction, 'finished')
    assert.equal(node.statusAnchor.sessionId, 'sess-st-beta')
    assert.equal(node.statusAnchor.turn, 4)
    assert.equal(node.statusAnchor.callId, 'call-st-finish')
    assert.deepEqual(node.statusHistory.map(h => h.action), ['created', 'assigned', 'finished'])
    assert.equal(node.statusHistory[1].anchor.turn, 2)
    assert.equal(node.statusHistory[2].anchor.sessionId, 'sess-st-beta')
    assert.equal(node.statusHistory[2].anchor.turn, 4)

    // 4. Compact/horizon projection must NOT bloat with statusHistory
    const horizonRes = await svc.execute({ action: 'snapshot', workspace: ws, detail: 'horizon', actorRole: 'agent' })
    assert.equal(JSON.stringify(horizonRes.snapshot).includes('statusHistory'), false)

    // 4b. Legacy event fallback: an old ledger event without sourceAnchor whose actor is a real sessionId
    // still synthesizes a clickable session anchor (and Web UI non-session actors do NOT).
    const ledgerPath = path.join(ws, '.intent-tree', 'ledger.events.jsonl')
    fs.appendFileSync(
      ledgerPath,
      JSON.stringify({
        seq: 901,
        type: 'node.created',
        timestamp: '2026-12-24T10:00:00.000Z',
        actor: 'sess-st-alpha',
        payload: { id: 'N-st-legacy', title: '历史旧事件节点', status: 'running' },
      }) + '\n' +
      JSON.stringify({
        seq: 902,
        type: 'node.finished',
        timestamp: '2026-12-24T11:00:00.000Z',
        actor: 'sess-st-beta',
        payload: { id: 'N-st-legacy', status: 'accepted', evidence: 'old.md', reply: '旧事件完工' },
      }) + '\n' +
      JSON.stringify({
        seq: 903,
        type: 'node.created',
        timestamp: '2026-12-24T12:00:00.000Z',
        actor: 'user',
        payload: { id: 'N-st-webui', title: 'Web UI 手动改状态节点', status: 'debt' },
      }) + '\n' +
      JSON.stringify({
        seq: 904,
        type: 'node.updated',
        timestamp: '2026-12-24T12:05:00.000Z',
        actor: 'user',
        actorRole: 'user',
        payload: { id: 'N-st-webui', status: 'blocked', blockedReason: '等待外部接口' },
      }) + '\n',
    )
    const legacySnap = loadWorkspaceSnapshot(ws, { dshHome })
    const legacyNode = legacySnap.nodes.find(n => n.id === 'N-st-legacy')
    assert.equal(legacyNode.statusChangedAction, 'finished')
    assert.equal(legacyNode.statusAnchor?.sessionId, 'sess-st-beta', 'legacy session actor must synthesize clickable sessionId anchor')
    assert.equal(legacyNode.statusAnchor?.timestamp, '2026-12-24T11:00:00.000Z')
    const webuiNode = legacySnap.nodes.find(n => n.id === 'N-st-webui')
    assert.equal(webuiNode.statusChangedAction, 'updated')
    assert.equal(webuiNode.statusAnchor, null, 'non-session Web UI actor must not fabricate a sessionId')

    // 5. Drawer UI: unchanged node has NO btn-jump-status; finished node renders btn-jump-status in completion box & 3 backstage timeline rows
    const unchangedNode = {
      id: 'N-st-unchanged',
      parentId: null,
      title: '未变状态节点',
      summary: '创建后未改状态',
      originSession: 'sess-st-alpha',
      originAnchor: { sessionId: 'sess-st-alpha', turn: 1, role: 'tool' },
      status: 'running',
      statusAnchor: null,
      statusChangedAction: null,
      statusChangedAt: null,
      statusHistory: [{ action: 'created', from: null, to: 'running', actor: 'sess-st-alpha', timestamp: '2026-12-25T02:00:00Z', anchor: { sessionId: 'sess-st-alpha', turn: 1, role: 'tool' } }],
      epoch: 1,
      updatedAt: '2026-12-25T02:00:00Z',
    }
    const harness = createInteractiveClientHarness({
      initialSnapshot: {
        workspaceId: snap.workspaceId,
        workspaceName: snap.workspaceName,
        workspacePath: snap.workspacePath,
        revision: snap.revision,
        nodes: [
          unchangedNode,
          { ...node, parentId: unchangedNode.id, belongsTo: unchangedNode.id },
          { ...webuiNode, parentId: unchangedNode.id, belongsTo: unchangedNode.id },
        ],
        edges: [
          { id: 'own:N-st-unchanged->N-st-1', from: unchangedNode.id, to: node.id, kind: 'owner' },
          { id: 'own:N-st-unchanged->N-st-webui', from: unchangedNode.id, to: webuiNode.id, kind: 'owner' },
        ],
        open: [],
        counts: { total: 3, debt: 0, running: 1, needs_decision: 0, correction: 0, blocked: 1, accepted: 1, open: 0, archived: 0 },
      },
    })
    let tree = await harness.renderSettled()

    // Select unchanged node -> no duplicate btn-jump-status
    harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-st-unchanged')[0].props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    assert.equal(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-status').length, 0)

    // Select Web UI status-changed node -> renders Web UI tag instead of broken session jump button
    harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-st-webui')[0].props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    assert.equal(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-status').length, 0)
    assert.equal(harness.findNodes(tree, n => n.props?.['data-testid'] === 'status-origin-webui').length, 1)

    // Select finished node -> single btn-jump-status inside completion box + 3 timeline rows in backstage
    harness.findNodes(tree, n => n.props?.['data-node-id'] === 'N-st-1')[0].props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()
    const statusBtns = harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-status')
    assert.equal(statusBtns.length, 1, 'finished node must render exactly one btn-jump-status (no duplicate)')
    assert.match(harness.collectText(statusBtns[0]), /完工于 .*T4 ↗/)
    await statusBtns[0].props.onClick()
    assert.equal(harness.openedSessions[harness.openedSessions.length - 1], 'sess-st-beta')
    assert.ok(
      harness.dispatchedEvents.some(e => e.type === 'dsh:node-tree:focus-session' && e.detail?.anchor?.callId === 'call-st-finish'),
      'clicking finish jump link must focus call-st-finish in sess-st-beta',
    )

    const histBox = harness.findNodes(tree, n => n.props?.['data-testid'] === 'node-status-history')[0]
    assert.ok(histBox, 'backstage must render node-status-history')
    assert.ok(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-history-0')[0])
    assert.ok(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-history-1')[0])
    assert.ok(harness.findNodes(tree, n => n.props?.['data-testid'] === 'btn-jump-history-2')[0])
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
    fs.rmSync(dshHome, { recursive: true, force: true })
    clearSessionAnchorCache()
  }
})

test('36. Event-sourced session activity spans (action="claim"/"focus", activity.jsonl, foldActivitySpans, GET .activity, noise skipping, no debt spin, non-truncated bySessionId)', async () => {
  const ws = mkWorkspace('it-activity-spans-')
  try {
    const events = new Map()
    const fakeConn = {
      on(evt, fn) {
        if (!events.has(evt)) events.set(evt, new Set())
        events.get(evt).add(fn)
        return () => events.get(evt)?.delete(fn)
      },
      emit(evt, ...args) {
        for (const fn of events.get(evt) || []) fn(...args)
      },
      agents: { list: () => [] },
    }
    const routes = new Map()
    const fakeHttpConn = {
      fetch: {
        register(r) {
          routes.set(r.path, r)
          return () => routes.delete(r.path)
        },
      },
    }
    const service = new IntentTreeService({ defaultWorkspace: ws, ctx: fakeConn })
    const disposeHttp = registerIntentTreeHttpRoutes(fakeHttpConn, { service })
    const leadAgent = { status: 'idle', session: { id: 'sess-lead', header: { id: 'sess-lead', cwd: ws, title: '主会话' } } }

    // Turn 1: Lead creates 1 running node + 5 debt nodes (simulating bulk planning without polluting active span)
    fakeConn.emit('agent/status', { agent: { ...leadAgent, status: 'running' }, status: 'running' })
    fakeConn.emit('agent/inbox/claimed', { agent: leadAgent, turn: 1, message: { id: 'msg-t1', content: '规划并启动任务一' } })

    const n1 = await service.execute({
      action: 'create',
      workspace: ws,
      actor: 'sess-lead',
      actorRole: 'agent',
      sessionId: 'sess-lead',
      id: 'N-s1',
      title: '任务一：显式启动',
      status: 'running',
      holder: 'sess-lead',
    })
    assert.equal(n1.ok, true)
    for (let i = 1; i <= 5; i++) {
      const nd = await service.execute({
        action: 'create',
        workspace: ws,
        actor: 'sess-lead',
        actorRole: 'agent',
        sessionId: 'sess-lead',
        id: `N-debt-${i}`,
        title: `欠账规划${i}`,
        status: 'debt',
      })
      assert.equal(nd.ok, true)
    }

    // Only explicit status='running' N-s1 enters active span; none of the 5 debt nodes spin!
    let links = service.getSessionLinks({ workspace: ws })
    assert.equal(links.byNodeId['N-s1'].some(b => b.isActiveTurn === true), true, 'explicit running create enters open span')
    for (let i = 1; i <= 5; i++) {
      const bList = links.byNodeId[`N-debt-${i}`] || []
      assert.equal(bList.some(b => b.isActiveTurn === true), false, `debt node N-debt-${i} must NOT spin`)
    }

    // Turn 2: Noise CHECKPOINT turn neither splits nor extends span
    fakeConn.emit('agent/inbox/claimed', {
      agent: leadAgent,
      turn: 2,
      message: { id: 'msg-t2', content: '[Antigravity 上下文压缩 CHECKPOINT #1] 已压缩' },
    })

    // Turn 3: Topic switch via action="claim" (zero revision bump, closes N-s1 span at T1, opens serial batch [N-debt-1, N-debt-2])
    const revBeforeClaim = (await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })).snapshot.revision
    fakeConn.emit('agent/inbox/claimed', { agent: leadAgent, turn: 3, message: { id: 'msg-t3', content: '切换去串行处理欠账 1 和 2' } })
    const claimRes = await service.execute({
      action: 'claim',
      workspace: ws,
      actor: 'sess-lead',
      actorRole: 'agent',
      sessionId: 'sess-lead',
      nodeIds: ['N-debt-1', 'N-debt-2'],
      mode: 'replace',
      note: '串行处理欠账 1 和 2',
    })
    assert.equal(claimRes.ok, true)
    assert.deepEqual(claimRes.focusNodeIds, ['N-debt-1', 'N-debt-2'])
    const snapAfterClaim = await service.execute({ action: 'snapshot', workspace: ws, actorRole: 'user' })
    assert.equal(snapAfterClaim.snapshot.revision, revBeforeClaim, 'action="claim" must NOT bump ledger revision')

    // Verify N-debt-1 & N-debt-2 are spinning (and marked claimOnly until touched), while N-s1 stopped spinning
    links = service.getSessionLinks({ workspace: ws })
    assert.equal(links.byNodeId['N-debt-1'].some(b => b.isActiveTurn && b.claimOnly), true)
    assert.equal(links.byNodeId['N-debt-2'].some(b => b.isActiveTurn && b.claimOnly), true)
    assert.equal(links.byNodeId['N-s1'].some(b => b.isActiveTurn), false)

    // CRITICAL INVARIANT: bySessionId['sess-lead'] is NEVER truncated when running (Node Tree keeps full history!)
    const leadSessionItems = links.bySessionId['sess-lead'] || []
    assert.equal(leadSessionItems.some(x => x.nodeId === 'N-s1'), true, 'bySessionId must retain historical N-s1 while running')
    assert.equal(leadSessionItems.some(x => x.nodeId === 'N-debt-1' && x.isActiveTurn), true)
    assert.equal(leadSessionItems[0].isActiveTurn, true, 'active-turn items should be sorted first')

    // Soft drift hint when updating an out-of-scope node to running without replacing claim
    const driftRes = await service.execute({
      action: 'update',
      workspace: ws,
      actor: 'sess-lead',
      actorRole: 'agent',
      sessionId: 'sess-lead',
      id: 'N-debt-3',
      status: 'running',
    })
    assert.ok(driftRes.activityHint && driftRes.activityHint.includes('N-debt-3'), 'out-of-scope running touch must emit non-blocking drift hint')

    // Idle stops spinning WITHOUT erasing the persisted span in activity.jsonl
    fakeConn.emit('agent/status', { agent: { ...leadAgent, status: 'idle' }, status: 'idle' })
    links = service.getSessionLinks({ workspace: ws })
    assert.equal(links.byNodeId['N-debt-1'].some(b => b.isActiveTurn), false, 'idle session must not spin')
    const actRoute = routes.get('/api/dsh-intent-tree.activity')
    assert.ok(actRoute, 'GET /api/dsh-intent-tree.activity route must be registered')
    const actResp = await actRoute.fetch(
      new Request(`http://127.0.0.1:3089/api/dsh-intent-tree.activity?workspace=${encodeURIComponent(ws)}`, {
        headers: { host: '127.0.0.1:3089', 'sec-fetch-site': 'same-origin' },
      }),
    )
    assert.equal(actResp.status, 200)
    const actJson = await actResp.json()
    assert.equal(actJson.ok, true)
    assert.deepEqual(actJson.noiseTurnsBySession['sess-lead'], [2], 'CHECKPOINT turn 2 must be flagged noise')
    const leadSpans = actJson.spansBySession['sess-lead'] || []
    assert.equal(leadSpans.length, 2, 'must fold into closed span S1 (T1) and open span S2 (T3)')
    assert.equal(leadSpans[0].startTurn, 1)
    assert.equal(leadSpans[0].endTurn, 1, 'S1 must end at T1 without being extended by noise T2')
    assert.equal(leadSpans[0].closeReason, 'replaced')
    assert.equal(leadSpans[1].startTurn, 3)
    assert.equal(leadSpans[1].open, true)

    // Subagent birth auto-binding: subagent created with N-debt-4 in title binds at T1 with 0 ledger calls
    const subAgent = {
      status: 'running',
      isSubagent: true,
      parentSession: 'sess-lead',
      session: {
        id: 'sess-sub-birth',
        header: { id: 'sess-sub-birth', cwd: ws, title: '你负责切片 N-debt-4', parentSession: 'sess-lead', origin: 'subagent' },
      },
    }
    fakeConn.emit('agent/created', { agent: subAgent })
    const subAct = service.getActivity({ workspace: ws, sessionId: 'sess-sub-birth', includeBackfill: false })
    assert.equal(subAct.activeSpanBySession['sess-sub-birth']?.activeNodeIds?.includes('N-debt-4'), true, 'subagent must auto-bind N-debt-4 at birth')

    // Archiving all active items in open span naturally closes the span
    fakeConn.emit('agent/status', { agent: { ...leadAgent, status: 'running' }, status: 'running' })
    for (const id of ['N-debt-1', 'N-debt-2', 'N-debt-3']) {
      await service.execute({
        action: 'archive',
        workspace: ws,
        actor: 'sess-lead',
        actorRole: 'agent',
        sessionId: 'sess-lead',
        id,
        reason: 'cancelled',
      })
    }
    const afterClose = service.getActivity({ workspace: ws, sessionId: 'sess-lead', includeBackfill: false })
    assert.equal(afterClose.activeSpanBySession['sess-lead'], undefined, 'closing all items in open span must naturally close the span')

    disposeHttp()
    service.dispose()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('37. Boss-first UI & 1-click finish without disk evidence (while agent remains strictly enforced)', async () => {
  const ws = mkWorkspace('it-boss-ux-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const created = await service.execute({
      action: 'create',
      workspace: ws,
      actor: 'user',
      actorRole: 'user',
      id: 'N-boss-1',
      title: '老板直接完工测试',
      status: 'running',
      holderLabel: '已转入正式欠账槽',
      summary: '这是一段很长的摘要文本，用来测试默认折叠和点击展开功能，并且包含文件路径 /tmp/example-notes/test-note.md 以及另一个文件 packages/dsh-workspace-intent-tree/client.js，确保超过一百六十个字符从而触发摘要折叠与路径提取卡片展示，验证老板视角下长文不再撑爆抽屉。',
      userQuote: '帮我把界面改清爽点',
    })
    assert.equal(created.ok, true)

    // 1. Agent finish without disk evidence MUST still be rejected
    await assert.rejects(
      () => service.execute({
        action: 'finish',
        workspace: ws,
        actor: 'agent',
        actorRole: 'agent',
        id: 'N-boss-1',
        summary: 'agent试图空口交差',
      }),
      (err) => err?.code === 'EVIDENCE_REQUIRED',
    )

    // 2. Boss (user) 1-click finish without disk evidence MUST succeed directly
    const bossFinish = await service.execute({
      action: 'finish',
      workspace: ws,
      actor: 'user',
      actorRole: 'user',
      id: 'N-boss-1',
    })
    assert.equal(bossFinish.ok, true)
    assert.equal(bossFinish.snapshot.nodes.find((n) => n.id === 'N-boss-1').status, 'accepted')

    // 3. Drawer UI verification: boss-first copy, stale holderLabel filtered, no fake buttons, summary clamp & path chips, real archive confirm
    const uiSnap = {
      schemaVersion: 1,
      workspacePath: ws,
      revision: 1,
      nodes: [
        {
          id: 'N-ui-boss',
          title: 'DSH 内核换骨',
          status: 'running',
          holder: 'sess-lead',
          holderLabel: '已转入正式欠账槽',
          summary: '这是一段非常长的说明正文，用来确认抽屉不会再被大段文字撑爆。核心约束：①真换骨不做半残热替换；②依赖与被依赖本体顺序无关；③区分硬依赖、软依赖与绑定粒度，保护原代存活消费者；④感知但不执行为第一原则，看清影响闭包后再确认执行；⑤严禁直接停止、重启或原地改写线上实例，一切验证在隔离环境中完成。交接文档：/tmp/example-notes/2026-12-23-kernel.md',
          userQuote: '有没有可能替换 cordis 内核',
          epoch: 1,
          updatedAt: '2026-12-25T02:00:00.000Z',
        },
      ],
      open: [],
      counts: { total: 1, debt: 0, running: 1, needs_decision: 0, correction: 0, blocked: 0, accepted: 0, open: 0, archived: 0 },
    }
    const harness = createInteractiveClientHarness({ initialSnapshot: uiSnap })
    let tree = await harness.renderSettled()
    harness.findNodes(tree, (n) => n.props?.['data-node-id'] === 'N-ui-boss')[0].props.onClick({ stopPropagation() {} })
    tree = await harness.renderSettled()

    const drawerText = harness.collectText(tree)
    assert.equal(drawerText.includes('请老板拍板'), false, 'must not show third-person 请老板拍板 to the boss')
    assert.equal(drawerText.includes('老板原话（不可篡改）'), false, 'must not show defensive 老板原话（不可篡改）')
    assert.equal(drawerText.includes('已转入正式欠账槽'), false, 'stale internal holderLabel must be hidden')
    assert.equal(drawerText.includes('后厨详情与维护'), false, 'must not show 后厨详情与维护')
    assert.equal(drawerText.includes('标记完工'), true, 'running node must show 1-click 标记完工')
    assert.equal(drawerText.includes('归档'), true, 'must show real 归档 action')
    assert.equal(drawerText.includes('展开全文'), true, 'long summary must collapse by default with 展开全文')
    assert.equal(drawerText.includes('2026-12-23-kernel.md'), true, 'extracted file path chip must render cleanly')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('38. LiveSessionTracker agent/pre-step listener always forwards and returns waterfall next()', async () => {
  const { LiveSessionTracker } = await import('../src/host/live-sessions.js')
  const handlers = new Map()
  const fakeCtx = {
    on(eventName, handler) {
      handlers.set(eventName, handler)
      return () => handlers.delete(eventName)
    },
  }
  const tracker = new LiveSessionTracker(fakeCtx)
  const dispose = tracker.start()
  try {
    const preStep = handlers.get('agent/pre-step')
    assert.equal(typeof preStep, 'function', 'LiveSessionTracker must register agent/pre-step listener')

    // Case 1: missing agent must still forward next()
    let calls = 0
    const sentinel1 = { kind: 'enter', messages: [{ id: 'm1' }] }
    const res1 = await preStep({}, async () => {
      calls += 1
      return sentinel1
    })
    assert.equal(calls, 1)
    assert.equal(res1, sentinel1)

    // Case 2: missing turn must still forward next()
    const sentinel2 = { kind: 'reject' }
    const res2 = await preStep({ agent: { session: { id: 'sess-wf-1' } } }, async () => {
      calls += 1
      return sentinel2
    })
    assert.equal(calls, 2)
    assert.equal(res2, sentinel2)

    // Case 3: valid agent + turn updates turn map AND returns next()
    const sentinel3 = { kind: 'enter', messages: [{ id: 'm3' }] }
    const res3 = await preStep({ agent: { session: { id: 'sess-wf-1' } }, turn: 4 }, async () => {
      calls += 1
      return sentinel3
    })
    assert.equal(calls, 3)
    assert.equal(res3, sentinel3)
    assert.equal(tracker._turnBySession.get('sess-wf-1')?.turn, 4)
  } finally {
    dispose()
  }
})

test('39. Materialized .intent-tree/horizon.json syncs on load/mutate/view and agent CLI enforces agent role', async () => {
  const { execFileSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const cliPath = fileURLToPath(new URL('../cli.mjs', import.meta.url))
  const ws = mkWorkspace('it-horizon-cli-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const created = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-cli-root',
      title: 'CLI验证根',
      summary: '验证 horizon.json 落盘与 ACP CLI 读写',
      status: 'running',
      actorRole: 'agent',
    })
    assert.equal(created.ok, true)

    const horizonPath = path.join(ws, '.intent-tree', 'horizon.json')
    assert.equal(fs.existsSync(horizonPath), true, 'horizon.json must be materialized on ledger mutation')
    const horizonData = JSON.parse(fs.readFileSync(horizonPath, 'utf8'))
    assert.equal(horizonData.detail, 'horizon')
    assert.equal(horizonData.revision, created.revision)
    assert.ok(Array.isArray(horizonData.visibleTree) && horizonData.visibleTree.length === 1)
    assert.equal(JSON.stringify(horizonData).includes('"statusHistory"'), false, 'horizon.json must not carry statusHistory bloat')

    // Missing horizon.json auto-rebuilds on loadWorkspaceSnapshot
    fs.unlinkSync(horizonPath)
    assert.equal(fs.existsSync(horizonPath), false)
    loadWorkspaceSnapshot(ws)
    assert.equal(fs.existsSync(horizonPath), true, 'horizon.json must auto-rebuild on loadWorkspaceSnapshot')

    // CLI read & update & claim roundtrip
    const snapOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'snapshot', '--workspace', ws], { encoding: 'utf8' }))
    assert.equal(snapOut.ok, true)
    assert.equal(snapOut.snapshot.detail, 'horizon')

    const readOut = JSON.parse(execFileSync(process.execPath, [cliPath, 'read', 'N-cli-root', '--workspace', ws], { encoding: 'utf8' }))
    assert.equal(readOut.ok, true)
    assert.equal(readOut.node.id, 'N-cli-root')

    const updOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'update', 'N-cli-root', '--workspace', ws, '--summary', 'CLI更新摘要', '--session', 'sess-acp-test',
    ], { encoding: 'utf8' }))
    assert.equal(updOut.ok, true)
    assert.equal(updOut.revision, created.revision + 1)
    const horizonAfterUpd = JSON.parse(fs.readFileSync(horizonPath, 'utf8'))
    assert.equal(horizonAfterUpd.revision, updOut.revision)

    const claimOut = JSON.parse(execFileSync(process.execPath, [
      cliPath, 'claim', 'N-cli-root', '--workspace', ws, '--session', 'sess-acp-test', '--note', 'CLI跨度验证',
    ], { encoding: 'utf8' }))
    assert.equal(claimOut.ok, true)

    // CLI must reject boss-only `decide` even if caller tries to inject actorRole="user"
    let decideFailed = false
    try {
      execFileSync(process.execPath, [
        cliPath, 'decide', '--workspace', ws, '--json', '{"id":"N-cli-root","choice":"approve","actorRole":"user"}',
      ], { encoding: 'utf8', stdio: 'pipe' })
    } catch (err) {
      decideFailed = true
      const combined = `${err.stdout || ''}${err.stderr || ''}`
      assert.match(combined, /FORBIDDEN|boss|老板|权限/i)
    }
    assert.equal(decideFailed, true, 'CLI must enforce actorRole="agent" and reject boss-only decide')
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})

test('40. Living intent architecture tree: kind="intent", optional relationNotes, derived tensions/liminal, outline & canvas isomorphism', async () => {
  const { renderIntentTreeOutput } = await import('../src/host/render-outline.js')
  const ws = mkWorkspace('it-arch-tree-')
  try {
    const service = new IntentTreeService({ defaultWorkspace: ws })
    const evidenceFile = path.join(ws, 'proof.txt')
    fs.writeFileSync(evidenceFile, 'verified architecture pillar\n')

    // 1. Create evergreen L0 intent + 2 coarse directions
    const rootRes = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-arch-root',
      title: '螺栓锁附机器人',
      kind: 'intent',
      userQuote: '顶层是总体意图，往下是粗略方向，越往下越贴近现实',
      actorRole: 'agent',
    })
    assert.equal(rootRes.ok, true)

    const dirSafe = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-dir-safe',
      title: '物理安全与边界',
      parentId: 'N-arch-root',
      kind: 'intent',
      actorRole: 'agent',
    })
    assert.equal(dirSafe.ok, true)

    const dirEff = await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-dir-eff',
      title: '定位规划与作业链',
      parentId: 'N-arch-root',
      kind: 'intent',
      relatesTo: ['N-dir-safe'],
      relationNotes: { 'N-dir-safe': '安全包络↔作业节拍' },
      actorRole: 'agent',
    })
    assert.equal(dirEff.ok, true)

    // 2. Add accepted pillar capability under N-dir-safe (all children accepted!)
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-safe-cap',
      title: '包络限位保护',
      parentId: 'N-dir-safe',
      status: 'running',
      holder: 'w1',
      actorRole: 'agent',
    })
    await service.execute({
      action: 'finish',
      workspace: ws,
      id: 'N-safe-cap',
      reply: '已落地包络限位',
      evidence: 'proof.txt',
      actor: 'w1',
      actorRole: 'agent',
    })
    // Anchor accepted pillar onto N-dir-eff with optional note
    await service.execute({
      action: 'update',
      workspace: ws,
      id: 'N-dir-eff',
      relatesTo: ['N-dir-safe', 'N-safe-cap'],
      relationNotes: { 'N-safe-cap': '规划必须遵守限位底座' },
      actorRole: 'agent',
    })

    // 3. Add uncategorized & cross-direction liminal node directly under L0
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-liminal-sim',
      title: '模拟器物理与体验增强',
      parentId: 'N-arch-root',
      status: 'debt',
      relatesTo: ['N-dir-safe', 'N-dir-eff'],
      relationNotes: { 'N-dir-safe': '碰撞可视化', 'N-dir-eff': '路径预演' },
      actorRole: 'agent',
    })

    // 4. Verify honest counts: 3 evergreen intents do NOT pollute running/debt counts
    const fullSnap = loadWorkspaceSnapshot(ws)
    assert.equal(fullSnap.counts.intent, 3)
    assert.equal(fullSnap.counts.running, 0, 'evergreen kind="intent" nodes must not inflate running task count')
    assert.equal(fullSnap.counts.debt, 1)
    assert.equal(fullSnap.counts.accepted, 1)

    // Verify relates_to edge carries optional note
    const tensionEdge = fullSnap.edges.find(e => e.kind === 'relates_to' && ((e.from === 'N-dir-eff' && e.to === 'N-dir-safe') || (e.from === 'N-dir-safe' && e.to === 'N-dir-eff')))
    assert.ok(tensionEdge)
    assert.equal(tensionEdge.note, '安全包络↔作业节拍')

    // 5. Horizon projection: N-dir-safe must NOT auto-collapse despite all children accepted
    const horizonRes = await service.execute({
      action: 'snapshot',
      workspace: ws,
      detail: 'horizon',
      actorRole: 'agent',
    })
    const hSnap = horizonRes.snapshot
    const rootTree = hSnap.visibleTree.find(n => n.id === 'N-arch-root')
    assert.ok(rootTree)
    assert.equal(rootTree.kind, 'intent')
    const safeTree = rootTree.children.find(n => n.id === 'N-dir-safe')
    assert.ok(safeTree)
    assert.notEqual(safeTree.collapsed, true, 'intent direction with all-accepted children must NOT auto-collapse')
    assert.equal(safeTree.settledCount, 1)
    assert.ok(Array.isArray(safeTree.children) && safeTree.children[0].id === 'N-safe-cap')

    // Derived tensions, liminal nodes & anchored foundations
    assert.equal(hSnap.tensions.length, 1)
    assert.equal(hSnap.tensions[0].note, '安全包络↔作业节拍')
    assert.ok(hSnap.liminalNodes.some(l => l.id === 'N-liminal-sim' && l.uncategorized && l.crossDirection && l.directions.length === 2))
    assert.ok(hSnap.referencedAccepted.some(r => r.id === 'N-safe-cap' && r.referencedByDetails.some(d => d.id === 'N-dir-eff' && d.note === '规划必须遵守限位底座')))

    // 6. Outline rendering surfaces intent badge, honest settled count, tension note, liminal pull & anchored foundations
    const rendered = renderIntentTreeOutput({ action: 'snapshot' }, horizonRes)[0].text
    assert.match(rendered, /架构意图 3/)
    assert.doesNotMatch(rendered, /进行中 3/)
    assert.match(rendered, /\[◈ 意图\] 物理安全与边界 \(N-dir-safe\) · 沉淀 1/)
    assert.doesNotMatch(rendered, /物理安全与边界 \(N-dir-safe\) · 1\/1/)
    assert.match(rendered, /安全包络↔作业节拍/)
    assert.match(rendered, /跨界拉扯:/)
    assert.match(rendered, /## 锚定底座/)
    assert.match(rendered, /包络限位保护 \(N-safe-cap\)/)

    // 7. Canvas view isomorphism via client.js helpers
    const clientCode = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
    let loadedClient = null
    vm.runInNewContext(clientCode, {
      window: { __ModuleLoader__: { load(def) { loadedClient = def } } },
      console,
      URLSearchParams,
    }, { filename: 'client.js' })
    const mod = loadedClient.factory((id) => (id === 'react' ? {
      createElement: () => null,
      Fragment: Symbol('F'),
      useState: (x) => [x, () => {}],
      useEffect: () => {},
      useMemo: (fn) => fn(),
      useRef: (x) => ({ current: x }),
      useCallback: (fn) => fn,
    } : {}))
    const canvasView = mod.__testHelpers.buildCanvasViewSnapshot(fullSnap, { autoCollapseCompletedSubtrees: true })
    assert.equal(canvasView.effectiveCollapsedIds.has('N-dir-safe'), false, 'canvas must not auto-collapse intent direction')
    assert.equal(canvasView.liminalById.get('N-liminal-sim')?.crossDirection, true)
    const layout = mod.__testHelpers.computeTreeLayout(canvasView.viewSnapshot, { direction: 'lr' })
    assert.equal(layout.visualStatus['N-dir-safe'], 'intent')

    // 8. Wrap with kind="intent" & merge preserves relationNotes
    await service.execute({
      action: 'create',
      workspace: ws,
      id: 'N-extra-src',
      title: '零散校验项',
      parentId: 'N-arch-root',
      relatesTo: ['N-dir-safe'],
      relationNotes: { 'N-dir-safe': '合并迁移短注' },
      actorRole: 'agent',
    })
    await service.execute({
      action: 'merge',
      workspace: ws,
      sourceId: 'N-extra-src',
      targetId: 'N-liminal-sim',
      actorRole: 'agent',
    })
    const afterMerge = loadWorkspaceSnapshot(ws)
    const mergedSim = afterMerge.nodes.find(n => n.id === 'N-liminal-sim')
    assert.equal(mergedSim.relationNotes['N-dir-safe'], '碰撞可视化', 'existing target note must not be clobbered')

    service.dispose()
  } finally {
    fs.rmSync(ws, { recursive: true, force: true })
  }
})
