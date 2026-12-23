import { buildAttentionDigest } from './notices.js'

function readSessionId(exec) {
  return exec?.agent?.session?.id ?? exec?.agent?.session?.header?.id ?? null
}

async function resolveWorkingDir(ctx, exec) {
  const wd = typeof ctx.get === 'function' ? ctx.get('workingDirectory') : ctx.workingDirectory
  if (exec?.agent && wd && typeof wd.ensure === 'function') {
    try {
      return await wd.ensure(exec.agent, exec.signal)
    } catch {
      // Fall through to header/cwd
    }
  }
  return exec?.agent?.session?.header?.cwd || process.cwd()
}

function renderJsonText(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/**
 * Register the two stable Guild native tools: `guild_view` (read-only) and `guild_desk` (actions).
 * Caller identity (`sessionId`) and `cwd` are derived from the real executing Agent,
 * never exposed as spoofable parameters.
 */
export function registerGuildTools(ctx, { guildDir, core, indexCache, presence, config = {} }) {
  if (!ctx.tools || typeof ctx.tools.register !== 'function') {
    return () => {}
  }

  const guildViewTool = {
    name: 'guild_view',
    description:
      'Read-only inspection of the Adventurers Guild public intent tree: view your own held tickets and attention items ("mine"), open pool tickets ("pool"), pending downstream joins ("pending"), a specific ticket/root/group with full intent stack ("node"), board summary ("board"), or archived frontdesk shifts ("shifts").',
    parameters: {
      scope: {
        type: 'string',
        enum: ['mine', 'node', 'pool', 'pending', 'board', 'shifts'],
        description: 'What to inspect. Defaults to "mine" when id is omitted, or "node" when id is provided.',
      },
      id: {
        type: 'string',
        description: 'Ticket, root, or group ID (e.g. T-..., R-..., G-...) when scope is "node".',
      },
      include_intent: {
        type: 'boolean',
        description: 'Whether to include the full ancestor intent stack and penetrating corrections (default true for tickets).',
      },
      date: {
        type: 'string',
        description: 'Optional YYYY-MM-DD date filter when scope is "shifts".',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          scope: { type: 'string', required: true },
          revision: { type: 'string' },
        },
      },
      render: (_args, value) => renderJsonText(value),
    },
    async execute(args = {}, exec) {
      const sessionId = readSessionId(exec)
      const scope = args.scope || (args.id ? 'node' : 'mine')
      const bundle = await indexCache.getLedgerBundle()
      let payload

      if (scope === 'node') {
        if (!args.id || !String(args.id).trim()) {
          throw new Error('guild_view(scope="node") requires id')
        }
        const id = String(args.id).trim()
        const node = bundle.ledger.view(id, {
          includeIntent: args.include_intent === undefined ? undefined : Boolean(args.include_intent),
        })
        payload = { scope: 'node', revision: bundle.revision, node }
      } else if (scope === 'mine') {
        if (!sessionId) {
          throw new Error('guild_view(scope="mine") requires an active agent session')
        }
        const attention = await indexCache.getAttentionFor(sessionId)
        payload = { scope: 'mine', revision: attention.revision, ...attention }
      } else if (scope === 'pool') {
        const items = bundle.ledger.openPool().map(t => bundle.ledger.view(t.id, { includeIntent: true }))
        payload = { scope: 'pool', revision: bundle.revision, count: items.length, items }
      } else if (scope === 'pending') {
        const items = sessionId ? bundle.ledger.pending(sessionId) : bundle.ledger.allPending()
        payload = { scope: 'pending', revision: bundle.revision, holder: sessionId ?? 'all', count: items.length, items }
      } else if (scope === 'shifts') {
        const dateKey = args.date ? String(args.date) : core.frontdesk.getShanghaiDateKey()
        const shifts = await core.frontdesk.listArchivedShiftsByDate(guildDir, dateKey)
        payload = { scope: 'shifts', dateKey, count: shifts.length, shifts }
      } else if (scope === 'board') {
        const snap = await indexCache.getBoardSnapshot()
        payload = {
          scope: 'board',
          revision: snap.revision,
          counts: {
            roots: snap.roots.length,
            openPool: snap.openPool.length,
            active: snap.activeTickets.length,
            pendingJoins: snap.allPending.length,
            mailboxPending: snap.mailboxPending.length,
          },
          openPool: snap.openPool.map(t => ({
            id: t.id,
            task: t.task,
            epoch: t.epoch,
            intentRevision: t.intentRevision,
            blocker: t.blocker,
          })),
          activeTickets: snap.activeTickets.map(t => ({
            id: t.id,
            holder: t.holder,
            epoch: t.epoch,
            task: t.task,
            blocker: t.blocker,
            presence: presence?.getSessionPresence(t.holder)?.state ?? 'unloaded',
          })),
          allPending: snap.allPending,
          frontdesk: {
            shiftId: snap.frontdesk?.frontdesk?.shiftId ?? snap.frontdesk?.shiftProgress?.shiftId ?? null,
            handledInShift: snap.frontdesk?.shiftProgress?.handled ?? 0,
            maxLettersPerShift: snap.frontdesk?.shiftProgress?.maxLetters ?? 10,
            sessionId: snap.frontdesk?.frontdesk?.sessionId ?? null,
          },
        }
      } else {
        throw new Error(`Unsupported guild_view scope: ${String(scope)}`)
      }

      // Piggyback compact attention digest for non-"mine" queries so ACP & native sessions alike stay aware.
      if (sessionId && scope !== 'mine') {
        const attention = await indexCache.getAttentionFor(sessionId)
        const digest = buildAttentionDigest(attention)
        if (digest) payload.attention_digest = digest
      }

      return payload
    },
  }

  const guildDeskTool = {
    name: 'guild_desk',
    description:
      'Perform Adventurers Guild desk actions as the current session (identity and cwd are injected automatically). Deterministic explicit "ack" and safe unblocked single-ticket "claim" execute immediately via the machine desk when no frontdesk letters are queued; "submit", "split", "finish", "amend", and "ask" go through the serial semantic frontdesk.',
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: ['submit', 'claim', 'ack', 'split', 'finish', 'amend', 'ask'],
        description: 'The desk operation to request.',
      },
      ticket: { type: 'string', description: 'Ticket ID (for claim, finish, or amend).' },
      id: { type: 'string', description: 'Target root or ticket ID (for amend).' },
      group: { type: 'string', description: 'Wait group ID (for ack or split).' },
      source: { type: 'string', description: 'Parent ticket ID (for split).' },
      epoch: { type: 'number', description: 'Current parent epoch (required for ack).' },
      expected_epoch: { type: 'number', description: 'Expected ticket epoch guard (recommended for claim and finish).' },
      expected_intent_revision: {
        type: 'string',
        description: 'Expected intentRevision from guild_view (optional drift guard for claim).',
      },
      summary: { type: 'string', description: 'Problem summary and evidence anchors (for submit or ask).' },
      quote: { type: 'string', description: 'Original user quote (for submit or ask).' },
      parent: { type: 'string', description: 'Optional parent ticket ID to attach child tasks under (for submit).' },
      pool: { type: 'boolean', description: 'Publish submitted subtasks to the open pool (for submit).' },
      resume: { type: 'string', description: 'Join/resume purpose hint when splitting or submitting subtasks.' },
      target: { type: 'string', description: 'Target holder or "guild" (for split).' },
      task: { type: 'string', description: 'New analysis/delegated task description (for split).' },
      status: {
        type: 'string',
        enum: ['completed', 'failed', 'cancelled'],
        description: 'Terminal status (for finish).',
      },
      reply: { type: 'string', description: 'Final deliverable conclusion (for finish).' },
      conditions: { type: 'string', description: 'Applicable scope/environment conditions (for finish).' },
      evidence: { type: 'string', description: 'Verification evidence or file/test paths (for finish).' },
      amend_kind: {
        type: 'string',
        enum: ['correction', 'note', 'blocker', 'clear-blocker'],
        description: 'Amendment kind (for amend).',
      },
      text: { type: 'string', description: 'Amendment text (for amend).' },
      ref: { type: 'string', description: 'Source session or evidence reference (for amend).' },
      note: { type: 'string', description: 'Optional brief note (for claim).' },
      idempotency_key: { type: 'string', description: 'Optional deduplication key.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        properties: {
          mode: { type: 'string', required: true },
          applied: { type: 'boolean', required: true },
        },
      },
      render: (_args, value) => renderJsonText(value),
    },
    async execute(args = {}, exec) {
      const sessionId = readSessionId(exec)
      if (!sessionId) {
        throw new Error('guild_desk requires an active agent session identity')
      }
      const cwd = await resolveWorkingDir(ctx, exec)
      const res = await core.dispatch.dispatchDeskAction({
        guildDir,
        kind: args.action,
        actor: sessionId,
        cwd,
        baseUrl: config.baseUrl,
        deliver: config.deliver !== false,
        idempotencyKey: args.idempotency_key,
        summary: args.summary,
        quote: args.quote,
        group: args.group,
        epoch: args.epoch,
        ticket: args.ticket,
        expectedEpoch: args.expected_epoch,
        expectedIntentRevision: args.expected_intent_revision,
        note: args.note,
        parent: args.parent,
        pool: args.pool,
        resume: args.resume,
        source: args.source,
        target: args.target,
        task: args.task,
        status: args.status,
        reply: args.reply,
        conditions: args.conditions,
        evidence: args.evidence,
        id: args.id,
        amendKind: args.amend_kind,
        text: args.text,
        ref: args.ref,
      })

      indexCache.invalidate()

      const attention = await indexCache.getAttentionFor(sessionId)
      const digest = buildAttentionDigest(attention, {
        excludeTicketIds: args.ticket ? [args.ticket] : [],
      })
      if (digest) {
        res.attention_digest = digest
      }
      return res
    },
  }

  const disposeView = ctx.tools.register(guildViewTool)
  const disposeDesk = ctx.tools.register(guildDeskTool)

  return () => {
    try {
      disposeView()
    } catch {}
    try {
      disposeDesk()
    } catch {}
  }
}
