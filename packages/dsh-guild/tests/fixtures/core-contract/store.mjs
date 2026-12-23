import fsp from 'node:fs/promises'
import path from 'node:path'
import { GUILD_POOL, GuildLedger } from './ledger.mjs'

export function resolveGuildPaths(guildDir) {
  const dataDir = path.join(guildDir, 'data')
  return {
    guildDir,
    dataDir,
    boardPath: path.join(guildDir, 'BOARD.md'),
    snapshotPath: path.join(dataDir, 'ledger.json'),
    eventsPath: path.join(dataDir, 'ledger.events.jsonl'),
    mailboxPath: path.join(dataDir, 'mailbox.jsonl'),
    frontdeskPath: path.join(dataDir, 'frontdesk.json'),
    shiftsPath: path.join(dataDir, 'shifts.jsonl'),
    machineAuditPath: path.join(dataDir, 'machine-audit.jsonl'),
  }
}

export async function readEvents(eventsPath) {
  try {
    const raw = await fsp.readFile(eventsPath, 'utf8')
    return raw.split('\n').map(l => l.trim()).filter(Boolean).map(l => JSON.parse(l))
  } catch (err) {
    if (err?.code === 'ENOENT') return []
    throw err
  }
}

export class GuildStore {
  constructor(guildDir) {
    this.guildDir = guildDir
    this.paths = resolveGuildPaths(guildDir)
  }

  async loadWithMeta() {
    let raw = null
    try {
      raw = JSON.parse(await fsp.readFile(this.paths.snapshotPath, 'utf8'))
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err
    }
    const events = await readEvents(this.paths.eventsPath)
    const ledger = new GuildLedger(raw)
    return {
      ledger,
      journal: {
        eventCount: events.length,
        lastEventId: events.at(-1)?.id ?? `e${events.length}`,
      },
    }
  }

  async _save(ledger, event) {
    await fsp.mkdir(this.paths.dataDir, { recursive: true })
    const ev = { id: `E-${++ledger.seq}`, createdAt: new Date().toISOString(), ...event }
    await fsp.writeFile(this.paths.snapshotPath, JSON.stringify(ledger.serialize(), null, 2), 'utf8')
    await fsp.appendFile(this.paths.eventsPath, `${JSON.stringify(ev)}\n`, 'utf8')
    return ev
  }

  async mutate(op, params = {}) {
    const { ledger } = await this.loadWithMeta()
    let result
    let event

    if (op === 'root') {
      const id = params.messageId || `R-${ledger.seq + 1}`
      const root = {
        id,
        original: params.original ?? '',
        origin: { originSessionId: params.session ?? GUILD_POOL },
        corrections: [],
      }
      ledger.roots.set(id, root)
      result = root
      event = { type: 'root', id }
    } else if (op === 'create') {
      const groupId = `G-${ledger.seq + 1}`
      const members = []
      const holder = params.options?.pool ? GUILD_POOL : (params.session ?? GUILD_POOL)
      for (let i = 0; i < (params.tasks ?? []).length; i++) {
        const tid = `T-${ledger.seq + 1}-${i + 1}`
        const item = params.tasks[i]
        ledger.tickets.set(tid, {
          id: tid,
          task: item.task,
          original: item.original ?? null,
          group: groupId,
          holder,
          epoch: 0,
          blocker: null,
          result: null,
          corrections: [],
          origin: { originSessionId: params.session ?? GUILD_POOL },
        })
        members.push(tid)
      }
      const group = { id: groupId, source: params.source, members, resume: params.resume ?? null, acked: false }
      ledger.groups.set(groupId, group)
      result = group
      event = { type: 'create', groupId, members }
    } else if (op === 'amend') {
      const target = ledger.roots.get(params.id) ?? ledger.tickets.get(params.id)
      if (!target) throw Object.assign(new Error(`Unknown node: ${params.id}`), { code: 'UNKNOWN_TICKET' })
      const kind = params.amendment?.kind
      if (kind === 'correction') {
        const amendId = `A-${ledger.seq + 1}`
        target.corrections = target.corrections ?? []
        target.corrections.push({
          id: amendId,
          actor: params.actor ?? 'frontdesk',
          text: params.amendment.text,
          ref: params.amendment.ref ?? null,
          createdAt: new Date().toISOString(),
        })
        result = { id: amendId }
      } else if (kind === 'blocker') {
        target.blocker = { text: params.amendment.text, actor: params.actor ?? 'frontdesk' }
        result = { blocker: target.blocker }
      } else if (kind === 'clear-blocker') {
        target.blocker = null
        result = { blocker: null }
      }
      event = { type: 'amend', id: params.id, kind }
    } else if (op === 'finish') {
      const t = ledger.tickets.get(params.ticketId)
      if (!t) throw Object.assign(new Error(`Unknown ticket: ${params.ticketId}`), { code: 'UNKNOWN_TICKET' })
      t.result = { status: params.status ?? 'completed', reply: params.reply ?? '' }
      result = t
      event = { type: 'finish', ticketId: t.id }
    } else if (op === 'transfer') {
      const t = ledger.tickets.get(params.ticketId)
      if (!t) throw Object.assign(new Error(`Unknown ticket: ${params.ticketId}`), { code: 'UNKNOWN_TICKET' })
      if (params.expectedEpoch !== undefined && Number(params.expectedEpoch) !== t.epoch) {
        throw Object.assign(new Error('Epoch mismatch'), { code: 'STALE_EPOCH' })
      }
      const fromHolder = t.holder
      t.holder = params.toHolder
      t.epoch += 1
      if (params.holdForHandoff) {
        t.blocker = { text: params.handoffNote || '待交接' }
      }
      result = { ticketId: t.id, fromHolder, toHolder: t.holder, epoch: t.epoch }
      event = { type: 'transfer', ticketId: t.id, fromHolder, toHolder: t.holder, epoch: t.epoch }
    } else {
      throw Object.assign(new Error(`Unsupported mutate op: ${op}`), { code: 'INVALID_INPUT' })
    }

    await this._save(ledger, event)
    return { result, ledger }
  }
}
