import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { cleanText, deriveTitle } from '../store.js'

const DAILY_REF_PREFIX = 'daily:'

function stableHash(text) {
  return createHash('sha1').update(String(text)).digest('hex').slice(0, 10)
}

function listMarkdownReports(dirPath, kind, maxCount = 12) {
  if (!dirPath || !fs.existsSync(dirPath)) return []
  let entries
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true })
  } catch {
    return []
  }

  const reports = []
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith('.md')) continue
    const fullPath = path.join(dirPath, ent.name)
    try {
      const st = fs.statSync(fullPath)
      reports.push({
        kind,
        name: ent.name,
        path: fullPath,
        updatedAt: st.mtime.toISOString(),
      })
    } catch {}
  }

  reports.sort((a, b) => b.name.localeCompare(a.name) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  return reports.slice(0, maxCount)
}

function extractDateFromReportName(filename) {
  const m = String(filename ?? '').match(/(\d{4}-\d{2}-\d{2}|\d{4}-W\d{2})/)
  return m ? m[1] : null
}

/**
 * Extract unfinished tail items (`⏳`, `📝`, or unchecked markdown tasks `- [ ]`) from a daily/weekly report.
 */
export function extractPendingItemsFromMarkdown(markdown, { sourceFile, reportKey }) {
  const items = []
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n')

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) continue

    const isPendingBullet = /^[-*]\s*(?:⏳|📝|\[\s\])\s+(.+)$/.test(line)
    if (!isPendingBullet) continue

    const stripped = line
      .replace(/^[-*]\s*/, '')
      .replace(/^(?:⏳|📝|\[\s\])\s*/, '')
      .trim()
    if (!stripped) continue

    // Extract bold lead title if formatted like `**标题**：正文` or `**标题**: 正文`
    let title = ''
    let body = stripped
    const boldMatch = stripped.match(/^\*\*(.+?)\*\*\s*[：:]\s*(.*)$/)
    if (boldMatch) {
      title = cleanText(boldMatch[1].replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'), { maxLen: 80 })
      body = cleanText(boldMatch[2] || boldMatch[1], { maxLen: 800 })
    } else {
      const plain = stripped.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      const colonIdx = plain.search(/[：:]/)
      if (colonIdx > 0 && colonIdx <= 60) {
        title = cleanText(plain.slice(0, colonIdx), { maxLen: 80 })
        body = cleanText(plain, { maxLen: 800 })
      } else {
        title = deriveTitle('', plain, 72)
        body = cleanText(plain, { maxLen: 800 })
      }
    }

    const marker = line.includes('📝') ? 'memo' : line.includes('⏳') ? 'pending' : 'todo'
    const key = `daily:${reportKey}:${marker}:${stableHash(`${title}|${body}`)}`

    items.push({
      key,
      title,
      text: body,
      sourceFile,
      marker,
    })
  }

  return items
}

/**
 * Source adapter for Guild awareness daily/weekly reports (`<guildDir>/daily/*.md`, `<guildDir>/weekly/*.md`).
 * Exposes latest report metadata, unfinished tail items (`pendingItems`), and cross-domain query hits.
 */
export function createDailyAwarenessAdapter({ guildDir, config = {} } = {}) {
  const dailyDir = config?.dailyDir ? path.resolve(config.dailyDir) : path.join(guildDir, 'daily')
  const weeklyDir = config?.weeklyDir ? path.resolve(config.weeklyDir) : path.join(guildDir, 'weekly')

  return {
    id: 'daily-awareness',
    label: '觉照日报/周报',
    roles: ['source'],
    summary: '扫描日报与周报中的未完断点（⏳ / 📝 / 待办），幂等导入集散池供分流或沉睡收纳',
    refPrefixes: [DAILY_REF_PREFIX],

    async index({ existingDedupeKeys = new Set() } = {}) {
      const dailyReports = listMarkdownReports(dailyDir, 'daily', 12)
      const weeklyReports = listMarkdownReports(weeklyDir, 'weekly', 8)
      const reports = [...dailyReports, ...weeklyReports].sort(
        (a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')),
      )

      const latestDaily = dailyReports[0] || null
      const latestFallback = latestDaily || weeklyReports[0] || null
      const latestDate = latestFallback ? extractDateFromReportName(latestFallback.name) : null
      const latestPath = latestFallback ? latestFallback.path : null

      const pendingItems = []
      const seenKeys = new Set()
      const scanTargets = []
      if (latestDaily) scanTargets.push(latestDaily)
      if (weeklyReports[0] && weeklyReports[0].path !== latestDaily?.path) {
        scanTargets.push(weeklyReports[0])
      }

      for (const report of scanTargets) {
        try {
          const content = await fsp.readFile(report.path, 'utf8')
          const reportKey = extractDateFromReportName(report.name) || report.name.replace(/\.md$/, '')
          const extracted = extractPendingItemsFromMarkdown(content, {
            sourceFile: report.path,
            reportKey,
          })
          for (const item of extracted) {
            if (seenKeys.has(item.key)) continue
            seenKeys.add(item.key)
            pendingItems.push({
              key: item.key,
              title: item.title,
              text: item.text,
              sourceFile: item.sourceFile,
              alreadyInHub: existingDedupeKeys.has(item.key),
            })
          }
        } catch {}
      }

      const queryItems = pendingItems.map(item => ({
        domain: 'daily-awareness',
        kind: 'pending_item',
        id: item.key,
        title: item.title,
        snippet: cleanText(item.text, { maxLen: 220 }),
        path: item.sourceFile,
        status: item.alreadyInHub ? 'in_hub' : 'pending',
        ref: `${DAILY_REF_PREFIX}${item.sourceFile}`,
        updatedAt: latestFallback?.updatedAt || null,
      }))

      for (const rep of reports.slice(0, 6)) {
        queryItems.push({
          domain: 'daily-awareness',
          kind: rep.kind,
          id: rep.name,
          title: rep.name,
          snippet: `${rep.kind === 'daily' ? '日报' : '周报'} · ${rep.name}`,
          path: rep.path,
          status: 'report',
          ref: `${DAILY_REF_PREFIX}${rep.path}`,
          updatedAt: rep.updatedAt,
        })
      }

      return {
        daily: {
          latestDate,
          latestPath,
          pendingItems,
          reports,
        },
        queryItems,
      }
    },

    async peek(ref) {
      const str = String(ref ?? '').trim()
      if (!str.startsWith(DAILY_REF_PREFIX)) {
        return { ok: false, ref: str, exists: false, reason: 'invalid_ref' }
      }
      const filePath = str.slice(DAILY_REF_PREFIX.length)
      try {
        const st = await fsp.stat(filePath)
        return {
          ok: true,
          ref: str,
          exists: st.isFile(),
          path: filePath,
          size: st.size,
          updatedAt: st.mtime.toISOString(),
        }
      } catch {
        return { ok: true, ref: str, exists: false, path: filePath }
      }
    },
  }
}
