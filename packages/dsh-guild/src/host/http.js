import { randomUUID } from 'node:crypto'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function errorResponse(err) {
  const status = err?.code === 'INVALID_INPUT' || err?.code === 'INVALID_KIND' || err?.code === 'MISSING_ACTOR'
    ? 400
    : err?.code === 'UNKNOWN_TICKET'
      ? 404
      : err?.code === 'STALE_EPOCH'
        || err?.code === 'STALE_VIEW'
        || err?.code === 'HOLDER_CHANGED'
        || err?.code === 'ALREADY_CLAIMED'
        || err?.code === 'TICKET_BLOCKED'
        || err?.code === 'TICKET_NOT_IN_POOL'
        || err?.code === 'TICKET_CLOSED'
        ? 409
        : 500
  return jsonResponse(
    {
      ok: false,
      error: {
        code: err?.code ?? 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
        ...(err?.details ? { details: err.details } : {}),
      },
    },
    status,
  )
}

async function readJsonBody(request) {
  const text = await request.text()
  if (!text.trim()) return {}
  return JSON.parse(text)
}

function getService(ctx, name) {
  if (!ctx) return undefined
  if (typeof ctx.get === 'function') {
    try {
      return ctx.get(name)
    } catch {
      return undefined
    }
  }
  return ctx[name]
}

function resolveEffectiveBaseUrl(request, config) {
  if (typeof config?.baseUrl === 'string' && config.baseUrl.trim()) {
    return config.baseUrl.trim()
  }
  const host = request?.headers?.get?.('host')
  if (host && /^[a-zA-Z0-9._:-]+$/.test(host)) {
    const proto = request?.headers?.get?.('x-forwarded-proto') || 'http'
    return `${proto}://${host}`
  }
  return undefined
}

function compactText(text, maxLen = 60) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`
}

function buildSpawnBrief(node, customBrief = '') {
  const lines = [
    `[冒险者公会 · 接手任务 ${node.id}]`,
    '',
    `你已被指派并认领公会票据 \`${node.id}\`：`,
    `- 当前任务：${node.task}`,
  ]

  const intent = Array.isArray(node.intent) ? node.intent : []
  if (intent.length > 0) {
    lines.push('')
    lines.push('意图脉络（从根目标到本票）：')
    for (let i = 0; i < intent.length; i++) {
      const layer = intent[i]
      const role = i === 0 ? '根目标' : i === intent.length - 1 ? '直接父票' : `上游 L${i}`
      lines.push(`- ${role} \`${layer.id}\`：${layer.task || layer.original || ''}`)
      if (layer.resume) lines.push(`  - 汇合目的：${layer.resume}`)
      for (const corr of layer.corrections ?? []) {
        lines.push(`  - [事实更正] ${corr.text}`)
      }
    }
  }

  if (node.original) {
    lines.push('')
    lines.push(`用户原话：`)
    lines.push(`> ${String(node.original).replace(/\n/g, '\n> ')}`)
  }

  if (customBrief && String(customBrief).trim()) {
    lines.push('')
    lines.push(`接手补充说明：${String(customBrief).trim()}`)
  }

  lines.push('')
  lines.push(`请先用 \`guild_view\`（scope="node", id="${node.id}"）核对最新上下文再开工；完成后请用 \`guild_desk\`（action="finish"）交差，或发现新阻塞/范围变化时及时汇报。`)
  return lines.join('\n')
}

/**
 * Build per-session badge summary for the left sidebar session list.
 */
function buildSessionBadges(snapshot, presenceSnapshot) {
  const badges = {}
  const ensure = (sid) => {
    if (!badges[sid]) {
      badges[sid] = {
        sessionId: sid,
        heldCount: 0,
        blockedCount: 0,
        pendingJoinCount: 0,
        correctionCount: 0,
        presence: presenceSnapshot.sessions[sid]?.state ?? 'unloaded',
      }
    }
    return badges[sid]
  }

  for (const t of snapshot.activeTickets ?? []) {
    if (!t.holder || t.holder === 'guild') continue
    const b = ensure(t.holder)
    b.heldCount += 1
    if (t.blocker) b.blockedCount += 1
    const hasCorr = (t.intent ?? []).some(layer => (layer.corrections?.length ?? 0) > 0)
    if (hasCorr) b.correctionCount += 1
  }

  for (const p of snapshot.allPending ?? []) {
    if (!p.holder || p.holder === 'guild') continue
    const b = ensure(p.holder)
    b.pendingJoinCount += 1
  }

  return badges
}

/**
 * Build model catalog from sessionController.modelCatalog() or direct llm service fallback.
 */
async function loadModelCatalog(ctx) {
  const sessionController = getService(ctx, 'sessionController')
  if (sessionController && typeof sessionController.modelCatalog === 'function') {
    try {
      return await sessionController.modelCatalog()
    } catch {}
  }

  const llm = getService(ctx, 'llm')
  const defaultModelSvc = getService(ctx, 'agentDefaultModel')
  const defaultSelection = typeof defaultModelSvc?.currentSelection === 'function'
    ? defaultModelSvc.currentSelection()
    : null

  if (!llm || typeof llm.listProviders !== 'function') {
    return { default: defaultSelection, routableProviders: [], groups: [], failures: [] }
  }

  const providers = llm.listProviders() ?? []
  const groups = []
  const failures = []

  await Promise.all(providers.map(async (provider) => {
    try {
      const models = (await llm.listModels(provider.id)) ?? []
      const entries = await Promise.all(models.map(async (model) => {
        let reasoning
        if (typeof llm.resolveModelInfo === 'function') {
          try {
            const resolved = await llm.resolveModelInfo(provider.id, model.id)
            if (resolved?.reasoning?.efforts?.length) {
              reasoning = {
                efforts: resolved.reasoning.efforts.map(e => ({
                  id: e.id,
                  name: e.name ?? e.id,
                  ...(e.description ? { description: e.description } : {}),
                })),
                ...(resolved.reasoning.defaultEffort ? { defaultEffort: resolved.reasoning.defaultEffort } : {}),
              }
            }
          } catch {}
        }
        return {
          id: model.id,
          name: model.name ?? model.id,
          ...(model.description ? { description: model.description } : {}),
          ...(reasoning ? { reasoning } : {}),
          ...(model.badge ? { badge: model.badge } : {}),
        }
      }))
      if (entries.length > 0) {
        groups.push({ id: provider.id, name: provider.name ?? provider.id, models: entries })
      }
    } catch (err) {
      failures.push({
        id: provider.id,
        name: provider.name ?? provider.id,
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }))

  return {
    default: defaultSelection,
    routableProviders: groups.map(g => g.id),
    groups,
    failures,
  }
}

/**
 * Apply model selection strictly to a single Session's Agent without touching agentDefaultModel.
 */
async function applySessionModelInProcess(ctx, { sessionId, provider, model, reasoningEffort }) {
  if (!sessionId || !provider || !model) {
    throw Object.assign(new Error('sessionId, provider, and model are required'), { code: 'INVALID_INPUT' })
  }

  let agent = getService(ctx, 'agents')?.get?.(sessionId)
  if (!agent) {
    const sc = getService(ctx, 'sessionController')
    if (sc && typeof sc.resolveAgent === 'function') {
      const resolved = await sc.resolveAgent(sessionId)
      if (resolved && 'agent' in resolved) {
        agent = resolved.agent
      } else if (resolved && 'error' in resolved) {
        throw resolved.error
      }
    }
  }

  if (!agent?.model?.select) {
    throw new Error(`Session "${sessionId}" has no live in-process agent.model.select`)
  }

  const selected = {
    provider: String(provider),
    model: String(model),
    ...(reasoningEffort ? { reasoningEffort: String(reasoningEffort) } : {}),
  }

  const llm = getService(ctx, 'llm')
  if (llm && typeof llm.resolveCallConfig === 'function') {
    await llm.resolveCallConfig(selected)
  }

  agent.model.select(selected)
  return { ok: true, via: 'in-process', selected }
}

/**
 * Register authenticated HTTP routes under `/api/dsh-guild.*` via DSH `connection.fetch.register`.
 */
export function registerGuildHttpRoutes(connection, { ctx, guildDir, core, indexCache, presence, config = {} }) {
  const disposers = []

  function resolveSessionTitlesFast(sessionIds, snapshot) {
    const titles = {}
    // 1. Reuse archived shift titles already stored in guild snapshot (0ms)
    for (const shift of snapshot.todayArchivedShifts ?? []) {
      if (shift?.sessionId && shift?.archivedTitle) {
        titles[shift.sessionId] = String(shift.archivedTitle)
      }
    }
    const fdActive = snapshot.frontdesk?.frontdesk
    if (fdActive?.sessionId && fdActive?.title) {
      titles[fdActive.sessionId] = String(fdActive.title)
    }
    // 2. Read in-memory titles from loaded agents on this instance (0ms)
    try {
      const agents = getService(ctx, 'agents')
      if (agents && typeof agents.list === 'function') {
        for (const a of agents.list()) {
          const sid = a?.session?.id ?? a?.session?.header?.id
          const title = a?.session?.header?.title ?? a?.session?.title
          if (sid && title && sessionIds.includes(sid)) {
            titles[sid] = String(title)
          }
        }
      }
    } catch {}
    return titles
  }

  function makeFrontdeskRpcOptions() {
    return {
      ...(config.rpcOptions ?? {}),
      applyModelSelection: async ({ sessionId, provider, model, reasoningEffort }) => {
        try {
          return await applySessionModelInProcess(ctx, { sessionId, provider, model, reasoningEffort })
        } catch (err) {
          if (typeof config?.rpcOptions?.applyModelSelection === 'function') {
            return config.rpcOptions.applyModelSelection({ sessionId, provider, model, reasoningEffort })
          }
          throw err
        }
      },
    }
  }

  const mount = (routePath, methods, handler) => {
    disposers.push(
      connection.fetch.register({
        path: routePath,
        methods,
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            const url = new URL(request.url, 'http://localhost')
            return await handler(request, url)
          } catch (err) {
            return errorResponse(err)
          }
        },
      }),
    )
  }

  // GET /api/dsh-guild.board — complete board snapshot + local instance presence + sidebar session badges
  mount('/api/dsh-guild.board', ['GET'], async () => {
    const snapshot = await indexCache.getBoardSnapshot()
    const referencedSessions = new Set()
    for (const t of snapshot.tickets ?? []) {
      if (t.holder && t.holder !== 'guild') referencedSessions.add(t.holder)
      if (t.origin?.originSessionId) referencedSessions.add(t.origin.originSessionId)
    }
    for (const r of snapshot.roots ?? []) {
      if (r.origin?.originSessionId) referencedSessions.add(r.origin.originSessionId)
    }
    const fdSessionId = snapshot.frontdesk?.frontdesk?.sessionId ?? snapshot.frontdesk?.sessionId
    if (fdSessionId) referencedSessions.add(fdSessionId)

    const sessionList = Array.from(referencedSessions)
    const presenceSnapshot = presence.snapshotAll(sessionList)
    const sessionBadges = buildSessionBadges(snapshot, presenceSnapshot)
    const sessionTitles = resolveSessionTitlesFast(sessionList, snapshot)

    return jsonResponse({
      ok: true,
      ...snapshot,
      presence: presenceSnapshot,
      sessionBadges,
      sessionTitles,
    })
  })

  // GET /api/dsh-guild.options — available Agent Presets, Provider/Model catalog, Workspaces & current frontdesk config
  mount('/api/dsh-guild.options', ['GET'], async () => {
    const [modelCatalog, snapshot] = await Promise.all([
      loadModelCatalog(ctx),
      indexCache.getBoardSnapshot(),
    ])

    let presets = []
    let defaultPresetId = 'standard'
    const presetsSvc = getService(ctx, 'agentPresets')
    if (presetsSvc) {
      if (typeof presetsSvc.defaultId === 'string' && presetsSvc.defaultId) {
        defaultPresetId = presetsSvc.defaultId
      }
      if (typeof presetsSvc.list === 'function') {
        try {
          const list = (await presetsSvc.list()) ?? []
          presets = list.map(p => ({
            id: p.id,
            name: p.name ?? p.id,
            ...(p.description ? { description: p.description } : {}),
            ...(p.order !== undefined ? { order: p.order } : {}),
            ...(p.broken ? { broken: p.broken } : {}),
            isDefault: p.id === defaultPresetId,
          }))
        } catch {}
      }
    }

    let workspaces = []
    const wsSvc = getService(ctx, 'workspaceRegistry')
    if (wsSvc && typeof wsSvc.list === 'function') {
      try {
        workspaces = (wsSvc.list() ?? []).map(w => ({
          id: w.id,
          path: w.path,
          title: w.title ?? w.path,
        }))
      } catch {}
    }

    const fd = snapshot.frontdesk?.frontdesk ?? null

    return jsonResponse({
      ok: true,
      defaultCwd: process.cwd(),
      defaultPresetId,
      presets,
      modelCatalog,
      workspaces,
      frontdeskConfig: fd
        ? {
            active: Boolean(fd.active),
            sessionId: fd.sessionId ?? null,
            shiftId: fd.shiftId ?? null,
            agentPreset: fd.agentPreset ?? defaultPresetId,
            provider: fd.provider ?? '',
            model: fd.model ?? '',
            reasoningEffort: fd.reasoningEffort ?? '',
            maxLetters: fd.maxLetters ?? 10,
            cwd: fd.cwd ?? process.cwd(),
            lastModelApplyError: fd.lastModelApplyError ?? null,
          }
        : null,
    })
  })

  // GET /api/dsh-guild.ticket?id=T-... — single node full intent stack
  mount('/api/dsh-guild.ticket', ['GET'], async (_req, url) => {
    const id = url.searchParams.get('id')?.trim()
    if (!id) {
      return jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: 'Missing id query parameter' } }, 400)
    }
    const bundle = await indexCache.getLedgerBundle()
    if (!bundle.ledger.has(id)) {
      return jsonResponse({ ok: false, error: { code: 'UNKNOWN_TICKET', message: `Unknown node: ${id}` } }, 404)
    }
    const node = bundle.ledger.view(id, { includeIntent: true })
    const holderPresence = node.holder && node.holder !== 'guild'
      ? presence.getSessionPresence(node.holder)
      : null
    return jsonResponse({
      ok: true,
      revision: bundle.revision,
      node,
      holderPresence,
    })
  })

  // POST /api/dsh-guild.action — ordinary desk operations (same shared dispatch as agent tools)
  mount('/api/dsh-guild.action', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const effectiveBaseUrl = resolveEffectiveBaseUrl(req, config)
    const res = await core.dispatch.dispatchDeskAction({
      guildDir,
      kind: body.action || body.kind,
      actor: body.actor || 'user',
      cwd: body.cwd || process.cwd(),
      baseUrl: effectiveBaseUrl,
      deliver: config.deliver !== false,
      forceFrontdesk: Boolean(body.forceFrontdesk),
      idempotencyKey: body.idempotencyKey,
      summary: body.summary,
      quote: body.quote,
      group: body.group,
      epoch: body.epoch,
      ticket: body.ticket,
      expectedEpoch: body.expectedEpoch,
      expectedIntentRevision: body.expectedIntentRevision,
      note: body.note,
      parent: body.parent,
      pool: body.pool,
      resume: body.resume,
      source: body.source,
      target: body.target,
      task: body.task,
      status: body.status,
      reply: body.reply,
      conditions: body.conditions,
      evidence: body.evidence,
      id: body.id,
      amendKind: body.amendKind,
      text: body.text,
      ref: body.ref,
      rpcOptions: makeFrontdeskRpcOptions(),
    })
    indexCache.invalidate()
    return jsonResponse({ ok: true, ...res })
  })

  // POST /api/dsh-guild.frontdesk — manage frontdesk routing settings, shift rotation, and mailbox drain
  mount('/api/dsh-guild.frontdesk', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const op = String(body.op || '').trim()
    const effectiveBaseUrl = resolveEffectiveBaseUrl(req, config)
    const rpcOptions = makeFrontdeskRpcOptions()

    let result
    if (op === 'updateSettings') {
      result = await core.frontdesk.updateFrontdeskSettings({
        guildDir,
        agentPreset: body.agentPreset,
        provider: body.provider,
        model: body.model,
        reasoningEffort: body.reasoningEffort,
        maxLetters: body.maxLetters,
        rotateNow: Boolean(body.rotateNow),
        baseUrl: effectiveBaseUrl,
        rpcOptions,
      })
    } else if (op === 'rotate') {
      result = await core.frontdesk.rotateFrontdeskShift({
        guildDir,
        summary: body.summary ? String(body.summary) : '',
        force: Boolean(body.force),
        baseUrl: effectiveBaseUrl,
        rpcOptions,
      })
    } else if (op === 'drain') {
      const drained = await core.frontdesk.drainDeferredLetters({
        guildDir,
        baseUrl: effectiveBaseUrl,
        rpcOptions,
      })
      result = { drained }
    } else if (op === 'ensure') {
      result = await core.frontdesk.ensureFrontdeskSession({
        guildDir,
        baseUrl: effectiveBaseUrl,
        rpcOptions,
      })
    } else {
      return jsonResponse(
        { ok: false, error: { code: 'INVALID_INPUT', message: `Unsupported frontdesk op: ${op || '(empty)'}` } },
        400,
      )
    }

    indexCache.invalidate()
    const status = await core.frontdesk.getFrontdeskStatus(guildDir)
    return jsonResponse({
      ok: true,
      op,
      result,
      frontdesk: status,
    })
  })

  // POST /api/dsh-guild.spawn-claim — create a fresh DSH Session, bind optional model, claim a pool ticket, and send a kickoff brief
  mount('/api/dsh-guild.spawn-claim', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const ticketId = String(body.ticketId || body.ticket || '').trim()
    if (!ticketId) {
      return jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: 'ticketId is required' } }, 400)
    }

    // 1. Pre-validate ticket BEFORE creating any new session so failed claims never leave orphan sessions.
    const bundle = await indexCache.getLedgerBundle()
    if (!bundle.ledger.has(ticketId)) {
      return jsonResponse({ ok: false, error: { code: 'UNKNOWN_TICKET', message: `Unknown ticket: ${ticketId}` } }, 404)
    }
    const node = bundle.ledger.view(ticketId, { includeIntent: true })
    if (node.kind !== 'ticket') {
      return jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: `${ticketId} is not a claimable ticket` } }, 400)
    }
    if (node.result) {
      return jsonResponse({ ok: false, error: { code: 'TICKET_CLOSED', message: `Ticket ${ticketId} is already ${node.result.status}` } }, 409)
    }
    if (node.holder !== core.GUILD_POOL) {
      return jsonResponse(
        { ok: false, error: { code: 'TICKET_NOT_IN_POOL', message: `Ticket ${ticketId} is currently held by ${node.holder}` } },
        409,
      )
    }
    if (node.blocker && !body.allowBlocked) {
      return jsonResponse(
        { ok: false, error: { code: 'TICKET_BLOCKED', message: `Ticket ${ticketId} is blocked: ${node.blocker.text}` } },
        409,
      )
    }
    if (body.expectedEpoch !== undefined && body.expectedEpoch !== null && Number(body.expectedEpoch) !== node.epoch) {
      return jsonResponse(
        {
          ok: false,
          error: {
            code: 'STALE_EPOCH',
            message: `Ticket ${ticketId} epoch changed (expected ${body.expectedEpoch}, actual ${node.epoch})`,
          },
        },
        409,
      )
    }
    if (body.expectedIntentRevision && String(body.expectedIntentRevision) !== node.intentRevision) {
      return jsonResponse(
        {
          ok: false,
          error: {
            code: 'STALE_VIEW',
            message: `Ticket ${ticketId} intent revision changed; refresh before claiming`,
          },
        },
        409,
      )
    }

    // 2. Resolve workspaceId / cwd
    const effectiveBaseUrl = resolveEffectiveBaseUrl(req, config)
    const wsSvc = getService(ctx, 'workspaceRegistry')
    const sc = getService(ctx, 'sessionController')
    let workspaceId = body.workspaceId ? String(body.workspaceId).trim() : undefined
    let resolvedCwd = body.cwd ? String(body.cwd).trim() : ''

    if (!workspaceId && resolvedCwd && wsSvc && typeof wsSvc.list === 'function') {
      try {
        const match = (wsSvc.list() ?? []).find(w => w.path === resolvedCwd)
        if (match) workspaceId = match.id
      } catch {}
    }
    if (workspaceId && !resolvedCwd && wsSvc && typeof wsSvc.get === 'function') {
      try {
        resolvedCwd = wsSvc.get(workspaceId)?.path || ''
      } catch {}
    }
    if (!workspaceId && !resolvedCwd) {
      resolvedCwd = process.cwd()
    }

    const agentPreset = body.agentPreset ? String(body.agentPreset).trim() : undefined

    // 3. Create Session (prefer in-process sessionController, fallback to DSH RPC)
    const createReq = workspaceId
      ? { workspaceId, ...(agentPreset ? { agentPreset } : {}) }
      : { cwd: resolvedCwd, ...(agentPreset ? { agentPreset } : {}) }

    let created
    if (sc && typeof sc.create === 'function') {
      created = await sc.create(createReq)
    } else if (core.rpc?.createSession) {
      created = await core.rpc.createSession(effectiveBaseUrl, createReq, config.rpcOptions)
    } else {
      throw new Error('No session creation backend available')
    }

    const sessionId = created.sessionId
    const title = `公会 · ${compactText(node.task, 36)}`

    // Best-effort title assignment
    try {
      if (sc && typeof sc.rename === 'function') {
        await sc.rename({ sessionId, title })
      } else if (core.rpc?.renameSession && config.deliver !== false) {
        await core.rpc.renameSession(effectiveBaseUrl, { sessionId, title }, config.rpcOptions)
      }
    } catch {}

    // 4. Optional per-session model selection (never mutates global agentDefaultModel when applied in-process)
    let modelApplied = null
    const reqProvider = body.provider ? String(body.provider).trim() : ''
    const reqModel = body.model ? String(body.model).trim() : ''
    const reqReasoning = body.reasoningEffort ? String(body.reasoningEffort).trim() : undefined
    if (reqProvider && reqModel) {
      try {
        modelApplied = await applySessionModelInProcess(ctx, {
          sessionId,
          provider: reqProvider,
          model: reqModel,
          reasoningEffort: reqReasoning,
        })
      } catch (err) {
        modelApplied = { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    }

    // 5. Claim ticket through unified dispatch (machine fast-path when mailbox is clear)
    const claim = await core.dispatch.dispatchDeskAction({
      guildDir,
      kind: 'claim',
      actor: sessionId,
      ticket: ticketId,
      cwd: resolvedCwd || process.cwd(),
      expectedEpoch: body.expectedEpoch !== undefined && body.expectedEpoch !== null ? Number(body.expectedEpoch) : node.epoch,
      expectedIntentRevision: body.expectedIntentRevision || node.intentRevision,
      baseUrl: effectiveBaseUrl,
      deliver: config.deliver !== false,
      rpcOptions: makeFrontdeskRpcOptions(),
    })

    // 6. Send kickoff brief into the new session
    let prompted = false
    let promptError = null
    const briefText = buildSpawnBrief(node, body.customBrief)
    const requestId = `guild-spawn-${ticketId}-${randomUUID()}`
    try {
      if (sc && typeof sc.prompt === 'function') {
        await sc.prompt({
          requestId,
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text: briefText }],
          clientTimeZone: 'Asia/Shanghai',
        })
        prompted = true
      } else if (core.rpc?.promptSession && config.deliver !== false) {
        await core.rpc.promptSession(
          effectiveBaseUrl,
          { sessionId, requestId, text: briefText, mode: 'queue' },
          config.rpcOptions,
        )
        prompted = true
      }
    } catch (err) {
      promptError = err instanceof Error ? err.message : String(err)
    }

    indexCache.invalidate()
    return jsonResponse({
      ok: true,
      sessionId,
      title,
      cwd: resolvedCwd || process.cwd(),
      agentPreset: created.agentPreset ?? agentPreset ?? null,
      modelApplied,
      claim,
      prompted,
      ...(promptError ? { promptError } : {}),
    })
  })

  // POST /api/dsh-guild.reclaim — user-authorized reclamation with optional turn cancel & handoff hold
  mount('/api/dsh-guild.reclaim', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const ticketId = String(body.ticketId || '').trim()
    if (!ticketId) {
      return jsonResponse({ ok: false, error: { code: 'INVALID_INPUT', message: 'ticketId is required' } }, 400)
    }

    const reclaimResult = await core.dispatch.reclaimTicket({
      guildDir,
      ticketId,
      fromHolder: body.fromHolder ? String(body.fromHolder) : undefined,
      toHolder: body.toHolder ? String(body.toHolder) : 'guild',
      actor: body.actor ? String(body.actor) : 'user',
      reason: body.reason ? String(body.reason) : '',
      expectedEpoch: body.expectedEpoch !== undefined && body.expectedEpoch !== null ? Number(body.expectedEpoch) : undefined,
      single: body.single !== false,
      holdForHandoff: Boolean(body.holdForHandoff),
      handoffNote: body.handoffNote ? String(body.handoffNote) : '',
    })

    indexCache.invalidate()

    let cancelOutcome = null
    if (body.cancelRunningTurn && reclaimResult.fromHolder && reclaimResult.fromHolder !== 'guild') {
      cancelOutcome = presence.cancelRunningTurn(reclaimResult.fromHolder, {
        expectedTurnStartSeq: body.expectedTurnStartSeq,
      })
    }

    return jsonResponse({
      ok: true,
      reclaim: reclaimResult,
      cancelOutcome,
    })
  })

  return () => {
    for (const fn of disposers) {
      try {
        fn()
      } catch {}
    }
  }
}
