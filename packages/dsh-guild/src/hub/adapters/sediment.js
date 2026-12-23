import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { GuildHubError, cleanText, deriveTitle } from '../store.js'

const FILE_REF_PREFIX = 'file:'

function slugify(text, maxLen = 40) {
  const clean = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return (clean || 'note').slice(0, maxLen)
}

function formatDateYmd(date = new Date()) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function formatDateTime(date = new Date()) {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${formatDateYmd(date)} ${hh}:${mm}`
}

function parseInboxBullets(raw, inboxPath, updatedAt) {
  const entries = []
  const lines = String(raw ?? '').replace(/\r\n/g, '\n').split('\n')
  let current = null

  const flush = () => {
    if (!current) return
    const body = current.lines.join('\n').trim()
    if (body) {
      const firstLine = current.lines[0].replace(/^[-*]\s*/, '').trim()
      const boldMatch = firstLine.match(/^\*\*(.+?)\*\*\s*[：:]?\s*(.*)$/)
      const title = boldMatch
        ? cleanText(boldMatch[1], { maxLen: 80 })
        : deriveTitle('', firstLine, 72)
      const excerpt = cleanText(body.replace(/^[-*]\s*/, ''), { maxLen: 220 })
      const id = `inbox:${createHash('sha1').update(`${title}|${excerpt}`).digest('hex').slice(0, 10)}`
      entries.push({
        id,
        title,
        kind: 'inbox',
        path: inboxPath,
        excerpt,
        updatedAt,
      })
    }
    current = null
  }

  for (const line of lines) {
    if (/^-\s+\S/.test(line)) {
      flush()
      current = { lines: [line] }
    } else if (current && (/^\s+/.test(line) || line.trim() === '')) {
      if (line.trim() !== '') current.lines.push(line.trim())
    } else {
      flush()
    }
  }
  flush()
  return entries.reverse()
}

async function listMarkdownNotes(dirPath, kind, maxCount = 30) {
  if (!dirPath || !fs.existsSync(dirPath)) return []
  let ents
  try {
    ents = await fsp.readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }

  const items = []
  for (const ent of ents) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue
    const fullPath = path.join(dirPath, ent.name)
    try {
      const st = await fsp.stat(fullPath)
      const raw = await fsp.readFile(fullPath, 'utf8')
      const heading = raw.match(/^#\s+(.+)$/m)?.[1]
      const title = cleanText(heading || ent.name.replace(/\.md$/, ''), { maxLen: 80 })
      const bodyLines = raw
        .replace(/^#.*$/gm, '')
        .replace(/^>.*$/gm, '')
        .trim()
      items.push({
        id: `${kind}:${ent.name}`,
        title,
        kind,
        path: fullPath,
        excerpt: cleanText(bodyLines || title, { maxLen: 220 }),
        updatedAt: st.mtime.toISOString(),
      })
    } catch {}
  }

  items.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
  return items.slice(0, maxCount)
}

/**
 * Dual-role adapter for Guild sediment files:
 * - `target: "inbox"` appends a clean dated bullet with origin anchor to `<guildDir>/inbox.md`.
 * - `target: "note"` writes a standalone Markdown note under `<sedimentDir>` (default `<guildDir>/sediment/`).
 * - Custom targets can also be passed via `config.sedimentTargets`.
 * - Exposes recent inbox/sediment/decisions entries for `index()` and read-only file stats for `peek()`.
 */
export function createSedimentAdapter({ guildDir, config = {} } = {}) {
  const inboxPath = config?.inboxPath ? path.resolve(config.inboxPath) : path.join(guildDir, 'inbox.md')
  const sedimentDir = config?.sedimentDir ? path.resolve(config.sedimentDir) : path.join(guildDir, 'sediment')
  const decisionsDir = path.join(guildDir, 'decisions')

  const extraTargets = Array.isArray(config?.sedimentTargets)
    ? config.sedimentTargets
        .filter(t => t && typeof t === 'object' && t.id && t.path)
        .map(t => ({
          id: String(t.id).trim(),
          label: String(t.label || t.id),
          path: path.resolve(String(t.path)),
          kind: t.kind === 'file' ? 'file' : 'dir',
        }))
    : []

  const targets = [
    { id: 'inbox', label: '顺手便签 (inbox.md)' },
    { id: 'note', label: '沉淀笔记 (sediment/)' },
    ...extraTargets.map(t => ({ id: t.id, label: t.label })),
  ]

  return {
    id: 'sediment',
    label: '沉淀与便签',
    roles: ['source', 'sink'],
    summary: '把条目安全追加到 inbox.md 或落盘到沉淀笔记目录，并把已有沉淀反哺进全局索引与检索',
    refPrefixes: [FILE_REF_PREFIX],

    async index() {
      const entries = []

      if (fs.existsSync(inboxPath)) {
        try {
          const [raw, st] = await Promise.all([
            fsp.readFile(inboxPath, 'utf8'),
            fsp.stat(inboxPath),
          ])
          entries.push(...parseInboxBullets(raw, inboxPath, st.mtime.toISOString()))
        } catch {}
      }

      const [sedimentNotes, decisionNotes] = await Promise.all([
        listMarkdownNotes(sedimentDir, 'note', 30),
        listMarkdownNotes(decisionsDir, 'decision', 12),
      ])
      entries.push(...sedimentNotes, ...decisionNotes)

      for (const extra of extraTargets) {
        if (extra.kind === 'dir') {
          entries.push(...(await listMarkdownNotes(extra.path, extra.id, 15)))
        } else if (fs.existsSync(extra.path)) {
          try {
            const [raw, st] = await Promise.all([fsp.readFile(extra.path, 'utf8'), fsp.stat(extra.path)])
            entries.push(...parseInboxBullets(raw, extra.path, st.mtime.toISOString()))
          } catch {}
        }
      }

      entries.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      const trimmed = entries.slice(0, 60)

      const queryItems = trimmed.map(item => ({
        domain: 'sediment',
        kind: item.kind,
        id: item.id,
        title: item.title,
        snippet: item.excerpt,
        path: item.path,
        status: item.kind,
        ref: `${FILE_REF_PREFIX}${item.path}`,
        updatedAt: item.updatedAt,
      }))

      return {
        sediment: {
          entries: trimmed,
          targets,
        },
        queryItems,
      }
    },

    async route({ entry, target = 'inbox', mode = 'append', note = '', actor = 'guild-hub' }) {
      const targetId = String(target || 'inbox').trim()
      const now = new Date()
      const stamp = formatDateTime(now)
      const anchors = [`hub:${entry.id}`]
      if (entry.originSession) anchors.push(`session:${entry.originSession}`)
      if (entry.originCwd) anchors.push(`cwd:${entry.originCwd}`)
      if (entry.originPath) anchors.push(`path:${entry.originPath}`)

      const customTarget = extraTargets.find(t => t.id === targetId)

      if (targetId === 'inbox' || (customTarget && customTarget.kind === 'file')) {
        const destFile = customTarget ? customTarget.path : inboxPath
        await fsp.mkdir(path.dirname(destFile), { recursive: true })
        const exists = fs.existsSync(destFile)
        const lines = []
        if (!exists) {
          lines.push('# 顺手便签（Inbox）', '', '路过发现什么值得以后惦记的事、怪现象或念头，直接往下面记一句。', '')
        }
        const title = cleanText(entry.title, { maxLen: 100 })
        const body = cleanText(entry.summary || entry.userQuote, { maxLen: 1200 })
        lines.push(`- **${stamp} · ${title}**（来源：${anchors.join(' · ')}）：${body}`)
        if (note && String(note).trim()) {
          lines.push(`  - 备注：${cleanText(note, { maxLen: 400 })}`)
        }
        const prefix = exists ? '\n' : ''
        await fsp.appendFile(destFile, `${prefix}${lines.join('\n')}\n`, 'utf8')
        return {
          ref: `${FILE_REF_PREFIX}${destFile}`,
          target: targetId,
          mode: mode || 'append',
          path: destFile,
        }
      }

      if (targetId === 'note' || (customTarget && customTarget.kind === 'dir')) {
        const destDir = customTarget ? customTarget.path : sedimentDir
        await fsp.mkdir(destDir, { recursive: true })
        const slug = slugify(entry.title || 'note')
        const filename = `${formatDateYmd(now)}-${slug}-${randomUUID().slice(0, 6)}.md`
        const destFile = path.join(destDir, filename)
        const contentLines = [
          `# ${cleanText(entry.title, { maxLen: 120 })}`,
          '',
          `> 沉淀时间：${stamp}`,
          `> 来源锚点：${anchors.join(' · ')}`,
          `> 路由操作者：${cleanText(actor, { maxLen: 120 })}`,
          '',
          cleanText(entry.summary || entry.userQuote, { maxLen: 4000 }),
        ]
        if (entry.userQuote && entry.userQuote !== entry.summary) {
          contentLines.push('', '## 原始原话', '', `> ${entry.userQuote.replace(/\n/g, '\n> ')}`)
        }
        if (note && String(note).trim()) {
          contentLines.push('', '## 分流备注', '', cleanText(note, { maxLen: 1000 }))
        }
        await fsp.writeFile(destFile, `${contentLines.join('\n')}\n`, 'utf8')
        return {
          ref: `${FILE_REF_PREFIX}${destFile}`,
          target: targetId,
          mode: mode || 'note',
          path: destFile,
        }
      }

      throw new GuildHubError('INVALID_INPUT', `Unknown sediment target "${targetId}". Expected "inbox", "note", or a configured target`)
    },

    async peek(ref) {
      const str = String(ref ?? '').trim()
      if (!str.startsWith(FILE_REF_PREFIX)) {
        return { ok: false, ref: str, exists: false, reason: 'invalid_ref' }
      }
      const filePath = str.slice(FILE_REF_PREFIX.length)
      try {
        const st = await fsp.stat(filePath)
        const exists = st.isFile()
        return {
          ok: true,
          ref: str,
          exists,
          status: exists ? 'completed' : 'missing',
          summary: exists ? `${path.basename(filePath)} (${st.size} B)` : '文件不存在',
          path: filePath,
          size: st.size,
          updatedAt: st.mtime.toISOString(),
        }
      } catch {
        return {
          ok: true,
          ref: str,
          exists: false,
          status: 'missing',
          summary: '文件不存在',
          path: filePath,
        }
      }
    },
  }
}
