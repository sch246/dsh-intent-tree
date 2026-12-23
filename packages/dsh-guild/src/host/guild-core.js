import path from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'

export function resolveGuildDir(config = {}) {
  if (typeof config?.guildDir === 'string' && config.guildDir.trim()) {
    return path.resolve(config.guildDir.trim())
  }
  if (process.env.DSH_GUILD_DIR?.trim()) {
    return path.resolve(process.env.DSH_GUILD_DIR.trim())
  }
  const dshHome = process.env.DSH_HOME?.trim() || path.join(homedir(), '.dsh')
  return path.join(dshHome, 'guild')
}

export function resolveCoreLibDir(guildDir, config = {}) {
  if (typeof config?.coreLibDir === 'string' && config.coreLibDir.trim()) {
    return path.resolve(config.coreLibDir.trim())
  }
  return path.join(guildDir, 'lib')
}

const loadedCache = new Map()

/**
 * Dynamically load the file-backed Adventurers Guild core libraries from guildDir/lib.
 * Keeps the ledger/mailbox/dispatch core 100% decoupled from DSH.
 */
export async function loadGuildCore(guildDir, config = {}) {
  const libDir = resolveCoreLibDir(guildDir, config)
  if (loadedCache.has(libDir)) return loadedCache.get(libDir)

  const loaderPromise = (async () => {
    const [ledgerMod, storeMod, mailboxMod, frontdeskMod, dispatchMod, rpcMod] = await Promise.all([
      import(pathToFileURL(path.join(libDir, 'ledger.mjs')).href),
      import(pathToFileURL(path.join(libDir, 'store.mjs')).href),
      import(pathToFileURL(path.join(libDir, 'mailbox.mjs')).href),
      import(pathToFileURL(path.join(libDir, 'frontdesk.mjs')).href),
      import(pathToFileURL(path.join(libDir, 'dispatch.mjs')).href),
      import(pathToFileURL(path.join(libDir, 'dsh-rpc.mjs')).href),
    ])
    return {
      libDir,
      GUILD_POOL: ledgerMod.GUILD_POOL,
      GuildLedger: ledgerMod.GuildLedger,
      GuildStore: storeMod.GuildStore,
      readEvents: storeMod.readEvents,
      resolveGuildPaths: storeMod.resolveGuildPaths,
      GuildMailbox: mailboxMod.GuildMailbox,
      frontdesk: frontdeskMod,
      dispatch: dispatchMod,
      rpc: rpcMod,
    }
  })()

  loadedCache.set(libDir, loaderPromise)
  try {
    return await loaderPromise
  } catch (err) {
    loadedCache.delete(libDir)
    throw err
  }
}
