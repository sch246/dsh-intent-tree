/**
 * Default DSH system prompt guidance for @local/dsh-workspace-intent-tree.
 * Registered via DSH's native `ctx.systemPrompt.section()` extension point.
 */

export const INTENT_TREE_PROMPT_SECTION_NAME = 'tool:intent_tree'

export const INTENT_TREE_SYSTEM_PROMPT = [
  'Workspace Intent Tree (`intent_tree`): before calling `intent_tree` or restructuring nodes/rules/inspections, load the `intent-tree` skill for full rules.',
  '- On workspace requirements or mixed messages, call `intent_tree(action="triage")` once to keep exploratory ideas in `open[]`, active tasks in `nodes[]`, and deferred items in `debt[]` while preserving immutable `userQuote`.',
  '- When setting `status="needs_decision"`, fill both `decisionQuestion` and 2–3 concrete `decisionOptions`; never put `needs_decision` on both a parent node and its child nodes for the same matter.',
  '- Never fabricate completion (require real evidence paths or an independent inspection) and never add unauthorized restrictions. Default views use `detail="horizon"`.',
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
