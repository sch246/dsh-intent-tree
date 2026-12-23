export const GUILD_POOL = 'guild'

/**
 * Minimal self-contained file-backed GuildLedger contract fixture.
 * Mirrors the public contract consumed by `dsh-guild` host modules without
 * coupling unit/integration tests to `/root/dsh/instances/*`.
 */
export class GuildLedger {
  constructor(state = null) {
    this.roots = new Map()
    this.tickets = new Map()
    this.groups = new Map()
    this.seq = state?.seq ?? 0
    if (state) {
      for (const r of state.roots ?? []) this.roots.set(r.id, structuredClone(r))
      for (const t of state.tickets ?? []) this.tickets.set(t.id, structuredClone(t))
      for (const g of state.groups ?? []) this.groups.set(g.id, structuredClone(g))
    }
  }

  serialize() {
    return {
      seq: this.seq,
      roots: Array.from(this.roots.values()),
      tickets: Array.from(this.tickets.values()),
      groups: Array.from(this.groups.values()),
    }
  }

  has(id) {
    return this.roots.has(id) || this.tickets.has(id) || this.groups.has(id)
  }

  openPool() {
    return Array.from(this.tickets.values()).filter(t => !t.result && t.holder === GUILD_POOL)
  }

  activeTickets() {
    return Array.from(this.tickets.values()).filter(t => !t.result && t.holder !== GUILD_POOL)
  }

  ticketsHeldBy(holder) {
    return Array.from(this.tickets.values()).filter(t => !t.result && t.holder === holder)
  }

  allPending() {
    const out = []
    for (const g of this.groups.values()) {
      if (g.acked) continue
      const members = g.members.map(id => this.tickets.get(id)).filter(Boolean)
      if (members.length && members.every(m => Boolean(m.result))) {
        const parent = this.tickets.get(g.source)
        out.push({
          group: g.id,
          source: g.source,
          holder: parent?.holder ?? GUILD_POOL,
          epoch: parent?.epoch ?? 0,
          results: members.map(m => ({ id: m.id, ...m.result })),
          noticeId: `pending:${g.id}:${parent?.epoch ?? 0}`,
        })
      }
    }
    return out
  }

  pending(holder) {
    return this.allPending().filter(p => p.holder === holder)
  }

  _intentChain(ticket) {
    const layers = []
    let curGroupId = ticket.group
    while (curGroupId) {
      const grp = this.groups.get(curGroupId)
      if (!grp) break
      const src = this.tickets.get(grp.source) ?? this.roots.get(grp.source)
      if (!src) break
      layers.unshift({
        id: src.id,
        task: src.task,
        original: src.original,
        resume: grp.resume ?? null,
        corrections: structuredClone(src.corrections ?? []),
      })
      curGroupId = src.group ?? null
    }
    return layers
  }

  _intentRevision(node, intent) {
    const corrIds = [
      ...(intent ?? []).flatMap(l => (l.corrections ?? []).map(c => c.id)),
      ...(node.corrections ?? []).map(c => c.id),
    ]
    return `rev:${node.epoch ?? 0}:${corrIds.join(',') || '0'}`
  }

  view(id, { includeIntent = true } = {}) {
    if (this.roots.has(id)) {
      const r = structuredClone(this.roots.get(id))
      return { kind: 'root', ...r }
    }
    if (this.groups.has(id)) {
      const g = structuredClone(this.groups.get(id))
      return { kind: 'group', ...g }
    }
    if (this.tickets.has(id)) {
      const t = structuredClone(this.tickets.get(id))
      const intent = includeIntent ? this._intentChain(t) : undefined
      return {
        kind: 'ticket',
        ...t,
        ...(includeIntent ? { intent } : {}),
        intentRevision: this._intentRevision(t, intent ?? this._intentChain(t)),
      }
    }
    throw Object.assign(new Error(`Unknown node: ${id}`), { code: 'UNKNOWN_TICKET' })
  }

  attentionFor(holder, { events = [] } = {}) {
    const heldTickets = this.ticketsHeldBy(holder)
    const held = heldTickets.map(t => {
      const v = this.view(t.id, { includeIntent: true })
      return {
        id: t.id,
        epoch: t.epoch,
        task: t.task,
        group: t.group,
        blocker: t.blocker ?? null,
        intentRevision: v.intentRevision,
      }
    })

    const corrMap = new Map()
    for (const t of heldTickets) {
      const v = this.view(t.id, { includeIntent: true })
      for (const layer of v.intent ?? []) {
        for (const corr of layer.corrections ?? []) {
          const prev = corrMap.get(corr.id)
          if (prev) {
            if (!prev.affectedTickets.includes(t.id)) prev.affectedTickets.push(t.id)
          } else {
            corrMap.set(corr.id, {
              id: corr.id,
              nodeId: layer.id,
              text: corr.text,
              actor: corr.actor,
              ref: corr.ref ?? null,
              createdAt: corr.createdAt,
              affectedTickets: [t.id],
            })
          }
        }
      }
    }
    const corrections = Array.from(corrMap.values()).map(item => {
      const affected = [...item.affectedTickets].sort()
      return { ...item, affectedTickets: affected, noticeId: `corr:${item.id}:${affected.join(',')}` }
    })

    const lost = []
    for (const ev of events) {
      if (ev.type === 'transfer' && ev.fromHolder === holder && ev.toHolder !== holder) {
        const cur = this.tickets.get(ev.ticketId)
        if (cur && cur.holder !== holder) {
          lost.push({
            ticketId: ev.ticketId,
            toHolder: cur.holder,
            currentEpoch: cur.epoch,
            noticeId: `lost:${ev.ticketId}:${cur.epoch}:${cur.holder}`,
          })
        }
      }
    }

    const pendingGroups = this.pending(holder)
    return {
      holder,
      hasAttention: lost.length > 0 || corrections.length > 0 || pendingGroups.length > 0,
      held,
      lost,
      corrections,
      pendingGroups,
    }
  }
}
