import { loadGuildCore, resolveGuildDir } from './src/host/guild-core.js'
import { GuildIndexCache } from './src/host/index-cache.js'
import { GuildPresenceTracker } from './src/host/presence.js'
import { installGuildNotices } from './src/host/notices.js'
import { registerGuildTools } from './src/host/tools.js'
import { registerGuildHttpRoutes } from './src/host/http.js'

export const name = 'dsh-guild'
export const inject = ['agents', 'sessionProjections']

/**
 * Thin DSH Host plugin for the file-backed Adventurers Guild.
 *
 * Keeps the ledger/mailbox/frontdesk files 100% framework-independent while adding:
 * - Native `guild_view` and `guild_desk` tools with real Agent session identity & cwd
 * - Incremental `agent/pre-step` collaboration notices (lost tickets, corrections, pending joins)
 * - Local-instance session presence tracking & turn-guarded user reclamation
 * - Authenticated `/api/dsh-guild/*` HTTP routes for the Web Guild Board
 */
export async function apply(ctx, config = {}) {
  const guildDir = resolveGuildDir(config)
  let core
  try {
    core = await loadGuildCore(guildDir, config)
  } catch (err) {
    ctx.logger?.warn?.('[dsh-guild] Guild core not found under %s; plugin stays inactive (%s)', guildDir, err?.message ?? String(err))
    return
  }

  const indexCache = new GuildIndexCache(guildDir, core)
  const presence = new GuildPresenceTracker(ctx, { instanceId: config.instanceId })
  presence.start()

  ctx.effect(() => () => {
    presence.dispose()
  }, 'dsh-guild.presence')

  // 1. Register native `guild_view` and `guild_desk` tools when tool registry is available.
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

  // 2. Register incremental collaboration notices on `agent/pre-step` + `sessionProjections`.
  const disposeNotices = await installGuildNotices(ctx, { indexCache, config })
  ctx.effect(() => disposeNotices, 'dsh-guild.notices')

  // 3. Attach authenticated HTTP routes when running in DSH Web Host.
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

  ctx.logger?.info?.('[dsh-guild] Active for %s', guildDir)
}
