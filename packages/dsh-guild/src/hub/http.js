function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function errorResponse(err) {
  const code = err?.code ?? 'INTERNAL_ERROR'
  const status = code === 'INVALID_INPUT'
    ? 400
    : code === 'NOT_FOUND'
      ? 404
      : code === 'CONFLICT'
        ? 409
        : 500
  return jsonResponse(
    {
      ok: false,
      error: {
        code,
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
  try {
    return JSON.parse(text)
  } catch {
    throw Object.assign(new Error('Invalid JSON request body'), { code: 'INVALID_INPUT' })
  }
}

/**
 * Register authenticated Guild Hub HTTP routes under `/api/dsh-guild/hub/*`.
 * Runs independently of legacy guildCore so the Hub works even in standalone environments.
 */
export function registerGuildHubHttpRoutes(connection, { service }) {
  if (!connection?.fetch?.register) {
    return () => {}
  }

  const disposers = []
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

  // 1. GET /api/dsh-guild/hub/overview?q=&status=
  mount('/api/dsh-guild/hub/overview', ['GET'], async (_req, url) => {
    const q = url.searchParams.get('q') ?? ''
    const status = url.searchParams.get('status') ?? ''
    const data = await service.overview({ q, status })
    return jsonResponse(data)
  })

  // 2. POST /api/dsh-guild/hub/emit
  mount('/api/dsh-guild/hub/emit', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const data = await service.emit({
      text: body.text,
      title: body.title,
      summary: body.summary,
      userQuote: body.userQuote,
      sourceId: body.sourceId,
      sourceKind: body.sourceKind,
      originSession: body.originSession,
      originCwd: body.originCwd,
      originPath: body.originPath,
      suggestedSink: body.suggestedSink,
      dedupeKey: body.dedupeKey,
      actor: body.actor || body.originSession || 'user',
    })
    return jsonResponse(data)
  })

  // 3. POST /api/dsh-guild/hub/route
  mount('/api/dsh-guild/hub/route', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const data = await service.route({
      entryId: body.entryId,
      sinkId: body.sinkId,
      target: body.target,
      mode: body.mode,
      note: body.note,
      actor: body.actor || 'user',
    })
    return jsonResponse(data)
  })

  // 4. POST /api/dsh-guild/hub/state
  mount('/api/dsh-guild/hub/state', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const data = await service.setState({
      entryId: body.entryId,
      status: body.status,
      actor: body.actor || 'user',
    })
    return jsonResponse(data)
  })

  // 5. POST /api/dsh-guild/hub/scan-daily
  mount('/api/dsh-guild/hub/scan-daily', ['POST'], async (req) => {
    const body = await readJsonBody(req)
    const data = await service.scanDaily({
      keys: Array.isArray(body.keys) ? body.keys : null,
      actor: body.actor || 'user',
    })
    return jsonResponse(data)
  })

  // 6. GET /api/dsh-guild/hub/query?q=...
  mount('/api/dsh-guild/hub/query', ['GET'], async (_req, url) => {
    const q = url.searchParams.get('q') ?? ''
    const status = url.searchParams.get('status') ?? ''
    const limitParam = url.searchParams.get('limit')
    const limit = limitParam ? Math.max(1, Math.min(200, Number(limitParam) || 60)) : 60
    const data = await service.query({ q, status, limit })
    return jsonResponse(data)
  })

  // Optional helper: GET /api/dsh-guild/hub/peek?ref=...&sinkId=...
  mount('/api/dsh-guild/hub/peek', ['GET'], async (_req, url) => {
    const ref = url.searchParams.get('ref') ?? ''
    const sinkId = url.searchParams.get('sinkId') || null
    const data = await service.peek({ ref, sinkId })
    return jsonResponse(data)
  })

  return () => {
    for (const dispose of disposers) {
      try {
        dispose()
      } catch {}
    }
  }
}
