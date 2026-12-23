/**
 * Default DSH system prompt guidance for @local/dsh-workspace-intent-tree.
 * Registered via DSH's native `ctx.systemPrompt.section()` extension point.
 */

export const INTENT_TREE_PROMPT_SECTION_NAME = 'tool:intent_tree'

export const INTENT_TREE_SYSTEM_PROMPT = [
  'Workspace Intent Tree (`intent_tree`) operating rules:',
  '- Treat the Intent Tree as a **living cognitive map, not a stone tablet**: original `userQuote` facts and event history are immutable, while tree structure SHOULD be boldly refactored as understanding deepens—actively lift and group scattered nodes into higher-level parent themes with `action="wrap"`, merge duplicate/fragmented intents with `action="merge"` (quotes are preserved in `mergedQuotes`), freely draw cross-tree soft links with `relatesTo` or hard prerequisites with `dependsOn`, re-parent via `update(parentId)`, and anchor/detach open inspirations beside relevant nodes with `action="anchor_open"`. Surface the boss’s cross-turn global principles and corrections visibly at the top level—never stay overly conservative with stale tree shapes.',
  '- When receiving workspace requirements or mixed messages, call `intent_tree(action="triage")` once to split and persist: exploratory ideas into `open[]` (keep 90% open ideas flowing—never force them into engineering tickets), active tasks into `nodes[]` (with explicit `dependsOn` / `relatesTo`), and deferred items into `debt[]`, always preserving the immutable `userQuote`.',
  '- Delegate non-trivial work (anything beyond a quick 10-second tweak) to specialist workers rather than pulling business source code into the lead conversation. Never add unauthorized restrictions; put policy/scope trade-offs into `needs_decision` for the boss to rule in the Intent Tree UI.',
  '- Whenever setting a node to `status="needs_decision"` (via `triage`, `create`, or `update`), you MUST fill both `decisionQuestion` (one clear sentence stating the concrete trade-off or question to decide) and 2–3 concrete `decisionOptions` (`{ id, label, summary, recommended?, effect? }`) spelling out each choice and its one-sentence consequence/difference so the boss can understand and click at a glance—never leave an empty decision shell.',
  '- Never put `needs_decision` on both a parent node and its child nodes for the same matter: if only top-level direction needs approval, hang `needs_decision` on the root and keep children as execution slices (`debt`/`running`); if individual child slices have independent trade-offs, keep the parent as a `running` container and only mark the specific diverging leaf nodes as `needs_decision`.',
  '- Never fabricate completion: `intent_tree(action="finish")` requires verifiable external evidence (an existing non-empty file/screenshot/log path in the workspace or a `completed` independent `inspectionId`). Use `intent_tree(action="inspect")` to dispatch a separate read-only inspector session and `complete_inspect` only after its report file exists on disk.',
  '- Human-Agent Isomorphic View & Single Archive Rule Root: `intent_tree(action="snapshot")` and write responses default to `detail="horizon"`, which shares the exact fold state (`.intent-tree/view.json`) as the boss’s canvas: `visibleTree[]` mirrors the exact expanded/collapsed branches on screen (auto-collapsed all-accepted branches appear as 1 compact line; expanded branches show their visible children), and `archiveRoots[]` mirrors special archive root nodes on canvas (`rule:completed` 已完成 by default — 1 single line when collapsed, expanding to its archived trees when expanded on canvas; debt/quiet trees are NEVER auto-archived). Users may still define explicit custom archive rule roots via `action="rule_root" op="upsert"`. Call `intent_tree(action="read", nodeId=..., depth=1)` to inspect inside any collapsed subtree, or `action="read", ruleRootId="rule:completed"` to inspect archived trees on demand without changing the user’s canvas fold state; link new work to completed foundations via `relatesTo` without reopening them.',
].join('\n')

export function registerIntentTreePrompt(ctx) {
  let sp
  if (typeof ctx?.get === 'function') {
    try { sp = ctx.get('systemPrompt') } catch {}
  }
  if (!sp) sp = ctx?.systemPrompt
  if (!sp || typeof sp.section !== 'function') {
    return () => {}
  }

  let order = 2420
  if (typeof sp.getSectionOrder === 'function') {
    try {
      const base = sp.getSectionOrder('TOOL_GOAL')
      if (typeof base === 'number' && Number.isFinite(base)) {
        order = base + 20
      }
    } catch {}
  }

  const dispose = sp.section({
    name: INTENT_TREE_PROMPT_SECTION_NAME,
    order,
    interpolate: false,
    text: INTENT_TREE_SYSTEM_PROMPT,
  })
  return typeof dispose === 'function' ? dispose : () => {}
}
