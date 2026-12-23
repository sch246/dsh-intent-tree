import fsp from 'node:fs/promises'

async function statSig(filePath) {
  try {
    const st = await fsp.stat(filePath)
    return `${st.ino}:${st.size}:${Math.floor(st.mtimeMs)}`
  } catch {
    return 'missing'
  }
}

/**
 * Shared read-only index cache over the file-backed guild directory.
 * Multiple agents/requests share a single parse per file mutation signature.
 */
export class GuildIndexCache {
  constructor(guildDir, core) {
    this.guildDir = guildDir
    this.core = core
    this.paths = core.resolveGuildPaths(guildDir)
    this._ledgerSig = null
    this._ledgerBundle = null
    this._ledgerInflight = null
    this._snapshotSig = null
    this._snapshot = null
    this._snapshotInflight = null
  }

  async _computeLedgerSig() {
    const [snap, ev] = await Promise.all([
      statSig(this.paths.snapshotPath),
      statSig(this.paths.eventsPath),
    ])
    return `${snap}|${ev}`
  }

  async _computeFullSig() {
    const [ledgerSig, mail, desk, shifts, audit] = await Promise.all([
      this._computeLedgerSig(),
      statSig(this.paths.mailboxPath),
      statSig(this.paths.frontdeskPath),
      statSig(this.paths.shiftsPath),
      statSig(this.paths.machineAuditPath),
    ])
    return `${ledgerSig}|${mail}|${desk}|${shifts}|${audit}`
  }

  invalidate() {
    this._ledgerSig = null
    this._snapshotSig = null
  }

  async getLedgerBundle() {
    const sig = await this._computeLedgerSig()
    if (this._ledgerBundle && this._ledgerSig === sig) {
      return this._ledgerBundle
    }
    if (this._ledgerInflight) return this._ledgerInflight
    this._ledgerInflight = (async () => {
      const store = new this.core.GuildStore(this.guildDir)
      const [{ ledger, journal }, events] = await Promise.all([
        store.loadWithMeta(),
        this.core.readEvents(this.paths.eventsPath),
      ])
      const bundle = {
        sig,
        ledger,
        journal,
        events,
        revision: journal?.lastEventId ?? `e${journal?.eventCount ?? 0}`,
        loadedAt: new Date().toISOString(),
      }
      this._ledgerSig = sig
      this._ledgerBundle = bundle
      return bundle
    })()
    try {
      return await this._ledgerInflight
    } finally {
      this._ledgerInflight = null
    }
  }

  async getAttentionFor(sessionId, { lastObservedTickets = [] } = {}) {
    const bundle = await this.getLedgerBundle()
    const attention = bundle.ledger.attentionFor(sessionId, {
      events: bundle.events,
      lastObservedTickets,
    })
    return {
      ...attention,
      revision: bundle.revision,
      eventCount: bundle.journal?.eventCount ?? 0,
    }
  }

  async getBoardSnapshot() {
    const sig = await this._computeFullSig()
    if (this._snapshot && this._snapshotSig === sig) {
      return this._snapshot
    }
    if (this._snapshotInflight) return this._snapshotInflight
    this._snapshotInflight = (async () => {
      const snapshot = await this.core.dispatch.inspectGuildSnapshot(this.guildDir)
      this._snapshotSig = sig
      this._snapshot = snapshot
      return snapshot
    })()
    try {
      return await this._snapshotInflight
    } finally {
      this._snapshotInflight = null
    }
  }
}
