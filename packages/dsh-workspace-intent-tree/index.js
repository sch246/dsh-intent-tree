/**
 * DSH Host entrypoint for @local/dsh-workspace-intent-tree.
 *
 * Exposes:
 * - Native AI `intent_tree` tool (single source of truth, strictly agent-scoped)
 * - Default DSH system prompt guidance via `ctx.systemPrompt.section()`
 * - Authenticated `/api/dsh-intent-tree.*` HTTP routes for the Right Sidebar & Main Intent Tree UI
 */

import { IntentTreeService } from './src/service.js'
import { GLOBAL_WORKSPACE_ID } from './src/schema.js'
import { registerIntentTreeTool } from './src/host/tools.js'
import { registerIntentTreePrompt } from './src/host/prompt.js'
import { registerIntentTreeHttpRoutes } from './src/host/http.js'

export { GLOBAL_WORKSPACE_ID }
export const name = 'dsh-workspace-intent-tree'
export const inject = []

export async function apply(ctx, config = {}) {
  const service = new IntentTreeService({
    ctx,
    defaultWorkspace: config.defaultWorkspace || process.cwd(),
    dshHome: config.dshHome,
    extraWorkspaces: config.extraWorkspaces,
    inspectorModel: config.inspectorModel,
  })

  if (typeof ctx.effect === 'function') {
    ctx.effect(
      () => () => service.dispose(),
      'dsh-workspace-intent-tree.live-sessions',
    )
  }

  // Bind live agents registry whenever injected asynchronously
  if (typeof ctx.inject === 'function') {
    ctx.inject(['agents'], (scope) => {
      if (scope.agents) {
        service.liveSessionTracker.bindAgents(scope.agents)
      }
    })
  } else if (ctx.agents) {
    service.liveSessionTracker.bindAgents(ctx.agents)
  }

  // 1. Register native `intent_tree` tool
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (scope) => {
      scope.effect(
        () => registerIntentTreeTool(scope, { service }),
        'dsh-workspace-intent-tree.tool',
      )
    })
  } else if (ctx.tools) {
    ctx.effect(
      () => registerIntentTreeTool(ctx, { service }),
      'dsh-workspace-intent-tree.tool',
    )
  }

  // 2. Register concise system prompt guidance so new sessions know to triage & delegate via `intent_tree`
  if (typeof ctx.inject === 'function') {
    ctx.inject(['systemPrompt'], (scope) => {
      registerIntentTreePrompt(scope)
    })
  } else if (ctx.systemPrompt) {
    if (typeof ctx.effect === 'function') {
      ctx.effect(
        () => registerIntentTreePrompt(ctx),
        'dsh-workspace-intent-tree.prompt',
      )
    } else {
      registerIntentTreePrompt(ctx)
    }
  }

  // 3. Register authenticated HTTP routes when running in DSH Web Host
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      if (!scope.connection?.fetch?.register) return
      scope.effect(
        () => registerIntentTreeHttpRoutes(scope.connection, { service }),
        'dsh-workspace-intent-tree.http',
      )
      scope.logger?.info?.('[dsh-workspace-intent-tree] Registered HTTP routes at /api/dsh-intent-tree.*')
    })
  } else if (ctx.connection?.fetch?.register) {
    ctx.effect(
      () => registerIntentTreeHttpRoutes(ctx.connection, { service }),
      'dsh-workspace-intent-tree.http',
    )
  }

  ctx.logger?.info?.('[dsh-workspace-intent-tree] Active')
}
