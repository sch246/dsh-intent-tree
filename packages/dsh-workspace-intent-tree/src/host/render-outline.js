/**
 * Human-readable tree-outline renderer for the native `intent_tree` AI tool.
 *
 * Agents read like humans: instead of dumping 10–60KB of verbose JSON on every
 * read or write, render a crisp, indented outline matching the Web UI canvas.
 * Automation & machine consumers can still request 2-space indented JSON via
 * `format: "json"`, the HTTP routes (`/api/dsh-intent-tree.*`), or disk files
 * (`.intent-tree/snapshot.json`, `.intent-tree/horizon.json`).
 */

import path from 'node:path'

const STATUS_ICON = {
  running: '▶',
  needs_decision: '⚠',
  correction: '✎',
  blocked: '⛔',
  debt: '⏳',
  accepted: '✓',
  archived: '📦',
}

function statusBadge(status, kind) {
  if (kind === 'intent' && (status === 'running' || status === 'debt' || !status)) {
    return '[◈ 意图]'
  }
  const icon = STATUS_ICON[status] || '·'
  if (kind === 'intent') {
    return `[◈ 意图·${icon} ${status}]`
  }
  return `[${icon} ${status || 'unknown'}]`
}

function clipInline(text, max = 140) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

function shortWorkspaceName(wsPath, fallbackName) {
  if (fallbackName && String(fallbackName).trim()) return String(fallbackName).trim()
  if (!wsPath) return 'workspace'
  if (wsPath === '__global__') return '✦ 全局'
  return path.basename(wsPath) || wsPath
}

function countSubtree(node) {
  const children = Array.isArray(node?.children) ? node.children : []
  if (node?.collapsed) {
    const total = Number(node.childCount ?? 0)
    const accepted = Number(node.acceptedCount ?? 0)
    return { total, accepted }
  }
  if (children.length === 0) return { total: 0, accepted: 0 }
  let total = 0
  let accepted = 0
  for (const ch of children) {
    total += 1
    if (ch.status === 'accepted') accepted += 1
    const sub = countSubtree(ch)
    total += sub.total
    accepted += sub.accepted
  }
  return { total, accepted }
}

function formatNodeLine(node) {
  const isIntent = node?.kind === 'intent'
  const parts = [`${statusBadge(node.status, node.kind)} ${node.title || '(无标题)'} (${node.id})`]
  if (isIntent) {
    const settled = typeof node.settledCount === 'number' ? node.settledCount : countSubtree(node).accepted
    const active = typeof node.activeCount === 'number' ? node.activeCount : 0
    const debt = typeof node.debtCount === 'number' ? node.debtCount : 0
    const subBits = []
    if (active > 0) subBits.push(`活跃 ${active}`)
    if (debt > 0) subBits.push(`待办 ${debt}`)
    if (settled > 0) subBits.push(`沉淀 ${settled}`)
    if (subBits.length > 0) parts.push(subBits.join(' · '))
    if (node.collapsed) parts.push('已折叠')
  } else {
    const sub = countSubtree(node)
    if (sub.total > 0) {
      parts.push(`${sub.accepted}/${sub.total}`)
    }
    if (node.collapsed && sub.total > 0) {
      parts.push('已折叠')
    }
  }
  if (node.pinned) parts.push('📌')
  if (!isIntent && node.status === 'running' && node.holder) {
    parts.push(`@${node.holder}`)
  }
  const liminalDirIds = new Set(
    node.liminal && Array.isArray(node.pulledByDirections)
      ? node.pulledByDirections.map(d => d.id)
      : [],
  )
  if (node.liminal) {
    const dirs = Array.isArray(node.pulledByDirections) ? node.pulledByDirections : []
    if (dirs.length >= 2) {
      parts.push(`⊹ 跨界: ${dirs.map(d => d.title).join(' ↔ ')}`)
    } else if (node.uncategorized) {
      parts.push('⊹ 暂未归类')
    }
  }
  if (Array.isArray(node.unmetDependencies) && node.unmetDependencies.length > 0) {
    parts.push(`待依赖: ${node.unmetDependencies.join(', ')}`)
  } else if (Array.isArray(node.dependsOn) && node.dependsOn.length > 0) {
    parts.push(`← ${node.dependsOn.join(', ')}`)
  }
  if (Array.isArray(node.peerLinks) && node.peerLinks.length > 0) {
    const filteredPeers = node.peerLinks.filter(p => !(liminalDirIds.size >= 2 && liminalDirIds.has(p.id) && !p.note))
    if (filteredPeers.length > 0) {
      const relStr = filteredPeers.map(p => (
        p.note ? `${p.title}「${clipInline(p.note, 24)}」` : p.title
      )).join(', ')
      parts.push(`↔ ${relStr}`)
    }
  } else if (Array.isArray(node.relatesTo) && node.relatesTo.length > 0) {
    parts.push(`↔ ${node.relatesTo.join(', ')}`)
  }
  if (typeof node.foundationCount === 'number' && node.foundationCount > 0) {
    parts.push(`底座 ${node.foundationCount}`)
  }
  return parts.join(' · ')
}

function renderTreeNodes(nodes, lines, prefix = '', maxDepth = 8, depth = 0) {
  if (!Array.isArray(nodes) || nodes.length === 0) return
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]
    if (!node) continue
    const isLast = i === nodes.length - 1
    const branch = depth === 0 ? '' : (isLast ? '└─ ' : '├─ ')
    const childPrefix = depth === 0 ? '' : (prefix + (isLast ? '   ' : '│  '))
    lines.push(`${prefix}${branch}${formatNodeLine(node)}`)

    if (node.status === 'needs_decision' && node.decisionQuestion) {
      lines.push(`${childPrefix}   ❓ ${clipInline(node.decisionQuestion, 180)}`)
      if (Array.isArray(node.decisionOptions) && node.decisionOptions.length > 0) {
        for (const opt of node.decisionOptions) {
          const rec = opt.recommended ? ' ★推荐' : ''
          const sum = opt.summary ? ` — ${clipInline(opt.summary, 90)}` : ''
          lines.push(`${childPrefix}      · [${opt.id}] ${opt.label}${rec}${sum}`)
        }
      }
    }

    const children = Array.isArray(node.children) ? node.children : []
    if (children.length > 0 && !node.collapsed) {
      if (depth + 1 >= maxDepth) {
        lines.push(`${childPrefix}   … (+${children.length} 子节点，用 action="read" nodeId="${node.id}" depth=2 展开)`)
      } else {
        renderTreeNodes(children, lines, childPrefix, maxDepth, depth + 1)
      }
    }
  }
}

/** Build a visibleTree-compatible forest from a flat `nodes[]` snapshot (full/tiered). */
function buildForestFromFlatNodes(nodes = []) {
  const active = nodes.filter(n => n && n.status !== 'archived')
  const byId = new Map(active.map(n => [n.id, n]))
  const childrenByParent = new Map()
  const roots = []
  for (const n of active) {
    if (n.parentId && byId.has(n.parentId)) {
      if (!childrenByParent.has(n.parentId)) childrenByParent.set(n.parentId, [])
      childrenByParent.get(n.parentId).push(n)
    } else {
      roots.push(n)
    }
  }
  const toTree = (node, visited = new Set()) => {
    if (visited.has(node.id)) return null
    const nextVisited = new Set(visited)
    nextVisited.add(node.id)
    const kids = (childrenByParent.get(node.id) ?? []).map(k => toTree(k, nextVisited)).filter(Boolean)
    return {
      ...node,
      ...(kids.length > 0 ? { children: kids } : {}),
    }
  }
  const mainRoots = []
  const completedRoots = []
  const isEntirelyAccepted = (tree) => {
    if (tree.kind === 'intent') return false
    if (tree.status !== 'accepted') return false
    const kids = tree.children ?? []
    return kids.every(isEntirelyAccepted)
  }
  for (const r of roots) {
    const t = toTree(r)
    if (!t) continue
    if (isEntirelyAccepted(t)) completedRoots.push(t)
    else mainRoots.push(t)
  }
  return { mainRoots, completedRoots }
}

function renderCountsLine(snap) {
  const c = snap?.counts || snap?.stats || {}
  const num = (...keys) => {
    for (const k of keys) {
      if (typeof c[k] === 'number' && c[k] > 0) return c[k]
    }
    return 0
  }
  const bits = []
  const intent = num('intent', 'intentCount')
  const running = num('running', 'runningCount')
  const needsDecision = num('needs_decision', 'needsDecisionCount')
  const correction = num('correction', 'correctionCount')
  const blocked = num('blocked', 'blockedCount')
  const debt = num('debt', 'debtCount')
  const accepted = num('accepted', 'acceptedCount')
  const open = num('open', 'openTotal')
  if (intent > 0) bits.push(`架构意图 ${intent}`)
  if (running > 0) bits.push(`进行中 ${running}`)
  if (needsDecision > 0) bits.push(`待拍板 ${needsDecision}`)
  if (correction > 0) bits.push(`待纠偏 ${correction}`)
  if (blocked > 0) bits.push(`阻塞 ${blocked}`)
  if (debt > 0) bits.push(`待办/债务 ${debt}`)
  if (accepted > 0) bits.push(`已完成 ${accepted}`)
  if (open > 0) bits.push(`开放灵感 ${open}`)
  return bits.length > 0 ? bits.join(' · ') : '空'
}

function renderWorkspaceSnapshotOutline(snap) {
  const lines = []
  const wsName = shortWorkspaceName(snap.workspacePath, snap.workspaceName)
  const rev = snap.revision ?? 0
  const uninitTag = snap.initialized === false ? ' · 未初始化（只读空快照，首次写入时自动建树）' : ''
  lines.push(`# 意图树 · ${wsName} (rev=${rev}${uninitTag})`)
  if (snap.workspacePath && snap.workspacePath !== '__global__') {
    lines.push(`路径: ${snap.workspacePath} · 状态: ${renderCountsLine(snap)}`)
  } else {
    lines.push(`状态: ${renderCountsLine(snap)}`)
  }

  let visibleTree = Array.isArray(snap.visibleTree) ? snap.visibleTree : null
  let archiveRoots = Array.isArray(snap.archiveRoots) ? snap.archiveRoots : null
  if (!visibleTree && Array.isArray(snap.nodes)) {
    const forest = buildForestFromFlatNodes(snap.nodes)
    visibleTree = forest.mainRoots
    if (!archiveRoots && forest.completedRoots.length > 0) {
      archiveRoots = [{
        id: 'rule:completed',
        title: '已完成',
        collapsed: true,
        totalTrees: forest.completedRoots.length,
        totalNodes: forest.completedRoots.reduce((acc, t) => acc + 1 + countSubtree(t).total, 0),
        titles: forest.completedRoots.map(t => t.title),
      }]
    }
  }

  const urgent = Array.isArray(snap.urgent) ? snap.urgent : []
  if (urgent.length > 0) {
    lines.push('')
    lines.push(`## 待关注 (${urgent.length})`)
    for (const u of urgent) {
      lines.push(`- ${statusBadge(u.status)} ${u.title} (${u.id})`)
      if (u.decisionQuestion) lines.push(`  ❓ ${clipInline(u.decisionQuestion, 180)}`)
      if (Array.isArray(u.decisionOptions) && u.decisionOptions.length > 0) {
        for (const opt of u.decisionOptions) {
          const rec = opt.recommended ? ' ★推荐' : ''
          const sum = opt.summary ? ` — ${clipInline(opt.summary, 90)}` : ''
          lines.push(`     · [${opt.id}] ${opt.label}${rec}${sum}`)
        }
      }
      if (u.userQuote) lines.push(`  原话: 「${clipInline(u.userQuote, 140)}」`)
    }
  }

  lines.push('')
  if (visibleTree && visibleTree.length > 0) {
    lines.push('## 主画布大纲')
    renderTreeNodes(visibleTree, lines, '', 8, 0)
  } else {
    lines.push('## 主画布大纲')
    lines.push('(暂无活跃主干节点)')
  }

  const tensions = Array.isArray(snap.tensions) ? snap.tensions : []
  const liminalNodes = Array.isArray(snap.liminalNodes) ? snap.liminalNodes : []
  if (tensions.length > 0 || liminalNodes.length > 0) {
    lines.push('')
    lines.push('## 跨方向张力与中间态')
    for (const t of tensions) {
      const noteSuffix = t.note ? ` — ${clipInline(t.note, 60)}` : ''
      lines.push(`- ⇄ ${t.fromTitle} (${t.from}) ↔ ${t.toTitle} (${t.to})${noteSuffix}`)
    }
    for (const lm of liminalNodes) {
      const dirs = Array.isArray(lm.directions) && lm.directions.length > 0
        ? lm.directions.map(d => d.title).join(' ↔ ')
        : ''
      const tag = lm.crossDirection
        ? `跨界拉扯: ${dirs}`
        : (lm.uncategorized ? '暂未归类（直挂顶层意图）' : '中间态')
      lines.push(`- ⊹ ${statusBadge(lm.status)} ${lm.title} (${lm.id}) · ${tag}`)
    }
  }

  const refAccepted = Array.isArray(snap.referencedAccepted) ? snap.referencedAccepted : []
  if (refAccepted.length > 0) {
    lines.push('')
    lines.push(`## 锚定底座 (${refAccepted.length})`)
    for (const f of refAccepted.slice(0, 12)) {
      const byDetails = Array.isArray(f.referencedByDetails) && f.referencedByDetails.length > 0
        ? f.referencedByDetails
        : (Array.isArray(f.referencedBy) ? f.referencedBy.map(id => ({ id, title: id })) : [])
      const byText = byDetails.length > 0
        ? ` ← ${byDetails.map(b => (b.note ? `${b.title}「${clipInline(b.note, 20)}」` : b.title)).join(', ')}`
        : ''
      const evText = f.evidence ? ` · 证据: ${clipInline(f.evidence, 60)}` : ''
      lines.push(`- ✓ ${f.title} (${f.id})${byText}${evText}`)
    }
    if (refAccepted.length > 12) {
      lines.push(`- … 另有 ${refAccepted.length - 12} 条锚定底座`)
    }
  }

  if (archiveRoots && archiveRoots.length > 0) {
    lines.push('')
    lines.push('## 归档书架')
    for (const ar of archiveRoots) {
      const countText = `${ar.totalTrees ?? 0} 棵树 / ${ar.totalNodes ?? 0} 节点`
      const previewTitles = Array.isArray(ar.titles) && ar.titles.length > 0
        ? `: ${ar.titles.slice(0, 6).join(', ')}`
        : ''
      lines.push(`- 📦 ${ar.title} (${ar.id}) · ${countText}${ar.collapsed ? ' [已折叠]' : ''}${previewTitles}`)
      if (!ar.collapsed && Array.isArray(ar.children) && ar.children.length > 0) {
        renderTreeNodes(ar.children, lines, '  ', 4, 1)
      }
    }
  }

  const openItems = Array.isArray(snap.open) ? snap.open : []
  if (openItems.length > 0) {
    lines.push('')
    lines.push(`## 开放灵感 (${openItems.length})`)
    for (const o of openItems) {
      const anchor = o.anchorNodeId ? ` ↳ 挂靠 ${o.anchorNodeId}` : ''
      lines.push(`- [${o.id}] ${o.title || clipInline(o.text, 40)}${anchor}`)
    }
  }

  lines.push('')
  lines.push('提示: 展开某节点用 action="read" nodeId="N-..." (可配 depth=1..2)；机器 JSON 见 .intent-tree/snapshot.json 或传 format="json"。')
  return lines.join('\n')
}

function renderGlobalSnapshotOutline(value) {
  const payload = value?.horizon || value?.snapshot || value || {}
  const lines = []
  const workspaces = Array.isArray(payload.workspaces) ? payload.workspaces : []
  const activeWsCount = workspaces.filter(w => !w.isEmpty).length
  lines.push(`# 全局意图联邦 (${workspaces.length} 个工作区 · ${activeWsCount} 个非空)`)

  const g = payload.global
  if (g && ((g.visibleTree?.length ?? 0) > 0 || (g.hotOpens?.length ?? 0) > 0 || (g.open?.length ?? 0) > 0)) {
    lines.push('')
    lines.push(`## ✦ 全局账本 (${renderCountsLine(g)})`)
    if (Array.isArray(g.visibleTree) && g.visibleTree.length > 0) {
      renderTreeNodes(g.visibleTree, lines, '', 6, 0)
    }
    const gOpens = Array.isArray(g.hotOpens) ? g.hotOpens : (Array.isArray(g.open) ? g.open : [])
    if (gOpens.length > 0) {
      lines.push('  开放灵感:')
      for (const o of gOpens) {
        lines.push(`  - [${o.id}] ${o.title || clipInline(o.text, 40)}`)
      }
    }
  }

  for (const ws of workspaces) {
    if (!ws) continue
    const name = shortWorkspaceName(ws.workspace, ws.name)
    const statsText = renderCountsLine(ws)
    if (ws.isEmpty) {
      lines.push(`- ▸ ${name} (${ws.workspace}) · 空`)
      continue
    }
    lines.push('')
    if (ws.expanded && Array.isArray(ws.visibleTree) && ws.visibleTree.length > 0) {
      lines.push(`## ▾ ${name} (${ws.workspace}) · ${statsText}`)
      renderTreeNodes(ws.visibleTree, lines, '', 5, 0)
      if (Array.isArray(ws.archiveRoots) && ws.archiveRoots.length > 0) {
        const arSummary = ws.archiveRoots.map(a => `${a.title}(${a.totalTrees ?? 0}棵)`).join(', ')
        lines.push(`  📦 归档: ${arSummary}`)
      }
      if (Array.isArray(ws.hotOpens) && ws.hotOpens.length > 0) {
        const openSummary = ws.hotOpens.map(o => `[${o.id}]${o.title}`).join(' · ')
        lines.push(`  💡 灵感: ${openSummary}`)
      }
    } else {
      const topTitles = Array.isArray(ws.topRoots)
        ? ws.topRoots.map(r => `${r.title}(${r.status})`).join(', ')
        : (Array.isArray(ws.activeRoots) ? ws.activeRoots.map(r => r.title).join(', ') : '')
      const suffix = topTitles ? ` · 顶层: ${topTitles}` : ''
      lines.push(`## ▸ ${name} (${ws.workspace}) · ${statsText}${suffix}`)
    }
  }

  const crossLinks = Array.isArray(payload.crossLinks) ? payload.crossLinks : (Array.isArray(value.crossLinks) ? value.crossLinks : [])
  if (crossLinks.length > 0) {
    lines.push('')
    lines.push(`## 跨工作区连线 (${crossLinks.length})`)
    for (const link of crossLinks.slice(0, 12)) {
      const fromId = link.fromNodeId || link.fromId || '?'
      const toId = link.toNodeId || link.toId || '?'
      const fromLabel = link.fromTitle ? `${fromId}「${clipInline(link.fromTitle, 20)}」` : fromId
      const toLabel = link.toTitle ? `${toId}「${clipInline(link.toTitle, 20)}」` : toId
      const arrow = link.kind === 'depends_on' ? '→(依赖)' : (link.kind === 'relates_to' ? '↔(关联)' : (link.kind || '↔'))
      const statusSuffix = link.kind === 'depends_on'
        ? (link.satisfied === true ? ' [✓已满足]' : ` [⏳未满足${link.toStatus ? `:${link.toStatus}` : ''}]`)
        : (link.toStatus ? ` [${link.toStatus}]` : '')
      lines.push(`- ${shortWorkspaceName(link.fromWorkspace)}::${fromLabel} ${arrow} ${shortWorkspaceName(link.toWorkspace)}::${toLabel}${statusSuffix}`)
    }
  }

  const errors = Array.isArray(payload.errors) ? payload.errors : (Array.isArray(value.errors) ? value.errors : [])
  if (errors.length > 0) {
    lines.push('')
    lines.push(`⚠ 读取异常 (${errors.length}): ${errors.map(e => `${e.name || e.workspace}(${e.code})`).join(', ')}`)
  }

  lines.push('')
  lines.push('提示: 查单工作区大纲传 workspace="<路径>"；展开节点用 action="read"；机器 JSON 传 format="json" 或读 /api/dsh-intent-tree.global。')
  return lines.join('\n')
}

function renderNodeReadCard(entry) {
  const lines = []
  const n = entry.node || entry
  lines.push(`## ${statusBadge(n.status, n.kind)} ${n.title || '(无标题)'} (${n.id})`)
  const meta = []
  if (n.kind && n.kind !== 'task') meta.push(`类型: ${n.kind === 'intent' ? '架构意图' : n.kind}`)
  if (n.parentId) meta.push(`父节点: ${n.parentId}`)
  if (n.holder) meta.push(`负责人: ${n.holder}`)
  if (typeof n.epoch === 'number') meta.push(`epoch=${n.epoch}`)
  if (n.pinned) meta.push('📌已置顶')
  if (meta.length > 0) lines.push(meta.join(' · '))

  if (Array.isArray(n.dependsOn) && n.dependsOn.length > 0) {
    lines.push(`前置依赖: ${n.dependsOn.join(', ')}`)
  }
  if (Array.isArray(entry.relatedPeers) && entry.relatedPeers.length > 0) {
    const peerStr = entry.relatedPeers.map(p => (
      `${p.title}(${p.id})${p.note ? `「${p.note}」` : ''}`
    )).join(' · ')
    lines.push(`关联/张力: ${peerStr}`)
  } else if (Array.isArray(n.relatesTo) && n.relatesTo.length > 0) {
    const relStr = n.relatesTo.map(id => (
      n.relationNotes?.[id] ? `${id}「${n.relationNotes[id]}」` : id
    )).join(', ')
    lines.push(`软关联: ${relStr}`)
  }
  if (Array.isArray(entry.referencedAccepted) && entry.referencedAccepted.length > 0) {
    const baseStr = entry.referencedAccepted.map(r => (
      `${r.title}(${r.id})${r.note ? `「${r.note}」` : ''}`
    )).join(' · ')
    lines.push(`锚定底座: ${baseStr}`)
  }
  if (n.userQuote) {
    lines.push(`老板原话: 「${n.userQuote}」`)
  }
  if (n.summary) {
    lines.push(`摘要: ${n.summary}`)
  }
  if (n.decisionQuestion || n.needsDecision) {
    lines.push(`待拍板: ${n.decisionQuestion || n.needsDecision}`)
    if (Array.isArray(n.decisionOptions) && n.decisionOptions.length > 0) {
      for (const opt of n.decisionOptions) {
        const rec = opt.recommended ? ' ★推荐' : ''
        const eff = opt.effect ? ` (${opt.effect})` : ''
        const sum = opt.summary ? ` — ${opt.summary}` : ''
        lines.push(`  - [${opt.id}] ${opt.label}${rec}${eff}${sum}`)
      }
    }
  }
  if (n.reply) lines.push(`交付结论: ${n.reply}`)
  if (n.evidence) lines.push(`证据: ${n.evidence}`)
  if (Array.isArray(n.evidencePaths) && n.evidencePaths.length > 0) {
    lines.push(`证据路径: ${n.evidencePaths.join(', ')}`)
  }
  if (n.handoff?.path) {
    lines.push(`交接文档: ${n.handoff.path}${n.handoff.summary ? ` — ${clipInline(n.handoff.summary, 120)}` : ''}`)
  }
  if (Array.isArray(entry.children) && entry.children.length > 0) {
    lines.push('子节点:')
    renderTreeNodes(entry.children, lines, '  ', 6, 1)
  } else if (Array.isArray(entry.subtree) && entry.subtree.length > 0) {
    lines.push('子树:')
    renderTreeNodes(entry.subtree, lines, '  ', 6, 1)
  }
  return lines.join('\n')
}

function renderOpenReadCard(entry) {
  const o = entry?.open && typeof entry.open === 'object' ? entry.open : (entry || {})
  const lines = [`## 💡 ${o.title || '(无标题)'} (${o.id || '?'})`]
  if (entry?.anchorNode?.id) {
    lines.push(`挂靠节点: ${entry.anchorNode.title || entry.anchorNode.id} (${entry.anchorNode.id})`)
  } else if (o.anchorNodeId) {
    lines.push(`挂靠节点: ${o.anchorNodeId}`)
  }
  if (o.originSession) lines.push(`来源会话: ${o.originSession}`)
  if (o.userQuote) lines.push(`老板原话: 「${o.userQuote}」`)
  if (o.text && o.text !== o.userQuote) lines.push(`内容: ${o.text}`)
  return lines.join('\n')
}

function renderReadOutline(value) {
  const lines = []
  const ws = value.workspacePath ? shortWorkspaceName(value.workspacePath) : ''
  const rev = value.revision !== undefined ? `rev=${value.revision}` : ''
  lines.push(`# 读取详情${ws ? ` · ${ws}` : ''}${rev ? ` (${rev})` : ''}`)

  if (value.ruleRoot) {
    const rr = value.ruleRoot
    lines.push(`## 📦 归档规则根 · ${rr.title} (${rr.id})`)
    if (rr.description) lines.push(`说明: ${rr.description}`)
    const items = rr.matchedRoots || rr.children || rr.items || []
    lines.push(`命中: ${items.length} 项`)
    for (const item of items) {
      lines.push(`- ${statusBadge(item.status)} ${item.title} (${item.id})${item.summary ? ` — ${clipInline(item.summary, 90)}` : ''}`)
    }
    return lines.join('\n')
  }

  const nodeItems = Array.isArray(value.items) ? value.items : (value.node ? [value.node] : [])
  for (const entry of nodeItems) {
    lines.push('')
    lines.push(renderNodeReadCard(entry))
  }

  const openItems = Array.isArray(value.openItems) ? value.openItems : (value.openItem ? [value.openItem] : [])
  for (const o of openItems) {
    lines.push('')
    lines.push(renderOpenReadCard(o))
  }

  if (Array.isArray(value.missingIds) && value.missingIds.length > 0) {
    lines.push('')
    lines.push(`⚠ 未找到节点: ${value.missingIds.join(', ')}`)
  }
  if (Array.isArray(value.missingOpenIds) && value.missingOpenIds.length > 0) {
    lines.push(`⚠ 未找到灵感: ${value.missingOpenIds.join(', ')}`)
  }
  return lines.join('\n')
}

function renderMutationOutline(value) {
  const lines = []
  const snap = value.snapshot
  const rev = value.revision ?? snap?.revision
  const wsName = snap?.workspacePath ? shortWorkspaceName(snap.workspacePath, snap.workspaceName) : ''
  const res = value.result || {}
  const headerBits = [`✓ intent_tree(${value.action}) 成功`]
  if (wsName) headerBits.push(wsName)
  if (rev !== undefined) headerBits.push(`rev=${rev}`)
  if (res.idempotent) headerBits.push('幂等命中')
  lines.push(headerBits.join(' · '))

  // Locate affected node summary from result or snapshot
  const findNode = (id) => {
    if (!id || !snap) return null
    if (Array.isArray(snap.nodes)) return snap.nodes.find(n => n.id === id) || null
    const walk = (arr) => {
      if (!Array.isArray(arr)) return null
      for (const item of arr) {
        if (item.id === id) return item
        const found = walk(item.children)
        if (found) return found
      }
      return null
    }
    return walk(snap.visibleTree)
  }

  if (value.action === 'claim' || value.action === 'focus') {
    const mode = res.mode || value.mode || 'replace'
    const ids = value.focusNodeIds || value.activeSpan?.activeNodeIds || res.claimedNodeIds || res.nodeIds || value.claimedNodeIds || []
    lines.push(`焦点模式: ${mode} · 节点: ${ids.length > 0 ? ids.join(', ') : '(已清空)'}`)
    const note = value.note || value.activeSpan?.note || res.note || ''
    if (note) lines.push(`说明: ${note}`)
  } else if (value.action === 'triage') {
    const createdNodes = res.createdNodeIds || res.nodeIds || []
    const createdDebt = res.createdDebtIds || res.debtIds || []
    const createdOpen = res.createdOpenIds || res.openIds || []
    if (createdNodes.length > 0) {
      lines.push(`新建任务 (${createdNodes.length}): ${createdNodes.map(id => {
        const n = findNode(id)
        return n ? `${id}(${n.title})` : id
      }).join(', ')}`)
    }
    if (createdDebt.length > 0) {
      lines.push(`记入债务 (${createdDebt.length}): ${createdDebt.map(id => {
        const n = findNode(id)
        return n ? `${id}(${n.title})` : id
      }).join(', ')}`)
    }
    if (createdOpen.length > 0) {
      lines.push(`开放灵感 (${createdOpen.length}): ${createdOpen.join(', ')}`)
    }
  } else if (value.action === 'split' && Array.isArray(res.createdIds || res.createdNodeIds)) {
    const splitCreated = res.createdIds || res.createdNodeIds
    lines.push(`父节点: ${res.parentId || ''}`)
    for (const id of splitCreated) {
      const n = findNode(id)
      lines.push(`  - ${n ? formatNodeLine(n) : id}`)
    }
  } else if (value.action === 'merge') {
    lines.push(`合并: ${res.sourceId} → ${res.targetId}`)
  } else if (res.nodeId) {
    const n = findNode(res.nodeId)
    const status = res.status || n?.status
    const kind = res.kind || n?.kind
    const title = res.title || n?.title || ''
    lines.push(`节点: ${status ? `${statusBadge(status, kind)} ` : ''}${title ? `${title} ` : ''}(${res.nodeId})`)
  } else if (res.openId) {
    lines.push(`灵感: [${res.openId}] ${res.title || ''}`.trim())
  } else if (res.inspectionId) {
    lines.push(`审查单: ${res.inspectionId}${res.nodeId ? ` · 节点 ${res.nodeId}` : ''}${res.status ? ` · ${res.status}` : ''}`)
  } else if (res.ruleId || value.ruleRoots) {
    const list = value.ruleRoots || []
    if (res.ruleId) lines.push(`规则根: ${res.ruleId}`)
    if (list.length > 0) {
      for (const r of list) {
        lines.push(`  - ${r.id}: ${r.title} (${r.totalTrees ?? 0} 棵树 / ${r.totalNodes ?? 0} 节点)`)
      }
    }
  }

  if (Array.isArray(res.unlockedNodeIds) && res.unlockedNodeIds.length > 0) {
    lines.push(`已解锁下游: ${res.unlockedNodeIds.join(', ')}`)
  }
  if (value.activityHint) {
    lines.push(`💡 ${value.activityHint}`)
  }
  return lines.join('\n')
}

function renderListWorkspacesOutline(value) {
  const list = Array.isArray(value.workspaces) ? value.workspaces : []
  const initializedCount = list.filter(w => w.initialized).length
  const lines = [`# 已知工作区 (${list.length} 个 · ${initializedCount} 个已初始化意图树)`]
  if (value.currentWorkspace) {
    lines.push(`当前会话工作区: ${value.currentWorkspace}`)
  }
  if (list.length === 0) {
    lines.push('(未发现可用工作区目录)')
    return lines.join('\n')
  }
  lines.push('')
  for (const w of list) {
    const mark = value.currentWorkspace && w.path === value.currentWorkspace ? '★ ' : ''
    const initBadge = w.initialized ? '✓已建树' : '○未建树'
    const statsParts = []
    if (w.initialized) {
      if (w.intentCount > 0) statsParts.push(`${w.intentCount}意图`)
      if (w.runningCount > 0) statsParts.push(`${w.runningCount}施工`)
      if (w.needsDecisionCount > 0) statsParts.push(`${w.needsDecisionCount}待拍板`)
      if (w.blockedCount > 0) statsParts.push(`${w.blockedCount}阻塞`)
      if (w.debtCount > 0) statsParts.push(`${w.debtCount}待点亮`)
      if (w.acceptedCount > 0) statsParts.push(`${w.acceptedCount}已完工`)
      if (w.openCount > 0) statsParts.push(`${w.openCount}灵感`)
      if (statsParts.length === 0) statsParts.push('空树')
    }
    const live = Array.isArray(w.liveRunningIds) && w.liveRunningIds.length > 0
      ? ` · ${w.liveRunningIds.length}在线`
      : ''
    const idTag = w.workspaceId ? ` [id=${w.workspaceId}]` : ''
    const statsStr = statsParts.length > 0 ? ` · ${statsParts.join(' / ')}` : ''
    lines.push(`- ${mark}${w.title || w.name || shortWorkspaceName(w.path)}${idTag} (${w.path}) · ${initBadge}${statsStr}${live}`)
  }
  lines.push('')
  lines.push('提示: 跨工作区读写可传 workspace="<路径|目录名|标题>" 或 workspaceId="<id>"；全局视图传 scope="global"。')
  return lines.join('\n')
}

function renderListActionOutline(value) {
  const lines = [`# intent_tree · ${value.action}`]
  if (value.action === 'inbox') {
    const items = value.inbox || value.items || value.needsDecision || []
    if (items.length === 0) {
      lines.push('(收件箱为空)')
    } else {
      for (const item of items) {
        lines.push(`- ${statusBadge(item.status, item.kind)} ${item.title} (${item.id})${item.decisionQuestion ? ` — ${clipInline(item.decisionQuestion, 120)}` : ''}`)
      }
    }
    return lines.join('\n')
  }
  if (value.action === 'open' && Array.isArray(value.open)) {
    if (value.open.length === 0) lines.push('(暂无开放灵感)')
    else {
      for (const o of value.open) {
        const anchor = o.anchorNodeId ? ` ↳ 挂靠 ${o.anchorNodeId}` : ''
        lines.push(`- [${o.id}] ${o.title || clipInline(o.text, 50)}${anchor}`)
      }
    }
    return lines.join('\n')
  }
  return JSON.stringify(value, null, 2)
}

/**
 * Render `intent_tree` tool return value as a human-readable outline (default)
 * or formatted 2-space JSON (`args.format === 'json'`).
 */
export function renderIntentTreeOutput(args, value) {
  const requestedFormat = typeof args?.format === 'string' ? args.format.trim().toLowerCase() : 'outline'
  if (requestedFormat === 'json') {
    return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
  }

  if (!value || typeof value !== 'object') {
    return [{ type: 'text', text: String(value ?? '') }]
  }

  if (value.ok === false) {
    const err = value.error || {}
    const lines = [`✗ intent_tree(${value.action || args?.action || '?'}) 失败 [${err.code || 'ERROR'}]: ${err.message || '未知错误'}`]
    if (err.details && typeof err.details === 'object') {
      lines.push(JSON.stringify(err.details, null, 2))
    }
    return [{ type: 'text', text: lines.join('\n') }]
  }

  const action = value.action || args?.action
  let text
  if (action === 'list_workspaces') {
    text = renderListWorkspacesOutline(value)
  } else if (action === 'snapshot' || action === 'overview') {
    if (value.scope === 'global' || Array.isArray(value.workspaces)) {
      text = renderGlobalSnapshotOutline(value)
    } else if (value.snapshot) {
      text = renderWorkspaceSnapshotOutline(value.snapshot)
    } else {
      text = JSON.stringify(value, null, 2)
    }
  } else if (action === 'read') {
    text = renderReadOutline(value)
  } else if (action === 'inbox' || (action === 'open' && !value.result)) {
    text = renderListActionOutline(value)
  } else if (action === 'canon') {
    text = JSON.stringify(value, null, 2)
  } else {
    text = renderMutationOutline(value)
  }

  return [{ type: 'text', text }]
}
