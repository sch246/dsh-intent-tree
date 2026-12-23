import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { buildAttentionDigest, composeGuildNotice, isAcpAdapterRoute } from '../src/host/notices.js'
import { GuildPresenceTracker } from '../src/host/presence.js'
import { GuildIndexCache } from '../src/host/index-cache.js'
import { createFakeContext, createFakeSession, makeTempGuild } from './fixtures/fake-host.mjs'

test('notices: composeGuildNotice caps batches at 5 without marking truncated items delivered', () => {
  const manyCorrections = Array.from({ length: 7 }, (_, idx) => ({
    id: `A-${idx}`,
    nodeId: 'R-1',
    text: `更正 ${idx}`,
    affectedTickets: ['T-1'],
    noticeId: `corr:A-${idx}:T-1`,
  }))
  const attention = { held: [], lost: [], corrections: manyCorrections, pendingGroups: [], revision: 'r1' }

  const batch1 = composeGuildNotice(attention, new Set())
  assert.equal(batch1.noticeIds.length, 5)
  assert.match(batch1.text, /另有 2 项/)

  const batch2 = composeGuildNotice(attention, new Set(batch1.noticeIds))
  assert.equal(batch2.noticeIds.length, 2)
  assert.doesNotMatch(batch2.text, /另有/)

  const batch3 = composeGuildNotice(attention, new Set([...batch1.noticeIds, ...batch2.noticeIds]))
  assert.equal(batch3, null)
})

test('notices: buildAttentionDigest filters excluded tickets and isAcpAdapterRoute handles all provider route shapes', () => {
  const attention = {
    hasAttention: true,
    revision: 'r2',
    lost: [
      { ticketId: 'T-1', toHolder: 'guild', currentEpoch: 2, noticeId: 'lost:1' },
      { ticketId: 'T-2', toHolder: 'sess-X', currentEpoch: 3, noticeId: 'lost:2' },
    ],
    corrections: [],
    pendingGroups: [],
  }
  const digest = buildAttentionDigest(attention, { excludeTicketIds: ['T-1'] })
  assert.deepEqual(digest.lost.map(i => i.ticketId), ['T-2'])
  assert.equal(buildAttentionDigest(attention, { excludeTicketIds: ['T-1', 'T-2'] }), null)

  const acpCases = [
    ['array of strings', { get: () => ({ ownedProviderRoutes: () => ['acp-a'] }) }, { provider: 'acp-a' }, true],
    ['array of route objects', { get: () => ({ ownedProviderRoutes: () => [{ provider: 'acp-b' }] }) }, { provider: 'acp-b' }, true],
    ['Set of providers', { get: () => ({ ownedProviderRoutes: () => new Set(['acp-c']) }) }, { provider: 'acp-c' }, true],
    ['unmatched provider', { get: () => ({ ownedProviderRoutes: () => ['acp-a'] }) }, { provider: 'deepseek' }, false],
    ['missing provider', { get: () => ({ ownedProviderRoutes: () => ['acp-a'] }) }, {}, false],
    ['throwing service lookup', { get: () => { throw new Error('boom') } }, { provider: 'acp-a' }, false],
  ]
  for (const [label, ctx, sel, expected] of acpCases) {
    assert.equal(isAcpAdapterRoute(ctx, sel), expected, label)
  }
})

test('presence: cancelRunningTurn covers all 6 guard branches and lifecycle events', () => {
  const ctx = createFakeContext()
  const tracker = new GuildPresenceTracker(ctx, { instanceId: 'test-inst' })
  tracker.start()

  const cancelled = []
  const cases = [
    ['session_not_loaded', 'missing-sess', null, {}, { requested: false, reason: 'session_not_loaded' }],
    [
      'session_not_running',
      'sess-idle',
      { session: createFakeSession('sess-idle', [{ type: 'turn/start', data: { turn: 1 } }]), status: 'idle', cancel() {} },
      {},
      { requested: false, reason: 'session_not_running' },
    ],
    [
      'turn_already_ended',
      'sess-ended',
      {
        session: createFakeSession('sess-ended', [{ type: 'turn/start', data: { turn: 1 } }, { type: 'turn/end', data: { turn: 1 } }]),
        status: 'running',
        cancel() {},
      },
      {},
      { requested: false, reason: 'turn_already_ended' },
    ],
    [
      'turn_mismatch',
      'sess-mismatch',
      { session: createFakeSession('sess-mismatch', [{ type: 'turn/start', data: { turn: 2 } }]), status: 'running', cancel() {} },
      { expectedTurnStartSeq: 9 },
      { requested: false, reason: 'turn_mismatch' },
    ],
    [
      'cancel_unsupported',
      'sess-nocancel',
      { session: createFakeSession('sess-nocancel', [{ type: 'turn/start', data: { turn: 1 } }]), status: 'running' },
      {},
      { requested: false, reason: 'cancel_unsupported' },
    ],
    [
      'requested_true',
      'sess-ok',
      {
        session: createFakeSession('sess-ok', [{ type: 'turn/start', data: { turn: 3 } }]),
        status: 'running',
        cancel: (reason, opts) => cancelled.push({ reason, opts }),
      },
      { expectedTurnStartSeq: 0 },
      { requested: true, turn: 3, turnStartSeq: 0 },
    ],
  ]

  for (const [label, sid, agent, opts, expected] of cases) {
    if (agent) ctx.emit('agent/created', agent)
    const outcome = tracker.cancelRunningTurn(sid, opts)
    for (const [k, v] of Object.entries(expected)) {
      assert.equal(outcome[k], v, `${label}.${k}`)
    }
  }
  assert.deepEqual(cancelled, [{ reason: { kind: 'user' }, opts: { keepInbox: true } }])

  // agent/status and agent/disposed update live presence; dispose() clears listeners and maps.
  const tracked = {
    session: createFakeSession('sess-life', [{ type: 'turn/start', data: { turn: 1 } }]),
    status: 'idle',
    model: { current: () => ({ provider: 'leaf', model: 'm1' }) },
  }
  ctx.emit('agent/created', tracked)
  assert.equal(tracker.getSessionPresence('sess-life').state, 'idle')

  tracked.status = 'running'
  ctx.emit('agent/status', tracked, 'running')
  assert.equal(tracker.getSessionPresence('sess-life').state, 'running')
  assert.equal(tracker.getSessionPresence('sess-life').model, 'm1')

  ctx.emit('agent/disposed', tracked)
  assert.equal(tracker.getSessionPresence('sess-life').state, 'unloaded')

  tracker.dispose()
  ctx.emit('agent/created', tracked)
  assert.equal(tracker.getSessionPresence('sess-life').state, 'unloaded')
})

test('index-cache: deduplicates concurrent inflight loads, invalidates on mutation/explicit call, and recovers after error', async t => {
  const guildDir = await makeTempGuild('dsh-guild-cache-')
  t.after(() => fsp.rm(guildDir, { recursive: true, force: true }))

  const dataDir = path.join(guildDir, 'data')
  await fsp.mkdir(dataDir, { recursive: true })
  const paths = {
    snapshotPath: path.join(dataDir, 'ledger.json'),
    eventsPath: path.join(dataDir, 'ledger.events.jsonl'),
    mailboxPath: path.join(dataDir, 'mailbox.jsonl'),
    frontdeskPath: path.join(dataDir, 'frontdesk.json'),
    shiftsPath: path.join(dataDir, 'shifts.jsonl'),
    machineAuditPath: path.join(dataDir, 'machine-audit.jsonl'),
  }
  await fsp.writeFile(paths.snapshotPath, '{"v":1}', 'utf8')

  let ledgerLoads = 0
  let snapshotLoads = 0
  let shouldFailNext = false
  let gate = null

  const fakeCore = {
    resolveGuildPaths: () => paths,
    GuildStore: class {
      async loadWithMeta() {
        ledgerLoads += 1
        if (gate) await gate.promise
        if (shouldFailNext) {
          shouldFailNext = false
          throw new Error('transient read error')
        }
        return { ledger: { load: ledgerLoads }, journal: { eventCount: ledgerLoads, lastEventId: `E-${ledgerLoads}` } }
      }
    },
    readEvents: async () => [],
    dispatch: {
      async inspectGuildSnapshot() {
        snapshotLoads += 1
        if (gate) await gate.promise
        return { revision: `S-${snapshotLoads}` }
      },
    },
  }

  const cache = new GuildIndexCache(guildDir, fakeCore)

  // 1) Concurrent inflight calls coalesce into one underlying load.
  gate = Promise.withResolvers()
  const p1 = cache.getLedgerBundle()
  const p2 = cache.getLedgerBundle()
  gate.resolve()
  gate = null
  const [b1, b2] = await Promise.all([p1, p2])
  assert.equal(ledgerLoads, 1)
  assert.equal(b1, b2)

  // 2) Subsequent hit reuses cache when file signature is unchanged.
  const b3 = await cache.getLedgerBundle()
  assert.equal(ledgerLoads, 1)
  assert.equal(b3.revision, 'E-1')

  // 3) Explicit invalidate forces reload; file mutation also busts cache.
  cache.invalidate()
  const b4 = await cache.getLedgerBundle()
  assert.equal(ledgerLoads, 2)
  assert.equal(b4.revision, 'E-2')

  await fsp.writeFile(paths.eventsPath, '{"id":"E-3"}\n', 'utf8')
  const b5 = await cache.getLedgerBundle()
  assert.equal(ledgerLoads, 3)
  assert.equal(b5.revision, 'E-3')

  // 4) Error clears _ledgerInflight so next call recovers cleanly.
  cache.invalidate()
  shouldFailNext = true
  await assert.rejects(cache.getLedgerBundle(), /transient read error/)
  const b6 = await cache.getLedgerBundle()
  assert.equal(b6.revision, 'E-5')

  // 5) Board snapshot coalesces concurrent inflight calls and invalidates when frontdesk file changes.
  gate = Promise.withResolvers()
  const s1 = cache.getBoardSnapshot()
  const s2 = cache.getBoardSnapshot()
  gate.resolve()
  gate = null
  const [r1, r2] = await Promise.all([s1, s2])
  assert.equal(snapshotLoads, 1)
  assert.equal(r1, r2)

  await fsp.writeFile(paths.frontdeskPath, '{"active":true}', 'utf8')
  const r3 = await cache.getBoardSnapshot()
  assert.equal(snapshotLoads, 2)
  assert.equal(r3.revision, 'S-2')
})
