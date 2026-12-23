import { GUILD_POOL } from './ledger.mjs'
import { GuildStore } from './store.mjs'
import { getFrontdeskStatus } from './frontdesk.mjs'

export async function inspectGuildSnapshot(guildDir) {
  const store = new GuildStore(guildDir)
  const { ledger, journal } = await store.loadWithMeta()
  const frontdesk = await getFrontdeskStatus(guildDir)
  return {
    revision: journal.lastEventId,
    roots: Array.from(ledger.roots.values()),
    tickets: Array.from(ledger.tickets.values()).map(t => ledger.view(t.id, { includeIntent: true })),
    openPool: ledger.openPool().map(t => ledger.view(t.id, { includeIntent: true })),
    activeTickets: ledger.activeTickets().map(t => ledger.view(t.id, { includeIntent: true })),
    allPending: ledger.allPending(),
    mailboxPending: [],
    frontdesk,
    todayArchivedShifts: [],
  }
}

export async function dispatchDeskAction({
  guildDir,
  kind,
  actor,
  ticket,
  expectedEpoch,
  expectedIntentRevision,
} = {}) {
  const store = new GuildStore(guildDir)
  if (kind === 'claim') {
    const { ledger } = await store.loadWithMeta()
    if (!ledger.has(ticket)) {
      throw Object.assign(new Error(`Unknown ticket: ${ticket}`), { code: 'UNKNOWN_TICKET' })
    }
    const viewed = ledger.view(ticket, { includeIntent: true })
    if (viewed.holder !== GUILD_POOL) {
      throw Object.assign(new Error(`Ticket ${ticket} is not in pool`), { code: 'TICKET_NOT_IN_POOL' })
    }
    if (viewed.blocker) {
      throw Object.assign(new Error(`Ticket ${ticket} is blocked`), { code: 'TICKET_BLOCKED' })
    }
    if (expectedEpoch !== undefined && Number(expectedEpoch) !== viewed.epoch) {
      throw Object.assign(new Error('Stale epoch'), { code: 'STALE_EPOCH' })
    }
    if (expectedIntentRevision && String(expectedIntentRevision) !== viewed.intentRevision) {
      throw Object.assign(new Error('Stale intent revision'), { code: 'STALE_VIEW' })
    }
    const { result } = await store.mutate('transfer', {
      ticketId: ticket,
      toHolder: actor,
      expectedEpoch: viewed.epoch,
    })
    return {
      mode: 'machine',
      applied: true,
      ticket,
      holder: result.toHolder,
      epoch: result.epoch,
    }
  }
  return { mode: 'frontdesk', applied: false, kind, actor }
}

export async function reclaimTicket({
  guildDir,
  ticketId,
  fromHolder,
  toHolder = GUILD_POOL,
  expectedEpoch,
  holdForHandoff = false,
  handoffNote = '',
} = {}) {
  const store = new GuildStore(guildDir)
  const { ledger } = await store.loadWithMeta()
  if (!ledger.has(ticketId)) {
    throw Object.assign(new Error(`Unknown ticket: ${ticketId}`), { code: 'UNKNOWN_TICKET' })
  }
  const viewed = ledger.view(ticketId, { includeIntent: false })
  if (fromHolder && viewed.holder !== fromHolder) {
    throw Object.assign(new Error('Holder changed'), { code: 'HOLDER_CHANGED' })
  }
  const { result } = await store.mutate('transfer', {
    ticketId,
    toHolder,
    expectedEpoch,
    holdForHandoff,
    handoffNote,
  })
  return result
}
