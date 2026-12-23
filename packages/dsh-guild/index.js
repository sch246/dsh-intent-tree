import { loadGuildCore, resolveGuildDir } from './src/host/guild-core.js'
import { GuildIndexCache } from './src/host/index-cache.js'
import { GuildPresenceTracker } from './src/host/presence.js'
import { installGuildNotices } from './src/host/notices.js'
import { registerGuildTools } from './src/host/tools.js'
import { registerGuildHttpRoutes } from './src/host/http.js'
import { GuildHubService } from './src/hub/service.js'
import { registerGuildHubHttpRoutes } from './src/hub/http.js'
import { registerGuildHubTool } from './src/hub/tools.js'

export const name = 'dsh-guild'
export const inject = ['agents', 'sessionProjections']

export { GuildHubService }

/**
 * Thin DSH Host plugin for the Adventurers Guild + Global Guild Hub.
 *
 * - Always mounts the Global Guild Hub (`guild_hub` tool + `/api/dsh-guild/hub/*` routes),
 *   even when legacy file-backed `guildCore` libraries are unavailable.
 * - Preserves 100% legacy compatibility for `guild_view`, `guild_desk`, `agent/pre-step` notices,
 *   local session presence tracking, and `/api/dsh-guild.*` HTTP routes when `guildCore` is present.
 */
export async function apply(ctx, config = {}) {
  const guildDir = resolveGuildDir(config)

  // 0. Always initialize and mount the Global Guild Hub (independent of legacy guildCore).
  const hubService = new GuildHubService({ ctx, guildDir, config })

  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (scope) => {
      scope.effect(
        () => registerGuildHubTool(scope, { service: hubService }),
        'dsh-guild.hub.tools',
      )
    })
  } else if (ctx.tools) {
    ctx.effect(
      () => registerGuildHubTool(ctx, { service: hubService }),
      'dsh-guild.hub.tools',
    )
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      if (!scope.connection?.fetch?.register) return
      scope.effect(
        () => registerGuildHubHttpRoutes(scope.connection, { service: hubService, ctx: scope, config }),
        'dsh-guild.hub.http',
      )
      scope.logger?.info?.('[dsh-guild] Registered Guild Hub HTTP routes at /api/dsh-guild/hub/* (hubDir=%s)', hubService.hubDir)
    })
  } else if (ctx.connection?.fetch?.register) {
    ctx.effect(
      () => registerGuildHubHttpRoutes(ctx.connection, { service: hubService, ctx, config }),
      'dsh-guild.hub.http',
    )
  }

  // 1. Legacy Adventurers Guild core (optional: Hub remains active if guildCore is unavailable).
  let core
  try {
    core = await loadGuildCore(guildDir, config)
  } catch (err) {
    ctx.logger?.warn?.(
      '[dsh-guild] Legacy guild core not found under %s; Guild Hub remains active while legacy board stays inactive (%s)',
      guildDir,
      err?.message ?? String(err),
    )
    return
  }

  const indexCache = new GuildIndexCache(guildDir, core)
  const presence = new GuildPresenceTracker(ctx, { instanceId: config.instanceId })
  presence.start()

  ctx.effect(() => () => {
    presence.dispose()
  }, 'dsh-guild.presence')

  // 2. Register native `guild_view` and `guild_desk` tools when tool registry is available.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (scope) => {
      scope.effect(
        () => registerGuildTools(scope, { guildDir, core, indexCache, presence, config }),
        'dsh-guild.tools',
      )
    })
  } else if (ctx.tools) {
    ctx.effect(
      () => registerGuildTools(ctx, { guildDir, core, indexCache, presence, config }),
      'dsh-guild.tools',
    )
  }

  // 3. Register incremental collaboration notices on `agent/pre-step` + `sessionProjections`.
  const disposeNotices = await installGuildNotices(ctx, { indexCache, config })
  ctx.effect(() => disposeNotices, 'dsh-guild.notices')

  // 4. Attach authenticated legacy HTTP routes when running in DSH Web Host.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], (scope) => {
      if (!scope.connection?.fetch?.register) return
      scope.effect(
        () => registerGuildHttpRoutes(scope.connection, { ctx: scope, guildDir, core, indexCache, presence, config }),
        'dsh-guild.http',
      )
      scope.logger?.info?.('[dsh-guild] Registered authenticated HTTP routes at /api/dsh-guild/* (guildDir=%s)', guildDir)
    })
  } else if (ctx.connection?.fetch?.register) {
    ctx.effect(
      () => registerGuildHttpRoutes(ctx.connection, { ctx, guildDir, core, indexCache, presence, config }),
      'dsh-guild.http',
    )
  }

  ctx.logger?.info?.('[dsh-guild] Active for %s (Hub + legacy core)', guildDir)
}
