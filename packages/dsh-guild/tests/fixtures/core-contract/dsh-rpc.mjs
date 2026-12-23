export async function createSession(_baseUrl, req = {}) {
  return { sessionId: 'rpc-sess-1', agentPreset: req.agentPreset ?? 'standard' }
}

export async function renameSession() {
  return { ok: true }
}

export async function promptSession() {
  return { accepted: true }
}
