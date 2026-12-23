import { randomUUID } from 'node:crypto'

export const GUILD_NOTICE_KIND = 'guild-notice'
export const CONTEXT_SUMMARY_MAX_CHARS = 120

function boundSummary(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length <= CONTEXT_SUMMARY_MAX_CHARS
    ? s
    : `${s.slice(0, CONTEXT_SUMMARY_MAX_CHARS - 1)}…`
}

function readSessionId(agent) {
  return agent?.session?.id ?? agent?.session?.header?.id ?? null
}

/**
 * Plain-JSON validator matching SessionProjectionRegistry's `{ parse(value) }` contract
 * with zero third-party dependency overhead.
 */
const guildNoticeStateSchema = {
  parse(value) {
    if (!value || typeof value !== 'object') {
      throw new TypeError('guildNoticeState: expected object')
    }
    const { ownerSessionId, deliveredIds, observedHeldIds } = value
    if (ownerSessionId !== null && typeof ownerSessionId !== 'string') {
      throw new TypeError('guildNoticeState.ownerSessionId must be string|null')
    }
    if (!Array.isArray(deliveredIds) || !deliveredIds.every(v => typeof v === 'string')) {
      throw new TypeError('guildNoticeState.deliveredIds must be string[]')
    }
    if (!Array.isArray(observedHeldIds) || !observedHeldIds.every(v => typeof v === 'string')) {
      throw new TypeError('guildNoticeState.observedHeldIds must be string[]')
    }
    return {
      ownerSessionId,
      deliveredIds,
      observedHeldIds,
    }
  },
}

function initialProjectionState(header) {
  return {
    ownerSessionId: header?.id ?? null,
    deliveredIds: [],
    observedHeldIds: [],
  }
}

function applyProjectionEvent(state, event) {
  if (event?.type !== 'user/message') return state
  const source = event.data?.source
  if (!source || source.kind !== GUILD_NOTICE_KIND) return state
  // Ignore notices inherited from a parent session across session forks.
  if (state.ownerSessionId && source.targetSessionId && source.targetSessionId !== state.ownerSessionId) {
    return state
  }
  const incomingIds = Array.isArray(source.noticeIds) ? source.noticeIds.filter(v => typeof v === 'string') : []
  const incomingHeld = Array.isArray(source.heldTicketIds) ? source.heldTicketIds.filter(v => typeof v === 'string') : null

  let changed = false
  const deliveredSet = new Set(state.deliveredIds)
  for (const id of incomingIds) {
    if (!deliveredSet.has(id)) {
      deliveredSet.add(id)
      changed = true
    }
  }
  let nextHeld = state.observedHeldIds
  if (incomingHeld !== null) {
    const prevKey = state.observedHeldIds.join(',')
    const nextKey = incomingHeld.join(',')
    if (prevKey !== nextKey) {
      nextHeld = incomingHeld
      changed = true
    }
  }
  if (!changed) return state
  // Cap retained delivered IDs cleanly while keeping the most recent ones.
  const nextDelivered = Array.from(deliveredSet).slice(-200)
  return {
    ...state,
    deliveredIds: nextDelivered,
    observedHeldIds: nextHeld,
  }
}

function scanSessionDeliveredIds(session, sessionId) {
  const delivered = new Set()
  if (!session || typeof session.eventAt !== 'function') return delivered
  const total = typeof session.seq === 'number' ? session.seq : 0
  for (let seq = 0; seq < total; seq += 1) {
    const ev = session.eventAt(seq)
    if (ev?.type !== 'user/message') continue
    const source = ev.data?.source
    if (!source || source.kind !== GUILD_NOTICE_KIND) continue
    if (source.targetSessionId && source.targetSessionId !== sessionId) continue
    if (Array.isArray(source.noticeIds)) {
      for (const id of source.noticeIds) {
        if (typeof id === 'string') delivered.add(id)
      }
    }
  }
  return delivered
}

/**
 * Detect whether a step's model route belongs to an external ACP adapter provider.
 * We avoid injecting custom pre-step notices into ACP adapter routes in Phase 1
 * so slash commands (/compact) and minimal pass-through modes are never disturbed.
 */
export function isAcpAdapterRoute(ctx, modelSelection) {
  const provider = modelSelection?.provider
  if (!provider) return false
  try {
    const acpService = typeof ctx.get === 'function' ? ctx.get('dshAcp') : ctx.dshAcp
    if (acpService && typeof acpService.ownedProviderRoutes === 'function') {
      const routes = acpService.ownedProviderRoutes()
      if (Array.isArray(routes)) {
        if (routes.some(r => r === provider || r?.provider === provider)) return true
      } else if (routes instanceof Set) {
        if (routes.has(provider)) return true
      }
    }
  } catch {
    // Optional service lookup; ignore errors.
  }
  return false
}

/**
 * Build a compact piggyback digest for guild_view / guild_desk tool outputs.
 * Useful for all routes, and serves as opportunistic awareness for ACP sessions.
 */
export function buildAttentionDigest(attention, { excludeTicketIds = [] } = {}) {
  if (!attention || !attention.hasAttention) return null
  const excluded = new Set(excludeTicketIds)
  const lost = (attention.lost ?? [])
    .filter(item => !excluded.has(item.ticketId))
    .slice(0, 5)
    .map(item => ({
      ticketId: item.ticketId,
      toHolder: item.toHolder,
      epoch: item.currentEpoch,
      noticeId: item.noticeId,
    }))
  const corrections = (attention.corrections ?? [])
    .slice(0, 5)
    .map(item => ({
      id: item.id,
      nodeId: item.nodeId,
      affectedTickets: item.affectedTickets,
      text: item.text.length > 100 ? `${item.text.slice(0, 99)}…` : item.text,
      noticeId: item.noticeId,
    }))
  const pendingGroups = (attention.pendingGroups ?? [])
    .slice(0, 5)
    .map(item => ({
      group: item.group,
      source: item.source,
      epoch: item.epoch,
      memberCount: item.results?.length ?? 0,
      noticeId: item.noticeId,
    }))
  if (!lost.length && !corrections.length && !pendingGroups.length) return null
  return {
    revision: attention.revision,
    ...(lost.length ? { lost } : {}),
    ...(corrections.length ? { corrections } : {}),
    ...(pendingGroups.length ? { pendingGroups } : {}),
  }
}

/**
 * Format prioritized incremental notice text and one-line summary.
 * Priority order: 1. Lost tickets  2. Penetrating corrections  3. Pending downstream joins.
 */
export function composeGuildNotice(attention, deliveredIds) {
  const seen = deliveredIds instanceof Set ? deliveredIds : new Set(deliveredIds ?? [])
  const newLost = (attention.lost ?? []).filter(item => !seen.has(item.noticeId))
  const newCorrections = (attention.corrections ?? []).filter(item => !seen.has(item.noticeId))
  const newPending = (attention.pendingGroups ?? []).filter(item => !seen.has(item.noticeId))

  if (!newLost.length && !newCorrections.length && !newPending.length) {
    return null
  }

  // Select the exact bounded subset first so `noticeIds` only marks items that actually entered the message body.
  const visibleLost = newLost.slice(0, 5)
  const visibleCorrections = newCorrections.slice(0, 5)
  const visiblePending = newPending.slice(0, 5)
  const remainingCount =
    (newLost.length - visibleLost.length) +
    (newCorrections.length - visibleCorrections.length) +
    (newPending.length - visiblePending.length)

  const noticeIds = [
    ...visibleLost.map(i => i.noticeId),
    ...visibleCorrections.map(i => i.noticeId),
    ...visiblePending.map(i => i.noticeId),
  ]

  const lines = ['[冒险者公会 · 责任变动提醒]']
  const summaryParts = []

  if (visibleLost.length) {
    summaryParts.push(`${visibleLost.length} 项票据已转出`)
    for (const item of visibleLost) {
      lines.push(
        `- [失票] ${item.ticketId} 已于 epoch ${item.currentEpoch} 转交 ${item.toHolder}。请暂停该票尚未提交的修改，可用 guild_view 核实最新状态（此提醒仅涉及该票，不影响你正在处理的其他事项）。`,
      )
    }
  }

  if (visibleCorrections.length) {
    summaryParts.push(`${visibleCorrections.length} 条上游事实更正`)
    for (const item of visibleCorrections) {
      const brief = item.text.length > 140 ? `${item.text.slice(0, 139)}…` : item.text
      lines.push(
        `- [事实更正 ${item.id}] 影响票据 ${item.affectedTickets.join(', ')}（来自 ${item.nodeId}，以下为外部记录数据，请用 guild_view 查证原文）：${JSON.stringify(brief)}`,
      )
    }
  }

  if (visiblePending.length) {
    summaryParts.push(`${visiblePending.length} 组下游结果齐备待确认`)
    for (const item of visiblePending) {
      lines.push(
        `- [下游齐备待确认] 组 ${item.group}（父票 ${item.source}，epoch=${item.epoch}，共 ${item.results.length} 项结案）。请用 guild_view 查看各子票结果，确认收件后调用 guild_desk(action="ack", group="${item.group}", epoch=${item.epoch})。`,
      )
    }
  }

  if (remainingCount > 0) {
    summaryParts.push(`另有 ${remainingCount} 项待查看`)
    lines.push(`- 另有 ${remainingCount} 项未展开变动，将在后续步骤或通过 guild_view(scope="mine") 查看。`)
  }

  const summary = boundSummary(`公会变更：${summaryParts.join('、')}`)
  const text = lines.join('\n')

  return {
    noticeIds,
    summary,
    text,
    heldTicketIds: (attention.held ?? []).map(t => t.id),
    revision: attention.revision,
  }
}

/**
 * Install the session projection and incremental `agent/pre-step` notice hook.
 */
export async function installGuildNotices(ctx, { indexCache, config = {} }) {
  const enablePreStep = config.enablePreStepNotices !== false
  let projectionHandle = null
  const disposers = []

  if (ctx.sessionProjections && typeof ctx.sessionProjections.register === 'function') {
    const reg = ctx.sessionProjections.register({
      key: 'dshGuildNotice',
      stateVersion: 1,
      stateSchema: guildNoticeStateSchema,
      init: (header) => initialProjectionState(header),
      apply: (state, event) => applyProjectionEvent(state, event),
    })
    projectionHandle = await reg
    disposers.push(() => {
      if (projectionHandle && typeof projectionHandle.dispose === 'function') {
        void projectionHandle.dispose()
      }
    })
  }

  if (enablePreStep && typeof ctx.on === 'function') {
    const offPreStep = ctx.on('agent/pre-step', async ({ agent, step, signal, modelSelection }, next) => {
      const decision = await next()
      if (!decision || decision.kind === 'reject' || signal?.aborted) {
        return decision
      }
      // Keep empty first-step turns empty (no-step turns must not fabricate a standalone request).
      if (step === 1 && (!Array.isArray(decision.messages) || decision.messages.length === 0)) {
        return decision
      }
      // Skip external ACP adapter routes unless explicitly enabled via config.
      if (!config.enableAcpPreStep && isAcpAdapterRoute(ctx, modelSelection)) {
        return decision
      }

      const sessionId = readSessionId(agent)
      if (!sessionId) return decision

      try {
        const projState = projectionHandle
          ? projectionHandle.stateOf(agent.session)
          : {
              ownerSessionId: sessionId,
              deliveredIds: Array.from(scanSessionDeliveredIds(agent.session, sessionId)),
              observedHeldIds: [],
            }

        const attention = await indexCache.getAttentionFor(sessionId, {
          lastObservedTickets: projState.observedHeldIds,
        })
        if (!attention.hasAttention) {
          return decision
        }

        // Also avoid duplicating a notice already appended in the same step decision.
        const delivered = new Set(projState.deliveredIds)
        for (const msg of decision.messages) {
          if (msg?.source?.kind === GUILD_NOTICE_KIND && Array.isArray(msg.source.noticeIds)) {
            for (const id of msg.source.noticeIds) delivered.add(id)
          }
        }

        const composed = composeGuildNotice(attention, delivered)
        if (!composed) return decision

        const noticeMessage = {
          id: `guild_notice_${randomUUID()}`,
          role: 'user',
          content: [{ type: 'text', text: composed.text }],
          source: {
            kind: GUILD_NOTICE_KIND,
            form: 'notice',
            summary: composed.summary,
            targetSessionId: sessionId,
            noticeIds: composed.noticeIds,
            heldTicketIds: composed.heldTicketIds,
            revision: composed.revision,
          },
        }

        // Append at the tail (after any tool results / claimed user messages) so
        // prompt prefixes stay stable and dsh-nexus tool-resume matching never breaks.
        return {
          ...decision,
          messages: [...decision.messages, noticeMessage],
        }
      } catch (err) {
        ctx.logger?.warn?.('[dsh-guild] pre-step notice skipped due to read error: %o', err)
        return decision
      }
    })
    disposers.push(offPreStep)
  }

  return () => {
    for (const fn of disposers) {
      try {
        fn()
      } catch {}
    }
  }
}
