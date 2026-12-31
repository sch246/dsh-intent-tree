/**
 * Authenticated HTTP routes for @local/dsh-workspace-intent-tree under `/api/dsh-intent-tree.*`.
 * All reads and writes go through the single-source-of-truth IntentTreeService.
 *
 * Boss authority (`decide` and user-level mutations) NEVER trusts `body.actorRole`.
 * Instead, it requires:
 * 1. Passing DSH's own owner-only `connection.fetch.register` layer;
 * 2. Trusted same-origin Web UI browser headers (rejecting cross-site & any agent markers);
 * 3. Matching the per-instance cryptographic `x-dsh-intent-tree-ui-token` issued only to trusted Web UI reads.
 */

import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { loadWorkspaceSnapshot } from '../ledger.js'
import { GLOBAL_WORKSPACE_ID, IntentTreeError, httpStatusForError, isGlobalWorkspaceId } from '../schema.js'

export const UI_TOKEN_HEADER = 'x-dsh-intent-tree-ui-token'
export const UI_SOURCE_HEADER = 'x-dsh-intent-tree-source'

const AGENT_MARKER_HEADERS = [
  'x-dsh-agent',
  'x-agent-id',
  'x-dsh-session-id',
  'x-dsh-tool-call',
]

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  })
}

function errorResponse(err) {
  const status = httpStatusForError(err)
  return jsonResponse(
    {
      ok: false,
      error: {
        code: err?.code ?? 'INTERNAL_ERROR',
        message: err instanceof Error ? err.message : String(err),
        ...(err?.details ? { details: err.details } : {}),
      },
    },
    status,
  )
}

async function readJsonBody(request) {
  const text = await request.text()
  if (!text.trim()) return {}
  return JSON.parse(text)
}

function parseAuthority(rawHost, fallbackScheme = 'http:') {
  if (!rawHost || typeof rawHost !== 'string') return null
  try {
    const parsed = new URL(`${fallbackScheme}//${rawHost.trim()}`)
    return parsed.host.toLowerCase()
  } catch {
    return null
  }
}

function resolveRequestHost(request) {
  const hostHeader = request.headers.get('host')
  if (hostHeader) {
    const scheme = request.headers.get('x-forwarded-proto') === 'https' ? 'https:' : 'http:'
    return parseAuthority(hostHeader, scheme)
  }
  try {
    return new URL(request.url).host.toLowerCase()
  } catch {
    return null
  }
}

function isSameHostUrl(rawUrl, expectedHost) {
  if (!rawUrl || !expectedHost) return false
  try {
    const u = new URL(rawUrl)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    return u.host.toLowerCase() === expectedHost
  } catch {
    return false
  }
}

function hasAgentMarker(request, body = null) {
  for (const h of AGENT_MARKER_HEADERS) {
    const val = request.headers.get(h)
    if (val && val.trim()) return true
  }
  const roleHeader = request.headers.get('x-actor-role')
  if (roleHeader && roleHeader.trim().toLowerCase() === 'agent') return true
  if (body && typeof body === 'object' && String(body.actorRole || '').trim().toLowerCase() === 'agent') {
    return true
  }
  return false
}

function isTrustedWebUiOrigin(request) {
  const secFetchSite = (request.headers.get('sec-fetch-site') || '').trim().toLowerCase()
  if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'same-site' && secFetchSite !== 'none') {
    return false
  }

  const expectedHost = resolveRequestHost(request)
  const origin = request.headers.get('origin')
  const referer = request.headers.get('referer')

  // If an explicit Origin header is present, it MUST match the listener's own authority.
  if (origin !== null) {
    if (!isSameHostUrl(origin, expectedHost)) return false
  }

  // Require at least one concrete same-origin proof (do not accept arbitrary Cookie header alone).
  if (secFetchSite === 'same-origin') return true
  if (origin && isSameHostUrl(origin, expectedHost)) return true
  if (referer && isSameHostUrl(referer, expectedHost)) return true

  return false
}

function constantTimeEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function verifyBossWebRequest(request, body, uiToken) {
  if (hasAgentMarker(request, body)) {
    return { ok: false, reason: 'agent_marker_rejected' }
  }
  if (!isTrustedWebUiOrigin(request)) {
    return { ok: false, reason: 'untrusted_origin_or_missing_session' }
  }
  const providedToken = (request.headers.get(UI_TOKEN_HEADER) || '').trim()
  if (!providedToken || !constantTimeEquals(providedToken, uiToken)) {
    return { ok: false, reason: 'missing_or_invalid_ui_token' }
  }
  return { ok: true }
}

export function registerIntentTreeHttpRoutes(connection, { service }) {
  const disposers = []
  const activeEventClosers = new Set()
  // Per-instance cryptographic token kept strictly in Host memory (never written to disk or exposed to AI tools).
  const uiSessionToken = randomBytes(24).toString('hex')

  const maybeUiTokenHeader = (request) => {
    if (!hasAgentMarker(request) && isTrustedWebUiOrigin(request)) {
      return { [UI_TOKEN_HEADER]: uiSessionToken }
    }
    return {}
  }

  const mount = (routePath, methods, handler) => {
    disposers.push(
      connection.fetch.register({
        path: routePath,
        methods,
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            const url = new URL(request.url, 'http://localhost')
            return await handler(request, url)
          } catch (err) {
            return errorResponse(err)
          }
        },
      }),
    )
  }

  // GET /api/dsh-intent-tree.workspaces — known DSH workspaces for selector dropdown
  mount('/api/dsh-intent-tree.workspaces', ['GET'], async (req) => {
    return jsonResponse(
      {
        ok: true,
        workspaces: service.listKnownWorkspaces(),
      },
      200,
      maybeUiTokenHeader(req),
    )
  })

  // GET /api/dsh-intent-tree.snapshot?workspace=...&sessionId=...&detail=full|tiered|horizon&focusId=...&includeChildren=...
  mount('/api/dsh-intent-tree.snapshot', ['GET'], async (req, url) => {
    const workspace = url.searchParams.get('workspace') || undefined
    const workspaceId = url.searchParams.get('workspaceId') || undefined
    const sessionId = url.searchParams.get('sessionId') || undefined
    const detail = url.searchParams.get('detail') || undefined
    const focusId = url.searchParams.get('focusId') || undefined
    const includeChildren = url.searchParams.get('includeChildren') || undefined
    const res = await service.execute({
      action: 'snapshot',
      workspace,
      workspaceId,
      sessionId,
      detail,
      focusId,
      includeChildren,
      actor: 'user',
      actorRole: 'user',
    })
    const payload = res?.snapshot?.liveSessions
      ? {
          ...res,
          liveSessions: res.snapshot.liveSessions,
          sessionBindings: res.snapshot.sessionBindings,
        }
      : res
    return jsonResponse(payload, 200, maybeUiTokenHeader(req))
  })

  // GET /api/dsh-intent-tree.session-links?workspace=...&sessionId=... — lightweight read-only node<->session links
  mount('/api/dsh-intent-tree.session-links', ['GET'], async (req, url) => {
    const workspace = url.searchParams.get('workspace') || undefined
    const workspaceId = url.searchParams.get('workspaceId') || undefined
    const sessionId = url.searchParams.get('sessionId') || undefined
    const links = service.getSessionLinks({
      workspace,
      workspaceId,
      sessionId,
    })
    if (links && links.ok === false) {
      return jsonResponse(links, httpStatusForError(links.error), maybeUiTokenHeader(req))
    }
    return jsonResponse(links, 200, maybeUiTokenHeader(req))
  })

  // GET /api/dsh-intent-tree.activity?workspace=...&sessionId=...&sinceTurn=... — event-sourced turn spans & touches
  mount('/api/dsh-intent-tree.activity', ['GET'], async (req, url) => {
    const workspace = url.searchParams.get('workspace') || undefined
    const workspaceId = url.searchParams.get('workspaceId') || undefined
    const sessionId = url.searchParams.get('sessionId') || undefined
    const sinceTurnRaw = url.searchParams.get('sinceTurn')
    const sinceTurn = sinceTurnRaw !== null && sinceTurnRaw !== '' ? Number(sinceTurnRaw) : undefined
    const backfillRaw = (url.searchParams.get('backfill') || '').trim().toLowerCase()
    const includeBackfill = backfillRaw === '0' || backfillRaw === 'false' ? false : true
    const activity = service.getActivity({
      workspace,
      workspaceId,
      sessionId,
      sinceTurn,
      includeBackfill,
    })
    if (activity && activity.ok === false) {
      return jsonResponse(activity, httpStatusForError(activity.error), maybeUiTokenHeader(req))
    }
    return jsonResponse(activity, 200, maybeUiTokenHeader(req))
  })

  // GET /api/dsh-intent-tree.resolve-anchor?sessionId=...&quote=...&callId=...&createdAt=...&role=...
  mount('/api/dsh-intent-tree.resolve-anchor', ['GET'], async (req, url) => {
    const sessionId = (url.searchParams.get('sessionId') || '').trim()
    if (!sessionId) {
      throw new IntentTreeError('INVALID_INPUT', 'resolve-anchor requires sessionId')
    }
    const quote = url.searchParams.get('quote') || ''
    const callId = url.searchParams.get('callId') || null
    const createdAt = url.searchParams.get('createdAt') || null
    const role = url.searchParams.get('role') || ''
    const anchor = service.resolveAnchor({
      sessionId,
      quote,
      callId,
      createdAt,
      role,
    })
    return jsonResponse({ ok: true, anchor }, 200, maybeUiTokenHeader(req))
  })

  // GET /api/dsh-intent-tree.events?workspace=...&sessionId=... — real-time SSE revision stream
  // Also supports global federation stream via `workspace=*` or `scope=global` (debounced `event: global-update`).
  mount('/api/dsh-intent-tree.events', ['GET'], async (req, url) => {
    const workspace = url.searchParams.get('workspace') || undefined
    const workspaceId = url.searchParams.get('workspaceId') || undefined
    const sessionId = url.searchParams.get('sessionId') || undefined
    const scopeParam = (url.searchParams.get('scope') || '').trim().toLowerCase()
    const isGlobalEventsStream = workspace === '*' || scopeParam === 'global'
    const encoder = new TextEncoder()

    if (isGlobalEventsStream) {
      let closed = false
      let cleanupRef = () => {}

      const stream = new ReadableStream({
        start(controller) {
          let heartbeatTimer = null
          let debounceTimer = null
          let unsubGlobal = null
          let unsubLiveSessions = null
          const pendingWorkspaces = new Set()
          let latestEvt = null

          const enqueueText = (text) => {
            if (closed) return
            try {
              controller.enqueue(encoder.encode(text))
            } catch {
              cleanup()
            }
          }

          const sendEvent = (eventName, payload) => {
            enqueueText(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
          }

          const flushGlobalUpdate = () => {
            debounceTimer = null
            if (closed || !latestEvt) return
            const evt = latestEvt
            const workspaces = Array.from(pendingWorkspaces)
            pendingWorkspaces.clear()
            latestEvt = null
            const rev = typeof evt.rev === 'number' ? evt.rev : (typeof evt.revision === 'number' ? evt.revision : 0)
            sendEvent('global-update', {
              type: 'global-update',
              workspace: evt.workspace || evt.workspacePath || GLOBAL_WORKSPACE_ID,
              workspacePath: evt.workspacePath || evt.workspace || GLOBAL_WORKSPACE_ID,
              workspaceId: evt.workspaceId || null,
              workspaces,
              rev,
              revision: rev,
              action: evt.action || 'mutation',
              ts: Date.now(),
              updatedAt: evt.updatedAt || new Date().toISOString(),
            })
          }

          const cleanup = () => {
            if (closed) return
            closed = true
            activeEventClosers.delete(cleanup)
            if (heartbeatTimer) {
              clearInterval(heartbeatTimer)
              heartbeatTimer = null
            }
            if (debounceTimer) {
              clearTimeout(debounceTimer)
              debounceTimer = null
            }
            if (unsubGlobal) {
              try { unsubGlobal() } catch {}
              unsubGlobal = null
            }
            if (unsubLiveSessions) {
              try { unsubLiveSessions() } catch {}
              unsubLiveSessions = null
            }
            try { controller.close() } catch {}
          }

          cleanupRef = cleanup
          activeEventClosers.add(cleanup)

          if (req.signal) {
            if (req.signal.aborted) {
              cleanup()
              return
            }
            req.signal.addEventListener('abort', cleanup, { once: true })
          }

          enqueueText(': connected\n\n')
          sendEvent('ready', {
            type: 'ready',
            scope: 'global',
            workspace: '*',
            ts: Date.now(),
            updatedAt: new Date().toISOString(),
          })

          const subFn = typeof service.subscribeGlobal === 'function'
            ? (cb) => service.subscribeGlobal(cb)
            : (typeof service.subscribe === 'function' ? (cb) => service.subscribe('*', cb) : null)

          if (subFn) {
            unsubGlobal = subFn((evt) => {
              if (closed || !evt) return
              const wsKey = evt.workspace || evt.workspacePath
              if (wsKey) pendingWorkspaces.add(wsKey)
              latestEvt = evt
              if (debounceTimer) clearTimeout(debounceTimer)
              debounceTimer = setTimeout(flushGlobalUpdate, 150)
              debounceTimer.unref?.()
            })
          }

          if (typeof service.subscribeLiveSessions === 'function') {
            let lastGlobalLiveSig = null
            unsubLiveSessions = service.subscribeLiveSessions((evt) => {
              if (closed) return
              const runningIds = Array.isArray(evt?.runningIds) ? evt.runningIds : []
              const focusBySession = evt?.focusBySession && typeof evt.focusBySession === 'object' ? evt.focusBySession : {}
              const focusSig = Object.entries(focusBySession)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([sid, rec]) => `${sid}@${rec?.workspace || ''}=${rec?.explicit ? 'E' : 'A'}:${(rec?.nodeIds || []).join(',')}`)
                .join('\u0002')
              const sig = `${runningIds.join('\u0001')}\u0003${focusSig}`
              if (sig === lastGlobalLiveSig) return
              lastGlobalLiveSig = sig
              sendEvent('live_sessions', {
                type: 'live_sessions',
                scope: 'global',
                runningIds,
                focusBySession,
                updatedAt: evt?.observedAt || new Date().toISOString(),
              })
            })
          }

          heartbeatTimer = setInterval(() => {
            enqueueText(': ping\n\n')
          }, 25000)
          heartbeatTimer.unref?.()
        },
        cancel() {
          cleanupRef()
        },
      })

      return new Response(stream, {
        status: 200,
        headers: {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          'connection': 'keep-alive',
          'x-accel-buffering': 'no',
          ...maybeUiTokenHeader(req),
        },
      })
    }

    const initialRes = await service.execute({
      action: 'snapshot',
      workspace,
      workspaceId,
      sessionId,
      actor: 'user',
      actorRole: 'user',
    })
    const canonicalWs = initialRes.snapshot.workspacePath
    const canonicalWsId = initialRes.snapshot.workspaceId
    let lastRevision = initialRes.snapshot.revision ?? 0

    let closed = false
    let cleanupRef = () => {}

    const stream = new ReadableStream({
      start(controller) {
        let heartbeatTimer = null
        let fsDebounceTimer = null
        let fsWatcher = null
        let parentWatcher = null
        let unsubService = null
        let unsubLiveSessions = null

        const enqueueText = (text) => {
          if (closed) return
          try {
            controller.enqueue(encoder.encode(text))
          } catch {
            cleanup()
          }
        }

        const sendEvent = (eventName, payload) => {
          enqueueText(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`)
        }

        const cleanup = () => {
          if (closed) return
          closed = true
          activeEventClosers.delete(cleanup)
          if (heartbeatTimer) {
            clearInterval(heartbeatTimer)
            heartbeatTimer = null
          }
          if (fsDebounceTimer) {
            clearTimeout(fsDebounceTimer)
            fsDebounceTimer = null
          }
          if (fsWatcher) {
            try { fsWatcher.close() } catch {}
            fsWatcher = null
          }
          if (parentWatcher) {
            try { parentWatcher.close() } catch {}
            parentWatcher = null
          }
          if (unsubService) {
            try { unsubService() } catch {}
            unsubService = null
          }
          if (unsubLiveSessions) {
            try { unsubLiveSessions() } catch {}
            unsubLiveSessions = null
          }
          try { controller.close() } catch {}
        }

        cleanupRef = cleanup
        activeEventClosers.add(cleanup)

        if (req.signal) {
          if (req.signal.aborted) {
            cleanup()
            return
          }
          req.signal.addEventListener('abort', cleanup, { once: true })
        }

        const intentTreeDir = typeof service.getIntentTreeDir === 'function'
          ? service.getIntentTreeDir(canonicalWs)
          : path.join(canonicalWs, '.intent-tree')

        const scheduleExternalFsRefresh = () => {
          if (closed) return
          if (fsDebounceTimer) clearTimeout(fsDebounceTimer)
          fsDebounceTimer = setTimeout(() => {
            fsDebounceTimer = null
            if (closed) return
            try {
              const snap = loadWorkspaceSnapshot(
                canonicalWs,
                typeof service.getDshHome === 'function'
                  ? { dshHome: service.getDshHome(), createIfMissing: false }
                  : { createIfMissing: false },
              )
              if ((snap.revision ?? 0) > lastRevision) {
                lastRevision = snap.revision
                sendEvent('revision', {
                  type: 'revision',
                  workspacePath: canonicalWs,
                  workspaceId: snap.workspaceId || canonicalWsId,
                  revision: snap.revision,
                  action: 'external_fs',
                  updatedAt: snap.updatedAt || new Date().toISOString(),
                })
              }
            } catch {}
          }, 120)
          fsDebounceTimer.unref?.()
        }

        const attachIntentTreeWatcher = () => {
          if (closed || fsWatcher || !intentTreeDir || !fs.existsSync(intentTreeDir)) return false
          try {
            if (parentWatcher) {
              try { parentWatcher.close() } catch {}
              parentWatcher = null
            }
            fsWatcher = fs.watch(intentTreeDir, { persistent: false }, (_eventType, filename) => {
              if (closed) return
              if (filename === 'activity.jsonl') {
                try { service.liveSessionTracker?.notifyActivityChanged?.(canonicalWs) } catch {}
                return
              }
              if (filename && filename !== 'ledger.events.jsonl' && filename !== 'snapshot.json') return
              scheduleExternalFsRefresh()
            })
            fsWatcher.on('error', () => {
              if (fsWatcher) {
                try { fsWatcher.close() } catch {}
                fsWatcher = null
              }
            })
            return true
          } catch {
            return false
          }
        }

        // Initial handshake event so client learns authoritative workspacePath + current revision
        enqueueText(': connected\n\n')
        sendEvent('ready', {
          type: 'ready',
          workspacePath: canonicalWs,
          workspaceId: canonicalWsId,
          initialized: Boolean(initialRes.snapshot.initialized),
          revision: lastRevision,
          updatedAt: initialRes.snapshot.updatedAt || new Date().toISOString(),
        })

        // 1. Instant in-process push whenever AI `intent_tree` tool or Web UI mutates this workspace ledger
        if (typeof service.subscribe === 'function') {
          unsubService = service.subscribe(canonicalWs, (evt) => {
            if (closed) return
            if (!fsWatcher) attachIntentTreeWatcher()
            const nextRev = typeof evt?.revision === 'number' ? evt.revision : lastRevision + 1
            if (nextRev > lastRevision) lastRevision = nextRev
            sendEvent('revision', {
              type: 'revision',
              workspacePath: canonicalWs,
              workspaceId: evt?.workspaceId || canonicalWsId,
              revision: nextRev,
              action: evt?.action || 'mutation',
              updatedAt: evt?.updatedAt || new Date().toISOString(),
            })
          })
        }

        // 1b. Instant live running-session & activity-span push so orbit rings reflect honest Host agent activity
        if (typeof service.subscribeLiveSessions === 'function') {
          let lastStreamLiveSig = null
          const isGlobalStream = isGlobalWorkspaceId(canonicalWsId)
          unsubLiveSessions = service.subscribeLiveSessions((evt) => {
            if (closed) return
            if (!isGlobalStream && evt?.activityWorkspace && evt.activityWorkspace !== canonicalWs) {
              // Activity change belonged exclusively to another workspace; skip unless runningIds changed
            }
            const runningIds = Array.isArray(evt?.runningIds) ? evt.runningIds : []
            const rawFocus = evt?.focusBySession && typeof evt.focusBySession === 'object' ? evt.focusBySession : {}
            const scopedFocus = {}
            for (const [sid, rec] of Object.entries(rawFocus)) {
              if (!rec || typeof rec !== 'object') continue
              if (!isGlobalStream && rec.workspace && rec.workspace !== canonicalWs) continue
              scopedFocus[sid] = rec
            }
            let activeSpanBySession = {}
            if (!isGlobalStream && typeof service.getActivity === 'function') {
              try {
                const act = service.getActivity({ workspace: canonicalWs, includeBackfill: false })
                if (act?.activeSpanBySession && typeof act.activeSpanBySession === 'object') {
                  activeSpanBySession = act.activeSpanBySession
                }
              } catch {}
            }
            const focusSig = Object.entries(scopedFocus)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([sid, rec]) => `${sid}=${rec.explicit ? 'E' : 'A'}:${(rec.nodeIds || []).join(',')}:${rec.note || ''}`)
              .join('\u0002')
            const spanSig = Object.entries(activeSpanBySession)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([sid, sp]) => `${sid}@${sp.startTurn}:${(sp.activeNodeIds || []).join(',')}:${(sp.touchedNodeIds || []).join(',')}`)
              .join('\u0002')
            const streamSig = `${runningIds.join('\u0001')}\u0003${focusSig}\u0004${spanSig}`
            if (streamSig === lastStreamLiveSig) return
            lastStreamLiveSig = streamSig
            sendEvent('live_sessions', {
              type: 'live_sessions',
              workspacePath: canonicalWs,
              runningIds,
              focusBySession: scopedFocus,
              activeSpanBySession,
              updatedAt: evt?.observedAt || new Date().toISOString(),
            })
          })
        }

        // 2. Lightweight fs.watch fallback for out-of-process writers appending directly to .intent-tree/ (or global intent-tree/).
        // If .intent-tree/ does not exist yet on an uninitialized workspace, watch the parent dir until it appears.
        if (!attachIntentTreeWatcher() && intentTreeDir) {
          const parentDir = path.dirname(intentTreeDir)
          const targetDirName = path.basename(intentTreeDir)
          try {
            if (parentDir && fs.existsSync(parentDir)) {
              parentWatcher = fs.watch(parentDir, { persistent: false }, (_eventType, filename) => {
                if (closed) return
                if (filename && filename !== targetDirName) return
                if (attachIntentTreeWatcher()) {
                  scheduleExternalFsRefresh()
                }
              })
              parentWatcher.on('error', () => {
                if (parentWatcher) {
                  try { parentWatcher.close() } catch {}
                  parentWatcher = null
                }
              })
            }
          } catch {}
        }

        // 3. Keep-alive heartbeat comment
        heartbeatTimer = setInterval(() => {
          enqueueText(': ping\n\n')
        }, 25000)
        heartbeatTimer.unref?.()
      },
      cancel() {
        cleanupRef()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
        'x-accel-buffering': 'no',
        ...maybeUiTokenHeader(req),
      },
    })
  })

  // GET /api/dsh-intent-tree.canon?workspace=...&sessionId=... — read-only bounded canon listing
  mount('/api/dsh-intent-tree.canon', ['GET'], async (_req, url) => {
    const workspace = url.searchParams.get('workspace') || undefined
    const workspaceId = url.searchParams.get('workspaceId') || undefined
    const sessionId = url.searchParams.get('sessionId') || undefined
    const res = await service.execute({
      action: 'canon',
      workspace,
      workspaceId,
      sessionId,
      actor: 'user',
      actorRole: 'user',
    })
    return jsonResponse(res)
  })

  const handlePostMutation = async (req) => {
    const body = await readJsonBody(req)
    const action = String(body.action || 'snapshot').trim()
    const bossAuth = verifyBossWebRequest(req, body, uiSessionToken)

    if (action === 'decide' && !bossAuth.ok) {
      throw new IntentTreeError(
        'FORBIDDEN_DECIDE',
        '拍板裁决（decide）需要可信的 DSH Web UI 老板会话鉴权，已拒绝未鉴权或代理发起的请求',
        { reason: bossAuth.reason },
      )
    }

    // Never elevate role from body.actorRole: only verified Web UI requests receive 'user' (boss) authority.
    const actorRole = bossAuth.ok ? 'user' : 'agent'
    const actor = bossAuth.ok
      ? 'boss'
      : String(body.actor || 'http-agent').trim()

    const {
      actorRole: _ignoredBodyRole,
      originCwd: bodyOriginCwd,
      cwd: bodyCwd,
      ...safeBody
    } = body
    const res = await service.execute({
      ...safeBody,
      // Only trusted Boss Web UI requests may pass explicit cwd/originCwd; HTTP agent requests must resolve via sessionId.
      ...(bossAuth.ok && bodyOriginCwd !== undefined ? { originCwd: bodyOriginCwd } : {}),
      ...(bossAuth.ok && bodyCwd !== undefined ? { cwd: bodyCwd } : {}),
      actor,
      actorRole,
    })
    return jsonResponse(res)
  }

  // POST /api/dsh-intent-tree.action — unified action gateway with trusted Web UI Boss auth
  mount('/api/dsh-intent-tree.action', ['POST'], handlePostMutation)

  // POST /api/dsh-intent-tree.mutate — lightweight structure & relation mutation route (update/wrap/merge/anchor_open)
  mount('/api/dsh-intent-tree.mutate', ['POST'], handlePostMutation)

  // GET /api/dsh-intent-tree.global?detail=full|horizon&refresh=1 — federated multi-workspace + __global__ forest
  mount('/api/dsh-intent-tree.global', ['GET'], async (req, url) => {
    const detail = url.searchParams.get('detail') || 'full'
    const refreshRaw = (url.searchParams.get('refresh') || '').trim().toLowerCase()
    const refresh = refreshRaw === '1' || refreshRaw === 'true'
    const res = service.getGlobalFederation({ detail, refresh })
    return jsonResponse(res, 200, maybeUiTokenHeader(req))
  })

  // POST /api/dsh-intent-tree.global-view — persist federated global fold state to <dshHome>/intent-tree/global-view.json (Web UI Boss auth)
  mount('/api/dsh-intent-tree.global-view', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const bossAuth = verifyBossWebRequest(req, body, uiSessionToken)
    if (!bossAuth.ok) {
      throw new IntentTreeError(
        'FORBIDDEN_VIEW_WRITE',
        '保存全局联邦视图折叠状态（global-view）需要可信的 DSH Web UI 老板会话鉴权，已拒绝未鉴权或代理发起的请求',
        { reason: bossAuth.reason },
      )
    }
    const { actorRole: _ignoredBodyRole, ...safeBody } = body
    const res = service.saveGlobalViewState(safeBody)
    return jsonResponse(res)
  })

  // POST /api/dsh-intent-tree.view — persist shared canvas fold state to .intent-tree/view.json (Web UI Boss auth)
  mount('/api/dsh-intent-tree.view', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const bossAuth = verifyBossWebRequest(req, body, uiSessionToken)
    if (!bossAuth.ok) {
      throw new IntentTreeError(
        'FORBIDDEN_VIEW_WRITE',
        '保存画布折叠视图状态（view）需要可信的 DSH Web UI 老板会话鉴权，已拒绝未鉴权或代理发起的请求',
        { reason: bossAuth.reason },
      )
    }
    const { actorRole: _ignoredBodyRole, ...safeBody } = body
    const res = service.saveViewState(safeBody)
    return jsonResponse(res)
  })

  return () => {
    for (const closeStream of [...activeEventClosers]) {
      try { closeStream() } catch {}
    }
    activeEventClosers.clear()
    for (const dispose of disposers) {
      try { dispose() } catch {}
    }
  }
}
