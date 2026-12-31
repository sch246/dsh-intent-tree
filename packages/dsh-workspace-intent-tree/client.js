window.__ModuleLoader__.load({
  id: '@local/dsh-workspace-intent-tree',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React

    const PLUGIN_ID = '@local/dsh-workspace-intent-tree'
    const TAB_KIND = 'workspace-intent-tree'
    const PANEL_ID = 'dsh-workspace-intent-tree'
    const STYLE_ATTR = 'data-dsh-intent-tree-styles'

    const MIN_SCALE = 0.32
    const MAX_SCALE = 1.65

    /* ======================================================================
       CENTRALIZED STATUS META & NATURAL CHINESE MAPPINGS
       ====================================================================== */
    const STATUS_META = {
      intent: { label: '架构意图', short: '意图', color: '#7c65d6' },
      accepted: { label: '已完工', short: '已完工', color: '#10b981' },
      running: { label: '施工中', short: '施工', color: '#38bdf8' },
      needs_decision: { label: '待拍板', short: '待拍板', color: '#f59e0b' },
      correction: { label: '事实更正', short: '更正', color: '#c084fc' },
      blocked: { label: '阻塞等前置', short: '阻塞', color: '#f87171' },
      debt: { label: '待点亮', short: '待点亮', color: '#94a3b8' },
      open: { label: '开放灵感', short: '灵感', color: '#94a3b8' },
      archive_root: { label: '归档根', short: '归档', color: '#10b981' },
      global_root: { label: '全局根', short: '全局', color: '#c49440' },
      workspace_root: { label: '工作区', short: '工作区', color: '#0d9488' },
    }

    const CAPSULE_ORDER = ['intent', 'needs_decision', 'running', 'blocked', 'correction', 'accepted', 'debt', 'open']

    const NOTIFY_STATUS_ZH = {
      notified: '已通知关联会话',
      session_inactive: '原会话已结束，决定已保存',
      no_holder: '已保存',
    }

    const INSPECTION_STATUS_ZH = {
      pending: '核查中',
      completed: '已完成',
      failed: '核查失败',
    }

    function formatNotifyStatus(status) {
      if (!status) return ''
      return NOTIFY_STATUS_ZH[status] || '已保存'
    }

    function formatInspectionStatus(status) {
      if (!status) return INSPECTION_STATUS_ZH.pending
      return INSPECTION_STATUS_ZH[status] || '巡检中'
    }

    function resolveNodeGlyph(node, isOpen = false) {
      if (node?.isGlobalRoot || node?.status === 'global_root') {
        return 'globalCompass'
      }
      if (node?.isWorkspaceRoot || node?.status === 'workspace_root') {
        return 'workspaceFolder'
      }
      if (node?.isRuleRoot || node?.status === 'archive_root') {
        return node.id === 'rule:completed' ? 'archiveCheck' : 'archiveVault'
      }
      if (isOpen) {
        if (node?.icon && node.icon !== 'spark') return node.icon
        return 'statusOpen'
      }
      if (node?.icon && node.icon !== 'spark') return node.icon
      if (node?.kind === 'intent') return 'globalCompass'
      const st = node?.status || 'debt'
      if (st === 'needs_decision') return 'statusDecision'
      if (st === 'running') return 'statusRunning'
      if (st === 'accepted') return 'statusAccepted'
      if (st === 'blocked') return 'statusBlocked'
      if (st === 'correction') return 'statusCorrection'
      return 'statusDebt'
    }

    function clamp(val, lo, hi) {
      return Math.max(lo, Math.min(hi, val))
    }

    /* ======================================================================
       SCOPED CSS — COMPACT FREEFORM INTENT TREE CANVAS + FLOATING DRAWER
       ====================================================================== */
    const INTENT_TREE_CSS = `
.dsh-it-root {
  --it-font-sans: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Zen Hei", system-ui, -apple-system, sans-serif;
  --it-font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;

  /* Default Light: 手账庭院 (Botanical Parchment) */
  --it-shell-bg: linear-gradient(180deg, #fcf9f2 0%, #f7f1e5 55%, #f2eadb 100%);
  --it-shell-border: #ddd3bf;
  --it-chrome-bg: rgba(252, 249, 242, 0.95);
  --it-chrome-border: #e3dac8;
  --it-text-primary: #2d251c;
  --it-text-secondary: #685c4d;
  --it-text-muted: #938572;
  --it-accent-gold: #a97728;
  --it-accent-gold-soft: rgba(176, 128, 48, 0.13);

  --it-dot-color: rgba(146, 123, 88, 0.23);
  --it-dot-glow-1: rgba(232, 198, 132, 0.22);
  --it-dot-glow-2: rgba(56, 189, 248, 0.08);

  --it-pill-bg: rgba(122, 102, 72, 0.08);
  --it-pill-bg-hover: rgba(122, 102, 72, 0.15);
  --it-pill-border: rgba(148, 128, 96, 0.28);

  --it-edge-owner: rgba(153, 122, 72, 0.78);
  --it-edge-owner-dim: rgba(168, 154, 132, 0.54);
  --it-edge-owner-lit: #9f6d21;
  --it-edge-dep-locked: #d97706;
  --it-edge-dep-open: #0d9488;
  --it-edge-relates: rgba(126, 112, 182, 0.68);
  --it-edge-tether: rgba(133, 146, 136, 0.48);

  --it-label-bg: rgba(253, 250, 244, 0.94);
  --it-label-border: rgba(168, 150, 120, 0.34);
  --it-label-text: #2f261d;
  --it-label-muted: #867865;

  --it-accepted-fill-1: #2a9470;
  --it-accepted-fill-2: #1d6c52;
  --it-accepted-rim: #c99a44;
  --it-accepted-glow: rgba(42, 148, 112, 0.28);
  --it-accepted-badge: #1d8a64;

  --it-intent-fill-1: #6b58b8;
  --it-intent-fill-2: #48388a;
  --it-intent-rim: #c9a45c;
  --it-intent-glow: rgba(107, 88, 184, 0.28);

  --it-running-fill-1: #2a7bb0;
  --it-running-fill-2: #1e5982;
  --it-running-rim: #5aa9dc;
  --it-running-glow: rgba(42, 123, 176, 0.28);

  --it-decision-fill-1: #de8118;
  --it-decision-fill-2: #b45a09;
  --it-decision-rim: #f3b546;
  --it-decision-glow: rgba(222, 129, 24, 0.38);

  --it-correction-fill-1: #844cb6;
  --it-correction-fill-2: #5d3085;
  --it-correction-rim: #b98be0;
  --it-correction-glow: rgba(132, 76, 182, 0.3);

  --it-blocked-fill-1: #b84452;
  --it-blocked-fill-2: #842b37;
  --it-blocked-rim: #e07b86;
  --it-blocked-glow: rgba(184, 68, 82, 0.26);

  --it-debt-fill: #ece4d5;
  --it-debt-rim: #bfb29b;
  --it-debt-inner: #d4c8b4;
  --it-debt-icon: #8d7f6b;

  --it-open-bg: rgba(255, 253, 248, 0.88);
  --it-open-border: rgba(124, 142, 134, 0.56);
  --it-open-text: #44544d;
  --it-open-icon: #647b71;

  --it-tooltip-bg: rgba(254, 252, 247, 0.98);
  --it-tooltip-border: #d5c5a7;
  --it-tooltip-shadow: 0 12px 30px rgba(64, 48, 26, 0.16);

  --it-drawer-bg: rgba(253, 250, 244, 0.97);
  --it-drawer-border: #d8ccb5;
  --it-drawer-shadow: -8px 14px 38px rgba(56, 40, 18, 0.18);
  --it-drawer-card: rgba(148, 126, 92, 0.08);
  --it-drawer-card-border: rgba(148, 126, 92, 0.22);
  --it-quote-bg: rgba(186, 142, 64, 0.11);
  --it-quote-border: #c49440;
  --it-backdrop: rgba(45, 36, 24, 0.24);
  --it-input-bg: #fffdf9;

  position: relative;
  width: 100%;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: var(--it-font-sans);
  background: var(--it-shell-bg);
  color: var(--it-text-primary);
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
}

.dsh-it-root *, .dsh-it-root *::before, .dsh-it-root *::after {
  box-sizing: border-box;
}

/* Dark Theme: 夜色手账 (Night Ledger) */
.dsh-it-root[data-it-theme="starlight"] {
  --it-shell-bg: linear-gradient(180deg, #101729 0%, #0b1120 55%, #090e1b 100%);
  --it-shell-border: rgba(214, 186, 126, 0.22);
  --it-chrome-bg: rgba(14, 21, 38, 0.94);
  --it-chrome-border: rgba(148, 175, 224, 0.16);
  --it-text-primary: #edf2fc;
  --it-text-secondary: #98a9ca;
  --it-text-muted: #6e80a3;
  --it-accent-gold: #e6c373;
  --it-accent-gold-soft: rgba(230, 195, 115, 0.16);

  --it-dot-color: rgba(164, 188, 232, 0.18);
  --it-dot-glow-1: rgba(230, 195, 115, 0.12);
  --it-dot-glow-2: rgba(56, 189, 248, 0.08);

  --it-pill-bg: rgba(255, 255, 255, 0.06);
  --it-pill-bg-hover: rgba(255, 255, 255, 0.12);
  --it-pill-border: rgba(164, 188, 232, 0.18);

  --it-edge-owner: rgba(226, 194, 125, 0.68);
  --it-edge-owner-dim: rgba(114, 134, 174, 0.4);
  --it-edge-owner-lit: #f3d58d;
  --it-edge-dep-locked: #f59e0b;
  --it-edge-dep-open: #38bdf8;
  --it-edge-relates: rgba(168, 154, 228, 0.64);
  --it-edge-tether: rgba(168, 194, 235, 0.38);

  --it-label-bg: rgba(11, 17, 32, 0.9);
  --it-label-border: rgba(164, 188, 232, 0.2);
  --it-label-text: #e6edf9;
  --it-label-muted: #8495b8;

  --it-accepted-fill-1: #167a5b;
  --it-accepted-fill-2: #0d4b39;
  --it-accepted-rim: #e8c77a;
  --it-accepted-glow: rgba(45, 212, 152, 0.36);
  --it-accepted-badge: #10b981;

  --it-intent-fill-1: #5b48a8;
  --it-intent-fill-2: #34266d;
  --it-intent-rim: #e4c17a;
  --it-intent-glow: rgba(139, 118, 224, 0.42);

  --it-running-fill-1: #1a5b94;
  --it-running-fill-2: #10355b;
  --it-running-rim: #60c6ff;
  --it-running-glow: rgba(56, 189, 248, 0.44);

  --it-decision-fill-1: #b46109;
  --it-decision-fill-2: #6c3305;
  --it-decision-rim: #fbbf24;
  --it-decision-glow: rgba(251, 191, 36, 0.56);

  --it-correction-fill-1: #6b359e;
  --it-correction-fill-2: #3d1c5e;
  --it-correction-rim: #c084fc;
  --it-correction-glow: rgba(192, 132, 252, 0.44);

  --it-blocked-fill-1: #5a1d2a;
  --it-blocked-fill-2: #2d0e16;
  --it-blocked-rim: #f87171;
  --it-blocked-glow: rgba(248, 113, 113, 0.32);

  --it-debt-fill: rgba(15, 23, 42, 0.9);
  --it-debt-rim: rgba(120, 141, 180, 0.42);
  --it-debt-inner: rgba(120, 141, 180, 0.2);
  --it-debt-icon: #7387ac;

  --it-open-bg: rgba(31, 46, 78, 0.66);
  --it-open-border: rgba(173, 201, 244, 0.46);
  --it-open-text: #c9daf6;
  --it-open-icon: #9ab9ea;

  --it-tooltip-bg: rgba(13, 20, 37, 0.97);
  --it-tooltip-border: rgba(230, 195, 115, 0.36);
  --it-tooltip-shadow: 0 14px 36px rgba(0, 0, 0, 0.6);

  --it-drawer-bg: rgba(14, 22, 40, 0.97);
  --it-drawer-border: rgba(230, 195, 115, 0.3);
  --it-drawer-shadow: -10px 16px 42px rgba(0, 0, 0, 0.56);
  --it-drawer-card: rgba(255, 255, 255, 0.05);
  --it-drawer-card-border: rgba(148, 175, 224, 0.16);
  --it-quote-bg: rgba(230, 195, 115, 0.09);
  --it-quote-border: rgba(230, 195, 115, 0.48);
  --it-backdrop: rgba(4, 8, 16, 0.48);
  --it-input-bg: rgba(15, 23, 42, 0.9);
}

/* Header Chrome */
.dsh-it-header {
  position: relative;
  z-index: 35;
  background: var(--it-chrome-bg);
  border-bottom: 1px solid var(--it-chrome-border);
  padding: 8px 11px 8px;
  flex-shrink: 0;
}

.dsh-it-header-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dsh-it-brand {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1;
}

.dsh-it-sigil {
  width: 24px;
  height: 24px;
  border-radius: 7px;
  background: var(--it-accent-gold-soft);
  border: 1px solid var(--it-shell-border);
  display: grid;
  place-items: center;
  color: var(--it-accent-gold);
  flex-shrink: 0;
}

.dsh-it-title-box {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.dsh-it-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--it-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.25;
}

.dsh-it-ws-row {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-top: 1px;
  min-width: 0;
}

.dsh-it-sync-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
  background: var(--it-text-muted);
  opacity: 0.65;
  transition: background 0.2s ease, opacity 0.2s ease;
}
.dsh-it-sync-dot[data-sync="live"] {
  background: #10b981;
  opacity: 1;
  box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.2);
}
.dsh-it-sync-dot[data-sync="reconnecting"] {
  background: #f59e0b;
  opacity: 0.95;
}

.dsh-it-ws-select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
  max-width: 175px;
}
.dsh-it-ws-select-wrap::after {
  content: '▾';
  position: absolute;
  right: 3px;
  top: 50%;
  transform: translateY(-52%);
  font-size: 9px;
  color: var(--it-text-muted);
  pointer-events: none;
  opacity: 0.72;
}
.dsh-it-ws-select-wrap:hover::after {
  color: var(--it-text-primary);
  opacity: 1;
}

.dsh-it-ws-select {
  appearance: none;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 5px;
  color: var(--it-text-muted);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 500;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  padding: 0 14px 0 3px;
  line-height: 1.45;
  outline: none;
  transition: color 0.14s ease, border-color 0.14s ease, background 0.14s ease;
}
.dsh-it-ws-select:hover {
  color: var(--it-text-primary);
  background: var(--it-pill-bg);
}
.dsh-it-ws-select.is-override {
  color: var(--it-accent-gold);
  background: var(--it-accent-gold-soft);
  border-color: var(--it-pill-border);
  font-weight: 600;
}
.dsh-it-root.is-compact .dsh-it-ws-select-wrap {
  max-width: 132px;
}
.dsh-it-root.is-compact .dsh-it-ws-select-wrap.has-follow-btn {
  max-width: 108px;
}

.dsh-it-ws-readonly {
  display: inline-block;
  max-width: 170px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10.5px;
  font-weight: 500;
  color: var(--it-text-muted);
  background: var(--it-pill-bg);
  border: 1px solid var(--it-pill-border);
  border-radius: 5px;
  padding: 0 5px;
  line-height: 1.45;
  user-select: text;
  cursor: default;
}

.dsh-it-ws-follow-btn {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-accent-gold-soft);
  color: var(--it-accent-gold);
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 600;
  padding: 1px 5px;
  border-radius: 5px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  line-height: 1.35;
  transition: border-color 0.14s ease, color 0.14s ease;
}
.dsh-it-ws-follow-btn:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}

.dsh-it-controls {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  position: relative;
}

.dsh-it-btn {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 500;
  padding: 4px 7px;
  border-radius: 8px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  transition: all 0.16s ease;
  white-space: nowrap;
}
.dsh-it-btn:hover {
  background: var(--it-pill-bg-hover);
  color: var(--it-text-primary);
  border-color: var(--it-accent-gold);
}
.dsh-it-btn.active {
  background: var(--it-accent-gold-soft);
  color: var(--it-accent-gold);
  border-color: rgba(201, 154, 68, 0.5);
}
.dsh-it-btn-more {
  padding: 4px 7px;
  font-size: 13px;
  line-height: 1;
  font-weight: 700;
}
.dsh-it-btn-dir {
  padding: 4px 6.5px;
  font-size: 10.5px;
  letter-spacing: -0.01em;
}

/* More Dropdown Menu */
.dsh-it-more-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  min-width: 176px;
  padding: 5px;
  border-radius: 11px;
  background: var(--it-tooltip-bg);
  border: 1px solid var(--it-tooltip-border);
  box-shadow: var(--it-tooltip-shadow);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-it-menu-item {
  appearance: none;
  width: 100%;
  border: none;
  background: transparent;
  color: var(--it-text-primary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  text-align: left;
  padding: 6px 9px;
  border-radius: 7px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background 0.14s ease, color 0.14s ease;
}
.dsh-it-menu-item:hover:not(:disabled) {
  background: var(--it-accent-gold-soft);
  color: var(--it-text-primary);
}
.dsh-it-menu-item:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.dsh-it-menu-item.muted {
  color: var(--it-text-secondary);
}
.dsh-it-menu-sep {
  height: 1px;
  margin: 3px 6px;
  background: var(--it-chrome-border);
}

/* Lightweight Quick Search + Capsules Row */
.dsh-it-toolbar-sub {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 7px;
}

.dsh-it-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
  flex: 1 1 136px;
  min-width: 120px;
  max-width: 220px;
}
.dsh-it-search-icon {
  position: absolute;
  left: 7px;
  color: var(--it-text-muted);
  pointer-events: none;
  display: grid;
  place-items: center;
}
.dsh-it-search-input {
  width: 100%;
  height: 25px;
  padding: 0 24px 0 23px;
  border-radius: 999px;
  border: 1px solid var(--it-pill-border);
  background: var(--it-input-bg);
  color: var(--it-text-primary);
  font-family: inherit;
  font-size: 11px;
  outline: none;
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}
.dsh-it-search-input::placeholder {
  color: var(--it-text-muted);
}
.dsh-it-search-input:focus {
  border-color: var(--it-accent-gold);
  box-shadow: 0 0 0 2px var(--it-accent-gold-soft);
}
.dsh-it-search-clear {
  position: absolute;
  right: 5px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  border: none;
  background: var(--it-pill-bg);
  color: var(--it-text-muted);
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  display: grid;
  place-items: center;
  padding: 0;
}
.dsh-it-search-clear:hover {
  background: var(--it-pill-bg-hover);
  color: var(--it-text-primary);
}
.dsh-it-search-count {
  font-size: 10px;
  font-weight: 600;
  color: var(--it-accent-gold);
  white-space: nowrap;
}

/* Status Filter Capsules */
.dsh-it-capsules {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  flex: 1 1 auto;
}

.dsh-it-capsule {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 10.5px;
  line-height: 1;
  padding: 4px 6.5px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3.5px;
  transition: all 0.16s ease;
  white-space: nowrap;
}

.dsh-it-capsule .dot {
  width: 6.5px;
  height: 6.5px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dsh-it-capsule[data-st="intent"] .dot { background: #7c65d6; box-shadow: 0 0 5px rgba(124, 101, 214, 0.55); }
.dsh-it-capsule[data-st="needs_decision"] .dot { background: #f59e0b; box-shadow: 0 0 6px #f59e0b; }
.dsh-it-capsule[data-st="running"] .dot { background: #38bdf8; box-shadow: 0 0 5px #38bdf8; }
.dsh-it-capsule[data-st="blocked"] .dot { background: #f87171; }
.dsh-it-capsule[data-st="correction"] .dot { background: #c084fc; }
.dsh-it-capsule[data-st="accepted"] .dot { background: #10b981; box-shadow: 0 0 5px rgba(16, 185, 129, 0.65); }
.dsh-it-capsule[data-st="debt"] .dot { background: #94a3b8; opacity: 0.72; }
.dsh-it-capsule[data-st="open"] .dot { background: transparent; border: 1.5px dashed #94a3b8; }

.dsh-it-capsule[data-st="needs_decision"] {
  border-color: rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.13);
  color: #b45309;
  font-weight: 600;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-capsule[data-st="needs_decision"] {
  color: #fbbf24;
}

.dsh-it-capsule:hover {
  transform: translateY(-1px);
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}
.dsh-it-capsule.is-active {
  background: var(--it-accent-gold-soft);
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}
.dsh-it-capsule .cnt {
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

/* Top Pending-Decision Quick Banner */
.dsh-it-decision-banner {
  margin-top: 7px;
  padding: 6px 8px;
  border-radius: 10px;
  background: linear-gradient(90deg, rgba(245, 158, 11, 0.16), rgba(217, 119, 6, 0.08));
  border: 1px solid rgba(217, 119, 6, 0.42);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-banner {
  background: linear-gradient(90deg, rgba(245, 158, 11, 0.2), rgba(180, 83, 9, 0.12));
  border-color: rgba(251, 191, 36, 0.42);
}
.dsh-it-decision-banner-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1.5px;
}
.dsh-it-decision-banner-top {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 10.5px;
  font-weight: 700;
  color: #9a4508;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-banner-top {
  color: #fde68a;
}
.dsh-it-decision-banner-q {
  font-size: 10.5px;
  color: var(--it-text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-it-decision-banner-btn {
  appearance: none;
  flex-shrink: 0;
  border: 1px solid rgba(217, 119, 6, 0.55);
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fffbeb;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  padding: 4px 8px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 2px 8px rgba(217, 119, 6, 0.24);
  transition: transform 0.14s ease, filter 0.14s ease;
}
.dsh-it-decision-banner-btn:hover {
  transform: translateY(-1px);
  filter: brightness(1.05);
}

/* Main Body — Canvas ALWAYS 100% Width & Height */
.dsh-it-body {
  position: relative;
  flex: 1;
  width: 100%;
  min-height: 0;
  overflow: hidden;
}

.dsh-it-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  cursor: grab;
  touch-action: none;
  user-select: none;
  background-image:
    radial-gradient(circle at 50% 16%, var(--it-dot-glow-1), transparent 56%),
    radial-gradient(circle at 74% 68%, var(--it-dot-glow-2), transparent 50%);
}
.dsh-it-viewport.is-dragging {
  cursor: grabbing;
}

.dsh-it-dotgrid {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 0;
  background-image: radial-gradient(circle, var(--it-dot-color) 1.1px, transparent 1.15px);
}

.dsh-it-world {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  z-index: 1;
}
.dsh-it-world.is-interacting,
.dsh-it-world.is-animating {
  will-change: transform;
}
.dsh-it-world.is-animating {
  transition: transform 0.36s cubic-bezier(0.22, 1, 0.36, 1);
}

/* Subtle Bare Caption for Unanchored Open Inspirations (No Box Wall) */
.dsh-it-open-caption {
  position: absolute;
  pointer-events: none;
  z-index: 2;
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--it-text-muted);
  opacity: 0.8;
  white-space: nowrap;
}

/* SVG Edges */
.dsh-it-edges {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 2;
  pointer-events: none;
  overflow: visible;
}

.dsh-it-edge-path {
  fill: none;
  stroke-linecap: round;
  transition: opacity 0.22s ease, stroke 0.28s ease, stroke-width 0.22s ease;
}
.dsh-it-edge-owner {
  stroke: var(--it-edge-owner);
  stroke-width: 2.1;
}
.dsh-it-edge-owner.to-debt {
  stroke: var(--it-edge-owner-dim);
  stroke-width: 1.6;
}
.dsh-it-edge-dep {
  stroke: var(--it-edge-dep-locked);
  stroke-width: 2.2;
  stroke-dasharray: 6 5;
}
.dsh-it-edge-dep.unlocked {
  stroke: var(--it-edge-dep-open);
  stroke-dasharray: 7 4;
}
.dsh-it-edge-group.is-focused .dsh-it-edge-dep {
  animation: dshItDashFlow 1.25s linear infinite;
}
.dsh-it-edge-group.is-focused .dsh-it-edge-dep.unlocked {
  animation: dshItDashFlow 0.85s linear infinite;
}
.dsh-it-edge-dep.is-cross {
  opacity: 0.42;
  stroke-width: 1.85;
}
.dsh-it-edge-relates_to {
  stroke: var(--it-edge-relates);
  stroke-width: 1.4;
  stroke-dasharray: 4 5;
  opacity: 0.26;
}
.dsh-it-edge-tether {
  stroke: var(--it-edge-tether);
  stroke-width: 1.3;
  stroke-dasharray: 2.5 4.5;
  opacity: 0.56;
}
.dsh-it-edge-glow {
  fill: none;
  stroke-linecap: round;
  stroke-width: 6.5;
  opacity: 0;
  transition: opacity 0.22s ease;
}
.dsh-it-edge-group.is-dimmed { opacity: 0.12; }
.dsh-it-edge-archive_owner {
  stroke: rgba(42, 148, 112, 0.56);
  stroke-width: 1.75;
  stroke-dasharray: 5 4;
  fill: none;
  opacity: 0.82;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-edge-archive_owner {
  stroke: rgba(110, 231, 183, 0.48);
}
.dsh-it-edge-group.is-focused .dsh-it-edge-owner { stroke: var(--it-edge-owner-lit); stroke-width: 2.8; }
.dsh-it-edge-group.is-focused .dsh-it-edge-archive_owner { stroke: var(--it-accepted-rim); stroke-width: 2.4; opacity: 1; }
.dsh-it-edge-group.is-focused .dsh-it-edge-dep { opacity: 1; stroke-width: 2.8; }
.dsh-it-edge-group.is-focused .dsh-it-edge-relates_to { opacity: 1; stroke-width: 2.5; }
.dsh-it-edge-group.is-focused .dsh-it-edge-tether { opacity: 0.92; }
.dsh-it-edge-group.is-focused .dsh-it-edge-glow { opacity: 0.3; }
.dsh-it-edge-note-bg {
  fill: var(--it-tooltip-bg);
  stroke: var(--it-edge-relates);
  stroke-width: 1;
}
.dsh-it-edge-note-text {
  fill: var(--it-text-primary);
  font-size: 10.5px;
  font-weight: 600;
  font-family: var(--it-font-sans);
  pointer-events: none;
  user-select: none;
}
.dsh-it-edge-notes-layer {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 6;
  pointer-events: none;
  overflow: visible;
}

/* Nodes */
.dsh-it-nodes {
  position: absolute;
  left: 0;
  top: 0;
  z-index: 4;
}

.dsh-it-node {
  position: absolute;
  transform: translate(-50%, -50%);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  transition: opacity 0.2s ease, filter 0.2s ease;
  outline: none;
}
.dsh-it-node.is-dimmed { opacity: 0.2; filter: saturate(0.4); }
.dsh-it-node.is-focused { z-index: 9; }
.dsh-it-node.is-selected { z-index: 10; }

.dsh-it-medallion-wrap {
  position: relative;
  width: 48px;
  height: 48px;
  display: grid;
  place-items: center;
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
}
.dsh-it-node:hover:not(:has(.dsh-it-collapse-btn:hover)) .dsh-it-medallion-wrap,
.dsh-it-node.is-selected .dsh-it-medallion-wrap {
  transform: scale(1.1);
}
.dsh-it-node[data-it-visual="debt"] .dsh-it-medallion-wrap {
  width: 44px;
  height: 44px;
}
/* Top-level roots get +6px medallion + ornate outer halo ring, while keeping 100% REAL status palette! */
.dsh-it-node.is-root .dsh-it-medallion-wrap {
  width: 54px;
  height: 54px;
}
.dsh-it-node.is-root[data-it-visual="debt"] .dsh-it-medallion-wrap {
  width: 50px;
  height: 50px;
}

.dsh-it-medallion {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 50%;
  display: grid;
  place-items: center;
  transition: all 0.28s ease;
}
.dsh-it-medallion::after {
  content: "";
  position: absolute;
  inset: 3px;
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.2);
  pointer-events: none;
}

/* Status-tinted ornate outer halo ring for top-level roots */
.dsh-it-root-ring {
  position: absolute;
  inset: -7px;
  border-radius: 50%;
  border: 1.5px dashed var(--it-accent-gold);
  opacity: 0.56;
  pointer-events: none;
}
.dsh-it-node[data-it-visual="intent"] .dsh-it-root-ring { border-color: var(--it-intent-rim); border-style: solid; opacity: 0.78; }
.dsh-it-node[data-it-visual="accepted"] .dsh-it-root-ring { border-color: var(--it-accepted-rim); opacity: 0.72; }
.dsh-it-node[data-it-visual="running"] .dsh-it-root-ring { border-color: var(--it-running-rim); opacity: 0.7; }
.dsh-it-node[data-it-visual="needs_decision"] .dsh-it-root-ring { border-color: var(--it-decision-rim); opacity: 0.8; }
.dsh-it-node[data-it-visual="blocked"] .dsh-it-root-ring { border-color: var(--it-blocked-rim); opacity: 0.68; }
.dsh-it-node[data-it-visual="correction"] .dsh-it-root-ring { border-color: var(--it-correction-rim); opacity: 0.72; }
.dsh-it-node[data-it-visual="debt"] .dsh-it-root-ring { border-color: var(--it-debt-rim); opacity: 0.42; }

.dsh-it-node.is-selected .dsh-it-medallion {
  box-shadow: 0 0 0 3px var(--it-accent-gold), 0 0 22px var(--it-accent-gold-soft);
}

.dsh-it-node[data-it-visual="intent"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-intent-fill-1), var(--it-intent-fill-2));
  border: 2px solid var(--it-intent-rim);
  box-shadow: 0 0 15px var(--it-intent-glow), 0 4px 12px rgba(0, 0, 0, 0.22);
  color: #f4efff;
}
.dsh-it-intent-ring {
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 1.5px solid var(--it-intent-rim);
  opacity: 0.56;
  pointer-events: none;
}
.dsh-it-liminal-ring {
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 1.5px dashed var(--it-edge-relates);
  opacity: 0.72;
  pointer-events: none;
}
.dsh-it-liminal-banner {
  margin-top: 8px;
  padding: 6px 9px;
  border-radius: 8px;
  border: 1px dashed var(--it-edge-relates);
  background: rgba(126, 112, 182, 0.08);
  font-size: 11.5px;
  color: var(--it-text-secondary);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.dsh-it-chip-note {
  font-size: 10px;
  color: var(--it-text-muted);
  margin-left: 3px;
}

.dsh-it-node[data-it-visual="accepted"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-accepted-fill-1), var(--it-accepted-fill-2));
  border: 2px solid var(--it-accepted-rim);
  box-shadow: 0 0 16px var(--it-accepted-glow), 0 4px 12px rgba(0, 0, 0, 0.24);
  color: #ecfdf5;
}

.dsh-it-node[data-it-visual="running"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-running-fill-1), var(--it-running-fill-2));
  border: 2px solid var(--it-running-rim);
  box-shadow: 0 0 14px var(--it-running-glow), 0 4px 12px rgba(0, 0, 0, 0.22);
  color: #e0f2fe;
}
.dsh-it-node.is-live-running .dsh-it-medallion {
  box-shadow: 0 0 20px var(--it-running-glow), 0 4px 12px rgba(0, 0, 0, 0.24);
}
.dsh-it-running-orbit {
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 2.5px solid rgba(2, 132, 199, 0.14);
  border-top-color: #0284c7;
  border-right-color: rgba(14, 165, 233, 0.52);
  will-change: transform;
  animation: dshItSpin 1.6s linear infinite;
  pointer-events: none;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-running-orbit {
  border-color: rgba(96, 198, 255, 0.16);
  border-top-color: #38bdf8;
  border-right-color: rgba(96, 198, 255, 0.55);
}
.dsh-it-running-orbit.is-claim-only {
  border-style: dashed;
  opacity: 0.78;
}
.dsh-it-traj-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 6px;
}
.dsh-it-traj-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid rgba(148, 163, 184, 0.24);
  background: rgba(148, 163, 184, 0.06);
  color: inherit;
  font-size: 11.5px;
  text-align: left;
  cursor: pointer;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.dsh-it-traj-row:hover {
  border-color: rgba(2, 132, 199, 0.45);
  background: rgba(2, 132, 199, 0.08);
}
.dsh-it-traj-row.is-running {
  border-color: rgba(2, 132, 199, 0.42);
  background: rgba(2, 132, 199, 0.07);
}
.dsh-it-traj-main {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-traj-turns {
  flex-shrink: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  opacity: 0.82;
}
.dsh-it-mini-spin {
  display: inline-block;
  width: 9px;
  height: 9px;
  border-radius: 50%;
  border: 1.8px solid rgba(2, 132, 199, 0.24);
  border-top-color: #0284c7;
  will-change: transform;
  animation: dshItSpin 1.1s linear infinite;
  flex-shrink: 0;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-mini-spin {
  border-color: rgba(56, 189, 248, 0.28);
  border-top-color: #7dd3fc;
}
.dsh-it-drawer-icon {
  position: relative;
}
.dsh-it-drawer-icon.is-live-running::after {
  content: '';
  position: absolute;
  inset: -4px;
  border-radius: 13px;
  border: 2px solid transparent;
  border-top-color: #0284c7;
  border-right-color: rgba(14, 165, 233, 0.45);
  animation: dshItSpin 1.6s linear infinite;
  pointer-events: none;
}

.dsh-it-node[data-it-visual="needs_decision"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-decision-fill-1), var(--it-decision-fill-2));
  border: 2.2px solid var(--it-decision-rim);
  box-shadow: 0 0 22px var(--it-decision-glow), 0 5px 14px rgba(0, 0, 0, 0.28);
  color: #fffbeb;
}
.dsh-it-pulse-ring {
  position: absolute;
  inset: -4px;
  border-radius: 50%;
  border: 2px solid var(--it-decision-rim);
  opacity: 0;
  pointer-events: none;
  animation: dshItRadarPulse 2.3s cubic-bezier(0.16, 0.84, 0.44, 1) infinite;
}
.dsh-it-pulse-ring.delay { animation-delay: 1.15s; }

.dsh-it-node[data-it-visual="correction"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-correction-fill-1), var(--it-correction-fill-2));
  border: 2px solid var(--it-correction-rim);
  box-shadow: 0 0 16px var(--it-correction-glow), 0 4px 12px rgba(0, 0, 0, 0.24);
  color: #f5f3ff;
}
.dsh-it-violet-pulse {
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 1.5px solid var(--it-correction-rim);
  opacity: 0.45;
  animation: dshItBreatheViolet 2.6s ease-in-out infinite;
  pointer-events: none;
}

.dsh-it-node[data-it-visual="blocked"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, var(--it-blocked-fill-1), var(--it-blocked-fill-2));
  border: 2px solid var(--it-blocked-rim);
  box-shadow: 0 0 14px var(--it-blocked-glow), inset 0 0 10px rgba(0, 0, 0, 0.3);
  color: #fecaca;
}

.dsh-it-node[data-it-visual="debt"] .dsh-it-medallion {
  background: var(--it-debt-fill);
  border: 1.5px solid var(--it-debt-rim);
  box-shadow: inset 0 2px 6px rgba(102, 82, 52, 0.2);
  color: var(--it-debt-icon);
}
.dsh-it-node[data-it-visual="debt"] .dsh-it-medallion::after {
  inset: 4px;
  border: 1px dashed var(--it-debt-inner);
}

/* Special Archive Rule Root Node on Canvas (double dashed ring + muted jade/gold vault seal) */
.dsh-it-node[data-it-visual="archive_root"] .dsh-it-medallion-wrap {
  width: 56px;
  height: 56px;
}
.dsh-it-archive-ring {
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 1.6px dashed rgba(42, 148, 112, 0.68);
  pointer-events: none;
}
.dsh-it-archive-ring::after {
  content: '';
  position: absolute;
  inset: -5px;
  border-radius: 50%;
  border: 1.15px dashed rgba(201, 154, 68, 0.62);
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-archive-ring {
  border-color: rgba(110, 231, 183, 0.56);
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-archive-ring::after {
  border-color: rgba(232, 199, 122, 0.48);
}
.dsh-it-node[data-it-visual="archive_root"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, rgba(42, 148, 112, 0.22), rgba(169, 119, 40, 0.16));
  border: 2px dashed var(--it-accepted-rim);
  box-shadow: inset 0 0 12px rgba(42, 148, 112, 0.14), 0 4px 12px rgba(42, 70, 56, 0.16);
  color: #166e50;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-node[data-it-visual="archive_root"] .dsh-it-medallion {
  background: radial-gradient(circle at 30% 25%, rgba(22, 122, 91, 0.46), rgba(30, 41, 59, 0.88));
  border: 2px dashed rgba(232, 199, 122, 0.72);
  box-shadow: inset 0 0 14px rgba(16, 185, 129, 0.22), 0 4px 14px rgba(0, 0, 0, 0.34);
  color: #a7f3d0;
}
.dsh-it-node[data-it-visual="archive_root"] .dsh-it-label {
  max-width: 96px;
  font-weight: 700;
  border-style: dashed;
  border-color: rgba(42, 148, 112, 0.52);
  color: #166e50;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-node[data-it-visual="archive_root"] .dsh-it-label {
  color: #a7f3d0;
  border-color: rgba(110, 231, 183, 0.44);
}
.dsh-it-node[data-it-visual="archive_root"] .dsh-it-label-expand {
  font-weight: 700;
  border-style: dashed;
}
.dsh-it-archive-badge {
  position: absolute;
  top: -7px;
  right: -12px;
  z-index: 6;
  padding: 1px 5.5px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 700;
  background: rgba(254, 249, 238, 0.96);
  color: #166e50;
  border: 1px dashed rgba(42, 148, 112, 0.56);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.14);
  white-space: nowrap;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-archive-badge {
  background: rgba(13, 24, 42, 0.94);
  color: #6ee7b7;
  border-color: rgba(110, 231, 183, 0.48);
}

/* Subtle read-only heat visual stratification (zero animation, zero backdrop-filter) */
.dsh-it-node[data-heat="cold"]:not(.is-selected):not(.is-focused):not(:hover) {
  opacity: 0.72;
  filter: saturate(0.82);
}
.dsh-it-node[data-heat="warm"]:not(.is-selected):not(.is-focused):not(:hover) {
  opacity: 0.92;
}
.dsh-it-node[data-heat="hot"] .dsh-it-label {
  font-weight: 700;
}

/* Open Floating Cloud (static at idle; zero backdrop-filter & zero idle animation churn) */
.dsh-it-open-cloud {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4.5px 9.5px;
  max-width: 168px;
  border-radius: 999px;
  background: var(--it-open-bg);
  border: 1.3px dashed var(--it-open-border);
  color: var(--it-open-text);
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.08);
  transition: transform 0.2s ease, border-color 0.2s ease;
}
.dsh-it-open-cloud.is-overflow-pill {
  background: rgba(180, 134, 52, 0.12);
  border: 1.3px solid rgba(180, 134, 52, 0.48);
  color: var(--it-accent-gold);
  font-weight: 700;
  cursor: pointer;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-open-cloud.is-overflow-pill {
  background: rgba(232, 199, 122, 0.14);
  border-color: rgba(232, 199, 122, 0.5);
  color: #f3d284;
}
.dsh-it-ask-decision-box {
  margin-top: 8px;
  padding: 10px;
  border-radius: 10px;
  border: 1px solid rgba(245, 158, 11, 0.45);
  background: rgba(245, 158, 11, 0.08);
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dsh-it-ask-decision-title {
  font-size: 11.5px;
  font-weight: 700;
  color: #b45309;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-ask-decision-title {
  color: #fbbf24;
}
.dsh-it-ask-decision-input,
.dsh-it-ask-decision-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 7px;
  border: 1px solid var(--it-border);
  background: var(--it-surface);
  color: var(--it-text);
  padding: 6px 8px;
  font-size: 12px;
  font-family: inherit;
}
.dsh-it-ask-decision-textarea {
  min-height: 54px;
  resize: vertical;
}
.dsh-it-ask-decision-hint {
  font-size: 10.5px;
  color: var(--it-text-muted);
}
.dsh-it-node[data-it-visual="open"]:hover .dsh-it-open-cloud,
.dsh-it-node[data-it-visual="open"].is-selected .dsh-it-open-cloud {
  transform: scale(1.06);
  border-color: var(--it-accent-gold);
}
.dsh-it-open-tag {
  font-size: 9px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  color: var(--it-text-muted);
}

/* Corner Seals & Micro Pills */
.dsh-it-seal {
  position: absolute;
  z-index: 5;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  font-size: 10px;
  font-weight: 800;
  line-height: 1;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
}
.dsh-it-seal-check { right: -3px; bottom: -2px; background: var(--it-accepted-badge); border: 1.5px solid #fef3c7; color: #fff; }
.dsh-it-seal-alert { right: -4px; top: -4px; width: 20px; height: 20px; background: #f59e0b; border: 2px solid #fffbeb; color: #451a03; font-size: 12px; animation: dshItBounce 2s ease-in-out infinite; }
.dsh-it-seal-corr { right: -4px; top: -3px; background: #9333ea; border: 1.5px solid #f3e8ff; color: #fff; }
.dsh-it-seal-lock { right: -4px; bottom: -3px; width: 19px; height: 19px; background: #dc2626; border: 1.5px solid #fee2e2; color: #fff; }

.dsh-it-cat-pip {
  position: absolute;
  left: -5px;
  top: -4px;
  z-index: 6;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: linear-gradient(135deg, #f3d284, #c99232);
  border: 1.5px solid #fffbeb;
  color: #3b2306;
  display: grid;
  place-items: center;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.3);
}

.dsh-it-micro-pill {
  position: absolute;
  z-index: 6;
  padding: 1.5px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 700;
  white-space: nowrap;
  box-shadow: 0 3px 8px rgba(0, 0, 0, 0.24);
}
.dsh-it-micro-pill.worker {
  top: -10px;
  right: -22px;
  background: #0284c7;
  color: #f0f9ff;
  border: 1px solid rgba(186, 230, 253, 0.65);
}
.dsh-it-micro-pill.worker-calm {
  top: -11px;
  right: -24px;
  background: rgba(14, 116, 144, 0.82);
  color: #ecfeff;
  border: 1px solid rgba(165, 243, 252, 0.45);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.16);
}
.dsh-it-micro-pill.live-run {
  appearance: none;
  font-family: inherit;
  top: -22px;
  right: 50%;
  transform: translateX(50%);
  background: linear-gradient(135deg, #0284c7, #2563eb);
  color: #f0f9ff;
  border: 1px solid rgba(186, 230, 253, 0.85);
  padding: 2px 7.5px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  box-shadow: 0 3px 10px rgba(2, 132, 199, 0.42);
  transition: transform 0.14s ease, filter 0.14s ease;
}
.dsh-it-micro-pill.live-run:hover {
  filter: brightness(1.12);
  transform: translateX(50%) translateY(-1px);
}
.dsh-it-live-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #38bdf8;
  box-shadow: 0 0 6px rgba(56, 189, 248, 0.9);
  flex: none;
  will-change: transform, opacity;
  animation: dshItBreatheBlue 1.8s ease-in-out infinite;
}
.dsh-it-live-dot.on-pill {
  background: #bae6fd;
  box-shadow: 0 0 6px #e0f2fe;
}
.dsh-it-live-dot.is-idle {
  background: var(--it-text-muted);
  box-shadow: none;
  animation: none;
  opacity: 0.55;
}
.dsh-it-micro-pill.approved-run {
  top: -13px;
  right: -30px;
  background: linear-gradient(135deg, #0f766e, #0284c7);
  color: #f0fdfa;
  border: 1px solid rgba(153, 246, 228, 0.72);
}
.dsh-it-micro-pill.child-decision {
  top: -22px;
  right: 50%;
  transform: translateX(50%);
  background: rgba(254, 243, 199, 0.96);
  color: #92400e;
  border: 1px solid rgba(217, 119, 6, 0.52);
  padding: 1.5px 7px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-micro-pill.child-decision {
  background: rgba(120, 53, 15, 0.88);
  color: #fde68a;
  border-color: rgba(251, 191, 36, 0.56);
}
.dsh-it-micro-pill.boss-cta {
  top: -24px;
  right: 50%;
  transform: translateX(50%);
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fffbeb;
  border: 1px solid rgba(254, 243, 199, 0.72);
  padding: 2px 7px;
  animation: dshItCtaFloat 2.4s ease-in-out infinite;
}

/* Full-readability Compact 2-line Node Labels */
.dsh-it-label-stack {
  position: absolute;
  top: calc(100% + 5px);
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  z-index: 4;
}
.dsh-it-node:hover:not(:has(.dsh-it-collapse-btn:hover)) .dsh-it-label-stack,
.dsh-it-node.is-selected .dsh-it-label-stack {
  z-index: 7;
}
.dsh-it-label-slot {
  position: relative;
  display: flex;
  justify-content: center;
}
.dsh-it-label {
  position: relative;
  padding: 2px 6px;
  border-radius: 7px;
  background: var(--it-label-bg);
  border: 1px solid var(--it-label-border);
  color: var(--it-label-text);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.28;
  text-align: center;
  width: max-content;
  max-width: 82px;
  word-break: break-word;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.1);
}
.dsh-it-node.is-root .dsh-it-label {
  max-width: 108px;
}
.dsh-it-label-text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  max-height: calc(2 * 1.28em);
}
.dsh-it-label-expand {
  display: none;
  position: absolute;
  top: 0;
  left: 50%;
  transform: translateX(-50%);
  padding: 2px 7px;
  border-radius: 7px;
  background: var(--it-label-bg);
  border: 1px solid var(--it-accent-gold);
  color: var(--it-label-text);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.28;
  text-align: center;
  width: max-content;
  max-width: 172px;
  overflow: hidden;
  word-break: break-word;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.14);
  pointer-events: none;
  z-index: 8;
}
.dsh-it-collapse-btn {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-label-bg);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.25;
  padding: 1.5px 6px;
  border-radius: 999px;
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.1);
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}
.dsh-it-collapse-btn:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
  box-shadow: 0 3px 10px rgba(180, 130, 50, 0.22);
}
.dsh-it-collapse-btn.is-collapsed {
  border-color: rgba(16, 185, 129, 0.55);
  background: rgba(16, 185, 129, 0.14);
  color: #166e50;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-collapse-btn.is-collapsed {
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.22);
  border-color: rgba(52, 211, 153, 0.55);
}
.dsh-it-collapse-btn.is-all-done {
  border-color: rgba(16, 185, 129, 0.72);
  background: rgba(16, 185, 129, 0.2);
}
.dsh-it-node:hover:not(:has(.dsh-it-collapse-btn:hover)) .dsh-it-label,
.dsh-it-node.is-selected .dsh-it-label {
  opacity: 0;
}
.dsh-it-node:hover:not(:has(.dsh-it-collapse-btn:hover)) .dsh-it-label-expand,
.dsh-it-node.is-selected .dsh-it-label-expand {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.dsh-it-node.is-root .dsh-it-label {
  max-width: 88px;
  font-weight: 700;
  border-color: rgba(201, 154, 68, 0.48);
}
.dsh-it-node.is-root .dsh-it-label-expand {
  font-weight: 700;
}
.dsh-it-world[data-layout-dir="lr"] .dsh-it-label {
  max-width: 106px;
}
.dsh-it-world[data-layout-dir="lr"] .dsh-it-node.is-root .dsh-it-label {
  max-width: 114px;
}
.dsh-it-world[data-layout-dir="lr"] .dsh-it-node:hover:not(:has(.dsh-it-collapse-btn:hover)) .dsh-it-label-expand,
.dsh-it-world[data-layout-dir="lr"] .dsh-it-node.is-selected .dsh-it-label-expand {
  max-width: 184px;
}
.dsh-it-node[data-it-visual="debt"] .dsh-it-label {
  color: var(--it-label-muted);
  font-weight: 500;
}
.dsh-it-node[data-it-visual="needs_decision"] .dsh-it-label {
  border-color: rgba(245, 158, 11, 0.62);
  color: #9a4508;
  background: #fffbeb;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-node[data-it-visual="needs_decision"] .dsh-it-label {
  color: #fde68a;
  background: rgba(11, 17, 32, 0.92);
}

/* FX Rings */
.dsh-it-fx-unlock {
  position: absolute;
  inset: -8px;
  border-radius: 50%;
  border: 3px solid #38bdf8;
  box-shadow: 0 0 26px #38bdf8;
  animation: dshItUnlockWave 0.9s cubic-bezier(0.16, 1, 0.3, 1) forwards;
  pointer-events: none;
  z-index: 12;
}
.dsh-it-fx-cat {
  position: absolute;
  inset: -10px;
  border-radius: 50%;
  border: 2px solid var(--it-accent-gold);
  box-shadow: 0 0 18px var(--it-accent-gold);
  animation: dshItCatSweep 1.1s ease-out forwards;
  pointer-events: none;
  z-index: 12;
}

/* Bottom-Right Floating Zoom & Navigation Control Bar */
.dsh-it-zoom-bar {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 22;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 4px;
  border-radius: 11px;
  background: var(--it-tooltip-bg);
  border: 1px solid var(--it-tooltip-border);
  box-shadow: var(--it-tooltip-shadow);
  transition: right 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}
.dsh-it-zoom-bar.drawer-open {
  right: 378px;
}
.dsh-it-root.is-compact .dsh-it-zoom-bar.drawer-open {
  right: 12px;
  opacity: 0;
  pointer-events: none;
}
.dsh-it-zoom-btn {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  height: 25px;
  min-width: 25px;
  padding: 0 7px;
  border-radius: 7px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  transition: background 0.14s ease, color 0.14s ease;
}
.dsh-it-zoom-btn:hover {
  background: var(--it-accent-gold-soft);
  color: var(--it-text-primary);
}
.dsh-it-zoom-sep {
  width: 1px;
  height: 14px;
  background: var(--it-chrome-border);
  margin: 0 2px;
}

/* 3-Line Hover Bubble (Viewport-Space Unscaled Overlay) */
.dsh-it-hover-bubble {
  position: absolute;
  z-index: 24;
  width: 244px;
  padding: 9px 11px;
  border-radius: 12px;
  background: var(--it-tooltip-bg);
  border: 1px solid var(--it-tooltip-border);
  box-shadow: var(--it-tooltip-shadow);
  pointer-events: none;
}
.dsh-it-hb-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11px;
  font-weight: 700;
  margin-bottom: 4px;
}
.dsh-it-hb-who {
  font-size: 10px;
  font-weight: 500;
  color: var(--it-text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-hb-quote {
  font-size: 11px;
  line-height: 1.4;
  color: var(--it-text-primary);
  margin-bottom: 3px;
}
.dsh-it-hb-note {
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--it-text-secondary);
}
.dsh-it-hb-sessions {
  margin-top: 5px;
  padding-top: 5px;
  border-top: 1px dashed var(--it-chrome-border);
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.dsh-it-hb-sess-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 6px;
  border-radius: 999px;
  font-size: 9.5px;
  font-weight: 600;
  background: var(--it-pill-bg);
  border: 1px solid var(--it-pill-border);
  color: var(--it-text-secondary);
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-hb-sess-chip.is-running {
  background: rgba(14, 165, 233, 0.14);
  border-color: rgba(14, 165, 233, 0.55);
  color: #0369a1;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-hb-sess-chip.is-running {
  background: rgba(14, 165, 233, 0.22);
  color: #7dd3fc;
}
.dsh-it-bound-sessions {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 9px;
  border-radius: 10px;
  background: var(--it-pill-bg);
  border: 1px solid var(--it-pill-border);
}
.dsh-it-bound-sessions-head {
  font-size: 10px;
  font-weight: 700;
  color: var(--it-text-secondary);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dsh-it-bound-sess-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-bound-sess-btn {
  appearance: none;
  font-family: inherit;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3.5px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
  background: var(--it-label-bg);
  border: 1px solid var(--it-pill-border);
  color: var(--it-text-primary);
  transition: border-color 0.14s ease, background 0.14s ease, transform 0.14s ease;
  max-width: 100%;
}
.dsh-it-bound-sess-btn:hover {
  border-color: var(--it-accent-gold);
  transform: translateY(-1px);
}
.dsh-it-bound-sess-btn.is-running {
  background: rgba(14, 165, 233, 0.14);
  border-color: rgba(14, 165, 233, 0.62);
  color: #0369a1;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-bound-sess-btn.is-running {
  background: rgba(14, 165, 233, 0.22);
  color: #7dd3fc;
}
.dsh-it-bound-sess-role {
  font-size: 9px;
  opacity: 0.78;
}

/* Zero-Footprint Floating Right Slide-Over Detail Drawer */
.dsh-it-drawer {
  position: absolute;
  top: 10px;
  right: 10px;
  bottom: 10px;
  width: min(358px, calc(100% - 20px));
  z-index: 30;
  background: var(--it-drawer-bg);
  border: 1px solid var(--it-drawer-border);
  border-radius: 15px;
  box-shadow: var(--it-drawer-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: dshItDrawerSlideIn 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.dsh-it-drawer-scroll {
  padding: 12px 14px 14px;
  overflow-y: auto;
  overscroll-behavior: contain;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  scrollbar-width: thin;
  scrollbar-color: var(--it-pill-border) transparent;
}

.dsh-it-drawer-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}
.dsh-it-drawer-title-wrap {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.dsh-it-drawer-icon {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border: 1.8px solid var(--it-accent-gold);
  background: var(--it-drawer-card);
}
.dsh-it-drawer-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 700;
  color: var(--it-text-primary);
  line-height: 1.25;
}
.dsh-it-drawer-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 3px;
}
.dsh-it-chip {
  display: inline-flex;
  align-items: center;
  font-size: 10px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--it-pill-bg);
  color: var(--it-text-secondary);
}
.dsh-it-chip.intent { background: rgba(124, 101, 214, 0.16); color: #5b45b3; }
.dsh-it-chip.accepted { background: rgba(16, 185, 129, 0.16); color: #166e50; }
.dsh-it-chip.running { background: rgba(56, 189, 248, 0.16); color: #1a6394; }
.dsh-it-chip.needs_decision { background: rgba(245, 158, 11, 0.18); color: #b45309; }
.dsh-it-chip.correction { background: rgba(192, 132, 252, 0.18); color: #6d28d9; }
.dsh-it-chip.blocked { background: rgba(248, 113, 113, 0.18); color: #b91c1c; }
.dsh-it-chip.open { border: 1px dashed rgba(148, 163, 184, 0.5); }

.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.intent { color: #c4b5fd; }
.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.accepted { color: #34d399; }
.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.running { color: #38bdf8; }
.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.needs_decision { color: #fbbf24; }
.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.correction { color: #c084fc; }
.dsh-it-root[data-it-theme="starlight"] .dsh-it-chip.blocked { color: #f87171; }

.dsh-it-close {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  color: var(--it-text-secondary);
  width: 26px;
  height: 26px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 15px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
}
.dsh-it-close:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}

.dsh-it-summary-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-summary {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: var(--it-text-primary);
  word-break: break-word;
}
.dsh-it-summary.is-clamped {
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dsh-it-summary-toggle {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--it-accent-gold);
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  padding: 0;
  align-self: flex-start;
  cursor: pointer;
}
.dsh-it-summary-toggle:hover {
  text-decoration: underline;
}
.dsh-it-doc-links {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-doc-chip {
  appearance: none;
  border: 1px solid var(--it-drawer-card-border);
  background: var(--it-drawer-card);
  color: var(--it-text-secondary);
  font-family: var(--it-font-mono);
  font-size: 10px;
  padding: 2.5px 7px;
  border-radius: 7px;
  cursor: pointer;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-doc-chip:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}
.dsh-it-focus-note {
  font-size: 10.5px;
  color: var(--it-text-secondary);
  line-height: 1.4;
  margin-top: 2px;
}
.dsh-it-causal-section {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-causal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10.5px;
  font-weight: 600;
  color: var(--it-text-muted);
}
.dsh-it-causal-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}
.dsh-it-act-btn.danger-ghost {
  background: transparent;
  border-color: var(--it-drawer-card-border);
  color: var(--it-text-muted);
}
.dsh-it-act-btn.danger-ghost:hover {
  background: rgba(220, 38, 38, 0.08);
  border-color: rgba(220, 38, 38, 0.32);
  color: #dc2626;
}
.dsh-it-inline-confirm {
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid rgba(220, 38, 38, 0.28);
  background: rgba(254, 242, 242, 0.65);
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 11px;
  color: var(--it-text-primary);
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-inline-confirm {
  background: rgba(127, 29, 29, 0.22);
  border-color: rgba(248, 113, 113, 0.32);
}

/* Top-of-Drawer Decision Focus Card */
.dsh-it-decision-focus {
  padding: 11px 12px;
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(254, 243, 199, 0.86), rgba(255, 251, 235, 0.96));
  border: 1.5px solid rgba(217, 119, 6, 0.52);
  box-shadow: 0 6px 18px rgba(217, 119, 6, 0.12);
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-focus {
  background: linear-gradient(180deg, rgba(180, 83, 9, 0.26), rgba(120, 53, 15, 0.16));
  border-color: rgba(251, 191, 36, 0.56);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.34);
}
.dsh-it-decision-focus-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dsh-it-decision-focus-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: 0.02em;
  color: #9a3412;
  background: rgba(245, 158, 11, 0.22);
  border: 1px solid rgba(217, 119, 6, 0.38);
  padding: 2px 8px;
  border-radius: 999px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-focus-tag {
  color: #fef3c7;
  background: rgba(245, 158, 11, 0.28);
  border-color: rgba(251, 191, 36, 0.5);
}
.dsh-it-decision-focus-sub {
  font-size: 10px;
  color: #92400e;
  opacity: 0.85;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-focus-sub {
  color: #fcd34d;
}
.dsh-it-decision-q {
  margin: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.5;
  color: #451a03;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-q {
  color: #fffbeb;
}
.dsh-it-decision-fallback-hint {
  margin: -4px 0 0;
  font-size: 10.5px;
  line-height: 1.45;
  color: #92400e;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-decision-fallback-hint {
  color: #fde68a;
  opacity: 0.85;
}
.dsh-it-opt-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh-it-opt-card {
  appearance: none;
  width: 100%;
  text-align: left;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1.2px solid rgba(180, 120, 40, 0.34);
  background: rgba(255, 255, 255, 0.88);
  color: var(--it-text-primary);
  font-family: inherit;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 3px;
  transition: transform 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease, background 0.15s ease;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-opt-card {
  background: rgba(15, 23, 42, 0.72);
  border-color: rgba(251, 191, 36, 0.28);
}
.dsh-it-opt-card:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: #d97706;
  box-shadow: 0 4px 12px rgba(217, 119, 6, 0.16);
}
.dsh-it-opt-card:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.dsh-it-opt-card.is-recommended {
  border-width: 1.6px;
  border-color: #d97706;
  background: linear-gradient(135deg, rgba(254, 243, 199, 0.95), rgba(255, 255, 255, 0.98));
  box-shadow: 0 3px 12px rgba(245, 158, 11, 0.2);
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-opt-card.is-recommended {
  border-color: #fbbf24;
  background: linear-gradient(135deg, rgba(217, 119, 6, 0.34), rgba(15, 23, 42, 0.85));
}
.dsh-it-opt-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.dsh-it-opt-label {
  font-size: 12px;
  font-weight: 700;
  color: var(--it-text-primary);
  line-height: 1.35;
}
.dsh-it-opt-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.dsh-it-opt-rec {
  font-size: 9.5px;
  font-weight: 800;
  padding: 1.5px 6px;
  border-radius: 999px;
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fffbeb;
}
.dsh-it-opt-effect {
  font-size: 9.5px;
  font-weight: 600;
  padding: 1.5px 6px;
  border-radius: 999px;
  background: rgba(148, 163, 184, 0.18);
  color: var(--it-text-secondary);
}
.dsh-it-opt-summary {
  font-size: 11px;
  line-height: 1.45;
  color: var(--it-text-secondary);
}
.dsh-it-decision-aux {
  padding-top: 6px;
  border-top: 1px dashed rgba(217, 119, 6, 0.28);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Parent Pending-Decision Aggregation Card */
.dsh-it-pending-children-card {
  padding: 11px 12px;
  border-radius: 12px;
  background: linear-gradient(180deg, rgba(254, 249, 195, 0.72), rgba(255, 251, 235, 0.94));
  border: 1.4px solid rgba(217, 119, 6, 0.45);
  box-shadow: 0 4px 14px rgba(217, 119, 6, 0.1);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-pending-children-card {
  background: linear-gradient(180deg, rgba(146, 64, 14, 0.24), rgba(30, 41, 59, 0.62));
  border-color: rgba(251, 191, 36, 0.44);
}
.dsh-it-pending-children-title {
  font-size: 11.5px;
  font-weight: 800;
  color: #92400e;
  line-height: 1.4;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-pending-children-title {
  color: #fde68a;
}
.dsh-it-pending-children-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh-it-pending-child-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid rgba(217, 119, 6, 0.26);
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-pending-child-row {
  background: rgba(15, 23, 42, 0.72);
  border-color: rgba(251, 191, 36, 0.24);
}
.dsh-it-pending-child-info {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-it-pending-child-name {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--it-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.dsh-it-pending-child-q {
  font-size: 10.5px;
  color: var(--it-text-secondary);
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.dsh-it-pending-child-jump {
  appearance: none;
  flex-shrink: 0;
  border: 1px solid rgba(217, 119, 6, 0.5);
  background: linear-gradient(135deg, #f59e0b, #d97706);
  color: #fffbeb;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 700;
  padding: 4px 8px;
  border-radius: 7px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-it-pending-child-jump:hover { filter: brightness(1.06); }

/* Approved-but-still-running Banner */
.dsh-it-approved-running {
  padding: 9px 11px;
  border-radius: 10px;
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.12), rgba(56, 189, 248, 0.1));
  border: 1.2px solid rgba(13, 148, 136, 0.44);
  font-size: 11.5px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-approved-running {
  background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(56, 189, 248, 0.12));
  border-color: rgba(45, 212, 191, 0.48);
}
.dsh-it-approved-running-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 800;
  color: #0f766e;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-approved-running-head {
  color: #5eead4;
}
.dsh-it-approved-running-time {
  font-size: 10px;
  font-weight: 500;
  color: var(--it-text-muted);
}

.dsh-it-quote {
  padding: 7px 10px;
  border-radius: 9px;
  background: var(--it-quote-bg);
  border-left: 3px solid var(--it-quote-border);
  font-size: 11.5px;
  line-height: 1.48;
}
.dsh-it-quote-label {
  display: block;
  font-size: 10px;
  font-weight: 600;
  color: var(--it-accent-gold);
  margin-bottom: 2px;
}
.dsh-it-quote-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 3px;
}
.dsh-it-quote-head .dsh-it-quote-label {
  margin-bottom: 0;
}
.dsh-it-quote-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-quote-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding-top: 4px;
  border-top: 1px dashed rgba(180, 134, 52, 0.22);
}
.dsh-it-quote-row:first-child {
  padding-top: 0;
  border-top: none;
}
.dsh-it-quote-text {
  flex: 1;
  min-width: 0;
  word-break: break-word;
}
.dsh-it-jump-link {
  appearance: none;
  border: 1px solid rgba(180, 134, 52, 0.34);
  background: rgba(255, 250, 238, 0.72);
  color: #8c5a11;
  font-family: inherit;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.25;
  padding: 2px 6.5px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
  white-space: nowrap;
  transition: border-color 0.14s ease, background 0.14s ease, color 0.14s ease;
}
.dsh-it-jump-link:hover {
  border-color: var(--it-accent-gold);
  background: var(--it-accent-gold-soft);
  color: #5c3705;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-jump-link {
  background: rgba(232, 199, 122, 0.12);
  border-color: rgba(232, 199, 122, 0.34);
  color: #f3d78e;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-jump-link:hover {
  background: rgba(232, 199, 122, 0.24);
  border-color: rgba(232, 199, 122, 0.62);
  color: #fff6dc;
}
.dsh-it-inline-link {
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  margin: 0;
  font: inherit;
  color: #9a6312;
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
  cursor: pointer;
}
.dsh-it-inline-link:hover {
  color: #6b4104;
  text-decoration-style: solid;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-inline-link {
  color: #f3d78e;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-inline-link:hover {
  color: #fff6dc;
}
@keyframes dshItJumpFlash {
  0% {
    box-shadow: 0 0 0 0 rgba(217, 119, 6, 0.68), 0 0 18px rgba(245, 158, 11, 0.42);
    outline: 2px solid rgba(217, 119, 6, 0.92);
    outline-offset: 2px;
  }
  45% {
    box-shadow: 0 0 0 5px rgba(245, 158, 11, 0.28), 0 0 22px rgba(245, 158, 11, 0.3);
    outline: 2px solid rgba(245, 158, 11, 0.85);
    outline-offset: 3px;
  }
  100% {
    box-shadow: 0 0 0 0 rgba(245, 158, 11, 0);
    outline: 2px solid rgba(245, 158, 11, 0);
    outline-offset: 4px;
  }
}
.dsh-it-jump-highlight {
  border-radius: 10px;
  animation: dshItJumpFlash 2.4s cubic-bezier(0.22, 1, 0.36, 1) 1;
}
.dsh-it-history-box {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--it-chrome-border);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-history-title {
  font-size: 10px;
  font-weight: 700;
  color: var(--it-text-secondary);
}
.dsh-it-history-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 10.5px;
  line-height: 1.35;
}
.dsh-it-history-left {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.dsh-it-history-time {
  font-size: 9.5px;
  color: var(--it-text-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.dsh-it-history-desc {
  color: var(--it-text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-history-webui {
  font-size: 9.5px;
  color: var(--it-text-muted);
  padding: 1px 5px;
  border-radius: 5px;
  border: 1px dashed var(--it-chrome-border);
  flex-shrink: 0;
}

.dsh-it-corr-box {
  padding: 8px 10px;
  border-radius: 9px;
  background: rgba(192, 132, 252, 0.11);
  border: 1px solid rgba(192, 132, 252, 0.32);
  font-size: 11px;
  line-height: 1.48;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.dsh-it-corr-old { text-decoration: line-through; color: var(--it-text-muted); }
.dsh-it-corr-new { color: var(--it-text-primary); font-weight: 600; }

.dsh-it-causal {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-causal-chip {
  appearance: none;
  border: 1px solid var(--it-drawer-card-border);
  background: var(--it-drawer-card);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 10.5px;
  padding: 3.5px 7px;
  border-radius: 8px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.dsh-it-causal-chip:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}
.dsh-it-cross-ws-tag {
  color: var(--it-text-muted);
  font-weight: 500;
  font-size: 9.5px;
}

.dsh-it-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.dsh-it-action-label {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--it-text-muted);
}
.dsh-it-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.dsh-it-act-btn {
  appearance: none;
  flex: 1;
  min-width: 92px;
  padding: 7px 9px;
  border-radius: 9px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  color: var(--it-text-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  transition: all 0.16s ease;
  white-space: nowrap;
}
.dsh-it-act-btn:hover:not(:disabled) {
  transform: translateY(-1px);
  border-color: var(--it-accent-gold);
}
.dsh-it-act-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.dsh-it-act-btn.primary-amber {
  background: linear-gradient(135deg, #f59e0b, #d97706);
  border-color: #fbbf24;
  color: #fffbeb;
  box-shadow: 0 3px 12px rgba(245, 158, 11, 0.32);
}
.dsh-it-act-btn.secondary-solid {
  background: rgba(42, 123, 176, 0.13);
  border-color: rgba(56, 189, 248, 0.44);
  color: #0e5a8a;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-act-btn.secondary-solid {
  color: #7dd3fc;
}
.dsh-it-act-btn.soft-ghost {
  background: var(--it-drawer-card);
  border-style: dashed;
  color: var(--it-text-secondary);
}
.dsh-it-act-btn.cat-btn {
  flex: 1 1 100%;
  background: var(--it-accent-gold-soft);
  border-color: rgba(201, 154, 68, 0.42);
  color: var(--it-accent-gold);
}

.dsh-it-cat-report {
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--it-accent-gold-soft);
  border: 1px solid rgba(201, 154, 68, 0.38);
  font-size: 11px;
  line-height: 1.5;
}

.dsh-it-conflict {
  padding: 9px 10px;
  border-radius: 10px;
  background: rgba(245, 158, 11, 0.15);
  border: 1px solid rgba(245, 158, 11, 0.55);
  color: var(--it-text-primary);
  font-size: 11.5px;
  line-height: 1.48;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Lightweight Structure & Relation Editor */
.dsh-it-struct-edit {
  border: 1px solid var(--it-drawer-card-border);
  background: var(--it-drawer-card);
  border-radius: 10px;
  padding: 7px 10px;
}
.dsh-it-struct-edit summary {
  list-style: none;
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 700;
  color: var(--it-text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  user-select: none;
}
.dsh-it-struct-edit summary::-webkit-details-marker { display: none; }
.dsh-it-struct-body {
  margin-top: 9px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-it-struct-divider {
  height: 1px;
  background: var(--it-chrome-border);
  margin: 2px 0;
}
.dsh-it-rel-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-rel-tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10.5px;
  padding: 2.5px 7px;
  border-radius: 999px;
  border: 1px solid var(--it-pill-border);
  background: var(--it-input-bg);
  color: var(--it-text-primary);
}
.dsh-it-rel-tag.is-rel {
  border-color: var(--it-edge-relates);
}
.dsh-it-rel-tag.is-dep {
  border-color: rgba(217, 119, 6, 0.45);
}
.dsh-it-rel-tag-rm {
  appearance: none;
  border: none;
  background: transparent;
  color: var(--it-text-muted);
  cursor: pointer;
  padding: 0 1px;
  font-size: 12px;
  line-height: 1;
}
.dsh-it-rel-tag-rm:hover {
  color: #dc2626;
}
.dsh-it-wrap-peers {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  max-height: 76px;
  overflow-y: auto;
}
.dsh-it-wrap-peer {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10.5px;
  padding: 2px 6px;
  border-radius: 999px;
  border: 1px solid var(--it-pill-border);
  background: var(--it-input-bg);
  cursor: pointer;
}

.dsh-it-backstage {
  margin-top: 2px;
  border-top: 1px solid var(--it-chrome-border);
  padding-top: 7px;
}
.dsh-it-backstage summary {
  list-style: none;
  cursor: pointer;
  font-size: 10.5px;
  color: var(--it-text-muted);
  display: flex;
  align-items: center;
  gap: 5px;
  user-select: none;
}
.dsh-it-backstage summary::-webkit-details-marker { display: none; }
.dsh-it-backstage-body {
  margin-top: 7px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dsh-it-backstage-grid {
  padding: 7px 9px;
  border-radius: 8px;
  background: var(--it-drawer-card);
  border: 1px solid var(--it-drawer-card-border);
  font-family: var(--it-font-mono);
  font-size: 10px;
  line-height: 1.6;
  color: var(--it-text-secondary);
  word-break: break-all;
}

/* Modal / Inline Composer */
.dsh-it-modal-backdrop {
  position: absolute;
  inset: 0;
  z-index: 50;
  background: var(--it-backdrop);
  display: grid;
  place-items: center;
  padding: 14px;
}
.dsh-it-modal {
  width: min(360px, 100%);
  max-height: 90%;
  overflow-y: auto;
  border-radius: 14px;
  background: var(--it-drawer-bg);
  border: 1px solid var(--it-drawer-border);
  box-shadow: var(--it-tooltip-shadow);
  padding: 13px 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.dsh-it-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  color: var(--it-text-secondary);
}
.dsh-it-input, .dsh-it-textarea, .dsh-it-select {
  width: 100%;
  border: 1px solid var(--it-pill-border);
  background: var(--it-input-bg);
  color: var(--it-text-primary);
  border-radius: 8px;
  padding: 6px 8px;
  font-family: inherit;
  font-size: 12px;
  outline: none;
}
.dsh-it-input:focus, .dsh-it-textarea:focus, .dsh-it-select:focus {
  border-color: var(--it-accent-gold);
}
.dsh-it-dep-checks {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  max-height: 88px;
  overflow-y: auto;
}
.dsh-it-dep-check {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  padding: 3px 7px;
  border-radius: 999px;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  cursor: pointer;
}

/* Empty State */
.dsh-it-empty {
  position: absolute;
  left: 50%;
  top: 44%;
  transform: translate(-50%, -50%);
  z-index: 10;
  width: min(320px, calc(100% - 28px));
  padding: 20px 18px;
  border-radius: 16px;
  background: var(--it-drawer-bg);
  border: 1px dashed var(--it-drawer-border);
  box-shadow: var(--it-tooltip-shadow);
  text-align: center;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-it-empty h4 { margin: 0; font-size: 14px; color: var(--it-text-primary); }
.dsh-it-empty p { margin: 0; font-size: 11.5px; line-height: 1.55; color: var(--it-text-secondary); }

.dsh-it-void-reset-hint {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 9;
  pointer-events: none;
  user-select: none;
  padding: 7px 15px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.02em;
  color: var(--it-text-secondary);
  background: var(--it-drawer-bg);
  border: 1px dashed var(--it-drawer-border);
  box-shadow: var(--it-tooltip-shadow);
  opacity: 0.88;
  white-space: nowrap;
}

/* Footer Legend (Clean Boss Lens — No rev noise) */
.dsh-it-footer {
  position: relative;
  z-index: 15;
  height: 30px;
  padding: 0 11px;
  border-top: 1px solid var(--it-chrome-border);
  background: var(--it-chrome-bg);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  color: var(--it-text-muted);
  flex-shrink: 0;
}
.dsh-it-legend {
  display: flex;
  align-items: center;
  gap: 9px;
}
.dsh-it-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
}
.dsh-it-leg-line { display: inline-block; width: 14px; height: 2px; background: var(--it-edge-owner); border-radius: 2px; }
.dsh-it-leg-dash { display: inline-block; width: 14px; height: 0; border-top: 2px dashed var(--it-edge-dep-locked); }
.dsh-it-leg-rel { display: inline-block; width: 14px; height: 0; border-top: 2px dashed var(--it-edge-relates); }
.dsh-it-leg-cloud { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 1.3px dashed var(--it-open-border); }
.dsh-it-gesture-hint {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Rule Root Composer Presets & Archive Drawer Items */
.dsh-it-rule-preset-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-rule-preset-btn {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-pill-bg);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 10.5px;
  padding: 3px 8px;
  border-radius: 999px;
  cursor: pointer;
}
.dsh-it-rule-preset-btn:hover {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
}
.dsh-it-archive-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-it-archive-row {
  appearance: none;
  width: 100%;
  border: 1px solid var(--it-drawer-card-border);
  background: var(--it-drawer-card);
  color: var(--it-text-primary);
  font-family: inherit;
  font-size: 11px;
  text-align: left;
  padding: 6px 8px;
  border-radius: 8px;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  transition: background 0.14s ease, border-color 0.14s ease;
}
.dsh-it-archive-row:hover {
  border-color: var(--it-accent-gold);
  background: var(--it-accent-gold-soft);
}
.dsh-it-archive-row-title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-it-archive-row-sub {
  font-size: 10px;
  color: var(--it-text-muted);
  flex-shrink: 0;
}

/* Accepted Reference Chips & Completion Summary inside Detail Drawer */
.dsh-it-accepted-refs {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-accepted-refs-label {
  font-size: 10px;
  font-weight: 700;
  color: #166e50;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-accepted-refs-label {
  color: #6ee7b7;
}
.dsh-it-accepted-ref-list {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-accepted-ref-chip {
  appearance: none;
  border: 1px solid rgba(16, 185, 129, 0.42);
  background: rgba(16, 185, 129, 0.11);
  color: #145c43;
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 600;
  padding: 4px 8px;
  border-radius: 999px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  transition: transform 0.14s ease, border-color 0.14s ease, background 0.14s ease;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-accepted-ref-chip {
  background: rgba(16, 185, 129, 0.16);
  color: #a7f3d0;
  border-color: rgba(52, 211, 153, 0.45);
}
.dsh-it-accepted-ref-chip:hover {
  transform: translateY(-1px);
  border-color: #10b981;
  background: rgba(16, 185, 129, 0.2);
}
.dsh-it-completed-box {
  padding: 8px 10px;
  border-radius: 9px;
  background: rgba(16, 185, 129, 0.1);
  border: 1px solid rgba(16, 185, 129, 0.34);
  font-size: 11px;
  line-height: 1.5;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-it-completed-box-label {
  font-size: 10px;
  font-weight: 700;
  color: #166e50;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-completed-box-label {
  color: #6ee7b7;
}
.dsh-it-completed-evidence {
  font-family: var(--it-font-mono);
  font-size: 10px;
  color: var(--it-text-secondary);
  word-break: break-all;
}

/* Toast */
.dsh-it-toast {
  position: absolute;
  left: 50%;
  top: 86px;
  transform: translateX(-50%);
  z-index: 65;
  padding: 6px 12px;
  border-radius: 999px;
  background: var(--it-tooltip-bg);
  border: 1px solid var(--it-accent-gold);
  box-shadow: var(--it-tooltip-shadow);
  color: var(--it-text-primary);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  pointer-events: none;
}

@keyframes dshItDrawerSlideIn {
  from { opacity: 0; transform: translateX(18px); }
  to { opacity: 1; transform: translateX(0); }
}
@keyframes dshItDashFlow { from { stroke-dashoffset: 22; } to { stroke-dashoffset: 0; } }
@keyframes dshItSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
@keyframes dshItRadarPulse { 0% { transform: scale(1); opacity: 0.82; } 100% { transform: scale(1.62); opacity: 0; } }
@keyframes dshItBreatheBlue { 0%, 100% { transform: scale(1); opacity: 0.96; } 50% { transform: scale(1.28); opacity: 0.48; } }
@keyframes dshItBreatheViolet { 0%, 100% { transform: scale(1); opacity: 0.35; } 50% { transform: scale(1.16); opacity: 0.78; } }
@keyframes dshItBounce { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-2.5px); } }
@keyframes dshItCtaFloat { 0%, 100% { transform: translateX(50%) translateY(0); } 50% { transform: translateX(50%) translateY(-2.5px); } }
@keyframes dshItCatSweep { 0% { transform: scale(0.75) rotate(0deg); opacity: 1; } 70% { transform: scale(1.45) rotate(180deg); opacity: 0.85; } 100% { transform: scale(1.85) rotate(240deg); opacity: 0; } }
@keyframes dshItUnlockWave { 0% { transform: scale(0.8); opacity: 0.95; } 100% { transform: scale(2.15); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .dsh-it-running-orbit, .dsh-it-mini-spin, .dsh-it-drawer-icon.is-live-running::after, .dsh-it-live-dot, .dsh-it-pulse-ring, .dsh-it-violet-pulse, .dsh-it-edge-dep {
    animation: none !important;
  }
}

/* ======================================================================
   FEDERATED GLOBAL INTENT TREE & EMBEDDED GUILD HUB DRAWER
   (Zero backdrop-filter, zero idle animations)
   ====================================================================== */
.dsh-it-breadcrumb {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  font-size: 13px;
  font-weight: 700;
  line-height: 1.25;
}
.dsh-it-crumb-btn {
  appearance: none;
  border: none;
  background: transparent;
  padding: 0;
  margin: 0;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  color: var(--it-accent-gold);
  cursor: pointer;
  white-space: nowrap;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.dsh-it-crumb-btn:hover {
  text-decoration: underline;
  color: var(--it-text-primary);
}
.dsh-it-crumb-sep {
  color: var(--it-text-muted);
  font-weight: 500;
  flex-shrink: 0;
}
.dsh-it-crumb-cur {
  color: var(--it-text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-it-fallback-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(217, 119, 6, 0.34);
  color: #b45309;
  white-space: nowrap;
}
.dsh-it-root[data-it-theme="starlight"] .dsh-it-fallback-pill {
  color: #fbbf24;
  border-color: rgba(251, 191, 36, 0.36);
}

/* Global & Workspace Trunk Nodes */
.dsh-it-node.is-global-root .dsh-it-medallion {
  background: linear-gradient(145deg, #c79338, #8c6018);
  border-color: #f3d58d;
  color: #fffcf4;
  box-shadow: 0 5px 16px rgba(176, 128, 48, 0.32);
}
.dsh-it-node.is-workspace-root .dsh-it-medallion {
  background: linear-gradient(145deg, #1b7e76, #135450);
  border-color: #6bd3c8;
  color: #f2fffd;
  box-shadow: 0 4px 14px rgba(13, 148, 136, 0.28);
}
.dsh-it-node.is-workspace-root[data-ws-quiet="true"] .dsh-it-medallion {
  background: var(--it-debt-fill);
  border-color: var(--it-debt-rim);
  color: var(--it-debt-icon);
  box-shadow: 0 2px 8px rgba(64, 48, 26, 0.08);
}
.dsh-it-node.is-workspace-root[data-ws-has-decision="true"] .dsh-it-medallion {
  border-color: #f59e0b;
  box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.22), 0 4px 14px rgba(217, 119, 6, 0.28);
}
.dsh-it-ws-ring {
  position: absolute;
  inset: -6px;
  border-radius: 50%;
  border: 1.5px dashed rgba(13, 148, 136, 0.45);
  pointer-events: none;
}
.dsh-it-node.is-global-root .dsh-it-ws-ring {
  border-color: rgba(196, 148, 64, 0.62);
}
.dsh-it-node.is-workspace-root[data-ws-quiet="true"] .dsh-it-ws-ring {
  border-color: var(--it-debt-rim);
  opacity: 0.65;
}
.dsh-it-ws-badge {
  position: absolute;
  top: -10px;
  left: 50%;
  transform: translateX(-50%);
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 9px;
  font-weight: 700;
  white-space: nowrap;
  background: var(--it-label-bg);
  border: 1px solid var(--it-label-border);
  color: var(--it-text-secondary);
  pointer-events: none;
  z-index: 4;
}
.dsh-it-node.is-global-root .dsh-it-ws-badge {
  color: var(--it-accent-gold);
  border-color: rgba(196, 148, 64, 0.5);
}
.dsh-it-ws-capsule-pill {
  max-width: 158px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-it-edge-path.is-cross-ws {
  stroke-width: 2.2;
  opacity: 0.92;
}

/* Embedded Lightweight Guild Hub Drawer (Zero backdrop-filter) */
.dsh-it-hub-btn-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: #f59e0b;
  color: #fffbeb;
  font-size: 9.5px;
  font-weight: 800;
  line-height: 1;
}

.dsh-it-hub-drawer {
  position: absolute;
  top: 10px;
  right: 10px;
  bottom: 10px;
  width: min(376px, calc(100% - 20px));
  z-index: 46;
  border-radius: 14px;
  background: var(--it-drawer-bg);
  border: 1px solid var(--it-drawer-border);
  box-shadow: var(--it-drawer-shadow);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  animation: dshItDrawerSlideIn 0.18s ease-out;
}
.dsh-it-hub-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 13px 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.dsh-it-hub-capture {
  display: flex;
  gap: 6px;
  align-items: center;
}
.dsh-it-hub-sinks {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dsh-it-hub-sink-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  background: var(--it-drawer-card);
  border: 1px solid var(--it-drawer-card-border);
  color: var(--it-text-secondary);
}
.dsh-it-hub-sink-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #10b981;
}
.dsh-it-hub-section-title {
  font-size: 11px;
  font-weight: 700;
  color: var(--it-text-secondary);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.dsh-it-hub-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.dsh-it-hub-card {
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--it-drawer-card);
  border: 1px solid var(--it-drawer-card-border);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.dsh-it-hub-card-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--it-text-primary);
  line-height: 1.35;
}
.dsh-it-hub-card-sub {
  font-size: 10.5px;
  color: var(--it-text-muted);
  line-height: 1.4;
}
.dsh-it-hub-route-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
}
.dsh-it-hub-route-btn {
  appearance: none;
  border: 1px solid var(--it-pill-border);
  background: var(--it-input-bg);
  color: var(--it-text-secondary);
  font-family: inherit;
  font-size: 10px;
  font-weight: 600;
  padding: 3px 7px;
  border-radius: 6px;
  cursor: pointer;
}
.dsh-it-hub-route-btn:hover:not(:disabled) {
  border-color: var(--it-accent-gold);
  color: var(--it-text-primary);
  background: var(--it-accent-gold-soft);
}
.dsh-it-hub-route-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.dsh-it-hub-notice {
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--it-drawer-card);
  border: 1px solid var(--it-drawer-card-border);
  color: var(--it-text-secondary);
  font-size: 11.5px;
  line-height: 1.5;
}
.dsh-it-ws-stat-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}
.dsh-it-ws-stat-cell {
  padding: 7px 8px;
  border-radius: 9px;
  background: var(--it-drawer-card);
  border: 1px solid var(--it-drawer-card-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.dsh-it-ws-stat-num {
  font-size: 15px;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  color: var(--it-text-primary);
}
.dsh-it-ws-stat-lbl {
  font-size: 10px;
  color: var(--it-text-muted);
}
`

    /* ======================================================================
       DIFFERENTIATED SKILL-TREE SVG GLYPHS (Pure React createElement)
       ====================================================================== */
    function Glyph({ name, size = 20 }) {
      const common = {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.95,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }
      // 6 Status-Differentiated Skill-Tree Glyphs
      if (name === 'statusDecision' || name === 'scaleDecision') {
        return h('svg', common,
          h('path', { d: 'M12 3.5v17M5.5 7.5h13' }),
          h('path', { d: 'M7 7.5l-2.6 5.2a2.8 2.8 0 0 0 5.2 0L7 7.5zM17 7.5l-2.6 5.2a2.8 2.8 0 0 0 5.2 0L17 7.5z' }),
          h('path', { d: 'M9 20.5h6' }),
        )
      }
      if (name === 'statusRunning') {
        return h('svg', common,
          h('path', { d: 'M5 12h11' }),
          h('path', { d: 'M12 6l6 6-6 6' }),
          h('path', { d: 'M6 7.5l4.5 4.5L6 16.5' }),
        )
      }
      if (name === 'statusAccepted') {
        return h('svg', common,
          h('path', { d: 'M5.5 12.6l4.3 4.4L18.8 7.5', strokeWidth: 2.3 }),
          h('path', { d: 'M12 2.8v2.2M19.8 12h-2M4.2 12h2M18 18.2l-1.5-1.5', strokeWidth: 1.6 }),
        )
      }
      if (name === 'statusBlocked') {
        return h('svg', common,
          h('rect', { x: 5.5, y: 11, width: 13, height: 9.5, rx: 2.2 }),
          h('path', { d: 'M8.5 11V7.8a3.5 3.5 0 0 1 7 0V11' }),
          h('circle', { cx: 12, cy: 15.6, r: 1.2, fill: 'currentColor', stroke: 'none' }),
        )
      }
      if (name === 'statusCorrection') {
        return h('svg', common,
          h('path', { d: 'M13.5 2.8L6.2 13h5.3l-1 8.2L17.8 11h-5.3l1-8.2z' }),
        )
      }
      if (name === 'statusDebt') {
        return h('svg', common,
          h('path', { d: 'M7 4h10M7 20h10' }),
          h('path', { d: 'M8 4v3.2c0 1.8 1.6 3.5 4 4.8 2.4-1.3 4-3 4-4.8V4' }),
          h('path', { d: 'M8 20v-3.2c0-1.8 1.6-3.5 4-4.8 2.4 1.3 4 3 4 4.8V20' }),
        )
      }
      if (name === 'statusOpen' || name === 'iceFire') {
        return h('svg', common,
          h('path', { d: 'M12 3.5c1.8 2.5 3.6 4.5 3.6 7.2a3.6 3.6 0 0 1-7.2 0c0-1.4.6-2.7 1.5-3.7' }),
          h('path', { d: 'M5.5 17.5h13M8.5 20.5l3.5-2.8 3.5 2.8' }),
        )
      }
      if (name === 'globalCompass') {
        return h('svg', common,
          h('circle', { cx: 12, cy: 12, r: 8.5 }),
          h('polygon', { points: '12,6.2 14.3,12 12,17.8 9.7,12', fill: 'currentColor', stroke: 'none' }),
          h('path', { d: 'M3.8 12h2.2M18 12h2.2' }),
        )
      }
      if (name === 'workspaceFolder') {
        return h('svg', common,
          h('path', { d: 'M3.5 7.5a2 2 0 0 1 2-2h4.2l2 2.2h6.8a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.5z' }),
          h('path', { d: 'M8 13.5h8' }),
        )
      }
      if (name === 'archiveCheck') {
        return h('svg', common,
          h('rect', { x: 3.5, y: 4.5, width: 17, height: 4.5, rx: 1.4 }),
          h('path', { d: 'M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9' }),
          h('path', { d: 'M9 14.3l2.1 2.1 4.1-4.1', strokeWidth: 2.1 }),
        )
      }
      if (name === 'archiveVault') {
        return h('svg', common,
          h('rect', { x: 3.5, y: 4.5, width: 17, height: 4.5, rx: 1.4 }),
          h('path', { d: 'M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9' }),
          h('path', { d: 'M9.5 13.5h5' }),
        )
      }
      if (name === 'searchMini') {
        return h('svg', { ...common, width: size, height: size, strokeWidth: 2 },
          h('circle', { cx: 10.5, cy: 10.5, r: 6.2 }),
          h('path', { d: 'M15.4 15.4L20 20' }),
        )
      }
      // Preserved custom domain icons
      if (name === 'bellCrown') {
        return h('svg', common,
          h('path', { d: 'M12 3a1.5 1.5 0 0 1 1.5 1.5V5c3.2.7 5.5 3.4 5.5 6.8V16l1.5 2H3.5L5 16v-4.2C5 8.4 7.3 5.7 10.5 5v-.5A1.5 1.5 0 0 1 12 3z' }),
          h('path', { d: 'M9.5 18a2.5 2.5 0 0 0 5 0' }),
        )
      }
      if (name === 'snowflake') {
        return h('svg', common,
          h('path', { d: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9' }),
          h('path', { d: 'M9.5 5.5L12 8l2.5-2.5M9.5 18.5L12 16l2.5 2.5' }),
        )
      }
      if (name === 'cards') {
        return h('svg', common,
          h('rect', { x: 4, y: 6, width: 11, height: 14, rx: 2 }),
          h('path', { d: 'M9 6V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3' }),
        )
      }
      if (name === 'thermoWave') {
        return h('svg', common,
          h('path', { d: 'M14 14.76V5a2 2 0 0 0-4 0v9.76a4 4 0 1 0 4 0z' }),
          h('path', { d: 'M12 17a1 1 0 1 0 0-2 1 1 0 0 0 0 2z' }),
          h('path', { d: 'M18 7h2M18 11h3' }),
        )
      }
      if (name === 'shovel') {
        return h('svg', common,
          h('path', { d: 'M15 4l5 5-2 2-5-5 2-2z' }),
          h('path', { d: 'M13 11l-4 4' }),
          h('path', { d: 'M4.5 19.5c1.5 1.5 4.2 1.2 6.2-.8l1.3-1.3-5.4-5.4-1.3 1.3c-2 2-2.3 4.7-.8 6.2z' }),
        )
      }
      if (name === 'shieldVerify') {
        return h('svg', common,
          h('path', { d: 'M12 3l7 3v5.5c0 4.6-3 8.1-7 9.5-4-1.4-7-4.9-7-9.5V6l7-3z' }),
          h('path', { d: 'M9.2 12.2l1.9 1.9 3.8-4.1' }),
        )
      }
      if (name === 'poleVault') {
        return h('svg', common,
          h('circle', { cx: 15, cy: 6, r: 2 }),
          h('path', { d: 'M4 19L19 7' }),
          h('path', { d: 'M11 11l3 2 2 5M11 11l-3 3' }),
        )
      }
      if (name === 'ashSpark') {
        return h('svg', common,
          h('path', { d: 'M12 3c2.5 3.2 5 5.4 5 9a5 5 0 0 1-10 0c0-2.1 1-3.8 2.2-5.2.3 1.4 1.3 2.2 2.3 2.2.8 0 1.4-.7 1.4-1.6 0-1.5-.9-3-.9-4.4z' }),
        )
      }
      if (name === 'musicNote') {
        return h('svg', common,
          h('path', { d: 'M9 18V6l10-2v12' }),
          h('circle', { cx: 6.5, cy: 18, r: 2.5 }),
          h('circle', { cx: 16.5, cy: 16, r: 2.5 }),
        )
      }
      if (name === 'roadArch') {
        return h('svg', common,
          h('path', { d: 'M4 20c3-5 4-9 5-15M20 20c-3-5-4-9-5-15' }),
          h('path', { d: 'M12 6v3M12 12v3M12 18v2' }),
        )
      }
      if (name === 'lockMini') {
        return h('svg', { ...common, width: 10, height: 10, strokeWidth: 2.6 },
          h('rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }),
          h('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }),
        )
      }
      if (name === 'checkMini') {
        return h('svg', { ...common, width: 10, height: 10, strokeWidth: 3 },
          h('path', { d: 'M5 12.5l4.5 4.5L19 7.5' }),
        )
      }
      if (name === 'pawMini') {
        return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'currentColor' },
          h('circle', { cx: 7.5, cy: 9.5, r: 1.9 }),
          h('circle', { cx: 12, cy: 7.5, r: 2 }),
          h('circle', { cx: 16.5, cy: 9.5, r: 1.9 }),
          h('path', { d: 'M12 12c-3 0-5.2 2.2-5.2 4.6 0 1.4 1.1 2.4 2.6 2.4 1.1 0 1.8-.4 2.6-.4s1.5.4 2.6.4c1.5 0 2.6-1 2.6-2.4 0-2.4-2.2-4.6-5.2-4.6z' }),
        )
      }
      return h('svg', common,
        h('path', { d: 'M12 3l2.2 5.4L20 10l-4.5 3.7L17 20l-5-3.2L7 20l1.5-6.3L4 10l5.8-1.6L12 3z' }),
      )
    }

    function IntentTreeNavIcon({ size = 16 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.8,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      },
        h('circle', { cx: 12, cy: 4.5, r: 2.2 }),
        h('circle', { cx: 6, cy: 12, r: 2 }),
        h('circle', { cx: 18, cy: 12, r: 2 }),
        h('circle', { cx: 12, cy: 19.5, r: 2.1 }),
        h('path', { d: 'M10.6 6.2L7.3 10.3' }),
        h('path', { d: 'M13.4 6.2L16.7 10.3' }),
        h('path', { d: 'M7.3 13.7L10.6 17.8' }),
        h('path', { d: 'M16.7 13.7L13.4 17.8', strokeDasharray: '2 2' }),
      )
    }

    /* ======================================================================
       COMPACT 2D WALL-FREE FOREST LAYOUT ENGINE (LR Mindmap + TB Classic)
       Zero cluster boxes, zero 3-band walls, unified active+debt flow,
       anchored open ideas grow beside their nodes, compact 2D wrapping
       ====================================================================== */
    const LAYOUT_DIRECTION_STORAGE_KEY = 'dsh-it:layout-direction'
    const DEFAULT_LAYOUT_DIRECTION = 'tb'

    function normalizeLayoutDirection(dir, fallback = DEFAULT_LAYOUT_DIRECTION) {
      if (dir === 'lr' || dir === 'LR') return 'lr'
      if (dir === 'tb' || dir === 'TB') return 'tb'
      return fallback === 'tb' ? 'tb' : 'lr'
    }

    function readSavedLayoutDirection() {
      if (typeof localStorage === 'undefined') return DEFAULT_LAYOUT_DIRECTION
      try {
        const raw = localStorage.getItem(LAYOUT_DIRECTION_STORAGE_KEY)
        if (!raw) return DEFAULT_LAYOUT_DIRECTION
        if (raw === 'lr' || raw === 'tb') return raw
        const parsed = JSON.parse(raw)
        return normalizeLayoutDirection(parsed, DEFAULT_LAYOUT_DIRECTION)
      } catch {
        return DEFAULT_LAYOUT_DIRECTION
      }
    }

    function writeSavedLayoutDirection(dir) {
      if (typeof localStorage === 'undefined') return
      try {
        localStorage.setItem(LAYOUT_DIRECTION_STORAGE_KEY, normalizeLayoutDirection(dir))
      } catch {}
    }

    const LAYOUT_CONST = {
      // TB (Top-to-Bottom) constants — preserved intact for legacy compatibility
      NODE_SLOT_W: 90,
      SIBLING_GAP: 8,
      LEVEL_GAP_Y: 148,
      CLUSTER_GAP: 26,
      ROW_GAP: 88,
      TARGET_ROW_W: 860,
      NODE_TOP_EXTENT: 36,
      NODE_BOTTOM_EXTENT: 56,
      OPEN_SAT_GAP_X: 14,
      OPEN_SAT_W: 136,
      OPEN_SAT_STEP_Y: 48,
      OPEN_SLOT_W: 144,
      OPEN_ROW_Y: 56,
      OPEN_GAP_Y: 72,
      WORLD_PAD: 44,

      // LR (Left-to-Right Mindmap) constants — clean horizontal flow + vertical breathing room
      LR_NODE_SLOT_W: 112,
      LR_NODE_SLOT_H: 108,
      LR_LEVEL_GAP_X: 172,
      LR_SIBLING_GAP_Y: 14,
      LR_TREE_GAP_Y: 34,
      LR_COL_GAP_X: 68,
      LR_TARGET_COL_H: 1020,
      LR_NODE_TOP_EXTENT: 40,
      LR_NODE_BOTTOM_EXTENT: 68,
      LR_OPEN_SAT_GAP_X: 26,
      LR_OPEN_SAT_W: 156,
      LR_OPEN_SAT_STEP_Y: 42,
      LR_OPEN_SLOT_W: 174,
      LR_OPEN_ROW_Y: 48,
      LR_OPEN_GAP_Y: 56,
    }

    function orderSiblingsByDeps(childIds, byId) {
      if (childIds.length <= 1) return childIds.slice()
      const siblingSet = new Set(childIds)
      const inDegree = new Map()
      const adj = new Map()
      for (const id of childIds) {
        inDegree.set(id, 0)
        adj.set(id, [])
      }
      for (const id of childIds) {
        const node = byId.get(id)
        for (const depId of node?.dependsOn ?? []) {
          if (siblingSet.has(depId) && depId !== id) {
            adj.get(depId).push(id)
            inDegree.set(id, (inDegree.get(id) || 0) + 1)
          }
        }
      }
      const orderIndex = new Map(childIds.map((id, idx) => [id, idx]))
      const ready = childIds.filter(id => inDegree.get(id) === 0)
      const out = []
      while (ready.length > 0) {
        ready.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0))
        const cur = ready.shift()
        out.push(cur)
        for (const nxt of adj.get(cur) || []) {
          const nextDeg = (inDegree.get(nxt) || 1) - 1
          inDegree.set(nxt, nextDeg)
          if (nextDeg === 0) ready.push(nxt)
        }
      }
      for (const id of childIds) {
        if (!out.includes(id)) out.push(id)
      }
      return out
    }

    function computeTreeLayoutLRImpl(ctxData) {
      const {
        nodes, openItems, byId, childrenOf, anchoredByNode, freeOpenItems,
        visualStatus, isRootMap, treeRootOf, rootIds, isFederated = false,
      } = ctxData

      const subtreeHeight = new Map()
      const subtreeDepth = new Map()

      const collectAndMeasure = (rootId) => {
        const members = []
        const seen = new Set()

        const measure = (id) => {
          if (seen.has(id)) return { h: LAYOUT_CONST.LR_NODE_SLOT_H, d: 1 }
          seen.add(id)
          members.push(id)
          treeRootOf[id] = rootId
          const kids = (childrenOf.get(id) || []).filter(cid => !seen.has(cid))
          if (kids.length === 0) {
            subtreeHeight.set(id, LAYOUT_CONST.LR_NODE_SLOT_H)
            subtreeDepth.set(id, 1)
            return { h: LAYOUT_CONST.LR_NODE_SLOT_H, d: 1 }
          }
          let totalH = 0
          let maxD = 0
          kids.forEach((cid, idx) => {
            const m = measure(cid)
            totalH += m.h + (idx > 0 ? LAYOUT_CONST.LR_SIBLING_GAP_Y : 0)
            if (m.d > maxD) maxD = m.d
          })
          const h = Math.max(LAYOUT_CONST.LR_NODE_SLOT_H, totalH)
          const d = 1 + maxD
          subtreeHeight.set(id, h)
          subtreeDepth.set(id, d)
          return { h, d }
        }

        const dims = measure(rootId)
        const anchoredOpens = []
        for (const mid of members) {
          const attached = anchoredByNode.get(mid)
          if (attached && attached.length > 0) {
            for (const o of attached) {
              anchoredOpens.push(o)
              treeRootOf[o.id] = rootId
            }
          }
        }

        const rootObj = byId.get(rootId)
        const isArchiveRoot = Boolean(rootObj?.isRuleRoot || rootObj?.status === 'archive_root')
        const statuses = members.map(id => byId.get(id)?.status || 'debt')
        const hasDecision = statuses.some(s => s === 'needs_decision' || s === 'correction')
        const hasRunningOrBlocked = statuses.some(s => s === 'running' || s === 'blocked')
        const isPureDebt = !isArchiveRoot && statuses.every(s => s === 'debt')
        const priority = isArchiveRoot
          ? 5
          : (hasDecision ? 0 : hasRunningOrBlocked ? 1 : (!isPureDebt ? 2 : (members.length > 1 ? 3 : 4)))

        const nodesWidth = (dims.d - 1) * LAYOUT_CONST.LR_LEVEL_GAP_X + LAYOUT_CONST.LR_NODE_SLOT_W
        const totalWidth = anchoredOpens.length > 0
          ? nodesWidth + LAYOUT_CONST.LR_OPEN_SAT_GAP_X + LAYOUT_CONST.LR_OPEN_SAT_W
          : nodesWidth
        const openStackH = anchoredOpens.length > 0
          ? (anchoredOpens.length - 1) * LAYOUT_CONST.LR_OPEN_SAT_STEP_Y + 46
          : 0
        const estHeight = Math.max(dims.h, openStackH)

        return {
          rootId,
          title: rootObj?.title || rootId,
          members,
          anchoredOpens,
          nodesWidth,
          totalWidth,
          nodesHeight: dims.h,
          estHeight,
          depth: dims.d,
          isPureDebt,
          isArchiveRoot,
          priority,
          federatedOrder: typeof rootObj?.federatedOrder === 'number' ? rootObj.federatedOrder : null,
        }
      }

      const allTrees = rootIds.map(collectAndMeasure)
      for (const n of nodes) {
        if (!treeRootOf[n.id]) {
          isRootMap[n.id] = true
          allTrees.push(collectAndMeasure(n.id))
        }
      }

      // Highest-priority trees at the top of the leftmost column, flowing top-to-bottom then column-by-column
      if (isFederated) {
        allTrees.sort((a, b) => {
          const oa = a.federatedOrder ?? 100000
          const ob = b.federatedOrder ?? 100000
          return oa - ob || a.priority - b.priority
        })
      } else {
        allTrees.sort((a, b) => a.priority - b.priority)
      }

      // Compact vertical column wrapping around LR_TARGET_COL_H (in federated mode, keep domain trunks aligned on the left spine!)
      const forestCols = []
      let curCol = []
      let curColH = 0
      let curColW = 0
      for (const tree of allTrees) {
        const addedH = curCol.length === 0 ? tree.estHeight : LAYOUT_CONST.LR_TREE_GAP_Y + tree.estHeight
        if (!isFederated && curCol.length > 0 && curColH + addedH > LAYOUT_CONST.LR_TARGET_COL_H) {
          forestCols.push({ trees: curCol, width: curColW, estHeight: curColH })
          curCol = [tree]
          curColH = tree.estHeight
          curColW = tree.totalWidth
        } else {
          curCol.push(tree)
          curColH += addedH
          if (tree.totalWidth > curColW) curColW = tree.totalWidth
        }
      }
      if (curCol.length > 0) {
        forestCols.push({ trees: curCol, width: curColW, estHeight: curColH })
      }

      const positions = {}
      const placeTreeHorizontal = (id, colX, topY, placedSet) => {
        if (placedSet.has(id)) return
        placedSet.add(id)
        const h = subtreeHeight.get(id) || LAYOUT_CONST.LR_NODE_SLOT_H
        const kids = (childrenOf.get(id) || []).filter(cid => !placedSet.has(cid))
        if (kids.length === 0) {
          const cy = topY + Math.min(h / 2, LAYOUT_CONST.LR_NODE_TOP_EXTENT + 14)
          positions[id] = [Math.round(colX), Math.round(cy)]
          return
        }
        const kidsSpan = kids.reduce((acc, cid, idx) => (
          acc + (subtreeHeight.get(cid) || LAYOUT_CONST.LR_NODE_SLOT_H) + (idx > 0 ? LAYOUT_CONST.LR_SIBLING_GAP_Y : 0)
        ), 0)
        let cursorY = topY + Math.max(0, (h - kidsSpan) / 2)
        for (const cid of kids) {
          const ch = subtreeHeight.get(cid) || LAYOUT_CONST.LR_NODE_SLOT_H
          placeTreeHorizontal(cid, colX + LAYOUT_CONST.LR_LEVEL_GAP_X, cursorY, placedSet)
          cursorY += ch + LAYOUT_CONST.LR_SIBLING_GAP_Y
        }
        // Center parent vertically on the midpoint of its first and last direct child for balanced S-curves
        const firstPos = positions[kids[0]]
        const lastPos = positions[kids[kids.length - 1]]
        const cy = (firstPos && lastPos)
          ? (firstPos[1] + lastPos[1]) / 2
          : topY + h / 2
        positions[id] = [Math.round(colX), Math.round(cy)]
      }

      let colLeftX = LAYOUT_CONST.WORLD_PAD
      let forestMaxX = LAYOUT_CONST.WORLD_PAD
      let forestMaxY = LAYOUT_CONST.WORLD_PAD

      for (const col of forestCols) {
        let cursorY = LAYOUT_CONST.WORLD_PAD
        let colActualMaxX = colLeftX + col.width

        for (const tree of col.trees) {
          const rootCenterX = Math.round(colLeftX + LAYOUT_CONST.LR_NODE_SLOT_W / 2)
          placeTreeHorizontal(tree.rootId, rootCenterX, cursorY, new Set())

          let treeMinY = Infinity
          let treeMaxY = -Infinity
          let treeMaxNodeX = rootCenterX
          for (const mid of tree.members) {
            const p = positions[mid]
            if (!p) continue
            if (p[0] > treeMaxNodeX) treeMaxNodeX = p[0]
            treeMinY = Math.min(treeMinY, p[1] - LAYOUT_CONST.LR_NODE_TOP_EXTENT)
            treeMaxY = Math.max(treeMaxY, p[1] + LAYOUT_CONST.LR_NODE_BOTTOM_EXTENT)
          }

          // Place anchored open inspirations neatly on the right flank of this tree
          if (tree.anchoredOpens.length > 0) {
            const sortedOpens = [...tree.anchoredOpens].sort((a, b) => {
              const pa = positions[a.anchorNodeId] || [rootCenterX, cursorY + LAYOUT_CONST.LR_NODE_TOP_EXTENT]
              const pb = positions[b.anchorNodeId] || [rootCenterX, cursorY + LAYOUT_CONST.LR_NODE_TOP_EXTENT]
              return pa[1] - pb[1] || pa[0] - pb[0]
            })
            const satX = Math.round(
              treeMaxNodeX + LAYOUT_CONST.LR_NODE_SLOT_W / 2 + LAYOUT_CONST.LR_OPEN_SAT_GAP_X + LAYOUT_CONST.LR_OPEN_SAT_W / 2,
            )
            colActualMaxX = Math.max(colActualMaxX, satX + LAYOUT_CONST.LR_OPEN_SAT_W / 2)

            // Group opens anchored to the same node so multiple bubbles center gracefully beside their anchor
            const uniqueAnchors = new Set(sortedOpens.map(o => o.anchorNodeId))
            let prevSatY = -Infinity
            const minAllowedSatY = cursorY + 22
            if (uniqueAnchors.size === 1 && sortedOpens.length > 1) {
              const ap = positions[sortedOpens[0].anchorNodeId] || [rootCenterX, cursorY + LAYOUT_CONST.LR_NODE_TOP_EXTENT]
              const totalStackSpan = (sortedOpens.length - 1) * LAYOUT_CONST.LR_OPEN_SAT_STEP_Y
              let oy = Math.max(minAllowedSatY, ap[1] - totalStackSpan / 2)
              for (const o of sortedOpens) {
                positions[o.id] = [satX, Math.round(oy)]
                treeMinY = Math.min(treeMinY, oy - 22)
                treeMaxY = Math.max(treeMaxY, oy + 22)
                oy += LAYOUT_CONST.LR_OPEN_SAT_STEP_Y
              }
            } else {
              for (const o of sortedOpens) {
                const ap = positions[o.anchorNodeId] || [rootCenterX, cursorY + LAYOUT_CONST.LR_NODE_TOP_EXTENT]
                const desiredY = Math.max(minAllowedSatY, ap[1])
                const oy = Math.round(Math.max(desiredY, prevSatY + LAYOUT_CONST.LR_OPEN_SAT_STEP_Y))
                positions[o.id] = [satX, oy]
                prevSatY = oy
                treeMinY = Math.min(treeMinY, oy - 22)
                treeMaxY = Math.max(treeMaxY, oy + 22)
              }
            }
          }

          // Guard against any tree upward spillover into previous tree
          if (treeMinY < cursorY) {
            const deltaY = Math.round(cursorY - treeMinY)
            for (const mid of tree.members) {
              if (positions[mid]) positions[mid] = [positions[mid][0], positions[mid][1] + deltaY]
            }
            for (const o of tree.anchoredOpens) {
              if (positions[o.id]) positions[o.id] = [positions[o.id][0], positions[o.id][1] + deltaY]
            }
            treeMaxY += deltaY
          }

          cursorY = Math.round(treeMaxY + LAYOUT_CONST.LR_TREE_GAP_Y)
          forestMaxY = Math.max(forestMaxY, treeMaxY)
        }

        forestMaxX = Math.max(forestMaxX, colActualMaxX)
        colLeftX = Math.round(colActualMaxX + LAYOUT_CONST.LR_COL_GAP_X)
      }

      // Unanchored open inspirations gathered gently below the forest, left-aligned with the forest edge
      let openCaption = null
      let openBounds = null
      if (freeOpenItems.length > 0) {
        const forestSpanW = Math.max(forestMaxX - LAYOUT_CONST.WORLD_PAD, 560)
        const targetOpenBandW = Math.max(forestSpanW, 740)
        const freeOpenPerRow = Math.max(
          1,
          Math.min(
            freeOpenItems.length,
            Math.floor((targetOpenBandW + 16) / LAYOUT_CONST.LR_OPEN_SLOT_W),
          ),
        )
        const openStartY = Math.round(
          forestCols.length > 0
            ? forestMaxY + LAYOUT_CONST.LR_OPEN_GAP_Y + 24
            : LAYOUT_CONST.WORLD_PAD + 34,
        )
        const openLeftX = LAYOUT_CONST.WORLD_PAD
        let oMinX = Infinity, oMaxX = -Infinity, oMinY = openStartY - 26, oMaxY = openStartY + 24
        let innerY = openStartY
        for (let start = 0; start < freeOpenItems.length; start += freeOpenPerRow) {
          const row = freeOpenItems.slice(start, start + freeOpenPerRow)
          let rx = openLeftX + LAYOUT_CONST.LR_OPEN_SLOT_W / 2
          for (const o of row) {
            positions[o.id] = [Math.round(rx), Math.round(innerY)]
            oMinX = Math.min(oMinX, rx - LAYOUT_CONST.LR_OPEN_SLOT_W / 2)
            oMaxX = Math.max(oMaxX, rx + LAYOUT_CONST.LR_OPEN_SLOT_W / 2)
            rx += LAYOUT_CONST.LR_OPEN_SLOT_W
          }
          oMaxY = Math.max(oMaxY, innerY + 24)
          innerY += LAYOUT_CONST.LR_OPEN_ROW_Y
        }
        openCaption = {
          x: Math.round(oMinX + 4),
          y: Math.round(openStartY - 30),
          text: `开放灵感（${freeOpenItems.length}）`,
          count: freeOpenItems.length,
        }
        openBounds = {
          x: Math.round(oMinX),
          y: Math.round(oMinY),
          w: Math.round(oMaxX - oMinX),
          h: Math.round(oMaxY - oMinY),
        }
      }

      // Compute exact world & active bounding boxes from placed coordinates
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      let aMinX = Infinity, aMinY = Infinity, aMaxX = -Infinity, aMaxY = -Infinity
      const expandNode = (id, isOpen, isActive) => {
        const p = positions[id]
        if (!p) return
        const halfW = isOpen ? LAYOUT_CONST.LR_OPEN_SAT_W / 2 : LAYOUT_CONST.LR_NODE_SLOT_W / 2
        const topE = isOpen ? 20 : LAYOUT_CONST.LR_NODE_TOP_EXTENT
        const botE = isOpen ? 22 : LAYOUT_CONST.LR_NODE_BOTTOM_EXTENT
        minX = Math.min(minX, p[0] - halfW)
        maxX = Math.max(maxX, p[0] + halfW)
        minY = Math.min(minY, p[1] - topE)
        maxY = Math.max(maxY, p[1] + botE)
        if (isActive) {
          aMinX = Math.min(aMinX, p[0] - halfW)
          aMaxX = Math.max(aMaxX, p[0] + halfW)
          aMinY = Math.min(aMinY, p[1] - topE)
          aMaxY = Math.max(aMaxY, p[1] + botE)
        }
      }

      const activeTreeRoots = new Set(allTrees.filter(t => !t.isPureDebt && !t.isArchiveRoot).map(t => t.rootId))
      for (const n of nodes) expandNode(n.id, false, activeTreeRoots.has(treeRootOf[n.id]))
      for (const o of openItems) expandNode(o.id, true, false)
      if (openCaption) {
        minY = Math.min(minY, openCaption.y)
      }

      if (!Number.isFinite(minX)) {
        minX = 0; minY = 0; maxX = 800; maxY = 520
      }

      const shiftX = minX < LAYOUT_CONST.WORLD_PAD ? Math.round(LAYOUT_CONST.WORLD_PAD - minX) : 0
      const shiftY = minY < LAYOUT_CONST.WORLD_PAD ? Math.round(LAYOUT_CONST.WORLD_PAD - minY) : 0
      if (shiftX !== 0 || shiftY !== 0) {
        for (const id of Object.keys(positions)) {
          positions[id] = [positions[id][0] + shiftX, positions[id][1] + shiftY]
        }
        if (openCaption) {
          openCaption.x += shiftX
          openCaption.y += shiftY
        }
        if (openBounds) {
          openBounds.x += shiftX
          openBounds.y += shiftY
        }
        minX += shiftX; maxX += shiftX; minY += shiftY; maxY += shiftY
        if (Number.isFinite(aMinX)) {
          aMinX += shiftX; aMaxX += shiftX; aMinY += shiftY; aMaxY += shiftY
        }
      }

      const bounds = {
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.round(maxX - minX),
        h: Math.round(maxY - minY),
      }
      const activeBounds = Number.isFinite(aMinX)
        ? {
            x: Math.round(aMinX),
            y: Math.round(aMinY),
            w: Math.round(aMaxX - aMinX),
            h: Math.round(aMaxY - aMinY),
          }
        : bounds

      return {
        direction: 'lr',
        worldW: Math.ceil(maxX + LAYOUT_CONST.WORLD_PAD),
        worldH: Math.ceil(maxY + LAYOUT_CONST.WORLD_PAD),
        positions,
        visualStatus,
        isRootMap,
        treeRootOf,
        clusters: [],
        zones: {},
        openCaption,
        activeBounds,
        openBounds,
        bounds,
      }
    }

    function computeTreeLayout(snapshot, opts = {}) {
      const rawDir = typeof opts === 'string' ? opts : opts?.direction
      // Keep default 'tb' when called with no direction option for 100% backward compatibility with existing callers/tests;
      // the live Canvas UI defaults to DEFAULT_LAYOUT_DIRECTION ('lr').
      const direction = rawDir ? normalizeLayoutDirection(rawDir, 'tb') : 'tb'

      const nodes = snapshot?.nodes ?? []
      const openItems = snapshot?.open ?? []

      const emptyRes = {
        direction,
        worldW: 800,
        worldH: 520,
        positions: {},
        visualStatus: {},
        isRootMap: {},
        treeRootOf: {},
        clusters: [],
        zones: {},
        openCaption: null,
        activeBounds: { x: 0, y: 0, w: 800, h: 520 },
        openBounds: null,
        bounds: { x: 0, y: 0, w: 800, h: 520 },
      }
      if (nodes.length === 0 && openItems.length === 0) return emptyRes

      const byId = new Map(nodes.map(n => [n.id, n]))
      const childrenOf = new Map()
      for (const n of nodes) childrenOf.set(n.id, [])
      for (const n of nodes) {
        if (n.parentId && byId.has(n.parentId) && n.parentId !== n.id) {
          childrenOf.get(n.parentId).push(n.id)
        }
      }

      // Partition open ideas: anchored (grow beside anchor node) vs free (gentle group below)
      const anchoredByNode = new Map()
      const freeOpenItems = []
      for (const o of openItems) {
        if (o.anchorNodeId && byId.has(o.anchorNodeId)) {
          let list = anchoredByNode.get(o.anchorNodeId)
          if (!list) {
            list = []
            anchoredByNode.set(o.anchorNodeId, list)
          }
          list.push(o)
        } else {
          freeOpenItems.push(o)
        }
      }

      // Preserve REAL status on EVERY node including top-level roots
      const visualStatus = {}
      const isRootMap = {}
      const treeRootOf = {}

      const rootIds = nodes.filter(n => !n.parentId || !byId.has(n.parentId)).map(n => n.id)
      const rootSet = new Set(rootIds)
      for (const n of nodes) {
        visualStatus[n.id] = (n.kind === 'intent' && n.status !== 'needs_decision' && n.status !== 'correction' && n.status !== 'blocked')
          ? 'intent'
          : n.status
        isRootMap[n.id] = rootSet.has(n.id)
      }
      for (const o of openItems) {
        visualStatus[o.id] = 'open'
      }

      for (const [pid, cids] of childrenOf.entries()) {
        childrenOf.set(pid, orderSiblingsByDeps(cids, byId))
      }

      const isFederated = Boolean(opts?.federated || snapshot?.isFederated)

      if (direction === 'lr') {
        return computeTreeLayoutLRImpl({
          nodes, openItems, byId, childrenOf, anchoredByNode, freeOpenItems,
          visualStatus, isRootMap, treeRootOf, rootIds, isFederated,
        })
      }

      // Bottom-up Reingold-Tilford subtree measurements
      const subtreeWidth = new Map()
      const subtreeDepth = new Map()

      const collectAndMeasure = (rootId) => {
        const members = []
        const seen = new Set()

        const measure = (id) => {
          if (seen.has(id)) return { w: LAYOUT_CONST.NODE_SLOT_W, d: 1 }
          seen.add(id)
          members.push(id)
          treeRootOf[id] = rootId
          const kids = (childrenOf.get(id) || []).filter(cid => !seen.has(cid))
          if (kids.length === 0) {
            subtreeWidth.set(id, LAYOUT_CONST.NODE_SLOT_W)
            subtreeDepth.set(id, 1)
            return { w: LAYOUT_CONST.NODE_SLOT_W, d: 1 }
          }
          let totalW = 0
          let maxD = 0
          kids.forEach((cid, idx) => {
            const m = measure(cid)
            totalW += m.w + (idx > 0 ? LAYOUT_CONST.SIBLING_GAP : 0)
            if (m.d > maxD) maxD = m.d
          })
          const w = Math.max(LAYOUT_CONST.NODE_SLOT_W, totalW)
          const d = 1 + maxD
          subtreeWidth.set(id, w)
          subtreeDepth.set(id, d)
          return { w, d }
        }

        const dims = measure(rootId)
        const anchoredOpens = []
        for (const mid of members) {
          const attached = anchoredByNode.get(mid)
          if (attached && attached.length > 0) {
            for (const o of attached) {
              anchoredOpens.push(o)
              treeRootOf[o.id] = rootId
            }
          }
        }
        const rootObj = byId.get(rootId)
        const isArchiveRoot = Boolean(rootObj?.isRuleRoot || rootObj?.status === 'archive_root')
        const statuses = members.map(id => byId.get(id)?.status || 'debt')
        const hasDecision = statuses.some(s => s === 'needs_decision' || s === 'correction')
        const hasRunningOrBlocked = statuses.some(s => s === 'running' || s === 'blocked')
        const isPureDebt = !isArchiveRoot && statuses.every(s => s === 'debt')
        const priority = isArchiveRoot
          ? 5
          : (hasDecision ? 0 : hasRunningOrBlocked ? 1 : (!isPureDebt ? 2 : (members.length > 1 ? 3 : 4)))
        const totalWidth = anchoredOpens.length > 0
          ? dims.w + LAYOUT_CONST.OPEN_SAT_GAP_X + LAYOUT_CONST.OPEN_SAT_W
          : dims.w

        return {
          rootId,
          title: rootObj?.title || rootId,
          members,
          anchoredOpens,
          nodesWidth: dims.w,
          totalWidth,
          depth: dims.d,
          isPureDebt,
          isArchiveRoot,
          priority,
          federatedOrder: typeof rootObj?.federatedOrder === 'number' ? rootObj.federatedOrder : null,
        }
      }

      const allTrees = rootIds.map(collectAndMeasure)
      for (const n of nodes) {
        if (!treeRootOf[n.id]) {
          isRootMap[n.id] = true
          allTrees.push(collectAndMeasure(n.id))
        }
      }

      // Unified continuous forest order: active/decision trees first, pending (debt) trees right after — no walls!
      if (isFederated) {
        allTrees.sort((a, b) => {
          const oa = a.federatedOrder ?? 100000
          const ob = b.federatedOrder ?? 100000
          return oa - ob || a.priority - b.priority
        })
      } else {
        allTrees.sort((a, b) => a.priority - b.priority)
      }

      // 2D compact row wrapping around TARGET_ROW_W (federated TB aligns domain trunks cleanly across the top)
      const targetRowW = isFederated ? Math.max(LAYOUT_CONST.TARGET_ROW_W, 1840) : LAYOUT_CONST.TARGET_ROW_W
      const forestRows = []
      let curRow = []
      let curRowW = 0
      for (const tree of allTrees) {
        const addedW = curRow.length === 0 ? tree.totalWidth : LAYOUT_CONST.CLUSTER_GAP + tree.totalWidth
        if (curRow.length > 0 && curRowW + addedW > targetRowW) {
          forestRows.push({ trees: curRow, width: curRowW })
          curRow = [tree]
          curRowW = tree.totalWidth
        } else {
          curRow.push(tree)
          curRowW += addedW
        }
      }
      if (curRow.length > 0) {
        forestRows.push({ trees: curRow, width: curRowW })
      }

      const positions = {}
      const placeTreeRecursive = (id, leftX, topY, placedSet) => {
        if (placedSet.has(id)) return
        placedSet.add(id)
        const w = subtreeWidth.get(id) || LAYOUT_CONST.NODE_SLOT_W
        const cx = leftX + w / 2
        positions[id] = [Math.round(cx), Math.round(topY)]
        const kids = (childrenOf.get(id) || []).filter(cid => !placedSet.has(cid))
        if (kids.length === 0) return
        const kidsSpan = kids.reduce((acc, cid, idx) => (
          acc + (subtreeWidth.get(cid) || LAYOUT_CONST.NODE_SLOT_W) + (idx > 0 ? LAYOUT_CONST.SIBLING_GAP : 0)
        ), 0)
        let cursorX = cx - kidsSpan / 2
        for (const cid of kids) {
          const cw = subtreeWidth.get(cid) || LAYOUT_CONST.NODE_SLOT_W
          placeTreeRecursive(cid, cursorX, topY + LAYOUT_CONST.LEVEL_GAP_Y, placedSet)
          cursorX += cw + LAYOUT_CONST.SIBLING_GAP
        }
      }

      const freeOpenPerRow = Math.max(
        1,
        Math.min(
          freeOpenItems.length || 1,
          Math.floor((LAYOUT_CONST.TARGET_ROW_W + 16) / LAYOUT_CONST.OPEN_SLOT_W),
        ),
      )
      const freeOpenBandW = freeOpenItems.length > 0
        ? Math.min(freeOpenPerRow, freeOpenItems.length) * LAYOUT_CONST.OPEN_SLOT_W
        : 0

      const maxRowW = Math.max(
        ...forestRows.map(r => r.width),
        freeOpenBandW,
        480,
      )
      const centerX = Math.round(LAYOUT_CONST.WORLD_PAD + maxRowW / 2)
      let cursorY = LAYOUT_CONST.WORLD_PAD

      for (const row of forestRows) {
        let xCursor = Math.round(centerX - row.width / 2)
        const rootY = Math.round(cursorY + LAYOUT_CONST.NODE_TOP_EXTENT)
        let rowBottomY = rootY + LAYOUT_CONST.NODE_BOTTOM_EXTENT

        for (const tree of row.trees) {
          placeTreeRecursive(tree.rootId, xCursor, rootY, new Set())
          let treeMaxNodeY = rootY
          for (const mid of tree.members) {
            const p = positions[mid]
            if (p && p[1] > treeMaxNodeY) treeMaxNodeY = p[1]
          }
          rowBottomY = Math.max(rowBottomY, treeMaxNodeY + LAYOUT_CONST.NODE_BOTTOM_EXTENT)

          // Place open inspirations anchored to nodes in this tree neatly on the right flank
          if (tree.anchoredOpens.length > 0) {
            const sortedOpens = [...tree.anchoredOpens].sort((a, b) => {
              const pa = positions[a.anchorNodeId] || [0, rootY]
              const pb = positions[b.anchorNodeId] || [0, rootY]
              return pa[1] - pb[1] || pa[0] - pb[0]
            })
            const satX = Math.round(xCursor + tree.nodesWidth + LAYOUT_CONST.OPEN_SAT_GAP_X + LAYOUT_CONST.OPEN_SAT_W / 2)
            let prevSatY = -Infinity
            for (const o of sortedOpens) {
              const ap = positions[o.anchorNodeId] || [xCursor + tree.nodesWidth / 2, rootY]
              const oy = Math.round(Math.max(ap[1], prevSatY + LAYOUT_CONST.OPEN_SAT_STEP_Y))
              positions[o.id] = [satX, oy]
              prevSatY = oy
              rowBottomY = Math.max(rowBottomY, oy + 26)
            }
          }

          xCursor += tree.totalWidth + LAYOUT_CONST.CLUSTER_GAP
        }

        cursorY = Math.round(rowBottomY + LAYOUT_CONST.ROW_GAP)
      }

      // Unanchored open inspirations gently gathered below with only a lightweight text caption (no box)
      let openCaption = null
      let openBounds = null
      if (freeOpenItems.length > 0) {
        const openStartY = Math.round(
          forestRows.length > 0
            ? cursorY + Math.max(12, LAYOUT_CONST.OPEN_GAP_Y - LAYOUT_CONST.ROW_GAP) + 22
            : LAYOUT_CONST.WORLD_PAD + 34,
        )
        let oMinX = Infinity, oMaxX = -Infinity, oMinY = openStartY - 26, oMaxY = openStartY + 24
        let innerY = openStartY
        for (let start = 0; start < freeOpenItems.length; start += freeOpenPerRow) {
          const row = freeOpenItems.slice(start, start + freeOpenPerRow)
          const rowW = row.length * LAYOUT_CONST.OPEN_SLOT_W
          let rx = centerX - rowW / 2 + LAYOUT_CONST.OPEN_SLOT_W / 2
          for (const o of row) {
            positions[o.id] = [Math.round(rx), Math.round(innerY)]
            oMinX = Math.min(oMinX, rx - LAYOUT_CONST.OPEN_SLOT_W / 2)
            oMaxX = Math.max(oMaxX, rx + LAYOUT_CONST.OPEN_SLOT_W / 2)
            rx += LAYOUT_CONST.OPEN_SLOT_W
          }
          oMaxY = Math.max(oMaxY, innerY + 24)
          innerY += LAYOUT_CONST.OPEN_ROW_Y
        }
        openCaption = {
          x: Math.round(oMinX + 4),
          y: Math.round(openStartY - 30),
          text: `开放灵感（${freeOpenItems.length}）`,
          count: freeOpenItems.length,
        }
        openBounds = {
          x: Math.round(oMinX),
          y: Math.round(oMinY),
          w: Math.round(oMaxX - oMinX),
          h: Math.round(oMaxY - oMinY),
        }
      }

      // Compute exact world & active bounding boxes directly from placed coordinates
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      let aMinX = Infinity, aMinY = Infinity, aMaxX = -Infinity, aMaxY = -Infinity
      const expandNode = (id, isOpen, isActive) => {
        const p = positions[id]
        if (!p) return
        const halfW = isOpen ? LAYOUT_CONST.OPEN_SLOT_W / 2 : LAYOUT_CONST.NODE_SLOT_W / 2
        const topE = isOpen ? 20 : LAYOUT_CONST.NODE_TOP_EXTENT
        const botE = isOpen ? 22 : LAYOUT_CONST.NODE_BOTTOM_EXTENT
        minX = Math.min(minX, p[0] - halfW)
        maxX = Math.max(maxX, p[0] + halfW)
        minY = Math.min(minY, p[1] - topE)
        maxY = Math.max(maxY, p[1] + botE)
        if (isActive) {
          aMinX = Math.min(aMinX, p[0] - halfW)
          aMaxX = Math.max(aMaxX, p[0] + halfW)
          aMinY = Math.min(aMinY, p[1] - topE)
          aMaxY = Math.max(aMaxY, p[1] + botE)
        }
      }

      const activeTreeRoots = new Set(allTrees.filter(t => !t.isPureDebt && !t.isArchiveRoot).map(t => t.rootId))
      for (const n of nodes) expandNode(n.id, false, activeTreeRoots.has(treeRootOf[n.id]))
      for (const o of openItems) expandNode(o.id, true, false)
      if (openCaption) {
        minY = Math.min(minY, openCaption.y)
      }

      if (!Number.isFinite(minX)) {
        minX = 0; minY = 0; maxX = 800; maxY = 520
      }

      const shiftX = minX < LAYOUT_CONST.WORLD_PAD ? Math.round(LAYOUT_CONST.WORLD_PAD - minX) : 0
      const shiftY = minY < LAYOUT_CONST.WORLD_PAD ? Math.round(LAYOUT_CONST.WORLD_PAD - minY) : 0
      if (shiftX !== 0 || shiftY !== 0) {
        for (const id of Object.keys(positions)) {
          positions[id] = [positions[id][0] + shiftX, positions[id][1] + shiftY]
        }
        if (openCaption) {
          openCaption.x += shiftX
          openCaption.y += shiftY
        }
        if (openBounds) {
          openBounds.x += shiftX
          openBounds.y += shiftY
        }
        minX += shiftX; maxX += shiftX; minY += shiftY; maxY += shiftY
        if (Number.isFinite(aMinX)) {
          aMinX += shiftX; aMaxX += shiftX; aMinY += shiftY; aMaxY += shiftY
        }
      }

      const bounds = {
        x: Math.round(minX),
        y: Math.round(minY),
        w: Math.round(maxX - minX),
        h: Math.round(maxY - minY),
      }
      const activeBounds = Number.isFinite(aMinX)
        ? {
            x: Math.round(aMinX),
            y: Math.round(aMinY),
            w: Math.round(aMaxX - aMinX),
            h: Math.round(aMaxY - aMinY),
          }
        : bounds

      return {
        direction: 'tb',
        worldW: Math.ceil(maxX + LAYOUT_CONST.WORLD_PAD),
        worldH: Math.ceil(maxY + LAYOUT_CONST.WORLD_PAD),
        positions,
        visualStatus,
        isRootMap,
        treeRootOf,
        clusters: [],
        zones: {},
        openCaption,
        activeBounds,
        openBounds,
        bounds,
      }
    }

    function computeTreeLayoutLR(snapshot) {
      return computeTreeLayout(snapshot, { direction: 'lr' })
    }

    function getNodeRadius(vStatus, isRoot = false) {
      if (vStatus === 'open') return 20
      if (vStatus === 'global_root' || vStatus === 'workspace_root') return 28
      if (vStatus === 'debt') return isRoot ? 26 : 23
      return isRoot ? 28 : 25
    }

    function buildCurvePath(edge, layout) {
      const { positions, visualStatus, isRootMap, treeRootOf } = layout
      const isLR = layout?.direction === 'lr'
      const p1 = positions[edge.from]
      const p2 = positions[edge.to]
      if (!p1 || !p2) return null
      const [x1, y1] = p1
      const [x2, y2] = p2
      const ra = getNodeRadius(visualStatus[edge.from], Boolean(isRootMap[edge.from]))
      let rb = getNodeRadius(visualStatus[edge.to], Boolean(isRootMap[edge.to])) + (edge.kind === 'dep' ? 6 : 2)

      const dx = x2 - x1
      const dy = y2 - y1
      const isIntraTree = Boolean(treeRootOf[edge.from] && treeRootOf[edge.from] === treeRootOf[edge.to])
      let c1x, c1y, c2x, c2y

      if (edge.kind === 'owner' || edge.kind === 'archive_owner') {
        if (isLR) {
          // Pure left-to-right mindmap spine: exits right side of parent, enters left side of child
          const hSpan = Math.max(36, Math.abs(dx) * 0.48)
          const dir = dx >= 0 ? 1 : -1
          c1x = x1 + hSpan * dir
          c1y = y1
          c2x = x2 - hSpan * dir
          c2y = y2
        } else {
          // Pure top-down spine inside each tree
          const vSpan = Math.max(28, Math.abs(dy) * 0.48)
          c1x = x1
          c1y = y1 + vSpan
          c2x = x2
          c2y = y2 - vSpan
        }
      } else if (edge.kind === 'dep') {
        if (isLR && isIntraTree && Math.abs(dx) < 18) {
          // Vertical sibling dependency in LR mode: crisp arc bowing cleanly to the right (clear of owner curves on the left)
          const span = Math.abs(dy)
          const bow = span > 190 ? 48 : 32
          c1x = x1 + bow
          c1y = y1 + dy * 0.34
          c2x = x2 + bow
          c2y = y2 - dy * 0.34
        } else if (!isLR && isIntraTree && Math.abs(dy) < 18) {
          // Sibling intra-tree dependency in TB mode: crisp short upper arc clear of labels below
          const span = Math.abs(dx)
          const lift = span > 180 ? -42 : -22
          c1x = x1 + dx * 0.34
          c1y = y1 + lift
          c2x = x2 - dx * 0.34
          c2y = y2 + lift
        } else if (isIntraTree) {
          if (isLR) {
            // Intra-tree multi-level dependency in LR mode: gentle vertical bow
            const bowY = dy >= 0 ? 28 : -28
            c1x = x1 + dx * 0.44
            c1y = y1 + bowY
            c2x = x2 - dx * 0.38
            c2y = y2 + bowY * 0.85
          } else {
            // Intra-tree multi-level dependency: subtle outward curve
            const bow = dx >= 0 ? 24 : -24
            c1x = x1 + bow
            c1y = y1 + dy * 0.46
            c2x = x2 + bow * 0.85
            c2y = y2 - dy * 0.36
          }
        } else {
          // Cross-tree dependency: graceful wide-arc bezier
          const dist = Math.hypot(dx, dy) || 1
          const nx = -dy / dist
          const ny = dx / dist
          const sweep = clamp(dist * 0.2, 42, 112) * (dx >= 0 ? 1 : -1)
          c1x = x1 + dx * 0.28 + nx * sweep
          c1y = y1 + dy * 0.28 + ny * sweep
          c2x = x1 + dx * 0.72 + nx * sweep
          c2y = y1 + dy * 0.72 + ny * sweep
        }
      } else if (edge.kind === 'relates_to') {
        // Soft thematic relation arc (non-blocking, gentle curve distinct from owner/dep)
        if (!isLR && Math.abs(dy) < 18) {
          // Same-row horizontal relation: long jumps bow cleanly above intermediate sibling cards;
          // adjacent pairs bow gently in the gap between cards.
          const span = Math.abs(dx)
          const lift = span > 260
            ? -clamp(span * 0.17, 52, 86)
            : clamp(span * 0.12, 18, 30)
          c1x = x1 + dx * 0.3
          c1y = y1 + lift
          c2x = x1 + dx * 0.7
          c2y = y2 + lift
        } else if (isLR && Math.abs(dx) < 18) {
          const span = Math.abs(dy)
          const bow = span > 220
            ? clamp(span * 0.18, 48, 86)
            : clamp(span * 0.12, 22, 34)
          c1x = x1 + bow
          c1y = y1 + dy * 0.3
          c2x = x2 + bow
          c2y = y1 + dy * 0.7
        } else {
          const dist = Math.hypot(dx, dy) || 1
          const nx = -dy / dist
          const ny = dx / dist
          const sweep = clamp(dist * 0.16, 24, 78) * (dy >= 0 ? 1 : -1)
          c1x = x1 + dx * 0.3 + nx * sweep
          c1y = y1 + dy * 0.3 + ny * sweep
          c2x = x1 + dx * 0.7 + nx * sweep
          c2y = y1 + dy * 0.7 + ny * sweep
        }
      } else {
        // Gentle dotted tether from anchor node to its beside open inspiration
        if (isLR && dx > 48) {
          const hSpan = Math.max(28, dx * 0.42)
          c1x = x1 + hSpan
          c1y = y1
          c2x = x2 - hSpan
          c2y = y2
          rb = Math.min(54, Math.max(28, dx * 0.24))
        } else {
          c1x = x1 + dx * 0.42
          c1y = y1 + dy * 0.12
          c2x = x2 - dx * 0.32
          c2y = y2 - dy * 0.12
        }
      }

      const sdx = c1x - x1
      const sdy = c1y - y1
      const slen = Math.hypot(sdx, sdy) || 1
      const sx = x1 + (sdx / slen) * ra
      const sy = y1 + (sdy / slen) * ra

      const edx = x2 - c2x
      const edy = y2 - c2y
      const elen = Math.hypot(edx, edy) || 1
      const ex = x2 - (edx / elen) * rb
      const ey = y2 - (edy / elen) * rb

      const midX = 0.125 * sx + 0.375 * c1x + 0.375 * c2x + 0.125 * ex
      const midY = 0.125 * sy + 0.375 * c1y + 0.375 * c2y + 0.125 * ey

      return {
        d: `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`,
        midX,
        midY,
        isCross: edge.kind === 'dep' && !isIntraTree,
      }
    }

    function computeCausalSet(targetId, edges) {
      const nodeIds = new Set([targetId])
      const edgeIds = new Set()

      const upQ = [targetId]
      const upSeen = new Set([targetId])
      while (upQ.length) {
        const cur = upQ.shift()
        for (const e of edges) {
          if (e.kind === 'relates_to') continue
          if (e.to === cur) {
            edgeIds.add(e.id)
            nodeIds.add(e.from)
            if (!upSeen.has(e.from)) { upSeen.add(e.from); upQ.push(e.from) }
          }
        }
      }

      const downQ = [targetId]
      const downSeen = new Set([targetId])
      while (downQ.length) {
        const cur = downQ.shift()
        for (const e of edges) {
          if (e.kind === 'relates_to') continue
          if (e.from === cur) {
            edgeIds.add(e.id)
            nodeIds.add(e.to)
            if (!downSeen.has(e.to)) { downSeen.add(e.to); downQ.push(e.to) }
          }
        }
      }

      // Highlight direct soft relations (relatesTo) touching targetId without exploding across unrelated trees
      for (const e of edges) {
        if (e.kind !== 'relates_to') continue
        if (e.from === targetId || e.to === targetId) {
          edgeIds.add(e.id)
          nodeIds.add(e.from)
          nodeIds.add(e.to)
        }
      }

      return { nodeIds, edgeIds }
    }

    function computeFitViewportForBox(box, vw, vh, opts = {}) {
      const { padX = 38, padY = 38, maxScale = 1.05, minScale = MIN_SCALE, verticalBias = 0.5 } = opts
      if (!box || vw <= 0 || vh <= 0) return { tx: 0, ty: 0, scale: 1 }
      const bw = Math.max(120, box.w)
      const bh = Math.max(100, box.h)
      const availW = Math.max(120, vw - padX * 2)
      const availH = Math.max(100, vh - padY * 2)
      const rawScale = Math.min(availW / bw, availH / bh)
      const scale = clamp(rawScale, minScale, maxScale)
      const tx = (vw - bw * scale) / 2 - box.x * scale
      const ty = (vh - bh * scale) * verticalBias - box.y * scale
      return {
        tx: Math.round(tx),
        ty: Math.round(ty),
        scale: Number(scale.toFixed(3)),
      }
    }

    function readLocalStorageJson(key, fallback) {
      if (typeof localStorage === 'undefined' || !key) return fallback
      try {
        const raw = localStorage.getItem(key)
        if (!raw) return fallback
        return JSON.parse(raw)
      } catch {
        return fallback
      }
    }

    function writeLocalStorageJson(key, value) {
      if (typeof localStorage === 'undefined' || !key) return
      try {
        localStorage.setItem(key, JSON.stringify(value))
      } catch {}
    }

    const CLIENT_BUILTIN_RULE_ROOTS = Object.freeze([
      {
        id: 'rule:completed',
        title: '已完成',
        description: '整棵子树已全部完工，默认在画布中收起为单个归档根。',
        builtin: true,
        enabled: true,
        scope: 'roots',
        foldFromMain: true,
        icon: 'check',
        color: '#10b981',
        match: { allStatuses: ['accepted'] },
      },
    ])
    const CLIENT_BUILTIN_RULE_ROOT_MAP = new Map(CLIENT_BUILTIN_RULE_ROOTS.map(r => [r.id, r]))

    function clientMatchesRule(match, { targetNode, subtreeNodes, nowMs }) {
      if (!match || typeof match !== 'object') return false
      const scopeNodes = subtreeNodes || [targetNode]
      const idSet = new Set(scopeNodes.map(n => n.id))
      if (Array.isArray(match.excludeNodeIds) && match.excludeNodeIds.includes(targetNode.id)) return false
      if (Array.isArray(match.nodeIds) && match.nodeIds.length > 0) {
        const wanted = new Set(match.nodeIds)
        if (!Array.from(idSet).some(id => wanted.has(id))) return false
      }
      if (match.excludePinned && scopeNodes.some(n => Boolean(n.pinned))) return false
      if (match.pinnedOnly && !scopeNodes.some(n => Boolean(n.pinned))) return false
      if (Array.isArray(match.statuses) && match.statuses.length > 0 && !match.statuses.includes(targetNode.status)) return false
      if (Array.isArray(match.allStatuses) && match.allStatuses.length > 0) {
        const allowed = new Set(match.allStatuses)
        if (!scopeNodes.every(n => allowed.has(n.status))) return false
      }
      if (Array.isArray(match.anyStatuses) && match.anyStatuses.length > 0) {
        const wanted = new Set(match.anyStatuses)
        if (!scopeNodes.some(n => wanted.has(n.status))) return false
      }
      if (Array.isArray(match.excludeStatuses) && match.excludeStatuses.length > 0) {
        const forbidden = new Set(match.excludeStatuses)
        if (scopeNodes.some(n => forbidden.has(n.status))) return false
      }
      if (typeof match.minRefCount === 'number' && match.minRefCount > 0) {
        const maxRef = Math.max(0, ...scopeNodes.map(n => Number(n.refCount || 0)))
        if (maxRef < match.minRefCount) return false
      }
      if (typeof match.dormantDays === 'number' && match.dormantDays > 0) {
        const latestMs = Math.max(0, ...scopeNodes.map(n => Math.max(Date.parse(n.updatedAt || '') || 0, Date.parse(n.createdAt || '') || 0)))
        if (!latestMs || (nowMs - latestMs) < match.dormantDays * 86400000) return false
      }
      if (typeof match.titleContains === 'string' && match.titleContains.trim()) {
        const needle = match.titleContains.trim().toLowerCase()
        if (!scopeNodes.some(n => `${n.title || ''} ${n.summary || ''}`.toLowerCase().includes(needle))) return false
      }
      return true
    }

    function evaluateClientRuleRoots(snapshot, extraRuleDefs = [], nowMs = Date.now()) {
      const nodes = snapshot?.nodes ?? []
      const byId = new Map(nodes.map(n => [n.id, n]))
      const childrenOf = new Map()
      for (const n of nodes) childrenOf.set(n.id, [])
      for (const n of nodes) {
        if (n.parentId && byId.has(n.parentId) && n.parentId !== n.id) {
          childrenOf.get(n.parentId).push(n.id)
        }
      }
      const collectDesc = (id, seen = new Set([id])) => {
        const out = []
        for (const cid of childrenOf.get(id) || []) {
          if (seen.has(cid)) continue
          seen.add(cid)
          const ch = byId.get(cid)
          if (ch) {
            out.push(ch)
            out.push(...collectDesc(cid, seen))
          }
        }
        return out
      }
      const rootNodes = nodes.filter(n => !n.parentId || !byId.has(n.parentId))

      // Filter out any legacy removed built-in rule roots (only rule:completed is built-in now)
      const rawBackendRules = Array.isArray(snapshot?.ruleRoots)
        ? snapshot.ruleRoots.filter(r => r && (!r.builtin || CLIENT_BUILTIN_RULE_ROOT_MAP.has(r.id)))
        : []
      const hasBackendRules = rawBackendRules.length > 0
      const rawBaseDefs = Array.isArray(snapshot?.ruleRootDefs) && snapshot.ruleRootDefs.length > 0
        ? snapshot.ruleRootDefs.filter(d => d && (!d.builtin || CLIENT_BUILTIN_RULE_ROOT_MAP.has(d.id)))
        : CLIENT_BUILTIN_RULE_ROOTS
      const baseDefs = rawBaseDefs.length > 0 ? rawBaseDefs : CLIENT_BUILTIN_RULE_ROOTS
      const mergedDefs = []
      const seenDefIds = new Set()
      for (const d of baseDefs) {
        if (!d || !d.id || seenDefIds.has(d.id)) continue
        seenDefIds.add(d.id)
        mergedDefs.push(d)
      }
      for (const d of (Array.isArray(extraRuleDefs) ? extraRuleDefs : [])) {
        if (!d || !d.id || seenDefIds.has(d.id)) continue
        seenDefIds.add(d.id)
        mergedDefs.push(d)
      }

      if (hasBackendRules && (!Array.isArray(extraRuleDefs) || extraRuleDefs.length === 0)) {
        return rawBackendRules
      }

      const evaluated = []
      for (const def of mergedDefs) {
        const matchedRootIds = []
        const matchedNodeIdSet = new Set()
        const items = []
        if (def.enabled !== false) {
          if (def.scope === 'nodes') {
            for (const n of nodes) {
              if (clientMatchesRule(def.match, { targetNode: n, subtreeNodes: [n], nowMs })) {
                matchedNodeIdSet.add(n.id)
                items.push({
                  id: n.id,
                  title: n.title,
                  status: n.status,
                  parentId: n.parentId ?? null,
                  totalCount: 1,
                  descendantCount: 0,
                  acceptedCount: n.status === 'accepted' ? 1 : 0,
                  refCount: Number(n.refCount || 0),
                  updatedAt: n.updatedAt || n.createdAt || '',
                })
              }
            }
          } else {
            for (const root of rootNodes) {
              const desc = collectDesc(root.id)
              const subtree = [root, ...desc]
              if (clientMatchesRule(def.match, { targetNode: root, subtreeNodes: subtree, nowMs })) {
                matchedRootIds.push(root.id)
                for (const s of subtree) matchedNodeIdSet.add(s.id)
                const acceptedCount = subtree.filter(s => s.status === 'accepted').length
                const latestUpdatedAt = subtree.map(s => String(s.updatedAt || s.createdAt || '')).sort().pop() || ''
                items.push({
                  id: root.id,
                  title: root.title,
                  status: root.status,
                  totalCount: subtree.length,
                  descendantCount: desc.length,
                  acceptedCount,
                  refCount: Number(root.refCount || 0),
                  updatedAt: latestUpdatedAt,
                  descendantIds: desc.map(d => d.id),
                })
              }
            }
          }
        }
        items.sort((a, b) => (
          def.id === 'rule:foundations' && b.refCount !== a.refCount
            ? b.refCount - a.refCount
            : String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
        ))
        evaluated.push({
          ...def,
          matchedRootIds,
          matchedNodeIds: Array.from(matchedNodeIdSet),
          totalTrees: def.scope === 'nodes' ? 0 : matchedRootIds.length,
          totalNodes: matchedNodeIdSet.size,
          items,
        })
      }
      return evaluated
    }

    function formatRuleMatchSummary(rule) {
      if (!rule) return ''
      const stLabel = (s) => STATUS_META[s]?.short || STATUS_META[s]?.label || s
      const parts = []
      const m = rule.match || {}
      if (Array.isArray(m.allStatuses) && m.allStatuses.length > 0) parts.push(`整树全部 ${m.allStatuses.map(stLabel).join('/')}`)
      if (Array.isArray(m.statuses) && m.statuses.length > 0) parts.push(`状态 ${m.statuses.map(stLabel).join('/')}`)
      if (Array.isArray(m.anyStatuses) && m.anyStatuses.length > 0) parts.push(`含 ${m.anyStatuses.map(stLabel).join('/')}`)
      if (m.dormantDays) parts.push(`>${m.dormantDays}天未动`)
      if (m.minRefCount) parts.push(`引用≥${m.minRefCount}`)
      if (m.titleContains) parts.push(`含「${m.titleContains}」`)
      if (Array.isArray(m.nodeIds) && m.nodeIds.length > 0) parts.push(`指定 ${m.nodeIds.length} 项`)
      if (m.excludePinned) parts.push('排除置顶')
      parts.push(rule.foldFromMain ? '从主画布收纳' : '跨树引用视图')
      return parts.join(' · ')
    }

    const MAX_FREE_OPEN_VISIBLE = 6
    const CLIENT_HOT_PRIMARY_STATUSES = new Set(['running', 'needs_decision', 'correction', 'blocked'])
    const CLIENT_WARM_WINDOW_MS = 24 * 60 * 60 * 1000

    function computeClientNodeHeatMap(nodes, nowMs = Date.now()) {
      const list = Array.isArray(nodes) ? nodes : []
      const byId = new Map(list.map(n => [n.id, n]))
      const refCountById = new Map()
      for (const n of list) {
        const referenced = new Set()
        for (const depId of n.dependsOn ?? []) {
          if (depId && depId !== n.id && byId.has(depId)) referenced.add(depId)
        }
        for (const relId of n.relatesTo ?? []) {
          if (relId && relId !== n.id && byId.has(relId)) referenced.add(relId)
        }
        for (const tid of referenced) {
          refCountById.set(tid, (refCountById.get(tid) ?? 0) + 1)
        }
      }
      const primaryHot = new Set()
      for (const n of list) {
        if (!n || n.archivedReason) continue
        if (CLIENT_HOT_PRIMARY_STATUSES.has(n.status) || Boolean(n.pinned)) primaryHot.add(n.id)
      }
      const hotIds = new Set(primaryHot)
      for (const hid of primaryHot) {
        const hn = byId.get(hid)
        if (!hn) continue
        for (const rid of [...(hn.relatesTo ?? []), ...(hn.dependsOn ?? [])]) {
          if (rid && byId.has(rid) && !byId.get(rid).archivedReason) hotIds.add(rid)
        }
      }
      const heatById = new Map()
      for (const n of list) {
        if (!n) continue
        if (n.archivedReason) {
          heatById.set(n.id, 'cold')
        } else if (hotIds.has(n.id)) {
          heatById.set(n.id, 'hot')
        } else if (n.status === 'debt') {
          heatById.set(n.id, 'warm')
        } else if (n.status === 'accepted') {
          const rc = typeof n.refCount === 'number' ? n.refCount : (refCountById.get(n.id) ?? 0)
          const t = Math.max(Date.parse(n.updatedAt || '') || 0, Date.parse(n.createdAt || '') || 0)
          const isRecent = t > 0 && (nowMs - t) <= CLIENT_WARM_WINDOW_MS
          heatById.set(n.id, (rc > 0 || isRecent) ? 'warm' : 'cold')
        } else {
          heatById.set(n.id, 'cold')
        }
      }
      return heatById
    }

    function buildCanvasViewSnapshot(snapshot, opts = {}) {
      const toSet = (raw) => (
        raw && typeof raw !== 'string' && typeof raw[Symbol.iterator] === 'function'
          ? new Set(raw)
          : new Set()
      )
      const collapsedIds = toSet(opts.collapsedIds)
      const expandedOverrideIds = toSet(opts.expandedOverrideIds)
      const expandedRuleIds = toSet(opts.expandedRuleIds)
      const foldCompletedRoots = opts.foldCompletedRoots !== false
      const foldRuleRoots = opts.foldRuleRoots !== undefined ? Boolean(opts.foldRuleRoots) : foldCompletedRoots
      const autoCollapseCompletedSubtrees = opts.autoCollapseCompletedSubtrees !== false
      const freeOpenExpanded = Boolean(opts.freeOpenExpanded)
      const maxFreeOpenVisible = typeof opts.maxFreeOpenVisible === 'number' && opts.maxFreeOpenVisible > 0
        ? Math.floor(opts.maxFreeOpenVisible)
        : MAX_FREE_OPEN_VISIBLE

      const nodes = snapshot?.nodes ?? []
      const openItems = snapshot?.open ?? []
      const edges = snapshot?.edges ?? []

      const byId = new Map(nodes.map(n => [n.id, n]))
      const childrenOf = new Map()
      for (const n of nodes) childrenOf.set(n.id, [])
      for (const n of nodes) {
        if (n.parentId && byId.has(n.parentId) && n.parentId !== n.id) {
          childrenOf.get(n.parentId).push(n.id)
        }
      }

      const descendantsOf = new Map()
      const descendantStats = {}
      const collectDescendants = (id, seen = new Set()) => {
        const out = []
        const kids = childrenOf.get(id) || []
        for (const cid of kids) {
          if (seen.has(cid)) continue
          seen.add(cid)
          const child = byId.get(cid)
          if (child) {
            out.push(child)
            out.push(...collectDescendants(cid, seen))
          }
        }
        return out
      }

      for (const n of nodes) {
        const desc = collectDescendants(n.id, new Set([n.id]))
        descendantsOf.set(n.id, desc)
        const acceptedCount = desc.filter(d => d.status === 'accepted').length
        const directKids = childrenOf.get(n.id) || []
        const allChildrenAccepted = directKids.length > 0 && desc.length > 0 && desc.every(d => d.status === 'accepted')
        descendantStats[n.id] = {
          total: desc.length,
          accepted: acceptedCount,
          hasChildren: directKids.length > 0,
          allChildrenAccepted,
          allAccepted: n.status === 'accepted' && desc.every(d => d.status === 'accepted'),
        }
      }

      // Evaluate unified archive Rule Roots (only rule:completed is built-in; custom foldFromMain rules also render on canvas)
      const ruleRoots = evaluateClientRuleRoots(snapshot, opts.extraRuleDefs, opts.nowMs)
      const activeArchiveRules = ruleRoots.filter(rule => (
        rule &&
        rule.enabled !== false &&
        rule.scope === 'roots' &&
        rule.foldFromMain &&
        ((Array.isArray(rule.matchedRootIds) && rule.matchedRootIds.length > 0) || !rule.builtin)
      ))

      const foldedRootIds = new Set()
      const foldedRuleNodeIds = new Set()
      const attachedRootToArchive = new Map()
      const archiveRootNodes = []
      const archiveEdges = []

      if (foldRuleRoots) {
        for (const rule of activeArchiveRules) {
          const matchedRoots = (rule.matchedRootIds || []).filter(rid => byId.has(rid))
          const isExpanded = expandedRuleIds.has(rule.id)
          archiveRootNodes.push({
            id: rule.id,
            title: rule.title,
            summary: rule.description || '',
            status: 'archive_root',
            isRuleRoot: true,
            ruleRoot: rule,
            parentId: null,
            belongsTo: null,
            dependsOn: [],
            relatesTo: [],
            icon: rule.icon || (rule.id === 'rule:completed' ? 'check' : 'archive'),
            color: rule.color || '#10b981',
            archiveCollapsed: !isExpanded,
            archiveTotalTrees: matchedRoots.length,
            archiveTotalNodes: rule.totalNodes ?? 0,
            matchedRootIds: matchedRoots,
            updatedAt: snapshot?.updatedAt || '',
          })
          if (isExpanded) {
            for (const rid of matchedRoots) {
              if (!attachedRootToArchive.has(rid)) {
                attachedRootToArchive.set(rid, rule.id)
                archiveEdges.push({
                  id: `archive:${rule.id}->${rid}`,
                  from: rule.id,
                  to: rid,
                  kind: 'archive_owner',
                })
              }
            }
          } else {
            for (const rid of matchedRoots) {
              foldedRootIds.add(rid)
            }
          }
        }
        // Only hide a matched root if it is not attached to an expanded archive root
        for (const rid of [...foldedRootIds]) {
          if (attachedRootToArchive.has(rid)) {
            foldedRootIds.delete(rid)
            continue
          }
          foldedRuleNodeIds.add(rid)
          for (const d of descendantsOf.get(rid) || []) {
            foldedRuleNodeIds.add(d.id)
          }
        }
      }

      // Backward-compatible trophySummary derived from the 'rule:completed' rule root
      const completedRule = ruleRoots.find(r => r.id === 'rule:completed')
      const trophyTrees = []
      const trophyNodeIds = new Set()
      const completedRootIds = completedRule?.matchedRootIds ?? []
      for (const rid of completedRootIds) {
        const root = byId.get(rid)
        if (!root) continue
        const desc = descendantsOf.get(root.id) || []
        trophyTrees.push({
          root,
          descendants: desc,
          totalCount: 1 + desc.length,
        })
        trophyNodeIds.add(root.id)
        for (const d of desc) trophyNodeIds.add(d.id)
      }
      trophyTrees.sort((a, b) => {
        const ta = String(a.root.updatedAt || a.root.createdAt || '')
        const tb = String(b.root.updatedAt || b.root.createdAt || '')
        return tb.localeCompare(ta)
      })

      // Effective collapsed parent set: manual collapses + auto-collapsed all-children-accepted subtrees (unless manually expanded)
      const effectiveCollapsedIds = new Set()
      const autoCollapsedIds = new Set()
      for (const n of nodes) {
        const stat = descendantStats[n.id]
        if (!stat?.hasChildren) continue
        if (collapsedIds.has(n.id)) {
          effectiveCollapsedIds.add(n.id)
        } else if (autoCollapseCompletedSubtrees && n.kind !== 'intent' && stat.allChildrenAccepted && !expandedOverrideIds.has(n.id)) {
          effectiveCollapsedIds.add(n.id)
          autoCollapsedIds.add(n.id)
        }
      }

      // Derive lightweight liminal (uncategorized / cross-direction) hints when intent nodes exist
      const liminalById = new Map()
      const intentNodes = nodes.filter(n => n.kind === 'intent')
      if (intentNodes.length > 0) {
        const intentIdSet = new Set(intentNodes.map(n => n.id))
        const containerIntentSet = new Set()
        for (const n of intentNodes) {
          if ((childrenOf.get(n.id) || []).some(cid => intentIdSet.has(cid))) {
            containerIntentSet.add(n.id)
          }
        }
        const inboundIntents = new Map()
        for (const intentNode of intentNodes) {
          for (const refId of [...(intentNode.relatesTo || []), ...(intentNode.dependsOn || [])]) {
            if (!byId.has(refId) || intentIdSet.has(refId)) continue
            if (!inboundIntents.has(refId)) inboundIntents.set(refId, new Set())
            inboundIntents.get(refId).add(intentNode.id)
          }
        }
        const isAnc = (ancId, nodeId) => {
          let cur = byId.get(nodeId)?.parentId || null
          const seen = new Set([nodeId])
          while (cur && !seen.has(cur)) {
            if (cur === ancId) return true
            seen.add(cur)
            cur = byId.get(cur)?.parentId || null
          }
          return false
        }
        for (const n of nodes) {
          if (intentIdSet.has(n.id)) continue
          const uncategorized = Boolean(n.parentId && containerIntentSet.has(n.parentId))
          const rawDirs = new Set()
          let cur = n.parentId
          const seen = new Set([n.id])
          while (cur && !seen.has(cur)) {
            seen.add(cur)
            const anc = byId.get(cur)
            if (!anc) break
            if (intentIdSet.has(anc.id)) {
              if (!containerIntentSet.has(anc.id)) rawDirs.add(anc.id)
              break
            }
            cur = anc.parentId
          }
          for (const refId of [...(n.relatesTo || []), ...(n.dependsOn || [])]) {
            if (intentIdSet.has(refId)) rawDirs.add(refId)
          }
          const inb = inboundIntents.get(n.id)
          if (inb) for (const id of inb) rawDirs.add(id)
          const dirIds = Array.from(rawDirs).filter(id => (
            !containerIntentSet.has(id) || !Array.from(rawDirs).some(o => o !== id && isAnc(id, o))
          ))
          const crossDirection = dirIds.length >= 2
          if (uncategorized || crossDirection) {
            liminalById.set(n.id, {
              uncategorized,
              crossDirection,
              directions: dirIds.map(id => ({ id, title: byId.get(id)?.title || id })),
            })
          }
        }
      }

      const hiddenNodeIds = new Set()
      for (const id of foldedRuleNodeIds) hiddenNodeIds.add(id)
      for (const cid of effectiveCollapsedIds) {
        if (!byId.has(cid) || hiddenNodeIds.has(cid)) continue
        for (const desc of descendantsOf.get(cid) || []) {
          hiddenNodeIds.add(desc.id)
        }
      }

      const heatById = computeClientNodeHeatMap(nodes, typeof opts.nowMs === 'number' ? opts.nowMs : Date.now())

      const visibleRealNodes = nodes
        .filter(n => !hiddenNodeIds.has(n.id))
        .map(n => {
          const archiveParentId = attachedRootToArchive.get(n.id)
          const heat = n.heat || heatById.get(n.id) || 'cold'
          return archiveParentId
            ? { ...n, heat, parentId: archiveParentId, archivedUnderRuleId: archiveParentId }
            : (n.heat ? n : { ...n, heat })
        })
      const visibleNodes = [...visibleRealNodes, ...archiveRootNodes]
      const visibleNodeIdSet = new Set(visibleNodes.map(n => n.id))

      // Keep anchored opens beside their visible anchor nodes; gently cap unanchored free opens when > maxFreeOpenVisible
      const anchoredVisibleOpens = []
      const freeOpens = []
      for (let i = 0; i < openItems.length; i++) {
        const o = openItems[i]
        if (o.anchorNodeId && visibleNodeIdSet.has(o.anchorNodeId)) {
          anchoredVisibleOpens.push(o)
        } else {
          freeOpens.push({ item: o, idx: i, ts: Date.parse(o.createdAt || '') || 0 })
        }
      }

      let visibleOpenItems = [...anchoredVisibleOpens]
      let hiddenFreeOpenCount = 0
      if (freeOpens.length > maxFreeOpenVisible) {
        const sortedFree = [...freeOpens].sort((a, b) => (b.ts - a.ts) || (a.idx - b.idx))
        hiddenFreeOpenCount = sortedFree.length - maxFreeOpenVisible
        if (freeOpenExpanded) {
          visibleOpenItems = [
            ...anchoredVisibleOpens,
            ...sortedFree.map(x => x.item),
            {
              id: 'open:more',
              title: '收起灵感',
              anchorNodeId: null,
              isOpenOverflow: true,
              overflowAction: 'collapse',
              overflowCount: hiddenFreeOpenCount,
            },
          ]
        } else {
          visibleOpenItems = [
            ...anchoredVisibleOpens,
            ...sortedFree.slice(0, maxFreeOpenVisible).map(x => x.item),
            {
              id: 'open:more',
              title: `+${hiddenFreeOpenCount} 条灵感`,
              anchorNodeId: null,
              isOpenOverflow: true,
              overflowAction: 'expand',
              overflowCount: hiddenFreeOpenCount,
            },
          ]
        }
      } else {
        visibleOpenItems = [...anchoredVisibleOpens, ...freeOpens.map(x => x.item)]
      }

      const visibleIdSet = new Set(visibleNodeIdSet)
      for (const o of visibleOpenItems) visibleIdSet.add(o.id)
      const visibleEdges = [
        ...edges.filter(e => visibleIdSet.has(e.from) && visibleIdSet.has(e.to)),
        ...archiveEdges.filter(e => visibleIdSet.has(e.from) && visibleIdSet.has(e.to)),
      ]

      const viewSnapshot = snapshot
        ? {
            ...snapshot,
            nodes: visibleNodes,
            open: visibleOpenItems,
            edges: visibleEdges,
          }
        : snapshot

      return {
        viewSnapshot,
        heatById,
        liminalById,
        hiddenFreeOpenCount,
        descendantStats,
        hiddenNodeIds,
        effectiveCollapsedIds,
        autoCollapsedIds,
        ruleRoots,
        archiveRootNodes,
        foldedRootIds,
        foldedRuleNodeIds,
        trophySummary: {
          trees: trophyTrees,
          totalNodes: trophyNodeIds.size,
          nodeIds: trophyNodeIds,
        },
      }
    }

    function formatEvidenceList(node) {
      if (!node) return ''
      const out = []
      const push = (val) => {
        if (!val) return
        if (typeof val === 'string') {
          for (const seg of val.split(/[,;\n]+/)) {
            const s = seg.trim()
            if (s && !out.includes(s)) out.push(s)
          }
        } else if (Array.isArray(val)) {
          for (const item of val) push(item)
        } else if (typeof val === 'object') {
          push(val.path || val.reportPath || val.raw || val.file)
        }
      }
      push(node.evidence)
      push(node.verifiedEvidence)
      if (out.length === 0) push(node.handoffPath)
      if (out.length === 0 && Array.isArray(node.inspections)) {
        const done = [...node.inspections].reverse().find(i => i?.status === 'completed' && i?.reportPath)
        if (done) push(done.reportPath)
      }
      return out.join(', ')
    }

    /* ======================================================================
       HTTP CLIENT HELPER (Single Source of Truth Host API)
       ====================================================================== */
    let cachedUiBossToken = ''

    function captureUiToken(resp) {
      try {
        const tok = resp?.headers?.get?.('x-dsh-intent-tree-ui-token')
        if (tok && tok.trim()) cachedUiBossToken = tok.trim()
      } catch {}
    }

    async function apiGet(url) {
      const resp = await fetch(url, { credentials: 'same-origin' })
      captureUiToken(resp)
      const data = await resp.json().catch(() => ({ ok: false, error: { code: 'BAD_JSON', message: 'Invalid JSON response' } }))
      if (!resp.ok || data.ok === false) {
        const err = new Error(data?.error?.message || `HTTP ${resp.status}`)
        err.code = data?.error?.code || `HTTP_${resp.status}`
        err.details = data?.error?.details
        err.status = resp.status
        throw err
      }
      return data
    }

    async function apiPost(endpoint, payload, { retriedToken = false } = {}) {
      if (!cachedUiBossToken) {
        try {
          await apiGet('/api/dsh-intent-tree.workspaces')
        } catch {}
      }
      const headers = {
        'content-type': 'application/json',
        'x-dsh-intent-tree-source': 'web-ui',
      }
      if (cachedUiBossToken) {
        headers['x-dsh-intent-tree-ui-token'] = cachedUiBossToken
      }
      const resp = await fetch(endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(payload),
      })
      captureUiToken(resp)
      const data = await resp.json().catch(() => ({ ok: false, error: { code: 'BAD_JSON', message: 'Invalid JSON response' } }))
      if (resp.status === 403 && !retriedToken) {
        // Host restarts rotate the in-memory UI token; refresh it once transparently and retry.
        cachedUiBossToken = ''
        try {
          await apiGet('/api/dsh-intent-tree.workspaces')
        } catch {}
        if (cachedUiBossToken) {
          return apiPost(endpoint, payload, { retriedToken: true })
        }
      }
      if (!resp.ok || data.ok === false) {
        const err = new Error(data?.error?.message || `HTTP ${resp.status}`)
        err.code = data?.error?.code || `HTTP_${resp.status}`
        err.details = data?.error?.details
        err.status = resp.status
        throw err
      }
      return data
    }

    async function apiAction(payload) {
      return apiPost('/api/dsh-intent-tree.action', payload)
    }

    async function apiMutate(payload) {
      return apiPost('/api/dsh-intent-tree.mutate', payload)
    }

    async function apiSaveViewState(payload) {
      try {
        return await apiPost('/api/dsh-intent-tree.view', payload)
      } catch (err) {
        const isNotFound = err?.status === 404 || err?.code === 'HTTP_404' || err?.code === 'NOT_FOUND'
        if (isNotFound) {
          // Pre-restart fallback: ignore missing /view route on older Host builds only.
          return null
        }
        console.warn('[dsh-workspace-intent-tree] Failed to save view state:', err)
        throw err
      }
    }

    async function apiResolveAnchor({ sessionId, quote = '', callId = null, createdAt = null, role = '' } = {}) {
      if (!isClientDispatchableSessionId(sessionId)) return null
      const params = new URLSearchParams()
      params.set('sessionId', String(sessionId).trim())
      if (quote) params.set('quote', String(quote).slice(0, 260))
      if (callId) params.set('callId', String(callId).trim())
      if (createdAt) params.set('createdAt', String(createdAt))
      if (role) params.set('role', String(role))
      try {
        const res = await apiGet(`/api/dsh-intent-tree.resolve-anchor?${params.toString()}`)
        return res?.anchor || null
      } catch {
        return null
      }
    }

    function shortSessionLabel(sessionId) {
      if (!sessionId || typeof sessionId !== 'string') return ''
      const s = sessionId.trim()
      if (s.length <= 8) return s
      return s.slice(-6)
    }

    function formatAnchorJumpLabel(anchor, { fallbackLabel = '定位', originSessionId = null } = {}) {
      const sid = anchor?.sessionId || null
      const turn = Number.isInteger(anchor?.turn) && anchor.turn > 0 ? anchor.turn : null
      const crossSession = Boolean(sid && originSessionId && sid !== originSessionId)
      if (crossSession && turn) return `${shortSessionLabel(sid)}·T${turn} ↗`
      if (crossSession) return `会话 ${shortSessionLabel(sid)} ↗`
      if (turn) return `T${turn} ↗`
      return `${fallbackLabel} ↗`
    }

    function formatAnchorTooltip(anchor, fallbackSessionId = null) {
      const sid = anchor?.sessionId || fallbackSessionId || ''
      const parts = []
      if (sid) parts.push(`会话 ${sid}`)
      if (Number.isInteger(anchor?.turn) && anchor.turn > 0) {
        parts.push(
          Number.isInteger(anchor?.step) && anchor.step > 0
            ? `第 ${anchor.turn} 轮 · 第 ${anchor.step} 步`
            : `第 ${anchor.turn} 轮`,
        )
      }
      if (anchor?.timestamp) {
        parts.push(String(anchor.timestamp).slice(0, 19).replace('T', ' '))
      }
      return parts.length > 0 ? `跳转到：${parts.join(' · ')}` : '跳转到来源位置'
    }

    function formatStatusTagZh(raw) {
      if (!raw || typeof raw !== 'string') return ''
      if (raw.startsWith('archived:')) {
        const reason = raw.slice('archived:'.length)
        if (reason === 'merged') return '已合并'
        if (reason === 'failed') return '已失败'
        return '已取消'
      }
      return STATUS_META[raw]?.label || raw
    }

    function formatStatusActionPrefix(action, status) {
      if (action === 'finished' || status === 'accepted') return '完工于'
      if (action === 'decided') return '拍板于'
      if (action === 'archived') return '归档于'
      if (action === 'assigned') return '开工于'
      return '变更于'
    }

    function formatShortTimestamp(iso) {
      if (!iso || typeof iso !== 'string') return ''
      const d = new Date(iso)
      if (Number.isNaN(d.getTime())) return iso.slice(5, 16).replace('T', ' ')
      const pad = (n) => String(n).padStart(2, '0')
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
    }

    function formatHistoryEntryDesc(entry) {
      if (!entry || typeof entry !== 'object') return ''
      const toZh = formatStatusTagZh(entry.to)
      if (entry.action === 'created') return `创建为 ${toZh}`
      if (entry.action === 'decided') return `拍板 → ${toZh}`
      if (entry.action === 'finished') return `验收完工`
      if (entry.action === 'archived') return `归档（${toZh}）`
      const fromZh = formatStatusTagZh(entry.from)
      return fromZh ? `${fromZh} → ${toZh}` : `→ ${toZh}`
    }

    function splitCompositeQuotes(rawQuote) {
      if (typeof rawQuote !== 'string') return []
      const trimmed = rawQuote.trim()
      if (!trimmed) return []
      if (!/[｜|]/.test(trimmed)) return [trimmed]
      const parts = trimmed.split(/\s*[｜|]\s*/).map(s => s.trim()).filter(Boolean)
      const meaningful = parts.filter(s => s.length >= 6)
      return meaningful.length >= 2 ? parts : [trimmed]
    }

    function normalizeClientMatchText(text) {
      if (typeof text !== 'string') return ''
      return text
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .replace(/[「」『』“”"'`~*_#<>]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase()
    }

    function isOutsideIntentPanels(el) {
      if (!el || typeof el.closest !== 'function') return true
      return !el.closest('.dsh-it-root, [data-intent-tree-root], [data-node-tree-root]')
    }

    function isElementVisiblyShown(el) {
      if (!el) return false
      if (typeof el.closest === 'function' && el.closest('[data-turn-process-hidden], [hidden]')) {
        return false
      }
      return true
    }

    function scoreClientTextMatch(needleNorm, hayNorm) {
      if (!needleNorm || !hayNorm) return 0
      if (hayNorm === needleNorm) return 1000
      if (hayNorm.includes(needleNorm)) return 800 + Math.min(180, needleNorm.length)
      const clean = needleNorm.replace(/…+$/g, '').trim()
      if (clean.length >= 8) {
        const head = clean.slice(0, Math.min(28, clean.length))
        if (hayNorm.includes(head)) return 620 + head.length
        const midStart = Math.floor(clean.length / 3)
        const mid = clean.slice(midStart, midStart + Math.min(24, clean.length - midStart))
        if (mid.length >= 8 && hayNorm.includes(mid)) return 560 + mid.length
      }
      return 0
    }

    function escapeAttrVal(value) {
      const str = String(value ?? '')
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        return CSS.escape(str)
      }
      return str.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    }

    function findChatElementForAnchor(anchor, doc = (typeof document !== 'undefined' ? document : null)) {
      if (!anchor || !doc || typeof doc.querySelectorAll !== 'function') return null
      const pickVisible = (selector) => {
        const list = Array.from(doc.querySelectorAll(selector)).filter(isOutsideIntentPanels)
        if (list.length === 0) return null
        return list.find(isElementVisiblyShown) || list[0]
      }

      // 1. Exact tool callId anchor
      if (anchor.callId) {
        const callEl = pickVisible(`[data-chat-call-id="${escapeAttrVal(anchor.callId)}"]`)
        if (callEl) {
          if (isElementVisiblyShown(callEl)) return callEl
          const turnWrap = typeof callEl.closest === 'function' ? callEl.closest('[data-chat-turn]') : null
          if (turnWrap && isOutsideIntentPanels(turnWrap)) return turnWrap
        }
      }

      // 2. Exact messageId anchor
      if (anchor.messageId) {
        const esc = escapeAttrVal(anchor.messageId)
        const msgEl = pickVisible(`[data-chat-message-id="${esc}"], [data-message-id="${esc}"], [data-placement-id="${esc}"]`)
        if (msgEl) return msgEl
      }

      const turn = Number.isInteger(anchor.turn) && anchor.turn > 0 ? anchor.turn : null
      const excerptNorm = normalizeClientMatchText(anchor.excerpt || '')

      // 3. Turn + role matching
      if (turn !== null) {
        if (anchor.role === 'user') {
          const userEls = Array.from(
            doc.querySelectorAll(
              `[data-chat-turn="${turn}"][data-chat-flow-kind="user"], [data-chat-turn="${turn}"][data-chat-flow-kind="steering"], [data-chat-turn="${turn}"] [data-message-role="user"]`,
            ),
          ).filter(isOutsideIntentPanels)
          if (userEls.length > 0) {
            if (excerptNorm) {
              let bestEl = userEls[0]
              let bestScore = -1
              for (const el of userEls) {
                const sc = scoreClientTextMatch(excerptNorm, normalizeClientMatchText(el.textContent || ''))
                if (sc > bestScore) {
                  bestScore = sc
                  bestEl = el
                }
              }
              return bestEl
            }
            return userEls[0]
          }
        }
        if (anchor.role === 'tool') {
          const procEl = pickVisible(`[data-chat-turn="${turn}"][data-chat-flow-kind="turn-process"]`)
          if (procEl) return procEl
        }
        const respEl = pickVisible(`[data-chat-turn="${turn}"][data-chat-group-part="response"]`)
        if (respEl) return respEl
        const anyTurnEl = pickVisible(`[data-chat-turn="${turn}"]`)
        if (anyTurnEl) return anyTurnEl
      }

      // 4. Excerpt fallback across rendered chat message elements
      if (excerptNorm && excerptNorm.length >= 6) {
        const selector = anchor.role === 'user'
          ? '[data-chat-flow-kind="user"], [data-chat-flow-kind="steering"], [data-message-role="user"], [data-message-bubble]'
          : '[data-chat-flow-kind], [data-message-role], [data-message-bubble]'
        const candidates = Array.from(doc.querySelectorAll(selector)).filter(isOutsideIntentPanels)
        let bestEl = null
        let bestScore = 0
        for (const el of candidates) {
          const sc = scoreClientTextMatch(excerptNorm, normalizeClientMatchText(el.textContent || ''))
          if (sc > bestScore) {
            bestScore = sc
            bestEl = el
          }
        }
        if (bestEl && bestScore >= 560) return bestEl
      }

      return null
    }

    let activeAnchorLocatorCleanup = null
    function locateAndScrollToAnchor(anchor, { timeoutMs = 3500, doc = (typeof document !== 'undefined' ? document : null) } = {}) {
      if (typeof activeAnchorLocatorCleanup === 'function') {
        try { activeAnchorLocatorCleanup() } catch {}
        activeAnchorLocatorCleanup = null
      }
      if (!anchor || !doc) return false

      const highlightAndScroll = (el) => {
        try {
          if (typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
          }
          if (el.classList) {
            el.classList.remove('dsh-it-jump-highlight')
            // Force reflow so repeated clicks replay animation
            void el.offsetWidth
            el.classList.add('dsh-it-jump-highlight')
            setTimeout(() => {
              try { el.classList.remove('dsh-it-jump-highlight') } catch {}
            }, 2600)
          }
        } catch {}
      }

      const immediate = findChatElementForAnchor(anchor, doc)
      if (immediate) {
        highlightAndScroll(immediate)
        return true
      }

      let finished = false
      let observer = null
      let pollTimer = null
      let stopTimer = null

      const cleanup = () => {
        if (finished) return
        finished = true
        if (observer) {
          try { observer.disconnect() } catch {}
          observer = null
        }
        if (pollTimer) {
          clearInterval(pollTimer)
          pollTimer = null
        }
        if (stopTimer) {
          clearTimeout(stopTimer)
          stopTimer = null
        }
        if (activeAnchorLocatorCleanup === cleanup) {
          activeAnchorLocatorCleanup = null
        }
      }

      const tryFind = () => {
        if (finished) return
        const found = findChatElementForAnchor(anchor, doc)
        if (found) {
          cleanup()
          highlightAndScroll(found)
        }
      }

      activeAnchorLocatorCleanup = cleanup
      if (typeof MutationObserver === 'function' && doc.body) {
        try {
          observer = new MutationObserver(tryFind)
          observer.observe(doc.body, { childList: true, subtree: true })
        } catch {}
      }
      pollTimer = setInterval(tryFind, 120)
      stopTimer = setTimeout(cleanup, timeoutMs)
      return false
    }

    /* ======================================================================
       FEDERATED GLOBAL INTENT TREE ENGINE & EMBEDDED GUILD HUB CLIENT
       ====================================================================== */
    const GLOBAL_WORKSPACE_ID = '__global__'
    const GLOBAL_VIEW_STORAGE_KEY = 'dsh-it:global-view-state'
    const GLOBAL_TRUNK_ROOT_ID = 'fed:global'
    const ARCHIVE_WORKSPACES_ROOT_ID = 'fed:archive-workspaces'
    const MAX_FEDERATED_TRUNK_OPENS = 3

    function parseCrossWorkspaceRef(raw) {
      if (typeof raw !== 'string') return null
      const trimmed = raw.trim()
      if (!trimmed.startsWith('ws:')) return null
      const rest = trimmed.slice(3)
      const sepIdx = rest.lastIndexOf('::')
      if (sepIdx <= 0) return null
      const workspace = rest.slice(0, sepIdx).trim()
      const nodeId = rest.slice(sepIdx + 2).trim()
      if (!workspace || !nodeId) return null
      return {
        workspace,
        nodeId,
        raw: `ws:${workspace}::${nodeId}`,
      }
    }

    function parseFederatedNodeId(raw) {
      if (typeof raw !== 'string') return null
      const trimmed = raw.trim()
      if (!trimmed.startsWith('fed:node:') && !trimmed.startsWith('fed:open:')) return null
      const prefixLen = trimmed.startsWith('fed:node:') ? 9 : 9
      const rest = trimmed.slice(prefixLen)
      const sepIdx = rest.lastIndexOf('::')
      if (sepIdx <= 0) return null
      const workspace = rest.slice(0, sepIdx).trim()
      const nodeId = rest.slice(sepIdx + 2).trim()
      if (!workspace || !nodeId) return null
      return {
        kind: trimmed.startsWith('fed:open:') ? 'open' : 'node',
        workspace,
        nodeId,
      }
    }

    function resolveWorkspaceDisplayName(wsPath, workspacesList = []) {
      if (!wsPath || typeof wsPath !== 'string') return ''
      const clean = wsPath.trim()
      if (!clean) return ''
      if (clean === GLOBAL_WORKSPACE_ID) return '✦ 全局'
      if (Array.isArray(workspacesList)) {
        const hit = workspacesList.find(w => w && (w.path === clean || w.workspace === clean))
        if (hit && (hit.title || hit.name)) return String(hit.title || hit.name).trim()
      }
      return basenameOfPath(clean) || clean
    }

    function formatCrossRefLabel(rawRef, {
      workspacesList = [],
      itemMap = null,
      rawNodeLookup = null,
      currentWorkspace = '',
    } = {}) {
      if (typeof rawRef !== 'string' || !rawRef.trim()) {
        return { label: '', workspaceName: '', workspacePath: '', nodeId: '', title: '', status: '', isCross: false, tooltip: '' }
      }
      const trimmed = rawRef.trim()
      const cross = parseCrossWorkspaceRef(trimmed)
      if (cross) {
        const wsName = resolveWorkspaceDisplayName(cross.workspace, workspacesList)
        const fedKey = fedNodeId(cross.workspace, cross.nodeId)
        const lookedUp = rawNodeLookup?.get?.(fedKey) || itemMap?.get?.(fedKey)?.data || null
        const title = lookedUp?.title || cross.nodeId
        const isSameWs = Boolean(currentWorkspace && cross.workspace === currentWorkspace)
        return {
          label: isSameWs ? title : `${wsName} · ${title}`,
          workspaceName: wsName,
          workspacePath: cross.workspace,
          nodeId: cross.nodeId,
          title,
          status: lookedUp?.status || '',
          isCross: !isSameWs,
          tooltip: `${wsName} (${cross.workspace}) · ${cross.nodeId}${lookedUp?.title ? ` · ${lookedUp.title}` : ''}`,
        }
      }
      const fed = parseFederatedNodeId(trimmed)
      if (fed) {
        const wsName = resolveWorkspaceDisplayName(fed.workspace, workspacesList)
        const lookedUp = itemMap?.get?.(trimmed)?.data || rawNodeLookup?.get?.(trimmed) || null
        const title = lookedUp?.title || fed.nodeId
        const isSameWs = Boolean(currentWorkspace && fed.workspace === currentWorkspace)
        return {
          label: isSameWs ? title : `${wsName} · ${title}`,
          workspaceName: wsName,
          workspacePath: fed.workspace,
          nodeId: fed.nodeId,
          title,
          status: lookedUp?.status || '',
          isCross: !isSameWs,
          tooltip: `${wsName} (${fed.workspace}) · ${fed.nodeId}${lookedUp?.title ? ` · ${lookedUp.title}` : ''}`,
        }
      }
      const localNode = itemMap?.get?.(trimmed)?.data || null
      const title = localNode?.title || trimmed
      return {
        label: title,
        workspaceName: currentWorkspace ? resolveWorkspaceDisplayName(currentWorkspace, workspacesList) : '',
        workspacePath: currentWorkspace || '',
        nodeId: trimmed,
        title,
        status: localNode?.status || '',
        isCross: false,
        tooltip: localNode?.title ? `${trimmed} · ${localNode.title}` : trimmed,
      }
    }

    function normalizeGlobalViewState(raw) {
      const uniq = (arr) => Array.from(new Set(
        Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : [],
      ))
      const src = raw && typeof raw === 'object' ? raw : {}
      return {
        expandedWorkspaces: uniq(src.expandedWorkspaces),
        collapsedWorkspaces: uniq(src.collapsedWorkspaces),
        expandedArchiveWorkspaces: uniq(src.expandedArchiveWorkspaces),
        collapsedNodes: uniq(src.collapsedNodes),
        expandedNodes: uniq(src.expandedNodes),
      }
    }

    function computeWorkspaceStats(snapshot) {
      const nodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
      const openItems = Array.isArray(snapshot?.open) ? snapshot.open : []
      const byId = new Map(nodes.map(n => [n.id, n]))
      let intentCount = 0
      let runningCount = 0
      let needsDecisionCount = 0
      let blockedCount = 0
      let correctionCount = 0
      let debtCount = 0
      let acceptedCount = 0
      let activeRoots = 0
      let lastActivityMs = Date.parse(snapshot?.updatedAt || '') || 0

      for (const n of nodes) {
        if (n.kind === 'intent') {
          intentCount += 1
          if (n.status === 'needs_decision') needsDecisionCount += 1
          else if (n.status === 'blocked') blockedCount += 1
          else if (n.status === 'correction') correctionCount += 1
        } else if (n.status === 'running') runningCount += 1
        else if (n.status === 'needs_decision') needsDecisionCount += 1
        else if (n.status === 'blocked') blockedCount += 1
        else if (n.status === 'correction') correctionCount += 1
        else if (n.status === 'accepted') acceptedCount += 1
        else debtCount += 1

        const isRoot = !n.parentId || !byId.has(n.parentId)
        if (isRoot && (n.kind === 'intent' || n.status !== 'accepted')) activeRoots += 1
        const ts = Math.max(Date.parse(n.updatedAt || '') || 0, Date.parse(n.createdAt || '') || 0)
        if (ts > lastActivityMs) lastActivityMs = ts
      }

      let openUnanchored = 0
      for (const o of openItems) {
        if (!o.anchorNodeId || !byId.has(o.anchorNodeId)) openUnanchored += 1
        const ts = Math.max(Date.parse(o.updatedAt || '') || 0, Date.parse(o.createdAt || '') || 0)
        if (ts > lastActivityMs) lastActivityMs = ts
      }

      return {
        totalNodes: nodes.length,
        activeRoots,
        intentCount,
        runningCount,
        needsDecisionCount,
        blockedCount,
        correctionCount,
        debtCount,
        acceptedCount,
        openTotal: openItems.length,
        openUnanchored,
        lastActivityAt: lastActivityMs > 0 ? new Date(lastActivityMs).toISOString() : '',
      }
    }

    function synthesizeGlobalFederationPayload({ workspaces = [], snapshotsByWorkspace = {}, viewState = null } = {}) {
      const items = []
      const seenWs = new Set()
      for (const entry of workspaces) {
        const wsPath = typeof entry === 'string' ? entry : (entry?.path || entry?.workspace || '')
        if (!wsPath || wsPath === GLOBAL_WORKSPACE_ID || seenWs.has(wsPath)) continue
        seenWs.add(wsPath)
        const snap = snapshotsByWorkspace[wsPath] || {
          workspaceId: wsPath,
          workspacePath: wsPath,
          workspaceName: (typeof entry === 'object' && entry?.name) || basenameOfPath(wsPath) || wsPath,
          revision: 0,
          nodes: [],
          open: [],
          edges: [],
          counts: {},
        }
        const stats = computeWorkspaceStats(snap)
        const isEmpty = stats.totalNodes === 0 && stats.openTotal === 0
        const isDormant = !isEmpty &&
          stats.acceptedCount > 0 &&
          stats.runningCount === 0 &&
          stats.needsDecisionCount === 0 &&
          stats.blockedCount === 0 &&
          stats.correctionCount === 0 &&
          stats.debtCount === 0 &&
          stats.openTotal === 0
        const defaultExpanded = stats.runningCount > 0 || stats.needsDecisionCount > 0
        items.push({
          workspace: wsPath,
          name: (typeof entry === 'object' && entry?.name) || snap.workspaceName || basenameOfPath(wsPath) || wsPath,
          snapshot: snap,
          liveRunningIds: Array.isArray(snap?.liveSessions?.runningIds) ? snap.liveSessions.runningIds : [],
          sessionLinks: null,
          stats,
          defaultExpanded,
          isDormant,
          isEmpty,
          lastActivityAt: stats.lastActivityAt,
        })
      }

      return {
        ok: true,
        synthesizedFallback: true,
        globalWorkspaceId: GLOBAL_WORKSPACE_ID,
        globalSnapshot: {
          workspaceId: GLOBAL_WORKSPACE_ID,
          workspacePath: GLOBAL_WORKSPACE_ID,
          workspaceName: '全局',
          revision: 0,
          nodes: [],
          open: [],
          edges: [],
          counts: {},
        },
        workspaces: items,
        crossLinks: [],
        viewState: normalizeGlobalViewState(viewState),
      }
    }

    async function fetchGlobalFederation({ apiGetFn = apiGet, readStorageFn = readLocalStorageJson } = {}) {
      try {
        const data = await apiGetFn('/api/dsh-intent-tree.global')
        const savedLocal = normalizeGlobalViewState(readStorageFn(GLOBAL_VIEW_STORAGE_KEY, null))
        const serverView = data?.viewState ? normalizeGlobalViewState(data.viewState) : savedLocal
        return {
          ...data,
          synthesizedFallback: false,
          globalWorkspaceId: data?.globalWorkspaceId || GLOBAL_WORKSPACE_ID,
          globalSnapshot: data?.globalSnapshot || {
            workspaceId: GLOBAL_WORKSPACE_ID,
            workspacePath: GLOBAL_WORKSPACE_ID,
            workspaceName: '全局',
            revision: 0,
            nodes: [],
            open: [],
            edges: [],
            counts: {},
          },
          workspaces: Array.isArray(data?.workspaces) ? data.workspaces : [],
          crossLinks: Array.isArray(data?.crossLinks) ? data.crossLinks : [],
          viewState: serverView,
        }
      } catch (err) {
        const isNotFound = err?.status === 404 || err?.code === 'HTTP_404' || err?.code === 'NOT_FOUND'
        if (!isNotFound) throw err
        const wsResp = await apiGetFn('/api/dsh-intent-tree.workspaces')
        const rawList = Array.isArray(wsResp?.workspaces) ? wsResp.workspaces : []
        const snapshotsByWorkspace = {}
        const settled = await Promise.allSettled(
          rawList.map(async (w) => {
            const wsPath = typeof w === 'string' ? w : (w?.path || w?.workspace || '')
            if (!wsPath) return null
            const snapResp = await apiGetFn(`/api/dsh-intent-tree.snapshot?workspace=${encodeURIComponent(wsPath)}`)
            return { wsPath, snapshot: snapResp?.snapshot || null }
          }),
        )
        for (const r of settled) {
          if (r.status === 'fulfilled' && r.value?.wsPath && r.value.snapshot) {
            snapshotsByWorkspace[r.value.wsPath] = r.value.snapshot
          }
        }
        const localView = readStorageFn(GLOBAL_VIEW_STORAGE_KEY, null)
        return synthesizeGlobalFederationPayload({
          workspaces: rawList,
          snapshotsByWorkspace,
          viewState: localView,
        })
      }
    }

    async function apiSaveGlobalViewState(viewState, { apiPostFn = apiPost, writeStorageFn = writeLocalStorageJson } = {}) {
      const normalized = normalizeGlobalViewState(viewState)
      writeStorageFn(GLOBAL_VIEW_STORAGE_KEY, normalized)
      try {
        return await apiPostFn('/api/dsh-intent-tree.global-view', normalized)
      } catch (err) {
        const isNotFound = err?.status === 404 || err?.code === 'HTTP_404' || err?.code === 'NOT_FOUND'
        if (isNotFound) {
          // Pre-restart fallback: keep localStorage persistence when /global-view route does not exist yet.
          return null
        }
        console.warn('[dsh-workspace-intent-tree] Failed to save global view state:', err)
        throw err
      }
    }

    async function fetchHubOverview({ q = '', status = '', apiGetFn = apiGet } = {}) {
      const params = new URLSearchParams()
      if (q) params.set('q', q)
      if (status) params.set('status', status)
      const suffix = params.toString() ? `?${params.toString()}` : ''
      try {
        const data = await apiGetFn(`/api/dsh-guild/hub/overview${suffix}`)
        return { ok: true, unavailable: false, data }
      } catch (err) {
        if (err?.status === 404 || err?.code === 'HTTP_404' || err?.code === 'NOT_FOUND') {
          return { ok: false, unavailable: true, status: 404 }
        }
        throw err
      }
    }

    async function submitHubInbox({ text, originCwd = '', originSession = '', apiPostFn = apiPost } = {}) {
      const payload = {
        text: String(text || '').trim(),
        sourceKind: 'manual',
        ...(originCwd ? { originCwd } : {}),
        ...(originSession ? { originSession } : {}),
      }
      try {
        return await apiPostFn('/api/dsh-guild/hub/emit', payload)
      } catch (err) {
        if (err?.status === 404 || err?.code === 'HTTP_404' || err?.code === 'NOT_FOUND') {
          return await apiPostFn('/api/dsh-guild/hub/inbox', payload)
        }
        throw err
      }
    }

    async function routeHubEntry({ entryId, sinkId, target, mode = 'open', note = '', apiPostFn = apiPost } = {}) {
      return apiPostFn('/api/dsh-guild/hub/route', {
        entryId,
        sinkId,
        target,
        mode,
        note,
        actor: 'user',
      })
    }

    async function queryHubCrossDomain({ q = '', apiGetFn = apiGet } = {}) {
      const clean = String(q || '').trim()
      if (!clean) return { ok: true, hits: [] }
      return apiGetFn(`/api/dsh-guild/hub/query?q=${encodeURIComponent(clean)}`)
    }

    function formatWorkspaceCapsuleSummary(stats, expanded) {
      const parts = []
      if ((stats.needsDecisionCount || 0) > 0) parts.push(`${stats.needsDecisionCount} 待拍板`)
      if ((stats.runningCount || 0) > 0) parts.push(`${stats.runningCount} 施工`)
      if ((stats.blockedCount || 0) > 0) parts.push(`${stats.blockedCount} 阻塞`)
      if ((stats.intentCount || 0) > 0) parts.push(`${stats.intentCount} 意图`)
      if (parts.length === 0 && (stats.debtCount || 0) > 0) parts.push(`${stats.debtCount} 待点亮`)
      if (parts.length === 0 && (stats.acceptedCount || 0) > 0) parts.push(`✓ ${stats.acceptedCount}`)
      if ((stats.openTotal || 0) > 0) parts.push(`${stats.openTotal} 灵感`)
      const body = parts.length > 0 ? parts.join(' · ') : '空'
      return `${expanded ? '▾' : '▸'} ${body}`
    }

    function workspaceActivityTier(wsEntry) {
      const st = wsEntry.stats || {}
      if ((st.needsDecisionCount || 0) > 0) return 0
      if ((st.runningCount || 0) > 0 || (st.blockedCount || 0) > 0 || (st.correctionCount || 0) > 0) return 1
      if ((st.debtCount || 0) > 0) return 2
      return 3
    }

    function fedNodeId(wsKey, rawId) {
      return `fed:node:${wsKey}::${rawId}`
    }

    function fedOpenId(wsKey, rawId) {
      return `fed:open:${wsKey}::${rawId}`
    }

    function fedWorkspaceRootId(wsPath) {
      return wsPath === GLOBAL_WORKSPACE_ID ? GLOBAL_TRUNK_ROOT_ID : `fed:ws:${wsPath}`
    }

    function buildGlobalFederatedViewSnapshot(globalData, opts = {}) {
      const viewState = normalizeGlobalViewState(opts.viewStateOverride || globalData?.viewState)
      const expandedWsSet = new Set(viewState.expandedWorkspaces)
      const collapsedWsSet = new Set(viewState.collapsedWorkspaces)
      const expandedArchiveSet = new Set(viewState.expandedArchiveWorkspaces)
      const collapsedNodeSet = new Set(viewState.collapsedNodes)
      const expandedNodeSet = new Set(viewState.expandedNodes)
      const expandedTrunkOpenIds = opts.expandedTrunkOpenIds instanceof Set
        ? opts.expandedTrunkOpenIds
        : new Set(Array.isArray(opts.expandedTrunkOpenIds) ? opts.expandedTrunkOpenIds : [])
      const maxTrunkOpens = typeof opts.maxTrunkOpens === 'number' && opts.maxTrunkOpens > 0
        ? Math.floor(opts.maxTrunkOpens)
        : MAX_FEDERATED_TRUNK_OPENS
      const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now()

      const globalSnapshot = globalData?.globalSnapshot || {
        workspaceId: GLOBAL_WORKSPACE_ID,
        workspacePath: GLOBAL_WORKSPACE_ID,
        workspaceName: '全局',
        revision: 0,
        nodes: [],
        open: [],
        edges: [],
        counts: {},
      }
      const rawWorkspaces = Array.isArray(globalData?.workspaces) ? globalData.workspaces : []
      const rawCrossLinks = Array.isArray(globalData?.crossLinks) ? globalData.crossLinks : []

      const normalizedWorkspaces = []
      for (const w of rawWorkspaces) {
        if (!w || !w.workspace) continue
        const snap = w.snapshot || { nodes: [], open: [], edges: [], counts: {} }
        const derived = computeWorkspaceStats(snap)
        const stats = {
          ...derived,
          ...(w.stats || {}),
          blockedCount: w.stats?.blockedCount ?? derived.blockedCount,
          correctionCount: w.stats?.correctionCount ?? derived.correctionCount,
        }
        const isEmpty = typeof w.isEmpty === 'boolean'
          ? w.isEmpty
          : (stats.totalNodes === 0 && stats.openTotal === 0)
        if (isEmpty) continue

        const isDormant = typeof w.isDormant === 'boolean'
          ? w.isDormant
          : (stats.totalNodes > 0 &&
              stats.acceptedCount === stats.totalNodes &&
              stats.runningCount === 0 &&
              stats.needsDecisionCount === 0 &&
              stats.debtCount === 0 &&
              stats.openTotal === 0)
        const defaultExpanded = typeof w.defaultExpanded === 'boolean'
          ? w.defaultExpanded
          : (stats.runningCount > 0 || stats.needsDecisionCount > 0)

        normalizedWorkspaces.push({
          ...w,
          name: w.name || snap.workspaceName || basenameOfPath(w.workspace) || w.workspace,
          snapshot: snap,
          stats,
          isEmpty: false,
          isDormant,
          defaultExpanded,
          lastActivityAt: w.lastActivityAt || stats.lastActivityAt || '',
        })
      }

      const activeWorkspaces = normalizedWorkspaces.filter(w => !w.isDormant)
      const dormantWorkspaces = normalizedWorkspaces.filter(w => w.isDormant)

      activeWorkspaces.sort((a, b) => {
        const ta = workspaceActivityTier(a)
        const tb = workspaceActivityTier(b)
        if (ta !== tb) return ta - tb
        const liveDiff =
          ((b.stats.needsDecisionCount || 0) * 10 + (b.stats.runningCount || 0)) -
          ((a.stats.needsDecisionCount || 0) * 10 + (a.stats.runningCount || 0))
        if (liveDiff !== 0) return liveDiff
        const timeCmp = String(b.lastActivityAt || '').localeCompare(String(a.lastActivityAt || ''))
        if (timeCmp !== 0) return timeCmp
        return String(a.name || '').localeCompare(String(b.name || ''))
      })

      const visibleNodes = []
      const visibleOpenItems = []
      const visibleEdges = []
      const descendantStats = {}
      const effectiveCollapsedIds = new Set()
      const autoCollapsedIds = new Set()
      const heatById = new Map()
      const liminalById = new Map()
      const workspaceMap = new Map()
      const rawNodeLookup = new Map()
      const rawOpenLookup = new Map()
      const archiveRootNodes = []
      const globalCounts = {
        intent: 0,
        needs_decision: 0,
        running: 0,
        blocked: 0,
        correction: 0,
        accepted: 0,
        debt: 0,
        open: 0,
      }

      const tallySnapshotCounts = (snap) => {
        for (const n of snap?.nodes ?? []) {
          const st = n.status || 'debt'
          if (n.kind === 'intent') {
            globalCounts.intent = (globalCounts.intent || 0) + 1
            if (st !== 'running' && st !== 'debt') {
              globalCounts[st] = (globalCounts[st] || 0) + 1
            }
          } else {
            globalCounts[st] = (globalCounts[st] || 0) + 1
          }
        }
        globalCounts.open += (snap?.open ?? []).length
      }

      const attachTrunkOpens = (trunkRootId, wsKey, wsName, openList, visibleLocalNodeIdMap) => {
        const anchoredOpens = []
        const unanchoredOpens = []
        for (let idx = 0; idx < openList.length; idx++) {
          const o = openList[idx]
          const nsOpenId = fedOpenId(wsKey, o.id)
          const mappedAnchor = o.anchorNodeId && visibleLocalNodeIdMap.has(o.anchorNodeId)
            ? visibleLocalNodeIdMap.get(o.anchorNodeId)
            : null
          const openEntry = {
            ...o,
            id: nsOpenId,
            rawOpenId: o.id,
            workspacePath: wsKey,
            workspaceName: wsName,
            anchorNodeId: mappedAnchor || trunkRootId,
          }
          rawOpenLookup.set(nsOpenId, openEntry)
          if (mappedAnchor) {
            anchoredOpens.push(openEntry)
          } else {
            unanchoredOpens.push({ item: openEntry, idx, ts: Date.parse(o.updatedAt || o.createdAt || '') || 0 })
          }
        }

        for (const ao of anchoredOpens) {
          visibleOpenItems.push(ao)
          visibleEdges.push({
            id: `tether:${ao.anchorNodeId}->${ao.id}`,
            from: ao.anchorNodeId,
            to: ao.id,
            kind: 'tether',
          })
        }

        if (unanchoredOpens.length > 0) {
          unanchoredOpens.sort((a, b) => (b.ts - a.ts) || (a.idx - b.idx))
          const isTrunkOpensExpanded = expandedTrunkOpenIds.has(trunkRootId)
          if (unanchoredOpens.length > maxTrunkOpens) {
            const hiddenCount = unanchoredOpens.length - maxTrunkOpens
            const shown = isTrunkOpensExpanded
              ? unanchoredOpens.map(x => x.item)
              : unanchoredOpens.slice(0, maxTrunkOpens).map(x => x.item)
            for (const uo of shown) {
              visibleOpenItems.push(uo)
              visibleEdges.push({
                id: `tether:${trunkRootId}->${uo.id}`,
                from: trunkRootId,
                to: uo.id,
                kind: 'tether',
              })
            }
            const overflowId = `fed:open-more:${wsKey}`
            visibleOpenItems.push({
              id: overflowId,
              title: isTrunkOpensExpanded ? '收起灵感' : `+${hiddenCount} 条灵感`,
              anchorNodeId: trunkRootId,
              workspacePath: wsKey,
              trunkRootId,
              isOpenOverflow: true,
              overflowAction: isTrunkOpensExpanded ? 'collapse' : 'expand',
              overflowCount: hiddenCount,
            })
            visibleEdges.push({
              id: `tether:${trunkRootId}->${overflowId}`,
              from: trunkRootId,
              to: overflowId,
              kind: 'tether',
            })
          } else {
            for (const x of unanchoredOpens) {
              visibleOpenItems.push(x.item)
              visibleEdges.push({
                id: `tether:${trunkRootId}->${x.item.id}`,
                from: trunkRootId,
                to: x.item.id,
                kind: 'tether',
              })
            }
          }
        }
      }

      const appendExpandedTrunkSubtree = (trunkRootId, wsKey, wsName, snap) => {
        const localCollapsed = new Set()
        const localExpandedOverride = new Set()
        const prefix = `fed:node:${wsKey}::`
        for (const cid of collapsedNodeSet) {
          if (cid.startsWith(prefix)) localCollapsed.add(cid.slice(prefix.length))
        }
        for (const eid of expandedNodeSet) {
          if (eid.startsWith(prefix)) localExpandedOverride.add(eid.slice(prefix.length))
        }
        const localExpandedRules = new Set()
        if (expandedArchiveSet.has(wsKey)) localExpandedRules.add('rule:completed')

        const sub = buildCanvasViewSnapshot(snap, {
          collapsedIds: localCollapsed,
          expandedOverrideIds: localExpandedOverride,
          expandedRuleIds: localExpandedRules,
          foldCompletedRoots: true,
          foldRuleRoots: true,
          autoCollapseCompletedSubtrees: true,
          nowMs,
        })

        const localIdMap = new Map()
        for (const n of sub.viewSnapshot?.nodes ?? []) {
          // Do not flood the global canvas with workspace-internal archive roots unless explicitly expanded
          const isInternalArchive = Boolean(n.isRuleRoot || n.status === 'archive_root')
          if (isInternalArchive && n.archiveCollapsed && (n.archiveTotalTrees || 0) === 0) continue
          const nsId = isInternalArchive ? `fed:archive:${wsKey}::${n.id}` : fedNodeId(wsKey, n.id)
          localIdMap.set(n.id, nsId)
        }

        for (const n of sub.viewSnapshot?.nodes ?? []) {
          const nsId = localIdMap.get(n.id)
          if (!nsId) continue
          const isInternalArchive = Boolean(n.isRuleRoot || n.status === 'archive_root')
          const mappedParent = n.parentId && localIdMap.has(n.parentId)
            ? localIdMap.get(n.parentId)
            : trunkRootId
          const mapRefList = (refs) => (Array.isArray(refs) ? refs : [])
            .map(ref => {
              if (typeof ref !== 'string' || !ref.trim()) return null
              const cross = parseCrossWorkspaceRef(ref)
              if (cross) return cross.raw
              return localIdMap.get(ref) || fedNodeId(wsKey, ref)
            })
            .filter(Boolean)
          const mapRelationNotes = (notes) => {
            if (!notes || typeof notes !== 'object') return undefined
            const mapped = {}
            for (const [k, v] of Object.entries(notes)) {
              if (!k || typeof v !== 'string' || !v.trim()) continue
              const cross = parseCrossWorkspaceRef(k)
              const mappedKey = cross ? cross.raw : (localIdMap.get(k) || fedNodeId(wsKey, k))
              mapped[mappedKey] = v
            }
            return Object.keys(mapped).length > 0 ? mapped : undefined
          }
          const nsNode = {
            ...n,
            id: nsId,
            rawNodeId: n.id,
            workspacePath: wsKey,
            workspaceName: wsName,
            parentId: mappedParent,
            dependsOn: mapRefList(n.dependsOn),
            relatesTo: mapRefList(n.relatesTo),
            ...(n.relationNotes ? { relationNotes: mapRelationNotes(n.relationNotes) } : {}),
          }
          visibleNodes.push(nsNode)
          if (isInternalArchive) {
            archiveRootNodes.push(nsNode)
          } else {
            rawNodeLookup.set(nsId, nsNode)
          }
          heatById.set(nsId, n.heat || sub.heatById?.get(n.id) || 'warm')
          const localLiminal = sub.liminalById?.get(n.id)
          if (localLiminal) {
            liminalById.set(nsId, {
              ...localLiminal,
              directions: (localLiminal.directions || []).map(dir => ({
                ...dir,
                id: localIdMap.get(dir.id) || fedNodeId(wsKey, dir.id),
              })),
            })
          }

          const st = sub.descendantStats?.[n.id]
          if (st) descendantStats[nsId] = st
          if (sub.effectiveCollapsedIds?.has(n.id)) effectiveCollapsedIds.add(nsId)
          if (sub.autoCollapsedIds?.has(n.id)) autoCollapsedIds.add(nsId)

          if (mappedParent === trunkRootId) {
            visibleEdges.push({
              id: `fed-owner:${trunkRootId}->${nsId}`,
              from: trunkRootId,
              to: nsId,
              kind: isInternalArchive ? 'archive_owner' : 'owner',
              toDebt: n.status === 'debt',
            })
          }
        }

        for (const e of sub.viewSnapshot?.edges ?? []) {
          if (e.kind === 'tether') continue
          const f = localIdMap.get(e.from)
          const t = localIdMap.get(e.to)
          if (!f || !t) continue
          visibleEdges.push({
            ...e,
            id: `fed-edge:${wsKey}::${e.id}`,
            from: f,
            to: t,
          })
        }

        // Also register non-visible raw nodes in rawNodeLookup so search/drawer can inspect them
        for (const rawN of snap?.nodes ?? []) {
          const nsId = fedNodeId(wsKey, rawN.id)
          if (!rawNodeLookup.has(nsId)) {
            rawNodeLookup.set(nsId, {
              ...rawN,
              id: nsId,
              rawNodeId: rawN.id,
              workspacePath: wsKey,
              workspaceName: wsName,
            })
          }
        }

        attachTrunkOpens(trunkRootId, wsKey, wsName, snap?.open ?? [], localIdMap)
      }

      // 1. Top trunk: ✦ 全局 root node (always visible at top, federatedOrder = 0)
      tallySnapshotCounts(globalSnapshot)
      const globalStats = computeWorkspaceStats(globalSnapshot)
      const globalRootNode = {
        id: GLOBAL_TRUNK_ROOT_ID,
        title: '✦ 全局',
        summary: '跨工作区全局主线与灵感入口（支持直接新建全局意图与全局灵感）',
        status: 'global_root',
        isGlobalRoot: true,
        workspacePath: GLOBAL_WORKSPACE_ID,
        workspaceName: '全局',
        parentId: null,
        dependsOn: [],
        relatesTo: [],
        federatedOrder: 0,
        stats: globalStats,
        snapshot: globalSnapshot,
        expanded: true,
        capsuleSummary: formatWorkspaceCapsuleSummary(globalStats, true),
        heat: 'hot',
      }
      visibleNodes.push(globalRootNode)
      heatById.set(GLOBAL_TRUNK_ROOT_ID, 'hot')
      workspaceMap.set(GLOBAL_TRUNK_ROOT_ID, {
        workspace: GLOBAL_WORKSPACE_ID,
        name: '全局',
        snapshot: globalSnapshot,
        stats: globalStats,
        isGlobal: true,
        expanded: true,
      })
      appendExpandedTrunkSubtree(GLOBAL_TRUNK_ROOT_ID, GLOBAL_WORKSPACE_ID, '全局', globalSnapshot)

      // 2. Active workspace trunks aligned cleanly below ✦ 全局
      activeWorkspaces.forEach((ws, idx) => {
        tallySnapshotCounts(ws.snapshot)
        const wsRootId = fedWorkspaceRootId(ws.workspace)
        const isExpanded = expandedWsSet.has(ws.workspace)
          ? true
          : collapsedWsSet.has(ws.workspace)
            ? false
            : Boolean(ws.defaultExpanded)
        const isQuiet = (ws.stats.runningCount || 0) === 0 && (ws.stats.needsDecisionCount || 0) === 0
        const wsNode = {
          id: wsRootId,
          title: ws.name,
          summary: ws.workspace,
          status: 'workspace_root',
          isWorkspaceRoot: true,
          workspacePath: ws.workspace,
          workspaceName: ws.name,
          parentId: null,
          dependsOn: [],
          relatesTo: [],
          federatedOrder: idx + 1,
          stats: ws.stats,
          snapshot: ws.snapshot,
          liveRunningIds: ws.liveRunningIds || [],
          expanded: isExpanded,
          isQuiet,
          hasDecision: (ws.stats.needsDecisionCount || 0) > 0,
          hasRunning: (ws.stats.runningCount || 0) > 0,
          capsuleSummary: formatWorkspaceCapsuleSummary(ws.stats, isExpanded),
          heat: isQuiet ? 'warm' : 'hot',
        }
        visibleNodes.push(wsNode)
        heatById.set(wsRootId, wsNode.heat)
        workspaceMap.set(wsRootId, {
          ...ws,
          expanded: isExpanded,
          isGlobal: false,
        })

        if (isExpanded) {
          appendExpandedTrunkSubtree(wsRootId, ws.workspace, ws.name, ws.snapshot)
        } else {
          // Keep raw nodes & opens searchable even when workspace is collapsed
          for (const rawN of ws.snapshot?.nodes ?? []) {
            const nsId = fedNodeId(ws.workspace, rawN.id)
            rawNodeLookup.set(nsId, {
              ...rawN,
              id: nsId,
              rawNodeId: rawN.id,
              workspacePath: ws.workspace,
              workspaceName: ws.name,
            })
          }
          for (const rawO of ws.snapshot?.open ?? []) {
            const nsOpenId = fedOpenId(ws.workspace, rawO.id)
            rawOpenLookup.set(nsOpenId, {
              ...rawO,
              id: nsOpenId,
              rawOpenId: rawO.id,
              workspacePath: ws.workspace,
              workspaceName: ws.name,
              anchorNodeId: wsRootId,
            })
          }
        }
      })

      // 3. Bottom isomorphic 归档工作区 root node for dormant / all-completed workspaces
      if (dormantWorkspaces.length > 0) {
        const archiveExpanded = expandedArchiveSet.has(ARCHIVE_WORKSPACES_ROOT_ID)
        let dormantTotalNodes = 0
        for (const dw of dormantWorkspaces) {
          tallySnapshotCounts(dw.snapshot)
          dormantTotalNodes += dw.stats.totalNodes || 0
          for (const rawN of dw.snapshot?.nodes ?? []) {
            const nsId = fedNodeId(dw.workspace, rawN.id)
            if (!rawNodeLookup.has(nsId)) {
              rawNodeLookup.set(nsId, {
                ...rawN,
                id: nsId,
                rawNodeId: rawN.id,
                workspacePath: dw.workspace,
                workspaceName: dw.name,
              })
            }
          }
        }
        const archiveWsNode = {
          id: ARCHIVE_WORKSPACES_ROOT_ID,
          title: '归档工作区',
          summary: `全部意图均已完工的休眠工作区（共 ${dormantWorkspaces.length} 个工作区 / ${dormantTotalNodes} 个已完成节点）`,
          status: 'archive_root',
          isRuleRoot: true,
          isArchiveWorkspacesRoot: true,
          parentId: null,
          dependsOn: [],
          relatesTo: [],
          federatedOrder: 999999,
          archiveCollapsed: !archiveExpanded,
          archiveTotalTrees: dormantWorkspaces.length,
          archiveTotalNodes: dormantTotalNodes,
          dormantWorkspaces,
          heat: 'cold',
        }
        visibleNodes.push(archiveWsNode)
        archiveRootNodes.push(archiveWsNode)
        heatById.set(ARCHIVE_WORKSPACES_ROOT_ID, 'cold')

        if (archiveExpanded) {
          dormantWorkspaces.forEach((dw) => {
            const dwRootId = fedWorkspaceRootId(dw.workspace)
            const dwExpanded = expandedWsSet.has(dw.workspace)
            const dwNode = {
              id: dwRootId,
              title: dw.name,
              summary: dw.workspace,
              status: 'workspace_root',
              isWorkspaceRoot: true,
              isDormantWorkspace: true,
              workspacePath: dw.workspace,
              workspaceName: dw.name,
              parentId: ARCHIVE_WORKSPACES_ROOT_ID,
              dependsOn: [],
              relatesTo: [],
              stats: dw.stats,
              snapshot: dw.snapshot,
              expanded: dwExpanded,
              isQuiet: true,
              hasDecision: false,
              hasRunning: false,
              capsuleSummary: formatWorkspaceCapsuleSummary(dw.stats, dwExpanded),
              heat: 'cold',
            }
            visibleNodes.push(dwNode)
            heatById.set(dwRootId, 'cold')
            workspaceMap.set(dwRootId, {
              ...dw,
              expanded: dwExpanded,
              isGlobal: false,
            })
            visibleEdges.push({
              id: `archive-ws:${ARCHIVE_WORKSPACES_ROOT_ID}->${dwRootId}`,
              from: ARCHIVE_WORKSPACES_ROOT_ID,
              to: dwRootId,
              kind: 'archive_owner',
            })
            if (dwExpanded) {
              appendExpandedTrunkSubtree(dwRootId, dw.workspace, dw.name, dw.snapshot)
            }
          })
        }
      }

      // 4. Cross-workspace links (depends_on -> dashed dep curve, relates_to -> subtle thematic curve)
      const visibleIdSet = new Set(visibleNodes.map(n => n.id))
      const dormantWsSet = new Set(dormantWorkspaces.map(dw => dw.workspace))
      const resolveCrossEndpoint = (ws, nodeId) => {
        if (!ws) return null
        if (nodeId) {
          const exact = fedNodeId(ws, nodeId)
          if (visibleIdSet.has(exact)) return exact
        }
        const trunk = fedWorkspaceRootId(ws)
        if (visibleIdSet.has(trunk)) return trunk
        if (dormantWsSet.has(ws) && visibleIdSet.has(ARCHIVE_WORKSPACES_ROOT_ID)) {
          return ARCHIVE_WORKSPACES_ROOT_ID
        }
        return null
      }

      const wsNameByPath = new Map([[GLOBAL_WORKSPACE_ID, '✦ 全局']])
      for (const w of normalizedWorkspaces) {
        if (w?.workspace) wsNameByPath.set(w.workspace, w.name || basenameOfPath(w.workspace) || w.workspace)
      }
      const crossLinksResolved = []
      rawCrossLinks.forEach((link, idx) => {
        if (!link) return
        const fromId = resolveCrossEndpoint(link.fromWorkspace, link.fromNodeId)
        const toId = resolveCrossEndpoint(link.toWorkspace, link.toNodeId)
        if (!fromId || !toId || fromId === toId) return
        const isDep = link.kind === 'depends_on' || link.kind === 'dep'
        const fromExactId = link.fromNodeId ? fedNodeId(link.fromWorkspace, link.fromNodeId) : ''
        const toExactId = link.toNodeId ? fedNodeId(link.toWorkspace, link.toNodeId) : ''
        const fromRawNode = fromExactId ? rawNodeLookup.get(fromExactId) : null
        const toRawNode = toExactId ? rawNodeLookup.get(toExactId) : null
        const fromWsName = wsNameByPath.get(link.fromWorkspace) || resolveWorkspaceDisplayName(link.fromWorkspace)
        const toWsName = wsNameByPath.get(link.toWorkspace) || resolveWorkspaceDisplayName(link.toWorkspace)
        const toStatus = link.toStatus || toRawNode?.status || ''
        const fromStatus = link.fromStatus || fromRawNode?.status || ''
        const satisfied = typeof link.satisfied === 'boolean'
          ? link.satisfied
          : Boolean(isDep && toStatus === 'accepted')
        const edge = {
          id: `xlink:${link.id || idx}:${fromId}->${toId}`,
          from: fromId,
          to: toId,
          kind: isDep ? 'dep' : 'relates_to',
          satisfied,
          isCrossWorkspace: true,
          crossLink: link,
          crossMeta: {
            fromWorkspace: link.fromWorkspace || '',
            fromWorkspaceName: fromWsName,
            fromNodeId: link.fromNodeId || '',
            fromExactId,
            fromTitle: link.fromTitle || fromRawNode?.title || link.fromNodeId || fromWsName,
            fromStatus,
            toWorkspace: link.toWorkspace || '',
            toWorkspaceName: toWsName,
            toNodeId: link.toNodeId || '',
            toExactId,
            toTitle: link.toTitle || toRawNode?.title || link.toNodeId || toWsName,
            toStatus,
          },
        }
        visibleEdges.push(edge)
        crossLinksResolved.push(edge)
      })

      const viewSnapshot = {
        isFederated: true,
        workspaceId: GLOBAL_WORKSPACE_ID,
        workspacePath: GLOBAL_WORKSPACE_ID,
        workspaceName: '全局意图树',
        revision: globalSnapshot.revision ?? 0,
        nodes: visibleNodes,
        open: visibleOpenItems,
        edges: visibleEdges,
        counts: globalCounts,
      }

      return {
        viewSnapshot,
        globalCounts,
        workspaceMap,
        rawNodeLookup,
        rawOpenLookup,
        activeWorkspaces,
        dormantWorkspaces,
        descendantStats,
        effectiveCollapsedIds,
        autoCollapsedIds,
        archiveRootNodes,
        heatById,
        liminalById,
        crossLinksResolved,
      }
    }

    /* ======================================================================
       MAIN INTENT TREE REACT COMPONENT
       ====================================================================== */
    const NOOP_USE_SESSIONS = (selector) => selector(null)
    const NOOP_USE_WORKSPACES = (selector) => selector(null)

    function basenameOfPath(p) {
      if (!p || typeof p !== 'string') return ''
      const clean = p.replace(/[/\\]+$/, '')
      if (!clean) return p
      const parts = clean.split(/[/\\]/)
      return parts[parts.length - 1] || clean
    }

    function readCtxService(ctx, name) {
      if (!ctx) return null
      try {
        if (typeof ctx.get === 'function') {
          const val = ctx.get(name)
          if (val !== undefined && val !== null) return val
        }
      } catch {}
      try {
        return ctx[name] ?? null
      } catch {
        return null
      }
    }

    function readLiveMainSessionId(sessionsState) {
      if (!sessionsState || typeof sessionsState !== 'object') return ''
      const direct =
        sessionsState.activeSessionId ||
        sessionsState.currentSessionId ||
        sessionsState.selectedSessionId ||
        ''
      if (typeof direct === 'string' && direct.trim()) return direct.trim()
      const byId = sessionsState.byId
      if (!byId || typeof byId !== 'object') return ''
      for (const [sid, row] of Object.entries(byId)) {
        if (row && (row.retainedBy?.mainView ?? 0) > 0) {
          const resolvedId = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : sid
          if (resolvedId) return resolvedId
        }
      }
      return ''
    }

    function readSessionCwd(sessionsState, sessionId) {
      if (!sessionId || !sessionsState?.byId || typeof sessionsState.byId !== 'object') return ''
      const row = sessionsState.byId[sessionId]
      const cwd = row?.cwd || row?.header?.cwd || ''
      return typeof cwd === 'string' ? cwd.trim() : ''
    }

    function readWorkspacePathForSession(workspacesState, sessionId) {
      if (!sessionId) return ''
      const items = Array.isArray(workspacesState)
        ? workspacesState
        : (Array.isArray(workspacesState?.items) ? workspacesState.items : null)
      if (!items) return ''
      for (const ws of items) {
        if (ws?.path && Array.isArray(ws.sessionIds) && ws.sessionIds.includes(sessionId)) {
          return String(ws.path).trim()
        }
      }
      return ''
    }

    function readUiWorkspaceHints(uiWs) {
      if (!uiWs || typeof uiWs !== 'object') return { sessionId: '', workspacePath: '' }
      try {
        const snap = typeof uiWs.getSnapshot === 'function' ? uiWs.getSnapshot() : uiWs
        const sessionId =
          snap?.activeSessionId ||
          snap?.currentSessionId ||
          snap?.selectedSessionId ||
          snap?.sessionId ||
          ''
        const workspacePath =
          snap?.activeWorkspacePath ||
          snap?.currentWorkspacePath ||
          snap?.selectedWorkspacePath ||
          snap?.activeWorkspace?.path ||
          snap?.currentWorkspace?.path ||
          snap?.workspacePath ||
          ''
        return {
          sessionId: typeof sessionId === 'string' ? sessionId.trim() : '',
          workspacePath: typeof workspacePath === 'string' ? workspacePath.trim() : '',
        }
      } catch {
        return { sessionId: '', workspacePath: '' }
      }
    }

    function readCtxLiveFollowState(ctx, fallbackSessionId = '') {
      try {
        const sessionsSvc = readCtxService(ctx, 'sessions')
        const workspacesSvc = readCtxService(ctx, 'workspaces')
        const uiSessionSvc = readCtxService(ctx, 'uiSession')
        const uiWsSvc = readCtxService(ctx, 'uiWorkspace')

        const sessionsSnap = sessionsSvc?.list?.getSnapshot?.() || sessionsSvc?.getSnapshot?.() || null
        const wsSnap = workspacesSvc?.list?.getSnapshot?.() || workspacesSvc?.getSnapshot?.() || null
        const uiSessionSnap = uiSessionSvc?.getSnapshot?.() || uiSessionSvc || null
        const uiWsHints = readUiWorkspaceHints(uiWsSvc)

        const liveSid =
          readLiveMainSessionId(sessionsSnap) ||
          (typeof uiSessionSnap?.activeSessionId === 'string' ? uiSessionSnap.activeSessionId.trim() : '') ||
          (typeof uiSessionSnap?.currentSessionId === 'string' ? uiSessionSnap.currentSessionId.trim() : '') ||
          uiWsHints.sessionId ||
          ''
        const effectiveSid = liveSid || fallbackSessionId || ''
        const workspacePath =
          readSessionCwd(sessionsSnap, effectiveSid) ||
          readWorkspacePathForSession(wsSnap, effectiveSid) ||
          (!effectiveSid ? uiWsHints.workspacePath : '') ||
          ''

        return { liveSessionId: liveSid, workspacePath }
      } catch {
        return { liveSessionId: '', workspacePath: '' }
      }
    }

    function resolveDisplayDecisionQuestion(node) {
      if (!node) return ''
      const dq = typeof node.decisionQuestion === 'string' ? node.decisionQuestion.trim() : ''
      if (dq) return dq
      const nd = typeof node.needsDecision === 'string' ? node.needsDecision.trim() : ''
      if (nd) return nd
      return ''
    }

    function effectBadgeLabel(effect) {
      if (effect === 'reject') return '退回重拟'
      if (effect === 'defer') return '暂缓阻塞'
      if (effect === 'open') return '转入开放池'
      return ''
    }

    function matchesSearchQuery(item, isOpen, qLower) {
      if (!qLower) return true
      const hay = isOpen
        ? `${item.title || ''} ${item.text || ''} ${item.userQuote || ''}`
        : `${item.title || ''} ${item.summary || ''} ${item.userQuote || ''} ${item.decisionQuestion || ''} ${item.needsDecision || ''}`
      return hay.toLowerCase().includes(qLower)
    }

    const CLIENT_NON_SESSION_HOLDERS = new Set([
      '', 'boss', 'user', 'lead', 'worker', 'agent', 'unassigned', 'guild', 'inspector-cat',
    ])

    function isClientDispatchableSessionId(raw) {
      if (!raw || typeof raw !== 'string') return false
      const clean = raw.trim()
      if (!clean) return false
      return !CLIENT_NON_SESSION_HOLDERS.has(clean.toLowerCase())
    }

    const STALE_INTERNAL_HOLDER_LABELS = new Set([
      '已转入正式欠账槽',
      'phase 2 欠账槽',
      'worker 施工中',
      '90% 开放灵感池',
      'worker',
      'lead',
      'agent',
      'boss',
      'user',
    ])

    function cleanHolderLabelText(raw) {
      if (typeof raw !== 'string') return ''
      const trimmed = raw.trim()
      if (!trimmed) return ''
      if (STALE_INTERNAL_HOLDER_LABELS.has(trimmed.toLowerCase())) return ''
      return trimmed
        .replace(/^老板已拍板\s*·\s*/, '已拍板 · ')
        .replace(/^老板退回重拟/, '退回重拟')
        .replace(/^老板已暂缓/, '已暂缓')
        .replace(/^执行者请求老板拍板$/, '待拍板')
    }

    function formatNodeHolderDisplay(node, { isOpen = false, isArchiveRoot = false } = {}) {
      if (isOpen) return '开放灵感'
      if (isArchiveRoot || node?.isRuleRoot || node?.status === 'archive_root') return '归档根'
      const label = cleanHolderLabelText(node?.holderLabel)
      if (label) return label
      const holder = typeof node?.holder === 'string' ? node.holder.trim() : ''
      if (holder && !STALE_INTERNAL_HOLDER_LABELS.has(holder.toLowerCase())) return holder
      if (node?.status === 'accepted' || Boolean(node?.archivedReason)) return '已完工'
      return '待认领'
    }

    function extractDocPathsFromText(text, extraPaths = []) {
      const seen = new Set()
      const out = []
      const add = (raw) => {
        if (typeof raw !== 'string') return
        const clean = raw.trim().replace(/[),.;:，。；：、）】》」』]+$/g, '')
        if (!clean || clean.length < 4 || seen.has(clean)) return
        seen.add(clean)
        out.push(clean)
      }
      for (const p of extraPaths) add(p)
      if (typeof text === 'string' && text) {
        const absRe = /(?:^|[\s:：(（【「])(\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)/g
        let m
        while ((m = absRe.exec(text)) !== null) {
          add(m[1])
          if (out.length >= 4) break
        }
      }
      return out.slice(0, 4)
    }

    function formatBindingRoleZh(role) {
      if (role === 'focus') return '本轮处理'
      if (role === 'inspector') return '督察'
      if (role === 'span') return '轨迹'
      if (role === 'origin') return '来源'
      return '关联'
    }

    function readRunningSessionIdsFromClientState(sessionsState) {
      const byId = sessionsState?.byId
      if (!byId || typeof byId !== 'object') return []
      const out = []
      for (const [sid, row] of Object.entries(byId)) {
        if (!row || typeof row !== 'object') continue
        const isLive =
          row.running === true ||
          row.status === 'running' ||
          row.phase === 'running' ||
          row.activeTurn != null ||
          row.busy === true
        if (isLive) {
          const resolvedId = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : sid
          if (resolvedId) out.push(resolvedId)
        }
      }
      out.sort()
      return out
    }

    function readSessionTitlesFromClientState(sessionsState) {
      const byId = sessionsState?.byId
      if (!byId || typeof byId !== 'object') return {}
      const out = {}
      for (const [sid, row] of Object.entries(byId)) {
        if (!row || typeof row !== 'object') continue
        const resolvedId = typeof row.id === 'string' && row.id.trim() ? row.id.trim() : sid
        const title = row.title || row.header?.title || ''
        if (resolvedId && typeof title === 'string' && title.trim()) {
          out[resolvedId] = title.trim()
        }
      }
      return out
    }

    function computeClientSessionBindings(snapshot, liveRunningInput = [], clientTitles = null, focusBySessionInput = null) {
      const runningSet = liveRunningInput instanceof Set
        ? new Set(Array.from(liveRunningInput).filter(Boolean).map(s => String(s).trim()))
        : new Set((Array.isArray(liveRunningInput) ? liveRunningInput : []).filter(Boolean).map(s => String(s).trim()))
      const runningSessionIds = Array.from(runningSet).sort()

      const backendTitleBySid = {}
      const serverByNode = snapshot?.sessionBindings?.byNodeId
      if (serverByNode && typeof serverByNode === 'object') {
        for (const list of Object.values(serverByNode)) {
          if (!Array.isArray(list)) continue
          for (const item of list) {
            if (item?.sessionId && item?.title && !backendTitleBySid[item.sessionId]) {
              backendTitleBySid[item.sessionId] = item.title
            }
          }
        }
      }

      const rawFocusMap = focusBySessionInput && typeof focusBySessionInput === 'object'
        ? focusBySessionInput
        : (snapshot?.liveSessions?.focusBySession && typeof snapshot.liveSessions.focusBySession === 'object'
            ? snapshot.liveSessions.focusBySession
            : {})

      const activeFocusBySession = new Map()
      const activeFocusByNode = new Map()
      for (const [rawSid, rec] of Object.entries(rawFocusMap)) {
        if (!isClientDispatchableSessionId(rawSid)) continue
        const sid = rawSid.trim()
        if (!runningSet.has(sid)) continue
        const rawIds = Array.isArray(rec) ? rec : (Array.isArray(rec?.activeNodeIds) ? rec.activeNodeIds : (Array.isArray(rec?.nodeIds) ? rec.nodeIds : []))
        const idSet = new Set(rawIds.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()))
        if (idSet.size === 0) continue
        const claimedSet = new Set(Array.isArray(rec?.claimedNodeIds) ? rec.claimedNodeIds.map(x => String(x).trim()).filter(Boolean) : (rec?.explicit ? Array.from(idSet) : []))
        const touchedSet = new Set(Array.isArray(rec?.touchedNodeIds) ? rec.touchedNodeIds.map(x => String(x).trim()).filter(Boolean) : [])
        const info = {
          nodeIds: idSet,
          claimedSet,
          touchedSet,
          explicit: Boolean(rec?.explicit || claimedSet.size > 0),
          note: typeof rec?.note === 'string' ? rec.note.trim() : '',
        }
        activeFocusBySession.set(sid, info)
        for (const nid of idSet) {
          if (!activeFocusByNode.has(nid)) activeFocusByNode.set(nid, [])
          activeFocusByNode.get(nid).push({
            sessionId: sid,
            explicit: info.explicit,
            claimOnly: claimedSet.has(nid) && !touchedSet.has(nid),
            note: info.note,
          })
        }
      }

      const byNodeId = {}
      const bySessionId = {}
      const activeNodes = Array.isArray(snapshot?.nodes) ? snapshot.nodes : []
      const allSessionEntries = new Map()

      for (const n of activeNodes) {
        if (!n || !n.id) continue
        if (n.archivedReason || n.isRuleRoot || n.status === 'archive_root') continue

        const seenForNode = new Set()
        const nodeBindings = []

        const addBinding = (rawSid, role, { isActiveTurn = false, explicit = false, claimOnly = false, note = '' } = {}) => {
          if (!isClientDispatchableSessionId(rawSid)) return false
          const sid = rawSid.trim()
          if (seenForNode.has(sid)) return false
          seenForNode.add(sid)

          const title = (clientTitles && clientTitles[sid]) || backendTitleBySid[sid] || null
          const isRunning = runningSet.has(sid)
          const activeTurn = Boolean(isRunning && isActiveTurn && n.status !== 'accepted')
          const entry = {
            sessionId: sid,
            role,
            isRunning,
            isActiveTurn: activeTurn,
            ...(explicit ? { explicit: true } : {}),
            ...(claimOnly && activeTurn ? { claimOnly: true } : {}),
            ...(note ? { note } : {}),
            ...(title ? { title } : {}),
          }
          nodeBindings.push(entry)

          const sessItem = {
            nodeId: n.id,
            title: n.title || n.id,
            status: n.status || 'debt',
            role,
            isActiveTurn: activeTurn,
            ...(claimOnly && activeTurn ? { claimOnly: true } : {}),
            ...(note ? { note } : {}),
          }
          if (!allSessionEntries.has(sid)) allSessionEntries.set(sid, [])
          allSessionEntries.get(sid).push(sessItem)
          return true
        }

        const holderSid = isClientDispatchableSessionId(n.holder) ? n.holder.trim() : null
        const originSid = isClientDispatchableSessionId(n.originSession) ? n.originSession.trim() : null
        if (n.status !== 'accepted') {
          const focusedList = activeFocusByNode.get(n.id) || []
          for (const f of focusedList) {
            const role = f.sessionId === holderSid
              ? 'holder'
              : (f.explicit ? 'focus' : (f.sessionId === originSid ? 'origin' : 'focus'))
            addBinding(f.sessionId, role, {
              isActiveTurn: true,
              explicit: f.explicit,
              claimOnly: f.claimOnly,
              note: f.note,
            })
          }
        }

        const hasExplicitHolder = addBinding(n.holder, 'holder', {
          isActiveTurn: false,
        }) || Boolean(holderSid && seenForNode.has(holderSid))

        if (Array.isArray(n.inspections)) {
          for (const insp of n.inspections) {
            if (!insp) continue
            if (insp.status === 'pending' || insp.status === 'running') {
              addBinding(insp.inspectorSessionId, 'inspector', { isActiveTurn: true })
            }
          }
        }

        const serverEntriesForNode = serverByNode && Array.isArray(serverByNode[n.id]) ? serverByNode[n.id] : []
        for (const sb of serverEntriesForNode) {
          if (sb?.sessionId && sb.role === 'span') {
            addBinding(sb.sessionId, 'span', { isActiveTurn: false })
          }
        }

        if (isClientDispatchableSessionId(n.originSession)) {
          const originSid = n.originSession.trim()
          const activeFallback =
            !hasExplicitHolder &&
            (n.status === 'running' || n.status === 'needs_decision' || n.status === 'correction')
          if (activeFallback) {
            addBinding(originSid, 'origin', { isActiveTurn: false })
          }
        }

        if (nodeBindings.length > 0) {
          byNodeId[n.id] = nodeBindings
        }
      }

      for (const [sid, entries] of allSessionEntries.entries()) {
        entries.sort((a, b) => {
          if (a.isActiveTurn !== b.isActiveTurn) return a.isActiveTurn ? -1 : 1
          return 0
        })
        bySessionId[sid] = entries
      }

      return { byNodeId, bySessionId, runningSessionIds }
    }

    function computeHoverBubbleLayout({
      sx,
      sy,
      scale = 1,
      viewportWidth = 820,
      viewportHeight = 540,
      bubbleWidth = 244,
      bubbleHeight = 118,
      maxRight = null,
      isOpen = false,
      isRoot = false,
      isArchiveRoot = false,
      isDebt = false,
      hasCollapsePill = false,
      layoutDirection = 'tb',
      titleLength = 12,
      hasTopPill = false,
    }) {
      const safeScale = Number.isFinite(scale) && scale > 0 ? scale : 1
      const rightLimit = maxRight != null ? maxRight : (viewportWidth - 10)
      const minX = 10
      const minY = 10
      const maxBottom = Math.max(minY + bubbleHeight, viewportHeight - 10)

      let nodeBox
      if (isOpen) {
        const halfW = clamp(Math.max(54, titleLength * 6 + 34), 54, 92) * safeScale
        const halfH = 18 * safeScale
        nodeBox = {
          left: sx - halfW,
          right: sx + halfW,
          top: sy - halfH,
          bottom: sy + halfH,
        }
      } else {
        const baseRadius = isArchiveRoot ? 28 : (isRoot ? (isDebt ? 25 : 27) : (isDebt ? 22 : 24))
        const medallionHalf = (baseRadius * 1.12 + 4) * safeScale
        const maxLabelW = layoutDirection === 'lr' ? 184 : 172
        const estLabelW = clamp(Math.max(baseRadius * 2, titleLength * 11 + 18), baseRadius * 2, maxLabelW)
        const halfW = Math.max(medallionHalf, (estLabelW / 2 + 4) * safeScale)
        const topExtra = (hasTopPill ? 24 : 8) * safeScale
        const labelHeight = (titleLength > 8 ? 36 : 22) * safeScale
        const pillHeight = hasCollapsePill ? 26 * safeScale : 0
        const bottomExtent = medallionHalf + (5 * safeScale) + labelHeight + pillHeight + (4 * safeScale)
        nodeBox = {
          left: sx - halfW,
          right: sx + halfW,
          top: sy - medallionHalf - topExtra,
          bottom: sy + bottomExtent,
        }
      }

      const gap = Math.max(12, Math.round(10 * Math.min(safeScale, 1.8)))
      const sideTop = clamp(sy - bubbleHeight * 0.42, minY, Math.max(minY, maxBottom - bubbleHeight))
      const centeredLeft = clamp(sx - bubbleWidth / 2, minX, Math.max(minX, rightLimit - bubbleWidth))

      // 1. Prefer right of scaled node box (clears medallion + full expanded label)
      const rightCandLeft = nodeBox.right + gap
      if (rightCandLeft + bubbleWidth <= rightLimit) {
        return { left: Math.round(rightCandLeft), top: Math.round(sideTop), placement: 'right', nodeBox }
      }

      // 2. Next prefer left of scaled node box
      const leftCandLeft = nodeBox.left - gap - bubbleWidth
      if (leftCandLeft >= minX) {
        return { left: Math.round(leftCandLeft), top: Math.round(sideTop), placement: 'left', nodeBox }
      }

      // 3. Strictly below scaled medallion + label + collapse pill stack
      const belowCandTop = nodeBox.bottom + gap
      if (belowCandTop + bubbleHeight <= maxBottom) {
        return { left: Math.round(centeredLeft), top: Math.round(belowCandTop), placement: 'below', nodeBox }
      }

      // 4. Strictly above scaled node box
      const aboveCandTop = nodeBox.top - gap - bubbleHeight
      if (aboveCandTop >= minY) {
        return { left: Math.round(centeredLeft), top: Math.round(aboveCandTop), placement: 'above', nodeBox }
      }

      // 5. Fallback for ultra-zoomed tiny viewports: place outside nodeBox on side with largest clearance
      const spaces = [
        { placement: 'right', space: rightLimit - nodeBox.right, left: rightCandLeft, top: sideTop },
        { placement: 'left', space: nodeBox.left - minX, left: leftCandLeft, top: sideTop },
        { placement: 'below', space: maxBottom - nodeBox.bottom, left: centeredLeft, top: belowCandTop },
        { placement: 'above', space: nodeBox.top - minY, left: centeredLeft, top: aboveCandTop },
      ]
      spaces.sort((a, b) => b.space - a.space)
      const best = spaces[0]
      return {
        left: Math.round(best.left),
        top: Math.round(best.top),
        placement: best.placement,
        nodeBox,
      }
    }

    function IntentTreeApp({
      ctx,
      sessionId: propSessionId = null,
      sourceSessionId = null,
      useSessions: useSessionsProp = null,
      useWorkspaces: useWorkspacesProp = null,
      tabVisible = true,
      tabActions = null,
      preferWide = false,
      initialScopeMode = null,
    }) {
      const allowWorkspaceSwitch = true
      const useSessionsSafe = typeof useSessionsProp === 'function' ? useSessionsProp : NOOP_USE_SESSIONS
      const useWorkspacesSafe = typeof useWorkspacesProp === 'function' ? useWorkspacesProp : NOOP_USE_WORKSPACES

      const fallbackPropSessionId = propSessionId || sourceSessionId || ''

      // Always observe the live active left-sidebar session first (never let a stale tab sourceSessionId freeze switching).
      const activeMainSessionId = useSessionsSafe((state) => readLiveMainSessionId(state)) || ''

      const [ctxLiveState, setCtxLiveState] = useState(() => readCtxLiveFollowState(ctx, fallbackPropSessionId))

      useEffect(() => {
        const syncFromCtx = () => {
          const next = readCtxLiveFollowState(ctx, fallbackPropSessionId)
          setCtxLiveState((prev) => (
            prev.liveSessionId === next.liveSessionId && prev.workspacePath === next.workspacePath
              ? prev
              : next
          ))
        }
        syncFromCtx()

        const unsubs = []
        const subscribeIfPossible = (observable) => {
          if (!observable || typeof observable.subscribe !== 'function') return
          try {
            const unsub = observable.subscribe(syncFromCtx)
            if (typeof unsub === 'function') unsubs.push(unsub)
          } catch {}
        }

        const sessionsSvc = readCtxService(ctx, 'sessions')
        const workspacesSvc = readCtxService(ctx, 'workspaces')
        const uiSessionSvc = readCtxService(ctx, 'uiSession')
        const uiWsSvc = readCtxService(ctx, 'uiWorkspace')

        subscribeIfPossible(sessionsSvc?.list)
        subscribeIfPossible(sessionsSvc)
        subscribeIfPossible(workspacesSvc?.list)
        subscribeIfPossible(workspacesSvc)
        subscribeIfPossible(uiSessionSvc)
        subscribeIfPossible(uiWsSvc)

        return () => {
          for (const unsub of unsubs) {
            try { unsub() } catch {}
          }
        }
      }, [ctx, fallbackPropSessionId])

      const boundSessionId = activeMainSessionId || ctxLiveState.liveSessionId || fallbackPropSessionId || ''

      const sessionCwd = useSessionsSafe((state) => readSessionCwd(state, boundSessionId)) || ''

      const workspaceMatchBySession = useWorkspacesSafe((state) => readWorkspacePathForSession(state, boundSessionId)) || ''

      const clientWorkspaceItems = useWorkspacesSafe((state) => (
        Array.isArray(state?.items) ? state.items : null
      ))

      const clientRunningKey = useSessionsSafe((state) => readRunningSessionIdsFromClientState(state).join('\u0001')) || ''
      const clientRunningSessionIds = useMemo(
        () => (clientRunningKey ? clientRunningKey.split('\u0001').filter(Boolean) : []),
        [clientRunningKey],
      )
      const sessionTitlesCacheRef = useRef({ byId: null, titles: {}, version: 0 })
      const clientSessionTitles = useSessionsSafe((state) => {
        const cache = sessionTitlesCacheRef.current
        const byId = state?.byId || null
        if (byId && byId === cache.byId) return cache.titles
        const next = readSessionTitlesFromClientState(state)
        const prev = cache.titles
        const prevKeys = Object.keys(prev)
        const nextKeys = Object.keys(next)
        let same = prevKeys.length === nextKeys.length
        if (same) {
          for (let i = 0; i < nextKeys.length; i++) {
            const k = nextKeys[i]
            if (prev[k] !== next[k]) {
              same = false
              break
            }
          }
        }
        cache.byId = byId
        if (!same) cache.titles = next
        return cache.titles
      }) || sessionTitlesCacheRef.current.titles
      const [sseLiveRunningIds, setSseLiveRunningIds] = useState(null)
      const [sseLiveFocusBySession, setSseLiveFocusBySession] = useState(null)
      const [summaryExpandedId, setSummaryExpandedId] = useState(null)
      const [childrenExpandedId, setChildrenExpandedId] = useState(null)
      const [archiveConfirmId, setArchiveConfirmId] = useState(null)
      const [wrapSearch, setWrapSearch] = useState('')
      const [editStatus, setEditStatus] = useState('')
      const [editKind, setEditKind] = useState('task')
      const [newRelNote, setNewRelNote] = useState('')
      const [wrapAsIntent, setWrapAsIntent] = useState(false)

      const [theme, setTheme] = useState('garden')
      const [layoutDirection, setLayoutDirection] = useState(() => readSavedLayoutDirection())
      const [scopeMode, setScopeMode] = useState(() => (
        preferWide && initialScopeMode === 'global' ? 'global' : 'workspace'
      ))
      const isGlobalMode = scopeMode === 'global'
      const [globalData, setGlobalData] = useState(null)
      const [globalViewState, setGlobalViewState] = useState(() => (
        normalizeGlobalViewState(readLocalStorageJson(GLOBAL_VIEW_STORAGE_KEY, null))
      ))
      const [expandedTrunkOpenIds, setExpandedTrunkOpenIds] = useState(() => new Set())
      const [globalFallbackMode, setGlobalFallbackMode] = useState(false)
      const [composerTargetWs, setComposerTargetWs] = useState(null)
      const globalViewStateRef = useRef(globalViewState)
      globalViewStateRef.current = globalViewState
      const globalLoadedOnceRef = useRef(false)
      const globalRequestSeqRef = useRef(0)

      // Embedded Lightweight Guild Hub Drawer state (preferWide main slot)
      const [hubDrawerOpen, setHubDrawerOpen] = useState(false)
      const [hubOverview, setHubOverview] = useState(null)
      const [hubUnavailable, setHubUnavailable] = useState(false)
      const [hubLoading, setHubLoading] = useState(false)
      const [hubCaptureText, setHubCaptureText] = useState('')
      const [hubQueryText, setHubQueryText] = useState('')
      const [hubQueryHits, setHubQueryHits] = useState(null)
      const [hubBusy, setHubBusy] = useState(false)

      const [serverWorkspaces, setServerWorkspaces] = useState([])
      const [manualWorkspacePath, setManualWorkspacePath] = useState(null)
      const [workspacePath, setWorkspacePath] = useState('')
      const [snapshot, setSnapshot] = useState(null)
      const [loading, setLoading] = useState(false)
      const [busy, setBusy] = useState(false)
      const [syncStatus, setSyncStatus] = useState('idle')
      const [errorBanner, setErrorBanner] = useState(null)
      const [conflictError, setConflictError] = useState(null)
      const [toast, setToast] = useState('')
      const [pageVisible, setPageVisible] = useState(() => (
        typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
      ))

      const [selectedId, setSelectedId] = useState(null)
      const [hoveredId, setHoveredId] = useState(null)
      const [filterStatus, setFilterStatus] = useState(null)
      const [searchQuery, setSearchQuery] = useState('')
      const [moreMenuOpen, setMoreMenuOpen] = useState(false)
      const [collapsedIds, setCollapsedIds] = useState(() => new Set())
      const [expandedOverrideIds, setExpandedOverrideIds] = useState(() => new Set())
      const [expandedRuleIds, setExpandedRuleIds] = useState(() => new Set())
      const [localCustomRules, setLocalCustomRules] = useState([])
      const [freeOpenExpanded, setFreeOpenExpanded] = useState(false)
      const [askDecisionTargetId, setAskDecisionTargetId] = useState(null)
      const [askDecisionQuestion, setAskDecisionQuestion] = useState('')
      const [askDecisionOptionsText, setAskDecisionOptionsText] = useState('')
      const [fxMap, setFxMap] = useState({})
      const [composerMode, setComposerMode] = useState(null)
      const [customRuling, setCustomRuling] = useState('')
      const [editTitle, setEditTitle] = useState('')
      const [editSummary, setEditSummary] = useState('')
      const [editParentId, setEditParentId] = useState('')
      const [wrapTitle, setWrapTitle] = useState('')
      const [wrapChildIds, setWrapChildIds] = useState([])
      const [mergeTargetId, setMergeTargetId] = useState('')

      // Infinite Canvas Viewport Transform State
      const [viewportSize, setViewportSize] = useState({ width: preferWide ? 820 : 420, height: 540 })
      const [viewport, setViewport] = useState({ tx: 0, ty: 0, scale: 1 })
      const [viewportAnimating, setViewportAnimating] = useState(false)
      const [isDragging, setIsDragging] = useState(false)

      const rootRef = useRef(null)
      const viewportRef = useRef(null)
      const worldRef = useRef(null)
      const viewportRectRef = useRef(null)
      const moreMenuRef = useRef(null)
      const viewportStateRef = useRef(viewport)
      viewportStateRef.current = viewport
      const viewportRafRef = useRef(null)
      const pendingViewportRef = useRef(null)
      const dragRef = useRef(null)
      const animTimerRef = useRef(null)
      const interactTimerRef = useRef(null)
      const initialFitKeyRef = useRef('')
      const prevLayoutDirRef = useRef(layoutDirection)

      const toastTimerRef = useRef(null)
      const requestSeqRef = useRef(0)
      const activeWorkspaceRef = useRef('')
      const activeSessionRef = useRef('')
      const boundSessionIdRef = useRef(boundSessionId)
      boundSessionIdRef.current = boundSessionId
      const latestRevisionRef = useRef(-1)
      const prevSessionKeyRef = useRef('')
      const prevTabVisibleRef = useRef(tabVisible)
      const pendingFocusNodeIdRef = useRef(null)

      const showToast = useCallback((msg) => {
        setToast(msg)
        clearTimeout(toastTimerRef.current)
        toastTimerRef.current = setTimeout(() => setToast(''), 2600)
      }, [])

      const triggerFx = useCallback((nodeId, fxType) => {
        setFxMap(prev => ({ ...prev, [nodeId]: `${fxType}-${Date.now()}` }))
        setTimeout(() => {
          setFxMap(prev => {
            const next = { ...prev }
            delete next[nodeId]
            return next
          })
        }, 1250)
      }, [])

      const applyViewport = useCallback((next, animate = false) => {
        const clamped = {
          tx: Math.round(next.tx),
          ty: Math.round(next.ty),
          scale: Number(clamp(next.scale, MIN_SCALE, MAX_SCALE).toFixed(3)),
        }
        clearTimeout(animTimerRef.current)
        if (viewportRafRef.current != null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(viewportRafRef.current)
          viewportRafRef.current = null
        }
        pendingViewportRef.current = null
        if (animate) {
          setViewportAnimating(true)
          animTimerRef.current = setTimeout(() => setViewportAnimating(false), 380)
        } else {
          setViewportAnimating(false)
        }
        viewportStateRef.current = clamped
        setViewport(clamped)
      }, [])

      // Coalesce rapid wheel & drag pointermove events to at most 1 React commit per animation frame
      const scheduleViewport = useCallback((next) => {
        const clamped = {
          tx: Math.round(next.tx),
          ty: Math.round(next.ty),
          scale: Number(clamp(next.scale, MIN_SCALE, MAX_SCALE).toFixed(3)),
        }
        clearTimeout(animTimerRef.current)
        // Promote GPU compositor layer ONLY while actively zooming/panning; release after 140ms so Chromium crisp-rerasterizes zoomed text/SVG
        const worldEl = worldRef.current
        if (worldEl && worldEl.classList) {
          worldEl.classList.add('is-interacting')
          clearTimeout(interactTimerRef.current)
          interactTimerRef.current = setTimeout(() => {
            if (!dragRef.current) worldRef.current?.classList?.remove('is-interacting')
          }, 140)
        }
        viewportStateRef.current = clamped
        pendingViewportRef.current = clamped
        if (typeof requestAnimationFrame !== 'function') {
          pendingViewportRef.current = null
          setViewportAnimating(false)
          setViewport(clamped)
          return
        }
        if (viewportRafRef.current != null) return
        viewportRafRef.current = requestAnimationFrame(() => {
          viewportRafRef.current = null
          const latest = pendingViewportRef.current
          pendingViewportRef.current = null
          if (!latest) return
          setViewportAnimating(false)
          setViewport((prev) => (
            prev.tx === latest.tx && prev.ty === latest.ty && prev.scale === latest.scale ? prev : latest
          ))
        })
      }, [])

      useEffect(() => () => {
        clearTimeout(animTimerRef.current)
        clearTimeout(interactTimerRef.current)
        if (viewportRafRef.current != null && typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(viewportRafRef.current)
          viewportRafRef.current = null
        }
      }, [])

      useEffect(() => {
        if (typeof document === 'undefined') return
        const onVis = () => setPageVisible(document.visibilityState !== 'hidden')
        document.addEventListener('visibilitychange', onVis)
        return () => document.removeEventListener('visibilitychange', onVis)
      }, [])

      // Measure actual canvas viewport size (zero layout thrash because drawer is absolute overlay!)
      useEffect(() => {
        const el = viewportRef.current
        if (!el) return
        const update = () => {
          const rect = el.getBoundingClientRect()
          if (rect.width > 0 && rect.height > 0) {
            viewportRectRef.current = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
            setViewportSize(prev => (
              Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
                ? { width: Math.round(rect.width), height: Math.round(rect.height) }
                : prev
            ))
          }
        }
        update()
        if (typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver(update)
        ro.observe(el)
        return () => ro.disconnect()
      }, [])

      // Global Escape key + outside click for More Menu
      useEffect(() => {
        if (typeof window === 'undefined') return
        const onKeyDown = (ev) => {
          if (ev.key !== 'Escape') return
          if (moreMenuOpen) {
            setMoreMenuOpen(false)
            return
          }
          if (composerMode) {
            setComposerMode(null)
            return
          }
          if (hubDrawerOpen) {
            setHubDrawerOpen(false)
            return
          }
          if (selectedId) {
            setSelectedId(null)
            return
          }
          if (searchQuery) {
            setSearchQuery('')
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [moreMenuOpen, composerMode, hubDrawerOpen, selectedId, searchQuery])

      useEffect(() => {
        if (!moreMenuOpen || typeof document === 'undefined') return
        const onDown = (ev) => {
          if (moreMenuRef.current && !moreMenuRef.current.contains(ev.target)) {
            setMoreMenuOpen(false)
          }
        }
        document.addEventListener('pointerdown', onDown)
        return () => document.removeEventListener('pointerdown', onDown)
      }, [moreMenuOpen])

      const isCompact = viewportSize.width < 560

      // Workspace auto-following
      const resolveCtxFallbackWorkspace = useCallback(() => {
        const live = readCtxLiveFollowState(ctx, boundSessionId)
        return live.workspacePath || ''
      }, [ctx, boundSessionId])

      const serverWorkspaceMatchBySession = useMemo(
        () => readWorkspacePathForSession(serverWorkspaces, boundSessionId),
        [serverWorkspaces, boundSessionId],
      )

      const followedWorkspacePath =
        sessionCwd ||
        workspaceMatchBySession ||
        ctxLiveState.workspacePath ||
        resolveCtxFallbackWorkspace() ||
        serverWorkspaceMatchBySession ||
        ''

      const workspaces = useMemo(() => {
        const byPath = new Map()
        const mergeEntry = (rawPath, meta = {}) => {
          if (!rawPath || typeof rawPath !== 'string') return
          const clean = rawPath.trim()
          if (!clean) return
          const existing = byPath.get(clean)
          const resolvedName = meta.title || meta.name || existing?.name || basenameOfPath(clean) || clean
          const nextInitialized = typeof meta.initialized === 'boolean'
            ? meta.initialized
            : (typeof meta.hasIntentTree === 'boolean'
                ? meta.hasIntentTree
                : existing?.initialized)
          const nextSessionIds = Array.isArray(meta.sessionIds)
            ? Array.from(new Set([...(existing?.sessionIds || []), ...meta.sessionIds]))
            : existing?.sessionIds
          byPath.set(clean, {
            ...(existing || {}),
            path: clean,
            name: resolvedName,
            title: meta.title || existing?.title || resolvedName,
            workspaceId: meta.workspaceId || existing?.workspaceId || null,
            ...(typeof nextInitialized === 'boolean' ? { initialized: nextInitialized } : {}),
            ...(typeof meta.hasIntentTree === 'boolean' ? { hasIntentTree: meta.hasIntentTree } : {}),
            ...(typeof meta.activeCount === 'number' ? { activeCount: meta.activeCount } : {}),
            ...(typeof meta.runningCount === 'number' ? { runningCount: meta.runningCount } : {}),
            ...(typeof meta.needsDecisionCount === 'number' ? { needsDecisionCount: meta.needsDecisionCount } : {}),
            ...(typeof meta.totalCount === 'number' ? { totalCount: meta.totalCount } : {}),
            ...(typeof meta.isEmpty === 'boolean' ? { isEmpty: meta.isEmpty } : {}),
            ...(typeof meta.isDormant === 'boolean' ? { isDormant: meta.isDormant } : {}),
            ...(Array.isArray(nextSessionIds) ? { sessionIds: nextSessionIds } : {}),
          })
        }
        if (Array.isArray(clientWorkspaceItems)) {
          for (const ws of clientWorkspaceItems) {
            if (ws?.path) {
              mergeEntry(ws.path, {
                title: ws.title,
                name: ws.name || basenameOfPath(ws.path),
                workspaceId: ws.workspaceId || ws.id || null,
                sessionIds: Array.isArray(ws.sessionIds) ? ws.sessionIds : undefined,
              })
            }
          }
        }
        for (const ws of serverWorkspaces) {
          if (ws?.path) {
            mergeEntry(ws.path, {
              title: ws.title,
              name: ws.name || basenameOfPath(ws.path),
              workspaceId: ws.workspaceId || null,
              initialized: ws.initialized,
              hasIntentTree: ws.hasIntentTree,
              activeCount: ws.activeCount,
              runningCount: ws.runningCount,
              needsDecisionCount: ws.needsDecisionCount,
              totalCount: ws.totalCount,
              isEmpty: ws.isEmpty,
              isDormant: ws.isDormant,
              sessionIds: Array.isArray(ws.sessionIds) ? ws.sessionIds : undefined,
            })
          }
        }
        if (followedWorkspacePath) {
          mergeEntry(followedWorkspacePath, { name: basenameOfPath(followedWorkspacePath) })
        }
        return Array.from(byPath.values())
      }, [followedWorkspacePath, clientWorkspaceItems, serverWorkspaces])

      const serverWorkspacesRef = useRef(serverWorkspaces)
      serverWorkspacesRef.current = serverWorkspaces
      const knownWorkspacePathsRef = useRef(new Set())
      knownWorkspacePathsRef.current = new Set(workspaces.map(w => w.path))

      useEffect(() => {
        if (!allowWorkspaceSwitch && manualWorkspacePath !== null) {
          setManualWorkspacePath(null)
        }
      }, [allowWorkspaceSwitch, manualWorkspacePath])

      useEffect(() => {
        const sessionKey = `${boundSessionId}::${followedWorkspacePath}`
        if (prevSessionKeyRef.current && prevSessionKeyRef.current !== sessionKey) {
          setManualWorkspacePath(null)
          if (!preferWide) {
            setScopeMode('workspace')
          }
        }
        prevSessionKeyRef.current = sessionKey
      }, [boundSessionId, followedWorkspacePath, preferWide])

      const effectiveManualWorkspace = allowWorkspaceSwitch ? manualWorkspacePath : null
      const targetWorkspacePath = effectiveManualWorkspace || followedWorkspacePath
      const isManualOverride = Boolean(
        allowWorkspaceSwitch &&
        effectiveManualWorkspace &&
        (!followedWorkspacePath || effectiveManualWorkspace !== followedWorkspacePath),
      )

      const inflightSnapshotRef = useRef({ key: '', promise: null })
      const lastLoadedSnapshotRef = useRef({ key: '', ts: 0, snapshot: null })

      const loadSnapshot = useCallback(async (targetWs, opts = {}) => {
        const { silent = false, sessionId = '', force = false } = opts || {}
        const reqKey = targetWs ? `ws:${targetWs}` : (sessionId ? `sid:${sessionId}` : 'default')
        if (!force && inflightSnapshotRef.current.key === reqKey && inflightSnapshotRef.current.promise) {
          return inflightSnapshotRef.current.promise
        }
        if (
          silent &&
          !force &&
          lastLoadedSnapshotRef.current.key === reqKey &&
          lastLoadedSnapshotRef.current.snapshot &&
          Date.now() - lastLoadedSnapshotRef.current.ts < 350
        ) {
          return lastLoadedSnapshotRef.current.snapshot
        }
        const seq = ++requestSeqRef.current
        if (!silent) {
          setLoading(true)
          setErrorBanner(null)
        }
        const run = (async () => {
          try {
            const params = new URLSearchParams()
            if (targetWs) {
              params.set('workspace', targetWs)
            } else if (sessionId) {
              params.set('sessionId', sessionId)
            }
            const q = params.toString() ? `?${params.toString()}` : ''
            const data = await apiGet(`/api/dsh-intent-tree.snapshot${q}`)
            if (seq !== requestSeqRef.current) return null
            const nextSnap = data.snapshot
            const prevWs = activeWorkspaceRef.current
            const nextWs = nextSnap?.workspacePath || targetWs || ''
            setSnapshot(nextSnap)
            setSseLiveRunningIds(null)
            if (prevWs && nextWs && prevWs !== nextWs) {
              setSelectedId(null)
              setConflictError(null)
              setFilterStatus(null)
              setSearchQuery('')
              initialFitKeyRef.current = ''
            } else if (!silent) {
              setConflictError(null)
            }
            if (nextWs) {
              activeWorkspaceRef.current = nextWs
              setWorkspacePath(nextWs)
            }
            activeSessionRef.current = sessionId || boundSessionIdRef.current || ''
            latestRevisionRef.current = typeof nextSnap?.revision === 'number' ? nextSnap.revision : 0
            lastLoadedSnapshotRef.current = { key: reqKey, ts: Date.now(), snapshot: nextSnap }
            return nextSnap
          } catch (err) {
            if (seq !== requestSeqRef.current) return null
            if (!silent) setErrorBanner(err.message || String(err))
            return null
          } finally {
            if (inflightSnapshotRef.current.promise === run) {
              inflightSnapshotRef.current = { key: '', promise: null }
            }
            if (!silent && seq === requestSeqRef.current) {
              setLoading(false)
            }
          }
        })()
        inflightSnapshotRef.current = { key: reqKey, promise: run }
        return run
      }, [])

      const loadWorkspaces = useCallback(async () => {
        try {
          const res = await apiGet('/api/dsh-intent-tree.workspaces')
          const list = res.workspaces ?? []
          setServerWorkspaces(list)
          return list
        } catch {
          return []
        }
      }, [])

      const inflightGlobalRef = useRef(null)

      const loadGlobalFederation = useCallback(async ({ silent = false, force = false } = {}) => {
        if (silent && !force && inflightGlobalRef.current) {
          return inflightGlobalRef.current
        }
        const seq = ++globalRequestSeqRef.current
        if (!silent) {
          setLoading(true)
          setErrorBanner(null)
        }
        const run = (async () => {
          try {
            const data = await fetchGlobalFederation()
            if (seq !== globalRequestSeqRef.current) return null
            setGlobalData(data)
            setGlobalFallbackMode(Boolean(data?.synthesizedFallback))
            if (!globalLoadedOnceRef.current && data?.viewState) {
              globalLoadedOnceRef.current = true
              setGlobalViewState(normalizeGlobalViewState(data.viewState))
            }
            if (Array.isArray(data?.errors) && data.errors.length > 0) {
              const summary = data.errors
                .map(e => `${e?.name || e?.workspace || '未知工作区'}（${e?.code || 'ERROR'}）`)
                .join('、')
              setErrorBanner(`部分工作区账本读取失败（已跳过）：${summary}`)
            } else if (!silent) {
              setErrorBanner(null)
            }
            return data
          } catch (err) {
            if (seq !== globalRequestSeqRef.current) return null
            if (!silent) setErrorBanner(err?.message || String(err))
            return null
          } finally {
            if (inflightGlobalRef.current === run) {
              inflightGlobalRef.current = null
            }
            if (!silent && seq === globalRequestSeqRef.current) {
              setLoading(false)
            }
          }
        })()
        inflightGlobalRef.current = run
        return run
      }, [])

      const updateGlobalViewState = useCallback((updater) => {
        const cur = globalViewStateRef.current
        const nextRaw = typeof updater === 'function' ? updater(cur) : updater
        const next = normalizeGlobalViewState(nextRaw)
        globalViewStateRef.current = next
        setGlobalViewState(next)
        void apiSaveGlobalViewState(next).catch((err) => {
          setErrorBanner(err?.message || String(err))
        })
        return next
      }, [])

      const toggleGlobalWorkspaceExpanded = useCallback((wsPath, defaultExpanded = false) => {
        if (!wsPath || wsPath === GLOBAL_WORKSPACE_ID) return
        updateGlobalViewState((cur) => {
          const exp = new Set(cur.expandedWorkspaces)
          const col = new Set(cur.collapsedWorkspaces)
          const currentlyExpanded = exp.has(wsPath) ? true : col.has(wsPath) ? false : Boolean(defaultExpanded)
          if (currentlyExpanded) {
            exp.delete(wsPath)
            col.add(wsPath)
          } else {
            col.delete(wsPath)
            exp.add(wsPath)
          }
          return {
            ...cur,
            expandedWorkspaces: Array.from(exp),
            collapsedWorkspaces: Array.from(col),
          }
        })
      }, [updateGlobalViewState])

      const toggleGlobalArchiveExpanded = useCallback((key) => {
        if (!key) return
        updateGlobalViewState((cur) => {
          const set = new Set(cur.expandedArchiveWorkspaces)
          if (set.has(key)) set.delete(key)
          else set.add(key)
          return {
            ...cur,
            expandedArchiveWorkspaces: Array.from(set),
          }
        })
      }, [updateGlobalViewState])

      const drillIntoWorkspace = useCallback((wsPath) => {
        if (!wsPath || wsPath === GLOBAL_WORKSPACE_ID) return
        setScopeMode('workspace')
        if (followedWorkspacePath && wsPath === followedWorkspacePath) {
          setManualWorkspacePath(null)
        } else {
          setManualWorkspacePath(wsPath)
        }
        setSelectedId(null)
        setHoveredId(null)
        setFilterStatus(null)
        setSearchQuery('')
        setHubDrawerOpen(false)
        initialFitKeyRef.current = ''
        void loadSnapshot(wsPath, { silent: false })
      }, [followedWorkspacePath, loadSnapshot])

      const returnToGlobalMode = useCallback(() => {
        setScopeMode('global')
        setSelectedId(null)
        setHoveredId(null)
        setFilterStatus(null)
        setSearchQuery('')
        initialFitKeyRef.current = ''
        void loadGlobalFederation({ silent: false })
      }, [loadGlobalFederation])

      const loadHubOverview = useCallback(async ({ silent = false } = {}) => {
        if (!silent) setHubLoading(true)
        try {
          const res = await fetchHubOverview()
          if (res.unavailable) {
            setHubUnavailable(true)
            setHubOverview(null)
            return res
          }
          setHubUnavailable(false)
          setHubOverview(res.data)
          return res
        } catch (err) {
          if (!silent) showToast(`集散枢纽加载受阻：${err?.message || err}`)
          return null
        } finally {
          if (!silent) setHubLoading(false)
        }
      }, [showToast])

      const handleHubCaptureSubmit = useCallback(async (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
        const text = hubCaptureText.trim()
        if (!text || hubBusy) return
        setHubBusy(true)
        try {
          await submitHubInbox({
            text,
            originCwd: workspacePath || followedWorkspacePath || '',
            originSession: boundSessionId || '',
          })
          setHubCaptureText('')
          showToast('✦ 已记入集散枢纽收件箱')
          await loadHubOverview({ silent: true })
        } catch (err) {
          showToast(`写入收件箱受阻：${err?.message || err}`)
        } finally {
          setHubBusy(false)
        }
      }, [hubCaptureText, hubBusy, workspacePath, followedWorkspacePath, boundSessionId, showToast, loadHubOverview])

      const handleHubRouteItem = useCallback(async (entryId, sinkId, target, mode = 'open') => {
        if (!entryId || !sinkId || hubBusy) return
        setHubBusy(true)
        try {
          await routeHubEntry({ entryId, sinkId, target, mode })
          const sinkLabel = sinkId === 'intent-tree' ? '意图树' : sinkId === 'sediment' ? '沉淀库' : '会话'
          showToast(`✦ 已分拣到${sinkLabel}`)
          await loadHubOverview({ silent: true })
          if (sinkId === 'intent-tree' && isGlobalMode) {
            void loadGlobalFederation({ silent: true })
          }
        } catch (err) {
          showToast(`分拣受阻：${err?.message || err}`)
        } finally {
          setHubBusy(false)
        }
      }, [hubBusy, showToast, loadHubOverview, isGlobalMode, loadGlobalFederation])

      const handleHubQuerySubmit = useCallback(async (ev) => {
        if (ev && typeof ev.preventDefault === 'function') ev.preventDefault()
        const q = hubQueryText.trim()
        if (!q) {
          setHubQueryHits(null)
          return
        }
        setHubBusy(true)
        try {
          const res = await queryHubCrossDomain({ q })
          setHubQueryHits(Array.isArray(res?.hits) ? res.hits : [])
        } catch (err) {
          showToast(`跨域检索受阻：${err?.message || err}`)
        } finally {
          setHubBusy(false)
        }
      }, [hubQueryText, showToast])

      useEffect(() => { void loadWorkspaces() }, [loadWorkspaces])

      useEffect(() => {
        if (isGlobalMode) {
          void loadGlobalFederation({ silent: Boolean(globalData) })
          return
        }
        if (targetWorkspacePath) {
          const sameWs = activeWorkspaceRef.current === targetWorkspacePath
          void loadSnapshot(targetWorkspacePath, { silent: sameWs, sessionId: boundSessionId })
          return
        }
        if (boundSessionId) {
          void loadSnapshot('', { silent: false, sessionId: boundSessionId })
          return
        }
        const fallbackWs = workspaces[0]?.path || ''
        void loadSnapshot(fallbackWs, { silent: false })
      }, [isGlobalMode, targetWorkspacePath, boundSessionId, loadSnapshot, loadGlobalFederation])

      useEffect(() => {
        if (!preferWide || !hubDrawerOpen) return
        void loadHubOverview({ silent: Boolean(hubOverview) })
      }, [preferWide, hubDrawerOpen, loadHubOverview])

      const workspaceMatchesCurrentSession = !boundSessionId || !activeSessionRef.current || activeSessionRef.current === boundSessionId

      useEffect(() => {
        if (!tabActions || typeof tabActions.bindCommands !== 'function') return
        return tabActions.bindCommands({
          refresh: () => {
            if (isGlobalMode) {
              void loadGlobalFederation({ silent: false, force: true })
              void loadWorkspaces()
              return
            }
            const ws = targetWorkspacePath || (workspaceMatchesCurrentSession ? activeWorkspaceRef.current : '')
            void loadSnapshot(ws, {
              silent: false,
              force: true,
              sessionId: ws ? '' : boundSessionId,
            })
          },
        })
      }, [tabActions, isGlobalMode, loadGlobalFederation, loadWorkspaces, loadSnapshot, targetWorkspacePath, boundSessionId, workspaceMatchesCurrentSession])

      useEffect(() => {
        const wasVisible = prevTabVisibleRef.current
        prevTabVisibleRef.current = tabVisible
        if (!wasVisible && tabVisible) {
          if (isGlobalMode) {
            void loadGlobalFederation({ silent: true })
            return
          }
          const ws = targetWorkspacePath || (workspaceMatchesCurrentSession ? activeWorkspaceRef.current : '')
          if (ws || boundSessionId) {
            void loadSnapshot(ws, { silent: true, sessionId: ws ? '' : boundSessionId })
          }
        }
      }, [tabVisible, isGlobalMode, loadGlobalFederation, targetWorkspacePath, boundSessionId, loadSnapshot, workspaceMatchesCurrentSession])

      // Real-time SSE sync (/api/dsh-intent-tree.events) — active in both global (workspace=*) and single-workspace modes
      const sseWorkspaceTarget = targetWorkspacePath || (workspaceMatchesCurrentSession ? workspacePath : '')
      const sseSessionFallback = sseWorkspaceTarget ? '' : boundSessionId
      const shouldStream = Boolean(tabVisible && pageVisible && (isGlobalMode || sseWorkspaceTarget || sseSessionFallback))

      useEffect(() => {
        if (!shouldStream || typeof EventSource === 'undefined') {
          setSyncStatus('idle')
          return
        }

        let disposed = false
        let es = null
        let reconnectTimer = null
        let globalDebounceTimer = null
        let fallbackPollTimer = null
        let retryMs = 1500
        let hadDisconnect = false

        const clearFallbackPoll = () => {
          if (fallbackPollTimer) {
            clearInterval(fallbackPollTimer)
            fallbackPollTimer = null
          }
        }

        const clearGlobalDebounce = () => {
          if (globalDebounceTimer) {
            clearTimeout(globalDebounceTimer)
            globalDebounceTimer = null
          }
        }

        const scheduleGlobalRefresh = (delayMs = 200, { refreshWorkspaces = false } = {}) => {
          if (disposed) return
          clearGlobalDebounce()
          globalDebounceTimer = setTimeout(() => {
            globalDebounceTimer = null
            if (disposed) return
            void loadGlobalFederation({ silent: true })
            if (refreshWorkspaces) void loadWorkspaces()
          }, delayMs)
        }

        const startFallbackPoll = () => {
          if (fallbackPollTimer || disposed) return
          fallbackPollTimer = setInterval(() => {
            if (disposed) return
            if (isGlobalMode) {
              void loadGlobalFederation({ silent: true })
              return
            }
            const ws = sseWorkspaceTarget || (sseSessionFallback ? '' : activeWorkspaceRef.current)
            void loadSnapshot(ws, {
              silent: true,
              sessionId: ws ? '' : sseSessionFallback,
            })
          }, isGlobalMode ? 5000 : 4000)
        }

        const connect = () => {
          if (disposed) return
          setSyncStatus('connecting')
          const params = new URLSearchParams()
          if (isGlobalMode) {
            params.set('workspace', '*')
          } else if (sseWorkspaceTarget) {
            params.set('workspace', sseWorkspaceTarget)
          } else if (sseSessionFallback) {
            params.set('sessionId', sseSessionFallback)
          }
          const url = `/api/dsh-intent-tree.events?${params.toString()}`

          try {
            es = new EventSource(url, { withCredentials: true })
          } catch {
            hadDisconnect = true
            setSyncStatus('reconnecting')
            startFallbackPoll()
            return
          }

          es.addEventListener('ready', (ev) => {
            if (disposed) return
            retryMs = 1500
            setSyncStatus('live')
            clearFallbackPoll()
            if (isGlobalMode) {
              if (hadDisconnect) {
                hadDisconnect = false
                scheduleGlobalRefresh(120, { refreshWorkspaces: true })
              }
              return
            }
            hadDisconnect = false
            try {
              const msg = JSON.parse(ev.data || '{}')
              const rev = typeof msg.revision === 'number' ? msg.revision : -1
              const msgWs = msg.workspacePath || sseWorkspaceTarget
              if (
                msgWs && (
                  activeWorkspaceRef.current !== msgWs ||
                  rev > latestRevisionRef.current ||
                  latestRevisionRef.current < 0
                )
              ) {
                void loadSnapshot(msgWs, { silent: true })
              }
            } catch {}
          })

          if (isGlobalMode) {
            const onGlobalUpdate = (ev) => {
              if (disposed) return
              retryMs = 1500
              setSyncStatus('live')
              clearFallbackPoll()
              let needRefreshWorkspaces = false
              try {
                const msg = JSON.parse(ev.data || '{}')
                const touchedList = []
                if (typeof msg.workspace === 'string' && msg.workspace && msg.workspace !== GLOBAL_WORKSPACE_ID && msg.workspace !== '*') {
                  touchedList.push(msg.workspace)
                }
                if (Array.isArray(msg.workspaces)) {
                  for (const w of msg.workspaces) {
                    if (typeof w === 'string' && w && w !== GLOBAL_WORKSPACE_ID && w !== '*') {
                      touchedList.push(w)
                    }
                  }
                }
                if (touchedList.some(w => !knownWorkspacePathsRef.current.has(w))) {
                  needRefreshWorkspaces = true
                }
              } catch {}
              scheduleGlobalRefresh(200, { refreshWorkspaces: needRefreshWorkspaces })
            }
            es.addEventListener('global-update', onGlobalUpdate)
            es.addEventListener('revision', onGlobalUpdate)
          } else {
            es.addEventListener('revision', (ev) => {
              if (disposed) return
              setSyncStatus('live')
              try {
                const msg = JSON.parse(ev.data || '{}')
                const rev = typeof msg.revision === 'number' ? msg.revision : -1
                const msgWs = msg.workspacePath || sseWorkspaceTarget || activeWorkspaceRef.current
                if (rev > latestRevisionRef.current || (msgWs && msgWs !== activeWorkspaceRef.current)) {
                  void loadSnapshot(msgWs, { silent: true })
                }
              } catch {
                void loadSnapshot(sseWorkspaceTarget || activeWorkspaceRef.current, { silent: true })
              }
            })

            es.addEventListener('live_sessions', (ev) => {
              if (disposed) return
              try {
                const msg = JSON.parse(ev.data || '{}')
                if (Array.isArray(msg.runningIds)) {
                  setSseLiveRunningIds(msg.runningIds)
                }
                if (msg.activeSpanBySession && typeof msg.activeSpanBySession === 'object' && Object.keys(msg.activeSpanBySession).length > 0) {
                  const derived = {}
                  for (const [sid, sp] of Object.entries(msg.activeSpanBySession)) {
                    if (!sp || !sp.open) continue
                    derived[sid] = {
                      nodeIds: Array.isArray(sp.activeNodeIds) ? sp.activeNodeIds : (sp.nodeIds || []),
                      claimedNodeIds: Array.isArray(sp.claimedNodeIds) ? sp.claimedNodeIds : [],
                      touchedNodeIds: Array.isArray(sp.touchedNodeIds) ? sp.touchedNodeIds : [],
                      explicit: Array.isArray(sp.claimedNodeIds) && sp.claimedNodeIds.length > 0,
                      note: sp.note || '',
                    }
                  }
                  setSseLiveFocusBySession(derived)
                } else if (msg.focusBySession && typeof msg.focusBySession === 'object') {
                  setSseLiveFocusBySession(msg.focusBySession)
                }
              } catch {}
            })
          }

          es.onerror = () => {
            if (disposed) return
            hadDisconnect = true
            try { es?.close() } catch {}
            es = null
            setSyncStatus('reconnecting')
            startFallbackPoll()
            if (reconnectTimer) clearTimeout(reconnectTimer)
            const wait = retryMs
            retryMs = Math.min(isGlobalMode ? 8000 : 5000, Math.round(retryMs * 1.7))
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null
              connect()
            }, wait)
          }
        }

        const onWindowFocus = () => {
          if (disposed) return
          if (isGlobalMode) {
            scheduleGlobalRefresh(150)
            return
          }
          const ws = sseWorkspaceTarget || (sseSessionFallback ? '' : activeWorkspaceRef.current)
          if (ws || sseSessionFallback) {
            void loadSnapshot(ws, { silent: true, sessionId: ws ? '' : sseSessionFallback })
          }
        }

        connect()
        if (typeof window !== 'undefined') {
          window.addEventListener('focus', onWindowFocus)
        }

        return () => {
          disposed = true
          if (reconnectTimer) clearTimeout(reconnectTimer)
          clearGlobalDebounce()
          clearFallbackPoll()
          if (es) {
            try { es.close() } catch {}
            es = null
          }
          if (typeof window !== 'undefined') {
            window.removeEventListener('focus', onWindowFocus)
          }
        }
      }, [shouldStream, isGlobalMode, sseWorkspaceTarget, sseSessionFallback, loadSnapshot, loadGlobalFederation, loadWorkspaces])

      // Shared workspace view state (.intent-tree/view.json) + localStorage fallback for pre-restart servers
      const wsViewKey = snapshot?.workspaceId || workspacePath || ''
      const wsCollapseStorageKey = useMemo(() => (wsViewKey ? `dsh-it:collapsed:${wsViewKey}` : ''), [wsViewKey])
      const wsExpandedStorageKey = useMemo(() => (wsViewKey ? `dsh-it:expanded:${wsViewKey}` : ''), [wsViewKey])
      const wsExpandedRulesStorageKey = useMemo(() => (wsViewKey ? `dsh-it:expanded-rules:${wsViewKey}` : ''), [wsViewKey])
      const wsLocalRulesStorageKey = useMemo(() => (wsViewKey ? `dsh-it:local-rules:${wsViewKey}` : ''), [wsViewKey])

      const lastViewWsRef = useRef('')
      const lastSyncedViewUpdatedAtRef = useRef('')
      const viewSaveTimerRef = useRef(null)
      const viewSetsRef = useRef({
        expandedRuleIds: new Set(),
        collapsedIds: new Set(),
        expandedOverrideIds: new Set(),
      })
      viewSetsRef.current = { expandedRuleIds, collapsedIds, expandedOverrideIds }

      useEffect(() => () => {
        if (viewSaveTimerRef.current) {
          clearTimeout(viewSaveTimerRef.current)
          viewSaveTimerRef.current = null
        }
      }, [])

      const schedulePersistViewState = useCallback((nextExpandedRules, nextCollapsed, nextExpandedOverrides) => {
        const expRulesArr = Array.from(nextExpandedRules || [])
        const collapsedArr = Array.from(nextCollapsed || [])
        const expOvArr = Array.from(nextExpandedOverrides || [])
        if (wsExpandedRulesStorageKey) writeLocalStorageJson(wsExpandedRulesStorageKey, expRulesArr)
        if (wsCollapseStorageKey) writeLocalStorageJson(wsCollapseStorageKey, collapsedArr)
        if (wsExpandedStorageKey) writeLocalStorageJson(wsExpandedStorageKey, expOvArr)

        const ws = activeWorkspaceRef.current || snapshot?.workspacePath || workspacePath
        if (!ws) return
        if (viewSaveTimerRef.current) clearTimeout(viewSaveTimerRef.current)
        viewSaveTimerRef.current = setTimeout(async () => {
          viewSaveTimerRef.current = null
          try {
            const saved = await apiSaveViewState({
              workspace: ws,
              sessionId: boundSessionId || undefined,
              expandedRuleRootIds: expRulesArr,
              collapsedNodeIds: collapsedArr,
              expandedOverrideNodeIds: expOvArr,
            })
            if (saved?.viewState?.updatedAt) {
              lastSyncedViewUpdatedAtRef.current = saved.viewState.updatedAt
            }
          } catch (err) {
            setErrorBanner(err?.message || String(err))
          }
        }, 120)
      }, [wsExpandedRulesStorageKey, wsCollapseStorageKey, wsExpandedStorageKey, snapshot?.workspacePath, workspacePath, boundSessionId])

      useEffect(() => {
        if (!wsViewKey) {
          lastViewWsRef.current = ''
          lastSyncedViewUpdatedAtRef.current = ''
          setCollapsedIds(new Set())
          setExpandedOverrideIds(new Set())
          setExpandedRuleIds(new Set())
          setLocalCustomRules([])
          return
        }
        const wsChanged = lastViewWsRef.current !== wsViewKey
        const serverView = snapshot?.viewState
        const serverUpdatedAt = typeof serverView?.updatedAt === 'string' ? serverView.updatedAt : ''
        const serverAdvanced = Boolean(serverUpdatedAt && serverUpdatedAt > (lastSyncedViewUpdatedAtRef.current || ''))

        if (wsChanged) {
          lastViewWsRef.current = wsViewKey
          lastSyncedViewUpdatedAtRef.current = serverUpdatedAt
          const savedLocalRules = readLocalStorageJson(wsLocalRulesStorageKey, [])
          setLocalCustomRules(Array.isArray(savedLocalRules) ? savedLocalRules.filter(r => r && r.id) : [])
          if (serverView && typeof serverView === 'object') {
            setExpandedRuleIds(new Set(Array.isArray(serverView.expandedRuleRootIds) ? serverView.expandedRuleRootIds : []))
            setCollapsedIds(new Set(Array.isArray(serverView.collapsedNodeIds) ? serverView.collapsedNodeIds : []))
            setExpandedOverrideIds(new Set(Array.isArray(serverView.expandedOverrideNodeIds) ? serverView.expandedOverrideNodeIds : []))
          } else {
            const savedCollapsed = readLocalStorageJson(wsCollapseStorageKey, [])
            setCollapsedIds(new Set(Array.isArray(savedCollapsed) ? savedCollapsed.filter(id => typeof id === 'string') : []))
            const savedExpanded = readLocalStorageJson(wsExpandedStorageKey, [])
            setExpandedOverrideIds(new Set(Array.isArray(savedExpanded) ? savedExpanded.filter(id => typeof id === 'string') : []))
            const savedRules = readLocalStorageJson(wsExpandedRulesStorageKey, [])
            setExpandedRuleIds(new Set(Array.isArray(savedRules) ? savedRules.filter(id => typeof id === 'string') : []))
          }
        } else if (serverAdvanced && serverView) {
          lastSyncedViewUpdatedAtRef.current = serverUpdatedAt
          setExpandedRuleIds(new Set(Array.isArray(serverView.expandedRuleRootIds) ? serverView.expandedRuleRootIds : []))
          setCollapsedIds(new Set(Array.isArray(serverView.collapsedNodeIds) ? serverView.collapsedNodeIds : []))
          setExpandedOverrideIds(new Set(Array.isArray(serverView.expandedOverrideNodeIds) ? serverView.expandedOverrideNodeIds : []))
        }
      }, [wsViewKey, snapshot?.viewState, wsCollapseStorageKey, wsExpandedStorageKey, wsExpandedRulesStorageKey, wsLocalRulesStorageKey])

      // Layout & Derived Collections (Single-workspace isomorphic view OR Federated global forest)
      const canvasView = useMemo(
        () => buildCanvasViewSnapshot(snapshot, {
          collapsedIds,
          expandedOverrideIds,
          expandedRuleIds,
          extraRuleDefs: localCustomRules,
          freeOpenExpanded,
          foldCompletedRoots: true,
          foldRuleRoots: true,
          autoCollapseCompletedSubtrees: true,
        }),
        [snapshot, collapsedIds, expandedOverrideIds, expandedRuleIds, localCustomRules, freeOpenExpanded],
      )
      const globalCanvasView = useMemo(
        () => (isGlobalMode && globalData
          ? buildGlobalFederatedViewSnapshot(globalData, {
              viewStateOverride: globalViewState,
              expandedTrunkOpenIds,
            })
          : null),
        [isGlobalMode, globalData, globalViewState, expandedTrunkOpenIds],
      )
      const activeViewSnapshot = isGlobalMode
        ? (globalCanvasView?.viewSnapshot ?? null)
        : canvasView.viewSnapshot
      const layout = useMemo(
        () => computeTreeLayout(activeViewSnapshot, { direction: layoutDirection, federated: isGlobalMode }),
        [activeViewSnapshot, layoutDirection, isGlobalMode],
      )

      const switchLayoutDirection = useCallback((nextDir, silent = false) => {
        const normalized = normalizeLayoutDirection(nextDir, DEFAULT_LAYOUT_DIRECTION)
        setLayoutDirection(normalized)
        writeSavedLayoutDirection(normalized)
        if (!silent) {
          showToast(normalized === 'lr' ? '⇄ 已切换：左→右（脑图布局）' : '⇅ 已切换：上→下（经典布局）')
        }
      }, [showToast])

      const toggleLayoutDirection = useCallback(() => {
        switchLayoutDirection(layoutDirection === 'lr' ? 'tb' : 'lr')
      }, [layoutDirection, switchLayoutDirection])
      const emptyListRef = useRef([])
      const emptySetRef = useRef(new Set())
      const visibleNodes = activeViewSnapshot?.nodes ?? emptyListRef.current
      const visibleEdges = activeViewSnapshot?.edges ?? emptyListRef.current
      const visibleOpenItems = activeViewSnapshot?.open ?? emptyListRef.current
      const descendantStats = isGlobalMode ? (globalCanvasView?.descendantStats ?? {}) : canvasView.descendantStats
      const effectiveCollapsedIds = isGlobalMode ? (globalCanvasView?.effectiveCollapsedIds ?? emptySetRef.current) : canvasView.effectiveCollapsedIds
      const autoCollapsedIds = isGlobalMode ? (globalCanvasView?.autoCollapsedIds ?? emptySetRef.current) : canvasView.autoCollapsedIds
      const activeLiminalById = isGlobalMode ? (globalCanvasView?.liminalById ?? null) : (canvasView?.liminalById ?? null)
      const ruleRoots = canvasView.ruleRoots || []
      const archiveRootNodes = isGlobalMode ? (globalCanvasView?.archiveRootNodes ?? emptyListRef.current) : (canvasView.archiveRootNodes || [])
      const foldedRootIds = canvasView.foldedRootIds || emptySetRef.current
      const trophySummary = canvasView.trophySummary

      const toggleCollapseNode = useCallback((nodeId) => {
        if (!nodeId) return
        if (isGlobalMode) {
          const stat = descendantStats[nodeId]
          const isAutoAllDone = Boolean(stat?.allChildrenAccepted)
          const currentlyCollapsed = effectiveCollapsedIds.has(nodeId)
          updateGlobalViewState((cur) => {
            const nextCollapsed = new Set(cur.collapsedNodes)
            const nextExpanded = new Set(cur.expandedNodes)
            if (isAutoAllDone) {
              if (currentlyCollapsed) {
                nextExpanded.add(nodeId)
                nextCollapsed.delete(nodeId)
              } else {
                nextExpanded.delete(nodeId)
                nextCollapsed.delete(nodeId)
              }
            } else {
              if (nextCollapsed.has(nodeId)) nextCollapsed.delete(nodeId)
              else nextCollapsed.add(nodeId)
            }
            return {
              ...cur,
              collapsedNodes: Array.from(nextCollapsed),
              expandedNodes: Array.from(nextExpanded),
            }
          })
          return
        }
        const stat = descendantStats[nodeId]
        const isAutoAllDone = Boolean(stat?.allChildrenAccepted)
        const currentlyCollapsed = effectiveCollapsedIds.has(nodeId)
        const cur = viewSetsRef.current
        const nextCollapsed = new Set(cur.collapsedIds)
        const nextExpandedOverride = new Set(cur.expandedOverrideIds)

        if (isAutoAllDone) {
          if (currentlyCollapsed) {
            nextExpandedOverride.add(nodeId)
            nextCollapsed.delete(nodeId)
          } else {
            nextExpandedOverride.delete(nodeId)
            nextCollapsed.delete(nodeId)
          }
        } else {
          if (nextCollapsed.has(nodeId)) nextCollapsed.delete(nodeId)
          else nextCollapsed.add(nodeId)
        }

        setCollapsedIds(nextCollapsed)
        setExpandedOverrideIds(nextExpandedOverride)
        schedulePersistViewState(cur.expandedRuleIds, nextCollapsed, nextExpandedOverride)
      }, [isGlobalMode, updateGlobalViewState, descendantStats, effectiveCollapsedIds, schedulePersistViewState])

      const toggleRuleExpandedOnCanvas = useCallback((ruleId) => {
        if (!ruleId) return
        if (isGlobalMode) {
          if (ruleId === ARCHIVE_WORKSPACES_ROOT_ID) {
            toggleGlobalArchiveExpanded(ARCHIVE_WORKSPACES_ROOT_ID)
            return
          }
          const matchedArchive = archiveRootNodes.find(a => a.id === ruleId)
          if (matchedArchive?.workspacePath) {
            toggleGlobalArchiveExpanded(matchedArchive.workspacePath)
          }
          return
        }
        const cur = viewSetsRef.current
        const nextExpandedRules = new Set(cur.expandedRuleIds)
        if (nextExpandedRules.has(ruleId)) nextExpandedRules.delete(ruleId)
        else nextExpandedRules.add(ruleId)
        setExpandedRuleIds(nextExpandedRules)
        schedulePersistViewState(nextExpandedRules, cur.collapsedIds, cur.expandedOverrideIds)
      }, [isGlobalMode, toggleGlobalArchiveExpanded, archiveRootNodes, schedulePersistViewState])

      const revealNodeOnCanvas = useCallback((targetId) => {
        if (!targetId) return
        if (isGlobalMode) {
          const entry = itemMap.get(targetId)
          const wsPath = entry?.data?.workspacePath
          if (wsPath && wsPath !== GLOBAL_WORKSPACE_ID) {
            updateGlobalViewState((cur) => {
              const exp = new Set(cur.expandedWorkspaces)
              const col = new Set(cur.collapsedWorkspaces)
              col.delete(wsPath)
              exp.add(wsPath)
              return {
                ...cur,
                expandedWorkspaces: Array.from(exp),
                collapsedWorkspaces: Array.from(col),
              }
            })
          }
          return
        }
        const byId = new Map((snapshot?.nodes ?? []).map(n => [n.id, n]))
        const target = byId.get(targetId)
        if (!target) return
        const cur = viewSetsRef.current
        const nextCollapsed = new Set(cur.collapsedIds)
        const nextExpandedOverride = new Set(cur.expandedOverrideIds)
        const nextExpandedRules = new Set(cur.expandedRuleIds)
        let changed = false

        let rootCursor = target
        let parentCur = target.parentId ? byId.get(target.parentId) : null
        const seen = new Set([targetId])
        while (parentCur && !seen.has(parentCur.id)) {
          seen.add(parentCur.id)
          rootCursor = parentCur
          if (effectiveCollapsedIds.has(parentCur.id)) {
            nextCollapsed.delete(parentCur.id)
            if (descendantStats[parentCur.id]?.allChildrenAccepted) {
              nextExpandedOverride.add(parentCur.id)
            }
            changed = true
          }
          parentCur = parentCur.parentId ? byId.get(parentCur.parentId) : null
        }

        // If the target's root is inside a collapsed archive rule root, expand that archive rule root on canvas
        for (const ar of archiveRootNodes) {
          if (ar.archiveCollapsed && Array.isArray(ar.matchedRootIds) && ar.matchedRootIds.includes(rootCursor.id)) {
            nextExpandedRules.add(ar.id)
            changed = true
          }
        }

        if (changed) {
          setCollapsedIds(nextCollapsed)
          setExpandedOverrideIds(nextExpandedOverride)
          setExpandedRuleIds(nextExpandedRules)
          schedulePersistViewState(nextExpandedRules, nextCollapsed, nextExpandedOverride)
        }
      }, [snapshot?.nodes, effectiveCollapsedIds, descendantStats, archiveRootNodes, schedulePersistViewState])

      const edges = isGlobalMode ? visibleEdges : (snapshot?.edges ?? [])
      const nodes = useMemo(
        () => (isGlobalMode ? Array.from(globalCanvasView?.rawNodeLookup?.values() ?? []) : (snapshot?.nodes ?? [])),
        [isGlobalMode, globalCanvasView, snapshot?.nodes],
      )
      const openItems = useMemo(
        () => (isGlobalMode ? Array.from(globalCanvasView?.rawOpenLookup?.values() ?? []) : (snapshot?.open ?? [])),
        [isGlobalMode, globalCanvasView, snapshot?.open],
      )

      // Merge backend liveSessions.runningIds (or real-time SSE live_sessions) WITH browser useSessions state
      const liveRunningSet = useMemo(() => {
        const set = new Set()
        const backendIds = sseLiveRunningIds !== null
          ? sseLiveRunningIds
          : (Array.isArray(snapshot?.liveSessions?.runningIds) ? snapshot.liveSessions.runningIds : [])
        for (const sid of backendIds) {
          if (sid && typeof sid === 'string' && sid.trim()) set.add(sid.trim())
        }
        if (isGlobalMode && Array.isArray(globalData?.workspaces)) {
          for (const w of globalData.workspaces) {
            for (const sid of w?.liveRunningIds ?? []) {
              if (sid && typeof sid === 'string' && sid.trim()) set.add(sid.trim())
            }
          }
        }
        for (const sid of clientRunningSessionIds) {
          if (sid && typeof sid === 'string' && sid.trim()) set.add(sid.trim())
        }
        return set
      }, [isGlobalMode, globalData, sseLiveRunningIds, snapshot?.liveSessions?.runningIds, clientRunningSessionIds])

      const liveFocusBySession = useMemo(() => {
        const merged = {}
        const snapFocus = snapshot?.liveSessions?.focusBySession
        if (snapFocus && typeof snapFocus === 'object') {
          Object.assign(merged, snapFocus)
        }
        if (isGlobalMode && Array.isArray(globalData?.workspaces)) {
          for (const w of globalData.workspaces) {
            const wsFocus = w?.snapshot?.liveSessions?.focusBySession
            if (wsFocus && typeof wsFocus === 'object') {
              for (const [sid, rec] of Object.entries(wsFocus)) {
                const rawIds = Array.isArray(rec?.nodeIds) ? rec.nodeIds : []
                const namespacedIds = rawIds.map(id => fedNodeId(w.workspace, id))
                if (!merged[sid]) {
                  merged[sid] = { ...rec, nodeIds: namespacedIds }
                } else {
                  merged[sid] = {
                    ...merged[sid],
                    nodeIds: Array.from(new Set([...(merged[sid].nodeIds || []), ...namespacedIds])),
                  }
                }
              }
            }
          }
        }
        if (!isGlobalMode && sseLiveFocusBySession && typeof sseLiveFocusBySession === 'object') {
          return sseLiveFocusBySession
        }
        return merged
      }, [isGlobalMode, globalData, snapshot?.liveSessions?.focusBySession, sseLiveFocusBySession])

      const sessionBindings = useMemo(
        () => computeClientSessionBindings(
          isGlobalMode ? { nodes } : snapshot,
          liveRunningSet,
          clientSessionTitles,
          liveFocusBySession,
        ),
        [isGlobalMode, nodes, snapshot, liveRunningSet, clientSessionTitles, liveFocusBySession],
      )

      const decisionNodes = useMemo(() => {
        const actionable = nodes.filter(
          n => n.status === 'needs_decision' && !(Array.isArray(n.pendingDecisionChildren) && n.pendingDecisionChildren.length > 0),
        )
        return actionable.length > 0 ? actionable : nodes.filter(n => n.status === 'needs_decision')
      }, [nodes])

      const itemMap = useMemo(() => {
        const m = new Map()
        for (const n of nodes) m.set(n.id, { kind: 'node', data: n })
        for (const o of openItems) m.set(o.id, { kind: 'open', data: o })
        for (const ar of archiveRootNodes) m.set(ar.id, { kind: 'archive_root', data: ar })
        if (isGlobalMode) {
          for (const vn of visibleNodes) {
            if (vn.isGlobalRoot) m.set(vn.id, { kind: 'global_root', data: vn })
            else if (vn.isWorkspaceRoot) m.set(vn.id, { kind: 'workspace_root', data: vn })
          }
        }
        return m
      }, [nodes, openItems, archiveRootNodes, isGlobalMode, visibleNodes])

      // Search Matching
      const qLower = searchQuery.trim().toLowerCase()
      const searchMatches = useMemo(() => {
        if (!qLower) return null
        const ids = []
        if (isGlobalMode) {
          for (const vn of visibleNodes) {
            if ((vn.isWorkspaceRoot || vn.isGlobalRoot) && `${vn.title || ''} ${vn.workspacePath || ''}`.toLowerCase().includes(qLower)) {
              ids.push(vn.id)
            }
          }
        }
        for (const n of nodes) {
          if (matchesSearchQuery(n, false, qLower)) ids.push(n.id)
        }
        for (const o of openItems) {
          if (matchesSearchQuery(o, true, qLower)) ids.push(o.id)
        }
        return { ids, set: new Set(ids) }
      }, [isGlobalMode, visibleNodes, nodes, openItems, qLower])

      // Viewport Camera Helpers
      const fitAll = useCallback((animate = true) => {
        const next = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
          padX: 34,
          padY: 34,
          maxScale: 1.05,
          minScale: MIN_SCALE,
          verticalBias: 0.5,
        })
        applyViewport(next, animate)
        return next
      }, [layout.bounds, viewportSize.width, viewportSize.height, applyViewport])

      const focusActive = useCallback((animate = true) => {
        const box = layout.activeBounds || layout.bounds
        const next = computeFitViewportForBox(box, viewportSize.width, viewportSize.height, {
          padX: 34,
          padY: 36,
          maxScale: 1.04,
          minScale: 0.45,
          verticalBias: 0.45,
        })
        applyViewport(next, animate)
        return next
      }, [layout.activeBounds, layout.bounds, viewportSize.width, viewportSize.height, applyViewport])

      const focusNodeById = useCallback((id, animate = true) => {
        const pos = layout.positions[id]
        if (!pos) return null
        const curScale = viewportStateRef.current.scale
        const targetScale = clamp(Math.max(curScale, 0.88), 0.72, 1.12)
        const vw = viewportSize.width
        const vh = viewportSize.height
        // Bias slightly left when drawer will sit on the right on wide canvas
        const centerTargetX = vw >= 620 ? vw * 0.38 : vw * 0.5
        const next = {
          tx: centerTargetX - pos[0] * targetScale,
          ty: vh * 0.46 - pos[1] * targetScale,
          scale: targetScale,
        }
        applyViewport(next, animate)
        return next
      }, [layout.positions, viewportSize.width, viewportSize.height, applyViewport])

      const focusIds = useCallback((ids, animate = true) => {
        const pts = ids.map(id => layout.positions[id]).filter(Boolean)
        if (pts.length === 0) return null
        if (pts.length === 1) return focusNodeById(ids[0], animate)
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
        for (const [x, y] of pts) {
          if (x < minX) minX = x
          if (x > maxX) maxX = x
          if (y < minY) minY = y
          if (y > maxY) maxY = y
        }
        const box = {
          x: minX - 105,
          y: minY - 64,
          w: (maxX - minX) + 210,
          h: (maxY - minY) + 148,
        }
        const next = computeFitViewportForBox(box, viewportSize.width, viewportSize.height, {
          padX: 36,
          padY: 36,
          maxScale: 1.04,
          minScale: MIN_SCALE,
          verticalBias: 0.48,
        })
        applyViewport(next, animate)
        return next
      }, [layout.positions, viewportSize.width, viewportSize.height, applyViewport, focusNodeById])

      const zoomByFactor = useCallback((factor, anchorX = null, anchorY = null, animate = false) => {
        const cur = viewportStateRef.current
        const ax = anchorX !== null ? anchorX : viewportSize.width / 2
        const ay = anchorY !== null ? anchorY : viewportSize.height / 2
        const nextScale = clamp(cur.scale * factor, MIN_SCALE, MAX_SCALE)
        if (Math.abs(nextScale - cur.scale) < 0.0005) return cur
        const worldX = (ax - cur.tx) / cur.scale
        const worldY = (ay - cur.ty) / cur.scale
        const next = {
          tx: ax - worldX * nextScale,
          ty: ay - worldY * nextScale,
          scale: nextScale,
        }
        applyViewport(next, animate)
        return next
      }, [viewportSize.width, viewportSize.height, applyViewport])

      const resetZoom100 = useCallback(() => {
        const box = layout.activeBounds || layout.bounds
        const cx = box.x + box.w / 2
        const cy = box.y + box.h / 2
        applyViewport({
          tx: viewportSize.width / 2 - cx,
          ty: viewportSize.height * 0.44 - cy,
          scale: 1,
        }, true)
      }, [layout.activeBounds, layout.bounds, viewportSize.width, viewportSize.height, applyViewport])

      // Smart Initial Camera Positioning on First Load / Workspace Switch / Global Toggle
      useEffect(() => {
        if (isGlobalMode) {
          if (!globalData || visibleNodes.length === 0) return
          if (viewportSize.width <= 0 || viewportSize.height <= 0) return
          const gKey = `global::${layoutDirection}::nonempty`
          if (initialFitKeyRef.current === gKey) return
          initialFitKeyRef.current = gKey
          const fullFit = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
            padX: 34,
            padY: 34,
            maxScale: 1.0,
          })
          applyViewport(fullFit, false)
          return
        }
        if (!snapshot || (nodes.length === 0 && openItems.length === 0)) return
        if (viewportSize.width <= 0 || viewportSize.height <= 0) return
        const wsKey = `${snapshot.workspacePath || workspacePath || 'ws'}::nonempty`
        if (initialFitKeyRef.current === wsKey) return
        initialFitKeyRef.current = wsKey

        const fullFit = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
          padX: 30,
          padY: 30,
          maxScale: 1.05,
        })
        if (fullFit.scale >= 0.62 || !layout.activeBounds) {
          applyViewport(fullFit, false)
        } else {
          focusActive(false)
        }
      }, [isGlobalMode, globalData, visibleNodes.length, layoutDirection, snapshot, nodes.length, openItems.length, viewportSize.width, viewportSize.height, workspacePath, layout.bounds, layout.activeBounds, applyViewport, focusActive])

      // Smoothly re-fit camera when user toggles between LR and TB layout directions
      useEffect(() => {
        if (prevLayoutDirRef.current === layoutDirection) return
        prevLayoutDirRef.current = layoutDirection
        if (isGlobalMode) {
          if (!globalData || visibleNodes.length === 0) return
          if (viewportSize.width <= 0 || viewportSize.height <= 0) return
          const fullFit = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
            padX: 34,
            padY: 34,
            maxScale: 1.0,
          })
          applyViewport(fullFit, true)
          return
        }
        if (!snapshot || (nodes.length === 0 && openItems.length === 0)) return
        if (viewportSize.width <= 0 || viewportSize.height <= 0) return
        const fullFit = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
          padX: 32,
          padY: 32,
          maxScale: 1.05,
        })
        if (fullFit.scale >= 0.54 || !layout.activeBounds) {
          applyViewport(fullFit, true)
        } else {
          focusActive(true)
        }
      }, [layoutDirection, isGlobalMode, globalData, visibleNodes.length, snapshot, nodes.length, openItems.length, viewportSize.width, viewportSize.height, layout.bounds, layout.activeBounds, applyViewport, focusActive])

      // Non-passive native wheel listener on canvas: smooth cursor-anchored zoom + trackpad pan (rAF coalesced, zero per-tick reflow)
      useEffect(() => {
        const el = viewportRef.current
        if (!el) return
        const onWheel = (ev) => {
          // Never steal wheel scroll from the floating detail drawer or modals
          if (ev.target?.closest?.('.dsh-it-drawer, .dsh-it-modal')) return
          ev.preventDefault()

          let rect = viewportRectRef.current
          if (!rect || rect.width <= 0 || rect.height <= 0) {
            const measured = el.getBoundingClientRect()
            if (measured && measured.width > 0 && measured.height > 0) {
              rect = { left: measured.left, top: measured.top, width: measured.width, height: measured.height }
              viewportRectRef.current = rect
            } else {
              rect = measured
            }
          }
          const mx = ev.clientX - (rect?.left || 0)
          const my = ev.clientY - (rect?.top || 0)
          const cur = viewportStateRef.current

          // Trackpad two-finger diagonal/horizontal pan (when not pinching/Ctrl-zooming)
          if (!ev.ctrlKey && !ev.metaKey && Math.abs(ev.deltaX) > 2) {
            scheduleViewport({
              tx: cur.tx - ev.deltaX,
              ty: cur.ty - ev.deltaY,
              scale: cur.scale,
            })
            return
          }

          // Mouse wheel / Ctrl+Wheel / Trackpad pinch -> smooth pointer-anchored zoom
          const delta = ev.deltaMode === 1 ? ev.deltaY * 18 : ev.deltaY
          const intensity = ev.ctrlKey || ev.metaKey ? 0.0042 : 0.0018
          const factor = Math.exp(-clamp(delta, -240, 240) * intensity)
          const nextScale = clamp(cur.scale * factor, MIN_SCALE, MAX_SCALE)
          if (Math.abs(nextScale - cur.scale) < 0.0005) return
          const worldX = (mx - cur.tx) / cur.scale
          const worldY = (my - cur.ty) / cur.scale
          scheduleViewport({
            tx: mx - worldX * nextScale,
            ty: my - worldY * nextScale,
            scale: nextScale,
          })
        }
        el.addEventListener('wheel', onWheel, { passive: false })
        return () => el.removeEventListener('wheel', onWheel)
      }, [scheduleViewport])

      const handleCanvasPointerEnter = useCallback(() => {
        const el = viewportRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        if (rect && rect.width > 0 && rect.height > 0) {
          viewportRectRef.current = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        }
      }, [])

      // Canvas Pointer Drag Pan & Blank-Canvas Click-to-Deselect (All Screen Widths!)
      const handleCanvasPointerDown = (ev) => {
        if (ev.pointerType === 'mouse' && ev.button !== 0) return
        if (ev.target?.closest?.('.dsh-it-node, .dsh-it-zoom-bar, .dsh-it-drawer, .dsh-it-empty, button, input, select, a')) {
          return
        }
        const cur = viewportStateRef.current
        dragRef.current = {
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          startTx: cur.tx,
          startTy: cur.ty,
          moved: false,
        }
        try { ev.currentTarget.setPointerCapture?.(ev.pointerId) } catch {}
      }

      const handleCanvasPointerMove = (ev) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== ev.pointerId) return
        const dx = ev.clientX - drag.startX
        const dy = ev.clientY - drag.startY
        if (!drag.moved && Math.hypot(dx, dy) >= 6) {
          drag.moved = true
          setIsDragging(true)
          setHoveredId(null)
          setViewportAnimating(false)
        }
        if (drag.moved) {
          scheduleViewport({
            tx: drag.startTx + dx,
            ty: drag.startTy + dy,
            scale: viewportStateRef.current.scale,
          })
        }
      }

      const handleCanvasPointerUp = (ev) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== ev.pointerId) return
        const wasDrag = drag.moved
        dragRef.current = null
        setIsDragging(false)
        try { ev.currentTarget.releasePointerCapture?.(ev.pointerId) } catch {}
        if (!wasDrag) {
          // Clean blank-canvas tap on BOTH wide and narrow screens closes selection & menus!
          if (selectedId) setSelectedId(null)
          if (moreMenuOpen) setMoreMenuOpen(false)
        }
      }

      const handleCanvasDoubleClick = (ev) => {
        if (isEmpty) return
        if (ev.target?.closest?.('.dsh-it-node, .dsh-it-zoom-bar, .dsh-it-drawer, .dsh-it-empty, .dsh-it-modal, button, input, select, textarea, a')) {
          return
        }
        const fullFit = computeFitViewportForBox(layout.bounds, viewportSize.width, viewportSize.height, {
          padX: 34,
          padY: 34,
          maxScale: 1.05,
        })
        if (fullFit.scale >= 0.62 || !layout.activeBounds) {
          fitAll(true)
        } else {
          focusActive(true)
        }
      }

      // Unified mutation runner with optimistic concurrency conflict banner & federated workspace routing
      const runMutation = useCallback(async (payload, successToast = '', useMutateRoute = false) => {
        const unwrapId = (raw) => {
          if (typeof raw !== 'string') return raw
          if (raw.startsWith('fed:node:') || raw.startsWith('fed:open:')) {
            const idx = raw.lastIndexOf('::')
            if (idx > 0) return raw.slice(idx + 2)
          }
          return raw
        }
        const selectedWs = selectedId ? itemMap.get(selectedId)?.data?.workspacePath : ''
        const ws = payload.workspace || (isGlobalMode ? (composerTargetWs || selectedWs || GLOBAL_WORKSPACE_ID) : (snapshot?.workspacePath || workspacePath))
        const unwrapRefForWs = (raw) => {
          if (typeof raw !== 'string') return raw
          const cross = parseCrossWorkspaceRef(raw)
          if (cross) {
            return cross.workspace === ws ? cross.nodeId : cross.raw
          }
          const fed = parseFederatedNodeId(raw)
          if (fed) {
            return fed.workspace === ws ? fed.nodeId : `ws:${fed.workspace}::${fed.nodeId}`
          }
          return raw
        }

        if (ws === GLOBAL_WORKSPACE_ID && globalFallbackMode) {
          showToast('全局意图账本将在下次重启服务后启用写入，当前可正常编辑各工作区节点')
          return null
        }

        const cleanPayload = { ...payload }
        if (cleanPayload.id) cleanPayload.id = unwrapId(cleanPayload.id)
        if (cleanPayload.openId) cleanPayload.openId = unwrapId(cleanPayload.openId)
        if (cleanPayload.parentId) cleanPayload.parentId = unwrapId(cleanPayload.parentId)
        if (cleanPayload.anchorNodeId) cleanPayload.anchorNodeId = unwrapId(cleanPayload.anchorNodeId)
        if (cleanPayload.sourceId) cleanPayload.sourceId = unwrapId(cleanPayload.sourceId)
        if (cleanPayload.targetId) cleanPayload.targetId = unwrapId(cleanPayload.targetId)
        if (Array.isArray(cleanPayload.dependsOn)) cleanPayload.dependsOn = cleanPayload.dependsOn.map(unwrapRefForWs)
        if (Array.isArray(cleanPayload.relatesTo)) cleanPayload.relatesTo = cleanPayload.relatesTo.map(unwrapRefForWs)
        if (Array.isArray(cleanPayload.childIds)) cleanPayload.childIds = cleanPayload.childIds.map(unwrapId)

        let expectedRev = cleanPayload.expectedRevision
        if (expectedRev === undefined) {
          if (isGlobalMode && globalData) {
            if (ws === GLOBAL_WORKSPACE_ID) {
              expectedRev = globalData.globalSnapshot?.revision
            } else {
              const wsObj = (globalData.workspaces || []).find(w => w.workspace === ws)
              expectedRev = wsObj?.snapshot?.revision
            }
          } else {
            expectedRev = snapshot?.revision
          }
        }

        setBusy(true)
        setConflictError(null)
        setErrorBanner(null)
        const prevBlockedIds = new Set(
          (snapshot?.nodes ?? []).filter(n => n.status === 'blocked').map(n => n.id),
        )
        try {
          const sender = useMutateRoute ? apiMutate : apiAction
          const res = await sender({
            ...cleanPayload,
            workspace: ws,
            expectedRevision: expectedRev,
          })
          if (isGlobalMode) {
            await loadGlobalFederation({ silent: true })
          } else if (res.snapshot) {
            setSnapshot(res.snapshot)
            if (typeof res.snapshot.revision === 'number') {
              latestRevisionRef.current = res.snapshot.revision
            }
            if (res.snapshot.workspacePath) {
              activeWorkspaceRef.current = res.snapshot.workspacePath
              setWorkspacePath(res.snapshot.workspacePath)
            }
            for (const n of res.snapshot.nodes ?? []) {
              if (prevBlockedIds.has(n.id) && n.status !== 'blocked') {
                setTimeout(() => triggerFx(n.id, 'unlock'), 120)
              }
            }
          }
          if (successToast) showToast(successToast)
          return res
        } catch (err) {
          if (err.code === 'STALE_REVISION' || err.code === 'STALE_EPOCH') {
            setConflictError({
              code: err.code,
              message: err.message,
              details: err.details,
            })
            showToast('⚠ 账本版本已更新，已拦截覆盖')
          } else {
            setErrorBanner(err.message || String(err))
            showToast(`操作受阻：${err.message}`)
          }
          return null
        } finally {
          setBusy(false)
        }
      }, [isGlobalMode, globalData, globalFallbackMode, composerTargetWs, selectedId, itemMap, loadGlobalFederation, snapshot, workspacePath, showToast, triggerFx])

      const runStructureMutate = useCallback(
        (payload, successToast = '') => runMutation(payload, successToast, true),
        [runMutation],
      )

      // Debug/automation bridge on window
      useEffect(() => {
        if (typeof window === 'undefined' || !tabVisible) return
        window.__DSH_INTENT_TREE_UI__ = {
          setWorkspace: async (wsPath) => {
            if (!allowWorkspaceSwitch) {
              return loadSnapshot(followedWorkspacePath, {
                silent: false,
                sessionId: followedWorkspacePath ? '' : boundSessionId,
              })
            }
            setManualWorkspacePath(wsPath || null)
            setSelectedId(null)
            initialFitKeyRef.current = ''
            return loadSnapshot(wsPath, { silent: false })
          },
          followSession: async () => {
            setManualWorkspacePath(null)
            initialFitKeyRef.current = ''
            return loadSnapshot(followedWorkspacePath, {
              silent: false,
              sessionId: followedWorkspacePath ? '' : boundSessionId,
            })
          },
          setTheme: (next) => setTheme(next === 'starlight' ? 'starlight' : 'garden'),
          getLayoutDirection: () => layoutDirection,
          setLayoutDirection: (next) => switchLayoutDirection(next, true),
          selectNode: (id) => setSelectedId(id),
          refresh: () => loadSnapshot(activeWorkspaceRef.current || workspacePath, { silent: false }),
          getSnapshot: () => snapshot,
          getLayout: () => layout,
          getViewport: () => ({ ...viewportStateRef.current, ...viewportSize }),
          setViewport: (next, animate = false) => applyViewport({ ...viewportStateRef.current, ...next }, animate),
          fitAll: (animate = true) => fitAll(animate),
          focusActive: (animate = true) => focusActive(animate),
          focusNode: (id, animate = true) => focusNodeById(id, animate),
          toggleCollapse: (id) => toggleCollapseNode(id),
          toggleRuleExpanded: (ruleId) => toggleRuleExpandedOnCanvas(ruleId),
          getCollapsedIds: () => Array.from(effectiveCollapsedIds),
          getAutoCollapsedIds: () => Array.from(autoCollapsedIds),
          getExpandedRuleIds: () => Array.from(expandedRuleIds),
          getRuleRoots: () => ruleRoots,
          getArchiveRootNodes: () => archiveRootNodes,
          getTrophySummary: () => trophySummary,
          getWorkspacePath: () => activeWorkspaceRef.current || workspacePath,
          getBoundSessionId: () => boundSessionId,
          getSyncStatus: () => syncStatus,
          getSessionBindings: () => sessionBindings,
          simulateStaleAction: async (nodeId) => runMutation({
            action: 'decide',
            id: nodeId,
            choice: 'approve',
            expectedRevision: Math.max(0, (snapshot?.revision ?? 1) - 1),
          }),
        }
      }, [
        tabVisible, allowWorkspaceSwitch, loadSnapshot, workspacePath, followedWorkspacePath, boundSessionId,
        syncStatus, snapshot, sessionBindings, layout, layoutDirection, switchLayoutDirection, viewportSize, applyViewport, fitAll, focusActive, focusNodeById,
        toggleCollapseNode, toggleRuleExpandedOnCanvas, collapsedIds, effectiveCollapsedIds, autoCollapsedIds, expandedRuleIds, ruleRoots, archiveRootNodes, trophySummary, runMutation,
      ])

      // Browser Event Bus Bridge: publish read-only node<->session links whenever snapshot or live running sessions update
      useEffect(() => {
        if (typeof window === 'undefined' || !snapshot) return
        const currentWs = snapshot.workspacePath || activeWorkspaceRef.current || workspacePath || ''
        if (!currentWs) return
        const payload = {
          workspace: currentWs,
          revision: typeof snapshot.revision === 'number' ? snapshot.revision : 0,
          updatedAt: new Date().toISOString(),
          runningSessionIds: sessionBindings.runningSessionIds,
          bySessionId: sessionBindings.bySessionId,
          byNodeId: sessionBindings.byNodeId,
        }
        if (!window.__DSH_INTENT_TREE_LINKS__ || typeof window.__DSH_INTENT_TREE_LINKS__ !== 'object') {
          window.__DSH_INTENT_TREE_LINKS__ = {}
        }
        window.__DSH_INTENT_TREE_LINKS__[currentWs] = payload
        try {
          if (typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('dsh:intent-tree:links-updated', { detail: payload }))
          }
        } catch {}
      }, [snapshot, sessionBindings, workspacePath])

      // Consume queued focus request once newly-uncollapsed / newly-loaded node gets laid out
      useEffect(() => {
        const pendingId = pendingFocusNodeIdRef.current
        if (!pendingId) return
        if (!itemMap.has(pendingId)) return
        revealNodeOnCanvas(pendingId)
        if (layout.positions[pendingId]) {
          pendingFocusNodeIdRef.current = null
          setSelectedId(pendingId)
          focusNodeById(pendingId, true)
        }
      }, [itemMap, layout.positions, revealNodeOnCanvas, focusNodeById])

      // Browser Event Bus Bridge: listen for external `dsh:intent-tree:focus-node` requests
      useEffect(() => {
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
        const handleFocusNodeEvent = (ev) => {
          const detail = ev?.detail || {}
          const targetNodeId = typeof detail.nodeId === 'string' ? detail.nodeId.trim() : ''
          if (!targetNodeId) return
          const targetWs = typeof detail.workspace === 'string' ? detail.workspace.trim() : ''
          const currentWs = snapshot?.workspacePath || activeWorkspaceRef.current || workspacePath || ''
          if (targetWs && currentWs && targetWs !== currentWs) {
            if (allowWorkspaceSwitch) {
              pendingFocusNodeIdRef.current = targetNodeId
              setManualWorkspacePath(targetWs)
              setFilterStatus(null)
              setSearchQuery('')
              void loadSnapshot(targetWs, { silent: false })
            }
            return
          }
          if (!itemMap.has(targetNodeId)) {
            if (targetWs && allowWorkspaceSwitch) {
              pendingFocusNodeIdRef.current = targetNodeId
              setManualWorkspacePath(targetWs)
              void loadSnapshot(targetWs, { silent: false })
            }
            return
          }
          setFilterStatus(null)
          setSearchQuery('')
          revealNodeOnCanvas(targetNodeId)
          setSelectedId(targetNodeId)
          if (layout.positions[targetNodeId]) {
            pendingFocusNodeIdRef.current = null
            focusNodeById(targetNodeId, true)
          } else {
            pendingFocusNodeIdRef.current = targetNodeId
          }
        }
        window.addEventListener('dsh:intent-tree:focus-node', handleFocusNodeEvent)
        return () => window.removeEventListener('dsh:intent-tree:focus-node', handleFocusNodeEvent)
      }, [snapshot?.workspacePath, workspacePath, allowWorkspaceSwitch, loadSnapshot, itemMap, revealNodeOnCanvas, layout.positions, focusNodeById])

      const activeFocusId = hoveredId || selectedId
      const causalFocus = useMemo(() => {
        if (!activeFocusId) return null
        return computeCausalSet(activeFocusId, edges)
      }, [activeFocusId, edges])

      const selectedEntry = selectedId ? itemMap.get(selectedId) : null
      const hoveredEntry = hoveredId ? itemMap.get(hoveredId) : null

      useEffect(() => {
        if (selectedId && !itemMap.has(selectedId)) {
          setSelectedId(null)
        }
      }, [selectedId, itemMap])

      useEffect(() => {
        if (selectedEntry?.kind === 'node') {
          const d = selectedEntry.data
          setEditTitle(d.title || '')
          setEditSummary(d.summary || '')
          setEditParentId(d.parentId || '')
          setEditStatus(d.status || 'debt')
          setEditKind(d.kind === 'intent' ? 'intent' : (d.kind === 'decision' || d.decisionOnly ? 'decision' : 'task'))
          setNewRelNote('')
          setWrapTitle('')
          setWrapChildIds([d.id])
          setWrapSearch('')
          setWrapAsIntent(false)
          setMergeTargetId('')
          setArchiveConfirmId(null)
        }
      }, [selectedId, selectedEntry?.kind === 'node' ? selectedEntry.data.epoch : 0])

      const openSession = useCallback((sessionId) => {
        if (!sessionId) return
        try {
          const uiWs = readCtxService(ctx, 'uiWorkspace')
          if (uiWs && typeof uiWs.openSession === 'function') {
            uiWs.openSession(sessionId)
            return
          }
        } catch {}
        showToast(`会话 ID：${sessionId}`)
      }, [ctx, showToast])

      const resolveWorkspaceForSession = useCallback((sessionId, fallbackWs = '') => {
        const cleanWs = (raw) => {
          if (typeof raw !== 'string') return ''
          const t = raw.trim()
          return t && t !== GLOBAL_WORKSPACE_ID ? t : ''
        }
        if (sessionId) {
          try {
            const sessionsSvc = readCtxService(ctx, 'sessions')
            const sessionsSnap = sessionsSvc?.list?.getSnapshot?.() || sessionsSvc?.getSnapshot?.() || null
            const cwd = cleanWs(readSessionCwd(sessionsSnap, sessionId))
            if (cwd) return cwd
          } catch {}
          try {
            const workspacesSvc = readCtxService(ctx, 'workspaces')
            const wsSnap = workspacesSvc?.list?.getSnapshot?.() || workspacesSvc?.getSnapshot?.() || null
            const matched = cleanWs(readWorkspacePathForSession(wsSnap, sessionId))
            if (matched) return matched
          } catch {}
          const serverMatched = cleanWs(readWorkspacePathForSession(serverWorkspacesRef.current, sessionId))
          if (serverMatched) return serverMatched
        }
        const explicitFallback = cleanWs(fallbackWs)
        if (explicitFallback) return explicitFallback
        return cleanWs(snapshot?.workspacePath || activeWorkspaceRef.current || workspacePath || '')
      }, [ctx, snapshot?.workspacePath, workspacePath])

      const jumpToSession = useCallback((sessionId, nodeId = null, anchor = null, nodeWorkspace = '') => {
        if (!sessionId) return
        openSession(sessionId)
        try {
          const fedParsed = typeof nodeId === 'string' ? parseFederatedNodeId(nodeId) : null
          const cleanNodeId = fedParsed ? fedParsed.nodeId : nodeId
          const itemWs = nodeId ? (itemMap.get(nodeId)?.data?.workspacePath || '') : ''
          const fallbackWs = nodeWorkspace || anchor?.workspace || anchor?.cwd || fedParsed?.workspace || itemWs || ''
          const targetWs = resolveWorkspaceForSession(sessionId, fallbackWs)
          if (typeof window !== 'undefined' && typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('dsh:node-tree:focus-session', {
              detail: {
                workspace: targetWs,
                sessionId,
                nodeId: cleanNodeId,
                ...(anchor ? { anchor } : {}),
                source: 'intent-tree',
              },
            }))
          }
        } catch {}
      }, [openSession, itemMap, resolveWorkspaceForSession])

      const jumpToAnchor = useCallback(async (rawAnchor, {
        nodeId = null,
        nodeWorkspace = '',
        fallbackSessionId = null,
        quote = '',
        callId = null,
        createdAt = null,
        role = '',
      } = {}) => {
        const baseSessionId = rawAnchor?.sessionId || fallbackSessionId || null
        if (!isClientDispatchableSessionId(baseSessionId)) {
          if (baseSessionId) showToast(`会话 ID：${baseSessionId}`)
          return null
        }
        const initialAnchor = {
          ...(rawAnchor && typeof rawAnchor === 'object' ? rawAnchor : {}),
          sessionId: baseSessionId,
          ...(quote && !rawAnchor?.excerpt ? { excerpt: quote.slice(0, 120) } : {}),
          ...(role && !rawAnchor?.role ? { role } : {}),
        }
        const needsResolve = !(Number.isInteger(initialAnchor.turn) && initialAnchor.turn > 0) && !initialAnchor.callId
        // Switch session right away for snappy responsiveness
        openSession(baseSessionId)

        let resolved = initialAnchor
        if (needsResolve) {
          const lookedUp = await apiResolveAnchor({
            sessionId: baseSessionId,
            quote,
            callId: callId || initialAnchor.callId || null,
            createdAt,
            role: role || initialAnchor.role || '',
          })
          if (lookedUp && lookedUp.sessionId) {
            resolved = {
              ...initialAnchor,
              ...lookedUp,
              excerpt: lookedUp.excerpt || initialAnchor.excerpt,
            }
          }
        }

        try {
          const fedParsed = typeof nodeId === 'string' ? parseFederatedNodeId(nodeId) : null
          const cleanNodeId = fedParsed ? fedParsed.nodeId : nodeId
          const itemWs = nodeId ? (itemMap.get(nodeId)?.data?.workspacePath || '') : ''
          const fallbackWs = nodeWorkspace || resolved?.workspace || resolved?.cwd || fedParsed?.workspace || itemWs || ''
          const targetWs = resolveWorkspaceForSession(resolved.sessionId, fallbackWs)
          if (typeof window !== 'undefined' && typeof CustomEvent === 'function' && typeof window.dispatchEvent === 'function') {
            window.dispatchEvent(new CustomEvent('dsh:node-tree:focus-session', {
              detail: {
                workspace: targetWs,
                sessionId: resolved.sessionId,
                nodeId: cleanNodeId,
                anchor: resolved,
                source: 'intent-tree',
              },
            }))
          }
        } catch {}

        locateAndScrollToAnchor(resolved)
        return resolved
      }, [openSession, showToast, itemMap, resolveWorkspaceForSession])

      /* ---- Status Capsule Toggle + Smooth Camera Fly ---- */
      const handleCapsuleClick = (st) => {
        if (filterStatus === st) {
          setFilterStatus(null)
          return
        }
        setFilterStatus(st)
        if (st === 'open') {
          const openIds = openItems.map(o => o.id)
          if (openIds.length > 0) {
            focusIds(openIds, true)
          } else if (layout.openBounds) {
            const next = computeFitViewportForBox(layout.openBounds, viewportSize.width, viewportSize.height, {
              padX: 34,
              padY: 36,
              maxScale: 1.08,
            })
            applyViewport(next, true)
          }
          return
        }
        const matchedIds = nodes.filter(n => n.status === st).map(n => n.id)
        const visibleMatchedIds = matchedIds.filter(id => Boolean(layout.positions[id]))
        if (visibleMatchedIds.length > 0) {
          focusIds(visibleMatchedIds, true)
        } else if (st === 'accepted' && archiveRootNodes.some(ar => ar.id === 'rule:completed')) {
          if (!expandedRuleIds.has('rule:completed')) {
            toggleRuleExpandedOnCanvas('rule:completed')
          }
          if (layout.positions['rule:completed']) {
            focusNodeById('rule:completed', true)
          }
          showToast(`✓ 已在画布上展开「已完成」归档根（共 ${trophySummary.totalNodes} 项）`)
        }
      }

      /* ---- User Actions ---- */
      const openOrCopyDocPath = (docPath) => {
        if (!docPath) return
        try {
          const opener = ctx?.uiWorkspace?.openFile || ctx?.fileViewer?.openFile
          if (typeof opener === 'function') {
            opener(docPath)
            return
          }
          if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
            window.dispatchEvent(new CustomEvent('dsh:file-viewer:open', { detail: { path: docPath } }))
          }
        } catch {}
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText(docPath)
            showToast(`已复制路径：${basenameOfPath(docPath)}`)
            return
          }
        } catch {}
        showToast(docPath)
      }

      const finishDecisionToast = (node, res, baseMsg, closesSelection = false) => {
        if (!res) return
        triggerFx(node.id, 'unlock')
        setCustomRuling('')
        const nStatus = res.notifyStatus || res.result?.notifyStatus
        const nSid = res.notifiedSessionId || res.result?.notifiedSessionId
        const notifySuffix = nStatus === 'notified'
          ? ` · 已通知会话 ${shortSessionLabel(nSid)}`
          : nStatus === 'session_inactive'
            ? ` · ${formatNotifyStatus(nStatus)}`
            : ''
        showToast(`${baseMsg}${notifySuffix}`)
        if (closesSelection) setSelectedId(null)
      }

      const handleDecideOption = async (node, opt) => {
        const eff = opt.effect || 'approve'
        const res = await runMutation(
          {
            action: 'decide',
            id: node.id,
            optionId: opt.id,
            expectedEpoch: node.epoch,
          },
          '',
        )
        const nextStatus = res?.result?.nextStatus || res?.snapshot?.nodes?.find(n => n.id === node.id)?.status
        const suffix = eff === 'open'
          ? ' · 已转开放灵感'
          : eff === 'reject'
            ? ' · 已退回调整'
            : eff === 'defer'
              ? ' · 已暂缓'
              : nextStatus === 'accepted'
                ? ' · 已通过'
                : ' · 已确认推进'
        finishDecisionToast(node, res, `✦ 已选「${opt.label}」${suffix}`, eff === 'open')
      }

      const handleDecide = async (node, choice, rulingText = '') => {
        const res = await runMutation(
          {
            action: 'decide',
            id: node.id,
            choice,
            ruling: rulingText || undefined,
            expectedEpoch: node.epoch,
          },
          '',
        )
        const nextStatus = res?.result?.nextStatus || res?.snapshot?.nodes?.find(n => n.id === node.id)?.status
        const baseMsg = choice === 'approve'
          ? (nextStatus === 'accepted' ? '✦ 已通过' : '✦ 已确认方向，进入推进')
          : choice === 'revise'
            ? '↺ 已退回调整'
            : choice === 'to_open'
              ? '✦ 已转入开放灵感'
              : (nextStatus === 'accepted' ? '✦ 已提交决定并放行' : '✦ 已提交决定')
        finishDecisionToast(node, res, baseMsg, choice === 'to_open')
      }

      const handlePromoteOpen = async (openItem) => {
        const res = await runMutation(
          { action: 'promote_open', openId: openItem.id },
          `＋ 「${openItem.title}」已转为待办节点`,
        )
        if (res?.result?.nodeId) {
          setSelectedId(res.result.nodeId)
          setTimeout(() => triggerFx(res.result.nodeId, 'unlock'), 80)
        }
      }

      const handleDispatchCat = async (node) => {
        triggerFx(node.id, 'cat')
        const res = await runMutation(
          {
            action: 'inspect',
            id: node.id,
            inspector: 'inspector-cat',
            scope: `独立抽查「${node.title}」范围守恒、依赖状态与未授权限制`,
          },
          '',
        )
        if (res) {
          const sid = res.result?.inspectorSessionId
          showToast(sid ? `🐾 独立督察猫（${shortSessionLabel(sid)}）核查中…` : `🐾 已派发「${node.title}」核查任务`)
        } else {
          await loadSnapshot(snapshot?.workspacePath || workspacePath)
        }
        return res
      }

      const handleQuickFinish = async (node) => {
        const completedInsp = Array.isArray(node.inspections)
          ? [...node.inspections].reverse().find(i => i.status === 'completed' && i.reportPath)
          : null
        const res = await runMutation(
          {
            action: 'finish',
            id: node.id,
            expectedEpoch: node.epoch,
            reply: `已确认「${node.title}」完工`,
            ...(completedInsp ? { inspectionId: completedInsp.id } : {}),
            ...(node.handoffPath ? { evidence: node.handoffPath } : {}),
          },
          `✓ 「${node.title}」已标记完工`,
        )
        if (res) triggerFx(node.id, 'unlock')
      }

      const handleArchiveNode = async (node, reason = 'cancelled') => {
        const label = reason === 'failed' ? '已标记失败并归档' : '已取消并归档'
        const res = await runMutation(
          {
            action: 'archive',
            id: node.id,
            reason,
            expectedEpoch: node.epoch,
          },
          `已归档「${node.title}」（${label}）`,
        )
        if (res) {
          setArchiveConfirmId(null)
          setSelectedId(null)
        }
      }

      useEffect(() => {
        setAskDecisionTargetId(null)
        setAskDecisionQuestion('')
        setAskDecisionOptionsText('')
        setArchiveConfirmId(null)
      }, [selectedId, workspacePath])

      const openAskDecisionForm = (node) => {
        if (!node) return
        setAskDecisionTargetId(node.id)
        setAskDecisionQuestion(resolveDisplayDecisionQuestion(node) || '')
        const existingOpts = Array.isArray(node.decisionOptions) && node.decisionOptions.length > 0
          ? node.decisionOptions.map(o => o.label).filter(Boolean).join('\n')
          : ''
        setAskDecisionOptionsText(existingOpts)
      }

      const handleCancelAskDecision = () => {
        setAskDecisionTargetId(null)
        setAskDecisionQuestion('')
        setAskDecisionOptionsText('')
      }

      const handleConfirmAskDecision = async (node) => {
        const question = askDecisionQuestion.trim()
        if (!node || !question) return
        const optionLines = askDecisionOptionsText
          .split('\n')
          .map(line => line.trim())
          .filter(Boolean)
          .slice(0, 3)
        const decisionOptions = optionLines.map((label, idx) => ({
          id: `opt-${idx + 1}`,
          label,
          summary: '',
          recommended: idx === 0,
          effect: 'approve',
        }))
        const res = await runMutation(
          {
            action: 'update',
            id: node.id,
            status: 'needs_decision',
            decisionQuestion: question,
            ...(decisionOptions.length > 0 ? { decisionOptions } : {}),
            expectedEpoch: node.epoch,
          },
          `🟠 「${node.title}」已标记为待拍板`,
        )
        if (res) {
          setAskDecisionTargetId(null)
          setAskDecisionQuestion('')
          setAskDecisionOptionsText('')
        }
      }

      /* ---- Render Hover 3-line Boss Bubble (Viewport Space — Always Crisp & Zero-Overlap at Any Zoom!) ---- */
      const renderHoverBubble = () => {
        if (isDragging || !hoveredEntry || !layout.positions[hoveredId]) return null
        const [wx, wy] = layout.positions[hoveredId]
        const sx = wx * viewport.scale + viewport.tx
        const sy = wy * viewport.scale + viewport.ty
        const isOpen = hoveredEntry.kind === 'open'
        const isArchiveRoot = hoveredEntry.kind === 'archive_root'
        const isGlobalRoot = hoveredEntry.kind === 'global_root'
        const isWorkspaceRoot = hoveredEntry.kind === 'workspace_root'
        const d = hoveredEntry.data
        const vStatus = layout.visualStatus[hoveredId] || (isOpen ? 'open' : (isArchiveRoot ? 'archive_root' : d.status))
        const meta = STATUS_META[vStatus] || STATUS_META.debt
        const isRoot = isArchiveRoot || isGlobalRoot || isWorkspaceRoot || Boolean(layout.isRootMap[hoveredId])
        const hasCollapsePill = isArchiveRoot || isWorkspaceRoot || isGlobalRoot || Boolean(!isOpen && descendantStats[hoveredId]?.hasChildren)
        const nodeBindings = !isOpen && !isArchiveRoot && !isGlobalRoot && !isWorkspaceRoot ? (sessionBindings.byNodeId[hoveredId] || []) : []
        const activeTurnBindings = !isOpen && !isArchiveRoot && !isGlobalRoot && !isWorkspaceRoot && d.status !== 'accepted'
          ? nodeBindings.filter(b => b.isRunning && b.isActiveTurn !== false)
          : []
        const hasLiveRunning = activeTurnBindings.length > 0
        const focusNote = activeTurnBindings.find(b => b.note)?.note || ''
        const pendingKids = !isOpen && Array.isArray(d.pendingDecisionChildren) ? d.pendingDecisionChildren : []
        const hasTopPill = !isOpen && !isArchiveRoot && !isGlobalRoot && !isWorkspaceRoot && (
          hasLiveRunning ||
          pendingKids.length > 0 ||
          vStatus === 'needs_decision' ||
          vStatus === 'running'
        )
        const bw = 244
        const estBh = nodeBindings.length > 0 ? 142 : 114
        const maxRight = selectedEntry && !isCompact ? viewportSize.width - 376 : viewportSize.width - 10
        const bubblePos = computeHoverBubbleLayout({
          sx,
          sy,
          scale: viewport.scale,
          viewportWidth: viewportSize.width,
          viewportHeight: viewportSize.height,
          bubbleWidth: bw,
          bubbleHeight: estBh,
          maxRight,
          isOpen,
          isRoot,
          isArchiveRoot,
          isDebt: vStatus === 'debt',
          hasCollapsePill,
          layoutDirection,
          titleLength: (d.title || '').length,
          hasTopPill,
        })

        if (isGlobalRoot || isWorkspaceRoot) {
          const st = d.stats || {}
          return h('div', {
            className: 'dsh-it-hover-bubble',
            'data-placement': bubblePos.placement,
            style: { left: `${bubblePos.left}px`, top: `${bubblePos.top}px` },
          },
            h('div', { className: 'dsh-it-hb-top' },
              h('span', { style: { color: meta.color } }, isGlobalRoot ? '✦ 全局主干' : '● 工作区主干'),
              h('span', { className: 'dsh-it-hb-who' }, isWorkspaceRoot ? '双击进入工作区' : '点击新建全局意图/灵感'),
            ),
            h('div', { className: 'dsh-it-hb-quote', style: { fontWeight: 700 } },
              `${d.title} · ${st.needsDecisionCount || 0} 待拍板 / ${st.runningCount || 0} 施工 / ${st.debtCount || 0} 待点亮 / ${st.openTotal || 0} 灵感`,
            ),
            h('div', { className: 'dsh-it-hb-note' }, d.summary || d.workspacePath || ''),
          )
        }

        if (isArchiveRoot) {
          return h('div', {
            className: 'dsh-it-hover-bubble',
            'data-placement': bubblePos.placement,
            style: { left: `${bubblePos.left}px`, top: `${bubblePos.top}px` },
          },
            h('div', { className: 'dsh-it-hb-top' },
              h('span', { style: { color: meta.color } }, `● ${meta.label}`),
              h('span', { className: 'dsh-it-hb-who' }, d.archiveCollapsed ? '点击在画布展开' : '已展开 · 点击收起'),
            ),
            h('div', { className: 'dsh-it-hb-quote', style: { fontWeight: 700 } }, `${d.title} · ${d.archiveTotalTrees} 棵根树 / ${d.archiveTotalNodes} 节点`),
            h('div', { className: 'dsh-it-hb-note' }, d.summary || formatRuleMatchSummary(d.ruleRoot)),
          )
        }

        const decisionQ = !isOpen && d.status === 'needs_decision' ? resolveDisplayDecisionQuestion(d) : ''
        const optCount = !isOpen && Array.isArray(d.decisionOptions) ? d.decisionOptions.length : 0
        const holderText = formatNodeHolderDisplay(d, { isOpen, isArchiveRoot })

        return h('div', {
          className: 'dsh-it-hover-bubble',
          'data-placement': bubblePos.placement,
          style: { left: `${bubblePos.left}px`, top: `${bubblePos.top}px` },
        },
          h('div', { className: 'dsh-it-hb-top' },
            h('span', { style: { color: meta.color } },
              hasLiveRunning
                ? '● 本轮处理中'
                : (!isOpen && d.status === 'running' && d.decisionApproved
                    ? '● 施工中（已拍板）'
                    : `● ${meta.label}`),
            ),
            h('span', { className: 'dsh-it-hb-who' }, holderText === '待认领' ? '' : holderText),
          ),
          focusNote && h('div', { className: 'dsh-it-hb-note', style: { color: '#0284c7', fontWeight: 600 } }, `▸ ${focusNote}`),
          pendingKids.length > 0
            ? h(React.Fragment, null,
                h('div', { className: 'dsh-it-hb-quote', style: { fontWeight: 700 } }, `📋 下有 ${pendingKids.length} 项待拍板`),
                h('div', { className: 'dsh-it-hb-note' }, `${pendingKids[0].title}：${pendingKids[0].decisionQuestion || '点击查看并拍板'}`),
              )
            : !isOpen && d.status === 'needs_decision'
              ? h(React.Fragment, null,
                  h('div', { className: 'dsh-it-hb-quote', style: { fontWeight: 700 } }, `❓ ${decisionQ || d.summary || d.title}`),
                  h('div', { className: 'dsh-it-hb-note' }, optCount > 0 ? `含 ${optCount} 个方案 · 点击拍板` : '点击展开拍板'),
                )
              : h(React.Fragment, null,
                  d.userQuote && h('div', { className: 'dsh-it-hb-quote' }, `「${d.userQuote}」`),
                  h('div', { className: 'dsh-it-hb-note' }, isOpen ? d.text : (d.summary || d.title)),
                ),
          nodeBindings.length > 0 && h('div', { className: 'dsh-it-hb-sessions' },
            ...nodeBindings.slice(0, 3).map((b) => h('span', {
              key: b.sessionId,
              className: `dsh-it-hb-sess-chip${b.isRunning && b.isActiveTurn !== false ? ' is-running' : ''}`,
            },
              h('i', { className: `dsh-it-live-dot${b.isRunning && b.isActiveTurn !== false ? '' : ' is-idle'}` }),
              `${formatBindingRoleZh(b.role)} · ${b.title || shortSessionLabel(b.sessionId)}`,
            )),
            nodeBindings.length > 3 && h('span', { className: 'dsh-it-hb-sess-chip' }, `+${nodeBindings.length - 3}`),
          ),
        )
      }

      /* ---- Render Embedded Lightweight Guild Hub Drawer (Zero backdrop-filter) ---- */
      const renderHubDrawer = () => {
        if (!preferWide || !hubDrawerOpen || selectedEntry) return null
        const hubInbox = hubOverview?.hub?.inbox ?? []
        const hubWorkspaces = hubOverview?.workspaces ?? []
        const hubSedimentTargets = hubOverview?.sediment?.targets ?? []
        const defaultWsTarget = hubWorkspaces[0]?.path || workspaces[0]?.path || GLOBAL_WORKSPACE_ID
        const defaultSedTarget = hubSedimentTargets[0]?.path || hubSedimentTargets[0]?.id || 'default'
        const adapters = Array.isArray(hubOverview?.adapters) ? hubOverview.adapters : []
        const sinkMeta = [
          { id: 'intent-tree', label: '意图树', count: hubWorkspaces.length || workspaces.length },
          { id: 'sediment', label: '沉淀库', count: hubOverview?.sediment?.entries?.length ?? 0 },
          { id: 'session', label: '会话', count: hubOverview?.sessions?.length ?? 0 },
        ]
        return h('section', {
          className: 'dsh-it-hub-drawer',
          'aria-label': '集散枢纽抽屉',
          'data-testid': 'guild-hub-drawer',
          onPointerDown: (e) => e.stopPropagation(),
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { className: 'dsh-it-hub-scroll', onWheel: (e) => e.stopPropagation() },
            h('div', { className: 'dsh-it-drawer-head' },
              h('div', { className: 'dsh-it-drawer-title-wrap' },
                h('div', { className: 'dsh-it-drawer-icon', style: { color: 'var(--it-accent-gold)', borderColor: 'var(--it-accent-gold)' } },
                  h(Glyph, { name: 'globalCompass', size: 17 }),
                ),
                h('div', null,
                  h('h3', { className: 'dsh-it-drawer-title' }, '集散枢纽'),
                  h('div', { className: 'dsh-it-drawer-meta' },
                    h('span', { className: 'dsh-it-chip' }, hubUnavailable ? '待重启启用' : `收件箱 ${hubInbox.length}`),
                  ),
                ),
              ),
              h('div', { style: { display: 'flex', gap: '4px', alignItems: 'center' } },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-btn',
                  disabled: hubLoading,
                  title: '刷新集散枢纽',
                  onClick: () => void loadHubOverview({ silent: false }),
                }, '↻'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-close',
                  'aria-label': '关闭集散枢纽',
                  onClick: () => setHubDrawerOpen(false),
                }, '×'),
              ),
            ),

            hubUnavailable
              ? h('div', { className: 'dsh-it-hub-notice', 'data-testid': 'hub-unavailable-notice' },
                  '集散枢纽后端路由将在下次重启服务后启用',
                )
              : h(React.Fragment, null,
                  // Quick Inbox Capture
                  h('form', { className: 'dsh-it-hub-capture', onSubmit: handleHubCaptureSubmit },
                    h('input', {
                      type: 'text',
                      className: 'dsh-it-input',
                      style: { flex: 1 },
                      placeholder: '随手记一条想法/阻力，稍后分拣去处',
                      'data-testid': 'hub-inbox-input',
                      value: hubCaptureText,
                      onChange: (e) => setHubCaptureText(e.target.value),
                    }),
                    h('button', {
                      type: 'submit',
                      className: 'dsh-it-act-btn primary-amber',
                      style: { flex: 'none', padding: '6px 10px' },
                      disabled: hubBusy || !hubCaptureText.trim(),
                      'data-testid': 'hub-inbox-submit',
                    }, '记入'),
                  ),

                  // Active Sink Status Pills
                  h('div', { className: 'dsh-it-hub-sinks', 'data-testid': 'hub-sink-pills' },
                    ...sinkMeta.map((s) => {
                      const matched = adapters.find(a => a.id === s.id)
                      return h('span', {
                        key: s.id,
                        className: 'dsh-it-hub-sink-pill',
                        'data-hub-sink': s.id,
                        title: matched?.description || s.label,
                      },
                        h('i', { className: 'dsh-it-hub-sink-dot' }),
                        `${s.label}${s.count > 0 ? ` · ${s.count}` : ''}`,
                      )
                    }),
                  ),

                  // Quick Cross-Domain Search
                  h('form', { className: 'dsh-it-hub-capture', onSubmit: handleHubQuerySubmit },
                    h('input', {
                      type: 'text',
                      className: 'dsh-it-input',
                      style: { flex: 1 },
                      placeholder: '跨域检索意图 / 沉淀 / 会话…',
                      'data-testid': 'hub-query-input',
                      value: hubQueryText,
                      onChange: (e) => {
                        setHubQueryText(e.target.value)
                        if (!e.target.value.trim()) setHubQueryHits(null)
                      },
                    }),
                    h('button', {
                      type: 'submit',
                      className: 'dsh-it-btn',
                      disabled: hubBusy || !hubQueryText.trim(),
                      'data-testid': 'hub-query-submit',
                    }, '搜索'),
                  ),

                  hubQueryHits !== null && h('div', { className: 'dsh-it-hub-list', 'data-testid': 'hub-query-results' },
                    h('div', { className: 'dsh-it-hub-section-title' },
                      h('span', null, `跨域检索结果（${hubQueryHits.length}）`),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-hub-route-btn',
                        onClick: () => { setHubQueryText(''); setHubQueryHits(null) },
                      }, '清空'),
                    ),
                    hubQueryHits.length === 0
                      ? h('div', { className: 'dsh-it-hub-notice' }, '未找到匹配的跨域记录')
                      : hubQueryHits.slice(0, 10).map((hit, idx) => h('div', {
                          key: `${hit.domain}-${hit.id || idx}`,
                          className: 'dsh-it-hub-card',
                        },
                          h('div', { className: 'dsh-it-hub-card-title' }, `[${hit.domain || 'hub'}] ${hit.title || hit.id}`),
                          hit.snippet && h('div', { className: 'dsh-it-hub-card-sub' }, hit.snippet),
                          hit.workspace && h('div', { className: 'dsh-it-hub-route-row' },
                            h('button', {
                              type: 'button',
                              className: 'dsh-it-hub-route-btn',
                              onClick: () => drillIntoWorkspace(hit.workspace),
                            }, `进入 ${basenameOfPath(hit.workspace)} →`),
                          ),
                        )),
                  ),

                  // Pending Inbox Items with 1-Click Route
                  h('div', { className: 'dsh-it-hub-section-title' },
                    h('span', null, `待分拣收件箱（${hubInbox.length}）`),
                  ),
                  hubLoading && !hubOverview
                    ? h('div', { className: 'dsh-it-hub-notice' }, '正在加载集散枢纽…')
                    : hubInbox.length === 0
                      ? h('div', { className: 'dsh-it-hub-notice' }, '收件箱清爽为空，随时可从上方随手记入。')
                      : h('div', { className: 'dsh-it-hub-list', 'data-testid': 'hub-inbox-list' },
                          ...hubInbox.slice(0, 20).map((item) => h('div', {
                            key: item.id,
                            className: 'dsh-it-hub-card',
                            'data-hub-entry-id': item.id,
                          },
                            h('div', { className: 'dsh-it-hub-card-title' }, item.title || item.summary || item.id),
                            item.summary && item.summary !== item.title && h('div', { className: 'dsh-it-hub-card-sub' }, item.summary),
                            h('div', { className: 'dsh-it-hub-route-row' },
                              h('button', {
                                type: 'button',
                                className: 'dsh-it-hub-route-btn',
                                disabled: hubBusy,
                                'data-testid': `hub-route-intent-${item.id}`,
                                onClick: () => void handleHubRouteItem(item.id, 'intent-tree', defaultWsTarget, 'open'),
                              }, '→ 意图树'),
                              h('button', {
                                type: 'button',
                                className: 'dsh-it-hub-route-btn',
                                disabled: hubBusy,
                                'data-testid': `hub-route-sediment-${item.id}`,
                                onClick: () => void handleHubRouteItem(item.id, 'sediment', defaultSedTarget, 'append'),
                              }, '→ 沉淀'),
                              boundSessionId && h('button', {
                                type: 'button',
                                className: 'dsh-it-hub-route-btn',
                                disabled: hubBusy,
                                'data-testid': `hub-route-session-${item.id}`,
                                onClick: () => void handleHubRouteItem(item.id, 'session', boundSessionId, 'note'),
                              }, '→ 当前会话'),
                            ),
                          )),
                        ),
                ),
          ),
        )
      }

      /* ---- Render Zero-Footprint Floating Detail Drawer ---- */
      const renderDrawer = () => {
        // When nothing is selected: 0 width, completely collapsed so canvas stays 100%!
        if (!selectedEntry) return null

        if (selectedEntry.kind === 'global_root') {
          const d = selectedEntry.data
          const st = d.stats || {}
          const gNodes = d.snapshot?.nodes ?? []
          const gOpens = d.snapshot?.open ?? []
          return h('section', {
            className: 'dsh-it-drawer',
            'aria-label': '全局根详情抽屉',
            'data-testid': 'intent-tree-drawer',
            'data-drawer-global-root': 'true',
            onPointerDown: (e) => e.stopPropagation(),
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { className: 'dsh-it-drawer-scroll', onWheel: (e) => e.stopPropagation() },
              h('div', { className: 'dsh-it-drawer-head' },
                h('div', { className: 'dsh-it-drawer-title-wrap' },
                  h('div', { className: 'dsh-it-drawer-icon', style: { color: '#c49440', borderColor: '#c49440' } },
                    h(Glyph, { name: 'globalCompass', size: 18 }),
                  ),
                  h('div', null,
                    h('h3', { className: 'dsh-it-drawer-title' }, '✦ 全局'),
                    h('div', { className: 'dsh-it-drawer-meta' },
                      h('span', { className: 'dsh-it-chip' }, '跨工作区全局账本'),
                    ),
                  ),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-close',
                  onClick: () => setSelectedId(null),
                  'aria-label': '关闭抽屉',
                }, '×'),
              ),
              h('p', { className: 'dsh-it-summary' }, '收纳不属于单一仓库的全局战略意图、跨项目主线与自由灵感。'),
              globalFallbackMode && h('div', { className: 'dsh-it-hub-notice', 'data-testid': 'global-fallback-write-hint' },
                '当前为实时聚合兜底模式，全局意图写入将在下次重启服务后启用；各工作区节点可直接编辑。',
              ),
              h('div', { className: 'dsh-it-ws-stat-grid' },
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, st.totalNodes || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '全局意图'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, st.openTotal || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '全局灵感'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, globalCanvasView?.activeWorkspaces?.length || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '活跃工作区'),
                ),
              ),
              h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn primary-amber',
                  'data-testid': 'btn-create-global-intent',
                  disabled: busy,
                  onClick: () => openComposer('create', GLOBAL_WORKSPACE_ID),
                }, '＋ 新建全局意图'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn secondary-solid',
                  'data-testid': 'btn-create-global-open',
                  disabled: busy,
                  onClick: () => openComposer('open', GLOBAL_WORKSPACE_ID),
                }, '＋ 记录全局灵感'),
              ),
              gNodes.length > 0 && h('div', { className: 'dsh-it-archive-list' },
                h('div', { style: { fontSize: '10.5px', fontWeight: 700, color: 'var(--it-text-secondary)' } }, `全局意图（${gNodes.length}）`),
                ...gNodes.slice(0, 12).map(gn => {
                  const nsId = fedNodeId(GLOBAL_WORKSPACE_ID, gn.id)
                  return h('button', {
                    key: gn.id,
                    type: 'button',
                    className: 'dsh-it-archive-row',
                    onClick: () => { setSelectedId(nsId); if (layout.positions[nsId]) focusNodeById(nsId, true) },
                  },
                    h('span', { style: { color: STATUS_META[gn.status]?.color || '#94a3b8' } }, '●'),
                    h('span', { className: 'dsh-it-archive-row-title' }, gn.title),
                  )
                }),
              ),
              gOpens.length > 0 && h('div', { className: 'dsh-it-archive-list' },
                h('div', { style: { fontSize: '10.5px', fontWeight: 700, color: 'var(--it-text-secondary)' } }, `全局灵感（${gOpens.length}）`),
                ...gOpens.slice(0, 12).map(go => {
                  const nsId = fedOpenId(GLOBAL_WORKSPACE_ID, go.id)
                  return h('button', {
                    key: go.id,
                    type: 'button',
                    className: 'dsh-it-archive-row',
                    onClick: () => { setSelectedId(nsId); if (layout.positions[nsId]) focusNodeById(nsId, true) },
                  },
                    h('span', null, '☁'),
                    h('span', { className: 'dsh-it-archive-row-title' }, go.title),
                  )
                }),
              ),
            ),
          )
        }

        if (selectedEntry.kind === 'workspace_root') {
          const d = selectedEntry.data
          const st = d.stats || {}
          const wsNodes = d.snapshot?.nodes ?? []
          const wsOpens = d.snapshot?.open ?? []
          const hotNodes = wsNodes.filter(n => n.status === 'needs_decision' || n.status === 'running')
          return h('section', {
            className: 'dsh-it-drawer',
            'aria-label': '工作区主干详情抽屉',
            'data-testid': 'intent-tree-drawer',
            'data-drawer-workspace-root': d.workspacePath,
            onPointerDown: (e) => e.stopPropagation(),
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { className: 'dsh-it-drawer-scroll', onWheel: (e) => e.stopPropagation() },
              h('div', { className: 'dsh-it-drawer-head' },
                h('div', { className: 'dsh-it-drawer-title-wrap' },
                  h('div', { className: 'dsh-it-drawer-icon', style: { color: '#0d9488', borderColor: '#0d9488' } },
                    h(Glyph, { name: 'workspaceFolder', size: 18 }),
                  ),
                  h('div', null,
                    h('h3', { className: 'dsh-it-drawer-title' }, d.title),
                    h('div', { className: 'dsh-it-drawer-meta' },
                      h('span', { className: 'dsh-it-chip' }, d.expanded ? '画布已展开' : '画布已折叠'),
                    ),
                  ),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-close',
                  onClick: () => setSelectedId(null),
                  'aria-label': '关闭抽屉',
                }, '×'),
              ),
              h('p', { className: 'dsh-it-summary', style: { fontFamily: 'var(--it-font-mono)', fontSize: '10.5px' } }, d.workspacePath),
              h('div', { className: 'dsh-it-ws-stat-grid' },
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num', style: { color: '#d97706' } }, st.needsDecisionCount || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '待拍板'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num', style: { color: '#0284c7' } }, st.runningCount || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '施工中'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, st.debtCount || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '待点亮'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num', style: { color: '#10b981' } }, st.acceptedCount || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '已完工'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, st.openTotal || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '开放灵感'),
                ),
                h('div', { className: 'dsh-it-ws-stat-cell' },
                  h('span', { className: 'dsh-it-ws-stat-num' }, st.totalNodes || 0),
                  h('span', { className: 'dsh-it-ws-stat-lbl' }, '总节点'),
                ),
              ),
              h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn primary-amber',
                  'data-testid': 'btn-drill-into-workspace',
                  onClick: () => drillIntoWorkspace(d.workspacePath),
                }, '进入工作区 →'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn secondary-solid',
                  'data-testid': 'btn-drawer-toggle-ws-expand',
                  onClick: () => toggleGlobalWorkspaceExpanded(d.workspacePath, Boolean(d.hasDecision || d.hasRunning)),
                }, d.expanded ? '▾ 原地收起' : '▸ 原地展开'),
              ),
              h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn',
                  disabled: busy,
                  onClick: () => openComposer('create', d.workspacePath),
                }, '＋ 新建意图'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn',
                  disabled: busy,
                  onClick: () => openComposer('open', d.workspacePath),
                }, '＋ 记录灵感'),
              ),
              hotNodes.length > 0 && h('div', { className: 'dsh-it-archive-list' },
                h('div', { style: { fontSize: '10.5px', fontWeight: 700, color: 'var(--it-text-secondary)' } }, `当前焦点（${hotNodes.length}）`),
                ...hotNodes.slice(0, 10).map(hn => {
                  const nsId = fedNodeId(d.workspacePath, hn.id)
                  return h('button', {
                    key: hn.id,
                    type: 'button',
                    className: 'dsh-it-archive-row',
                    onClick: () => {
                      revealNodeOnCanvas(nsId)
                      setSelectedId(nsId)
                      if (layout.positions[nsId]) focusNodeById(nsId, true)
                    },
                  },
                    h('span', { style: { color: STATUS_META[hn.status]?.color || '#38bdf8' } }, '●'),
                    h('span', { className: 'dsh-it-archive-row-title' }, hn.title),
                    h('span', { className: 'dsh-it-archive-row-sub' }, STATUS_META[hn.status]?.short || hn.status),
                  )
                }),
              ),
              wsOpens.length > 0 && h('div', { className: 'dsh-it-archive-list' },
                h('div', { style: { fontSize: '10.5px', fontWeight: 700, color: 'var(--it-text-secondary)' } }, `工作区开放灵感（${wsOpens.length}）`),
                ...wsOpens.slice(0, 10).map(wo => {
                  const nsId = fedOpenId(d.workspacePath, wo.id)
                  return h('button', {
                    key: wo.id,
                    type: 'button',
                    className: 'dsh-it-archive-row',
                    onClick: () => {
                      revealNodeOnCanvas(nsId)
                      setSelectedId(nsId)
                      if (layout.positions[nsId]) focusNodeById(nsId, true)
                    },
                  },
                    h('span', null, '☁'),
                    h('span', { className: 'dsh-it-archive-row-title' }, wo.title),
                  )
                }),
              ),
            ),
          )
        }

        if (selectedEntry.kind === 'archive_root' && selectedEntry.data.isArchiveWorkspacesRoot) {
          const d = selectedEntry.data
          const isExpanded = !d.archiveCollapsed
          const dormantList = Array.isArray(d.dormantWorkspaces) ? d.dormantWorkspaces : []
          return h('section', {
            className: 'dsh-it-drawer',
            'aria-label': '归档工作区详情抽屉',
            'data-testid': 'intent-tree-drawer',
            'data-drawer-archive-root': d.id,
            onPointerDown: (e) => e.stopPropagation(),
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { className: 'dsh-it-drawer-scroll', onWheel: (e) => e.stopPropagation() },
              h('div', { className: 'dsh-it-drawer-head' },
                h('div', { className: 'dsh-it-drawer-title-wrap' },
                  h('div', { className: 'dsh-it-drawer-icon', style: { color: '#10b981', borderColor: '#10b981', borderStyle: 'dashed' } },
                    h(Glyph, { name: 'archiveCheck', size: 18 }),
                  ),
                  h('div', null,
                    h('h3', { className: 'dsh-it-drawer-title' }, '归档工作区'),
                    h('div', { className: 'dsh-it-drawer-meta' },
                      h('span', { className: 'dsh-it-chip accepted' }, `${dormantList.length} 个已完工工作区`),
                    ),
                  ),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-close',
                  onClick: () => setSelectedId(null),
                  'aria-label': '关闭抽屉',
                }, '×'),
              ),
              h('p', { className: 'dsh-it-summary' }, d.summary),
              h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn secondary-solid',
                  onClick: () => toggleGlobalArchiveExpanded(ARCHIVE_WORKSPACES_ROOT_ID),
                }, isExpanded ? '▾ 收起归档工作区' : '▸ 在画布展开归档工作区'),
              ),
              h('div', { className: 'dsh-it-archive-list' },
                ...dormantList.map(dw => h('button', {
                  key: dw.workspace,
                  type: 'button',
                  className: 'dsh-it-archive-row',
                  onClick: () => drillIntoWorkspace(dw.workspace),
                },
                  h('span', { style: { color: '#10b981', fontWeight: 800 } }, '✓'),
                  h('span', { className: 'dsh-it-archive-row-title' }, dw.name),
                  h('span', { className: 'dsh-it-archive-row-sub' }, `${dw.stats?.acceptedCount || 0} 项 · 进入 →`),
                )),
              ),
            ),
          )
        }

        if (selectedEntry.kind === 'archive_root') {
          const d = selectedEntry.data
          const rule = d.ruleRoot
          const isExpanded = !d.archiveCollapsed
          const byIdMap = new Map(nodes.map(n => [n.id, n]))
          const items = Array.isArray(rule?.items) ? rule.items : []
          return h('section', {
            className: 'dsh-it-drawer',
            'aria-label': '归档根详情抽屉',
            'data-testid': 'intent-tree-drawer',
            'data-drawer-archive-root': d.id,
            onPointerDown: (e) => e.stopPropagation(),
            onClick: (e) => e.stopPropagation(),
          },
            h('div', { className: 'dsh-it-drawer-scroll', onWheel: (e) => e.stopPropagation() },
              h('div', { className: 'dsh-it-drawer-head' },
                h('div', { className: 'dsh-it-drawer-title-wrap' },
                  h('div', { className: 'dsh-it-drawer-icon', style: { color: d.color || '#10b981', borderColor: d.color || '#10b981', borderStyle: 'dashed' } },
                    h(Glyph, { name: resolveNodeGlyph(d, false), size: 18 }),
                  ),
                  h('div', null,
                    h('h3', { className: 'dsh-it-drawer-title' }, d.title),
                    h('div', { className: 'dsh-it-drawer-meta' },
                      h('span', { className: 'dsh-it-chip accepted' }, '画布归档根'),
                      h('span', { style: { fontSize: '10.5px', color: 'var(--it-text-muted)' } },
                        `${d.archiveTotalTrees} 棵根树 · ${d.archiveTotalNodes} 节点`,
                      ),
                    ),
                  ),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-close',
                  onClick: () => setSelectedId(null),
                  'aria-label': '关闭抽屉',
                }, '×'),
              ),
              h('p', { className: 'dsh-it-summary' }, d.summary || '默认收起为单个归档根，点击可在画布中展开查看。'),
              h('div', { style: { fontSize: '10.5px', color: 'var(--it-text-muted)' } }, formatRuleMatchSummary(rule)),
              h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn secondary-solid',
                  'data-testid': `btn-drawer-toggle-archive-${d.id}`,
                  onClick: () => toggleRuleExpandedOnCanvas(d.id),
                }, isExpanded ? '▾ 收起归档子树' : '▸ 在画布展开全部'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn',
                  'data-testid': 'btn-add-rule-root',
                  onClick: () => openComposer('rule_root'),
                }, '＋ 新建归档规则'),
              ),
              !rule?.builtin && h('div', { className: 'dsh-it-btn-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-act-btn soft-ghost',
                  style: { color: '#dc2626' },
                  'data-testid': `btn-rule-delete-${d.id}`,
                  onClick: () => { void handleDeleteRuleRoot(rule) },
                }, '删除此自定义归档规则'),
              ),
              items.length > 0 && h('div', { className: 'dsh-it-archive-list' },
                h('div', { style: { fontSize: '10.5px', fontWeight: 700, color: 'var(--it-text-secondary)', marginBottom: '2px' } }, `已收纳根树（${items.length}）`),
                ...items.map(it => {
                  const full = byIdMap.get(it.id)
                  return h('button', {
                    key: it.id,
                    type: 'button',
                    className: 'dsh-it-archive-row',
                    'data-testid': `archive-item-${it.id}`,
                    onClick: () => {
                      revealNodeOnCanvas(it.id)
                      setSelectedId(it.id)
                      if (layout.positions[it.id]) focusNodeById(it.id, true)
                    },
                  },
                    h('span', { style: { color: STATUS_META[it.status]?.color || '#10b981', fontWeight: 800 } }, it.status === 'accepted' ? '✓' : '●'),
                    h('span', { className: 'dsh-it-archive-row-title', title: full?.summary || it.title }, it.title),
                    it.descendantCount > 0 && h('span', { className: 'dsh-it-archive-row-sub' }, `+${it.descendantCount}`),
                  )
                }),
              ),
            ),
          )
        }

        const isOpen = selectedEntry.kind === 'open'
        const d = selectedEntry.data
        const vStatus = layout.visualStatus[d.id] || (isOpen ? 'open' : d.status)
        const meta = STATUS_META[vStatus] || STATUS_META.debt
        const pendingKids = !isOpen && Array.isArray(d.pendingDecisionChildren) ? d.pendingDecisionChildren : []
        const decisionRec = !isOpen ? (d.lastDecision || d.latestDecision || null) : null
        const isApprovedRunning = !isOpen && d.status === 'running' && Boolean(d.decisionApproved)
        const currentNodeWs = d.workspacePath || (!isGlobalMode ? (snapshot?.workspacePath || workspacePath || '') : '')
        const crossRefLookup = isGlobalMode ? (globalCanvasView?.rawNodeLookup || null) : null
        const navigateToCrossNode = (targetWs, targetNodeId, fallbackCanvasId = null) => {
          if (!targetWs || !targetNodeId) {
            if (fallbackCanvasId && itemMap.has(fallbackCanvasId)) {
              setSelectedId(fallbackCanvasId)
              if (layout.positions[fallbackCanvasId]) focusNodeById(fallbackCanvasId, true)
            }
            return
          }
          if (isGlobalMode) {
            const exactId = fedNodeId(targetWs, targetNodeId)
            if (layout.positions[exactId]) {
              setSelectedId(exactId)
              focusNodeById(exactId, true)
              return
            }
            if (targetWs !== GLOBAL_WORKSPACE_ID) {
              pendingFocusNodeIdRef.current = exactId
              const isDormantTarget = (globalCanvasView?.dormantWorkspaces || []).some(dw => dw.workspace === targetWs)
              updateGlobalViewState((cur) => ({
                ...cur,
                expandedWorkspaces: Array.from(new Set([...cur.expandedWorkspaces, targetWs])),
                collapsedWorkspaces: cur.collapsedWorkspaces.filter(w => w !== targetWs),
                expandedArchiveWorkspaces: isDormantTarget
                  ? Array.from(new Set([...cur.expandedArchiveWorkspaces, ARCHIVE_WORKSPACES_ROOT_ID, targetWs]))
                  : cur.expandedArchiveWorkspaces,
              }))
              return
            }
            if (fallbackCanvasId && itemMap.has(fallbackCanvasId)) {
              setSelectedId(fallbackCanvasId)
              if (layout.positions[fallbackCanvasId]) focusNodeById(fallbackCanvasId, true)
            }
            return
          }
          if (targetWs === GLOBAL_WORKSPACE_ID) {
            pendingFocusNodeIdRef.current = fedNodeId(GLOBAL_WORKSPACE_ID, targetNodeId)
            returnToGlobalMode()
            return
          }
          if (currentNodeWs && targetWs === currentNodeWs) {
            if (itemMap.has(targetNodeId)) {
              revealNodeOnCanvas(targetNodeId)
              setSelectedId(targetNodeId)
              if (layout.positions[targetNodeId]) focusNodeById(targetNodeId, true)
            }
            return
          }
          pendingFocusNodeIdRef.current = targetNodeId
          drillIntoWorkspace(targetWs)
        }
        const upstream = []
        const downstream = []
        const relatedPeers = []
        for (const e of edges) {
          if (e.kind === 'relates_to') {
            if (!isOpen && (e.from === d.id || e.to === d.id)) {
              const otherId = e.from === d.id ? e.to : e.from
              const item = itemMap.get(otherId)
              if (item) relatedPeers.push({ edge: e, item })
            }
            continue
          }
          if (e.isCrossWorkspace && e.kind === 'dep') {
            // In crossLinks, fromNode depends on toNode: toNode is upstream prereq, fromNode is downstream consumer.
            if (e.from === d.id) {
              const item = itemMap.get(e.to)
              if (item) upstream.push({ edge: e, item, isCrossDepPrereq: true })
            } else if (e.to === d.id) {
              const item = itemMap.get(e.from)
              if (item) downstream.push({ edge: e, item, isCrossDepConsumer: true })
            }
            continue
          }
          if (e.to === d.id) {
            const item = itemMap.get(e.from)
            if (item) upstream.push({ edge: e, item })
          } else if (e.from === d.id) {
            const item = itemMap.get(e.to)
            if (item) downstream.push({ edge: e, item })
          }
        }
        // In single-workspace mode, surface cross-workspace dependsOn/relatesTo refs in the causal area too
        const standaloneCrossRefs = []
        if (!isOpen && !isGlobalMode) {
          for (const rawDep of Array.isArray(d.dependsOn) ? d.dependsOn : []) {
            const parsed = parseCrossWorkspaceRef(rawDep)
            if (!parsed) continue
            standaloneCrossRefs.push({
              kind: 'dep',
              ref: parsed,
              info: formatCrossRefLabel(rawDep, { workspacesList: workspaces, itemMap, rawNodeLookup: crossRefLookup, currentWorkspace: currentNodeWs }),
            })
          }
          for (const rawRel of Array.isArray(d.relatesTo) ? d.relatesTo : []) {
            const parsed = parseCrossWorkspaceRef(rawRel)
            if (!parsed) continue
            standaloneCrossRefs.push({
              kind: 'relates_to',
              ref: parsed,
              info: formatCrossRefLabel(rawRel, { workspacesList: workspaces, itemMap, rawNodeLookup: crossRefLookup, currentWorkspace: currentNodeWs }),
            })
          }
        }
        const acceptedReferences = (() => {
          if (isOpen || (d.status === 'accepted' && d.kind !== 'intent')) return []
          const seen = new Set()
          const out = []
          const addRef = (refId, kind) => {
            if (!refId || refId === d.id || seen.has(refId)) return
            const entry = itemMap.get(refId)
            if (!entry || entry.kind !== 'node' || entry.data.status !== 'accepted' || entry.data.kind === 'intent') return
            seen.add(refId)
            const note = (d.relationNotes && d.relationNotes[refId]) || (entry.data.relationNotes && entry.data.relationNotes[d.id]) || ''
            out.push({ node: entry.data, kind, note })
          }
          for (const rid of Array.isArray(d.relatesTo) ? d.relatesTo : []) addRef(rid, 'relates_to')
          for (const did of Array.isArray(d.dependsOn) ? d.dependsOn : []) addRef(did, 'dep')
          for (const { item } of relatedPeers) {
            if (item.kind === 'node') addRef(item.data.id, 'relates_to')
          }
          return out
        })()
        const liminalInfo = !isOpen ? (activeLiminalById?.get(d.id) || null) : null
        const evidenceText = !isOpen ? formatEvidenceList(d) : ''
        const descendantIds = (() => {
          if (isOpen) return new Set()
          const set = new Set([d.id])
          const q = [d.id]
          while (q.length > 0) {
            const cur = q.shift()
            for (const n of nodes) {
              if (n.parentId === cur && !set.has(n.id)) {
                set.add(n.id)
                q.push(n.id)
              }
            }
          }
          return set
        })()
        const validParentOptions = !isOpen ? nodes.filter(n => !descendantIds.has(n.id)) : []
        const currentDeps = !isOpen && Array.isArray(d.dependsOn) ? d.dependsOn : []
        const currentRels = !isOpen && Array.isArray(d.relatesTo) ? d.relatesTo : []
        const addableDeps = !isOpen ? nodes.filter(n => n.id !== d.id && !currentDeps.includes(n.id)) : []
        const addableRels = !isOpen ? nodes.filter(n => n.id !== d.id && !currentRels.includes(n.id)) : []
        const mergeCandidates = !isOpen ? nodes.filter(n => n.id !== d.id) : []
        const latestInsp = !isOpen && Array.isArray(d.inspections) && d.inspections.length > 0
          ? d.inspections[d.inspections.length - 1]
          : null
        const drawerBindings = !isOpen ? (sessionBindings.byNodeId[d.id] || []) : []
        const activeDrawerBindings = drawerBindings.filter(b => b.isRunning && b.isActiveTurn !== false)
        const otherDrawerBindings = drawerBindings.filter(b => !(b.isRunning && b.isActiveTurn !== false))
        const drawerHolderRaw = formatNodeHolderDisplay(d, { isOpen, isArchiveRoot: false })
        const showDrawerHolder = Boolean(
          drawerHolderRaw &&
          drawerHolderRaw !== '待认领' &&
          drawerHolderRaw !== '开放灵感' &&
          drawerHolderRaw !== meta.label &&
          !isClientDispatchableSessionId(drawerHolderRaw),
        )
        const summaryBody = isOpen ? (d.text || '') : (d.summary || '')
        const isLongSummary = summaryBody.length > 160 || summaryBody.split('\n').length > 4
        const isSummaryExpanded = summaryExpandedId === d.id
        const docPaths = !isOpen
          ? extractDocPathsFromText(summaryBody, d.handoffPath ? [d.handoffPath] : [])
          : (d.path ? [d.path] : [])
        const wrapSearchLower = wrapSearch.trim().toLowerCase()
        const filteredWrapNodes = wrapSearchLower
          ? nodes.filter(n => (n.title || '').toLowerCase().includes(wrapSearchLower) || wrapChildIds.includes(n.id))
          : nodes
        const showAllChildren = childrenExpandedId === d.id
        const visibleDownstream = showAllChildren ? downstream : downstream.slice(0, 6)
        const hiddenDownstreamCount = Math.max(0, downstream.length - visibleDownstream.length)
        const originSessionId = d.originAnchor?.sessionId || d.originSession || null
        const canJumpOrigin = isClientDispatchableSessionId(originSessionId)
        const originAnchorObj = d.originAnchor || (canJumpOrigin ? { sessionId: originSessionId, role: 'tool' } : null)
        const primaryQuoteSessionId = d.userQuoteAnchor?.sessionId || originSessionId || null
        const canJumpPrimaryQuote = isClientDispatchableSessionId(primaryQuoteSessionId)
        const primaryQuoteAnchorObj = d.userQuoteAnchor || (canJumpPrimaryQuote ? { sessionId: primaryQuoteSessionId, role: 'user', excerpt: d.userQuote } : null)
        const primaryQuoteSegments = splitCompositeQuotes(d.userQuote || '')
        const mergedQuoteEntries = !isOpen
          ? (Array.isArray(d.mergedQuoteLinks) && d.mergedQuoteLinks.length > 0
              ? d.mergedQuoteLinks
              : (Array.isArray(d.mergedQuotes) ? d.mergedQuotes.map(q => ({ quote: q, anchor: null })) : []))
          : []
        const hasStatusChange = !isOpen && Boolean(d.statusChangedAction && d.statusChangedAt)
        const statusAnchorObj = d.statusAnchor || null
        const statusSessionId = statusAnchorObj?.sessionId || (isClientDispatchableSessionId(d.statusChangedBy) ? d.statusChangedBy : null)
        const canJumpStatus = hasStatusChange && isClientDispatchableSessionId(statusSessionId)
        const statusActionPrefix = formatStatusActionPrefix(d.statusChangedAction, d.status)
        const statusJumpBadge = (() => {
          if (!canJumpStatus) return ''
          const cross = Boolean(statusSessionId && originSessionId && statusSessionId !== originSessionId)
          const turn = Number.isInteger(statusAnchorObj?.turn) && statusAnchorObj.turn > 0 ? statusAnchorObj.turn : null
          if (cross && turn) return `${statusActionPrefix} ${shortSessionLabel(statusSessionId)}·T${turn} ↗`
          if (cross) return `${statusActionPrefix} ${shortSessionLabel(statusSessionId)} ↗`
          if (turn) return `${statusActionPrefix} T${turn} ↗`
          return `${statusActionPrefix}原会话 ↗`
        })()
        const isStatusWebUiOnly = hasStatusChange && !canJumpStatus && (
          d.statusChangedRole === 'user' || d.statusChangedBy === 'boss' || d.statusChangedBy === 'user'
        )
        const showStatusInCompletedBox = hasStatusChange && (d.status === 'accepted' || d.statusChangedAction === 'finished') && Boolean(d.reply || evidenceText)
        const statusHistoryList = !isOpen && Array.isArray(d.statusHistory) ? d.statusHistory : []

        return h('section', {
          className: 'dsh-it-drawer',
          'aria-label': '节点详情抽屉',
          'data-testid': 'intent-tree-drawer',
          onPointerDown: (e) => e.stopPropagation(),
          onClick: (e) => e.stopPropagation(),
        },
          h('div', { className: 'dsh-it-drawer-scroll', onWheel: (e) => e.stopPropagation() },
            conflictError && h('div', { className: 'dsh-it-conflict', role: 'alert', 'data-testid': 'intent-tree-conflict' },
              h('strong', null, '⚠ 内容已在别处更新'),
              h('div', null, conflictError.message),
              h('button', {
                type: 'button',
                className: 'dsh-it-act-btn primary-amber',
                onClick: () => loadSnapshot(workspacePath),
              }, '↻ 刷新后重试'),
            ),

            h('div', { className: 'dsh-it-drawer-head' },
              h('div', { className: 'dsh-it-drawer-title-wrap' },
                h('div', {
                  className: `dsh-it-drawer-icon${activeDrawerBindings.length > 0 ? ' is-live-running' : ''}`,
                  style: { color: meta.color, borderColor: meta.color },
                },
                  h(Glyph, { name: resolveNodeGlyph(d, isOpen), size: 18 }),
                ),
                h('div', null,
                  h('h3', { className: 'dsh-it-drawer-title' }, d.title),
                  h('div', { className: 'dsh-it-drawer-meta' },
                    h('span', { className: `dsh-it-chip ${vStatus}` }, meta.label),
                    !isOpen && layout.isRootMap[d.id] && h('span', { className: 'dsh-it-chip' }, '主线根'),
                    isGlobalMode && d.workspacePath && d.workspacePath !== GLOBAL_WORKSPACE_ID && h('button', {
                      type: 'button',
                      className: 'dsh-it-causal-chip',
                      style: { padding: '1px 6px', fontSize: '10px' },
                      onClick: () => drillIntoWorkspace(d.workspacePath),
                    }, `${d.workspaceName || basenameOfPath(d.workspacePath)} ↗`),
                    showDrawerHolder && h('span', { style: { fontSize: '10.5px', color: 'var(--it-text-muted)' } },
                      drawerHolderRaw,
                    ),
                    canJumpOrigin && h('button', {
                      type: 'button',
                      className: 'dsh-it-jump-link',
                      'data-testid': 'btn-jump-origin',
                      title: formatAnchorTooltip(originAnchorObj, originSessionId),
                      onClick: () => jumpToAnchor(originAnchorObj, {
                        nodeId: d.id,
                        fallbackSessionId: originSessionId,
                        createdAt: d.createdAt,
                        role: originAnchorObj?.role || 'tool',
                      }),
                    }, originAnchorObj?.turn ? `创建于 T${originAnchorObj.turn} ↗` : '原会话 ↗'),
                    !showStatusInCompletedBox && canJumpStatus && h('button', {
                      type: 'button',
                      className: 'dsh-it-jump-link',
                      'data-testid': 'btn-jump-status',
                      title: formatAnchorTooltip(statusAnchorObj, statusSessionId),
                      onClick: () => jumpToAnchor(statusAnchorObj, {
                        nodeId: d.id,
                        fallbackSessionId: statusSessionId,
                        createdAt: d.statusChangedAt,
                        role: statusAnchorObj?.role || 'tool',
                      }),
                    }, statusJumpBadge),
                    !showStatusInCompletedBox && isStatusWebUiOnly && h('span', {
                      className: 'dsh-it-history-webui',
                      'data-testid': 'status-origin-webui',
                      title: `${statusActionPrefix}页面操作 · ${formatShortTimestamp(d.statusChangedAt)}`,
                    }, `${statusActionPrefix}页面`),
                  ),
                ),
              ),
              h('button', {
                type: 'button',
                className: 'dsh-it-close',
                onClick: () => setSelectedId(null),
                'aria-label': '关闭抽屉',
              }, '×'),
            ),

            !isOpen && drawerBindings.length > 0 && h('div', {
              className: 'dsh-it-bound-sessions',
              'data-testid': 'node-bound-sessions',
            },
              h('div', { className: 'dsh-it-bound-sessions-head' },
                h('span', null, activeDrawerBindings.length > 0 ? `本轮正在处理（${activeDrawerBindings.length}）` : `关联会话（${drawerBindings.length}）`),
                activeDrawerBindings.length > 0 && h('span', { style: { color: '#0284c7', display: 'inline-flex', alignItems: 'center', gap: '4px' } },
                  h('i', { className: 'dsh-it-mini-spin' }),
                  '本轮推进中',
                ),
              ),
              activeDrawerBindings.some(b => b.note) && h('div', { className: 'dsh-it-focus-note' },
                activeDrawerBindings.find(b => b.note)?.note,
              ),
              h('div', { className: 'dsh-it-bound-sess-list' },
                ...[...activeDrawerBindings, ...otherDrawerBindings].map((b) => {
                  const isLiveActive = Boolean(b.isRunning && b.isActiveTurn !== false)
                  return h('button', {
                    key: b.sessionId,
                    type: 'button',
                    className: `dsh-it-bound-sess-btn${isLiveActive ? ' is-running' : ''}`,
                    'data-testid': `btn-jump-session-${b.sessionId}`,
                    'data-session-running': isLiveActive ? 'true' : 'false',
                    title: `跳转到会话 ${b.sessionId}`,
                    onClick: () => jumpToSession(b.sessionId, d.id),
                  },
                    h('i', { className: `dsh-it-live-dot${isLiveActive ? '' : ' is-idle'}` }),
                    h('span', { className: 'dsh-it-bound-sess-role' }, formatBindingRoleZh(b.role)),
                    h('span', null, b.title || shortSessionLabel(b.sessionId)),
                    h('span', null, '↗'),
                  )
                }),
              ),
              (() => {
                const rawTraj = !isGlobalMode ? (snapshot?.sessionBindings?.trajectoryByNodeId?.[d.id] || []) : []
                if (!Array.isArray(rawTraj) || rawTraj.length === 0) return null
                return h('div', { className: 'dsh-it-traj-list', 'data-testid': 'node-trajectory-list' },
                  ...rawTraj.slice(0, 6).map((tr, idx) => {
                    const sessTitle = clientSessionTitles[tr.sid] || shortSessionLabel(tr.sid)
                    const turnLabel = tr.kind === 'touch'
                      ? `T${tr.startTurn} · ${tr.action || 'touch'}`
                      : (tr.open
                          ? `T${tr.startTurn}–T${tr.lastTurn || tr.startTurn}${tr.isRunning ? ' · 运行中' : ''}`
                          : (tr.endTurn && tr.endTurn !== tr.startTurn ? `T${tr.startTurn}–T${tr.endTurn}` : `T${tr.startTurn}`))
                    const suffix = tr.finishTurn ? ` ✓T${tr.finishTurn}` : (tr.claimOnly && tr.isRunning ? ' · 已声明' : '')
                    return h('button', {
                      key: `${tr.sid}-${tr.startTurn}-${idx}`,
                      type: 'button',
                      className: `dsh-it-traj-row${tr.isRunning ? ' is-running' : ''}`,
                      title: `跳转到 ${tr.sid} 第 ${tr.startTurn} 轮`,
                      onClick: () => jumpToSession(tr.sid, d.id, { sessionId: tr.sid, turn: tr.startTurn }),
                    },
                      h('span', { className: 'dsh-it-traj-main' },
                        h('i', { className: `dsh-it-live-dot${tr.isRunning ? '' : ' is-idle'}` }),
                        h('span', null, sessTitle),
                      ),
                      h('span', { className: 'dsh-it-traj-turns' }, `${turnLabel}${suffix} ↗`),
                    )
                  }),
                )
              })(),
            ),

            // Top-of-Drawer Parent Aggregation Card
            !isOpen && pendingKids.length > 0 && h('div', {
              className: 'dsh-it-pending-children-card',
              'data-testid': 'pending-decision-children-card',
            },
              h('div', { className: 'dsh-it-pending-children-title' },
                `📋 下有 ${pendingKids.length} 项待拍板`,
              ),
              h('div', { className: 'dsh-it-pending-children-list' },
                ...pendingKids.map(kid => h('div', {
                  key: kid.id,
                  className: 'dsh-it-pending-child-row',
                  'data-testid': `pending-child-row-${kid.id}`,
                },
                  h('div', { className: 'dsh-it-pending-child-info' },
                    h('div', { className: 'dsh-it-pending-child-name' }, kid.title),
                    h('div', { className: 'dsh-it-pending-child-q' }, kid.decisionQuestion || '点击查看详情并拍板'),
                  ),
                  h('button', {
                    type: 'button',
                    className: 'dsh-it-pending-child-jump',
                    'data-testid': `btn-jump-child-decision-${kid.id}`,
                    onClick: () => {
                      setFilterStatus(null)
                      setSelectedId(kid.id)
                      focusNodeById(kid.id, true)
                    },
                  }, '去拍板 →'),
                )),
              ),
            ),

            // Top-of-Drawer Prominent Decision Focus Card
            !isOpen && pendingKids.length === 0 && d.status === 'needs_decision' && (() => {
              const decisionQ = resolveDisplayDecisionQuestion(d)
              const options = Array.isArray(d.decisionOptions) ? d.decisionOptions : []
              return h('div', { className: 'dsh-it-decision-focus', 'data-testid': 'decision-focus-card' },
                h('div', { className: 'dsh-it-decision-focus-head' },
                  h('span', { className: 'dsh-it-decision-focus-tag' }, '❓ 待拍板'),
                  h('span', { className: 'dsh-it-decision-focus-sub' }, options.length > 0 ? '点选即生效' : '可直接批准或写一句决定'),
                ),
                h('p', { className: 'dsh-it-decision-q', 'data-testid': 'decision-question-text' },
                  decisionQ || d.summary || d.title,
                ),
                !decisionQ && h('p', { className: 'dsh-it-decision-fallback-hint', 'data-testid': 'decision-fallback-hint' },
                  '可直接批准推进、退回调整，或写一句决定',
                ),
                options.length > 0
                  ? h('div', { className: 'dsh-it-opt-list', 'data-testid': 'decision-options-list' },
                      ...options.map((opt) => {
                        const effLabel = effectBadgeLabel(opt.effect)
                        return h('button', {
                          key: opt.id,
                          type: 'button',
                          className: `dsh-it-opt-card${opt.recommended ? ' is-recommended' : ''}`,
                          disabled: busy,
                          'data-testid': `btn-decide-option-${opt.id}`,
                          onClick: () => handleDecideOption(d, opt),
                        },
                          h('div', { className: 'dsh-it-opt-top' },
                            h('span', { className: 'dsh-it-opt-label' }, opt.label),
                            (opt.recommended || effLabel) && h('span', { className: 'dsh-it-opt-badges' },
                              opt.recommended && h('span', { className: 'dsh-it-opt-rec' }, '推荐'),
                              effLabel && h('span', { className: 'dsh-it-opt-effect' }, effLabel),
                            ),
                          ),
                          opt.summary && h('span', { className: 'dsh-it-opt-summary' }, opt.summary),
                        )
                      }),
                    )
                  : h('div', { className: 'dsh-it-btn-row', 'data-testid': 'decision-fallback-actions' },
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn primary-amber',
                        disabled: busy,
                        'data-testid': 'btn-decide-approve',
                        onClick: () => handleDecide(d, 'approve'),
                      }, '✓ 批准推进'),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn secondary-solid',
                        disabled: busy,
                        'data-testid': 'btn-decide-revise',
                        onClick: () => handleDecide(d, 'revise'),
                      }, '↺ 退回调整'),
                    ),
                h('div', { className: 'dsh-it-decision-aux' },
                  h('div', { className: 'dsh-it-btn-row' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn soft-ghost',
                      disabled: busy,
                      'data-testid': 'btn-decide-to-open',
                      onClick: () => handleDecide(d, 'to_open'),
                    }, '☁ 转成开放灵感'),
                  ),
                  h('div', { className: 'dsh-it-btn-row' },
                    h('input', {
                      type: 'text',
                      className: 'dsh-it-input',
                      style: { flex: 1 },
                      placeholder: '或写一句自定义决定…',
                      value: customRuling,
                      onChange: e => setCustomRuling(e.target.value),
                    }),
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn',
                      style: { flex: 'none' },
                      disabled: busy || !customRuling.trim(),
                      'data-testid': 'btn-decide-custom',
                      onClick: () => handleDecide(d, 'custom', customRuling.trim()),
                    }, '提交决定'),
                  ),
                ),
              )
            })(),

            // Clear Approved-but-Running Banner
            isApprovedRunning && h('div', { className: 'dsh-it-approved-running', 'data-testid': 'decision-approved-banner' },
              h('div', { className: 'dsh-it-approved-running-head' },
                h('span', null, '✓ 已拍板 · 推进中'),
                decisionRec?.timestamp && h('span', { className: 'dsh-it-approved-running-time' }, decisionRec.timestamp.slice(0, 16).replace('T', ' ')),
              ),
              decisionRec && h('div', null,
                decisionRec.optionLabel ? `【${decisionRec.optionLabel}】` : '',
                decisionRec.ruling,
              ),
              decisionRec?.notifyStatus && h('div', {
                style: { fontSize: '10.5px', opacity: 0.88, display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
              },
                h('span', null,
                  `${decisionRec.notifyStatus === 'notified' ? '✓ ' : decisionRec.notifyStatus === 'session_inactive' ? '· ' : '· '}${formatNotifyStatus(decisionRec.notifyStatus)}`,
                ),
                decisionRec.notifiedSessionId && h('button', {
                  type: 'button',
                  className: 'dsh-it-causal-chip',
                  onClick: () => jumpToSession(decisionRec.notifiedSessionId, d.id),
                }, `查看会话 ${shortSessionLabel(decisionRec.notifiedSessionId)} ↗`),
              ),
            ),

            h('div', { className: 'dsh-it-summary-wrap' },
              h('p', {
                className: `dsh-it-summary${isLongSummary && !isSummaryExpanded ? ' is-clamped' : ''}`,
                'data-testid': 'node-summary-text',
              }, summaryBody || '暂无说明'),
              isLongSummary && h('button', {
                type: 'button',
                className: 'dsh-it-summary-toggle',
                'data-testid': 'btn-toggle-summary',
                onClick: () => setSummaryExpandedId(prev => (prev === d.id ? null : d.id)),
              }, isSummaryExpanded ? '收起说明 ▴' : '展开全文 ▾'),
              docPaths.length > 0 && h('div', { className: 'dsh-it-doc-links', 'data-testid': 'node-doc-links' },
                ...docPaths.map((p) => h('button', {
                  key: p,
                  type: 'button',
                  className: 'dsh-it-doc-chip',
                  title: p,
                  onClick: () => openOrCopyDocPath(p),
                }, `📄 ${basenameOfPath(p)}`)),
              ),
            ),

            d.userQuote && h('div', { className: 'dsh-it-quote', 'data-testid': 'node-user-quote' },
              h('div', { className: 'dsh-it-quote-head' },
                h('span', { className: 'dsh-it-quote-label' }, '原话'),
                canJumpPrimaryQuote && primaryQuoteSegments.length <= 1 && h('button', {
                  type: 'button',
                  className: 'dsh-it-jump-link',
                  'data-testid': 'btn-jump-user-quote',
                  title: formatAnchorTooltip(primaryQuoteAnchorObj, primaryQuoteSessionId),
                  onClick: () => jumpToAnchor(primaryQuoteAnchorObj, {
                    nodeId: d.id,
                    fallbackSessionId: primaryQuoteSessionId,
                    quote: d.userQuote,
                    createdAt: d.createdAt,
                    role: 'user',
                  }),
                }, formatAnchorJumpLabel(primaryQuoteAnchorObj, { fallbackLabel: '定位原话', originSessionId })),
              ),
              primaryQuoteSegments.length > 1
                ? h('div', { className: 'dsh-it-quote-list' },
                    ...primaryQuoteSegments.map((seg, idx) => h('div', { key: idx, className: 'dsh-it-quote-row' },
                      h('span', { className: 'dsh-it-quote-text' }, `「${seg}」`),
                      canJumpPrimaryQuote && h('button', {
                        type: 'button',
                        className: 'dsh-it-jump-link',
                        'data-testid': `btn-jump-user-quote-${idx}`,
                        title: `跳转到原话位置（会话 ${primaryQuoteSessionId}）`,
                        onClick: () => jumpToAnchor(
                          { sessionId: primaryQuoteSessionId, role: 'user', excerpt: seg },
                          {
                            nodeId: d.id,
                            fallbackSessionId: primaryQuoteSessionId,
                            quote: seg,
                            createdAt: d.createdAt,
                            role: 'user',
                          },
                        ),
                      }, '定位 ↗'),
                    )),
                  )
                : `「${d.userQuote}」`,
            ),

            !isOpen && mergedQuoteEntries.length > 0 && h('div', { className: 'dsh-it-quote', 'data-testid': 'node-merged-quotes' },
              h('div', { className: 'dsh-it-quote-head' },
                h('span', { className: 'dsh-it-quote-label' }, `关联原话（${mergedQuoteEntries.length}）`),
              ),
              h('div', { className: 'dsh-it-quote-list' },
                ...mergedQuoteEntries.map((entry, idx) => {
                  const qText = typeof entry === 'string' ? entry : (entry?.quote || '')
                  const qAnchor = typeof entry === 'object' && entry?.anchor ? entry.anchor : null
                  const qSessionId = qAnchor?.sessionId || originSessionId || null
                  const canJumpQ = isClientDispatchableSessionId(qSessionId)
                  return h('div', { key: idx, className: 'dsh-it-quote-row' },
                    h('span', { className: 'dsh-it-quote-text' }, `「${qText}」`),
                    canJumpQ && h('button', {
                      type: 'button',
                      className: 'dsh-it-jump-link',
                      'data-testid': `btn-jump-merged-quote-${idx}`,
                      title: formatAnchorTooltip(qAnchor, qSessionId),
                      onClick: () => jumpToAnchor(qAnchor || { sessionId: qSessionId, role: 'user', excerpt: qText }, {
                        nodeId: d.id,
                        fallbackSessionId: qSessionId,
                        quote: qText,
                        createdAt: d.createdAt,
                        role: 'user',
                      }),
                    }, formatAnchorJumpLabel(qAnchor, { fallbackLabel: '定位', originSessionId })),
                  )
                }),
              ),
            ),

            !isOpen && !isApprovedRunning && decisionRec && h('div', { className: 'dsh-it-cat-report', 'data-testid': 'decision-record' },
              h('strong', null, '已决定：'),
              decisionRec.optionLabel ? `【${decisionRec.optionLabel}】` : '',
              decisionRec.ruling,
              decisionRec.notifyStatus && h('div', {
                style: { marginTop: '4px', fontSize: '10.5px', opacity: 0.88, display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
              },
                h('span', null,
                  `${decisionRec.notifyStatus === 'notified' ? '✓ ' : '· '}${formatNotifyStatus(decisionRec.notifyStatus)}`,
                ),
                decisionRec.notifiedSessionId && h('button', {
                  type: 'button',
                  className: 'dsh-it-causal-chip',
                  onClick: () => jumpToSession(decisionRec.notifiedSessionId, d.id),
                }, `查看会话 ${shortSessionLabel(decisionRec.notifiedSessionId)} ↗`),
              ),
            ),

            !isOpen && d.correctionOld && h('div', { className: 'dsh-it-corr-box' },
              h('div', { className: 'dsh-it-corr-old' }, d.correctionOld),
              h('div', { className: 'dsh-it-corr-new' }, `→ ${d.correctionNew || '已按新事实推进'}`),
            ),

            !isOpen && (d.reply || evidenceText) && h('div', {
              className: 'dsh-it-completed-box',
              'data-testid': 'node-completion-evidence',
            },
              d.reply && h(React.Fragment, null,
                h('div', { className: 'dsh-it-quote-head' },
                  h('span', { className: 'dsh-it-completed-box-label' }, '✓ 完工说明'),
                  showStatusInCompletedBox && canJumpStatus && h('button', {
                    type: 'button',
                    className: 'dsh-it-jump-link',
                    'data-testid': 'btn-jump-status',
                    title: formatAnchorTooltip(statusAnchorObj, statusSessionId),
                    onClick: () => jumpToAnchor(statusAnchorObj, {
                      nodeId: d.id,
                      fallbackSessionId: statusSessionId,
                      createdAt: d.statusChangedAt,
                      role: statusAnchorObj?.role || 'tool',
                    }),
                  }, statusJumpBadge),
                  showStatusInCompletedBox && isStatusWebUiOnly && h('span', {
                    className: 'dsh-it-history-webui',
                    'data-testid': 'status-origin-webui',
                  }, `${statusActionPrefix}页面`),
                ),
                h('div', null, d.reply),
              ),
              evidenceText && h(React.Fragment, null,
                h('div', { className: 'dsh-it-quote-head' },
                  h('span', { className: 'dsh-it-completed-box-label' }, '📄 验收记录'),
                  !d.reply && showStatusInCompletedBox && canJumpStatus && h('button', {
                    type: 'button',
                    className: 'dsh-it-jump-link',
                    'data-testid': 'btn-jump-status',
                    title: formatAnchorTooltip(statusAnchorObj, statusSessionId),
                    onClick: () => jumpToAnchor(statusAnchorObj, {
                      nodeId: d.id,
                      fallbackSessionId: statusSessionId,
                      createdAt: d.statusChangedAt,
                      role: statusAnchorObj?.role || 'tool',
                    }),
                  }, statusJumpBadge),
                ),
                h('div', { className: 'dsh-it-completed-evidence' }, evidenceText),
              ),
            ),

            liminalInfo && h('div', {
              className: 'dsh-it-liminal-banner',
              'data-testid': 'node-liminal-banner',
            },
              h('span', { style: { fontWeight: 700, color: 'var(--it-text-primary)' } },
                liminalInfo.crossDirection ? '⊹ 跨方向拉扯：' : '⊹ 暂未归类',
              ),
              liminalInfo.directions.length > 0
                ? h(React.Fragment, null,
                    ...liminalInfo.directions.map((dir, idx) => h(React.Fragment, { key: dir.id },
                      idx > 0 && h('span', { style: { opacity: 0.55 } }, '↔'),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-causal-chip',
                        style: { padding: '1px 7px', fontSize: '11px' },
                        onClick: () => {
                          setSelectedId(dir.id)
                          if (layout.positions[dir.id]) focusNodeById(dir.id, true)
                        },
                      }, dir.title),
                    )),
                  )
                : h('span', null, '直挂顶层意图，可随演化归入方向或长成新方向'),
            ),

            acceptedReferences.length > 0 && h('div', {
              className: 'dsh-it-accepted-refs',
              'data-testid': 'accepted-ref-chips',
            },
              h('span', { className: 'dsh-it-accepted-refs-label' }, `锚定底座（${acceptedReferences.length}）`),
              h('div', { className: 'dsh-it-accepted-ref-list' },
                ...acceptedReferences.map(({ node: refNode, note }) => {
                  const refTip = [note, refNode.reply || refNode.summary || '', formatEvidenceList(refNode)].filter(Boolean).join(' · ')
                  return h('button', {
                    key: `accref-${refNode.id}`,
                    type: 'button',
                    className: 'dsh-it-accepted-ref-chip',
                    'data-testid': `accepted-ref-chip-${refNode.id}`,
                    title: refTip || `查看已完成节点「${refNode.title}」`,
                    onClick: () => {
                      setSelectedId(refNode.id)
                      if (layout.positions[refNode.id]) {
                        focusNodeById(refNode.id, true)
                      }
                    },
                  },
                    `📎 ${refNode.title}`,
                    note && h('span', { className: 'dsh-it-chip-note' }, `· ${note}`),
                  )
                }),
              ),
            ),

            (upstream.length > 0 || downstream.length > 0 || relatedPeers.length > 0 || standaloneCrossRefs.length > 0) && h('div', { className: 'dsh-it-causal-section' },
              (downstream.length > 0 || standaloneCrossRefs.length > 0) && h('div', { className: 'dsh-it-causal-head' },
                h('span', null, `关联与子项（${upstream.length + downstream.length + relatedPeers.length + standaloneCrossRefs.length}）`),
                hiddenDownstreamCount > 0 && h('button', {
                  type: 'button',
                  className: 'dsh-it-summary-toggle',
                  onClick: () => setChildrenExpandedId(d.id),
                }, `展开全部 +${hiddenDownstreamCount}`),
                showAllChildren && downstream.length > 6 && h('button', {
                  type: 'button',
                  className: 'dsh-it-summary-toggle',
                  onClick: () => setChildrenExpandedId(null),
                }, '收起'),
              ),
              h('div', { className: 'dsh-it-causal' },
                ...upstream.map(({ edge, item, isCrossDepPrereq }) => {
                  const cm = edge.isCrossWorkspace ? edge.crossMeta : null
                  const dotStatus = isCrossDepPrereq && cm?.toStatus
                    ? cm.toStatus
                    : (edge.isCrossWorkspace && edge.satisfied
                        ? 'accepted'
                        : (item.kind === 'open' ? 'open' : (layout.visualStatus[item.data.id] || item.data.status)))
                  const dotColor = STATUS_META[dotStatus]?.color || '#94a3b8'
                  const labelTitle = isCrossDepPrereq && cm
                    ? (cm.toTitle || cm.toNodeId || item.data.title)
                    : item.data.title
                  const wsPrefix = isCrossDepPrereq && cm?.toWorkspaceName ? `${cm.toWorkspaceName} · ` : ''
                  const tip = isCrossDepPrereq && cm
                    ? `${cm.toWorkspaceName} (${cm.toWorkspace}) · ${cm.toNodeId}${cm.toTitle && cm.toTitle !== cm.toNodeId ? ` · ${cm.toTitle}` : ''}${edge.satisfied ? '（已满足）' : '（等待前置完工）'}`
                    : undefined
                  return h('button', {
                    key: `u-${edge.id}`,
                    type: 'button',
                    className: 'dsh-it-causal-chip',
                    title: tip,
                    onClick: () => {
                      if (isCrossDepPrereq && cm) {
                        navigateToCrossNode(cm.toWorkspace, cm.toNodeId, item.data.id)
                        return
                      }
                      setSelectedId(item.data.id)
                      if (layout.positions[item.data.id]) focusNodeById(item.data.id, true)
                    },
                  },
                    h('i', { className: 'dsh-it-causal-dot', style: { background: dotColor } }),
                    `↑ ${edge.kind === 'dep' ? '前置' : '上级'}：`,
                    wsPrefix && h('span', { className: 'dsh-it-cross-ws-tag' }, wsPrefix),
                    labelTitle,
                  )
                }),
                ...visibleDownstream.map(({ edge, item, isCrossDepConsumer }) => {
                  const cm = edge.isCrossWorkspace ? edge.crossMeta : null
                  const dotStatus = isCrossDepConsumer && cm?.fromStatus
                    ? cm.fromStatus
                    : (item.kind === 'open' ? 'open' : (layout.visualStatus[item.data.id] || item.data.status))
                  const dotColor = STATUS_META[dotStatus]?.color || '#94a3b8'
                  const labelTitle = isCrossDepConsumer && cm
                    ? (cm.fromTitle || cm.fromNodeId || item.data.title)
                    : item.data.title
                  const wsPrefix = isCrossDepConsumer && cm?.fromWorkspaceName ? `${cm.fromWorkspaceName} · ` : ''
                  const tip = isCrossDepConsumer && cm
                    ? `${cm.fromWorkspaceName} (${cm.fromWorkspace}) · ${cm.fromNodeId}${cm.fromTitle && cm.fromTitle !== cm.fromNodeId ? ` · ${cm.fromTitle}` : ''}`
                    : undefined
                  return h('button', {
                    key: `d-${edge.id}`,
                    type: 'button',
                    className: 'dsh-it-causal-chip',
                    title: tip,
                    onClick: () => {
                      if (isCrossDepConsumer && cm) {
                        navigateToCrossNode(cm.fromWorkspace, cm.fromNodeId, item.data.id)
                        return
                      }
                      setSelectedId(item.data.id)
                      if (layout.positions[item.data.id]) focusNodeById(item.data.id, true)
                    },
                  },
                    h('i', { className: 'dsh-it-causal-dot', style: { background: dotColor } }),
                    edge.kind === 'dep' ? '→ 下游：' : (item.kind === 'open' ? '☁ ' : ''),
                    wsPrefix && h('span', { className: 'dsh-it-cross-ws-tag' }, wsPrefix),
                    labelTitle,
                  )
                }),
                ...relatedPeers.map(({ edge, item }) => {
                  const cm = edge.isCrossWorkspace ? edge.crossMeta : null
                  const isToSide = edge.from === d.id
                  const peerWs = cm ? (isToSide ? cm.toWorkspace : cm.fromWorkspace) : ''
                  const peerWsName = cm ? (isToSide ? cm.toWorkspaceName : cm.fromWorkspaceName) : ''
                  const peerNodeId = cm ? (isToSide ? cm.toNodeId : cm.fromNodeId) : ''
                  const peerTitle = cm ? (isToSide ? cm.toTitle : cm.fromTitle) : item.data.title
                  const peerStatus = cm ? (isToSide ? cm.toStatus : cm.fromStatus) : ''
                  const dotColor = STATUS_META[peerStatus || (item.kind === 'open' ? 'open' : (layout.visualStatus[item.data.id] || item.data.status))]?.color || '#94a3b8'
                  const peerNote = edge.note || (d.relationNotes && d.relationNotes[item.data.id]) || (item.data.relationNotes && item.data.relationNotes[d.id]) || ''
                  const tip = cm
                    ? `${peerWsName} (${peerWs}) · ${peerNodeId}${peerTitle && peerTitle !== peerNodeId ? ` · ${peerTitle}` : ''}`
                    : (peerNote ? `${peerTitle || item.data.title} · ${peerNote}` : undefined)
                  return h('button', {
                    key: `r-${edge.id}`,
                    type: 'button',
                    className: 'dsh-it-causal-chip',
                    title: tip,
                    onClick: () => {
                      if (cm && peerWs && peerNodeId) {
                        navigateToCrossNode(peerWs, peerNodeId, item.data.id)
                        return
                      }
                      setSelectedId(item.data.id)
                      if (layout.positions[item.data.id]) focusNodeById(item.data.id, true)
                    },
                  },
                    h('i', { className: 'dsh-it-causal-dot', style: { background: dotColor } }),
                    '↔ ',
                    peerWsName && h('span', { className: 'dsh-it-cross-ws-tag' }, `${peerWsName} · `),
                    peerTitle || item.data.title,
                    peerNote && h('span', { className: 'dsh-it-chip-note' }, `· ${peerNote}`),
                  )
                }),
                ...standaloneCrossRefs.map(({ kind, ref, info }) => {
                  const dotColor = kind === 'dep' ? '#d97706' : '#7e70b6'
                  return h('button', {
                    key: `xref-${kind}-${ref.raw}`,
                    type: 'button',
                    className: 'dsh-it-causal-chip',
                    'data-testid': `cross-ref-chip-${ref.nodeId}`,
                    title: `${info.tooltip}（点击切换查看）`,
                    onClick: () => navigateToCrossNode(ref.workspace, ref.nodeId),
                  },
                    h('i', { className: 'dsh-it-causal-dot', style: { background: dotColor } }),
                    kind === 'dep' ? '↑ 前置：' : '↔ ',
                    info.workspaceName && h('span', { className: 'dsh-it-cross-ws-tag' }, `${info.workspaceName} · `),
                    `${info.title} ↗`,
                  )
                }),
              ),
            ),

            // Contextual user actions
            isOpen
              ? h('div', { className: 'dsh-it-actions' },
                  h('div', { className: 'dsh-it-btn-row' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn secondary-solid',
                      disabled: busy || d.source?.endsWith('-open'),
                      title: d.source?.endsWith('-open') ? '来自磁盘扫描的只读开放文件' : '转为待办意图节点',
                      onClick: () => handlePromoteOpen(d),
                    }, '＋ 转为待办节点'),
                  ),
                  nodes.length > 0 && h('label', { className: 'dsh-it-field', style: { marginTop: '4px' } },
                    h('span', null, '挂靠到节点旁'),
                    h('select', {
                      className: 'dsh-it-select',
                      disabled: busy,
                      'data-testid': 'select-anchor-open',
                      value: d.anchorNodeId || '',
                      onChange: (e) => {
                        const nextAnchor = e.target.value || null
                        void runStructureMutate(
                          { action: 'anchor_open', openId: d.id, anchorNodeId: nextAnchor },
                          nextAnchor ? '✦ 已将灵感挂靠到节点旁' : '☁ 已解绑为独立灵感',
                        )
                      },
                    },
                      h('option', { value: '' }, '（独立飘浮）'),
                      ...nodes.map(n => h('option', { key: n.id, value: n.id }, `${n.title}`)),
                    ),
                  ),
                )
              : h(React.Fragment, null,
                  d.status !== 'accepted' && h('div', { className: 'dsh-it-btn-row' },
                    d.status !== 'needs_decision' && d.kind !== 'intent' && h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn secondary-solid',
                      disabled: busy,
                      'data-testid': 'btn-finish-node',
                      onClick: () => handleQuickFinish(d),
                    }, '✓ 标记完工'),
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn danger-ghost',
                      style: { flex: (d.status === 'needs_decision' || d.kind === 'intent') ? 1 : '0 0 auto', padding: '7px 12px' },
                      disabled: busy,
                      'data-testid': 'btn-archive-node',
                      onClick: () => setArchiveConfirmId(prev => (prev === d.id ? null : d.id)),
                    }, '归档'),
                  ),

                  archiveConfirmId === d.id && h('div', {
                    className: 'dsh-it-inline-confirm',
                    'data-testid': 'archive-confirm-panel',
                  },
                    h('span', null, `归档「${d.title}」将从主画布移除（保留历史记录）：`),
                    h('div', { className: 'dsh-it-btn-row' },
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn',
                        style: { color: '#dc2626', borderColor: 'rgba(220,38,38,0.35)' },
                        disabled: busy,
                        'data-testid': 'btn-confirm-archive-cancelled',
                        onClick: () => handleArchiveNode(d, 'cancelled'),
                      }, '取消此项'),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn',
                        disabled: busy,
                        'data-testid': 'btn-confirm-archive-failed',
                        onClick: () => handleArchiveNode(d, 'failed'),
                      }, '标记失败'),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn soft-ghost',
                        style: { flex: 'none' },
                        disabled: busy,
                        onClick: () => setArchiveConfirmId(null),
                      }, '返回'),
                    ),
                  ),

                  latestInsp && h('div', {
                    className: 'dsh-it-cat-report',
                    'data-testid': 'cat-report',
                    'data-inspection-status': latestInsp.status || 'pending',
                  },
                    h('strong', null,
                      latestInsp.status === 'failed'
                        ? `⚠ 核查任务（${formatInspectionStatus(latestInsp.status)}）：`
                        : `🐾 督察猫核查（${formatInspectionStatus(latestInsp.status)}）：`,
                    ),
                    latestInsp.summary || (latestInsp.status === 'pending' ? '独立只读会话正在核查…' : ''),
                    latestInsp.inspectorSessionId && h('div', {
                      style: { marginTop: '5px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' },
                    },
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-causal-chip',
                        'data-testid': 'btn-open-inspector-session',
                        onClick: () => jumpToSession(latestInsp.inspectorSessionId, d.id),
                      }, `打开核查会话 ${shortSessionLabel(latestInsp.inspectorSessionId)} ↗`),
                      latestInsp.status === 'pending' && h('button', {
                        type: 'button',
                        className: 'dsh-it-causal-chip',
                        onClick: () => (isGlobalMode ? loadGlobalFederation({ silent: false }) : loadSnapshot(workspacePath)),
                      }, '↻ 刷新状态'),
                    ),
                    latestInsp.reportPath && h('div', {
                      style: { marginTop: '4px', fontFamily: 'var(--it-font-mono)', fontSize: '10px', opacity: 0.8 },
                    }, `${latestInsp.status === 'completed' ? '报告' : '报告路径'}：${latestInsp.reportPath}`),
                  ),

                  h('div', { className: 'dsh-it-btn-row' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn cat-btn',
                      disabled: busy,
                      'data-testid': 'btn-dispatch-cat',
                      onClick: () => handleDispatchCat(d),
                    }, h(Glyph, { name: 'pawMini', size: 13 }), ' 派督察猫核查'),
                    d.status !== 'needs_decision' && d.status !== 'accepted' && h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn',
                      style: { flex: '0 0 auto', padding: '7px 10px' },
                      'data-testid': 'btn-ask-decision',
                      disabled: busy,
                      title: '给这个节点记一个待决问题，留到之后拍板',
                      onClick: () => openAskDecisionForm(d),
                    }, '记待拍板'),
                  ),

                  askDecisionTargetId === d.id && d.status !== 'needs_decision' && h('div', {
                    className: 'dsh-it-ask-decision-box',
                    'data-testid': 'ask-decision-panel',
                  },
                    h('div', { className: 'dsh-it-ask-decision-title' }, '🟠 记录待拍板问题'),
                    h('input', {
                      type: 'text',
                      className: 'dsh-it-ask-decision-input',
                      'data-testid': 'ask-decision-question-input',
                      placeholder: '一句话写清待决问题或分歧…',
                      value: askDecisionQuestion,
                      onChange: (e) => setAskDecisionQuestion(e.target.value),
                    }),
                    h('textarea', {
                      className: 'dsh-it-ask-decision-textarea',
                      'data-testid': 'ask-decision-options-input',
                      placeholder: '可选：每行写 1 个备选方案（最多 3 个）',
                      value: askDecisionOptionsText,
                      onChange: (e) => setAskDecisionOptionsText(e.target.value),
                    }),
                    h('div', { className: 'dsh-it-btn-row' },
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn primary',
                        'data-testid': 'btn-confirm-ask-decision',
                        disabled: busy || !askDecisionQuestion.trim(),
                        onClick: () => handleConfirmAskDecision(d),
                      }, '确认标记'),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn',
                        'data-testid': 'btn-cancel-ask-decision',
                        disabled: busy,
                        onClick: handleCancelAskDecision,
                      }, '取消'),
                    ),
                  ),

                  // Lightweight Structure & Relation Editor
                  h('details', { className: 'dsh-it-struct-edit', 'data-testid': 'intent-tree-structure-editor' },
                    h('summary', null,
                      h('span', null, '✎ 整理结构与关系'),
                      h('span', { style: { fontSize: '10px', fontWeight: 500, color: 'var(--it-text-muted)' } }, '标题 / 状态 / 归属 / 依赖 / 合并'),
                    ),
                    h('div', { className: 'dsh-it-struct-body' },
                      h('label', { className: 'dsh-it-field' },
                        h('span', null, '标题'),
                        h('input', {
                          type: 'text',
                          className: 'dsh-it-input',
                          'data-testid': 'edit-node-title',
                          value: editTitle,
                          onChange: e => setEditTitle(e.target.value),
                        }),
                      ),
                      h('label', { className: 'dsh-it-field' },
                        h('span', null, '说明'),
                        h('textarea', {
                          className: 'dsh-it-textarea',
                          rows: 2,
                          'data-testid': 'edit-node-summary',
                          value: editSummary,
                          onChange: e => setEditSummary(e.target.value),
                        }),
                      ),
                      h('label', { className: 'dsh-it-field' },
                        h('span', null, '节点性质'),
                        h('select', {
                          className: 'dsh-it-select',
                          'data-testid': 'edit-node-kind',
                          value: editKind,
                          onChange: e => setEditKind(e.target.value),
                        },
                          h('option', { value: 'task' }, '落地任务'),
                          h('option', { value: 'intent' }, '架构意图（常驻层）'),
                          h('option', { value: 'decision' }, '纯拍板门'),
                        ),
                      ),
                      d.status !== 'accepted' && editKind !== 'intent' && h('label', { className: 'dsh-it-field' },
                        h('span', null, '状态'),
                        h('select', {
                          className: 'dsh-it-select',
                          'data-testid': 'edit-node-status',
                          value: editStatus || d.status,
                          onChange: e => setEditStatus(e.target.value),
                        },
                          h('option', { value: 'debt' }, '待点亮'),
                          h('option', { value: 'running' }, '施工中'),
                          h('option', { value: 'correction' }, '事实更正'),
                          h('option', { value: 'blocked' }, '阻塞等前置'),
                          d.status === 'needs_decision' && h('option', { value: 'needs_decision' }, '待拍板'),
                        ),
                      ),
                      h('label', { className: 'dsh-it-field' },
                        h('span', null, '上级节点'),
                        h('select', {
                          className: 'dsh-it-select',
                          'data-testid': 'edit-node-parent',
                          value: editParentId,
                          onChange: e => setEditParentId(e.target.value),
                        },
                          h('option', { value: '' }, '（设为顶层根）'),
                          ...validParentOptions.map(n => h('option', { key: n.id, value: n.id }, `${n.title}`)),
                        ),
                      ),
                      h('button', {
                        type: 'button',
                        className: 'dsh-it-act-btn secondary-solid',
                        disabled: busy || !editTitle.trim(),
                        'data-testid': 'btn-save-node-structure',
                        onClick: () => {
                          const currentKind = d.kind === 'intent' ? 'intent' : (d.kind === 'decision' || d.decisionOnly ? 'decision' : 'task')
                          void runStructureMutate(
                            {
                              action: 'update',
                              id: d.id,
                              expectedEpoch: d.epoch,
                              title: editTitle.trim(),
                              summary: editSummary.trim(),
                              parentId: editParentId || null,
                              ...(editKind !== currentKind ? { kind: editKind } : {}),
                              ...(editKind !== 'intent' && editStatus && editStatus !== d.status && editStatus !== 'needs_decision'
                                ? { status: editStatus }
                                : {}),
                            },
                            '✓ 已保存修改',
                          )
                        },
                      }, '保存修改'),

                      h('div', { className: 'dsh-it-struct-divider' }),

                      // dependsOn quick add/remove
                      h('div', { className: 'dsh-it-field' },
                        h('span', null, '前置依赖（完成后自动解锁）'),
                        currentDeps.length > 0 && h('div', { className: 'dsh-it-rel-tags' },
                          ...currentDeps.map(depId => {
                            const info = formatCrossRefLabel(depId, {
                              workspacesList: workspaces,
                              itemMap,
                              rawNodeLookup: crossRefLookup,
                              currentWorkspace: currentNodeWs,
                            })
                            return h('span', { key: depId, className: 'dsh-it-rel-tag is-dep', title: info.tooltip || depId },
                              info.label || depId,
                              h('button', {
                                type: 'button',
                                className: 'dsh-it-rel-tag-rm',
                                disabled: busy,
                                title: '移除此依赖',
                                onClick: () => void runStructureMutate(
                                  {
                                    action: 'update',
                                    id: d.id,
                                    expectedEpoch: d.epoch,
                                    dependsOn: currentDeps.filter(x => x !== depId),
                                  },
                                  '已移除前置依赖',
                                ),
                              }, '×'),
                            )
                          }),
                        ),
                        addableDeps.length > 0 && h('select', {
                          className: 'dsh-it-select',
                          disabled: busy,
                          'data-testid': 'select-add-dep',
                          value: '',
                          onChange: (e) => {
                            const picked = e.target.value
                            if (!picked) return
                            void runStructureMutate(
                              {
                                action: 'update',
                                id: d.id,
                                expectedEpoch: d.epoch,
                                dependsOn: [...currentDeps, picked],
                              },
                              '已添加前置依赖',
                            )
                          },
                        },
                          h('option', { value: '' }, '＋ 添加前置依赖…'),
                          ...addableDeps.map(n => {
                            const wsPrefix = isGlobalMode && n.workspacePath && n.workspacePath !== currentNodeWs
                              ? `[${n.workspaceName || resolveWorkspaceDisplayName(n.workspacePath, workspaces)}] `
                              : ''
                            return h('option', { key: n.id, value: n.id }, `${wsPrefix}${n.title}`)
                          }),
                        ),
                      ),

                      // relatesTo quick add/remove (with optional short note)
                      h('div', { className: 'dsh-it-field' },
                        h('span', null, '跨树关联 / 张力'),
                        currentRels.length > 0 && h('div', { className: 'dsh-it-rel-tags' },
                          ...currentRels.map(relId => {
                            const info = formatCrossRefLabel(relId, {
                              workspacesList: workspaces,
                              itemMap,
                              rawNodeLookup: crossRefLookup,
                              currentWorkspace: currentNodeWs,
                            })
                            const note = d.relationNotes?.[relId] || ''
                            return h('span', { key: relId, className: 'dsh-it-rel-tag is-rel', title: [info.tooltip || relId, note].filter(Boolean).join(' · ') },
                              note ? `${info.label || relId}（${note}）` : (info.label || relId),
                              h('button', {
                                type: 'button',
                                className: 'dsh-it-rel-tag-rm',
                                disabled: busy,
                                title: '移除此关联',
                                onClick: () => void runStructureMutate(
                                  {
                                    action: 'update',
                                    id: d.id,
                                    expectedEpoch: d.epoch,
                                    relatesTo: currentRels.filter(x => x !== relId),
                                  },
                                  '已移除关联',
                                ),
                              }, '×'),
                            )
                          }),
                        ),
                        addableRels.length > 0 && h('input', {
                          type: 'text',
                          className: 'dsh-it-input',
                          'data-testid': 'input-relates-note',
                          placeholder: '可选短注（如：安全↔效率边界，留空直接加）',
                          maxLength: 60,
                          value: newRelNote,
                          onChange: e => setNewRelNote(e.target.value),
                        }),
                        addableRels.length > 0 && h('select', {
                          className: 'dsh-it-select',
                          disabled: busy,
                          'data-testid': 'select-add-relates',
                          value: '',
                          onChange: (e) => {
                            const picked = e.target.value
                            if (!picked) return
                            const trimmedNote = newRelNote.trim()
                            void runStructureMutate(
                              {
                                action: 'update',
                                id: d.id,
                                expectedEpoch: d.epoch,
                                relatesTo: [...currentRels, picked],
                                ...(trimmedNote ? { relationNotes: { [picked]: trimmedNote } } : {}),
                              },
                              '已建立跨树关联',
                            )
                            setNewRelNote('')
                          },
                        },
                          h('option', { value: '' }, '＋ 添加关联…'),
                          ...addableRels.map(n => {
                            const wsPrefix = isGlobalMode && n.workspacePath && n.workspacePath !== currentNodeWs
                              ? `[${n.workspaceName || resolveWorkspaceDisplayName(n.workspacePath, workspaces)}] `
                              : ''
                            return h('option', { key: n.id, value: n.id }, `${wsPrefix}${n.title}`)
                          }),
                        ),
                      ),

                      h('div', { className: 'dsh-it-struct-divider' }),

                      // Wrap (lift into parent intent)
                      h('div', { className: 'dsh-it-field' },
                        h('span', null, '归拢到新上级主题'),
                        h('input', {
                          type: 'text',
                          className: 'dsh-it-input',
                          'data-testid': 'input-wrap-title',
                          placeholder: '输入新的上级主题标题…',
                          value: wrapTitle,
                          onChange: e => setWrapTitle(e.target.value),
                        }),
                        nodes.length > 8 && h('input', {
                          type: 'text',
                          className: 'dsh-it-input',
                          placeholder: '筛选要归拢的节点…',
                          value: wrapSearch,
                          onChange: e => setWrapSearch(e.target.value),
                        }),
                        h('div', { className: 'dsh-it-wrap-peers', style: { maxHeight: '112px', overflowY: 'auto' } },
                          ...filteredWrapNodes.map(n => {
                            const checked = wrapChildIds.includes(n.id)
                            return h('label', { key: n.id, className: 'dsh-it-wrap-peer' },
                              h('input', {
                                type: 'checkbox',
                                checked,
                                onChange: (e) => {
                                  setWrapChildIds(prev => (
                                    e.target.checked
                                      ? (prev.includes(n.id) ? prev : [...prev, n.id])
                                      : prev.filter(id => id !== n.id)
                                  ))
                                },
                              }),
                              n.title,
                            )
                          }),
                        ),
                        h('label', { className: 'dsh-it-wrap-peer', style: { marginTop: '2px' } },
                          h('input', {
                            type: 'checkbox',
                            checked: wrapAsIntent,
                            onChange: e => setWrapAsIntent(e.target.checked),
                          }),
                          '作为架构方向（常驻层）',
                        ),
                        h('button', {
                          type: 'button',
                          className: 'dsh-it-act-btn',
                          disabled: busy || !wrapTitle.trim() || wrapChildIds.length === 0,
                          'data-testid': 'btn-wrap-nodes',
                          onClick: async () => {
                            const res = await runStructureMutate(
                              {
                                action: 'wrap',
                                title: wrapTitle.trim(),
                                childIds: wrapChildIds,
                                parentId: d.parentId || null,
                                ...(wrapAsIntent ? { kind: 'intent' } : {}),
                              },
                              `↑ 已归拢为「${wrapTitle.trim()}」`,
                            )
                            if (res?.result?.nodeId) {
                              setWrapTitle('')
                              setWrapAsIntent(false)
                              setSelectedId(res.result.nodeId)
                            }
                          },
                        }, `↑ 归拢（已选 ${wrapChildIds.length} 项）`),
                      ),

                      // Merge into target node
                      mergeCandidates.length > 0 && h(React.Fragment, null,
                        h('div', { className: 'dsh-it-struct-divider' }),
                        h('div', { className: 'dsh-it-field' },
                          h('span', null, '合并到其他节点（保留全部原话与子项）'),
                          h('div', { className: 'dsh-it-btn-row' },
                            h('select', {
                              className: 'dsh-it-select',
                              style: { flex: 1 },
                              value: mergeTargetId,
                              onChange: e => setMergeTargetId(e.target.value),
                            },
                              h('option', { value: '' }, '选择目标节点…'),
                              ...mergeCandidates.map(n => h('option', { key: n.id, value: n.id }, `${n.title}`)),
                            ),
                            h('button', {
                              type: 'button',
                              className: 'dsh-it-act-btn',
                              style: { flex: 'none', minWidth: '64px' },
                              disabled: busy || !mergeTargetId,
                              'data-testid': 'btn-merge-node',
                              onClick: async () => {
                                const res = await runStructureMutate(
                                  { action: 'merge', sourceId: d.id, targetId: mergeTargetId },
                                  '⇄ 已合并节点',
                                )
                                if (res?.result?.targetId) {
                                  setSelectedId(res.result.targetId)
                                }
                              },
                            }, '合并'),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),

            // User-Useful Status History Timeline (surfaced out of technical details!)
            statusHistoryList.length > 0 && h('details', {
              className: 'dsh-it-backstage',
              'data-testid': 'node-status-history',
            },
              h('summary', null, `▸ 变更记录（${statusHistoryList.length}）`),
              h('div', { className: 'dsh-it-backstage-body' },
                h('div', { className: 'dsh-it-history-box' },
                  ...statusHistoryList.map((entry, idx) => {
                    const hAnchor = entry.anchor || null
                    const hSessionId = hAnchor?.sessionId || (isClientDispatchableSessionId(entry.actor) ? entry.actor : null)
                    const canJumpH = isClientDispatchableSessionId(hSessionId)
                    const isWebUi = !canJumpH && (entry.actorRole === 'user' || entry.actor === 'boss' || entry.actor === 'user')
                    return h('div', {
                      key: `${entry.action}-${entry.timestamp || idx}`,
                      className: 'dsh-it-history-row',
                      'data-testid': `status-history-row-${idx}`,
                    },
                      h('div', { className: 'dsh-it-history-left' },
                        h('span', { className: 'dsh-it-history-time' }, formatShortTimestamp(entry.timestamp)),
                        h('span', {
                          className: 'dsh-it-history-desc',
                          title: entry.note ? `${formatHistoryEntryDesc(entry)} · ${entry.note}` : formatHistoryEntryDesc(entry),
                        }, formatHistoryEntryDesc(entry)),
                      ),
                      canJumpH
                        ? h('button', {
                            type: 'button',
                            className: 'dsh-it-jump-link',
                            'data-testid': `btn-jump-history-${idx}`,
                            title: formatAnchorTooltip(hAnchor, hSessionId),
                            onClick: () => jumpToAnchor(hAnchor, {
                              nodeId: d.id,
                              fallbackSessionId: hSessionId,
                              createdAt: entry.timestamp,
                              role: hAnchor?.role || 'tool',
                            }),
                          }, formatAnchorJumpLabel(hAnchor, { fallbackLabel: '定位', originSessionId }))
                        : (isWebUi && h('span', { className: 'dsh-it-history-webui' }, '页面操作')),
                    )
                  }),
                ),
              ),
            ),

            // Minimal Technical Info Folded Section (zero agent-only forms)
            h('details', { className: 'dsh-it-backstage', 'data-testid': 'intent-tree-backstage' },
              h('summary', null, '▸ 技术信息'),
              h('div', { className: 'dsh-it-backstage-body' },
                h('div', { className: 'dsh-it-backstage-grid' },
                  `ID：${d.id}`, h('br'),
                  !isOpen && `版本：rev ${snapshot?.revision ?? 0} · epoch ${d.epoch ?? 1}`, !isOpen && h('br'),
                  originSessionId && h(React.Fragment, null,
                    '来源会话：',
                    canJumpOrigin
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-it-inline-link',
                          'data-testid': 'btn-jump-backstage-origin',
                          title: formatAnchorTooltip(originAnchorObj, originSessionId),
                          onClick: () => jumpToAnchor(originAnchorObj, {
                            nodeId: d.id,
                            fallbackSessionId: originSessionId,
                            createdAt: d.createdAt,
                            role: originAnchorObj?.role || 'tool',
                          }),
                        }, originAnchorObj?.turn ? `${originSessionId} (T${originAnchorObj.turn}) ↗` : `${originSessionId} ↗`)
                      : originSessionId,
                    h('br'),
                  ),
                  !isOpen && d.handoffPath && h(React.Fragment, null,
                    '交接文档：',
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-inline-link',
                      onClick: () => openOrCopyDocPath(d.handoffPath),
                    }, d.handoffPath),
                    h('br'),
                  ),
                  isOpen && d.path && `文件路径：${d.path}`, isOpen && d.path && h('br'),
                  !isOpen && d.guildTicketId && `关联公会票：${d.guildTicketId}`, !isOpen && d.guildTicketId && h('br'),
                  `存储位置：${snapshot?.storagePath || '.intent-tree'}/${snapshot?.eventsFile || 'ledger.events.jsonl'}`,
                ),
              ),
            ),
          ),
        )
      }

      /* ---- Create Node / Add Open / Record Handoff Modal ---- */
      const [formTitle, setFormTitle] = useState('')
      const [formSummary, setFormSummary] = useState('')
      const [formQuote, setFormQuote] = useState('')
      const [formDecisionQuestion, setFormDecisionQuestion] = useState('')
      const [formParent, setFormParent] = useState('')
      const [formDeps, setFormDeps] = useState([])
      const [formKind, setFormKind] = useState('task')
      const [formStatus, setFormStatus] = useState('debt')
      const [formPath, setFormPath] = useState('')
      const [ruleFormScope, setRuleFormScope] = useState('roots')
      const [ruleFormFold, setRuleFormFold] = useState(true)
      const [ruleFormAllStatuses, setRuleFormAllStatuses] = useState(['accepted'])
      const [ruleFormKeyword, setRuleFormKeyword] = useState('')
      const [ruleFormDormantDays, setRuleFormDormantDays] = useState('')
      const [ruleFormMinRefCount, setRuleFormMinRefCount] = useState('')

      const openComposer = (mode, targetWsOverride = null) => {
        const resolvedTargetWs = targetWsOverride || (
          isGlobalMode
            ? (selectedEntry?.data?.workspacePath || GLOBAL_WORKSPACE_ID)
            : (snapshot?.workspacePath || workspacePath)
        )
        if (resolvedTargetWs === GLOBAL_WORKSPACE_ID && globalFallbackMode && (mode === 'create' || mode === 'open')) {
          showToast('全局意图账本将在下次重启服务后启用写入，当前可正常编辑各工作区节点')
          return
        }
        setComposerTargetWs(resolvedTargetWs)
        setFormTitle('')
        setFormSummary('')
        setFormQuote('')
        setFormDecisionQuestion('')
        const defaultParent = selectedEntry?.kind === 'node' && (!isGlobalMode || selectedEntry.data.workspacePath === resolvedTargetWs)
          ? selectedEntry.data.id
          : (isGlobalMode ? '' : (nodes[0]?.id || ''))
        setFormParent(defaultParent)
        setFormDeps([])
        setFormKind('task')
        setFormStatus('debt')
        setFormPath(selectedEntry?.kind === 'node' ? (selectedEntry.data.handoffPath || '') : '')
        if (mode === 'rule_root') {
          setRuleFormScope('roots')
          setRuleFormFold(true)
          setRuleFormAllStatuses(['accepted'])
          setRuleFormKeyword('')
          setRuleFormDormantDays('')
          setRuleFormMinRefCount('')
        }
        setMoreMenuOpen(false)
        setComposerMode(mode)
      }

      const handleDeleteRuleRoot = async (rule) => {
        if (!rule || !rule.id) return
        if (localCustomRules.some(r => r.id === rule.id)) {
          const next = localCustomRules.filter(r => r.id !== rule.id)
          setLocalCustomRules(next)
          if (wsLocalRulesStorageKey) writeLocalStorageJson(wsLocalRulesStorageKey, next)
          if (selectedId === rule.id) setSelectedId(null)
          showToast(`已移除本地归档规则「${rule.title}」`)
          return
        }
        const res = await runStructureMutate(
          { action: 'rule_root', op: 'delete', ruleId: rule.id },
          rule.builtin ? `已停用内置规则「${rule.title}」` : `已删除归档规则「${rule.title}」`,
        )
        if (res && selectedId === rule.id) setSelectedId(null)
      }

      const submitComposer = async (ev) => {
        ev.preventDefault()
        if (composerMode === 'rule_root') {
          const match = {}
          if (ruleFormScope === 'roots') {
            if (ruleFormAllStatuses.length > 0) match.allStatuses = [...ruleFormAllStatuses]
          } else {
            if (ruleFormAllStatuses.length > 0) match.statuses = [...ruleFormAllStatuses]
          }
          if (ruleFormKeyword.trim()) match.titleContains = ruleFormKeyword.trim()
          const daysNum = Number(ruleFormDormantDays)
          if (Number.isFinite(daysNum) && daysNum > 0) match.dormantDays = daysNum
          const refNum = Number(ruleFormMinRefCount)
          if (Number.isFinite(refNum) && refNum > 0) match.minRefCount = Math.floor(refNum)
          if (Object.keys(match).length === 0) {
            showToast('请至少填写一项规则条件（状态 / 关键词 / 沉睡天数 / 引用数）')
            return
          }
          const payload = {
            action: 'rule_root',
            op: 'upsert',
            title: formTitle.trim(),
            description: formSummary.trim(),
            scope: ruleFormScope,
            foldFromMain: ruleFormScope === 'roots' ? Boolean(ruleFormFold) : false,
            match,
          }
          const ws = snapshot?.workspacePath || workspacePath
          setBusy(true)
          setErrorBanner(null)
          try {
            const res = await apiMutate({
              workspace: ws,
              expectedRevision: snapshot?.revision,
              ...(isClientDispatchableSessionId(boundSessionId) ? { activeSessionId: boundSessionId } : {}),
              ...payload,
            })
            if (res?.snapshot) {
              setSnapshot(res.snapshot)
              if (typeof res.snapshot.revision === 'number') latestRevisionRef.current = res.snapshot.revision
            }
            setComposerMode(null)
            if (res?.result?.ruleId) setSelectedId(res.result.ruleId)
            showToast(`✦ 已创建画布归档根「${formTitle.trim()}」`)
          } catch (err) {
            const msg = err?.message || String(err)
            if (/Unsupported intent_tree action/i.test(msg)) {
              const localRule = {
                id: `rule:local-${Date.now().toString(36)}`,
                title: formTitle.trim(),
                description: formSummary.trim(),
                builtin: false,
                enabled: true,
                scope: ruleFormScope,
                foldFromMain: ruleFormScope === 'roots' ? Boolean(ruleFormFold) : false,
                icon: ruleFormScope === 'roots' ? 'archive' : 'tag',
                color: ruleFormFold ? '#64748b' : '#0d9488',
                match,
              }
              const next = [...localCustomRules, localRule]
              setLocalCustomRules(next)
              if (wsLocalRulesStorageKey) writeLocalStorageJson(wsLocalRulesStorageKey, next)
              setComposerMode(null)
              setSelectedId(localRule.id)
              showToast(`✦ 已建本地归档根「${localRule.title}」（重启服务端后可写入账本持久化）`)
            } else {
              setErrorBanner(msg)
              showToast(`创建规则根受阻：${msg}`)
            }
          } finally {
            setBusy(false)
          }
          return
        }
        if (composerMode === 'create') {
          const res = await runMutation(
            {
              action: 'create',
              title: formTitle,
              summary: formSummary,
              userQuote: formQuote,
              parentId: formParent || null,
              dependsOn: formDeps,
              kind: formKind,
              status: formKind === 'intent' ? 'running' : formStatus,
              ...(formKind !== 'intent' && formStatus === 'needs_decision' && formDecisionQuestion.trim()
                ? { decisionQuestion: formDecisionQuestion.trim() }
                : {}),
            },
            `＋ 已创建节点「${formTitle}」`,
          )
          if (res?.result?.nodeId) {
            setComposerMode(null)
            setSelectedId(res.result.nodeId)
          }
        } else if (composerMode === 'open') {
          const res = await runMutation(
            {
              action: 'open',
              title: formTitle,
              text: formSummary || formTitle,
              userQuote: formQuote,
              anchorNodeId: formParent || null,
            },
            `☁ 已记录开放灵感「${formTitle}」`,
          )
          if (res?.result?.openId) {
            setComposerMode(null)
            setSelectedId(res.result.openId)
          }
        } else if (composerMode === 'handoff' && selectedEntry?.kind === 'node') {
          const res = await runMutation(
            {
              action: 'handoff',
              id: selectedEntry.data.id,
              handoffPath: formPath,
              summary: formSummary,
              expectedEpoch: selectedEntry.data.epoch,
            },
            '📎 已落盘交接路径（未吞源码）',
          )
          if (res) setComposerMode(null)
        } else if (composerMode === 'finish' && selectedEntry?.kind === 'node') {
          const res = await runMutation(
            {
              action: 'finish',
              id: selectedEntry.data.id,
              evidence: formPath,
              reply: formSummary || `老板确认「${selectedEntry.data.title}」验收完工`,
              expectedEpoch: selectedEntry.data.epoch,
            },
            `✓ 「${selectedEntry.data.title}」已凭真实外部证据验收完工！`,
          )
          if (res) {
            setComposerMode(null)
            triggerFx(selectedEntry.data.id, 'unlock')
          }
        }
      }

      const renderComposerModal = () => {
        if (!composerMode) return null
        if (composerMode === 'rule_root') {
          const toggleStatusChip = (st) => {
            setRuleFormAllStatuses(prev => (
              prev.includes(st) ? prev.filter(x => x !== st) : [...prev, st]
            ))
          }
          return h('div', { className: 'dsh-it-modal-backdrop', onClick: () => setComposerMode(null) },
            h('form', { className: 'dsh-it-modal', 'data-testid': 'rule-root-composer-modal', onClick: e => e.stopPropagation(), onSubmit: submitComposer },
              h('div', { className: 'dsh-it-header-row' },
                h('strong', { style: { fontSize: '13px' } }, '📦 新建规则收纳根 / 归档'),
                h('button', { type: 'button', className: 'dsh-it-close', onClick: () => setComposerMode(null) }, '×'),
              ),
              h('div', { className: 'dsh-it-rule-preset-row' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-rule-preset-btn',
                  onClick: () => {
                    setFormTitle('阶段归档')
                    setFormSummary('按关键词收纳已完工的阶段根树')
                    setRuleFormScope('roots')
                    setRuleFormFold(true)
                    setRuleFormAllStatuses(['accepted'])
                    setRuleFormDormantDays('')
                    setRuleFormMinRefCount('')
                  },
                }, '预设：已完工专题归档'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-rule-preset-btn',
                  onClick: () => {
                    setFormTitle('远期待办')
                    setFormSummary('纯待点亮根树统一收纳')
                    setRuleFormScope('roots')
                    setRuleFormFold(true)
                    setRuleFormAllStatuses(['debt'])
                    setRuleFormDormantDays('')
                    setRuleFormMinRefCount('')
                  },
                }, '预设：纯待办收纳'),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-rule-preset-btn',
                  onClick: () => {
                    setFormTitle('专题引用视图')
                    setFormSummary('非互斥跨树节点引用，不隐藏原节点')
                    setRuleFormScope('nodes')
                    setRuleFormFold(false)
                    setRuleFormAllStatuses([])
                    setRuleFormDormantDays('')
                    setRuleFormMinRefCount('')
                  },
                }, '预设：跨树专题视图'),
              ),
              h('label', { className: 'dsh-it-field' },
                h('span', null, '规则根名称（必填）'),
                h('input', {
                  className: 'dsh-it-input',
                  required: true,
                  placeholder: '如：P5 归档 / 节点树专题 / 低优待办',
                  value: formTitle,
                  onChange: e => setFormTitle(e.target.value),
                }),
              ),
              h('label', { className: 'dsh-it-field' },
                h('span', null, '作用域与收纳方式'),
                h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
                  h('select', {
                    className: 'dsh-it-select',
                    value: ruleFormScope,
                    onChange: e => {
                      const sc = e.target.value
                      setRuleFormScope(sc)
                      if (sc === 'nodes') setRuleFormFold(false)
                    },
                  },
                    h('option', { value: 'roots' }, '按整棵语义根匹配（可从主画布收纳）'),
                    h('option', { value: 'nodes' }, '按任意节点匹配（非互斥引用集合）'),
                  ),
                  ruleFormScope === 'roots' && h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', cursor: 'pointer' } },
                    h('input', {
                      type: 'checkbox',
                      checked: ruleFormFold,
                      onChange: e => setRuleFormFold(e.target.checked),
                    }),
                    h('span', null, '在画布中收起为归档根节点'),
                  ),
                ),
              ),
              h('div', { className: 'dsh-it-field' },
                h('span', null, ruleFormScope === 'roots' ? '整棵子树全部属于这些状态（可选，不选则不限状态）' : '节点状态命中其一（可选）'),
                h('div', { className: 'dsh-it-rule-preset-row' },
                  ...['accepted', 'debt', 'running', 'needs_decision', 'blocked'].map(st => h('button', {
                    key: st,
                    type: 'button',
                    className: `dsh-it-rule-preset-btn${ruleFormAllStatuses.includes(st) ? ' active' : ''}`,
                    style: ruleFormAllStatuses.includes(st)
                      ? { borderColor: STATUS_META[st]?.color || '#10b981', fontWeight: 700 }
                      : undefined,
                    onClick: () => toggleStatusChip(st),
                  }, `${ruleFormAllStatuses.includes(st) ? '✓ ' : ''}${STATUS_META[st]?.short || st}`)),
                ),
              ),
              h('label', { className: 'dsh-it-field' },
                h('span', null, '标题/摘要包含关键词（可选）'),
                h('input', {
                  className: 'dsh-it-input',
                  placeholder: '如：节点树 / 物理 / 性能',
                  value: ruleFormKeyword,
                  onChange: e => setRuleFormKeyword(e.target.value),
                }),
              ),
              h('div', { style: { display: 'flex', gap: '8px' } },
                h('label', { className: 'dsh-it-field', style: { flex: 1 } },
                  h('span', null, '沉睡超过 N 天（可选）'),
                  h('input', {
                    className: 'dsh-it-input',
                    type: 'number',
                    min: 1,
                    placeholder: '如：14',
                    value: ruleFormDormantDays,
                    onChange: e => setRuleFormDormantDays(e.target.value),
                  }),
                ),
                h('label', { className: 'dsh-it-field', style: { flex: 1 } },
                  h('span', null, '最少被引用次数（可选）'),
                  h('input', {
                    className: 'dsh-it-input',
                    type: 'number',
                    min: 1,
                    placeholder: '如：1',
                    value: ruleFormMinRefCount,
                    onChange: e => setRuleFormMinRefCount(e.target.value),
                  }),
                ),
              ),
              h('label', { className: 'dsh-it-field' },
                h('span', null, '一句话说明（可选）'),
                h('input', {
                  className: 'dsh-it-input',
                  placeholder: '只存动态引用，绝不修改节点归属与状态',
                  value: formSummary,
                  onChange: e => setFormSummary(e.target.value),
                }),
              ),
              h('div', { className: 'dsh-it-btn-row', style: { marginTop: '4px' } },
                h('button', { type: 'button', className: 'dsh-it-act-btn soft-ghost', onClick: () => setComposerMode(null) }, '取消'),
                h('button', { type: 'submit', className: 'dsh-it-act-btn primary-amber', disabled: busy }, busy ? '保存中…' : '创建规则收纳根'),
              ),
            ),
          )
        }
        const isPathMode = composerMode === 'handoff' || composerMode === 'finish'
        return h('div', { className: 'dsh-it-modal-backdrop', onClick: () => setComposerMode(null) },
          h('form', { className: 'dsh-it-modal', onClick: e => e.stopPropagation(), onSubmit: submitComposer },
            h('div', { className: 'dsh-it-header-row' },
              h('strong', { style: { fontSize: '13px' } },
                composerMode === 'create' ? '＋ 新建意图节点'
                  : composerMode === 'open' ? '☁ 记录开放灵感'
                    : composerMode === 'finish' ? '✓ 标记完工'
                      : '📎 登记交接文档',
              ),
              h('button', { type: 'button', className: 'dsh-it-close', onClick: () => setComposerMode(null) }, '×'),
            ),

            !isPathMode && h('label', { className: 'dsh-it-field' },
              h('span', null, '短标题（2~8字最佳）'),
              h('input', {
                className: 'dsh-it-input',
                required: true,
                placeholder: composerMode === 'open' ? '如：冰火淬火爆伤' : '如：28槽上限?',
                value: formTitle,
                onChange: e => setFormTitle(e.target.value),
              }),
            ),

            isPathMode && h('label', { className: 'dsh-it-field' },
              h('span', null, composerMode === 'finish'
                ? '真实外部证据路径或已完成的督察单 ID（必填）'
                : '相对交接路径（仅存路径，不吞源码）'),
              h('input', {
                className: 'dsh-it-input',
                required: true,
                placeholder: composerMode === 'finish'
                  ? '如：reports/verify.png 或 INSP-xxxxxxxx'
                  : '如：docs/handoff-p17.md',
                value: formPath,
                onChange: e => setFormPath(e.target.value),
              }),
            ),

            h('label', { className: 'dsh-it-field' },
              h('span', null, composerMode === 'finish' ? '验收结论' : (composerMode === 'handoff' ? '短摘要' : '简要说明')),
              h('textarea', {
                className: 'dsh-it-textarea',
                rows: 2,
                placeholder: '一句话说清目标、依据或观察…',
                value: formSummary,
                onChange: e => setFormSummary(e.target.value),
              }),
            ),

            !isPathMode && h('label', { className: 'dsh-it-field' },
              h('span', null, '原话摘录（可选）'),
              h('input', {
                className: 'dsh-it-input',
                placeholder: '记下原始想法或表述…',
                value: formQuote,
                onChange: e => setFormQuote(e.target.value),
              }),
            ),

            !isPathMode && nodes.length > 0 && h('label', { className: 'dsh-it-field' },
              h('span', null, composerMode === 'open' ? '挂靠在哪个节点旁（可选）' : '归属上级节点'),
              h('select', {
                className: 'dsh-it-select',
                value: formParent,
                onChange: e => setFormParent(e.target.value),
              },
                h('option', { value: '' }, '（作为根目标 / 独立漂浮）'),
                ...nodes.map(n => h('option', { key: n.id, value: n.id }, `${n.title}`)),
              ),
            ),

            composerMode === 'create' && h('label', { className: 'dsh-it-field' },
              h('span', null, '节点性质'),
              h('select', {
                className: 'dsh-it-select',
                value: formKind,
                onChange: e => setFormKind(e.target.value),
              },
                h('option', { value: 'task' }, '落地任务'),
                h('option', { value: 'intent' }, '◈ 架构意图（常驻层 / 方向）'),
                h('option', { value: 'decision' }, '纯拍板门'),
              ),
            ),

            composerMode === 'create' && formKind !== 'intent' && h('label', { className: 'dsh-it-field' },
              h('span', null, '初始状态'),
              h('select', {
                className: 'dsh-it-select',
                value: formStatus,
                onChange: e => setFormStatus(e.target.value),
              },
                h('option', { value: 'debt' }, '⚪ 待点亮'),
                h('option', { value: 'running' }, '🔵 施工中'),
                h('option', { value: 'needs_decision' }, '🟠 待拍板'),
                h('option', { value: 'correction' }, '🟣 事实更正'),
              ),
            ),

            composerMode === 'create' && formKind !== 'intent' && formStatus === 'needs_decision' && h('label', { className: 'dsh-it-field' },
              h('span', null, '待拍板问题（一句话说清分歧或要拍的决定）'),
              h('input', {
                className: 'dsh-it-input',
                placeholder: '如：灼烧死亡优先材质渐变还是直接切焦炭精灵？',
                value: formDecisionQuestion,
                onChange: e => setFormDecisionQuestion(e.target.value),
              }),
            ),

            composerMode === 'create' && nodes.length > 0 && h('div', { className: 'dsh-it-field' },
              h('span', null, '硬前置依赖（虚线箭头，满足前自动锁定）'),
              h('div', { className: 'dsh-it-dep-checks' },
                ...nodes.map(n => h('label', { key: n.id, className: 'dsh-it-dep-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: formDeps.includes(n.id),
                    onChange: (e) => {
                      setFormDeps(prev => e.target.checked ? [...prev, n.id] : prev.filter(id => id !== n.id))
                    },
                  }),
                  n.title,
                )),
              ),
            ),

            h('div', { className: 'dsh-it-btn-row', style: { marginTop: '4px' } },
              h('button', { type: 'button', className: 'dsh-it-act-btn', onClick: () => setComposerMode(null) }, '取消'),
              h('button', { type: 'submit', className: 'dsh-it-act-btn primary-amber', disabled: busy }, '确认保存'),
            ),
          ),
        )
      }

      /* ---- Render Main Intent Tree UI ---- */
      const counts = isGlobalMode ? (globalCanvasView?.globalCounts ?? {}) : (snapshot?.counts ?? {})
      const arrowLocked = theme === 'garden' ? '#d97706' : '#f59e0b'
      const arrowOpen = theme === 'garden' ? '#0d9488' : '#38bdf8'
      const isEmpty = isGlobalMode
        ? (!loading && visibleNodes.length === 0 && visibleOpenItems.length === 0)
        : (!loading && nodes.length === 0 && openItems.length === 0)
      const gridStep = Math.max(12, Math.round(28 * viewport.scale * 10) / 10)
      const zoomPct = Math.round(viewport.scale * 100)
      const displayWorkspacePath = targetWorkspacePath || workspacePath || ''

      // Pre-compute Bezier curves only when visibleEdges or layout change (invariant across pan, zoom & hover!)
      const edgeCurves = useMemo(() => {
        const out = []
        for (const e of visibleEdges) {
          const curve = buildCurvePath(e, layout)
          if (curve) out.push({ edge: e, curve })
        }
        return out
      }, [visibleEdges, layout])

      // Memoize SVG edges & DOM nodes layers so pan/zoom viewport transforms NEVER re-render the tree!
      const edgesLayer = useMemo(() => h('svg', {
        className: 'dsh-it-edges',
        width: layout.worldW,
        height: layout.worldH,
        viewBox: `0 0 ${layout.worldW} ${layout.worldH}`,
      },
        h('defs', null,
          h('marker', { id: 'dshItArrowLocked', viewBox: '0 0 10 10', refX: 7.5, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: 'auto-start-reverse' },
            h('path', { d: 'M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z', fill: arrowLocked }),
          ),
          h('marker', { id: 'dshItArrowOpen', viewBox: '0 0 10 10', refX: 7.5, refY: 5, markerWidth: 6.5, markerHeight: 6.5, orient: 'auto-start-reverse' },
            h('path', { d: 'M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z', fill: arrowOpen }),
          ),
        ),
        ...edgeCurves.map(({ edge: e, curve }) => {
          const isFocused = causalFocus ? causalFocus.edgeIds.has(e.id) : false
          const isDimmed = causalFocus
            ? !isFocused
            : Boolean(filterStatus || searchMatches)
          let cls = `dsh-it-edge-path dsh-it-edge-${e.kind}`
          if (e.isCrossWorkspace) cls += ' is-cross-ws'
          let markerEnd
          let glowColor = theme === 'garden' ? '#c49440' : '#f3d58d'
          if (e.kind === 'owner' && e.toDebt) cls += ' to-debt'
          if (e.kind === 'relates_to') {
            glowColor = theme === 'garden' ? '#7e70b6' : '#a89ae4'
          }
          if (e.kind === 'dep') {
            if (curve.isCross) cls += ' is-cross'
            if (e.satisfied) {
              cls += ' unlocked'
              markerEnd = 'url(#dshItArrowOpen)'
              glowColor = arrowOpen
            } else {
              markerEnd = 'url(#dshItArrowLocked)'
              glowColor = arrowLocked
            }
          }
          return h('g', {
            key: e.id,
            className: `dsh-it-edge-group${isDimmed ? ' is-dimmed' : ''}${isFocused ? ' is-focused' : ''}`,
          },
            h('path', { className: 'dsh-it-edge-glow', d: curve.d, stroke: glowColor }),
            h('path', { className: cls, d: curve.d, markerEnd }),
          )
        }),
      ), [edgeCurves, layout.worldW, layout.worldH, arrowLocked, arrowOpen, causalFocus, filterStatus, searchMatches, theme])

      const edgeNotesLayer = useMemo(() => {
        if (!causalFocus) return null
        const items = []
        for (const { edge: e, curve } of edgeCurves) {
          if (e.kind !== 'relates_to') continue
          if (!causalFocus.edgeIds.has(e.id)) continue
          const rawNote = typeof e.note === 'string' ? e.note.trim() : ''
          if (!rawNote || !Number.isFinite(curve.midX) || !Number.isFinite(curve.midY)) continue
          const noteLabel = rawNote.length > 22 ? `${rawNote.slice(0, 21)}…` : rawNote
          const noteW = Math.min(220, Math.max(54, noteLabel.length * 10.5 + 18))
          items.push(
            h('g', {
              key: `note:${e.id}`,
              className: 'dsh-it-edge-note',
              transform: `translate(${curve.midX.toFixed(1)}, ${curve.midY.toFixed(1)})`,
            },
              h('rect', {
                className: 'dsh-it-edge-note-bg',
                x: (-noteW / 2).toFixed(1),
                y: '-10.5',
                width: noteW.toFixed(1),
                height: '21',
                rx: '10.5',
              }),
              h('text', {
                className: 'dsh-it-edge-note-text',
                x: '0',
                y: '3.5',
                textAnchor: 'middle',
              }, noteLabel),
            ),
          )
        }
        if (items.length === 0) return null
        return h('svg', {
          className: 'dsh-it-edge-notes-layer',
          width: layout.worldW,
          height: layout.worldH,
          viewBox: `0 0 ${layout.worldW} ${layout.worldH}`,
        }, ...items)
      }, [edgeCurves, layout.worldW, layout.worldH, causalFocus])

      const nodesLayer = useMemo(() => h('div', { className: 'dsh-it-nodes' },
        ...visibleNodes.map(n => {
          const pos = layout.positions[n.id]
          if (!pos) return null
          const isArchiveRoot = Boolean(n.isRuleRoot || n.status === 'archive_root')
          const isGlobalRoot = Boolean(n.isGlobalRoot || n.status === 'global_root')
          const isWorkspaceRoot = Boolean(n.isWorkspaceRoot || n.status === 'workspace_root')
          const vStatus = isArchiveRoot
            ? 'archive_root'
            : isGlobalRoot
              ? 'global_root'
              : isWorkspaceRoot
                ? 'workspace_root'
                : (layout.visualStatus[n.id] || n.status)
          const isRoot = isArchiveRoot || isGlobalRoot || isWorkspaceRoot || Boolean(layout.isRootMap[n.id])
          const isSelected = selectedId === n.id
          const matchesFilter = filterStatus
            ? (isArchiveRoot
                ? (n.id === 'rule:completed' && filterStatus === 'accepted')
                : (isGlobalRoot || isWorkspaceRoot
                    ? false
                    : (filterStatus === 'intent'
                        ? n.kind === 'intent'
                        : (n.kind === 'intent' && (filterStatus === 'running' || filterStatus === 'debt')
                            ? false
                            : n.status === filterStatus))))
            : true
          const matchesSearch = searchMatches ? searchMatches.set.has(n.id) : true
          const hasPassiveFilter = Boolean(filterStatus || searchMatches)
          const isFocused = causalFocus
            ? causalFocus.nodeIds.has(n.id)
            : (hasPassiveFilter ? (matchesFilter && matchesSearch) : false)
          const isDimmed = causalFocus
            ? !causalFocus.nodeIds.has(n.id)
            : (hasPassiveFilter ? !(matchesFilter && matchesSearch) : false)

          if (isGlobalRoot || isWorkspaceRoot) {
            const isExpandedWs = Boolean(n.expanded)
            const wsBadgeLabel = isGlobalRoot ? '全局' : '工作区'
            return h('div', {
              key: n.id,
              className: `dsh-it-node is-root ${isGlobalRoot ? 'is-global-root' : 'is-workspace-root'}${isDimmed ? ' is-dimmed' : ''}${isFocused ? ' is-focused' : ''}${isSelected ? ' is-selected' : ''}`,
              'data-it-visual': vStatus,
              'data-it-root': 'true',
              'data-node-id': n.id,
              'data-workspace-root': isWorkspaceRoot ? n.workspacePath : undefined,
              'data-global-root': isGlobalRoot ? 'true' : undefined,
              'data-ws-expanded': isExpandedWs ? 'true' : 'false',
              'data-ws-quiet': n.isQuiet ? 'true' : undefined,
              'data-ws-has-decision': n.hasDecision ? 'true' : undefined,
              style: { left: `${pos[0]}px`, top: `${pos[1]}px` },
              tabIndex: 0,
              role: 'button',
              'aria-expanded': isExpandedWs,
              'aria-label': isGlobalRoot ? '全局意图树根' : `${n.title} 工作区`,
              onPointerDown: (ev) => ev.stopPropagation(),
              onMouseLeave: () => setHoveredId(prev => (prev === n.id ? null : prev)),
              onClick: (ev) => {
                ev.stopPropagation()
                setHoveredId(null)
                setMoreMenuOpen(false)
                setHubDrawerOpen(false)
                setSelectedId(n.id)
              },
              onDoubleClick: (ev) => {
                ev.stopPropagation()
                if (isWorkspaceRoot && n.workspacePath) {
                  drillIntoWorkspace(n.workspacePath)
                }
              },
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  setHubDrawerOpen(false)
                  setSelectedId(n.id)
                }
              },
            },
              h('div', {
                className: 'dsh-it-medallion-wrap',
                onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
              },
                h('div', { className: 'dsh-it-ws-ring' }),
                h('span', { className: 'dsh-it-ws-badge' }, wsBadgeLabel),
                n.hasDecision && h('span', { className: 'dsh-it-seal dsh-it-seal-alert' }, '!'),
                h('div', { className: 'dsh-it-medallion' },
                  h(Glyph, { name: resolveNodeGlyph(n, false), size: 22 }),
                ),
              ),
              h('div', { className: 'dsh-it-label-stack' },
                h('div', {
                  className: 'dsh-it-label-slot',
                  onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
                },
                  h('div', { className: 'dsh-it-label', title: n.title }, h('span', { className: 'dsh-it-label-text' }, n.title)),
                  h('div', { className: 'dsh-it-label-expand', 'aria-hidden': 'true' }, n.title),
                ),
                isWorkspaceRoot
                  ? h('button', {
                      type: 'button',
                      className: `dsh-it-collapse-btn dsh-it-ws-capsule-pill${isExpandedWs ? '' : ' is-collapsed'}`,
                      'data-testid': `btn-toggle-workspace-${n.workspacePath}`,
                      'aria-expanded': isExpandedWs,
                      title: isExpandedWs ? '点击在全局画布原地收起此工作区' : '点击在全局画布原地展开此工作区（双击进入工作区详情）',
                      onPointerDown: (ev) => ev.stopPropagation(),
                      onDoubleClick: (ev) => ev.stopPropagation(),
                      onMouseEnter: (ev) => {
                        ev.stopPropagation()
                        setHoveredId(prev => (prev === n.id ? null : prev))
                      },
                      onClick: (ev) => {
                        ev.stopPropagation()
                        ev.preventDefault()
                        toggleGlobalWorkspaceExpanded(n.workspacePath, Boolean(n.hasDecision || n.hasRunning))
                      },
                    }, n.capsuleSummary || (isExpandedWs ? '▾ 展开' : '▸ 折叠'))
                  : h('span', {
                      className: 'dsh-it-collapse-btn dsh-it-ws-capsule-pill',
                      'data-testid': 'global-root-stats-pill',
                    }, n.capsuleSummary || '✦ 全局'),
              ),
            )
          }

          if (isArchiveRoot) {
            const isArchiveCollapsed = Boolean(n.archiveCollapsed)
            const pillGlyph = n.id === 'rule:completed' ? '✓' : '📦'
            const archivePillText = `${isArchiveCollapsed ? '▸' : '▾'} ${pillGlyph} ${n.archiveTotalTrees}`
            return h('div', {
              key: n.id,
              className: `dsh-it-node is-root is-archive-root${isDimmed ? ' is-dimmed' : ''}${isFocused ? ' is-focused' : ''}${isSelected ? ' is-selected' : ''}`,
              'data-it-visual': 'archive_root',
              'data-it-root': 'true',
              'data-node-id': n.id,
              'data-rule-root-id': n.id,
              'data-node-status': 'archive_root',
              'data-collapsed': isArchiveCollapsed ? 'true' : undefined,
              'data-archive-expanded': isArchiveCollapsed ? 'false' : 'true',
              style: { left: `${pos[0]}px`, top: `${pos[1]}px` },
              tabIndex: 0,
              role: 'button',
              'aria-expanded': !isArchiveCollapsed,
              'aria-label': `${n.title} · 归档根（${n.archiveTotalTrees} 棵根树 / ${n.archiveTotalNodes} 节点）`,
              onPointerDown: (ev) => ev.stopPropagation(),
              onMouseLeave: () => setHoveredId(prev => (prev === n.id ? null : prev)),
              onClick: (ev) => {
                ev.stopPropagation()
                setHoveredId(null)
                setMoreMenuOpen(false)
                toggleRuleExpandedOnCanvas(n.id)
                setSelectedId(n.id)
              },
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  toggleRuleExpandedOnCanvas(n.id)
                  setSelectedId(n.id)
                }
              },
            },
              h('div', {
                className: 'dsh-it-medallion-wrap',
                onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
              },
                h('div', { className: 'dsh-it-archive-ring' }),
                h('span', { className: 'dsh-it-archive-badge' }, n.id === 'rule:completed' ? '归档' : '规则'),
                h('div', { className: 'dsh-it-medallion' },
                  h(Glyph, { name: resolveNodeGlyph(n, false), size: 22 }),
                ),
              ),
              h('div', { className: 'dsh-it-label-stack' },
                h('div', {
                  className: 'dsh-it-label-slot',
                  onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
                },
                  h('div', { className: 'dsh-it-label', title: n.title }, h('span', { className: 'dsh-it-label-text' }, n.title)),
                  h('div', { className: 'dsh-it-label-expand', 'aria-hidden': 'true' }, n.title),
                ),
                h('button', {
                  type: 'button',
                  className: `dsh-it-collapse-btn${isArchiveCollapsed ? ' is-collapsed' : ''}${n.id === 'rule:completed' ? ' is-all-done' : ''}`,
                  'data-testid': `btn-toggle-archive-root-${n.id}`,
                  'aria-expanded': !isArchiveCollapsed,
                  title: isArchiveCollapsed
                    ? `展开「${n.title}」归档根（共 ${n.archiveTotalTrees} 棵根树 / ${n.archiveTotalNodes} 节点）`
                    : `收起「${n.title}」归档根`,
                  onPointerDown: (ev) => ev.stopPropagation(),
                  onMouseEnter: (ev) => {
                    ev.stopPropagation()
                    setHoveredId(prev => (prev === n.id ? null : prev))
                  },
                  onClick: (ev) => {
                    ev.stopPropagation()
                    ev.preventDefault()
                    toggleRuleExpandedOnCanvas(n.id)
                  },
                }, archivePillText),
              ),
            )
          }

          const fxKey = fxMap[n.id]
          const pendingChildCount = Array.isArray(n.pendingDecisionChildren) ? n.pendingDecisionChildren.length : 0
          const stat = descendantStats[n.id]
          const hasChildren = Boolean(stat?.hasChildren)
          const isCollapsed = hasChildren && effectiveCollapsedIds.has(n.id)
          const isAutoCollapsed = hasChildren && autoCollapsedIds.has(n.id)
          const isIntent = n.kind === 'intent'
          const isLiminal = Boolean(activeLiminalById?.has(n.id))
          const collapseLabel = hasChildren
            ? (isIntent
                ? (isCollapsed ? `▸ ${stat.total} 项` : `▾ ${stat.total} 项`)
                : (isCollapsed
                    ? `▸ ✓ ${stat.accepted}/${stat.total}`
                    : `▾ ${stat.accepted}/${stat.total}`))
            : ''
          const nodeBindings = sessionBindings.byNodeId[n.id] || []
          const liveRunningBindings = n.status !== 'accepted'
            ? nodeBindings.filter(b => b.isRunning && b.isActiveTurn !== false)
            : []
          const hasLiveRunningSession = liveRunningBindings.length > 0

          const nodeHeat = n.heat || canvasView.heatById?.get(n.id) || 'cold'

          return h('div', {
            key: n.id,
            className: `dsh-it-node${isRoot ? ' is-root' : ''}${isIntent ? ' is-intent' : ''}${isLiminal ? ' is-liminal' : ''}${hasLiveRunningSession ? ' is-live-running' : ''}${isDimmed ? ' is-dimmed' : ''}${isFocused ? ' is-focused' : ''}${isSelected ? ' is-selected' : ''}`,
            'data-it-visual': vStatus,
            'data-it-root': isRoot ? 'true' : undefined,
            'data-node-id': n.id,
            'data-node-kind': n.kind || 'task',
            'data-node-status': n.status,
            'data-liminal': isLiminal ? 'true' : undefined,
            'data-heat': nodeHeat,
            'data-live-running': hasLiveRunningSession ? 'true' : undefined,
            'data-collapsed': isCollapsed ? 'true' : undefined,
            style: { left: `${pos[0]}px`, top: `${pos[1]}px` },
            tabIndex: 0,
            role: 'button',
            'aria-label': `${n.title} · ${(STATUS_META[vStatus] || STATUS_META.debt).label}`,
            onPointerDown: (ev) => ev.stopPropagation(),
            onMouseLeave: () => setHoveredId(prev => (prev === n.id ? null : prev)),
            onClick: (ev) => {
              ev.stopPropagation()
              setHoveredId(null)
              setMoreMenuOpen(false)
              setHubDrawerOpen(false)
              setSelectedId(n.id)
            },
            onKeyDown: (ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); setSelectedId(n.id) }
            },
          },
            h('div', {
              className: 'dsh-it-medallion-wrap',
              onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
            },
              isRoot && h('div', { className: 'dsh-it-root-ring' }),
              isIntent && !isRoot && h('div', { className: 'dsh-it-intent-ring' }),
              isLiminal && !isRoot && h('div', { className: 'dsh-it-liminal-ring' }),
              pendingChildCount > 0 && h('span', { className: 'dsh-it-micro-pill child-decision' }, `子项待拍板 (${pendingChildCount})`),
              vStatus === 'accepted' && h('span', { className: 'dsh-it-seal dsh-it-seal-check' }, h(Glyph, { name: 'checkMini', size: 10 })),
              hasLiveRunningSession && h(React.Fragment, null,
                h('div', {
                  className: `dsh-it-running-orbit${liveRunningBindings.every(b => b.claimOnly) ? ' is-claim-only' : ''}`,
                  'data-testid': `running-orbit-${n.id}`,
                }),
                pendingChildCount === 0 && h('button', {
                  type: 'button',
                  className: 'dsh-it-micro-pill live-run',
                  'data-testid': `btn-live-session-${n.id}`,
                  title: `跳转到正在运行的会话 ${liveRunningBindings[0].sessionId}`,
                  onPointerDown: (ev) => ev.stopPropagation(),
                  onClick: (ev) => {
                    ev.stopPropagation()
                    ev.preventDefault()
                    jumpToSession(liveRunningBindings[0].sessionId, n.id)
                  },
                },
                  h('i', { className: 'dsh-it-mini-spin' }),
                  liveRunningBindings.length > 1 ? `${liveRunningBindings.length} 会话 ↗` : '运行中 ↗',
                ),
              ),
              vStatus === 'needs_decision' && pendingChildCount === 0 && !hasLiveRunningSession && h(React.Fragment, null,
                h('div', { className: 'dsh-it-pulse-ring' }),
                h('div', { className: 'dsh-it-pulse-ring delay' }),
                h('span', { className: 'dsh-it-seal dsh-it-seal-alert' }, '!'),
                h('span', { className: 'dsh-it-micro-pill boss-cta' }, '等你拍板'),
              ),
              vStatus === 'needs_decision' && pendingChildCount === 0 && hasLiveRunningSession && h(React.Fragment, null,
                h('div', { className: 'dsh-it-pulse-ring' }),
                h('span', { className: 'dsh-it-seal dsh-it-seal-alert' }, '!'),
              ),
              vStatus === 'correction' && h(React.Fragment, null,
                h('div', { className: 'dsh-it-violet-pulse' }),
                h('span', { className: 'dsh-it-seal dsh-it-seal-corr' }, '⇄'),
              ),
              vStatus === 'blocked' && h('span', { className: 'dsh-it-seal dsh-it-seal-lock' }, h(Glyph, { name: 'lockMini', size: 10 })),
              (n.inspections?.length ?? 0) > 0 && (() => {
                const lastI = n.inspections[n.inspections.length - 1]
                const tip = `督察猫${formatInspectionStatus(lastI?.status)}`
                return h('span', { className: 'dsh-it-cat-pip', title: tip }, h(Glyph, { name: 'pawMini', size: 10 }))
              })(),
              fxKey && fxKey.startsWith('unlock-') && h('div', { key: fxKey, className: 'dsh-it-fx-unlock' }),
              fxKey && fxKey.startsWith('cat-') && h('div', { key: fxKey, className: 'dsh-it-fx-cat' }),
              h('div', { className: 'dsh-it-medallion' },
                h(Glyph, { name: resolveNodeGlyph(n, false), size: isRoot ? 23 : 20 }),
              ),
            ),
            h('div', { className: 'dsh-it-label-stack' },
              h('div', {
                className: 'dsh-it-label-slot',
                onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(n.id) },
              },
                h('div', { className: 'dsh-it-label', title: n.title }, h('span', { className: 'dsh-it-label-text' }, n.title)),
                h('div', { className: 'dsh-it-label-expand', 'aria-hidden': 'true' }, n.title),
              ),
              hasChildren && h('button', {
                type: 'button',
                className: `dsh-it-collapse-btn${isCollapsed ? ' is-collapsed' : ''}${!isIntent && stat.accepted === stat.total && stat.total > 0 ? ' is-all-done' : ''}`,
                'data-testid': `btn-collapse-node-${n.id}`,
                'aria-expanded': !isCollapsed,
                title: isIntent
                  ? (isCollapsed
                      ? `展开架构方向（含 ${stat.total} 项，已沉淀 ${stat.accepted}）`
                      : `收起架构方向（含 ${stat.total} 项，已沉淀 ${stat.accepted}）`)
                  : (isAutoCollapsed
                      ? `子任务已全部完成（${stat.accepted}/${stat.total}）并自动收起，点击展开细看`
                      : (isCollapsed
                          ? `展开子树（已完成 ${stat.accepted}/${stat.total}，仅画布视图折叠）`
                          : `收起子树（已完成 ${stat.accepted}/${stat.total}，不改动账本）`)),
                onPointerDown: (ev) => ev.stopPropagation(),
                onMouseEnter: (ev) => {
                  ev.stopPropagation()
                  setHoveredId(prev => (prev === n.id ? null : prev))
                },
                onClick: (ev) => {
                  ev.stopPropagation()
                  ev.preventDefault()
                  toggleCollapseNode(n.id)
                },
              }, collapseLabel),
            ),
          )
        }),

        ...visibleOpenItems.map(o => {
          const pos = layout.positions[o.id]
          if (!pos) return null
          if (o.isOpenOverflow) {
            const toggleOverflow = () => {
              if (o.trunkRootId) {
                setExpandedTrunkOpenIds((prev) => {
                  const next = new Set(prev)
                  if (next.has(o.trunkRootId)) next.delete(o.trunkRootId)
                  else next.add(o.trunkRootId)
                  return next
                })
              } else {
                setFreeOpenExpanded(prev => !prev)
              }
            }
            return h('div', {
              key: o.id,
              className: 'dsh-it-node',
              'data-it-visual': 'open',
              'data-open-overflow': o.overflowAction || 'expand',
              'data-testid': o.trunkRootId ? `btn-open-overflow-${o.trunkRootId}` : 'btn-open-overflow',
              style: { left: `${pos[0]}px`, top: `${pos[1]}px` },
              tabIndex: 0,
              role: 'button',
              'aria-label': o.overflowAction === 'collapse' ? '收起多余开放灵感' : `展开其余 ${o.overflowCount} 条开放灵感`,
              onPointerDown: (ev) => ev.stopPropagation(),
              onClick: (ev) => {
                ev.stopPropagation()
                setHoveredId(null)
                toggleOverflow()
              },
              onKeyDown: (ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  toggleOverflow()
                }
              },
            },
              h('div', { className: 'dsh-it-open-cloud is-overflow-pill' },
                h('span', null, o.title),
              ),
            )
          }
          const isSelected = selectedId === o.id
          const matchesFilter = filterStatus ? filterStatus === 'open' : true
          const matchesSearch = searchMatches ? searchMatches.set.has(o.id) : true
          const hasPassiveFilter = Boolean(filterStatus || searchMatches)
          const isFocused = causalFocus
            ? causalFocus.nodeIds.has(o.id)
            : (hasPassiveFilter ? (matchesFilter && matchesSearch) : false)
          const isDimmed = causalFocus
            ? !causalFocus.nodeIds.has(o.id)
            : (hasPassiveFilter ? !(matchesFilter && matchesSearch) : false)

          return h('div', {
            key: o.id,
            className: `dsh-it-node${isDimmed ? ' is-dimmed' : ''}${isFocused ? ' is-focused' : ''}${isSelected ? ' is-selected' : ''}`,
            'data-it-visual': 'open',
            'data-open-id': o.id,
            style: { left: `${pos[0]}px`, top: `${pos[1]}px` },
            tabIndex: 0,
            role: 'button',
            'aria-label': `${o.title} · 开放灵感`,
            onPointerDown: (ev) => ev.stopPropagation(),
            onMouseEnter: () => { if (!dragRef.current?.moved) setHoveredId(o.id) },
            onMouseLeave: () => setHoveredId(prev => (prev === o.id ? null : prev)),
            onClick: (ev) => {
              ev.stopPropagation()
              setHoveredId(null)
              setMoreMenuOpen(false)
              setSelectedId(o.id)
            },
          },
            h('div', { className: 'dsh-it-open-cloud' },
              h(Glyph, { name: resolveNodeGlyph(o, true), size: 13 }),
              h('span', null, o.title),
              h('span', { className: 'dsh-it-open-tag' }, '灵感'),
            ),
          )
        }),
      ), [
        visibleNodes,
        visibleOpenItems,
        layout,
        selectedId,
        filterStatus,
        searchMatches,
        causalFocus,
        fxMap,
        descendantStats,
        effectiveCollapsedIds,
        autoCollapsedIds,
        sessionBindings,
        canvasView.heatById,
        activeLiminalById,
        globalCanvasView,
        toggleRuleExpandedOnCanvas,
        toggleGlobalWorkspaceExpanded,
        drillIntoWorkspace,
        jumpToSession,
        toggleCollapseNode,
      ])
      const matchedWorkspaceEntry = workspaces.find(w => w.path === displayWorkspacePath)
      const displayWorkspaceName =
        (snapshot?.workspacePath && (!displayWorkspacePath || snapshot.workspacePath === displayWorkspacePath)
          ? snapshot.workspaceName
          : '') ||
        matchedWorkspaceEntry?.name ||
        basenameOfPath(displayWorkspacePath) ||
        snapshot?.workspaceName ||
        snapshot?.storagePath ||
        '.intent-tree'

      const isViewingOther = Boolean(isManualOverride || (!preferWide && isGlobalMode))
      const showFollowSessionBtn = Boolean(allowWorkspaceSwitch && isViewingOther && followedWorkspacePath)
      const selectValue = isGlobalMode ? GLOBAL_WORKSPACE_ID : (workspacePath || targetWorkspacePath)
      const syncDotTitle = syncStatus === 'live'
        ? (isGlobalMode ? '全局实时同步已连接' : '实时同步已连接')
        : syncStatus === 'reconnecting'
          ? '实时同步重连中'
          : '同步就绪'
      const handleWorkspaceSelectChange = (e) => {
        const picked = e.target.value
        if (!picked) return
        if (picked === GLOBAL_WORKSPACE_ID) {
          returnToGlobalMode()
          return
        }
        setScopeMode('workspace')
        if (followedWorkspacePath && picked === followedWorkspacePath) {
          setManualWorkspacePath(null)
        } else {
          setManualWorkspacePath(picked)
        }
        setSelectedId(null)
        setHoveredId(null)
        initialFitKeyRef.current = ''
        void loadSnapshot(picked, { silent: false })
      }
      const handleFollowCurrentSession = () => {
        if (!followedWorkspacePath) return
        setScopeMode('workspace')
        setManualWorkspacePath(null)
        setSelectedId(null)
        setHoveredId(null)
        initialFitKeyRef.current = ''
        void loadSnapshot(followedWorkspacePath, { silent: false })
      }

      return h('div', {
        ref: rootRef,
        className: `dsh-it-root${isCompact ? ' is-compact' : ''}`,
        'data-it-theme': theme,
        'data-testid': 'dsh-intent-tree-root',
      },
        // Header Chrome (Clean Boss Focus)
        h('header', { className: 'dsh-it-header' },
          h('div', { className: 'dsh-it-header-row' },
            h('div', { className: 'dsh-it-brand' },
              h('div', { className: 'dsh-it-sigil', 'aria-hidden': 'true' }, h(IntentTreeNavIcon, { size: 14 })),
              h('div', { className: 'dsh-it-title-box' },
                preferWide
                  ? (isGlobalMode
                      ? h('div', { className: 'dsh-it-breadcrumb', 'data-testid': 'intent-tree-breadcrumb' },
                          h('span', {
                            className: 'dsh-it-sync-dot',
                            'data-sync': syncStatus,
                            title: syncDotTitle,
                          }),
                          h('span', { className: 'dsh-it-crumb-cur' }, '✦ 全局意图树'),
                          globalFallbackMode && h('span', {
                            className: 'dsh-it-fallback-pill',
                            'data-testid': 'global-fallback-badge',
                            title: '后端全局路由尚未重启，已自动聚合各工作区快照',
                          }, '实时聚合'),
                        )
                      : h('div', { className: 'dsh-it-breadcrumb', 'data-testid': 'intent-tree-breadcrumb' },
                          h('button', {
                            type: 'button',
                            className: 'dsh-it-crumb-btn',
                            'data-testid': 'btn-return-global',
                            onClick: returnToGlobalMode,
                          }, '✦ 全局意图树'),
                          h('span', { className: 'dsh-it-crumb-sep' }, '/'),
                          h('span', { className: 'dsh-it-crumb-cur', title: displayWorkspacePath }, displayWorkspaceName),
                        ))
                  : h('div', { className: 'dsh-it-title' }, isGlobalMode ? '✦ 全局意图树' : '工作区意图树'),
                (!isGlobalMode || !preferWide) && h('div', { className: 'dsh-it-ws-row' },
                  h('span', {
                    className: 'dsh-it-sync-dot',
                    'data-sync': syncStatus,
                    title: syncDotTitle,
                  }),
                  allowWorkspaceSwitch
                    ? (workspaces.length > 0 || isGlobalMode
                        ? h('span', { className: `dsh-it-ws-select-wrap${showFollowSessionBtn ? ' has-follow-btn' : ''}` },
                            h('select', {
                              className: `dsh-it-ws-select${isViewingOther ? ' is-override' : ''}`,
                              'data-testid': 'intent-tree-workspace-select',
                              'data-workspace-override': isViewingOther ? 'true' : 'false',
                              value: selectValue,
                              title: isGlobalMode
                                ? '✦ 全局意图树（跨工作区查看中）'
                                : `${workspacePath || targetWorkspacePath || ''}${isManualOverride ? '（跨区查看中）' : '（跟随当前会话）'}`,
                              onChange: handleWorkspaceSelectChange,
                            },
                              h('option', { key: GLOBAL_WORKSPACE_ID, value: GLOBAL_WORKSPACE_ID }, '✦ 全局意图树'),
                              ...(!isGlobalMode && selectValue && !workspaces.some(w => w.path === selectValue)
                                ? [h('option', { key: selectValue, value: selectValue }, snapshot?.workspaceName || basenameOfPath(selectValue))]
                                : []),
                              ...workspaces.map(w => {
                                const isCurrentSessionWs = Boolean(followedWorkspacePath && w.path === followedWorkspacePath)
                                const suffix = isCurrentSessionWs
                                  ? '（当前）'
                                  : (w.initialized === false ? '（空）' : '')
                                return h('option', { key: w.path, value: w.path }, `${w.name}${suffix}`)
                              }),
                            ),
                          )
                        : h('span', {
                            style: { fontSize: '10px', color: 'var(--it-text-muted)' },
                            title: displayWorkspacePath,
                          }, displayWorkspaceName))
                    : h('span', {
                        className: 'dsh-it-ws-readonly',
                        'data-testid': 'intent-tree-workspace-readonly',
                        'data-workspace-path': displayWorkspacePath,
                        title: displayWorkspacePath
                          ? `${displayWorkspacePath}（自动跟随当前会话）`
                          : '自动跟随当前会话工作区',
                      }, displayWorkspaceName),
                  showFollowSessionBtn && h('button', {
                    type: 'button',
                    className: 'dsh-it-ws-follow-btn',
                    title: `切回当前会话工作区：${followedWorkspacePath}`,
                    'data-testid': 'btn-follow-session-ws',
                    onClick: handleFollowCurrentSession,
                  }, '↩ 当前会话'),
                ),
              ),
            ),

            h('div', { className: 'dsh-it-controls', ref: moreMenuRef },
              h('button', {
                type: 'button',
                className: `dsh-it-btn dsh-it-btn-dir${layoutDirection === 'lr' ? ' active' : ''}`,
                title: layoutDirection === 'lr'
                  ? '当前：左→右脑图布局（点击切换为上→下布局，仅存本地偏好）'
                  : '当前：上→下经典布局（点击切换为左→右脑图布局，仅存本地偏好）',
                'aria-label': layoutDirection === 'lr' ? '切换为上到下布局' : '切换为左到右布局',
                'data-testid': 'btn-toggle-layout-direction',
                'data-layout-dir': layoutDirection,
                onClick: toggleLayoutDirection,
              }, layoutDirection === 'lr' ? '左→右' : '上→下'),
              h('button', {
                type: 'button',
                className: 'dsh-it-btn',
                title: isGlobalMode ? '新建全局意图' : '新建意图节点',
                'data-testid': 'btn-add-node',
                onClick: () => openComposer('create', isGlobalMode ? GLOBAL_WORKSPACE_ID : null),
              }, isGlobalMode ? (isCompact ? '＋全局' : '＋全局意图') : '＋节点'),
              h('button', {
                type: 'button',
                className: 'dsh-it-btn',
                title: isGlobalMode ? '记录一条全局开放灵感' : '记一条开放灵感',
                'data-testid': 'btn-add-open',
                onClick: () => openComposer('open', isGlobalMode ? GLOBAL_WORKSPACE_ID : null),
              }, isGlobalMode ? (isCompact ? '＋灵感' : '＋全局灵感') : '＋灵感'),
              preferWide && h('button', {
                type: 'button',
                className: `dsh-it-btn${hubDrawerOpen ? ' active' : ''}`,
                title: '打开/收起轻量集散枢纽抽屉（随手记、收件箱分拣、跨域搜索）',
                'data-testid': 'btn-toggle-guild-hub',
                'aria-expanded': hubDrawerOpen,
                onClick: () => {
                  setMoreMenuOpen(false)
                  setHubDrawerOpen((prev) => {
                    const next = !prev
                    if (next) setSelectedId(null)
                    return next
                  })
                },
              },
                '集散枢纽',
                (hubOverview?.hub?.inbox?.length || 0) > 0 && h('span', { className: 'dsh-it-hub-btn-badge' }, hubOverview.hub.inbox.length),
              ),
              h('button', {
                type: 'button',
                className: `dsh-it-btn dsh-it-btn-more${moreMenuOpen ? ' active' : ''}`,
                title: '更多选项（方向 / 换肤 / 刷新 / 演示树）',
                'aria-label': '更多选项',
                'aria-expanded': moreMenuOpen,
                'data-testid': 'btn-more-menu',
                onClick: () => setMoreMenuOpen(prev => !prev),
              }, '⋯'),
              moreMenuOpen && h('div', { className: 'dsh-it-more-menu', role: 'menu', 'data-testid': 'intent-tree-more-menu' },
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  'data-testid': 'btn-toggle-layout-direction-menu',
                  onClick: () => {
                    setMoreMenuOpen(false)
                    toggleLayoutDirection()
                  },
                },
                  h('span', null, layoutDirection === 'lr' ? '⇅ 切换上→下布局' : '⇄ 切换左→右脑图布局'),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  'data-testid': 'btn-toggle-theme',
                  onClick: () => {
                    const next = theme === 'garden' ? 'starlight' : 'garden'
                    setTheme(next)
                    setMoreMenuOpen(false)
                    showToast(next === 'starlight' ? '✦ 已切换：夜色手账（深色）' : '❀ 已切换：手账庭院（浅色）')
                  },
                },
                  h('span', null, theme === 'garden' ? '✦ 切换夜色手账（深色）' : '❀ 切换手账庭院（浅色）'),
                ),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  onClick: () => {
                    setMoreMenuOpen(false)
                    if (isGlobalMode) {
                      void loadGlobalFederation({ silent: false })
                    } else {
                      void loadSnapshot(workspacePath)
                    }
                  },
                }, h('span', null, isGlobalMode ? '↻ 刷新全局视图' : '↻ 刷新账本快照')),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  onClick: () => {
                    setMoreMenuOpen(false)
                    fitAll(true)
                  },
                }, h('span', null, '⌖ 全览意图树')),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  onClick: () => {
                    setMoreMenuOpen(false)
                    focusActive(true)
                  },
                }, h('span', null, '🎯 聚焦活跃节点')),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item',
                  role: 'menuitem',
                  'data-testid': 'btn-add-rule-root-menu',
                  onClick: () => openComposer('rule_root'),
                }, h('span', null, '📦 新建自定义归档根')),
                h('div', { className: 'dsh-it-menu-sep' }),
                h('button', {
                  type: 'button',
                  className: 'dsh-it-menu-item muted',
                  role: 'menuitem',
                  disabled: busy,
                  'data-testid': 'btn-seed-demo-menu',
                  onClick: () => {
                    setMoreMenuOpen(false)
                    if (nodes.length > 0 && typeof window !== 'undefined' && typeof window.confirm === 'function') {
                      if (!window.confirm('当前工作区已有真实意图树数据，确认仍要追加演示树吗？')) return
                    }
                    void runMutation({ action: 'seed_demo' }, '✦ 已载入花铃小院演示意图树')
                  },
                }, h('span', null, '✦ 载入演示树')),
              ),
            ),
          ),

          // Compact Search + Complete Status Capsules (incl. 已完工)
          h('div', { className: 'dsh-it-toolbar-sub' },
            h('div', { className: 'dsh-it-search-wrap' },
              h('span', { className: 'dsh-it-search-icon', 'aria-hidden': 'true' }, h(Glyph, { name: 'searchMini', size: 12 })),
              h('input', {
                type: 'text',
                className: 'dsh-it-search-input',
                placeholder: '搜标题 / 原话，回车飞达…',
                'aria-label': '搜索意图树节点与灵感',
                'data-testid': 'intent-tree-search-input',
                value: searchQuery,
                onChange: (e) => setSearchQuery(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && searchMatches && searchMatches.ids.length > 0) {
                    e.preventDefault()
                    const firstId = searchMatches.ids[0]
                    setFilterStatus(null)
                    revealNodeOnCanvas(firstId)
                    setSelectedId(firstId)
                    focusNodeById(firstId, true)
                  }
                },
              }),
              searchQuery && h('button', {
                type: 'button',
                className: 'dsh-it-search-clear',
                'aria-label': '清空搜索',
                onClick: () => setSearchQuery(''),
              }, '×'),
            ),
            searchMatches && h('span', { className: 'dsh-it-search-count', 'data-testid': 'intent-tree-search-count' },
              searchMatches.ids.length > 0 ? `${searchMatches.ids.length} 项匹配` : '无匹配',
            ),

            h('div', { className: 'dsh-it-capsules', role: 'toolbar', 'aria-label': '状态筛选胶囊' },
              ...CAPSULE_ORDER
                .filter(st => (counts[st] ?? 0) > 0 || filterStatus === st)
                .map(st => {
                  const meta = STATUS_META[st]
                  return h('button', {
                    key: st,
                    type: 'button',
                    className: `dsh-it-capsule${filterStatus === st ? ' is-active' : ''}`,
                    'data-st': st,
                    'data-testid': `capsule-${st}`,
                    title: `点击高亮并聚焦「${meta.label}」`,
                    onClick: () => handleCapsuleClick(st),
                  },
                    h('i', { className: 'dot' }),
                    h('span', { className: 'cnt' }, counts[st] ?? 0),
                    h('span', null, meta.short),
                  )
                }),
            ),
          ),

          // Compact Pending-Decision Quick Banner (instant visibility & 1-click fly + open)
          decisionNodes.length > 0 && (() => {
            const curIdx = decisionNodes.findIndex(n => n.id === selectedId)
            const previewNode = curIdx >= 0 ? decisionNodes[curIdx] : decisionNodes[0]
            const nextNode = curIdx >= 0 && decisionNodes.length > 1
              ? decisionNodes[(curIdx + 1) % decisionNodes.length]
              : previewNode
            const previewQ = resolveDisplayDecisionQuestion(previewNode) || previewNode.summary || previewNode.title
            const isAlreadyOpen = curIdx >= 0
            return h('div', { className: 'dsh-it-decision-banner', 'data-testid': 'pending-decision-banner' },
              h('div', { className: 'dsh-it-decision-banner-main' },
                h('div', { className: 'dsh-it-decision-banner-top' },
                  h('span', null, `❓ ${decisionNodes.length} 项待拍板`),
                  h('span', { style: { opacity: 0.7 } }, '·'),
                  h('span', null, previewNode.title),
                ),
                h('div', { className: 'dsh-it-decision-banner-q', title: previewQ }, previewQ),
              ),
              h('button', {
                type: 'button',
                className: 'dsh-it-decision-banner-btn',
                'data-testid': 'btn-jump-pending-decision',
                onClick: () => {
                  setFilterStatus(null)
                  setSelectedId(nextNode.id)
                  focusNodeById(nextNode.id, true)
                },
              }, isAlreadyOpen && decisionNodes.length > 1 ? `下一项 (${curIdx + 1}/${decisionNodes.length}) →` : '去拍板 →'),
            )
          })(),
        ),

        toast && h('div', { className: 'dsh-it-toast', role: 'status' }, toast),

        errorBanner && h('div', {
          style: {
            padding: '7px 12px',
            background: 'rgba(220, 38, 38, 0.12)',
            color: '#b91c1c',
            fontSize: '11px',
            borderBottom: '1px solid rgba(220, 38, 38, 0.25)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          },
        },
          h('span', null, errorBanner),
          h('button', { type: 'button', className: 'dsh-it-btn', onClick: () => setErrorBanner(null) }, '知道了'),
        ),

        // Main Body: 100%-Width Infinite Pan & Zoom Canvas + Zero-Footprint Floating Drawer
        h('div', { className: 'dsh-it-body' },
          h('div', {
            ref: viewportRef,
            className: `dsh-it-viewport${isDragging ? ' is-dragging' : ''}`,
            'data-testid': 'intent-tree-canvas',
            onPointerEnter: handleCanvasPointerEnter,
            onPointerDown: handleCanvasPointerDown,
            onPointerMove: handleCanvasPointerMove,
            onPointerUp: handleCanvasPointerUp,
            onPointerCancel: handleCanvasPointerUp,
            onDoubleClick: handleCanvasDoubleClick,
          },
            // Fine Star-Map Dot-Matrix Background (Tracks Pan & Zoom smoothly!)
            h('div', {
              className: 'dsh-it-dotgrid',
              'aria-hidden': 'true',
              style: {
                backgroundSize: `${gridStep}px ${gridStep}px`,
                backgroundPosition: `${viewport.tx}px ${viewport.ty}px`,
              },
            }),

            !isEmpty && viewportSize.width > 20 && viewportSize.height > 20 && layout.bounds && (() => {
              const bLeft = layout.bounds.x * viewport.scale + viewport.tx
              const bRight = (layout.bounds.x + layout.bounds.w) * viewport.scale + viewport.tx
              const bTop = layout.bounds.y * viewport.scale + viewport.ty
              const bBottom = (layout.bounds.y + layout.bounds.h) * viewport.scale + viewport.ty
              return bRight < 0 || bLeft > viewportSize.width || bBottom < 0 || bTop > viewportSize.height
            })() && h('div', {
              className: 'dsh-it-void-reset-hint',
              'data-testid': 'intent-tree-void-reset-hint',
              'aria-live': 'polite',
            }, '双击背景重置视图'),

            isEmpty
              ? h('div', { className: 'dsh-it-empty', 'data-testid': 'intent-tree-empty' },
                  h('div', { style: { fontSize: '26px' } }, theme === 'garden' ? '❀' : '✦'),
                  h('h4', null,
                    !isGlobalMode && (snapshot?.initialized === false || matchedWorkspaceEntry?.initialized === false) && displayWorkspaceName
                      ? `${displayWorkspaceName} 还没有意图树`
                      : '还没有意图节点',
                  ),
                  h('p', null,
                    '可以直接新建第一个主目标，或在对话中提出需求由助手自动梳理。',
                  ),
                  h('div', { className: 'dsh-it-btn-row' },
                    h('button', {
                      type: 'button',
                      className: 'dsh-it-act-btn primary-amber',
                      onClick: () => openComposer('create', isGlobalMode ? GLOBAL_WORKSPACE_ID : null),
                    }, '＋ 新建主目标'),
                    showFollowSessionBtn
                      ? h('button', {
                          type: 'button',
                          className: 'dsh-it-act-btn secondary-solid',
                          onClick: handleFollowCurrentSession,
                        }, '↩ 回当前会话')
                      : h('button', {
                          type: 'button',
                          className: 'dsh-it-act-btn secondary-solid',
                          disabled: busy,
                          'data-testid': 'btn-seed-demo',
                          onClick: () => runMutation({ action: 'seed_demo' }, '✦ 已载入花铃小院演示意图树'),
                        }, '✦ 载入演示树'),
                  ),
                )
              : h('div', {
                  ref: worldRef,
                  className: `dsh-it-world${viewportAnimating ? ' is-animating' : ''}${isDragging ? ' is-interacting' : ''}`,
                  'data-testid': 'intent-tree-world',
                  'data-layout-dir': layoutDirection,
                  style: {
                    width: `${layout.worldW}px`,
                    height: `${layout.worldH}px`,
                    transform: `translate(${viewport.tx}px, ${viewport.ty}px) scale(${viewport.scale})`,
                  },
                },
                  // Subtle bare caption for unanchored open inspirations (zero boxes, zero band walls)
                  layout.openCaption && h('div', {
                    className: 'dsh-it-open-caption',
                    'data-testid': 'intent-tree-open-caption',
                    style: {
                      left: `${layout.openCaption.x}px`,
                      top: `${layout.openCaption.y}px`,
                    },
                  }, layout.openCaption.text),

                  // Memoized SVG Edges Layer & Interactive Nodes Layer (invariant across pan/zoom!)
                  edgesLayer,
                  nodesLayer,
                  edgeNotesLayer,
                ),

            // Viewport-Space Unscaled Hover Tooltip
            renderHoverBubble(),

            // Bottom-Right Mini Zoom & Navigation Control Bar
            !isEmpty && h('div', {
              className: `dsh-it-zoom-bar${selectedEntry ? ' drawer-open' : ''}`,
              'data-testid': 'intent-tree-zoom-bar',
              onPointerDown: (e) => e.stopPropagation(),
              onClick: (e) => e.stopPropagation(),
            },
              h('button', {
                type: 'button',
                className: 'dsh-it-zoom-btn',
                title: '缩小',
                'aria-label': '缩小画板',
                'data-testid': 'btn-zoom-out',
                onClick: () => zoomByFactor(0.82, null, null, true),
              }, '−'),
              h('button', {
                type: 'button',
                className: 'dsh-it-zoom-btn',
                title: '点击重置 100% 缩放',
                'data-testid': 'btn-zoom-reset',
                onClick: resetZoom100,
              }, `${zoomPct}%`),
              h('button', {
                type: 'button',
                className: 'dsh-it-zoom-btn',
                title: '放大',
                'aria-label': '放大画板',
                'data-testid': 'btn-zoom-in',
                onClick: () => zoomByFactor(1.22, null, null, true),
              }, '+'),
              h('span', { className: 'dsh-it-zoom-sep', 'aria-hidden': 'true' }),
              h('button', {
                type: 'button',
                className: 'dsh-it-zoom-btn',
                title: '全览意图树',
                'data-testid': 'btn-fit-all',
                onClick: () => fitAll(true),
              }, '⌖ 全览'),
              h('button', {
                type: 'button',
                className: 'dsh-it-zoom-btn',
                title: '聚焦活跃节点',
                'data-testid': 'btn-focus-active',
                onClick: () => focusActive(true),
              }, '🎯 活跃'),
            ),
          ),

          // Zero-Footprint Floating Right Drawer & Embedded Lightweight Guild Hub Drawer
          renderDrawer(),
          renderHubDrawer(),
        ),

        renderComposerModal(),

        // Clean Footer Legend (No developer rev noise!)
        h('footer', { className: 'dsh-it-footer' },
          h('div', { className: 'dsh-it-legend' },
            h('span', { className: 'dsh-it-legend-item' }, h('i', { className: 'dsh-it-leg-line' }), '归属'),
            h('span', { className: 'dsh-it-legend-item' }, h('i', { className: 'dsh-it-leg-dash' }), '依赖'),
            h('span', { className: 'dsh-it-legend-item' }, h('i', { className: 'dsh-it-leg-rel' }), '关联'),
            h('span', { className: 'dsh-it-legend-item' }, h('i', { className: 'dsh-it-leg-cloud' }), '开放灵感'),
          ),
          h('span', { className: 'dsh-it-gesture-hint' }, '拖拽平移 · 滚轮缩放 · Esc 收起'),
        ),
      )
    }

    /* ======================================================================
       NATIVE RIGHT SIDEBAR TAB & TITLE ADAPTERS
       ====================================================================== */
    function createRightSidebarTabBody(ctx) {
      return function RightSidebarIntentTreeBody(props) {
        const { useTabInfo, sessionId, useSessions, useWorkspaces } = props || {}
        const info = typeof useTabInfo === 'function' ? useTabInfo() : null
        const effectiveSessionId = sessionId || info?.tab?.sourceSessionId || null
        const tabVisible = info?.tab?.visible ?? true
        const tabActions = info?.tab?.actions ?? null
        return h(IntentTreeApp, {
          ctx,
          sessionId: effectiveSessionId,
          sourceSessionId: info?.tab?.sourceSessionId ?? effectiveSessionId,
          useSessions,
          useWorkspaces,
          tabVisible,
          tabActions,
          preferWide: false,
        })
      }
    }

    function RightSidebarIntentTreeTitle() {
      return h('span', { 'data-sidebar-right-tab-title': '' }, '意图树')
    }

    /* ======================================================================
       CLIENT PLUGIN LIFECYCLE (Single-plugin dispose for all registrations)
       ====================================================================== */
    return {
      inject: ['slots', 'layout'],
      __testHelpers: {
        STATUS_META,
        CAPSULE_ORDER,
        LAYOUT_CONST,
        LAYOUT_DIRECTION_STORAGE_KEY,
        DEFAULT_LAYOUT_DIRECTION,
        MIN_SCALE,
        MAX_SCALE,
        normalizeLayoutDirection,
        computeTreeLayout,
        computeTreeLayoutLR,
        CLIENT_BUILTIN_RULE_ROOTS,
        MAX_FREE_OPEN_VISIBLE,
        GLOBAL_WORKSPACE_ID,
        GLOBAL_VIEW_STORAGE_KEY,
        GLOBAL_TRUNK_ROOT_ID,
        ARCHIVE_WORKSPACES_ROOT_ID,
        MAX_FEDERATED_TRUNK_OPENS,
        parseCrossWorkspaceRef,
        parseFederatedNodeId,
        resolveWorkspaceDisplayName,
        formatCrossRefLabel,
        normalizeGlobalViewState,
        computeWorkspaceStats,
        synthesizeGlobalFederationPayload,
        fetchGlobalFederation,
        apiSaveGlobalViewState,
        fetchHubOverview,
        submitHubInbox,
        routeHubEntry,
        queryHubCrossDomain,
        buildGlobalFederatedViewSnapshot,
        computeClientNodeHeatMap,
        evaluateClientRuleRoots,
        buildCanvasViewSnapshot,
        formatEvidenceList,
        buildCurvePath,
        computeCausalSet,
        computeFitViewportForBox,
        resolveNodeGlyph,
        formatNotifyStatus,
        formatInspectionStatus,
        readLiveMainSessionId,
        readSessionCwd,
        readWorkspacePathForSession,
        readCtxLiveFollowState,
        isClientDispatchableSessionId,
        formatNodeHolderDisplay,
        readRunningSessionIdsFromClientState,
        readSessionTitlesFromClientState,
        computeClientSessionBindings,
        computeHoverBubbleLayout,
        formatAnchorJumpLabel,
        formatAnchorTooltip,
        splitCompositeQuotes,
        findChatElementForAnchor,
        locateAndScrollToAnchor,
        IntentTreeApp,
      },
      apply(ctx) {
        let styleEl = null
        if (typeof document !== 'undefined' && document.head) {
          styleEl = document.querySelector(`style[${STYLE_ATTR}]`)
          if (!styleEl) {
            styleEl = document.createElement('style')
            styleEl.setAttribute(STYLE_ATTR, '1')
            document.head.appendChild(styleEl)
          }
          styleEl.textContent = INTENT_TREE_CSS
        }

        const disposers = []

        const registerRightSidebar = (scope) => {
          const localDisposers = []
          const tabsRegistry = scope.sidebarRightTabs || (typeof scope.get === 'function' ? scope.get('sidebarRightTabs') : null)
          if (tabsRegistry && typeof tabsRegistry.register === 'function') {
            localDisposers.push(
              tabsRegistry.register({
                id: PLUGIN_ID,
                kind: TAB_KIND,
                multiple: false,
                keepMounted: true,
                icon: IntentTreeNavIcon,
                title: () => '意图树',
                guide: [
                  {
                    id: 'workspace-intent-tree',
                    order: 10,
                    title: () => '工作区意图树',
                    description: () => '工作区意图树：一眼看清主线、前置依赖、主题关联、老板拍板与开放灵感',
                    icon: IntentTreeNavIcon,
                  },
                ],
              }),
            )
            localDisposers.push(
              scope.slots.inject('sidebar.right.pane.tab', () =>
                scope.slots.register(
                  { name: 'sidebar.right.pane.tab', key: PLUGIN_ID },
                  createRightSidebarTabBody(scope),
                ),
              ),
            )
            localDisposers.push(
              scope.slots.inject('sidebar.right.pane.tab.title', () =>
                scope.slots.register(
                  { name: 'sidebar.right.pane.tab.title', key: PLUGIN_ID },
                  RightSidebarIntentTreeTitle,
                ),
              ),
            )

            if (typeof window !== 'undefined') {
              window.__DSH_INTENT_TREE_SIDEBAR__ = {
                open: () => {
                  try {
                    const sr = scope.sidebarRight || (typeof scope.get === 'function' ? scope.get('sidebarRight') : null)
                    if (sr && typeof sr.openTab === 'function') {
                      sr.openTab(TAB_KIND)
                      return true
                    }
                  } catch {}
                  return false
                },
                openMain: () => {
                  try {
                    if (ctx.layout && typeof ctx.layout.selectPanel === 'function') {
                      ctx.layout.selectPanel(PANEL_ID)
                      return true
                    }
                  } catch {}
                  return false
                },
              }
            }
          }
          return () => {
            for (const d of localDisposers.reverse()) {
              try { if (typeof d === 'function') d() } catch {}
            }
          }
        }

        if (typeof ctx.inject === 'function') {
          const rightScope = ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
            const dispose = registerRightSidebar(scope)
            if (typeof scope.effect === 'function') {
              scope.effect(() => dispose, 'dsh-workspace-intent-tree.right-sidebar')
            } else {
              disposers.push(dispose)
            }
          })
          if (rightScope && typeof rightScope.dispose === 'function') {
            disposers.push(() => { void rightScope.dispose() })
          }
        } else if (ctx.sidebarRightTabs) {
          disposers.push(registerRightSidebar(ctx))
        }

        disposers.push(
          ctx.slots.inject('main', () =>
            ctx.slots.register(
              { name: 'main', key: PANEL_ID },
              (props) => h(IntentTreeApp, {
                ctx,
                useSessions: props?.useSessions,
                useWorkspaces: props?.useWorkspaces,
                tabVisible: true,
                preferWide: true,
                initialScopeMode: 'global',
              }),
            ),
          ),
        )
        disposers.push(
          ctx.slots.inject('sidebar.panellist', () =>
            ctx.slots.register(
              {
                name: 'sidebar.panellist',
                id: PANEL_ID,
                order: 16,
                label: () => '意图树',
              },
              () => h(IntentTreeNavIcon, { size: 16 }),
            ),
          ),
        )

        return () => {
          for (const d of disposers.reverse()) {
            try { if (typeof d === 'function') d() } catch {}
          }
          if (styleEl && styleEl.parentNode) {
            styleEl.parentNode.removeChild(styleEl)
          }
        }
      },
    }
  },
})
