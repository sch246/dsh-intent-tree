import fsp from 'node:fs/promises'
import { resolveGuildPaths } from './store.mjs'

export function getShanghaiDateKey() {
  return '2026-12-18'
}

export async function listArchivedShiftsByDate() {
  return []
}

async function readFrontdesk(guildDir) {
  const { frontdeskPath } = resolveGuildPaths(guildDir)
  try {
    return JSON.parse(await fsp.readFile(frontdeskPath, 'utf8'))
  } catch (err) {
    if (err?.code === 'ENOENT') {
      return {
        active: false,
        sessionId: null,
        shiftId: null,
        agentPreset: 'standard',
        provider: '',
        model: '',
        reasoningEffort: '',
        maxLetters: 10,
        cwd: process.cwd(),
      }
    }
    throw err
  }
}

export async function getFrontdeskStatus(guildDir) {
  const fd = await readFrontdesk(guildDir)
  return {
    frontdesk: fd,
    shiftProgress: { shiftId: fd.shiftId, handled: 0, maxLetters: fd.maxLetters ?? 10 },
  }
}

export async function updateFrontdeskSettings({
  guildDir,
  agentPreset,
  provider,
  model,
  reasoningEffort,
  maxLetters,
} = {}) {
  const paths = resolveGuildPaths(guildDir)
  await fsp.mkdir(paths.dataDir, { recursive: true })
  const prev = await readFrontdesk(guildDir)
  const next = {
    ...prev,
    ...(agentPreset !== undefined ? { agentPreset } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(reasoningEffort !== undefined ? { reasoningEffort } : {}),
    ...(maxLetters !== undefined ? { maxLetters } : {}),
  }
  await fsp.writeFile(paths.frontdeskPath, JSON.stringify(next, null, 2), 'utf8')
  return { config: next }
}

export async function rotateFrontdeskShift({ guildDir } = {}) {
  return { rotated: true, guildDir }
}

export async function drainDeferredLetters() {
  return 0
}

export async function ensureFrontdeskSession({ guildDir } = {}) {
  const status = await getFrontdeskStatus(guildDir)
  return { ensured: true, frontdesk: status.frontdesk }
}
