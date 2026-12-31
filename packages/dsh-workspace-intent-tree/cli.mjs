#!/usr/bin/env node
/**
 * Agent-scoped CLI for @local/dsh-workspace-intent-tree.
 *
 * Designed for ACP sessions (AGY, Codex, Claude Code, etc.) that do not have
 * DSH's native `intent_tree` tool mounted. Shares the exact same IntentTreeService,
 * file locks, horizon projection, and hardcoded `actorRole: 'agent'` invariants.
 */

import fs from 'node:fs'
import process from 'node:process'
import { IntentTreeService } from './src/service.js'
import { GLOBAL_WORKSPACE_ID, INTENT_TREE_ACTIONS, isGlobalWorkspaceId } from './src/schema.js'

const HELP = `Usage: intent-tree <action> [positional] [options]

Common actions:
  snapshot [--detail horizon|tiered|full] [--focus <id>] [--scope global]
  overview [--scope global]
  read <id> [--depth 1] [--rule <ruleId>] [--open <openId>]
  claim <id1,id2,...> [--mode replace|add|clear] [--note "..."]
  update <id> [--kind task|decision|intent] [--status <status>] [--title "..."] [--summary "..."] [--relates-to id1,id2] [--relation-notes '<json>'] [--holder <id>] [--parent <id>]
  finish <id> --reply "..." --evidence <path>
  create --title "..." [--kind task|decision|intent] [--parent <id>] [--status running|debt|...] [--summary "..."] [--quote "..."]
  open --title "..." [--text "..."] [--anchor <nodeId>]
  exec '<json>'             Execute any intent_tree action via raw JSON payload

Global options:
  -w, --workspace <path>    Target workspace path or "__global__" (default: cwd)
  -s, --scope <scope>       "workspace" (default) or "global"
  --session <id>            Actor/session ID (default: $DSH_SESSION_ID or "acp-cli")
  --dsh-home <path>         Override DSH_HOME for global ledger
  --json '<json>'           Merge raw JSON payload fields into action args
  --stdin                   Read JSON payload from stdin
  --compact                 Compact single-line JSON output
  -h, --help                Show this help

All mutations run with actorRole="agent" (same guardrails as DSH native intent_tree tool).
Supported actions: ${INTENT_TREE_ACTIONS.join(', ')}
`

function readStdin() {
  return fs.readFileSync(0, 'utf8')
}

function parseList(raw) {
  return String(raw || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
}

function parseArgv(argv) {
  const opts = {}
  const positional = []
  let i = 0
  while (i < argv.length) {
    const tok = argv[i]
    if (tok === '-h' || tok === '--help') {
      opts.help = true
      i += 1
      continue
    }
    if (tok === '--stdin') {
      opts.stdin = true
      i += 1
      continue
    }
    if (tok === '--compact') {
      opts.compact = true
      i += 1
      continue
    }
    if (tok === '--include-completed-children') {
      opts.includeCompletedChildren = true
      i += 1
      continue
    }
    if (tok.startsWith('--')) {
      const eq = tok.indexOf('=')
      let key, val
      if (eq !== -1) {
        key = tok.slice(2, eq)
        val = tok.slice(eq + 1)
        i += 1
      } else {
        key = tok.slice(2)
        val = argv[i + 1]
        i += 2
      }
      opts[key] = val
      continue
    }
    if (tok === '-w' || tok === '-s') {
      opts[tok === '-w' ? 'workspace' : 'scope'] = argv[i + 1]
      i += 2
      continue
    }
    positional.push(tok)
    i += 1
  }
  return { opts, positional }
}

async function main() {
  const { opts, positional } = parseArgv(process.argv.slice(2))
  if (opts.help || (positional.length === 0 && !opts.json && !opts.stdin)) {
    process.stdout.write(HELP)
    process.exit(0)
  }

  let payload = {}
  if (opts.stdin) {
    const raw = readStdin().trim()
    if (raw) payload = { ...payload, ...JSON.parse(raw) }
  }
  if (opts.json) {
    payload = { ...payload, ...JSON.parse(opts.json) }
  }

  const first = positional[0]
  if (first === 'exec') {
    if (positional[1]) {
      payload = { ...payload, ...JSON.parse(positional[1]) }
    }
  } else if (first && !payload.action) {
    payload.action = first
  }

  const action = String(payload.action || '').trim()
  if (!action) {
    throw new Error('Missing action. Run `intent-tree --help` for usage.')
  }

  const restPos = first === 'exec' ? positional.slice(2) : positional.slice(1)

  // Map ergonomic positional & flag shortcuts
  if (action === 'read' && restPos[0]) {
    if (restPos[0].startsWith('rule:')) payload.ruleRootId = payload.ruleRootId || restPos[0]
    else if (restPos[0].startsWith('O-')) payload.openId = payload.openId || restPos[0]
    else if (restPos.length > 1) payload.nodeIds = payload.nodeIds || restPos
    else payload.nodeId = payload.nodeId || restPos[0]
  } else if ((action === 'claim' || action === 'focus') && restPos.length > 0 && !payload.nodeIds) {
    payload.nodeIds = restPos.flatMap(parseList)
  } else if (restPos[0] && !payload.id && !payload.nodeId) {
    if (['update', 'finish', 'assign', 'split', 'inspect', 'handoff', 'archive'].includes(action)) {
      payload.id = restPos[0]
    }
  }

  if (opts.workspace !== undefined) payload.workspace = opts.workspace
  if (opts.scope !== undefined) payload.scope = opts.scope
  if (opts.detail !== undefined) payload.detail = opts.detail
  if (opts.focus !== undefined) payload.focusId = opts.focus
  if (opts['include-children'] !== undefined) payload.includeChildren = opts['include-children']
  if (opts.id !== undefined) payload.id = opts.id
  if (opts['node-id'] !== undefined) payload.nodeId = opts['node-id']
  if (opts['node-ids'] !== undefined) payload.nodeIds = parseList(opts['node-ids'])
  if (opts.rule !== undefined) payload.ruleRootId = opts.rule
  if (opts.open !== undefined) payload.openId = opts.open
  if (opts.depth !== undefined) payload.depth = Number(opts.depth)
  if (opts.includeCompletedChildren) payload.includeCompletedChildren = true
  if (opts.status !== undefined) payload.status = opts.status
  if (opts.kind !== undefined) payload.kind = opts.kind
  if (opts.title !== undefined) payload.title = opts.title
  if (opts.summary !== undefined) payload.summary = opts.summary
  if (opts.quote !== undefined) payload.userQuote = opts.quote
  if (opts.holder !== undefined) payload.holder = opts.holder
  if (opts.parent !== undefined) payload.parentId = opts.parent
  if (opts['depends-on'] !== undefined) payload.dependsOn = parseList(opts['depends-on'])
  if (opts['relates-to'] !== undefined) payload.relatesTo = parseList(opts['relates-to'])
  if (opts['relation-notes'] !== undefined) payload.relationNotes = JSON.parse(opts['relation-notes'])
  if (opts.mode !== undefined) payload.mode = opts.mode
  if (opts.note !== undefined) payload.note = opts.note
  if (opts.reply !== undefined) payload.reply = opts.reply
  if (opts.evidence !== undefined) payload.evidence = opts.evidence
  if (opts.path !== undefined) payload.path = opts.path
  if (opts.text !== undefined) payload.text = opts.text
  if (opts.anchor !== undefined) payload.anchorNodeId = opts.anchor
  if (opts.reason !== undefined) payload.reason = opts.reason
  if (opts['expected-revision'] !== undefined) payload.expectedRevision = Number(opts['expected-revision'])
  if (opts['expected-epoch'] !== undefined) payload.expectedEpoch = Number(opts['expected-epoch'])
  if (opts['idempotency-key'] !== undefined) payload.idempotencyKey = opts['idempotency-key']

  const cwd = process.cwd()
  const isGlobalScope = typeof payload.scope === 'string' && payload.scope.trim().toLowerCase() === 'global'
  const resolvedWorkspace = isGlobalScope || isGlobalWorkspaceId(payload.workspace)
    ? GLOBAL_WORKSPACE_ID
    : (payload.workspace || cwd)

  const sessionId =
    (typeof opts.session === 'string' && opts.session.trim()) ||
    (typeof process.env.DSH_SESSION_ID === 'string' && process.env.DSH_SESSION_ID.trim()) ||
    'acp-cli'

  const service = new IntentTreeService({
    defaultWorkspace: cwd,
    ...(opts['dsh-home'] ? { dshHome: opts['dsh-home'] } : {}),
  })

  try {
    const res = await service.execute({
      ...payload,
      detail: payload.detail !== undefined ? payload.detail : 'horizon',
      workspace: resolvedWorkspace,
      cwd,
      actor: sessionId,
      sessionId,
      // Hardcoded AFTER ...payload so CLI callers can NEVER spoof boss/user privilege
      actorRole: 'agent',
    })
    const out = opts.compact ? JSON.stringify(res) : JSON.stringify(res, null, 2)
    process.stdout.write(`${out}\n`)
    if (res && res.ok === false) process.exitCode = 1
  } finally {
    service.dispose()
  }
}

main().catch((err) => {
  const errPayload = {
    ok: false,
    error: {
      code: err?.code || 'CLI_ERROR',
      message: err instanceof Error ? err.message : String(err),
      ...(err?.details ? { details: err.details } : {}),
    },
  }
  process.stderr.write(`${JSON.stringify(errPayload, null, 2)}\n`)
  process.exit(1)
})
