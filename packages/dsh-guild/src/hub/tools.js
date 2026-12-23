/**
 * Native DSH AI tool: `guild_hub`
 * Global Guild Hub interface (4-verb dual-viewpoint protocol: emit / route / peek / index+query).
 * Uses strict standard JSON Schema matching DSH tool specifications and injects caller identity automatically.
 */

export const GUILD_HUB_ACTIONS = Object.freeze([
  'overview',
  'emit',
  'route',
  'state',
  'query',
  'peek',
  'adapters',
  'scan_daily',
])

function readSessionId(exec) {
  return exec?.agent?.session?.id ?? exec?.agent?.session?.header?.id ?? null
}

async function resolveWorkingDir(ctx, exec) {
  const wd = typeof ctx?.get === 'function' ? ctx.get('workingDirectory') : ctx?.workingDirectory
  if (exec?.agent && wd && typeof wd.ensure === 'function') {
    try {
      return await wd.ensure(exec.agent, exec.signal)
    } catch {}
  }
  return exec?.agent?.session?.header?.cwd || process.cwd()
}

function renderJsonText(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

export function registerGuildHubTool(ctx, { service }) {
  if (!ctx?.tools || typeof ctx.tools.register !== 'function') {
    return () => {}
  }

  const tool = {
    name: 'guild_hub',
    description:
      'Global Guild Hub (公会集散中心) tool — the cross-workspace star hub of the Intent Tree ecosystem. Dual-viewpoint 4-verb protocol: emit items into the hub (automatically tagging caller originSession and originCwd), route entries to sinks ("intent-tree" workspace nodes/open ideas, "sediment" inbox.md/notes, or non-intrusive "session" inbox queues), peek live external status by ref without double-entry bookkeeping, inspect global L0 overview/adapters, import unfinished daily/weekly report tails idempotently (scan_daily), update entry state (inbox/dormant/dismissed), or run cross-domain penetration query.',
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...GUILD_HUB_ACTIONS],
          description: 'Guild Hub operation: overview, emit, route, state, query, peek, adapters, or scan_daily.',
        },
        q: {
          type: 'string',
          description: 'Search query string for action="query" or action="overview".',
        },
        status: {
          type: 'string',
          enum: ['inbox', 'routed', 'dormant', 'dismissed', 'all'],
          description: 'Target status for action="state" (inbox | dormant | dismissed) or optional filter for overview/query.',
        },
        text: {
          type: 'string',
          description: 'Main message or capture text for action="emit".',
        },
        title: {
          type: 'string',
          description: 'Optional concise title for action="emit".',
        },
        summary: {
          type: 'string',
          description: 'Optional summary text for action="emit".',
        },
        sourceKind: {
          type: 'string',
          description: 'Origin kind tag for action="emit" (e.g. "session", "manual", "daily", "intent-tree", "sediment").',
        },
        originPath: {
          type: 'string',
          description: 'Optional originating file or document path for action="emit".',
        },
        suggestedSink: {
          type: 'string',
          description: 'Optional suggested destination sink ID (e.g. "intent-tree", "sediment", "session") for action="emit".',
        },
        dedupeKey: {
          type: 'string',
          description: 'Optional idempotency/deduplication key for action="emit".',
        },
        entryId: {
          type: 'string',
          description: 'Target HubEntry ID (HUB-...) for action="route" or action="state".',
        },
        sinkId: {
          type: 'string',
          description: 'Destination sink adapter ID (e.g. "intent-tree", "sediment", "session") for action="route" or optional hint for action="peek".',
        },
        target: {
          type: 'string',
          description: 'Sink-specific target for action="route" (workspace path for intent-tree, "inbox"|"note" for sediment, sessionId for session).',
        },
        mode: {
          type: 'string',
          description: 'Sink-specific routing mode (e.g. "node"|"open" for intent-tree, "append"|"note" for sediment, "inbox" for session).',
        },
        note: {
          type: 'string',
          description: 'Optional routing note for action="route".',
        },
        ref: {
          type: 'string',
          description: 'External anchor ref (e.g. "intent:<ws>:<id>", "file:<path>", "session:<sid>:<msgId>") for action="peek".',
        },
        keys: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional specific daily pending item keys to import for action="scan_daily" (omit to import all pending items).',
        },
        limit: {
          type: 'number',
          description: 'Maximum hit count for action="query" (default 60).',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: true,
        required: ['ok', 'action'],
        properties: {
          ok: { type: 'boolean' },
          action: { type: 'string' },
        },
      },
      render: (_args, value) => renderJsonText(value),
    },
    async execute(args = {}, exec) {
      const action = String(args.action || 'overview').trim()
      const originSession = readSessionId(exec) || 'agent'
      const originCwd = await resolveWorkingDir(ctx, exec)

      if (action === 'overview') {
        const res = await service.overview({ q: args.q ?? '', status: args.status ?? '' })
        return { ...res, action }
      }

      if (action === 'emit') {
        const res = await service.emit({
          text: args.text,
          title: args.title,
          summary: args.summary,
          sourceKind: args.sourceKind || 'session',
          originSession,
          originCwd,
          originPath: args.originPath,
          suggestedSink: args.suggestedSink,
          dedupeKey: args.dedupeKey,
          actor: originSession,
        })
        return { ...res, action }
      }

      if (action === 'route') {
        const res = await service.route({
          entryId: args.entryId,
          sinkId: args.sinkId,
          target: args.target,
          mode: args.mode,
          note: args.note,
          actor: originSession,
        })
        return { ...res, action }
      }

      if (action === 'state') {
        const res = await service.setState({
          entryId: args.entryId,
          status: args.status,
          actor: originSession,
        })
        return { ...res, action }
      }

      if (action === 'query') {
        const res = await service.query({
          q: args.q ?? '',
          status: args.status ?? '',
          limit: args.limit !== undefined ? Number(args.limit) : 60,
        })
        return { ...res, action }
      }

      if (action === 'peek') {
        const res = await service.peek({
          ref: args.ref,
          sinkId: args.sinkId || null,
        })
        return { ...res, action }
      }

      if (action === 'adapters') {
        const res = service.listAdapters()
        return { ...res, action }
      }

      if (action === 'scan_daily') {
        const res = await service.scanDaily({
          keys: Array.isArray(args.keys) ? args.keys : null,
          actor: originSession,
        })
        return { ...res, action }
      }

      throw new Error(`Unsupported guild_hub action: ${action}`)
    },
  }

  return ctx.tools.register(tool)
}
