/**
 * Native DSH AI tool: `intent_tree`
 * Shares the exact same IntentTreeService as the Web UI HTTP routes.
 * Enforces `actorRole: 'agent'` so AI sessions can never spoof boss-only `decide` actions.
 */

import {
  GLOBAL_WORKSPACE_ID,
  HORIZON_CHILDREN_MODES,
  INTENT_TREE_ACTIONS,
  RULE_ROOT_OPS,
  SNAPSHOT_DETAILS,
  isGlobalWorkspaceId,
} from '../schema.js'
import { renderIntentTreeOutput } from './render-outline.js'

function readSessionId(exec) {
  return exec?.agent?.session?.id ?? exec?.agent?.session?.header?.id ?? null
}

async function resolveWorkingDir(ctx, exec) {
  const wd = typeof ctx.get === 'function' ? ctx.get('workingDirectory', false) : ctx.workingDirectory
  if (exec?.agent && wd && typeof wd.ensure === 'function') {
    try {
      return await wd.ensure(exec.agent, exec.signal)
    } catch {}
  }
  return exec?.agent?.session?.header?.cwd || process.cwd()
}

export function registerIntentTreeTool(ctx, { service }) {
  if (!ctx.tools || typeof ctx.tools.register !== 'function') {
    return () => {}
  }

  const tool = {
    name: 'intent_tree',
    description:
      'Unified workspace & global federated Intent Tree ledger tool — a living cognitive map, NOT a stone tablet. Supports single-workspace trees (default scope="workspace"), cross-workspace discovery/operations, AND the Federated Global Forest (scope="global" or workspace="__global__"): call action="list_workspaces" to discover all known workspaces (initialized & uninitialized, with workspaceId/title/path/counts) without creating any .intent-tree/ files; pass workspace (absolute path, path relative to your session cwd, unique workspaceId, directory name, or title) or workspaceId to inspect/mutate any workspace directly; read-only actions (snapshot/overview/read/inbox/canon) never create .intent-tree/ on disk and cleanly return initialized: false when empty. Call scope="global" with action="snapshot"|"overview"|"read" for the compact human-agent isomorphic global horizon across all workspaces + the ✦ 全局 ledger (matching global-view.json), or with mutation actions to write global cross-repo intents & opens (with ws:<workspace>::<nodeId> cross-workspace links; cross-workspace dependsOn blocks downstream nodes and finish validation until satisfied). When switching to a different intent topic or starting a multi-intent serial batch without user intervention, call action="claim" (alias "focus") with nodeIds=[...] and mode="replace"|"add"|"clear" — recorded to append-only activity.jsonl without bumping ledger revision (ordinary single-step turns or casual chats do not need it). Original userQuote facts are immutable, while physical structure (parentId) should be boldly refactored with wrap/merge/update. Built-in auto-archiving applies ONLY to "rule:completed" (已完成, matching roots whose entire subtree is accepted); unstarted debt and quiet trees stay visible on the main canvas (custom archive rule roots can be created explicitly via action="rule_root" op="upsert"). Snapshots returned to AI tools default to detail="horizon", which is 1-to-1 isomorphic with the user’s canvas fold state (.intent-tree/view.json): visibleTree[] mirrors expanded/collapsed branches, archiveRoots[] renders collapsed archive roots as 1 line and expanded ones with their children, plus urgent[] details and 1-line referencedAccepted foundations (pass detail="tiered" or detail="full" when explicitly needed). Use action="read" with nodeId/id (plus optional depth=1..2) to inspect any collapsed subtree, or ruleRootId to inspect an archive root without changing canvas view state. Use action="triage" on mixed messages to split open[] (exploratory ideas), active nodes[], and deferred debt[]. Other actions: list_workspaces, snapshot, overview, read, claim (alias focus), rule_root, inbox, open, canon (read-only), create, assign, split, update, finish (requires verifiable disk file in target workspace or caller cwd, or completed inspectionId for agents), decide (user/Web-UI only), inspect, complete_inspect, handoff, promote_open, archive.',
    parameters: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...INTENT_TREE_ACTIONS],
          description: 'Operation to perform on the workspace intent tree ledger.',
        },
        workspace: {
          type: 'string',
          description: 'Target workspace: absolute path, path relative to current session cwd, workspaceId, unique directory name/title, or "__global__" for the global ledger (defaults to current session working directory).',
        },
        workspaceId: {
          type: 'string',
          description: 'Optional target workspace ID (from action="list_workspaces" or workspaceRegistry), resolved cleanly without needing the full path.',
        },
        scope: {
          type: 'string',
          description: 'Target scope: "workspace" (default) or "global" (read federated global horizon on snapshot/overview/read, or mutate the "__global__" ledger). Also used for rule_root scope ("roots" | "nodes") and inspect scope text.',
        },
        detail: {
          type: 'string',
          enum: [...SNAPSHOT_DETAILS],
          description: 'Snapshot projection detail level: "horizon" (default for AI tools: human-agent isomorphic visibleTree[] + archiveRoots[] matching .intent-tree/view.json + urgent[] details + local write neighborhood), "tiered" (flat hot/cold projection), or "full" (uncompressed snapshot).',
        },
        format: {
          type: 'string',
          enum: ['outline', 'json'],
          description: 'Rendered tool output format: "outline" (default, crisp human-readable tree outline matching the Web UI canvas) or "json" (2-space indented JSON for automation/scripting).',
        },
        focusId: {
          type: 'string',
          description: 'Optional focus node or root ID for detail="horizon" so its root expands 1-line L1 children and local neighborhood.',
        },
        includeChildren: {
          type: 'string',
          enum: [...HORIZON_CHILDREN_MODES],
          description: 'L1 child expansion mode in detail="horizon": "focus" (default), "roots" (1-line L1 for all active main roots), or "none" (pure L0 roots).',
        },
        id: { type: 'string', description: 'Node ID (N-...), Open ID (O-...), Inspection ID (INSP-...), or Rule Root ID (rule:...).' },
        nodeId: { type: 'string', description: 'Target node ID (or O-... open ID, alias of id, especially for action="read").' },
        nodeIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Batch of node IDs to inspect in full via action="read", OR the set of intent node IDs this session expects to work on via action="claim" (alias "focus") when switching topics or running a serial batch.',
        },
        mode: {
          type: 'string',
          enum: ['replace', 'add', 'clear'],
          description: 'Span claim update mode for action="claim" (alias "focus"): "replace" (default, switches to a new span), "add" (appends to current open span), or "clear" (closes current open span).',
        },
        note: {
          type: 'string',
          description: 'Optional concise 1-line description of what this span is working on (for action="claim"/"focus").',
        },
        openIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Batch of open inspiration IDs (O-...) to read full text/userQuote/source/path via action="read".',
        },
        depth: {
          type: 'number',
          description: 'Subtree drilldown depth (0-3) for action="read"; depth=1 returns 1-line direct children, depth=2 returns two levels.',
        },
        includeCompletedChildren: {
          type: 'boolean',
          description: 'When drilling down via action="read" with depth>=2, also expand subtrees whose descendants are all accepted.',
        },
        ruleRootId: {
          type: 'string',
          description: 'Target Rule Root ID (e.g. "rule:completed" or custom "rule:...") for action="read" or action="rule_root".',
        },
        op: {
          type: 'string',
          enum: [...RULE_ROOT_OPS],
          description: 'Operation for action="rule_root": "list" | "upsert" | "delete" | "reset".',
        },
        ruleId: {
          type: 'string',
          description: 'Rule Root ID for action="rule_root" (omit on upsert to generate a new custom archive rule ID).',
        },
        description: {
          type: 'string',
          description: 'Concise description for a custom rule root (action="rule_root" op="upsert").',
        },
        enabled: {
          type: 'boolean',
          description: 'Whether a rule root is enabled (action="rule_root" op="upsert").',
        },
        foldFromMain: {
          type: 'boolean',
          description: 'For scope="roots" rule roots, whether matched root trees fold out of the top-level main horizon into this rule root shelf.',
        },
        color: {
          type: 'string',
          description: 'Optional hex accent color for a rule root badge.',
        },
        match: {
          type: 'object',
          description: 'Declarative non-exclusive match filter for action="rule_root" op="upsert" (AND semantics across provided keys).',
          properties: {
            statuses: { type: 'array', items: { type: 'string' } },
            allStatuses: { type: 'array', items: { type: 'string' } },
            anyStatuses: { type: 'array', items: { type: 'string' } },
            excludeStatuses: { type: 'array', items: { type: 'string' } },
            excludePinned: { type: 'boolean' },
            pinnedOnly: { type: 'boolean' },
            minRefCount: { type: 'number' },
            dormantDays: { type: 'number' },
            titleContains: { type: 'string' },
            nodeIds: { type: 'array', items: { type: 'string' } },
            excludeNodeIds: { type: 'array', items: { type: 'string' } },
          },
        },
        pinned: {
          type: 'boolean',
          description: 'Pin a node in the hot tier so tiered snapshots always keep its full fields.',
        },
        inspectionId: { type: 'string', description: 'Inspection ticket ID (INSP-...) for complete_inspect or finish evidence.' },
        title: { type: 'string', description: 'Concise 2-8 char node or open idea title.' },
        summary: { type: 'string', description: 'Bounded human-readable summary or inspection conclusion.' },
        userQuote: { type: 'string', description: 'Original boss/user quote (immutable anchor, never overwritten by decisions).' },
        rawMessage: { type: 'string', description: 'Original mixed user message for action="triage" (preserved as immutable userQuote).' },
        defaultParentId: { type: 'string', description: 'Optional default parent node ID for action="triage".' },
        open: {
          type: 'array',
          items: { type: 'object' },
          description: 'Exploratory 90%-open ideas to persist in open[] during action="triage".',
        },
        nodes: {
          type: 'array',
          items: { type: 'object' },
          description: 'Active/decision task nodes (with optional parentId/dependsOn; if status="needs_decision", include decisionQuestion and decisionOptions) for action="triage".',
        },
        debt: {
          type: 'array',
          items: { type: 'object' },
          description: 'Deferred debt-slot nodes (forced status="debt") for action="triage".',
        },
        parentId: { type: 'string', description: 'Parent ownership node ID (solid spine edge; pass "" on update to promote to top-level root).' },
        dependsOn: {
          type: 'array',
          items: { type: 'string' },
          description: 'Explicit same-workspace prerequisite node IDs (dashed unlock arrows; blocks until satisfied).',
        },
        relatesTo: {
          type: 'array',
          items: { type: 'string' },
          description: 'Soft thematic cross-tree relation node IDs (deduped, non-blocking; freely connects related ideas, architectural tensions, and accepted foundations across trees).',
        },
        relationNotes: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Optional short free-form notes (<=60 chars each) keyed by target node ID in relatesTo, e.g. {"N-xxx": "安全↔效率边界"}. Pass "" to clear a note.',
        },
        originSession: {
          type: 'string',
          description: 'Optional originating session ID for cross-session traceability.',
        },
        childIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Existing active node IDs to lift and group under a new parent node for action="wrap".',
        },
        sourceId: {
          type: 'string',
          description: 'Source node ID to absorb and archive (archivedReason="merged") during action="merge".',
        },
        targetId: {
          type: 'string',
          description: 'Target node ID to keep when absorbing children, dependencies, relations, and quotes during action="merge".',
        },
        openId: {
          type: 'string',
          description: 'Open idea ID (O-...) for action="read", action="promote_open", or action="anchor_open".',
        },
        anchorNodeId: {
          type: 'string',
          description: 'Target node ID to hang an open inspiration beside, or empty string "" to detach (for action="open" or action="anchor_open").',
        },
        reason: {
          type: 'string',
          description: 'Archive reason ("cancelled" | "failed" | "merged") or short merge note.',
        },
        status: {
          type: 'string',
          enum: ['debt', 'running', 'needs_decision', 'correction', 'blocked', 'completed', 'failed'],
          description: 'Node status (for create/update/assign) or inspection outcome ("completed" | "failed" for complete_inspect).',
        },
        holder: { type: 'string', description: 'Assigned holder session/agent ID.' },
        tasks: {
          type: 'array',
          items: { type: 'object' },
          description: 'Subtasks to create under parent node for action="split".',
        },
        expectedRevision: { type: 'number', description: 'Optimistic concurrency guard matching ledger revision.' },
        expectedEpoch: { type: 'number', description: 'Optimistic concurrency guard matching node epoch.' },
        idempotencyKey: { type: 'string', description: 'Optional deduplication key for retries.' },
        reply: { type: 'string', description: 'Deliverable conclusion (for finish).' },
        evidence: { type: 'string', description: 'Verifiable external evidence path (existing non-empty file/screenshot/log) or completed inspectionId.' },
        evidencePaths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional list of verifiable file/screenshot/log paths for action="finish".',
        },
        path: { type: 'string', description: 'Relative handoff or report file path (for handoff, finish, or complete_inspect).' },
        reportPath: { type: 'string', description: 'Disk report file path verified non-empty during complete_inspect.' },
        verdict: { type: 'string', description: 'Optional inspection verdict (e.g. PASS | BLOCKED | NEEDS_FIX) for complete_inspect.' },
        archivedBy: {
          type: 'string',
          description: 'Optional coordinator/boss verifier identity for controlled stale-inspection fallback archival in complete_inspect when the original inspectorSessionId can no longer continue (requires an existing non-empty disk report file; preserves original inspectorSessionId).',
        },
        takeoverReason: {
          type: 'string',
          description: 'Optional audit reason explaining why a pending inspection is archived via controlled fallback in complete_inspect.',
        },
        fallbackArchive: {
          type: 'boolean',
          description: 'Explicit opt-in flag (paired with archivedBy and an existing non-empty disk report) to archive a stale pending inspection without spoofing inspectorSessionId.',
        },
        text: { type: 'string', description: 'Open idea text (for action="open").' },
        inspector: { type: 'string', description: 'Independent inspector label (for action="inspect").' },
        inspectorProvider: { type: 'string', description: 'Optional provider override for the dispatched inspector session (default: acp-antigravity).' },
        inspectorModel: { type: 'string', description: 'Optional model override for the dispatched inspector session, e.g. "gemini-4-neon" or "google/gemini-4-helium@high" (default: gemini-4-neon).' },
        inspectorReasoningEffort: { type: 'string', description: 'Optional reasoningEffort override for the dispatched inspector session (default: xhigh).' },
        needsDecision: { type: 'string', description: 'Legacy short question alias requiring boss ruling; prefer decisionQuestion + decisionOptions.' },
        decisionOnly: {
          type: 'boolean',
          description: 'Mark true ONLY for pure decision-gate nodes (no implementation work required): approving transitions them directly to accepted and unlocks dependsOn downstream; normal work nodes transition to running until finished with disk evidence.',
        },
        kind: {
          type: 'string',
          enum: ['task', 'decision', 'intent'],
          description: 'Node kind: "task" (default implementation slice), "decision" (pure decision gate equivalent to decisionOnly=true), or "intent" (evergreen top-level intent / coarse architectural direction that never auto-collapses or pollutes active task counts).',
        },
        decisionQuestion: {
          type: 'string',
          description: 'One-sentence question clearly stating what decision or trade-off the boss must make (required whenever status="needs_decision").',
        },
        decisionOptions: {
          type: 'array',
          description: 'Up to 4 concrete clickable options for the boss when status="needs_decision", each with a concise label and one-sentence trade-off/outcome summary.',
          items: {
            type: 'object',
            required: ['id', 'label'],
            properties: {
              id: { type: 'string', description: 'Short stable option ID (e.g. "natural-decay").' },
              label: { type: 'string', description: 'Concise clickable option title.' },
              summary: { type: 'string', description: 'One-sentence explanation of the consequence or difference.' },
              recommended: { type: 'boolean', description: 'Mark true for the recommended primary option.' },
              effect: {
                type: 'string',
                enum: ['approve', 'defer', 'reject', 'open'],
                description: 'Effect when chosen: approve (adopt & advance to running, or accepted if decisionOnly, default), defer (keep blocked), reject (send back for revision), or open (move to 90% open pool).',
              },
            },
          },
        },
        optionId: { type: 'string', description: 'Selected decisionOptions[].id (for boss action="decide").' },
        choice: {
          type: 'string',
          enum: ['approve', 'revise', 'to_open', 'custom'],
          description: 'Generic fallback decision choice when no optionId is used (boss action="decide" only).',
        },
        restricted: { type: 'boolean', description: 'Whether the node introduces a restriction/guard.' },
        hasUnauthorizedRestrictions: { type: 'boolean', description: 'Explicit declaration of unauthorized restrictions.' },
        externalRef: { type: 'string', description: 'Optional read-only cross-workspace reference string.' },
        guildTicketId: { type: 'string', description: 'Optional read-only link to global Guild ticket ID.' },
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
      render: (args, value) => renderIntentTreeOutput(args, value),
    },
    async execute(args = {}, exec) {
      const sessionId = readSessionId(exec) || 'agent'
      const callId = typeof exec?.callId === 'string' && exec.callId.trim() ? exec.callId.trim() : null
      const cwd = await resolveWorkingDir(ctx, exec)
      const isGlobalScope = typeof args.scope === 'string' && args.scope.trim().toLowerCase() === 'global'
      const hasExplicitWorkspace = typeof args.workspace === 'string' && args.workspace.trim().length > 0
      const hasExplicitWorkspaceId = typeof args.workspaceId === 'string' && args.workspaceId.trim().length > 0
      const resolvedWorkspace = isGlobalScope || isGlobalWorkspaceId(args.workspace) || isGlobalWorkspaceId(args.workspaceId)
        ? GLOBAL_WORKSPACE_ID
        : (hasExplicitWorkspace ? args.workspace.trim() : (hasExplicitWorkspaceId ? undefined : cwd))
      return service.execute({
        ...args,
        detail: args.detail !== undefined ? args.detail : 'horizon',
        ...(resolvedWorkspace !== undefined ? { workspace: resolvedWorkspace } : { workspace: undefined }),
        cwd,
        originCwd: cwd,
        actor: sessionId,
        sessionId,
        callId,
        // Hardcoded AFTER ...args so AI tool callers can NEVER spoof boss/user privilege
        actorRole: 'agent',
      })
    },
  }

  return ctx.tools.register(tool)
}
