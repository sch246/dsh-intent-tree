window.__ModuleLoader__.load({
  id: '@local/dsh-guild',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo, useRef, useCallback } = React

    const PANEL_ID = 'dsh-guild'
    const STYLE_ATTR = 'data-dsh-guild-styles'

    const GUILD_CSS = `
.dsh-guild-app {
  --guild-text: var(--dsw-alias-label-primary, #1f2328);
  --guild-muted: var(--dsw-alias-label-secondary, #59636e);
  --guild-subtle: var(--dsw-alias-label-tertiary, #8c959f);
  --guild-rule: var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  --guild-rule-strong: var(--dsw-alias-border-l3, rgba(127, 127, 127, 0.36));
  --guild-hover: var(--dsw-alias-interactive-bg-hover, rgba(127, 127, 127, 0.08));
  --guild-active-bg: var(--dsw-alias-interactive-bg-active, rgba(127, 127, 127, 0.14));
  --guild-panel: var(--dsw-alias-bg-layer-1, #ffffff);
  --guild-surface: var(--dsw-alias-bg-layer-2, #f8fafc);
  --guild-card-bg: var(--dsw-alias-bg-layer-1, #ffffff);
  --guild-mask: var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.48));
  --guild-btn-fill: var(--dsw-alias-button-primary-fill, #1f2328);
  --guild-btn-hover: var(--dsw-alias-button-primary-hover, #32383f);
  --guild-btn-fg: var(--dsw-alias-label-primary-foreground, #ffffff);

  /* Vivid semantic status palette (auto-harmonized via color-mix on light & dark themes) */
  --guild-c-running: var(--dsw-alias-state-success-primary, #10b981);
  --guild-c-active: var(--dsw-alias-state-business-primary, #2563eb);
  --guild-c-pool: #0284c7;
  --guild-c-blocked: var(--dsw-alias-state-warn-primary, #d97706);
  --guild-c-pending: #6366f1;
  --guild-c-corr: var(--dsw-alias-state-done-primary, #8b5cf6);
  --guild-c-done: #16a34a;
  --guild-c-error: var(--dsw-alias-state-error-primary, #dc2626);
  --guild-c-root: #475569;

  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--guild-panel);
  color: var(--guild-text);
  container: guild / inline-size;
  font-size: 13px;
  line-height: 1.45;
}

@keyframes dsh-guild-pulse {
  0% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--guild-c-running) 55%, transparent); }
  70% { box-shadow: 0 0 0 6px color-mix(in srgb, var(--guild-c-running) 0%, transparent); }
  100% { box-shadow: 0 0 0 0 color-mix(in srgb, var(--guild-c-running) 0%, transparent); }
}

/* ---- Top Header Bar ---- */
.dsh-guild-topbar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 20px;
  border-bottom: 1px solid var(--guild-rule);
  background: var(--guild-panel);
  flex-wrap: wrap;
  z-index: 4;
}

.dsh-guild-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dsh-guild-brand-emblem {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: color-mix(in srgb, #3b6ea5 14%, var(--guild-card-bg));
  border: 1px solid color-mix(in srgb, #3b6ea5 30%, var(--guild-rule));
  color: #3b6ea5;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.dsh-guild-title-wrap {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-guild-title {
  margin: 0;
  font-size: 16px;
  line-height: 20px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--guild-text);
}

.dsh-guild-subtitle {
  font-size: 11.5px;
  line-height: 16px;
  color: var(--guild-subtle);
}

.dsh-guild-top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-guild-search-wrap {
  position: relative;
  display: flex;
  align-items: center;
}

.dsh-guild-search-icon {
  position: absolute;
  left: 9px;
  color: var(--guild-subtle);
  pointer-events: none;
  display: flex;
  align-items: center;
}

.dsh-guild-search {
  width: 196px;
  height: 32px;
  padding: 0 26px 0 28px;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-text) 3%, var(--guild-panel));
  color: var(--guild-text);
  font-size: 12.5px;
  outline: none;
  transition: border-color 120ms ease, width 150ms ease;
}

.dsh-guild-search:focus {
  border-color: var(--guild-c-active);
  width: 230px;
}

.dsh-guild-search::placeholder {
  color: var(--guild-subtle);
}

.dsh-guild-search-clear {
  position: absolute;
  right: 6px;
  border: none;
  background: transparent;
  color: var(--guild-subtle);
  cursor: pointer;
  padding: 2px 4px;
  font-size: 12px;
  line-height: 1;
}

.dsh-guild-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: var(--guild-card-bg);
  color: var(--guild-text);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, transform 80ms ease;
}

.dsh-guild-btn:hover:not(:disabled) {
  background: var(--guild-hover);
  border-color: var(--guild-rule-strong);
}

.dsh-guild-btn:disabled {
  opacity: 0.52;
  cursor: not-allowed;
}

.dsh-guild-btn.is-primary {
  background: var(--guild-btn-fill);
  color: var(--guild-btn-fg);
  border-color: transparent;
}

.dsh-guild-btn.is-primary:hover:not(:disabled) {
  background: var(--guild-btn-hover);
}

.dsh-guild-btn.is-accent {
  background: color-mix(in srgb, var(--guild-c-pool) 14%, var(--guild-card-bg));
  color: var(--guild-c-pool);
  border-color: color-mix(in srgb, var(--guild-c-pool) 38%, var(--guild-rule));
}

.dsh-guild-btn.is-accent:hover:not(:disabled) {
  background: color-mix(in srgb, var(--guild-c-pool) 22%, var(--guild-card-bg));
}

.dsh-guild-btn.is-pending {
  background: color-mix(in srgb, var(--guild-c-pending) 14%, var(--guild-card-bg));
  color: var(--guild-c-pending);
  border-color: color-mix(in srgb, var(--guild-c-pending) 38%, var(--guild-rule));
}

.dsh-guild-btn.is-pending:hover:not(:disabled) {
  background: color-mix(in srgb, var(--guild-c-pending) 22%, var(--guild-card-bg));
}

.dsh-guild-btn.is-warn {
  background: color-mix(in srgb, var(--guild-c-blocked) 12%, var(--guild-card-bg));
  color: var(--guild-c-blocked);
  border-color: color-mix(in srgb, var(--guild-c-blocked) 38%, var(--guild-rule));
}

.dsh-guild-btn.is-danger {
  color: var(--guild-c-error);
  border-color: color-mix(in srgb, var(--guild-c-error) 35%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-error) 7%, var(--guild-card-bg));
}

.dsh-guild-btn.is-danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--guild-c-error) 14%, var(--guild-card-bg));
}

.dsh-guild-btn.is-sm {
  height: 26px;
  padding: 0 9px;
  font-size: 11.5px;
  border-radius: 6px;
}

.dsh-guild-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 32px;
  width: 32px;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: transparent;
  color: var(--guild-muted);
  cursor: pointer;
}

.dsh-guild-icon-btn:hover {
  background: var(--guild-hover);
  color: var(--guild-text);
}

.dsh-guild-fd-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 32px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-text) 3%, var(--guild-card-bg));
  color: var(--guild-text);
  font-size: 12px;
  cursor: pointer;
  max-width: 260px;
}

.dsh-guild-fd-pill:hover {
  background: var(--guild-hover);
  border-color: var(--guild-rule-strong);
}

.dsh-guild-fd-pill.has-alert {
  border-color: color-mix(in srgb, var(--guild-c-blocked) 50%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-blocked) 10%, var(--guild-card-bg));
}

.dsh-guild-fd-pill-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---- Status Filter Ribbon ---- */
.dsh-guild-ribbon {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 20px;
  border-bottom: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-text) 2%, var(--guild-panel));
  flex-wrap: wrap;
}

.dsh-guild-pills {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-guild-filter-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--guild-rule);
  background: var(--guild-card-bg);
  color: var(--guild-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  transition: all 120ms ease;
}

.dsh-guild-filter-pill:hover {
  color: var(--guild-text);
  border-color: var(--guild-rule-strong);
}

.dsh-guild-filter-pill[aria-pressed="true"] {
  background: var(--guild-btn-fill);
  color: var(--guild-btn-fg);
  border-color: transparent;
}

.dsh-guild-filter-pill[aria-pressed="true"] .dsh-guild-pill-dot {
  box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.45);
}

.dsh-guild-pill-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.dsh-guild-pill-dot.is-running { background: var(--guild-c-running); }
.dsh-guild-pill-dot.is-pool { background: var(--guild-c-pool); }
.dsh-guild-pill-dot.is-blocked { background: var(--guild-c-blocked); }
.dsh-guild-pill-dot.is-pending { background: var(--guild-c-pending); }
.dsh-guild-pill-dot.is-corr { background: var(--guild-c-corr); }

.dsh-guild-pill-count {
  opacity: 0.78;
  font-weight: 600;
}

.dsh-guild-session-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--guild-c-active) 12%, var(--guild-card-bg));
  border: 1px solid color-mix(in srgb, var(--guild-c-active) 35%, var(--guild-rule));
  color: var(--guild-text);
  font-size: 12px;
}

.dsh-guild-session-chip button {
  border: none;
  background: transparent;
  color: var(--guild-muted);
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
}

/* ---- Toast / Feedback Banner ---- */
.dsh-guild-toast {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 20px;
  border-bottom: 1px solid color-mix(in srgb, var(--guild-c-active) 28%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-active) 9%, var(--guild-panel));
  color: var(--guild-text);
  font-size: 12.5px;
}

.dsh-guild-toast.is-error {
  border-bottom-color: color-mix(in srgb, var(--guild-c-error) 35%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-error) 9%, var(--guild-panel));
}

.dsh-guild-toast-msg {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.dsh-guild-toast-close {
  flex: none;
  border: none;
  background: transparent;
  color: var(--guild-muted);
  cursor: pointer;
  width: 26px;
  height: 26px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.dsh-guild-toast-close:hover {
  background: var(--guild-hover);
  color: var(--guild-text);
}

/* ---- Main Master-Detail Split ---- */
.dsh-guild-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
}

.dsh-guild-canvas-pane {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 20px 22px 48px;
  background-color: color-mix(in srgb, var(--guild-text) 2.2%, var(--guild-panel));
  background-image: radial-gradient(color-mix(in srgb, var(--guild-text) 11%, transparent) 1px, transparent 1px);
  background-size: 18px 18px;
}

/* ---- Pending Attention Strip ---- */
.dsh-guild-pending-strip {
  margin-bottom: 18px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--guild-c-pending) 35%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-pending) 8%, var(--guild-card-bg));
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-guild-pending-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--guild-c-pending);
}

.dsh-guild-pending-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--guild-card-bg);
  border: 1px solid var(--guild-rule);
  flex-wrap: wrap;
}

.dsh-guild-pending-info {
  min-width: 0;
  flex: 1;
}

.dsh-guild-pending-title {
  font-size: 13px;
  font-weight: 500;
  color: var(--guild-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-guild-pending-sub {
  font-size: 11.5px;
  color: var(--guild-muted);
  margin-top: 2px;
}

/* ---- Visual Intent Tree Section ---- */
.dsh-guild-tree-card {
  margin-bottom: 20px;
  border-radius: 14px;
  border: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-card-bg) 92%, transparent);
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.04);
  overflow: hidden;
}

.dsh-guild-tree-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border-bottom: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-text) 2.5%, var(--guild-card-bg));
  flex-wrap: wrap;
}

.dsh-guild-tree-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.dsh-guild-tree-tag {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--guild-c-root) 14%, var(--guild-card-bg));
  color: var(--guild-muted);
  flex: none;
}

.dsh-guild-tree-name {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--guild-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
  border: none;
  background: transparent;
  padding: 0;
  text-align: left;
}

.dsh-guild-tree-name:hover {
  color: var(--guild-c-active);
}

.dsh-guild-tree-metrics {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  color: var(--guild-muted);
  font-variant-numeric: tabular-nums;
}

.dsh-guild-graph-scroll {
  overflow-x: auto;
  overflow-y: hidden;
  padding: 18px 20px 22px;
}

.dsh-guild-graph-stage {
  position: relative;
}

.dsh-guild-graph-svg {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
}

/* ---- Graph Node Card ---- */
.dsh-guild-node {
  position: absolute;
  box-sizing: border-box;
  border-radius: 11px;
  border: 1.5px solid var(--guild-rule);
  background: var(--guild-card-bg);
  color: var(--guild-text);
  padding: 10px 12px 10px 14px;
  cursor: pointer;
  text-align: left;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 6px;
  overflow: hidden;
  transition: transform 120ms ease, box-shadow 140ms ease, border-color 140ms ease, background 140ms ease;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
}

.dsh-guild-node::before {
  content: '';
  position: absolute;
  left: 0;
  top: 0;
  bottom: 0;
  width: 4px;
  background: var(--node-accent, var(--guild-rule-strong));
}

.dsh-guild-node:hover {
  transform: translateY(-1px);
  box-shadow: 0 6px 16px rgba(0, 0, 0, 0.09);
  border-color: color-mix(in srgb, var(--node-accent, var(--guild-c-active)) 55%, var(--guild-rule));
}

.dsh-guild-node.is-selected {
  border-color: var(--node-accent, var(--guild-c-active));
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--node-accent, var(--guild-c-active)) 22%, transparent), 0 6px 16px rgba(0, 0, 0, 0.08);
}

.dsh-guild-node.is-dimmed {
  opacity: 0.42;
}

.dsh-guild-node.state-root {
  --node-accent: #475569;
  background: color-mix(in srgb, #475569 5%, var(--guild-card-bg));
}

.dsh-guild-node.state-running {
  --node-accent: var(--guild-c-running);
  border-color: color-mix(in srgb, var(--guild-c-running) 42%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-running) 5%, var(--guild-card-bg));
}

.dsh-guild-node.state-active {
  --node-accent: var(--guild-c-active);
  border-color: color-mix(in srgb, var(--guild-c-active) 35%, var(--guild-rule));
}

.dsh-guild-node.state-pool {
  --node-accent: var(--guild-c-pool);
  border-style: dashed;
  border-color: color-mix(in srgb, var(--guild-c-pool) 48%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-pool) 5%, var(--guild-card-bg));
}

.dsh-guild-node.state-blocked {
  --node-accent: var(--guild-c-blocked);
  border-color: color-mix(in srgb, var(--guild-c-blocked) 50%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-blocked) 7%, var(--guild-card-bg));
}

.dsh-guild-node.state-pending {
  --node-accent: var(--guild-c-pending);
  border-color: color-mix(in srgb, var(--guild-c-pending) 50%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-pending) 6%, var(--guild-card-bg));
}

.dsh-guild-node.state-done {
  --node-accent: var(--guild-c-done);
  border-color: color-mix(in srgb, var(--guild-c-done) 30%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-done) 4.5%, var(--guild-card-bg));
}

.dsh-guild-node.state-failed {
  --node-accent: var(--guild-c-error);
  border-color: color-mix(in srgb, var(--guild-c-error) 36%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-error) 5%, var(--guild-card-bg));
}

.dsh-guild-node.is-compact {
  padding: 7px 10px 7px 13px;
  justify-content: center;
}

.dsh-guild-node-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.dsh-guild-status-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  white-space: nowrap;
  background: color-mix(in srgb, var(--badge-c, var(--guild-muted)) 13%, var(--guild-card-bg));
  color: var(--badge-c, var(--guild-muted));
}

.dsh-guild-pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--guild-c-running);
  animation: dsh-guild-pulse 1.8s infinite;
  flex: none;
}

.dsh-guild-node-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
}

.dsh-guild-micro-pill {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  line-height: 15px;
  white-space: nowrap;
}

.dsh-guild-micro-pill.is-corr {
  background: color-mix(in srgb, var(--guild-c-corr) 15%, var(--guild-card-bg));
  color: var(--guild-c-corr);
}

.dsh-guild-micro-pill.is-pending {
  background: color-mix(in srgb, var(--guild-c-pending) 16%, var(--guild-card-bg));
  color: var(--guild-c-pending);
}

.dsh-guild-micro-pill.is-blocked {
  background: color-mix(in srgb, var(--guild-c-blocked) 16%, var(--guild-card-bg));
  color: var(--guild-c-blocked);
}

.dsh-guild-node-title {
  font-size: 13px;
  line-height: 18px;
  font-weight: 600;
  color: var(--guild-text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}

.dsh-guild-node-compact-row {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.dsh-guild-node-compact-title {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--guild-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.dsh-guild-node-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
  color: var(--guild-muted);
  min-width: 0;
}

.dsh-guild-holder-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 155px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--guild-muted);
}

.dsh-guild-blocker-snippet {
  font-size: 11px;
  color: var(--guild-c-blocked);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.dsh-guild-quick-claim {
  border: 1px solid color-mix(in srgb, var(--guild-c-pool) 42%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-pool) 13%, var(--guild-card-bg));
  color: var(--guild-c-pool);
  border-radius: 6px;
  padding: 2px 7px;
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  flex: none;
}

.dsh-guild-quick-claim:hover {
  background: color-mix(in srgb, var(--guild-c-pool) 24%, var(--guild-card-bg));
}

/* ---- Pool & Completed Secondary Sections ---- */
.dsh-guild-sub-section {
  margin-top: 22px;
}

.dsh-guild-sub-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.dsh-guild-sub-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--guild-text);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.dsh-guild-pool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 10px;
}

.dsh-guild-pool-card {
  position: relative;
  border-radius: 11px;
  border: 1.5px dashed color-mix(in srgb, var(--guild-c-pool) 45%, var(--guild-rule));
  background: var(--guild-card-bg);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  cursor: pointer;
  transition: transform 110ms ease, box-shadow 120ms ease;
}

.dsh-guild-pool-card.is-blocked {
  border-style: solid;
  border-color: color-mix(in srgb, var(--guild-c-blocked) 45%, var(--guild-rule));
  background: color-mix(in srgb, var(--guild-c-blocked) 5%, var(--guild-card-bg));
}

.dsh-guild-pool-card:hover {
  transform: translateY(-1px);
  box-shadow: 0 5px 14px rgba(0, 0, 0, 0.06);
}

/* ---- Right Slide-Over Detail Drawer ---- */
.dsh-guild-drawer {
  width: 430px;
  max-width: 100%;
  flex: none;
  border-left: 1px solid var(--guild-rule);
  background: var(--guild-panel);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  z-index: 6;
  box-shadow: -8px 0 24px rgba(0, 0, 0, 0.07);
}

@container guild (width < 920px) {
  .dsh-guild-drawer {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(430px, 100%);
  }
}

.dsh-guild-drawer-head {
  flex: none;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 16px 12px;
  border-bottom: 1px solid var(--guild-rule);
}

.dsh-guild-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.dsh-guild-drawer-title {
  margin: 0;
  font-size: 15px;
  line-height: 22px;
  font-weight: 600;
  color: var(--guild-text);
  word-break: break-word;
}

.dsh-guild-meta-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 11.5px;
  color: var(--guild-muted);
}

.dsh-guild-mono {
  font-family: var(--dsw-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px;
}

.dsh-guild-action-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.dsh-guild-section-box {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-guild-section-label {
  font-size: 11.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--guild-subtle);
}

.dsh-guild-crumb-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-guild-crumb-btn {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 10px;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: color-mix(in srgb, var(--guild-text) 2%, var(--guild-card-bg));
  color: var(--guild-text);
  text-align: left;
  cursor: pointer;
  font-size: 12.5px;
}

.dsh-guild-crumb-btn:hover {
  background: var(--guild-hover);
  border-color: var(--guild-rule-strong);
}

.dsh-guild-crumb-role {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  color: var(--guild-subtle);
  min-width: 52px;
}

.dsh-guild-alert-box {
  padding: 10px 12px;
  border-radius: 9px;
  border: 1px solid color-mix(in srgb, var(--box-c, var(--guild-c-blocked)) 38%, var(--guild-rule));
  background: color-mix(in srgb, var(--box-c, var(--guild-c-blocked)) 9%, var(--guild-card-bg));
  font-size: 12.5px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dsh-guild-quote {
  margin: 0;
  padding: 8px 12px;
  border-left: 3px solid var(--guild-rule-strong);
  background: color-mix(in srgb, var(--guild-text) 3%, var(--guild-card-bg));
  border-radius: 0 8px 8px 0;
  font-size: 12.5px;
  line-height: 19px;
  white-space: pre-wrap;
  word-break: break-word;
  color: var(--guild-text);
}

.dsh-guild-inline-form {
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--guild-rule-strong);
  background: color-mix(in srgb, var(--guild-text) 2.5%, var(--guild-card-bg));
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dsh-guild-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.dsh-guild-field label {
  font-size: 12px;
  font-weight: 500;
  color: var(--guild-muted);
}

.dsh-guild-input,
.dsh-guild-select,
.dsh-guild-textarea {
  width: 100%;
  box-sizing: border-box;
  border-radius: 8px;
  border: 1px solid var(--guild-rule);
  background: var(--guild-panel);
  color: var(--guild-text);
  font-family: inherit;
  font-size: 13px;
  padding: 7px 10px;
  outline: none;
}

.dsh-guild-input:focus,
.dsh-guild-select:focus,
.dsh-guild-textarea:focus {
  border-color: var(--guild-c-active);
}

.dsh-guild-textarea {
  min-height: 68px;
  resize: vertical;
  line-height: 19px;
}

.dsh-guild-check-row {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  font-size: 12.5px;
  cursor: pointer;
}

.dsh-guild-check-row input[type="checkbox"] {
  margin-top: 2px;
  flex: none;
}

.dsh-guild-hint {
  font-size: 11.5px;
  color: var(--guild-muted);
  line-height: 17px;
}

/* ---- Modal Backdrop & Card ---- */
.dsh-guild-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: var(--guild-mask);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.dsh-guild-modal {
  width: min(500px, 100%);
  max-height: 88vh;
  overflow-y: auto;
  border-radius: 14px;
  background: var(--guild-panel);
  border: 1px solid var(--guild-rule);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dsh-guild-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dsh-guild-modal-title {
  margin: 0;
  font-size: 15.5px;
  font-weight: 600;
  color: var(--guild-text);
}

.dsh-guild-modal-foot {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 4px;
}

.dsh-guild-progress-bar {
  height: 7px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--guild-text) 10%, transparent);
  overflow: hidden;
}

.dsh-guild-progress-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--guild-c-active);
  transition: width 180ms ease;
}

.dsh-guild-empty-box {
  padding: 40px 24px;
  text-align: center;
  border-radius: 12px;
  border: 1px dashed var(--guild-rule);
  background: var(--guild-card-bg);
  color: var(--guild-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

/* ---- Sidebar Integration Styles ---- */
.dsh-guild-row-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 15px;
  height: 15px;
  flex-shrink: 0;
  pointer-events: none;
}

.dsh-guild-hover-card {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(127, 127, 127, 0.22));
  font-size: 12px;
  line-height: 17px;
  color: var(--dsw-alias-label-secondary, #59636e);
}

.dsh-guild-hover-title {
  font-weight: 500;
  color: var(--dsw-alias-label-primary, #1f2328);
  margin-bottom: 2px;
}

.dsh-guild-app.is-embedded {
  flex: 1;
  min-height: 0;
  height: auto;
}

/* ======================================================================
   INTENT TREE · GUILD HUB (Warm Botanical Parchment / Night Ledger)
   ====================================================================== */
.dsh-hub-app {
  --hub-font-sans: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "WenQuanYi Zen Hei", system-ui, -apple-system, sans-serif;
  --hub-font-mono: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;

  /* Default Light: 手账庭院 (Botanical Parchment) */
  --hub-shell-bg: linear-gradient(180deg, #fcf9f2 0%, #f7f1e5 56%, #f2eadb 100%);
  --hub-chrome-bg: rgba(252, 249, 242, 0.96);
  --hub-card-bg: rgba(255, 253, 248, 0.92);
  --hub-card-subtle: rgba(148, 126, 92, 0.065);
  --hub-input-bg: #fffdf9;
  --hub-border: #e3dac8;
  --hub-border-strong: #cfc1a7;
  --hub-text: #2d251c;
  --hub-text-2: #685c4d;
  --hub-text-muted: #938572;
  --hub-gold: #a97728;
  --hub-gold-soft: rgba(176, 128, 48, 0.13);
  --hub-gold-border: rgba(176, 128, 48, 0.34);
  --hub-hover: rgba(148, 126, 92, 0.10);
  --hub-shadow: 0 2px 10px rgba(64, 48, 26, 0.05);
  --hub-shadow-hover: 0 6px 18px rgba(64, 48, 26, 0.09);

  --hub-c-done: #1d8a64;
  --hub-c-active: #2a7bb0;
  --hub-c-decision: #c96f0e;
  --hub-c-corr: #844cb6;
  --hub-c-blocked: #b84452;
  --hub-c-muted: #8a7c69;

  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  font-family: var(--hub-font-sans);
  font-size: 13px;
  line-height: 1.5;
  color: var(--hub-text);
  background: var(--hub-shell-bg);
  container: guildhub / inline-size;
  -webkit-font-smoothing: antialiased;
  box-sizing: border-box;
}

.dsh-hub-app *, .dsh-hub-app *::before, .dsh-hub-app *::after {
  box-sizing: border-box;
}

.dsh-hub-app[data-hub-theme="starlight"] {
  --hub-shell-bg: linear-gradient(180deg, #101729 0%, #0b1120 56%, #090e1b 100%);
  --hub-chrome-bg: rgba(14, 21, 38, 0.95);
  --hub-card-bg: rgba(19, 28, 49, 0.88);
  --hub-card-subtle: rgba(148, 175, 224, 0.07);
  --hub-input-bg: rgba(15, 23, 42, 0.92);
  --hub-border: rgba(148, 175, 224, 0.18);
  --hub-border-strong: rgba(230, 195, 115, 0.34);
  --hub-text: #edf2fc;
  --hub-text-2: #a5b4d2;
  --hub-text-muted: #7688ab;
  --hub-gold: #e6c373;
  --hub-gold-soft: rgba(230, 195, 115, 0.15);
  --hub-gold-border: rgba(230, 195, 115, 0.36);
  --hub-hover: rgba(164, 188, 232, 0.11);
  --hub-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  --hub-shadow-hover: 0 8px 22px rgba(0, 0, 0, 0.42);

  --hub-c-done: #34d399;
  --hub-c-active: #60c6ff;
  --hub-c-decision: #fbbf24;
  --hub-c-corr: #c084fc;
  --hub-c-blocked: #f87171;
  --hub-c-muted: #8495b8;
}

/* Header & Navigation */
.dsh-hub-header {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 18px;
  background: var(--hub-chrome-bg);
  border-bottom: 1px solid var(--hub-border);
  backdrop-filter: blur(10px);
  flex-wrap: wrap;
  z-index: 6;
}

.dsh-hub-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.dsh-hub-sigil {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--hub-gold-soft);
  border: 1px solid var(--hub-gold-border);
  color: var(--hub-gold);
  display: grid;
  place-items: center;
  flex: none;
}

.dsh-hub-title-wrap {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.dsh-hub-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.01em;
  color: var(--hub-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-hub-subtitle {
  font-size: 11.5px;
  color: var(--hub-text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dsh-hub-nav-group {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-hub-tabs {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: var(--hub-card-subtle);
  border: 1px solid var(--hub-border);
}

.dsh-hub-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 11px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--hub-text-2);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}

.dsh-hub-tab:hover {
  color: var(--hub-text);
  background: var(--hub-hover);
}

.dsh-hub-tab.is-active {
  background: var(--hub-card-bg);
  color: var(--hub-text);
  font-weight: 600;
  border-color: var(--hub-border);
  box-shadow: 0 1px 4px rgba(64, 48, 26, 0.08);
}

.dsh-hub-tab-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 5px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  background: var(--hub-gold-soft);
  color: var(--hub-gold);
}

/* Hub Buttons & Pills */
.dsh-hub-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  color: var(--hub-text);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}

.dsh-hub-btn:hover:not(:disabled) {
  background: var(--hub-hover);
  border-color: var(--hub-border-strong);
}

.dsh-hub-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.dsh-hub-btn.is-primary {
  background: var(--hub-gold);
  border-color: transparent;
  color: #fffdf9;
  font-weight: 600;
}

.dsh-hub-app[data-hub-theme="starlight"] .dsh-hub-btn.is-primary {
  color: #161108;
}

.dsh-hub-btn.is-primary:hover:not(:disabled) {
  filter: brightness(1.06);
}

.dsh-hub-btn.is-ghost {
  background: transparent;
  border-color: transparent;
  color: var(--hub-text-2);
}

.dsh-hub-btn.is-ghost:hover:not(:disabled) {
  background: var(--hub-hover);
  color: var(--hub-text);
}

.dsh-hub-btn.is-xs {
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
  border-radius: 6px;
}

.dsh-hub-icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  color: var(--hub-text-2);
  cursor: pointer;
  transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
}

.dsh-hub-icon-btn:hover {
  background: var(--hub-hover);
  color: var(--hub-text);
  border-color: var(--hub-border-strong);
}

/* Quick Drop + Piercing Search Dock */
.dsh-hub-dock {
  flex: none;
  padding: 12px 18px 10px;
  border-bottom: 1px solid var(--hub-border);
  background: color-mix(in srgb, var(--hub-chrome-bg) 88%, transparent);
  display: flex;
  flex-direction: column;
  gap: 9px;
}

.dsh-hub-dock-inputs {
  display: grid;
  grid-template-columns: minmax(260px, 1.45fr) minmax(220px, 1fr);
  gap: 10px;
  align-items: stretch;
}

@container guildhub (max-width: 760px) {
  .dsh-hub-dock-inputs {
    grid-template-columns: 1fr;
  }
}

.dsh-hub-drop-box {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px 4px 12px;
  border-radius: 10px;
  border: 1px solid var(--hub-gold-border);
  background: var(--hub-input-bg);
  box-shadow: 0 1px 4px rgba(169, 119, 40, 0.08);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.dsh-hub-drop-box:focus-within {
  border-color: var(--hub-gold);
  box-shadow: 0 0 0 3px var(--hub-gold-soft);
}

.dsh-hub-drop-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--hub-text);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  padding: 5px 0;
  outline: none;
}

.dsh-hub-drop-input::placeholder {
  color: var(--hub-text-muted);
}

.dsh-hub-search-box {
  position: relative;
  display: flex;
  align-items: center;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid var(--hub-border);
  background: var(--hub-input-bg);
  transition: border-color 140ms ease, box-shadow 140ms ease;
}

.dsh-hub-search-box:focus-within {
  border-color: var(--hub-c-active);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--hub-c-active) 14%, transparent);
}

.dsh-hub-search-icon {
  color: var(--hub-text-muted);
  display: inline-flex;
  align-items: center;
  margin-right: 7px;
  flex: none;
}

.dsh-hub-search-input {
  flex: 1;
  min-width: 0;
  border: none;
  background: transparent;
  color: var(--hub-text);
  font-family: inherit;
  font-size: 12.5px;
  padding: 7px 0;
  outline: none;
}

.dsh-hub-search-input::placeholder {
  color: var(--hub-text-muted);
}

.dsh-hub-search-clear {
  border: none;
  background: transparent;
  color: var(--hub-text-muted);
  cursor: pointer;
  padding: 2px 5px;
  font-size: 14px;
  line-height: 1;
  border-radius: 4px;
}

.dsh-hub-search-clear:hover {
  color: var(--hub-text);
  background: var(--hub-hover);
}

/* Adapter Strip */
.dsh-hub-adapters {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.dsh-hub-adapter-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  font-size: 11.5px;
  color: var(--hub-text-2);
}

.dsh-hub-adapter-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--hub-c-done);
  flex: none;
}

.dsh-hub-adapter-role {
  font-size: 10.5px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--hub-gold-soft);
  color: var(--hub-gold);
  font-weight: 600;
}

.dsh-hub-adapter-summary {
  color: var(--hub-text-muted);
}

/* Fallback & Toast Banners */
.dsh-hub-banner {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 18px;
  border-bottom: 1px solid var(--hub-gold-border);
  background: var(--hub-gold-soft);
  color: var(--hub-text);
  font-size: 12.5px;
  flex-wrap: wrap;
}

.dsh-hub-banner.is-error {
  border-bottom-color: color-mix(in srgb, var(--hub-c-blocked) 40%, var(--hub-border));
  background: color-mix(in srgb, var(--hub-c-blocked) 10%, var(--hub-card-bg));
}

.dsh-hub-banner-text {
  flex: 1;
  min-width: 200px;
}

/* Scrollable Main Content */
.dsh-hub-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 16px 18px 40px;
}

/* Piercing Search Overlay Panel */
.dsh-hub-search-panel {
  margin-bottom: 16px;
  border-radius: 12px;
  border: 1px solid color-mix(in srgb, var(--hub-c-active) 34%, var(--hub-border));
  background: var(--hub-card-bg);
  box-shadow: var(--hub-shadow);
  overflow: hidden;
}

.dsh-hub-search-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--hub-border);
  background: color-mix(in srgb, var(--hub-c-active) 7%, var(--hub-card-bg));
  font-size: 12px;
  font-weight: 600;
  color: var(--hub-text);
}

.dsh-hub-hit-list {
  display: flex;
  flex-direction: column;
}

.dsh-hub-hit-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--hub-border);
}

.dsh-hub-hit-row:last-child {
  border-bottom: none;
}

.dsh-hub-hit-main {
  flex: 1;
  min-width: 0;
}

.dsh-hub-hit-title-row {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.dsh-hub-hit-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--hub-text);
  word-break: break-word;
}

.dsh-hub-hit-excerpt {
  margin-top: 3px;
  font-size: 12px;
  color: var(--hub-text-2);
  word-break: break-word;
}

.dsh-hub-hit-meta {
  margin-top: 3px;
  font-size: 11px;
  color: var(--hub-text-muted);
  font-family: var(--hub-font-mono);
}

/* Two-column Hub Grid */
.dsh-hub-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.32fr) minmax(300px, 1fr);
  gap: 18px;
  align-items: start;
}

.dsh-hub-grid.is-even {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
}

@container guildhub (max-width: 880px) {
  .dsh-hub-grid,
  .dsh-hub-grid.is-even {
    grid-template-columns: 1fr;
  }
}

.dsh-hub-col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

/* Section Card Shell */
.dsh-hub-section {
  border-radius: 13px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  box-shadow: var(--hub-shadow);
  overflow: hidden;
}

.dsh-hub-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--hub-border);
  background: var(--hub-card-subtle);
  flex-wrap: wrap;
}

.dsh-hub-section-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 13.5px;
  font-weight: 700;
  color: var(--hub-text);
}

.dsh-hub-section-sub {
  font-size: 11.5px;
  color: var(--hub-text-muted);
}

.dsh-hub-section-body {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Inbox Entry Card */
.dsh-hub-entry {
  border-radius: 10px;
  border: 1px solid var(--hub-border);
  background: var(--hub-input-bg);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  transition: border-color 130ms ease, box-shadow 130ms ease;
}

.dsh-hub-entry:hover {
  border-color: var(--hub-border-strong);
  box-shadow: var(--hub-shadow-hover);
}

.dsh-hub-entry-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-hub-entry-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.dsh-hub-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  line-height: 16px;
  background: var(--hub-card-subtle);
  color: var(--hub-text-2);
  border: 1px solid var(--hub-border);
}

.dsh-hub-badge.is-gold {
  background: var(--hub-gold-soft);
  color: var(--hub-gold);
  border-color: var(--hub-gold-border);
}

.dsh-hub-badge.is-active {
  background: color-mix(in srgb, var(--hub-c-active) 13%, var(--hub-card-bg));
  color: var(--hub-c-active);
  border-color: color-mix(in srgb, var(--hub-c-active) 34%, var(--hub-border));
}

.dsh-hub-badge.is-done {
  background: color-mix(in srgb, var(--hub-c-done) 13%, var(--hub-card-bg));
  color: var(--hub-c-done);
  border-color: color-mix(in srgb, var(--hub-c-done) 34%, var(--hub-border));
}

.dsh-hub-badge.is-decision {
  background: color-mix(in srgb, var(--hub-c-decision) 15%, var(--hub-card-bg));
  color: var(--hub-c-decision);
  border-color: color-mix(in srgb, var(--hub-c-decision) 38%, var(--hub-border));
}

.dsh-hub-badge.is-missing {
  background: color-mix(in srgb, var(--hub-c-muted) 12%, var(--hub-card-bg));
  color: var(--hub-text-muted);
  border-color: var(--hub-border);
}

.dsh-hub-entry-title {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--hub-text);
  word-break: break-word;
}

.dsh-hub-entry-text {
  font-size: 12.5px;
  color: var(--hub-text-2);
  white-space: pre-wrap;
  word-break: break-word;
}

.dsh-hub-entry-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-hub-action-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

/* Inline Route Box */
.dsh-hub-route-box {
  margin-top: 2px;
  padding: 10px 11px;
  border-radius: 9px;
  border: 1px solid var(--hub-gold-border);
  background: var(--hub-card-subtle);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-hub-sink-pills {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.dsh-hub-sink-pill {
  height: 25px;
  padding: 0 9px;
  border-radius: 999px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  color: var(--hub-text-2);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}

.dsh-hub-sink-pill.is-selected {
  background: var(--hub-gold-soft);
  border-color: var(--hub-gold);
  color: var(--hub-gold);
  font-weight: 600;
}

.dsh-hub-route-controls {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.dsh-hub-select, .dsh-hub-inline-input {
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: 1px solid var(--hub-border);
  background: var(--hub-input-bg);
  color: var(--hub-text);
  font-family: inherit;
  font-size: 12px;
  outline: none;
  min-width: 140px;
}

.dsh-hub-select:focus, .dsh-hub-inline-input:focus {
  border-color: var(--hub-gold);
}

.dsh-hub-inline-input {
  flex: 1;
  min-width: 120px;
}

/* Collapsible Drawer-like Subsections (Routed & Dormant) */
.dsh-hub-collapse-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border: none;
  background: var(--hub-card-subtle);
  color: var(--hub-text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.dsh-hub-collapse-head:hover {
  background: var(--hub-hover);
}

.dsh-hub-routed-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 9px;
  border: 1px solid var(--hub-border);
  background: var(--hub-input-bg);
  flex-wrap: wrap;
}

.dsh-hub-peek-lamp {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 1.5px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  border: 1px solid var(--hub-border);
}

.dsh-hub-peek-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex: none;
}

.dsh-hub-peek-lamp.is-active {
  color: var(--hub-c-active);
  background: color-mix(in srgb, var(--hub-c-active) 12%, var(--hub-card-bg));
  border-color: color-mix(in srgb, var(--hub-c-active) 35%, var(--hub-border));
}
.dsh-hub-peek-lamp.is-active .dsh-hub-peek-dot { background: var(--hub-c-active); }

.dsh-hub-peek-lamp.is-done {
  color: var(--hub-c-done);
  background: color-mix(in srgb, var(--hub-c-done) 12%, var(--hub-card-bg));
  border-color: color-mix(in srgb, var(--hub-c-done) 35%, var(--hub-border));
}
.dsh-hub-peek-lamp.is-done .dsh-hub-peek-dot { background: var(--hub-c-done); }

.dsh-hub-peek-lamp.is-missing {
  color: var(--hub-text-muted);
  background: var(--hub-card-subtle);
  border-color: var(--hub-border);
}
.dsh-hub-peek-lamp.is-missing .dsh-hub-peek-dot { background: var(--hub-text-muted); }

.dsh-hub-peek-lamp.is-unknown {
  color: var(--hub-gold);
  background: var(--hub-gold-soft);
  border-color: var(--hub-gold-border);
}
.dsh-hub-peek-lamp.is-unknown .dsh-hub-peek-dot { background: var(--hub-gold); }

/* Quiet Dormant Capsule */
.dsh-hub-dormant-capsule {
  border-radius: 12px;
  border: 1px dashed var(--hub-border);
  background: color-mix(in srgb, var(--hub-card-bg) 70%, transparent);
  overflow: hidden;
}

/* Federated Workspace Cards */
.dsh-hub-ws-card {
  border-radius: 11px;
  border: 1px solid var(--hub-border);
  background: var(--hub-input-bg);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dsh-hub-ws-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.dsh-hub-ws-name {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--hub-text);
}

.dsh-hub-root-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dsh-hub-root-item {
  border-radius: 8px;
  border: 1px solid var(--hub-border);
  background: var(--hub-card-bg);
  padding: 7px 9px;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dsh-hub-root-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 7px;
}

.dsh-hub-root-trigger {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  border: none;
  background: transparent;
  padding: 0;
  color: var(--hub-text);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  text-align: left;
  cursor: pointer;
}

.dsh-hub-root-trigger:hover {
  color: var(--hub-gold);
}

.dsh-hub-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  flex: none;
  background: var(--hub-c-muted);
}

.dsh-hub-status-dot.s-running { background: var(--hub-c-active); }
.dsh-hub-status-dot.s-accepted { background: var(--hub-c-done); }
.dsh-hub-status-dot.s-needs_decision { background: var(--hub-c-decision); }
.dsh-hub-status-dot.s-blocked { background: var(--hub-c-blocked); }
.dsh-hub-status-dot.s-correction { background: var(--hub-c-corr); }

.dsh-hub-decision-hint {
  font-size: 11.5px;
  color: var(--hub-c-decision);
  padding-left: 15px;
}

.dsh-hub-l1-list {
  padding-left: 16px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  border-left: 1.5px solid var(--hub-border);
  margin-left: 3px;
}

.dsh-hub-l1-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--hub-text-2);
}

.dsh-hub-l1-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dsh-hub-rule-strip {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
  padding-top: 3px;
  border-top: 1px dashed var(--hub-border);
}

.dsh-hub-rule-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1.5px 7px;
  border-radius: 999px;
  font-size: 11px;
  background: var(--hub-card-subtle);
  color: var(--hub-text-2);
}

.dsh-hub-empty {
  padding: 24px 16px;
  text-align: center;
  border-radius: 10px;
  border: 1px dashed var(--hub-border);
  color: var(--hub-text-muted);
  font-size: 12.5px;
}
`

    // ---- Hub Inline SVG Icons ----
    function HubSigilIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: '8', cy: '4', r: '2.1', stroke: 'currentColor', strokeWidth: '1.35' }),
        h('circle', { cx: '3.8', cy: '11.8', r: '1.8', stroke: 'currentColor', strokeWidth: '1.3' }),
        h('circle', { cx: '12.2', cy: '11.8', r: '1.8', stroke: 'currentColor', strokeWidth: '1.3' }),
        h('path', {
          d: 'M8 6.1V8.4M8 8.4L5 10.5M8 8.4L11 10.5',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinecap: 'round',
        }),
      )
    }

    function SunMoonIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M12.6 9.8A5 5 0 0 1 6.2 3.4a5.2 5.2 0 1 0 6.4 6.4Z',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          strokeLinejoin: 'round',
        }),
      )
    }

    function RouteIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M2.5 8H12.5M9.5 5L12.8 8L9.5 11',
          stroke: 'currentColor',
          strokeWidth: '1.4',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function LeafBookIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M3 3.5C5.2 3.5 7 4.2 8 5.4C9 4.2 10.8 3.5 13 3.5V12C10.8 12 9 12.6 8 13.5C7 12.6 5.2 12 3 12V3.5Z',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinejoin: 'round',
        }),
        h('path', { d: 'M8 5.4V13.4', stroke: 'currentColor', strokeWidth: '1.2' }),
      )
    }

    function SparkInboxIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M2.5 9.2L4.2 3.5H11.8L13.5 9.2V12.5H2.5V9.2Z',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M2.8 9.2H5.8L6.7 10.6H9.3L10.2 9.2H13.2',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinejoin: 'round',
        }),
      )
    }

    // ---- Crisp Inline SVG Icons ----
    function ShieldTreeIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M8 1.5L13.5 3.7V7.8C13.5 11.1 11.1 13.5 8 14.5C4.9 13.5 2.5 11.1 2.5 7.8V3.7L8 1.5Z',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M8 4.8V7.6M8 7.6L5.7 9.8M8 7.6L10.3 9.8',
          stroke: 'currentColor',
          strokeWidth: '1.25',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
        h('circle', { cx: '8', cy: '4.6', r: '0.9', fill: 'currentColor' }),
        h('circle', { cx: '5.5', cy: '10', r: '0.9', fill: 'currentColor' }),
        h('circle', { cx: '10.5', cy: '10', r: '0.9', fill: 'currentColor' }),
      )
    }

    function SearchIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: '7.2', cy: '7.2', r: '4.7', stroke: 'currentColor', strokeWidth: '1.4' }),
        h('path', { d: 'M10.8 10.8L14 14', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round' }),
      )
    }

    function RefreshIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M13.2 8A5.2 5.2 0 1 1 11.7 4.3M13.2 2.8V5.6H10.4',
          stroke: 'currentColor',
          strokeWidth: '1.35',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function PlusIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M8 3.2V12.8M3.2 8H12.8', stroke: 'currentColor', strokeWidth: '1.6', strokeLinecap: 'round' }),
      )
    }

    function DeskIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('rect', { x: '2', y: '3', width: '12', height: '10', rx: '2', stroke: 'currentColor', strokeWidth: '1.3' }),
        h('path', { d: 'M2.5 6.5H13.5M5.5 9.8H8.5', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round' }),
      )
    }

    function JoinIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M3.5 3.5V6.5C3.5 7.9 4.6 9 6 9H12.2M12.2 9L9.8 6.8M12.2 9L9.8 11.2',
          stroke: 'currentColor',
          strokeWidth: '1.4',
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }),
      )
    }

    function CorrectionIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M11.3 2.5L13.5 4.7L5.6 12.6L2.5 13.5L3.4 10.4L11.3 2.5Z',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinejoin: 'round',
        }),
      )
    }

    function TicketGlyph({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', {
          d: 'M2.5 4.5H13.5V6.8C12.7 6.8 12.1 7.3 12.1 8C12.1 8.7 12.7 9.2 13.5 9.2V11.5H2.5V9.2C3.3 9.2 3.9 8.7 3.9 8C3.9 7.3 3.3 6.8 2.5 6.8V4.5Z',
          stroke: 'currentColor',
          strokeWidth: '1.3',
          strokeLinejoin: 'round',
        }),
      )
    }

    function ClockIcon({ size = 13 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: '8', cy: '8', r: '5.5', stroke: 'currentColor', strokeWidth: '1.35' }),
        h('path', { d: 'M8 5.2V8.2L10.1 9.5', stroke: 'currentColor', strokeWidth: '1.35', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function CheckCircleIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('circle', { cx: '8', cy: '8', r: '5.6', stroke: 'currentColor', strokeWidth: '1.4' }),
        h('path', { d: 'M5.5 8.1L7.2 9.8L10.7 6.2', stroke: 'currentColor', strokeWidth: '1.4', strokeLinecap: 'round', strokeLinejoin: 'round' }),
      )
    }

    function CloseIcon({ size = 14 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true },
        h('path', { d: 'M4 4L12 12M12 4L4 12', stroke: 'currentColor', strokeWidth: '1.5', strokeLinecap: 'round' }),
      )
    }

    // ---- Shared Client Store ----
    function createGuildStore() {
      let state = {
        loading: false,
        loaded: false,
        error: null,
        board: null,
        options: null,
        optionsLoading: false,
        badgeMap: new Map(),
        filter: 'all',
        search: '',
        sessionFilter: null,
        selectedNodeId: null,
        showCompleted: false,
        toast: null, // { type: 'info' | 'error', text }
      }
      const listeners = new Set()
      let inflightBoard = null
      let inflightOptions = null

      function emit() {
        for (const fn of listeners) {
          try {
            fn(state)
          } catch {}
        }
      }

      function setState(patch) {
        state = { ...state, ...patch }
        emit()
      }

      async function requestJson(url, opts = {}) {
        const res = await fetch(url, {
          credentials: 'same-origin',
          ...opts,
          headers: {
            'content-type': 'application/json',
            ...(opts.headers || {}),
          },
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || data.ok === false) {
          const err = new Error(data?.error?.message || `HTTP ${res.status}`)
          err.code = data?.error?.code
          err.details = data?.error?.details
          throw err
        }
        return data
      }

      function rebuildBadgeMap(board) {
        const map = new Map()
        const raw = board && board.sessionBadges ? board.sessionBadges : {}
        for (const [sid, b] of Object.entries(raw)) {
          map.set(sid, b)
        }
        return map
      }

      async function refresh({ silent = false } = {}) {
        if (inflightBoard) return inflightBoard
        if (!silent && !state.loaded) setState({ loading: true, error: null })
        inflightBoard = (async () => {
          try {
            const data = await requestJson('./api/dsh-guild.board')
            const badgeMap = rebuildBadgeMap(data)
            setState({
              loading: false,
              loaded: true,
              error: null,
              board: data,
              badgeMap,
            })
            return data
          } catch (err) {
            setState({
              loading: false,
              error: err instanceof Error ? err.message : String(err),
            })
            return null
          } finally {
            inflightBoard = null
          }
        })()
        return inflightBoard
      }

      async function fetchOptions({ force = false } = {}) {
        if (!force && state.options) return state.options
        if (inflightOptions) return inflightOptions
        setState({ optionsLoading: true })
        inflightOptions = (async () => {
          try {
            const data = await requestJson('./api/dsh-guild.options')
            setState({ options: data, optionsLoading: false })
            return data
          } catch (err) {
            setState({ optionsLoading: false })
            return null
          } finally {
            inflightOptions = null
          }
        })()
        return inflightOptions
      }

      async function runAction(payload) {
        const res = await requestJson('./api/dsh-guild.action', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        await refresh({ silent: true })
        return res
      }

      async function reclaimTicket(payload) {
        const res = await requestJson('./api/dsh-guild.reclaim', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        await refresh({ silent: true })
        return res
      }

      async function manageFrontdesk(payload) {
        const res = await requestJson('./api/dsh-guild.frontdesk', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        await Promise.all([refresh({ silent: true }), fetchOptions({ force: true })])
        return res
      }

      async function spawnClaim(payload) {
        const res = await requestJson('./api/dsh-guild.spawn-claim', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        await refresh({ silent: true })
        return res
      }

      function showToast(text, type = 'info') {
        setState({ toast: text ? { text, type } : null })
      }

      function subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      }

      return {
        getState: () => state,
        setState,
        subscribe,
        refresh,
        fetchOptions,
        runAction,
        reclaimTicket,
        manageFrontdesk,
        spawnClaim,
        showToast,
      }
    }

    function useStore(store) {
      const [, force] = useState(0)
      useEffect(() => store.subscribe(() => force(n => n + 1)), [store])
      return store.getState()
    }

    function useSessionBadge(store, sessionId) {
      const [badge, setBadge] = useState(() => store.getState().badgeMap.get(sessionId) || null)
      useEffect(() => {
        const sync = () => {
          const next = store.getState().badgeMap.get(sessionId) || null
          setBadge(prev => (prev === next ? prev : next))
        }
        sync()
        return store.subscribe(sync)
      }, [store, sessionId])
      return badge
    }

    // ---- Formatting & Domain Helpers ----
    function shortSessionLabel(sessionId, titles) {
      if (!sessionId) return ''
      if (sessionId === 'guild') return '公海'
      const title = titles && titles[sessionId]
      if (title) {
        const clean = String(title).trim()
        return clean.length > 20 ? `${clean.slice(0, 19)}…` : clean
      }
      return sessionId.length > 14 ? `${sessionId.slice(0, 13)}…` : sessionId
    }

    function shortId(id) {
      if (!id) return ''
      return id.length > 14 ? id.slice(0, 10) : id
    }

    function formatShortTime(iso) {
      if (!iso) return ''
      try {
        const d = new Date(iso)
        if (Number.isNaN(d.getTime())) return ''
        const m = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        return `${m}-${day} ${hh}:${mm}`
      } catch {
        return ''
      }
    }

    function isHandoffBlocker(blocker) {
      return Boolean(blocker && typeof blocker.text === 'string' && blocker.text.includes('[交接待确认]'))
    }

    function shortBlockerText(blocker) {
      if (!blocker || !blocker.text) return ''
      if (isHandoffBlocker(blocker)) return '交接待确认 · 核对原会话改动'
      return String(blocker.text).replace(/\s+/g, ' ').trim()
    }

    function isRootNode(node) {
      return Boolean(node && (node.kind === 'user' || node.kind === 'root'))
    }

    function collectOwnCorrections(node) {
      return (node?.amendments || []).filter(a => a.kind === 'correction')
    }

    function collectSortedCorrections(node) {
      const seen = new Set()
      const list = []
      const intent = node.intent || []
      for (let i = 0; i < intent.length; i++) {
        const layer = intent[i]
        const label = i === 0 ? '根目标更正' : layer.id === node.id ? '本票更正' : '上游更正'
        for (const c of layer.corrections || []) {
          const key = c.id || `${layer.id}:${c.text}`
          if (seen.has(key)) continue
          seen.add(key)
          list.push({ ...c, sourceLabel: label, sourceId: layer.id })
        }
      }
      for (const a of node.amendments || []) {
        if (a.kind !== 'correction') continue
        const key = a.id || `${node.id}:${a.text}`
        if (seen.has(key)) continue
        seen.add(key)
        list.push({ ...a, sourceLabel: isRootNode(node) ? '根目标更正' : '本票更正', sourceId: node.id })
      }
      list.sort((a, b) => {
        const ta = a.createdAt ? Date.parse(a.createdAt) : 0
        const tb = b.createdAt ? Date.parse(b.createdAt) : 0
        return tb - ta
      })
      return list
    }

    function buildTreeModel(board) {
      const nodesById = new Map()
      const groupsById = new Map()
      const pendingByParent = new Map()
      const childGroupsByParent = new Map()

      for (const r of board.roots || []) nodesById.set(r.id, r)
      for (const t of board.tickets || []) nodesById.set(t.id, t)
      for (const g of board.groups || []) {
        groupsById.set(g.id, g)
        if (!g.superseded) {
          const arr = childGroupsByParent.get(g.source) || []
          arr.push(g)
          childGroupsByParent.set(g.source, arr)
        }
      }
      for (const p of board.allPending || []) {
        const arr = pendingByParent.get(p.source) || []
        arr.push(p)
        pendingByParent.set(p.source, arr)
      }

      function directChildrenOf(nodeId) {
        const groups = childGroupsByParent.get(nodeId) || []
        const seen = new Set()
        const out = []
        for (const g of groups) {
          for (const tid of g.members || []) {
            if (seen.has(tid)) continue
            const t = nodesById.get(tid)
            if (t && t.group === g.id) {
              seen.add(tid)
              out.push({ ticket: t, group: g })
            }
          }
        }
        return out
      }

      function subtreeStats(nodeId) {
        const node = nodesById.get(nodeId)
        if (!node) return { total: 0, open: 0, running: 0, pool: 0, blocked: 0, pending: 0, done: 0 }
        let total = node.kind === 'ticket' ? 1 : 0
        let open = node.kind === 'ticket' && !node.result ? 1 : 0
        let pool = node.kind === 'ticket' && !node.result && node.holder === 'guild' ? 1 : 0
        let blocked = node.kind === 'ticket' && !node.result && node.blocker ? 1 : 0
        let pending = (pendingByParent.get(nodeId) || []).length
        let done = node.kind === 'ticket' && Boolean(node.result) ? 1 : 0
        for (const { ticket } of directChildrenOf(nodeId)) {
          const sub = subtreeStats(ticket.id)
          total += sub.total
          open += sub.open
          pool += sub.pool
          blocked += sub.blocked
          pending += sub.pending
          done += sub.done
        }
        return { total, open, pool, blocked, pending, done }
      }

      return { nodesById, groupsById, pendingByParent, childGroupsByParent, directChildrenOf, subtreeStats }
    }

    /**
     * Classify a node into a crisp, unmistakable visual state for the graph card & edges.
     */
    function classifyNodeState(node, board, model) {
      const pendingGroups = model.pendingByParent.get(node.id) || []
      const corrections = collectSortedCorrections(node)
      const ownCorrectionCount = collectOwnCorrections(node).length
      const presence = node.holder && node.holder !== 'guild'
        ? board?.presence?.sessions?.[node.holder] || null
        : null
      const isRunning = presence?.state === 'running'

      if (isRootNode(node)) {
        return {
          visual: pendingGroups.length > 0 ? 'pending' : 'root',
          label: pendingGroups.length > 0 ? `待验收 ${pendingGroups.length}` : '根目标',
          colorVar: pendingGroups.length > 0 ? 'var(--guild-c-pending)' : 'var(--guild-c-root)',
          compact: false,
          isRunning: false,
          pendingCount: pendingGroups.length,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence: null,
        }
      }

      if (node.result) {
        const failed = node.result.status === 'failed' || node.result.status === 'cancelled'
        return {
          visual: failed ? 'failed' : 'done',
          label: node.result.status === 'failed' ? '失败' : node.result.status === 'cancelled' ? '已取消' : '已结案',
          colorVar: failed ? 'var(--guild-c-error)' : 'var(--guild-c-done)',
          compact: true,
          isRunning: false,
          pendingCount: pendingGroups.length,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence,
        }
      }

      if (pendingGroups.length > 0) {
        return {
          visual: 'pending',
          label: `待验收 · ${pendingGroups.length} 组`,
          colorVar: 'var(--guild-c-pending)',
          compact: false,
          isRunning,
          pendingCount: pendingGroups.length,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence,
        }
      }

      if (node.blocker) {
        return {
          visual: 'blocked',
          label: isHandoffBlocker(node.blocker) ? '交接待确认' : '阻塞等待',
          colorVar: 'var(--guild-c-blocked)',
          compact: false,
          isRunning,
          pendingCount: 0,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence,
        }
      }

      if (node.holder === 'guild') {
        return {
          visual: 'pool',
          label: '公海可领',
          colorVar: 'var(--guild-c-pool)',
          compact: false,
          isRunning: false,
          pendingCount: 0,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence: null,
        }
      }

      if (isRunning) {
        return {
          visual: 'running',
          label: '运行中',
          colorVar: 'var(--guild-c-running)',
          compact: false,
          isRunning: true,
          pendingCount: 0,
          correctionCount: corrections.length,
          ownCorrectionCount,
          presence,
        }
      }

      return {
        visual: 'active',
        label: '在办',
        colorVar: 'var(--guild-c-active)',
        compact: false,
        isRunning: false,
        pendingCount: 0,
        correctionCount: corrections.length,
        ownCorrectionCount,
        presence,
      }
    }

    /**
     * Deterministic Left-to-Right Tree Graph Layout (zero DOM measurement jitter).
     */
    function layoutIntentTree(root, board, model) {
      const COL_GAP = 54
      const ROW_GAP = 14
      const PAD_X = 6
      const PAD_Y = 6
      const CARD_W = 258
      const COMPACT_W = 228
      const CARD_H = 104
      const COMPACT_H = 44

      function buildTree(node, depth, visited = new Set()) {
        if (visited.has(node.id)) return null
        const nextVisited = new Set(visited)
        nextVisited.add(node.id)
        const stateInfo = classifyNodeState(node, board, model)
        const rawChildren = model.directChildrenOf(node.id)
        // Put open/actionable tasks above compact completed leaves for crisp visual hierarchy
        rawChildren.sort((a, b) => {
          const aDone = a.ticket.result ? 1 : 0
          const bDone = b.ticket.result ? 1 : 0
          return aDone - bDone
        })
        const children = rawChildren
          .map(({ ticket, group }) => {
            const child = buildTree(ticket, depth + 1, nextVisited)
            return child ? { ...child, group } : null
          })
          .filter(Boolean)

        const isLeafCompleted = stateInfo.compact && children.length === 0
        const width = isLeafCompleted ? COMPACT_W : CARD_W
        const height = isLeafCompleted ? COMPACT_H : CARD_H

        let subtreeH = height
        if (children.length > 0) {
          const childrenTotalH = children.reduce((sum, c) => sum + c.subtreeH, 0) + ROW_GAP * (children.length - 1)
          subtreeH = Math.max(height, childrenTotalH)
        }

        return {
          node,
          depth,
          stateInfo,
          isLeafCompleted,
          width,
          height,
          subtreeH,
          children,
        }
      }

      const rootItem = buildTree(root, 0)
      if (!rootItem) return { nodes: [], edges: [], width: 300, height: 120 }

      const colWidths = new Map()
      function measureCols(item) {
        colWidths.set(item.depth, Math.max(colWidths.get(item.depth) || 0, item.width))
        for (const c of item.children) measureCols(c)
      }
      measureCols(rootItem)

      const colX = new Map()
      let cursorX = PAD_X
      const maxDepth = Math.max(...Array.from(colWidths.keys()))
      for (let d = 0; d <= maxDepth; d++) {
        colX.set(d, cursorX)
        cursorX += (colWidths.get(d) || CARD_W) + COL_GAP
      }

      const placedNodes = []
      const placedEdges = []

      function place(item, topY) {
        const x = colX.get(item.depth)
        const y = topY + (item.subtreeH - item.height) / 2
        const placed = {
          id: item.node.id,
          node: item.node,
          stateInfo: item.stateInfo,
          isLeafCompleted: item.isLeafCompleted,
          x,
          y,
          width: item.width,
          height: item.height,
        }
        placedNodes.push(placed)

        if (item.children.length > 0) {
          const totalChildrenH = item.children.reduce((s, c) => s + c.subtreeH, 0) + ROW_GAP * (item.children.length - 1)
          let childTop = topY + Math.max(0, (item.subtreeH - totalChildrenH) / 2)
          for (const child of item.children) {
            const childPlaced = place(child, childTop)
            placedEdges.push({
              id: `${placed.id}->${childPlaced.id}`,
              fromX: placed.x + placed.width,
              fromY: placed.y + placed.height / 2,
              toX: childPlaced.x,
              toY: childPlaced.y + childPlaced.height / 2,
              visual: childPlaced.stateInfo.visual,
              dashed: childPlaced.stateInfo.visual === 'blocked' || childPlaced.stateInfo.visual === 'pool',
            })
            childTop += child.subtreeH + ROW_GAP
          }
        }
        return placed
      }

      place(rootItem, PAD_Y)

      const totalWidth = Math.max(320, cursorX - COL_GAP + PAD_X)
      const totalHeight = Math.max(120, rootItem.subtreeH + PAD_Y * 2)
      return { nodes: placedNodes, edges: placedEdges, width: totalWidth, height: totalHeight }
    }

    function edgeStrokeColor(visual) {
      if (visual === 'running') return 'var(--guild-c-running)'
      if (visual === 'pending') return 'var(--guild-c-pending)'
      if (visual === 'blocked') return 'var(--guild-c-blocked)'
      if (visual === 'pool') return 'var(--guild-c-pool)'
      if (visual === 'done') return 'color-mix(in srgb, var(--guild-c-done) 45%, var(--guild-rule-strong))'
      if (visual === 'failed') return 'color-mix(in srgb, var(--guild-c-error) 55%, var(--guild-rule-strong))'
      return 'var(--guild-rule-strong)'
    }

    function nodeMatchesQuery(node, query, titles) {
      if (!query) return true
      const q = query.toLowerCase()
      const hay = [
        node.id,
        node.task,
        node.holder,
        titles && titles[node.holder],
        node.origin?.originQuote,
        node.origin?.originSessionId,
        node.blocker?.text,
        ...(node.amendments || []).map(a => a.text),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    }

    function nodeMatchesFilter(node, filter, sessionFilter, board, model) {
      if (sessionFilter) {
        const holderMatch = node.holder === sessionFilter
        const originMatch = node.origin?.originSessionId === sessionFilter
        if (!holderMatch && !originMatch) return false
      }
      if (filter === 'all') return true
      const st = classifyNodeState(node, board, model)
      if (filter === 'running') return st.isRunning
      if (filter === 'pending') return st.pendingCount > 0
      if (filter === 'pool') return node.kind === 'ticket' && !node.result && node.holder === 'guild'
      if (filter === 'blocked') return node.kind === 'ticket' && !node.result && Boolean(node.blocker)
      if (filter === 'corrections') return st.correctionCount > 0
      return true
    }

    // ---- Visual Intent Tree Graph Component ----
    function IntentTreeGraph({
      root,
      board,
      model,
      selectedNodeId,
      matchIds,
      onSelectNode,
      onOpenSession,
      onQuickSpawnClaim,
    }) {
      const titles = board?.sessionTitles || {}
      const layout = useMemo(() => layoutIntentTree(root, board, model), [root, board, model])
      const stats = useMemo(() => model.subtreeStats(root.id), [root.id, model])

      return h(
        'section',
        { className: 'dsh-guild-tree-card' },
        h(
          'div',
          { className: 'dsh-guild-tree-header' },
          h(
            'div',
            { className: 'dsh-guild-tree-header-left' },
            h('span', { className: 'dsh-guild-tree-tag' }, '意图树'),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-tree-name',
                onClick: () => onSelectNode(root.id),
                title: root.task,
              },
              root.task,
            ),
          ),
          h(
            'div',
            { className: 'dsh-guild-tree-metrics' },
            stats.open > 0 && h('span', null, `${stats.open} 进行中`),
            stats.pool > 0 && h('span', { style: { color: 'var(--guild-c-pool)', fontWeight: 600 } }, `${stats.pool} 公海`),
            stats.blocked > 0 && h('span', { style: { color: 'var(--guild-c-blocked)', fontWeight: 600 } }, `${stats.blocked} 阻塞`),
            stats.pending > 0 && h('span', { style: { color: 'var(--guild-c-pending)', fontWeight: 600 } }, `${stats.pending} 待验收`),
            stats.done > 0 && h('span', { style: { color: 'var(--guild-c-done)' } }, `${stats.done} 已结`),
            root.origin?.originSessionId && h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-btn is-sm',
                onClick: () => onOpenSession(root.origin.originSessionId),
              },
              '来源会话 ↗',
            ),
          ),
        ),
        h(
          'div',
          { className: 'dsh-guild-graph-scroll' },
          h(
            'div',
            {
              className: 'dsh-guild-graph-stage',
              style: { width: `${layout.width}px`, height: `${layout.height}px` },
            },
            // SVG Bezier Topology Edges
            h(
              'svg',
              {
                className: 'dsh-guild-graph-svg',
                width: layout.width,
                height: layout.height,
                viewBox: `0 0 ${layout.width} ${layout.height}`,
                'aria-hidden': true,
              },
              layout.edges.map((e) => {
                const dx = Math.max(24, (e.toX - e.fromX) * 0.52)
                const d = `M ${e.fromX} ${e.fromY} C ${e.fromX + dx} ${e.fromY}, ${e.toX - dx} ${e.toY}, ${e.toX} ${e.toY}`
                const color = edgeStrokeColor(e.visual)
                return h(
                  'g',
                  { key: e.id },
                  h('path', {
                    d,
                    fill: 'none',
                    stroke: color,
                    strokeWidth: e.visual === 'running' || e.visual === 'pending' ? '2' : '1.5',
                    strokeDasharray: e.dashed ? '4 3' : undefined,
                    strokeLinecap: 'round',
                  }),
                  h('circle', { cx: e.toX, cy: e.toY, r: '3', fill: color }),
                )
              }),
            ),

            // Status Node Cards
            layout.nodes.map((item) => {
              const { node, stateInfo, isLeafCompleted } = item
              const selected = selectedNodeId === node.id
              const dimmed = Boolean(matchIds && !matchIds.has(node.id))
              const cls = [
                'dsh-guild-node',
                `state-${stateInfo.visual}`,
                isLeafCompleted ? 'is-compact' : '',
                selected ? 'is-selected' : '',
                dimmed ? 'is-dimmed' : '',
              ].filter(Boolean).join(' ')

              if (isLeafCompleted) {
                return h(
                  'button',
                  {
                    key: node.id,
                    type: 'button',
                    'data-node-id': node.id,
                    className: cls,
                    style: { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px` },
                    onClick: () => onSelectNode(node.id),
                    title: `${node.task}（点击查看成果与证据）`,
                  },
                  h(
                    'div',
                    { className: 'dsh-guild-node-compact-row' },
                    h(
                      'span',
                      { style: { color: stateInfo.colorVar, display: 'inline-flex', flex: 'none' } },
                      h(CheckCircleIcon, { size: 14 }),
                    ),
                    h('span', { className: 'dsh-guild-node-compact-title' }, node.task),
                    stateInfo.ownCorrectionCount > 0 && h(
                      'span',
                      { className: 'dsh-guild-micro-pill is-corr' },
                      `✦${stateInfo.ownCorrectionCount}`,
                    ),
                  ),
                )
              }

              const isClaimablePool = node.kind === 'ticket' && !node.result && node.holder === 'guild' && !node.blocker
              const badgeCorrCount = isRootNode(node) ? stateInfo.correctionCount : (node.result ? stateInfo.ownCorrectionCount : stateInfo.correctionCount)
              return h(
                'div',
                {
                  key: node.id,
                  role: 'button',
                  tabIndex: 0,
                  'data-node-id': node.id,
                  className: cls,
                  style: { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px` },
                  onClick: () => onSelectNode(node.id),
                  onKeyDown: (ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault()
                      onSelectNode(node.id)
                    }
                  },
                },
                // Top row: vivid status badge + corner micro pills
                h(
                  'div',
                  { className: 'dsh-guild-node-top' },
                  h(
                    'span',
                    { className: 'dsh-guild-status-badge', style: { '--badge-c': stateInfo.colorVar } },
                    stateInfo.isRunning && h('span', { className: 'dsh-guild-pulse-dot' }),
                    stateInfo.visual === 'blocked' && h(ClockIcon, { size: 11 }),
                    stateInfo.visual === 'pending' && h(JoinIcon, { size: 11 }),
                    h('span', null, stateInfo.label),
                  ),
                  h(
                    'div',
                    { className: 'dsh-guild-node-badges' },
                    badgeCorrCount > 0 && h(
                      'span',
                      { className: 'dsh-guild-micro-pill is-corr', title: `${badgeCorrCount} 条事实更正` },
                      `✦ ${badgeCorrCount}`,
                    ),
                    node.blocker && stateInfo.visual !== 'blocked' && h(
                      'span',
                      { className: 'dsh-guild-micro-pill is-blocked', title: node.blocker.text },
                      '阻塞',
                    ),
                  ),
                ),
                // Middle: clean 2-line max title (never dumps paragraphs!)
                h('div', { className: 'dsh-guild-node-title', title: node.task }, node.task),
                // Footer: adventurer / blocker hint / quick claim action
                h(
                  'div',
                  { className: 'dsh-guild-node-foot' },
                  node.blocker
                    ? h('span', { className: 'dsh-guild-blocker-snippet', title: node.blocker.text }, shortBlockerText(node.blocker))
                    : isRootNode(node)
                      ? h('span', { className: 'dsh-guild-holder-chip' }, node.origin?.originSessionId ? `来源 ${shortSessionLabel(node.origin.originSessionId, titles)}` : '顶层根意图')
                      : node.holder === 'guild'
                        ? h('span', { style: { color: 'var(--guild-c-pool)', fontWeight: 500 } }, '等待冒险者认领')
                        : h(
                            'span',
                            { className: 'dsh-guild-holder-chip', title: node.holder },
                            h('span', null, shortSessionLabel(node.holder, titles)),
                          ),
                  isClaimablePool
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-guild-quick-claim',
                          onClick: (ev) => {
                            ev.stopPropagation()
                            onQuickSpawnClaim(node)
                          },
                        },
                        '接手 ↗',
                      )
                    : h('span', { className: 'dsh-guild-mono', style: { opacity: 0.65 } }, shortId(node.id)),
                ),
              )
            }),
          ),
        ),
      )
    }

    // ---- Reclaim Confirmation Modal (with frozen turn guard) ----
    function ReclaimModal({ ticket, presence, titles, onClose, onConfirm }) {
      const [frozenTurn] = useState(() => {
        const running = Boolean(
          presence &&
          presence.state === 'running' &&
          presence.turnStartSeq !== null &&
          presence.turnStartSeq !== undefined,
        )
        return running
          ? { activeTurn: presence.activeTurn, turnStartSeq: presence.turnStartSeq }
          : null
      })

      const [cancelTurn, setCancelTurn] = useState(false)
      const [turnDrifted, setTurnDrifted] = useState(false)
      const [holdForHandoff, setHoldForHandoff] = useState(true)
      const [reason, setReason] = useState('')
      const [submitting, setSubmitting] = useState(false)
      const [error, setError] = useState(null)
      const cancelBtnRef = useRef(null)
      const onCloseRef = useRef(onClose)
      onCloseRef.current = onClose

      useEffect(() => {
        if (!frozenTurn) return
        const stillSameTurn = Boolean(
          presence &&
          presence.state === 'running' &&
          presence.turnStartSeq === frozenTurn.turnStartSeq,
        )
        if (!stillSameTurn) {
          setTurnDrifted(true)
          setCancelTurn(false)
        }
      }, [frozenTurn, presence?.state, presence?.turnStartSeq])

      const canAuthorizeCancel = Boolean(frozenTurn && !turnDrifted)
      const disableCancelReason = turnDrifted && frozenTurn
        ? `第 ${frozenTurn.activeTurn ?? '?'} 轮已结束，已自动取消勾选以防误停新轮次。`
        : !presence || presence.state === 'unloaded'
          ? '原会话当前未在本实例加载，不可直接取消。'
          : presence.state !== 'running'
            ? '原会话当前处于空闲状态，无需取消轮次。'
            : '未能确认活动轮次序号，暂不可取消。'

      useEffect(() => {
        if (cancelBtnRef.current) cancelBtnRef.current.focus()
      }, [])

      useEffect(() => {
        const onKeyDown = (e) => {
          if (e.key === 'Escape' && !submitting) {
            e.preventDefault()
            onCloseRef.current()
          }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
      }, [submitting])

      async function handleSubmit() {
        if (submitting) return
        setSubmitting(true)
        setError(null)
        try {
          const shouldCancel = Boolean(canAuthorizeCancel && cancelTurn && frozenTurn)
          const res = await onConfirm({
            ticketId: ticket.id,
            fromHolder: ticket.holder,
            toHolder: 'guild',
            expectedEpoch: ticket.epoch,
            single: true,
            reason: reason.trim(),
            holdForHandoff,
            cancelRunningTurn: shouldCancel,
            expectedTurnStartSeq: shouldCancel ? frozenTurn.turnStartSeq : undefined,
          })
          onCloseRef.current(res)
        } catch (err) {
          setError(err instanceof Error ? err.message : '收回请求失败，请刷新后重试。')
          setSubmitting(false)
        }
      }

      return h(
        'div',
        {
          className: 'dsh-guild-modal-backdrop',
          role: 'dialog',
          'aria-modal': 'true',
          onClick: (e) => { if (e.target === e.currentTarget && !submitting) onCloseRef.current() },
        },
        h(
          'div',
          { className: 'dsh-guild-modal' },
          h(
            'div',
            { className: 'dsh-guild-modal-head' },
            h('h3', { className: 'dsh-guild-modal-title' }, '收回此票到公海'),
            h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: () => !submitting && onCloseRef.current(), 'aria-label': '关闭' }, h(CloseIcon)),
          ),
          h(
            'div',
            { className: 'dsh-guild-alert-box', style: { '--box-c': 'var(--guild-c-error)' } },
            h('div', { style: { fontWeight: 600 } }, ticket.task),
            h('div', { className: 'dsh-guild-hint' }, `当前持票：${shortSessionLabel(ticket.holder, titles)} · epoch ${ticket.epoch ?? 0} · 仅收回本票`),
          ),
          h(
            'label',
            { className: 'dsh-guild-check-row' },
            h('input', {
              type: 'checkbox',
              checked: holdForHandoff,
              onChange: (e) => setHoldForHandoff(e.target.checked),
            }),
            h(
              'div',
              null,
              h('div', { style: { fontWeight: 500 } }, '收回后标记为“交接待确认”'),
              h('div', { className: 'dsh-guild-hint' }, '防止新会话在未核对原会话文件改动与后台任务前直接开工。'),
            ),
          ),
          h(
            'label',
            { className: 'dsh-guild-check-row' },
            h('input', {
              type: 'checkbox',
              disabled: !canAuthorizeCancel,
              checked: canAuthorizeCancel && cancelTurn,
              onChange: (e) => setCancelTurn(e.target.checked),
            }),
            h(
              'div',
              null,
              h(
                'div',
                { style: { fontWeight: 500, opacity: canAuthorizeCancel ? 1 : 0.65 } },
                canAuthorizeCancel ? `同时请求中断原会话当前轮次（第 ${frozenTurn.activeTurn ?? '?'} 轮）` : '同时请求中断原会话当前轮次',
              ),
              h('div', { className: 'dsh-guild-hint' }, canAuthorizeCancel ? '保留待处理输入（keepInbox），仅匹配当前冻结轮次序号。' : disableCancelReason),
            ),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '收回原因（可选）'),
            h('input', {
              className: 'dsh-guild-input',
              placeholder: '例如：原会话长时间未推进，改由新会话接手',
              value: reason,
              onChange: (e) => setReason(e.target.value),
            }),
          ),
          error && h('div', { style: { color: 'var(--guild-c-error)', fontSize: '12px' } }, error),
          h(
            'div',
            { className: 'dsh-guild-modal-foot' },
            h('button', { ref: cancelBtnRef, type: 'button', className: 'dsh-guild-btn', disabled: submitting, onClick: () => onCloseRef.current() }, '取消'),
            h('button', { type: 'button', className: 'dsh-guild-btn is-danger', disabled: submitting, onClick: handleSubmit }, submitting ? '收回中…' : '确认收回'),
          ),
        ),
      )
    }

    // ---- Create / Submit New Commission Modal ----
    function SubmitCommissionModal({ board, options, onClose, onSubmit }) {
      const [summary, setSummary] = useState('')
      const [quote, setQuote] = useState('')
      const [parent, setParent] = useState('')
      const [pool, setPool] = useState(true)
      const [cwd, setCwd] = useState(() => options?.workspaces?.[0]?.path || options?.defaultCwd || '')
      const [submitting, setSubmitting] = useState(false)
      const [error, setError] = useState(null)

      const parentCandidates = useMemo(() => {
        const list = []
        for (const r of board?.roots || []) list.push({ id: r.id, label: `[根] ${r.task.slice(0, 42)}` })
        for (const t of board?.activeTickets || []) list.push({ id: t.id, label: `[票] ${t.task.slice(0, 42)}` })
        return list
      }, [board])

      async function handleCreate(e) {
        e.preventDefault()
        if (!summary.trim() || submitting) return
        setSubmitting(true)
        setError(null)
        try {
          const res = await onSubmit({
            action: 'submit',
            summary: summary.trim(),
            quote: quote.trim() || undefined,
            parent: parent || undefined,
            pool,
            cwd: cwd.trim() || undefined,
          })
          onClose(res)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          setSubmitting(false)
        }
      }

      return h(
        'div',
        {
          className: 'dsh-guild-modal-backdrop',
          role: 'dialog',
          'aria-modal': 'true',
          onClick: (e) => { if (e.target === e.currentTarget && !submitting) onClose() },
        },
        h(
          'form',
          { className: 'dsh-guild-modal', onSubmit: handleCreate },
          h(
            'div',
            { className: 'dsh-guild-modal-head' },
            h('h3', { className: 'dsh-guild-modal-title' }, '发布新委托'),
            h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: () => !submitting && onClose(), 'aria-label': '关闭' }, h(CloseIcon)),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '委托目标 / 任务摘要 *'),
            h('input', {
              className: 'dsh-guild-input',
              placeholder: '一句话说清楚要达成什么结果…',
              value: summary,
              autoFocus: true,
              required: true,
              onChange: (e) => setSummary(e.target.value),
            }),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '背景原话 / 约束说明（可选）'),
            h('textarea', {
              className: 'dsh-guild-textarea',
              placeholder: '可粘贴你的原话、验收标准或相关文件路径，前台会按原话登记并拆分意图树。',
              value: quote,
              onChange: (e) => setQuote(e.target.value),
            }),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '挂靠父意图（可选）'),
            h(
              'select',
              { className: 'dsh-guild-select', value: parent, onChange: (e) => setParent(e.target.value) },
              h('option', { value: '' }, '作为全新根目标（由前台判断归属）'),
              parentCandidates.map(c => h('option', { key: c.id, value: c.id }, c.label)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '关联工作区目录'),
            (options?.workspaces || []).length > 0
              ? h(
                  'select',
                  { className: 'dsh-guild-select', value: cwd, onChange: (e) => setCwd(e.target.value) },
                  options.workspaces.map(w => h('option', { key: w.id, value: w.path }, `${w.title} (${w.path})`)),
                  cwd && !options.workspaces.some(w => w.path === cwd) && h('option', { value: cwd }, cwd),
                )
              : h('input', {
                  className: 'dsh-guild-input',
                  value: cwd,
                  placeholder: '/path/to/workspace',
                  onChange: (e) => setCwd(e.target.value),
                }),
          ),
          h(
            'label',
            { className: 'dsh-guild-check-row' },
            h('input', { type: 'checkbox', checked: pool, onChange: (e) => setPool(e.target.checked) }),
            h('span', null, '记账后直接挂入公海，等待任意会话或一键开新会话认领'),
          ),
          error && h('div', { style: { color: 'var(--guild-c-error)', fontSize: '12px' } }, error),
          h(
            'div',
            { className: 'dsh-guild-modal-foot' },
            h('button', { type: 'button', className: 'dsh-guild-btn', disabled: submitting, onClick: () => onClose() }, '取消'),
            h('button', { type: 'submit', className: 'dsh-guild-btn is-primary', disabled: submitting || !summary.trim() }, submitting ? '投递中…' : '提交至前台'),
          ),
        ),
      )
    }

    // ---- Spawn Fresh Session & Claim Pool Ticket Modal ----
    function SpawnClaimModal({ ticket, options, onClose, onSpawnClaim }) {
      const workspaces = options?.workspaces || []
      const presets = (options?.presets || []).filter(p => !p.broken)
      const groups = options?.modelCatalog?.groups || []

      const [workspacePath, setWorkspacePath] = useState(() => workspaces[0]?.path || options?.defaultCwd || '')
      const [agentPreset, setAgentPreset] = useState(() => options?.defaultPresetId || 'standard')
      const [provider, setProvider] = useState('')
      const [model, setModel] = useState('')
      const [reasoningEffort, setReasoningEffort] = useState('')
      const [customBrief, setCustomBrief] = useState('')
      const [submitting, setSubmitting] = useState(false)
      const [error, setError] = useState(null)

      const selectedGroup = groups.find(g => g.id === provider) || null
      const selectedModelInfo = selectedGroup?.models?.find(m => m.id === model) || null
      const efforts = selectedModelInfo?.reasoning?.efforts || []

      function handleProviderChange(nextProvider) {
        setProvider(nextProvider)
        const grp = groups.find(g => g.id === nextProvider)
        const firstModel = grp?.models?.[0]
        setModel(firstModel?.id || '')
        setReasoningEffort(firstModel?.reasoning?.defaultEffort || '')
      }

      function handleModelChange(nextModel) {
        setModel(nextModel)
        const m = selectedGroup?.models?.find(x => x.id === nextModel)
        setReasoningEffort(m?.reasoning?.defaultEffort || '')
      }

      async function handleGo(e) {
        e.preventDefault()
        if (submitting) return
        setSubmitting(true)
        setError(null)
        try {
          const ws = workspaces.find(w => w.path === workspacePath)
          const res = await onSpawnClaim({
            ticketId: ticket.id,
            workspaceId: ws?.id || undefined,
            cwd: workspacePath.trim() || undefined,
            agentPreset: agentPreset || undefined,
            provider: provider || undefined,
            model: provider && model ? model : undefined,
            reasoningEffort: provider && model && reasoningEffort ? reasoningEffort : undefined,
            expectedEpoch: ticket.epoch,
            expectedIntentRevision: ticket.intentRevision,
            customBrief: customBrief.trim() || undefined,
          })
          onClose(res)
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          setSubmitting(false)
        }
      }

      return h(
        'div',
        {
          className: 'dsh-guild-modal-backdrop',
          role: 'dialog',
          'aria-modal': 'true',
          onClick: (e) => { if (e.target === e.currentTarget && !submitting) onClose() },
        },
        h(
          'form',
          { className: 'dsh-guild-modal', onSubmit: handleGo },
          h(
            'div',
            { className: 'dsh-guild-modal-head' },
            h('h3', { className: 'dsh-guild-modal-title' }, '开新会话接手此票'),
            h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: () => !submitting && onClose(), 'aria-label': '关闭' }, h(CloseIcon)),
          ),
          h(
            'div',
            { className: 'dsh-guild-alert-box', style: { '--box-c': 'var(--guild-c-pool)' } },
            h('div', { style: { fontWeight: 600 } }, ticket.task),
            h('div', { className: 'dsh-guild-hint' }, `票号 ${shortId(ticket.id)} · 创建新会话后将自动认领此票、发送意图简报并立即跳转过去。`),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '目标工作区'),
            workspaces.length > 0
              ? h(
                  'select',
                  { className: 'dsh-guild-select', value: workspacePath, onChange: (e) => setWorkspacePath(e.target.value) },
                  workspaces.map(w => h('option', { key: w.id, value: w.path }, `${w.title} (${w.path})`)),
                )
              : h('input', { className: 'dsh-guild-input', value: workspacePath, onChange: (e) => setWorkspacePath(e.target.value) }),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, 'Agent Preset'),
            h(
              'select',
              { className: 'dsh-guild-select', value: agentPreset, onChange: (e) => setAgentPreset(e.target.value) },
              presets.length > 0
                ? presets.map(p => h('option', { key: p.id, value: p.id }, `${p.name}${p.isDefault ? '（默认）' : ''}`))
                : h('option', { value: 'standard' }, 'standard'),
            ),
          ),
          h(
            'div',
            { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' } },
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, '指定 Provider（可选）'),
              h(
                'select',
                { className: 'dsh-guild-select', value: provider, onChange: (e) => handleProviderChange(e.target.value) },
                h('option', { value: '' }, '使用 DSH 当前默认模型'),
                groups.map(g => h('option', { key: g.id, value: g.id }, g.name || g.id)),
              ),
            ),
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, '指定 Model'),
              h(
                'select',
                {
                  className: 'dsh-guild-select',
                  disabled: !provider,
                  value: model,
                  onChange: (e) => handleModelChange(e.target.value),
                },
                !provider
                  ? h('option', { value: '' }, '跟随默认')
                  : (selectedGroup?.models || []).map(m => h('option', { key: m.id, value: m.id }, m.name || m.id)),
              ),
            ),
          ),
          efforts.length > 0 && h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '推理强度（Reasoning Effort）'),
            h(
              'select',
              { className: 'dsh-guild-select', value: reasoningEffort, onChange: (e) => setReasoningEffort(e.target.value) },
              efforts.map(ef => h('option', { key: ef.id, value: ef.id }, ef.name || ef.id)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-guild-field' },
            h('label', null, '附带开场叮嘱（可选）'),
            h('input', {
              className: 'dsh-guild-input',
              placeholder: '例如：先读完测试文件再动手改',
              value: customBrief,
              onChange: (e) => setCustomBrief(e.target.value),
            }),
          ),
          error && h('div', { style: { color: 'var(--guild-c-error)', fontSize: '12px' } }, error),
          h(
            'div',
            { className: 'dsh-guild-modal-foot' },
            h('button', { type: 'button', className: 'dsh-guild-btn', disabled: submitting, onClick: () => onClose() }, '取消'),
            h('button', { type: 'submit', className: 'dsh-guild-btn is-primary', disabled: submitting }, submitting ? '建会话并领票中…' : '创建会话并接手 ↗'),
          ),
        ),
      )
    }

    // ---- Frontdesk Ops & Provider/Model/Preset Configuration Drawer ----
    function FrontdeskOpsDrawer({ board, options, onClose, onManageFrontdesk, onOpenSession }) {
      const fd = board?.frontdesk?.frontdesk || options?.frontdeskConfig || null
      const progress = board?.frontdesk?.shiftProgress || {}
      const pendingLetters = board?.frontdesk?.pending || board?.mailboxPending || []
      const archivedShifts = board?.todayArchivedShifts || []
      const presets = options?.presets || []
      const groups = options?.modelCatalog?.groups || []

      const [agentPreset, setAgentPreset] = useState(() => fd?.agentPreset || options?.defaultPresetId || 'standard')
      const [provider, setProvider] = useState(() => fd?.provider || '')
      const [model, setModel] = useState(() => fd?.model || '')
      const [reasoningEffort, setReasoningEffort] = useState(() => fd?.reasoningEffort || '')
      const [maxLetters, setMaxLetters] = useState(() => String(fd?.maxLetters || progress.maxLetters || 10))
      const [rotateNow, setRotateNow] = useState(false)
      const [busy, setBusy] = useState(false)
      const [msg, setMsg] = useState(null)

      const selectedGroup = groups.find(g => g.id === provider) || null
      const selectedModelInfo = selectedGroup?.models?.find(m => m.id === model) || null
      const efforts = selectedModelInfo?.reasoning?.efforts || []
      const presetChanged = Boolean(fd?.agentPreset && agentPreset !== fd.agentPreset)

      function handleProviderChange(nextProv) {
        setProvider(nextProv)
        if (!nextProv) {
          setModel('')
          setReasoningEffort('')
          return
        }
        const grp = groups.find(g => g.id === nextProv)
        const first = grp?.models?.[0]
        setModel(first?.id || '')
        setReasoningEffort(first?.reasoning?.defaultEffort || '')
      }

      function handleModelChange(nextModel) {
        setModel(nextModel)
        const m = selectedGroup?.models?.find(x => x.id === nextModel)
        setReasoningEffort(m?.reasoning?.defaultEffort || '')
      }

      async function saveSettings(e) {
        e.preventDefault()
        if (busy) return
        setBusy(true)
        setMsg(null)
        try {
          const res = await onManageFrontdesk({
            op: 'updateSettings',
            agentPreset,
            provider: provider || '',
            model: provider && model ? model : '',
            reasoningEffort: provider && model && reasoningEffort ? reasoningEffort : '',
            maxLetters: Number(maxLetters) || 10,
            rotateNow,
          })
          const appliedNote = res?.result?.rotated
            ? '已保存配置并换至新班次生效。'
            : res?.result?.modelApplied?.ok
              ? '已保存并即时切换当前前台会话模型（未改动你的全局默认模型）。'
              : '已保存前台路由配置，将在下次值班/换班时自动生效。'
          setMsg({ type: 'info', text: appliedNote })
          setRotateNow(false)
        } catch (err) {
          setMsg({ type: 'error', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      async function triggerOp(op, extra = {}) {
        if (busy) return
        setBusy(true)
        setMsg(null)
        try {
          const res = await onManageFrontdesk({ op, ...extra })
          if (op === 'rotate') {
            setMsg({ type: 'info', text: res?.result?.rotated ? '已完成换班归档，下封来信将按当前配置启用新班次。' : '当前没有进行中的前台班次。' })
          } else if (op === 'drain') {
            const count = res?.result?.drained?.length ?? 0
            setMsg({ type: 'info', text: count > 0 ? `已尝试重投 ${count} 封待处理信件。` : '当前没有需要重投的暂缓信件。' })
          } else if (op === 'ensure') {
            setMsg({ type: 'info', text: '已校验/唤起前台值班会话。' })
          }
        } catch (err) {
          setMsg({ type: 'error', text: err instanceof Error ? err.message : String(err) })
        } finally {
          setBusy(false)
        }
      }

      const handled = progress.handled ?? 0
      const cap = progress.maxLetters ?? fd?.maxLetters ?? 10
      const pct = Math.min(100, Math.round((handled / Math.max(1, cap)) * 100))

      return h(
        'aside',
        { className: 'dsh-guild-drawer', 'aria-label': '前台运维与模型配置' },
        h(
          'div',
          { className: 'dsh-guild-drawer-head' },
          h(
            'div',
            null,
            h('h3', { className: 'dsh-guild-drawer-title' }, '前台运维与路由配置'),
            h('div', { className: 'dsh-guild-hint' }, '锁定前台专用的 Agent Preset 与 Provider/Model，告别默认模型漂移'),
          ),
          h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: onClose, 'aria-label': '关闭' }, h(CloseIcon)),
        ),
        h(
          'div',
          { className: 'dsh-guild-drawer-body' },
          msg && h(
            'div',
            {
              className: 'dsh-guild-alert-box',
              style: { '--box-c': msg.type === 'error' ? 'var(--guild-c-error)' : 'var(--guild-c-running)' },
            },
            msg.text,
          ),

          // Live shift card
          h(
            'div',
            { className: 'dsh-guild-inline-form' },
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
              h('div', { style: { fontWeight: 600 } }, fd?.active ? `当班 · ${fd.shiftId || '运行中'}` : '当前待机（下一封信自动开班）'),
              fd?.sessionId && h(
                'button',
                { type: 'button', className: 'dsh-guild-btn is-sm', onClick: () => onOpenSession(fd.sessionId) },
                '打开前台会话 ↗',
              ),
            ),
            h(
              'div',
              { className: 'dsh-guild-meta-row' },
              h('span', null, `已办 ${handled}/${cap} 封`),
              h('span', null, `排队 ${pendingLetters.length} 封`),
              progress.draining && h('span', { style: { color: 'var(--guild-c-blocked)', fontWeight: 600 } }, '换班排水中'),
            ),
            h('div', { className: 'dsh-guild-progress-bar' }, h('div', { className: 'dsh-guild-progress-fill', style: { width: `${pct}%` } })),
            h(
              'div',
              { className: 'dsh-guild-action-bar', style: { marginTop: '4px' } },
              h('button', { type: 'button', className: 'dsh-guild-btn is-sm', disabled: busy, onClick: () => triggerOp('ensure') }, '校验/唤起前台'),
              h('button', { type: 'button', className: 'dsh-guild-btn is-sm', disabled: busy, onClick: () => triggerOp('drain') }, '重投排队信'),
              h('button', { type: 'button', className: 'dsh-guild-btn is-sm is-warn', disabled: busy || !fd?.active, onClick: () => triggerOp('rotate') }, '手动换班'),
            ),
          ),

          // Routing settings form
          h(
            'form',
            { className: 'dsh-guild-inline-form', onSubmit: saveSettings },
            h('div', { className: 'dsh-guild-section-label' }, '前台指定路由（仅作用于公会前台）'),
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, 'Agent Preset'),
              h(
                'select',
                { className: 'dsh-guild-select', value: agentPreset, onChange: (e) => { setAgentPreset(e.target.value); if (fd?.active && e.target.value !== fd?.agentPreset) setRotateNow(true) } },
                presets.length > 0
                  ? presets.map(p => h('option', { key: p.id, value: p.id, disabled: Boolean(p.broken) }, `${p.name}${p.isDefault ? '（默认）' : ''}${p.broken ? ' [不可用]' : ''}`))
                  : h('option', { value: agentPreset || 'standard' }, agentPreset || 'standard'),
              ),
            ),
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, 'Provider'),
              h(
                'select',
                { className: 'dsh-guild-select', value: provider, onChange: (e) => handleProviderChange(e.target.value) },
                h('option', { value: '' }, '不锁定（跟随 DSH 默认模型）'),
                groups.map(g => h('option', { key: g.id, value: g.id }, `${g.name || g.id} (${g.id})`)),
                provider && !groups.some(g => g.id === provider) && h('option', { value: provider }, `${provider}（当前配置）`),
              ),
            ),
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, 'Model'),
              h(
                'select',
                { className: 'dsh-guild-select', disabled: !provider, value: model, onChange: (e) => handleModelChange(e.target.value) },
                !provider
                  ? h('option', { value: '' }, '先选择 Provider')
                  : (selectedGroup?.models || []).map(m => h('option', { key: m.id, value: m.id }, `${m.name || m.id}${m.badge ? ` · ${m.badge}` : ''}`)),
                provider && model && !(selectedGroup?.models || []).some(m => m.id === model) && h('option', { value: model }, `${model}（当前配置）`),
              ),
            ),
            efforts.length > 0 && h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, '推理强度（Reasoning Effort）'),
              h(
                'select',
                { className: 'dsh-guild-select', value: reasoningEffort, onChange: (e) => setReasoningEffort(e.target.value) },
                efforts.map(ef => h('option', { key: ef.id, value: ef.id }, ef.name || ef.id)),
              ),
            ),
            h(
              'div',
              { className: 'dsh-guild-field' },
              h('label', null, '每班自动换班上限（封）'),
              h('input', {
                type: 'number',
                min: 1,
                max: 100,
                className: 'dsh-guild-input',
                value: maxLetters,
                onChange: (e) => setMaxLetters(e.target.value),
              }),
            ),
            h(
              'label',
              { className: 'dsh-guild-check-row' },
              h('input', { type: 'checkbox', checked: rotateNow, onChange: (e) => setRotateNow(e.target.checked) }),
              h(
                'div',
                null,
                h('div', { style: { fontWeight: 500 } }, fd?.active ? '保存后立即归档旧班并按新配置起新班' : '保存后立即按新配置启动前台班次'),
                presetChanged && h('div', { className: 'dsh-guild-hint' }, '更改 Agent Preset 需要新会话生效，已建议勾选此项。'),
              ),
            ),
            h('div', { className: 'dsh-guild-hint' }, '安全保证：仅针对前台会话单独绑定模型，不会修改你的全局默认模型。'),
            h(
              'button',
              { type: 'submit', className: 'dsh-guild-btn is-primary', disabled: busy },
              busy ? '保存中…' : '保存前台配置',
            ),
          ),

          // Queued mailbox letters
          h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, `排队信箱（${pendingLetters.length}）`),
            pendingLetters.length === 0
              ? h('div', { className: 'dsh-guild-hint' }, '当前信箱已清空，无积压来信。')
              : pendingLetters.map(l =>
                  h(
                    'div',
                    { key: l.id, className: 'dsh-guild-alert-box', style: { '--box-c': l.delivery?.status === 'deferred' ? 'var(--guild-c-blocked)' : 'var(--guild-c-active)' } },
                    h('div', { style: { fontWeight: 600, fontSize: '12px' } }, `${l.id} · ${l.kind} · ${l.delivery?.status || l.status}`),
                    h('div', { style: { fontSize: '12px' } }, l.summary),
                    l.delivery?.error && h('div', { className: 'dsh-guild-hint', style: { color: 'var(--guild-c-blocked)' } }, l.delivery.error),
                  ),
                ),
          ),

          // Today archived shifts
          h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, `今日已归档班次（${archivedShifts.length}）`),
            archivedShifts.length === 0
              ? h('div', { className: 'dsh-guild-hint' }, '今日尚无已归档班次。')
              : archivedShifts.map(s =>
                  h(
                    'div',
                    { key: s.shiftId, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', padding: '7px 9px', borderRadius: '8px', border: '1px solid var(--guild-rule)' } },
                    h(
                      'div',
                      { style: { minWidth: 0 } },
                      h('div', { style: { fontWeight: 600, fontSize: '12px' } }, `${s.shiftId} · ${s.handledCount} 封`),
                      h('div', { className: 'dsh-guild-hint' }, s.summary),
                    ),
                    s.sessionId && h('button', { type: 'button', className: 'dsh-guild-btn is-sm', onClick: () => onOpenSession(s.sessionId) }, '回看 ↗'),
                  ),
                ),
          ),
        ),
      )
    }

    // ---- Right Slide-Over Node Detail Drawer ----
    function NodeDetailDrawer({
      node,
      board,
      model,
      onClose,
      onSelectNode,
      onOpenSession,
      onRequestReclaim,
      onRequestSpawnClaim,
      onRunAction,
      onToast,
    }) {
      const titles = board?.sessionTitles || {}
      const stateInfo = classifyNodeState(node, board, model)
      const pendingGroups = model.pendingByParent.get(node.id) || []
      const corrections = collectSortedCorrections(node)
      const directChildren = model.directChildrenOf(node.id)

      const [inlineMode, setInlineMode] = useState(null) // null | 'blocker' | 'correction'
      const [inputText, setInputText] = useState('')
      const [busyKey, setBusyKey] = useState(null)
      const [quoteExpanded, setQuoteExpanded] = useState(false)
      const [replyExpanded, setReplyExpanded] = useState(false)
      const [copied, setCopied] = useState(false)

      useEffect(() => {
        setInlineMode(null)
        setInputText('')
        setQuoteExpanded(false)
        setReplyExpanded(false)
      }, [node.id])

      async function handleCopyId() {
        try {
          await navigator.clipboard.writeText(node.id)
          setCopied(true)
          setTimeout(() => setCopied(false), 1400)
        } catch {}
      }

      async function handleAckGroup(grp) {
        if (busyKey) return
        setBusyKey(`ack:${grp.group}`)
        try {
          const res = await onRunAction({
            action: 'ack',
            actor: grp.holder,
            group: grp.group,
            epoch: grp.epoch,
          })
          onToast(res.mode === 'machine' ? `已确认收件（${shortId(grp.group)}），机器前台即时生效。` : `确认收件信件已投递前台处理。`)
        } catch (err) {
          onToast(err instanceof Error ? err.message : String(err), 'error')
        } finally {
          setBusyKey(null)
        }
      }

      async function handleClearBlocker() {
        if (busyKey) return
        setBusyKey('clear-blocker')
        try {
          await onRunAction({
            action: 'amend',
            id: node.id,
            amendKind: 'clear-blocker',
            text: '用户通过公会看板解除阻塞',
          })
          onToast('解除阻塞请求已提交至前台。')
        } catch (err) {
          onToast(err instanceof Error ? err.message : String(err), 'error')
        } finally {
          setBusyKey(null)
        }
      }

      async function handleInlineSubmit(e) {
        e.preventDefault()
        if (!inputText.trim() || busyKey) return
        setBusyKey(inlineMode)
        try {
          await onRunAction({
            action: 'amend',
            id: node.id,
            amendKind: inlineMode,
            text: inputText.trim(),
          })
          onToast(inlineMode === 'blocker' ? '阻塞标记已提交前台登记。' : '事实更正已提交前台登记。')
          setInlineMode(null)
          setInputText('')
        } catch (err) {
          onToast(err instanceof Error ? err.message : String(err), 'error')
        } finally {
          setBusyKey(null)
        }
      }

      const isOpenTicket = node.kind === 'ticket' && !node.result
      const isPoolTicket = isOpenTicket && node.holder === 'guild'
      const isHeldTicket = isOpenTicket && node.holder && node.holder !== 'guild'
      const originQuote = node.origin?.originQuote || node.original || ''
      const longQuote = originQuote.length > 160 || originQuote.split('\n').length > 4

      return h(
        'aside',
        { className: 'dsh-guild-drawer', 'aria-label': '任务详情抽屉' },
        h(
          'div',
          { className: 'dsh-guild-drawer-head' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column', gap: '6px' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
              h(
                'span',
                { className: 'dsh-guild-status-badge', style: { '--badge-c': stateInfo.colorVar } },
                stateInfo.isRunning && h('span', { className: 'dsh-guild-pulse-dot' }),
                h('span', null, stateInfo.label),
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-guild-btn is-sm',
                  style: { height: '22px', padding: '0 7px' },
                  onClick: handleCopyId,
                  title: `点击复制完整编号：${node.id}`,
                },
                copied ? '已复制 ✓' : shortId(node.id),
              ),
              node.kind === 'ticket' && h('span', { className: 'dsh-guild-hint' }, `epoch ${node.epoch ?? 0}`),
            ),
            h('h3', { className: 'dsh-guild-drawer-title' }, node.task),
          ),
          h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: onClose, 'aria-label': '关闭详情' }, h(CloseIcon)),
        ),

        h(
          'div',
          { className: 'dsh-guild-drawer-body' },
          // Holder & Primary Quick Actions
          h(
            'div',
            { className: 'dsh-guild-section-box' },
            h(
              'div',
              { className: 'dsh-guild-meta-row' },
              node.kind === 'ticket' && h(
                'span',
                null,
                `持票：`,
                h('strong', { style: { color: 'var(--guild-text)' } }, shortSessionLabel(node.holder, titles)),
              ),
              isHeldTicket && h(
                'span',
                {
                  style: {
                    color: stateInfo.isRunning ? 'var(--guild-c-running)' : 'var(--guild-muted)',
                    fontWeight: stateInfo.isRunning ? 600 : 400,
                  },
                },
                stateInfo.isRunning
                  ? `● 运行中（第 ${stateInfo.presence?.activeTurn ?? '?'} 轮）`
                  : stateInfo.presence?.state === 'idle'
                    ? '本实例空闲'
                    : '本实例未加载',
              ),
              node.createdAt && h('span', null, formatShortTime(node.createdAt)),
            ),
            h(
              'div',
              { className: 'dsh-guild-action-bar' },
              isPoolTicket && !node.blocker && h(
                'button',
                { type: 'button', className: 'dsh-guild-btn is-primary', onClick: () => onRequestSpawnClaim(node) },
                '开新会话接手 ↗',
              ),
              isHeldTicket && h(
                'button',
                { type: 'button', className: 'dsh-guild-btn is-primary', onClick: () => onOpenSession(node.holder) },
                '打开持票会话 ↗',
              ),
              node.origin?.originSessionId && node.origin.originSessionId !== node.holder && h(
                'button',
                { type: 'button', className: 'dsh-guild-btn', onClick: () => onOpenSession(node.origin.originSessionId) },
                '来源会话 ↗',
              ),
              isOpenTicket && (node.blocker
                ? h('button', { type: 'button', className: 'dsh-guild-btn is-warn', disabled: Boolean(busyKey), onClick: handleClearBlocker }, busyKey === 'clear-blocker' ? '提交中…' : '解除阻塞')
                : h('button', { type: 'button', className: 'dsh-guild-btn', onClick: () => { setInlineMode(inlineMode === 'blocker' ? null : 'blocker'); setInputText('') } }, '标阻塞')),
              h(
                'button',
                { type: 'button', className: 'dsh-guild-btn', onClick: () => { setInlineMode(inlineMode === 'correction' ? null : 'correction'); setInputText('') } },
                '补更正',
              ),
              isHeldTicket && h(
                'button',
                { type: 'button', className: 'dsh-guild-btn is-danger', onClick: () => onRequestReclaim(node) },
                '收回此票…',
              ),
            ),
          ),

          // Inline form for Blocker / Correction
          inlineMode && h(
            'form',
            { className: 'dsh-guild-inline-form', onSubmit: handleInlineSubmit },
            h('div', { className: 'dsh-guild-section-label' }, inlineMode === 'blocker' ? '标记阻塞等待条件' : '补充事实更正（将穿透提醒所有下游）'),
            h('textarea', {
              className: 'dsh-guild-textarea',
              autoFocus: true,
              required: true,
              placeholder: inlineMode === 'blocker' ? '写明缺少什么前置输入或外部条件…' : '写明新确认的事实约束或纠偏结论…',
              value: inputText,
              onChange: (e) => setInputText(e.target.value),
            }),
            h(
              'div',
              { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px' } },
              h('button', { type: 'button', className: 'dsh-guild-btn is-sm', onClick: () => setInlineMode(null) }, '取消'),
              h('button', { type: 'submit', className: 'dsh-guild-btn is-sm is-primary', disabled: Boolean(busyKey) || !inputText.trim() }, busyKey ? '提交中…' : '确认提交'),
            ),
          ),

          // Active Blocker callout
          node.blocker && h(
            'div',
            { className: 'dsh-guild-alert-box', style: { '--box-c': 'var(--guild-c-blocked)' } },
            h('div', { style: { fontWeight: 600, color: 'var(--guild-c-blocked)' } }, isHandoffBlocker(node.blocker) ? '交接待确认' : '当前阻塞条件'),
            h('div', { style: { wordBreak: 'break-word' } }, node.blocker.text),
          ),

          // Pending Join Deliveries (with direct one-click Ack!)
          pendingGroups.length > 0 && h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, `待确认汇合（${pendingGroups.length} 组）`),
            pendingGroups.map((pg) => {
              const items = pg.results || pg.deliveries || []
              return h(
                'div',
                { key: pg.group, className: 'dsh-guild-alert-box', style: { '--box-c': 'var(--guild-c-pending)' } },
                h(
                  'div',
                  { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                  h('span', { style: { fontWeight: 600, color: 'var(--guild-c-pending)' } }, `${items.length} 份下游交付已齐`),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-guild-btn is-sm is-pending',
                      disabled: Boolean(busyKey),
                      onClick: () => handleAckGroup(pg),
                    },
                    busyKey === `ack:${pg.group}` ? '确认中…' : '确认收件 (ack)',
                  ),
                ),
                pg.resume && h('div', { className: 'dsh-guild-hint' }, `汇合目的：${pg.resume}`),
                items.map(d =>
                  h(
                    'div',
                    {
                      key: d.id,
                      style: {
                        padding: '6px 8px',
                        borderRadius: '6px',
                        background: 'var(--guild-panel)',
                        border: '1px solid var(--guild-rule)',
                        fontSize: '12px',
                      },
                    },
                    h('div', { style: { fontWeight: 600 } }, `[${d.status}] ${d.task}`),
                    d.reply && h('div', { style: { marginTop: '2px', color: 'var(--guild-muted)' } }, d.reply),
                  ),
                ),
              )
            }),
          ),

          // Result & Evidence (for completed/failed tickets)
          node.result && h(
            'div',
            {
              className: 'dsh-guild-alert-box',
              style: { '--box-c': node.result.status === 'completed' ? 'var(--guild-c-done)' : 'var(--guild-c-error)' },
            },
            h('div', { style: { fontWeight: 600 } }, `交付结论（${node.result.status} · ${formatShortTime(node.result.finishedAt)}）`),
            node.result.reply && h(
              'div',
              { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
              !replyExpanded && String(node.result.reply).length > 260
                ? `${String(node.result.reply).slice(0, 260)}…`
                : node.result.reply,
            ),
            node.result.reply && String(node.result.reply).length > 260 && h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-btn is-sm',
                style: { alignSelf: 'flex-start' },
                onClick: () => setReplyExpanded(v => !v),
              },
              replyExpanded ? '收起结论' : '展开完整结论',
            ),
            node.result.conditions && h('div', { className: 'dsh-guild-hint' }, `适用条件：${node.result.conditions}`),
            node.result.evidence && h('div', { className: 'dsh-guild-mono', style: { wordBreak: 'break-all' } }, `证据：${node.result.evidence}`),
          ),

          // Corrections (chronological descending)
          corrections.length > 0 && h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, `事实更正（${corrections.length}）`),
            corrections.map((c, idx) =>
              h(
                'div',
                { key: c.id || idx, className: 'dsh-guild-alert-box', style: { '--box-c': 'var(--guild-c-corr)' } },
                h(
                  'div',
                  { className: 'dsh-guild-meta-row' },
                  h('span', { style: { color: 'var(--guild-c-corr)', fontWeight: 600 } }, c.sourceLabel),
                  c.createdAt && h('span', null, formatShortTime(c.createdAt)),
                  c.ref && h('span', { className: 'dsh-guild-mono' }, c.ref),
                ),
                h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, c.text),
              ),
            ),
          ),

          // Why / Intent Chain Breadcrumb
          (node.intent || []).length > 1 && h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, '为什么做（上游意图链）'),
            h(
              'div',
              { className: 'dsh-guild-crumb-list' },
              node.intent.slice(0, -1).map((layer, idx) =>
                h(
                  'button',
                  { key: layer.id, type: 'button', className: 'dsh-guild-crumb-btn', onClick: () => onSelectNode(layer.id) },
                  h('span', { className: 'dsh-guild-crumb-role' }, idx === 0 ? '根目标' : `上游 L${idx}`),
                  h(
                    'div',
                    { style: { minWidth: 0, flex: 1 } },
                    h('div', null, layer.task),
                    layer.resume && h('div', { className: 'dsh-guild-hint', style: { marginTop: '2px' } }, `汇合：${layer.resume}`),
                  ),
                ),
              ),
            ),
          ),

          // Direct Children quick jump
          directChildren.length > 0 && h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, `直接子任务（${directChildren.length}）`),
            h(
              'div',
              { className: 'dsh-guild-crumb-list' },
              directChildren.map(({ ticket }) => {
                const cst = classifyNodeState(ticket, board, model)
                return h(
                  'button',
                  { key: ticket.id, type: 'button', className: 'dsh-guild-crumb-btn', onClick: () => onSelectNode(ticket.id) },
                  h('span', { className: 'dsh-guild-status-badge', style: { '--badge-c': cst.colorVar, flex: 'none' } }, cst.label),
                  h('span', { style: { minWidth: 0, flex: 1 } }, ticket.task),
                )
              }),
            ),
          ),

          // Original User Quote
          originQuote && h(
            'div',
            { className: 'dsh-guild-section-box' },
            h('div', { className: 'dsh-guild-section-label' }, '用户原话'),
            h(
              'blockquote',
              { className: 'dsh-guild-quote' },
              longQuote && !quoteExpanded ? `${originQuote.slice(0, 160)}…` : originQuote,
            ),
            longQuote && h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-btn is-sm',
                style: { alignSelf: 'flex-start' },
                onClick: () => setQuoteExpanded(v => !v),
              },
              quoteExpanded ? '收起原话' : '展开全部原话',
            ),
          ),
        ),
      )
    }

    // ---- Main V2 Guild Board Page (Legacy Compatibility Board) ----
    function GuildBoardPage({ store, onOpenSession, embedded = false }) {
      const uiState = useStore(store)
      const [showSubmitModal, setShowSubmitModal] = useState(false)
      const [showFrontdeskDrawer, setShowFrontdeskDrawer] = useState(false)
      const [reclaimTarget, setReclaimTarget] = useState(null)
      const [spawnTarget, setSpawnTarget] = useState(null)
      const [busyAckId, setBusyAckId] = useState(null)

      useEffect(() => {
        void store.refresh({ silent: false })
        void store.fetchOptions()
      }, [store])

      const board = uiState.board
      const options = uiState.options
      const model = useMemo(() => (board ? buildTreeModel(board) : null), [board])
      const titles = board?.sessionTitles || {}

      // Compute vivid counts for top filter pills (all open tickets = in-progress + open pool)
      const counts = useMemo(() => {
        if (!board || !model) return { running: 0, pool: 0, blocked: 0, pending: 0, corrections: 0, active: 0 }
        const openTickets = (board.tickets || []).filter(t => !t.result)
        let running = 0
        let pool = 0
        let blocked = 0
        let corrections = 0
        for (const t of openTickets) {
          const st = classifyNodeState(t, board, model)
          if (st.isRunning) running += 1
          if (t.holder === 'guild') pool += 1
          if (t.blocker) blocked += 1
          if (st.correctionCount > 0) corrections += 1
        }
        return {
          running,
          pool,
          blocked,
          pending: (board.allPending || []).length,
          corrections,
          active: openTickets.length,
        }
      }, [board, model])

      // Compute search & status filter matching set
      const matchIds = useMemo(() => {
        if (!board || !model) return null
        const hasConstraint = uiState.filter !== 'all' || Boolean(uiState.sessionFilter) || Boolean(uiState.search.trim())
        if (!hasConstraint) return null
        const set = new Set()
        for (const node of model.nodesById.values()) {
          if (
            nodeMatchesFilter(node, uiState.filter, uiState.sessionFilter, board, model) &&
            nodeMatchesQuery(node, uiState.search.trim(), titles)
          ) {
            set.add(node.id)
          }
        }
        return set
      }, [board, model, uiState.filter, uiState.sessionFilter, uiState.search, titles])

      // Filter roots: show trees that either have open work or match active filters
      const visibleRoots = useMemo(() => {
        if (!board || !model) return []
        const roots = board.roots || []
        if (!matchIds) {
          const active = roots.filter(r => {
            const st = model.subtreeStats(r.id)
            return st.open > 0 || st.pending > 0 || st.total === 0
          })
          return active.length > 0 ? active : roots.slice(0, 6)
        }
        return roots.filter(r => {
          if (matchIds.has(r.id)) return true
          const stack = [...model.directChildrenOf(r.id)]
          const seen = new Set()
          while (stack.length > 0) {
            const { ticket } = stack.pop()
            if (seen.has(ticket.id)) continue
            seen.add(ticket.id)
            if (matchIds.has(ticket.id)) return true
            for (const c of model.directChildrenOf(ticket.id)) stack.push(c)
          }
          return false
        })
      }, [board, model, matchIds])

      const selectedNode = uiState.selectedNodeId && model ? model.nodesById.get(uiState.selectedNodeId) || null : null
      const openPool = board?.openPool || []
      const completedTickets = board?.completedTickets || []
      const allPending = board?.allPending || []

      const fd = board?.frontdesk?.frontdesk || options?.frontdeskConfig || null
      const fdProgress = board?.frontdesk?.shiftProgress || {}
      const fdPendingCount = (board?.frontdesk?.pending || board?.mailboxPending || []).length
      const fdAlert = Boolean(fdProgress.draining || fdPendingCount > 0 || fd?.lastModelApplyError)
      const fdLabel = fd?.model
        ? `前台 ${fd.shiftId ? `#${fd.seq || ''}` : ''} · ${fd.model}`
        : fd?.shiftId
          ? `前台 · ${fd.shiftId} (${fdProgress.handled ?? 0}/${fdProgress.maxLetters ?? 10})`
          : '前台 · 默认路由'

      function selectNode(id) {
        setShowFrontdeskDrawer(false)
        store.setState({ selectedNodeId: id })
        requestAnimationFrame(() => {
          const el = document.querySelector(`[data-node-id="${CSS.escape(id)}"]`)
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
          }
        })
      }

      function openFrontdeskOps() {
        store.setState({ selectedNodeId: null })
        setShowFrontdeskDrawer(true)
        void store.fetchOptions({ force: true })
      }

      async function quickAckFromStrip(pg) {
        if (busyAckId) return
        setBusyAckId(pg.group)
        try {
          const res = await store.runAction({
            action: 'ack',
            actor: pg.holder,
            group: pg.group,
            epoch: pg.epoch,
          })
          store.showToast(res.mode === 'machine' ? '已确认收件，机器前台秒级落账。' : '确认收件已投递前台处理。')
        } catch (err) {
          store.showToast(err instanceof Error ? err.message : String(err), 'error')
        } finally {
          setBusyAckId(null)
        }
      }

      return h(
        'div',
        { className: `dsh-guild-app${embedded ? ' is-embedded' : ''}` },
        // 1. Top Header Bar
        h(
          'header',
          { className: 'dsh-guild-topbar' },
          h(
            'div',
            { className: 'dsh-guild-brand' },
            h('span', { className: 'dsh-guild-brand-emblem' }, h(ShieldTreeIcon, { size: 18 })),
            h(
              'div',
              { className: 'dsh-guild-title-wrap' },
              h('h1', { className: 'dsh-guild-title' }, '冒险者公会'),
              h(
                'div',
                { className: 'dsh-guild-subtitle' },
                board ? `${visibleRoots.length} 棵意图树 · ${counts.active} 项活跃任务 · 点击节点在右侧办理` : '正在加载公会意图图谱…',
              ),
            ),
          ),
          h(
            'div',
            { className: 'dsh-guild-top-actions' },
            h(
              'div',
              { className: 'dsh-guild-search-wrap' },
              h('span', { className: 'dsh-guild-search-icon' }, h(SearchIcon, { size: 13 })),
              h('input', {
                className: 'dsh-guild-search',
                type: 'search',
                placeholder: '搜索任务、会话或票号…',
                value: uiState.search,
                onChange: (e) => store.setState({ search: e.target.value }),
              }),
              uiState.search && h(
                'button',
                { type: 'button', className: 'dsh-guild-search-clear', onClick: () => store.setState({ search: '' }), 'aria-label': '清空搜索' },
                '×',
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                className: `dsh-guild-fd-pill${fdAlert ? ' has-alert' : ''}`,
                onClick: openFrontdeskOps,
                title: '配置前台 Provider/Model/Agent Preset 及运维班次',
              },
              h(DeskIcon, { size: 14 }),
              h('span', { className: 'dsh-guild-fd-pill-text' }, fdLabel),
              fdPendingCount > 0 && h('span', { className: 'dsh-guild-micro-pill is-blocked' }, `${fdPendingCount}`),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-btn is-primary',
                onClick: () => { setShowSubmitModal(true); void store.fetchOptions() },
              },
              h(PlusIcon, { size: 14 }),
              h('span', null, '发布委托'),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-guild-icon-btn',
                onClick: () => { void store.refresh({ silent: false }); void store.fetchOptions({ force: true }) },
                title: '刷新公会状态',
                'aria-label': '刷新',
              },
              h(RefreshIcon, { size: 14 }),
            ),
          ),
        ),

        // 2. Vivid Status Filter Ribbon
        h(
          'div',
          { className: 'dsh-guild-ribbon' },
          h(
            'div',
            { className: 'dsh-guild-pills' },
            [
              { id: 'all', label: '全部', count: counts.active, dot: null },
              { id: 'running', label: '运行中', count: counts.running, dot: 'is-running' },
              { id: 'pending', label: '待验收', count: counts.pending, dot: 'is-pending' },
              { id: 'pool', label: '公海', count: counts.pool, dot: 'is-pool' },
              { id: 'blocked', label: '阻塞', count: counts.blocked, dot: 'is-blocked' },
              { id: 'corrections', label: '有更正', count: counts.corrections, dot: 'is-corr' },
            ].map(tab =>
              h(
                'button',
                {
                  key: tab.id,
                  type: 'button',
                  className: 'dsh-guild-filter-pill',
                  'aria-pressed': String(uiState.filter === tab.id),
                  onClick: () => store.setState({ filter: tab.id }),
                },
                tab.dot && h('span', { className: `dsh-guild-pill-dot ${tab.dot}` }),
                h('span', null, tab.label),
                h('span', { className: 'dsh-guild-pill-count' }, String(tab.count)),
              ),
            ),
          ),
          uiState.sessionFilter && h(
            'span',
            { className: 'dsh-guild-session-chip' },
            h('span', null, `会话：${shortSessionLabel(uiState.sessionFilter, titles)}`),
            h('button', { type: 'button', onClick: () => store.setState({ sessionFilter: null }), 'aria-label': '清除会话筛选' }, '×'),
          ),
        ),

        // 3. Feedback Toast Bar
        uiState.toast && h(
          'div',
          { className: `dsh-guild-toast${uiState.toast.type === 'error' ? ' is-error' : ''}` },
          h('span', { className: 'dsh-guild-toast-msg' }, uiState.toast.text),
          h('button', { type: 'button', className: 'dsh-guild-toast-close', onClick: () => store.showToast(null), 'aria-label': '关闭提示' }, h(CloseIcon)),
        ),

        // 4. Master-Detail Workspace
        h(
          'div',
          { className: 'dsh-guild-workspace' },
          h(
            'main',
            {
              className: 'dsh-guild-canvas-pane',
              onClick: (e) => {
                if (e.target === e.currentTarget && (selectedNode || showFrontdeskDrawer)) {
                  store.setState({ selectedNodeId: null })
                  setShowFrontdeskDrawer(false)
                }
              },
            },
            !board && !uiState.error && h('div', { className: 'dsh-guild-empty-box' }, '正在加载冒险者公会意图图谱…'),
            uiState.error && h(
              'div',
              { className: 'dsh-guild-empty-box', style: { borderColor: 'var(--guild-c-error)', color: 'var(--guild-c-error)' } },
              h('div', null, `加载失败：${uiState.error}`),
              h('button', { type: 'button', className: 'dsh-guild-btn', onClick: () => store.refresh({ silent: false }) }, '重试'),
            ),

            // Top Priority: Pending Join Attention Strip (one-click Ack!)
            board && allPending.length > 0 && h(
              'div',
              { className: 'dsh-guild-pending-strip' },
              h(
                'div',
                { className: 'dsh-guild-pending-head' },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } }, h(JoinIcon, { size: 14 }), `待确认汇合 · ${allPending.length} 组下游交付已齐`),
              ),
              allPending.map((pg) => {
                const parentNode = model?.nodesById.get(pg.source)
                const items = pg.results || pg.deliveries || []
                return h(
                  'div',
                  { key: pg.group, className: 'dsh-guild-pending-row' },
                  h(
                    'div',
                    { className: 'dsh-guild-pending-info' },
                    h('div', { className: 'dsh-guild-pending-title' }, parentNode?.task || pg.source),
                    h('div', { className: 'dsh-guild-pending-sub' }, `${items.length} 份成果已齐 · 持票 ${shortSessionLabel(pg.holder, titles)}${pg.resume ? ` · ${pg.resume}` : ''}`),
                  ),
                  h(
                    'div',
                    { style: { display: 'inline-flex', gap: '6px', flex: 'none' } },
                    h('button', { type: 'button', className: 'dsh-guild-btn is-sm', onClick: () => selectNode(pg.source) }, '查看详情'),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-guild-btn is-sm is-pending',
                        disabled: busyAckId === pg.group,
                        onClick: () => quickAckFromStrip(pg),
                      },
                      busyAckId === pg.group ? '确认中…' : '确认收件',
                    ),
                  ),
                )
              }),
            ),

            // Primary Canvas: Visual Intent Trees
            board && model && (
              visibleRoots.length === 0
                ? h(
                    'div',
                    { className: 'dsh-guild-empty-box' },
                    h('div', null, matchIds ? '当前筛选条件下没有匹配的意图节点。' : '公会当前还没有活跃的意图树。'),
                    matchIds
                      ? h('button', { type: 'button', className: 'dsh-guild-btn', onClick: () => store.setState({ filter: 'all', search: '', sessionFilter: null }) }, '清除筛选')
                      : h('button', { type: 'button', className: 'dsh-guild-btn is-primary', onClick: () => setShowSubmitModal(true) }, '+ 发布第一份委托'),
                  )
                : visibleRoots.map(root =>
                    h(IntentTreeGraph, {
                      key: root.id,
                      root,
                      board,
                      model,
                      selectedNodeId: uiState.selectedNodeId,
                      matchIds,
                      onSelectNode: selectNode,
                      onOpenSession,
                      onQuickSpawnClaim: (ticket) => { setSpawnTarget(ticket); void store.fetchOptions() },
                    }),
                  )
            ),

            // Secondary Quick Board: Open Pool Bounty Cards
            board && openPool.length > 0 && uiState.filter === 'all' && !uiState.search.trim() && !uiState.sessionFilter && h(
              'section',
              { className: 'dsh-guild-sub-section' },
              h(
                'div',
                { className: 'dsh-guild-sub-head' },
                h('h2', { className: 'dsh-guild-sub-title' }, h('span', { className: 'dsh-guild-pill-dot is-pool' }), `公海悬赏板（${openPool.length} 张）`),
              ),
              h(
                'div',
                { className: 'dsh-guild-pool-grid' },
                openPool.map(t =>
                  h(
                    'div',
                    {
                      key: t.id,
                      className: `dsh-guild-pool-card${t.blocker ? ' is-blocked' : ''}`,
                      onClick: () => selectNode(t.id),
                    },
                    h(
                      'div',
                      { className: 'dsh-guild-node-top' },
                      h(
                        'span',
                        {
                          className: 'dsh-guild-status-badge',
                          style: { '--badge-c': t.blocker ? 'var(--guild-c-blocked)' : 'var(--guild-c-pool)' },
                        },
                        t.blocker ? '等待前置条件' : '公海可领',
                      ),
                      h('span', { className: 'dsh-guild-mono', style: { color: 'var(--guild-subtle)' } }, shortId(t.id)),
                    ),
                    h('div', { className: 'dsh-guild-node-title' }, t.task),
                    t.blocker
                      ? h('div', { className: 'dsh-guild-blocker-snippet' }, shortBlockerText(t.blocker))
                      : h(
                          'div',
                          { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                          h('span', { className: 'dsh-guild-hint', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, t.intent?.[0]?.task || ''),
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-guild-quick-claim',
                              onClick: (ev) => {
                                ev.stopPropagation()
                                setSpawnTarget(t)
                                void store.fetchOptions()
                              },
                            },
                            '开新会话接手 ↗',
                          ),
                        ),
                  ),
                ),
              ),
            ),

            // Footer: Recently Completed Achievements (compact toggle)
            board && completedTickets.length > 0 && h(
              'section',
              { className: 'dsh-guild-sub-section' },
              h(
                'div',
                { className: 'dsh-guild-sub-head' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'dsh-guild-btn is-sm',
                    onClick: () => store.setState({ showCompleted: !uiState.showCompleted }),
                  },
                  `${uiState.showCompleted ? '▾' : '▸'} 近期已结案成果（${completedTickets.length}）`,
                ),
              ),
              uiState.showCompleted && h(
                'div',
                { className: 'dsh-guild-pool-grid' },
                completedTickets.slice(0, 18).map(t =>
                  h(
                    'div',
                    {
                      key: t.id,
                      className: 'dsh-guild-pool-card',
                      style: { borderStyle: 'solid', borderColor: 'color-mix(in srgb, var(--guild-c-done) 30%, var(--guild-rule))' },
                      onClick: () => selectNode(t.id),
                    },
                    h(
                      'div',
                      { className: 'dsh-guild-node-top' },
                      h('span', { className: 'dsh-guild-status-badge', style: { '--badge-c': 'var(--guild-c-done)' } }, '✓ 已结案'),
                      h('span', { className: 'dsh-guild-hint' }, formatShortTime(t.result?.finishedAt)),
                    ),
                    h('div', { className: 'dsh-guild-node-title' }, t.task),
                    t.result?.reply && h('div', { className: 'dsh-guild-hint', style: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, t.result.reply),
                  ),
                ),
              ),
            ),
          ),

          // Right Drawer: either Selected Node Details OR Frontdesk Ops & Model Config
          selectedNode && !showFrontdeskDrawer && h(NodeDetailDrawer, {
            node: selectedNode,
            board,
            model,
            onClose: () => store.setState({ selectedNodeId: null }),
            onSelectNode: selectNode,
            onOpenSession,
            onRequestReclaim: (t) => setReclaimTarget(t),
            onRequestSpawnClaim: (t) => { setSpawnTarget(t); void store.fetchOptions() },
            onRunAction: (payload) => store.runAction(payload),
            onToast: (text, type) => store.showToast(text, type),
          }),

          showFrontdeskDrawer && h(FrontdeskOpsDrawer, {
            board,
            options,
            onClose: () => setShowFrontdeskDrawer(false),
            onManageFrontdesk: (payload) => store.manageFrontdesk(payload),
            onOpenSession,
          }),
        ),

        // Modals
        showSubmitModal && h(SubmitCommissionModal, {
          board,
          options,
          onClose: (res) => {
            setShowSubmitModal(false)
            if (res && res.ok) {
              store.showToast(res.delivered ? '新委托已投递前台登记，稍候将在画布中更新。' : '新委托已入前台信箱排队。')
            }
          },
          onSubmit: (payload) => store.runAction(payload),
        }),

        spawnTarget && h(SpawnClaimModal, {
          ticket: spawnTarget,
          options,
          onClose: (res) => {
            setSpawnTarget(null)
            if (res && res.ok && res.sessionId) {
              store.showToast(`已创建新会话并认领 ${shortId(spawnTarget.id)}，正在为你打开…`)
              onOpenSession(res.sessionId)
            }
          },
          onSpawnClaim: (payload) => store.spawnClaim(payload),
        }),

        reclaimTarget && h(ReclaimModal, {
          ticket: reclaimTarget,
          presence: board?.presence?.sessions?.[reclaimTarget.holder] || null,
          titles,
          onClose: (res) => {
            setReclaimTarget(null)
            if (res && res.ok) {
              const holdText = res.reclaim?.handoffBlockerAdded ? '已标记交接待确认，请先核对原会话改动再解除等待。' : '已收回至公海。'
              store.showToast(`收回成功：${holdText}`)
            }
          },
          onConfirm: (payload) => store.reclaimTicket(payload),
        }),
      )
    }

    // ---- Sidebar Trailing Badge (strictly non-interactive icon, priority: correction > pending > held) ----
    function SessionTrailingBadge({ store, sessionId }) {
      const badge = useSessionBadge(store, sessionId)
      if (!badge || (badge.heldCount === 0 && badge.pendingJoinCount === 0)) return null

      if (badge.correctionCount > 0) {
        return h(
          'span',
          { className: 'dsh-guild-row-badge', style: { color: 'var(--dsw-alias-state-done-primary, #7c3aed)' }, 'aria-hidden': true },
          h(CorrectionIcon, { size: 13 }),
        )
      }
      if (badge.pendingJoinCount > 0) {
        return h(
          'span',
          { className: 'dsh-guild-row-badge', style: { color: 'var(--dsw-alias-state-business-primary, #2563eb)' }, 'aria-hidden': true },
          h(JoinIcon, { size: 13 }),
        )
      }
      return h(
        'span',
        { className: 'dsh-guild-row-badge', style: { color: 'var(--dsw-alias-label-tertiary, #8c959f)' }, 'aria-hidden': true },
        h(TicketGlyph, { size: 13 }),
      )
    }

    // ---- Sidebar Hover Card Guild Summary ----
    function SessionHoverSummary({ store, sessionId }) {
      const badge = useSessionBadge(store, sessionId)
      if (!badge || (badge.heldCount === 0 && badge.pendingJoinCount === 0)) return null

      const parts = []
      if (badge.pendingJoinCount > 0) parts.push(`${badge.pendingJoinCount} 组成果待确认`)
      if (badge.correctionCount > 0) parts.push(`${badge.correctionCount} 项有新更正`)
      if (badge.blockedCount > 0) parts.push(`${badge.blockedCount} 项等待条件`)

      return h(
        'div',
        { className: 'dsh-guild-hover-card' },
        h('div', { className: 'dsh-guild-hover-title' }, `公会 · 持有 ${badge.heldCount} 张票`),
        parts.length > 0 && h('div', null, parts.join(' · ')),
      )
    }

    // ---- Sidebar Session Context Menu Action ----
    function SessionMenuGuildItem({ store, sessionId, useMenuOpenState, onOpenGuildForSession }) {
      const badge = useSessionBadge(store, sessionId)
      const [, setMenuOpen] = typeof useMenuOpenState === 'function' ? useMenuOpenState() : [false, () => {}]
      if (!badge || (badge.heldCount === 0 && badge.pendingJoinCount === 0)) return null
      return h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          onClick: () => {
            setMenuOpen(false)
            onOpenGuildForSession(sessionId)
          },
        },
        '查看公会任务',
      )
    }

    // ======================================================================
    // INTENT TREE · GUILD HUB (Global Intake, Routing, Awareness & Sediment)
    // ======================================================================
    const HUB_THEME_STORAGE_KEY = 'dsh-guild-hub-theme'

    function readInitialHubTheme() {
      try {
        if (typeof localStorage !== 'undefined') {
          const saved = localStorage.getItem(HUB_THEME_STORAGE_KEY)
          if (saved === 'parchment' || saved === 'starlight') return saved
          const itTheme = localStorage.getItem('dsh-it-theme')
          if (itTheme === 'parchment' || itTheme === 'starlight') return itTheme
        }
      } catch {}
      return 'parchment'
    }

    function saveHubTheme(theme) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(HUB_THEME_STORAGE_KEY, theme)
        }
      } catch {}
    }

    function baseNameOfPath(p) {
      if (!p) return ''
      const clean = String(p).replace(/[\\/]+$/, '')
      const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'))
      return idx >= 0 ? clean.slice(idx + 1) : clean
    }

    function normalizeSourceLabel(sourceKind) {
      const k = String(sourceKind || '').toLowerCase()
      if (!k || k === 'user' || k === 'manual' || k === 'quick' || k === 'quick-drop') return '随手记'
      if (k === 'daily' || k === 'weekly' || k === 'awareness' || k === 'daily-report') return '觉照断点'
      if (k === 'sediment' || k === 'note' || k === 'notes' || k === 'inbox') return '沉淀反哺'
      if (k === 'workspace-intent-tree' || k === 'intent-tree' || k === 'workspace') return '意图树回流'
      if (k === 'session') return '会话'
      if (k === 'hub') return '集散池'
      return sourceKind
    }

    function normalizeAdapterRoles(roles) {
      const list = Array.isArray(roles) ? roles.map(r => String(r).toLowerCase()) : []
      const hasSource = list.includes('source')
      const hasSink = list.includes('sink')
      if (hasSource && hasSink) return '来⇄去'
      if (hasSource) return '来处'
      if (hasSink) return '去处'
      return '观察'
    }

    function resolveSinkId(adapters, category) {
      const list = Array.isArray(adapters) ? adapters : []
      const sinks = list.filter(a => !Array.isArray(a?.roles) || a.roles.includes('sink'))
      if (category === 'workspace') {
        const hit = sinks.find(a => /intent|workspace/i.test(String(a?.id || '')))
        return hit?.id || 'intent-tree'
      }
      if (category === 'sediment') {
        const hit = sinks.find(a => /sediment|note|inbox|river/i.test(String(a?.id || '')))
        return hit?.id || 'sediment'
      }
      if (category === 'session') {
        const hit = sinks.find(a => /session|chat/i.test(String(a?.id || '')))
        return hit?.id || 'session'
      }
      return category
    }

    function detectSuggestedCategory(suggestedSink) {
      const s = String(suggestedSink || '').toLowerCase()
      if (!s) return null
      if (/intent|workspace/.test(s)) return 'workspace'
      if (/sediment|note|inbox/.test(s)) return 'sediment'
      if (/session/.test(s)) return 'session'
      return null
    }

    function formatSuggestedSinkLabel(suggestedSink) {
      const cat = detectSuggestedCategory(suggestedSink)
      if (cat === 'workspace') return '建议 → 工作区意图树'
      if (cat === 'sediment') return '建议 → 沉淀整理'
      if (cat === 'session') return '建议 → 会话待收'
      return suggestedSink ? `建议 → ${suggestedSink}` : ''
    }

    function normalizePeek(entry) {
      const routes = Array.isArray(entry?.routes) ? entry.routes : []
      const lastRoute = routes.length > 0 ? routes[routes.length - 1] : (entry?.route || entry?.lastRoute || null)
      const raw = entry?.peek || lastRoute?.peek || null
      const statusRaw = String(raw?.status || raw?.state || '').toLowerCase()
      const summary = raw?.summary || raw?.detail || raw?.label || ''

      if (['active', 'running', 'open', 'in_progress', 'pending', 'needs_decision', 'alive', 'queued', 'debt', 'blocked'].includes(statusRaw)) {
        return { kind: 'active', label: raw?.label || (statusRaw === 'debt' ? '待点亮' : '活跃'), summary }
      }
      if (['completed', 'done', 'accepted', 'finished', 'resolved', 'settled'].includes(statusRaw)) {
        return { kind: 'done', label: raw?.label || '已完成', summary }
      }
      if (['missing', 'gone', 'deleted', 'not_found', 'lost', 'archived', 'uninitialized'].includes(statusRaw) || raw?.exists === false) {
        return { kind: 'missing', label: raw?.label || '已消失', summary }
      }
      return { kind: 'unknown', label: raw?.label || '已流转', summary }
    }

    function normalizeRouteSummary(entry) {
      const routes = Array.isArray(entry?.routes) ? entry.routes : []
      const r = routes.length > 0 ? routes[routes.length - 1] : (entry?.route || entry?.lastRoute || null)
      if (!r) return '已分流'
      const cat = detectSuggestedCategory(r.sinkId)
      const sinkName = cat === 'workspace'
        ? '工作区意图树'
        : cat === 'sediment'
          ? '沉淀整理'
          : cat === 'session'
            ? '会话待收'
            : (r.sinkLabel || r.sinkId || '目标')
      const targetName = r.targetLabel || baseNameOfPath(r.target) || r.target || ''
      const modeName = r.mode === 'open' ? '开放灵感' : r.mode === 'node' ? '意图节点' : ''
      return [sinkName, targetName, modeName].filter(Boolean).join(' · ')
    }

    function normalizeHit(hit, idx) {
      const kind = String(hit?.kind || hit?.sourceKind || hit?.source || hit?.adapterId || 'hub').toLowerCase()
      const title = hit?.title || hit?.text || hit?.label || hit?.id || `结果 ${idx + 1}`
      const rawExcerpt = hit?.excerpt || hit?.snippet || (hit?.title && hit?.text && hit.text !== hit.title ? hit.text : '')
      const location = hit?.workspaceName || baseNameOfPath(hit?.workspace) || baseNameOfPath(hit?.path || hit?.sourceFile) || ''
      const sessionId = hit?.sessionId || (kind === 'session' ? hit?.id : null)
      return {
        key: hit?.id || `${kind}-${idx}`,
        kind,
        kindLabel: normalizeSourceLabel(kind),
        title: String(title),
        excerpt: String(rawExcerpt || ''),
        location,
        path: hit?.path || hit?.sourceFile || hit?.workspace || '',
        sessionId,
        raw: hit,
      }
    }

    function createHubStore() {
      let state = {
        loading: false,
        loaded: false,
        error: null,
        legacyFallback: false,
        activeTab: 'hub', // 'hub' | 'awareness' | 'legacy'
        overview: null,
        query: '',
        queryLoading: false,
        queryHits: [],
        queryError: null,
        toast: null, // { text, type: 'info' | 'error' }
        busyKey: null,
      }
      const listeners = new Set()
      let inflightOverview = null
      let querySeq = 0

      function emit() {
        for (const fn of listeners) {
          try { fn(state) } catch {}
        }
      }

      function setState(patch) {
        state = { ...state, ...patch }
        emit()
      }

      async function requestHubJson(url, opts = {}) {
        const res = await fetch(url, {
          credentials: 'same-origin',
          ...opts,
          headers: {
            'content-type': 'application/json',
            ...(opts.headers || {}),
          },
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || data.ok === false) {
          const err = new Error(data?.error?.message || `HTTP ${res.status}`)
          err.status = res.status
          err.code = data?.error?.code
          throw err
        }
        return data
      }

      async function fetchOverview({ silent = false, q = '', status = '' } = {}) {
        if (inflightOverview) return inflightOverview
        if (!silent && !state.loaded) setState({ loading: true, error: null })
        const params = new URLSearchParams()
        if (q) params.set('q', q)
        if (status) params.set('status', status)
        const qs = params.toString()
        const url = `/api/dsh-guild/hub/overview${qs ? `?${qs}` : ''}`

        inflightOverview = (async () => {
          try {
            const data = await requestHubJson(url)
            const patch = {
              loading: false,
              loaded: true,
              error: null,
              legacyFallback: false,
              overview: data,
            }
            if (q && data?.query && Array.isArray(data.query.hits)) {
              patch.queryHits = data.query.hits
            }
            setState(patch)
            return data
          } catch (err) {
            if (err && (err.status === 404 || err.status === 501)) {
              setState({
                loading: false,
                loaded: true,
                error: null,
                legacyFallback: true,
              })
              return null
            }
            setState({
              loading: false,
              error: err instanceof Error ? err.message : String(err),
            })
            return null
          } finally {
            inflightOverview = null
          }
        })()
        return inflightOverview
      }

      async function emitEntry(payload) {
        setState({ busyKey: 'emit' })
        try {
          const res = await requestHubJson('/api/dsh-guild/hub/emit', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          await fetchOverview({ silent: true })
          return res
        } finally {
          setState({ busyKey: null })
        }
      }

      async function routeEntry(payload) {
        setState({ busyKey: `route:${payload.entryId}` })
        try {
          const res = await requestHubJson('/api/dsh-guild/hub/route', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          await fetchOverview({ silent: true })
          return res
        } finally {
          setState({ busyKey: null })
        }
      }

      async function setEntryState(payload) {
        setState({ busyKey: `state:${payload.entryId}` })
        try {
          const res = await requestHubJson('/api/dsh-guild/hub/state', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          await fetchOverview({ silent: true })
          return res
        } finally {
          setState({ busyKey: null })
        }
      }

      async function scanDaily(payload = {}) {
        setState({ busyKey: payload.keys?.length === 1 ? `daily:${payload.keys[0]}` : 'daily:all' })
        try {
          const res = await requestHubJson('/api/dsh-guild/hub/scan-daily', {
            method: 'POST',
            body: JSON.stringify(payload),
          })
          await fetchOverview({ silent: true })
          return res
        } finally {
          setState({ busyKey: null })
        }
      }

      async function runQuery(rawQuery) {
        const q = String(rawQuery ?? '')
        setState({ query: q })
        const trimmed = q.trim()
        if (!trimmed) {
          querySeq += 1
          setState({ queryLoading: false, queryHits: [], queryError: null })
          return { ok: true, q: '', hits: [] }
        }
        const seq = ++querySeq
        setState({ queryLoading: true, queryError: null })
        try {
          const data = await requestHubJson(`/api/dsh-guild/hub/query?q=${encodeURIComponent(trimmed)}`)
          if (seq === querySeq) {
            setState({
              queryLoading: false,
              queryHits: Array.isArray(data.hits) ? data.hits : [],
              queryError: null,
            })
          }
          return data
        } catch (err) {
          if (seq === querySeq) {
            setState({
              queryLoading: false,
              queryError: err instanceof Error ? err.message : String(err),
            })
          }
          return null
        }
      }

      function showToast(text, type = 'info') {
        setState({ toast: text ? { text, type } : null })
      }

      async function retryHub() {
        setState({ legacyFallback: false, activeTab: 'hub', error: null })
        return fetchOverview({ silent: false })
      }

      function subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      }

      return {
        getState: () => state,
        setState,
        subscribe,
        fetchOverview,
        emitEntry,
        routeEntry,
        setEntryState,
        scanDaily,
        runQuery,
        showToast,
        retryHub,
      }
    }

    function useHubStore(hubStore) {
      const [, force] = useState(0)
      useEffect(() => hubStore.subscribe(() => force(n => n + 1)), [hubStore])
      return hubStore.getState()
    }

    // ---- Hub Inbox Entry Card with 1-click Inline Routing ----
    function HubInboxEntryCard({ entry, overview, busyKey, onRoute, onSetState }) {
      const suggestedCat = detectSuggestedCategory(entry.suggestedSink)
      const [routingOpen, setRoutingOpen] = useState(false)
      const [sinkCat, setSinkCat] = useState(suggestedCat || 'workspace')
      const workspaces = overview?.workspaces || []
      const sedimentTargets = (overview?.sediment?.targets && overview.sediment.targets.length > 0)
        ? overview.sediment.targets
        : [{ id: 'inbox', label: '顺手便签 (inbox.md)' }]
      const sessions = overview?.sessions || []

      const [wsTarget, setWsTarget] = useState(() => workspaces[0]?.workspace || '')
      const [wsMode, setWsMode] = useState('node')
      const [sedTarget, setSedTarget] = useState(() => sedimentTargets[0]?.id || 'inbox')
      const [sessTarget, setSessTarget] = useState(() => {
        const active = sessions.find(s => s.isActive)
        return active?.id || sessions[0]?.id || ''
      })
      const [note, setNote] = useState('')

      useEffect(() => {
        if (!wsTarget && workspaces[0]?.workspace) setWsTarget(workspaces[0].workspace)
      }, [workspaces, wsTarget])

      useEffect(() => {
        if (!sedTarget && sedimentTargets[0]?.id) setSedTarget(sedimentTargets[0].id)
      }, [sedimentTargets, sedTarget])

      useEffect(() => {
        if (!sessTarget && sessions[0]?.id) {
          const active = sessions.find(s => s.isActive)
          setSessTarget(active?.id || sessions[0].id)
        }
      }, [sessions, sessTarget])

      const isBusy = busyKey === `route:${entry.id}` || busyKey === `state:${entry.id}`
      const showSeparateText = entry.text && entry.title && entry.text.trim() !== entry.title.trim()

      async function handleConfirmRoute() {
        const sinkId = resolveSinkId(overview?.adapters, sinkCat)
        let target = ''
        let mode = undefined
        if (sinkCat === 'workspace') {
          target = wsTarget || workspaces[0]?.workspace || ''
          mode = wsMode
        } else if (sinkCat === 'sediment') {
          target = sedTarget || sedimentTargets[0]?.id || 'inbox'
        } else if (sinkCat === 'session') {
          target = sessTarget || sessions[0]?.id || ''
        }
        if (!target) return
        const ok = await onRoute({
          entryId: entry.id,
          sinkId,
          target,
          ...(mode ? { mode } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        })
        if (ok) {
          setRoutingOpen(false)
          setNote('')
        }
      }

      const currentTargetReady = sinkCat === 'workspace'
        ? Boolean(wsTarget || workspaces[0]?.workspace)
        : sinkCat === 'sediment'
          ? Boolean(sedTarget || sedimentTargets[0]?.id)
          : Boolean(sessTarget || sessions[0]?.id)

      return h(
        'article',
        { className: 'dsh-hub-entry', 'data-hub-entry-id': entry.id },
        h(
          'div',
          { className: 'dsh-hub-entry-top' },
          h(
            'div',
            { className: 'dsh-hub-entry-badges' },
            h('span', { className: 'dsh-hub-badge' }, normalizeSourceLabel(entry.sourceKind)),
            entry.suggestedSink && h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-badge is-gold',
                style: { cursor: 'pointer' },
                onClick: () => {
                  if (suggestedCat) setSinkCat(suggestedCat)
                  setRoutingOpen(true)
                },
                title: '点击按建议去处展开分流',
              },
              formatSuggestedSinkLabel(entry.suggestedSink),
            ),
          ),
          entry.createdAt && h('span', { className: 'dsh-hub-section-sub' }, formatShortTime(entry.createdAt)),
        ),
        h('div', { className: 'dsh-hub-entry-title' }, entry.title || entry.text),
        showSeparateText && h('div', { className: 'dsh-hub-entry-text' }, entry.text),
        h(
          'div',
          { className: 'dsh-hub-entry-actions' },
          h(
            'div',
            { className: 'dsh-hub-action-row' },
            h(
              'button',
              {
                type: 'button',
                className: `dsh-hub-btn is-xs${routingOpen ? ' is-primary' : ''}`,
                disabled: isBusy,
                onClick: () => setRoutingOpen(v => !v),
              },
              h(RouteIcon, { size: 12 }),
              routingOpen ? '收起分流' : '就地分流',
            ),
          ),
          h(
            'div',
            { className: 'dsh-hub-action-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-btn is-xs is-ghost',
                disabled: isBusy,
                onClick: () => onSetState(entry.id, 'dormant'),
                title: '暂不处理，安静沉睡收纳',
              },
              '沉睡',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-btn is-xs is-ghost',
                disabled: isBusy,
                onClick: () => onSetState(entry.id, 'dismissed'),
                title: '直接收起，不再占视觉位置',
              },
              '收起',
            ),
          ),
        ),

        routingOpen && h(
          'div',
          { className: 'dsh-hub-route-box', 'data-hub-route-box': entry.id },
          h(
            'div',
            { className: 'dsh-hub-sink-pills', role: 'radiogroup', 'aria-label': '选择分流去处' },
            [
              { id: 'workspace', label: '工作区意图树' },
              { id: 'sediment', label: '沉淀整理' },
              { id: 'session', label: '会话待收' },
            ].map(opt =>
              h(
                'button',
                {
                  key: opt.id,
                  type: 'button',
                  className: `dsh-hub-sink-pill${sinkCat === opt.id ? ' is-selected' : ''}`,
                  'aria-pressed': String(sinkCat === opt.id),
                  onClick: () => setSinkCat(opt.id),
                },
                opt.label,
              ),
            ),
          ),

          h(
            'div',
            { className: 'dsh-hub-route-controls' },
            sinkCat === 'workspace' && h(
              React.Fragment,
              null,
              h(
                'select',
                {
                  className: 'dsh-hub-select',
                  'aria-label': '目标工作区',
                  value: wsTarget,
                  onChange: (e) => setWsTarget(e.target.value),
                },
                workspaces.length === 0
                  ? h('option', { value: '' }, '暂无可用工作区')
                  : workspaces.map(w =>
                      h('option', { key: w.workspace, value: w.workspace }, w.name || baseNameOfPath(w.workspace)),
                    ),
              ),
              h(
                'select',
                {
                  className: 'dsh-hub-select',
                  style: { minWidth: '108px' },
                  'aria-label': '写入形态',
                  value: wsMode,
                  onChange: (e) => setWsMode(e.target.value),
                },
                h('option', { value: 'node' }, '作为意图节点'),
                h('option', { value: 'open' }, '作为开放灵感'),
              ),
            ),

            sinkCat === 'sediment' && h(
              'select',
              {
                className: 'dsh-hub-select',
                'aria-label': '沉淀去处',
                value: sedTarget,
                onChange: (e) => setSedTarget(e.target.value),
              },
              sedimentTargets.map(t =>
                h('option', { key: t.id, value: t.id }, t.label || t.id),
              ),
            ),

            sinkCat === 'session' && h(
              'select',
              {
                className: 'dsh-hub-select',
                'aria-label': '目标会话',
                value: sessTarget,
                onChange: (e) => setSessTarget(e.target.value),
              },
              sessions.length === 0
                ? h('option', { value: '' }, '暂无可选会话')
                : sessions.map(s =>
                    h(
                      'option',
                      { key: s.id, value: s.id },
                      `${s.isActive ? '● ' : ''}${s.title || shortId(s.id)}${s.workspace ? ` · ${baseNameOfPath(s.workspace)}` : ''}`,
                    ),
                  ),
            ),

            h('input', {
              type: 'text',
              className: 'dsh-hub-inline-input',
              placeholder: '附言（可选）…',
              value: note,
              onChange: (e) => setNote(e.target.value),
              onKeyDown: (e) => {
                if (e.key === 'Enter' && currentTargetReady && !isBusy) {
                  e.preventDefault()
                  void handleConfirmRoute()
                }
              },
            }),

            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-btn is-xs is-primary',
                disabled: isBusy || !currentTargetReady,
                onClick: handleConfirmRoute,
              },
              isBusy ? '分流中…' : '确认分流',
            ),
          ),
        ),
      )
    }

    // ---- Federated Workspace Overview Card (L0 + collapsible L1 + Rule Roots) ----
    function FederatedWorkspaceCard({ ws, busyKey, onSendBackToHub }) {
      const [expandedRoots, setExpandedRoots] = useState({})
      const roots = Array.isArray(ws.roots) ? ws.roots : []
      const ruleRoots = Array.isArray(ws.ruleRoots) ? ws.ruleRoots : []
      const counts = ws.counts || {}
      const decisionCount = counts.needsDecision ?? counts.needs_decision ?? roots.filter(r => r.status === 'needs_decision').length
      const activeCount = counts.running ?? counts.active ?? roots.length

      function toggleRoot(id) {
        setExpandedRoots(prev => ({ ...prev, [id]: !prev[id] }))
      }

      return h(
        'div',
        { className: 'dsh-hub-ws-card', 'data-hub-workspace': ws.workspace },
        h(
          'div',
          { className: 'dsh-hub-ws-head' },
          h(
            'div',
            { style: { minWidth: 0 } },
            h('div', { className: 'dsh-hub-ws-name' }, ws.name || baseNameOfPath(ws.workspace)),
            ws.name && ws.workspace && baseNameOfPath(ws.workspace) !== ws.name && h(
              'div',
              { className: 'dsh-hub-section-sub' },
              baseNameOfPath(ws.workspace),
            ),
          ),
          h(
            'div',
            { className: 'dsh-hub-entry-badges' },
            decisionCount > 0 && h('span', { className: 'dsh-hub-badge is-decision' }, `待拍板 ${decisionCount}`),
            h('span', { className: 'dsh-hub-badge is-active' }, `活跃 ${activeCount}`),
          ),
        ),

        roots.length === 0
          ? h('div', { className: 'dsh-hub-section-sub' }, '当前无进行中的 L0 主线')
          : h(
              'div',
              { className: 'dsh-hub-root-list' },
              roots.map(root => {
                const children = Array.isArray(root.children) ? root.children : []
                const isOpen = Boolean(expandedRoots[root.id])
                const st = root.status || 'running'
                return h(
                  'div',
                  { key: root.id, className: 'dsh-hub-root-item' },
                  h(
                    'div',
                    { className: 'dsh-hub-root-row' },
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-hub-root-trigger',
                        onClick: () => toggleRoot(root.id),
                        'aria-expanded': String(isOpen),
                      },
                      h('span', { className: `dsh-hub-status-dot s-${st}` }),
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, root.title),
                      children.length > 0 && h(
                        'span',
                        { className: 'dsh-hub-section-sub', style: { flex: 'none' } },
                        `${isOpen ? '▾' : '▸'} ${children.length}`,
                      ),
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-hub-btn is-xs is-ghost',
                        disabled: busyKey === 'emit',
                        onClick: () => onSendBackToHub({
                          title: root.title,
                          text: root.decisionQuestion
                            ? `[${ws.name || baseNameOfPath(ws.workspace)}] ${root.title} — 待拍板：${root.decisionQuestion}`
                            : `[${ws.name || baseNameOfPath(ws.workspace)}] ${root.title}`,
                          sourceKind: 'workspace-intent-tree',
                          originPath: ws.workspace,
                        }),
                        title: '把这条意图送回集散池重新整理或分流',
                      },
                      '送回集散池',
                    ),
                  ),
                  (root.status === 'needs_decision' || root.decisionQuestion) && h(
                    'div',
                    { className: 'dsh-hub-decision-hint' },
                    root.decisionQuestion ? `待拍板：${root.decisionQuestion}` : '待拍板决策',
                  ),
                  isOpen && children.length > 0 && h(
                    'div',
                    { className: 'dsh-hub-l1-list' },
                    children.map(ch =>
                      h(
                        'div',
                        { key: ch.id, className: 'dsh-hub-l1-row' },
                        h('span', { className: `dsh-hub-status-dot s-${ch.status || 'debt'}` }),
                        h('span', { className: 'dsh-hub-l1-title', title: ch.title }, ch.title),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'dsh-hub-btn is-xs is-ghost',
                            disabled: busyKey === 'emit',
                            onClick: () => onSendBackToHub({
                              title: ch.title,
                              text: `[${ws.name || baseNameOfPath(ws.workspace)} / ${root.title}] ${ch.title}`,
                              sourceKind: 'workspace-intent-tree',
                              originPath: ws.workspace,
                            }),
                          },
                          '送回池',
                        ),
                      ),
                    ),
                  ),
                )
              }),
            ),

        ruleRoots.length > 0 && h(
          'div',
          { className: 'dsh-hub-rule-strip' },
          ruleRoots.map(rr => {
            const cnt = rr.count ?? rr.totalTrees ?? (Array.isArray(rr.rootIds) ? rr.rootIds.length : 0)
            return h(
              'span',
              { key: rr.id || rr.title, className: 'dsh-hub-rule-pill' },
              h('span', null, rr.title || rr.label || rr.id),
              h('strong', null, String(cnt)),
            )
          }),
        ),
      )
    }

    // ---- Tab 2: Awareness Daily/Weekly + Sediment Riverbed ----
    function HubAwarenessSedimentTab({ overview, busyKey, onScanDaily, onEmit }) {
      const [reportsOpen, setReportsOpen] = useState(false)
      const daily = overview?.daily || {}
      const pendingItems = Array.isArray(daily.pendingItems) ? daily.pendingItems : []
      const reports = Array.isArray(daily.reports) ? daily.reports : []
      const sediment = overview?.sediment || {}
      const sedEntries = Array.isArray(sediment.entries) ? sediment.entries : []
      const sedTargets = Array.isArray(sediment.targets) ? sediment.targets : []
      const unaddedCount = pendingItems.filter(it => !it.alreadyInHub).length

      return h(
        'div',
        { className: 'dsh-hub-grid is-even' },
        // Left: Daily & Weekly Awareness Breakpoints
        h(
          'section',
          { className: 'dsh-hub-section', 'data-hub-section': 'daily-awareness' },
          h(
            'div',
            { className: 'dsh-hub-section-head' },
            h(
              'div',
              null,
              h('h2', { className: 'dsh-hub-section-title' }, h(ClockIcon, { size: 14 }), '每日 / 每周觉照断点'),
              h(
                'div',
                { className: 'dsh-hub-section-sub' },
                daily.latestDate
                  ? `最新觉照 ${daily.latestDate}${daily.latestPath ? ` · ${baseNameOfPath(daily.latestPath)}` : ''}`
                  : '从日报与周报拾取尚未收口的小尾巴',
              ),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-btn is-xs is-primary',
                disabled: unaddedCount === 0 || busyKey === 'daily:all',
                onClick: () => onScanDaily({}),
              },
              busyKey === 'daily:all' ? '收入中…' : `一键收入集散池${unaddedCount > 0 ? `（${unaddedCount}）` : ''}`,
            ),
          ),
          h(
            'div',
            { className: 'dsh-hub-section-body' },
            pendingItems.length === 0
              ? h('div', { className: 'dsh-hub-empty' }, '最新觉照里没有悬空断点，当下很清澈。')
              : pendingItems.map(item =>
                  h(
                    'div',
                    { key: item.key, className: 'dsh-hub-entry', 'data-daily-key': item.key },
                    h(
                      'div',
                      { className: 'dsh-hub-entry-top' },
                      h('span', { className: 'dsh-hub-badge is-gold' }, item.sourceFile ? baseNameOfPath(item.sourceFile) : '觉照断点'),
                      item.alreadyInHub
                        ? h('span', { className: 'dsh-hub-badge is-done' }, '已在集散池')
                        : h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-hub-btn is-xs',
                              disabled: busyKey === `daily:${item.key}`,
                              onClick: () => onScanDaily({ keys: [item.key] }),
                            },
                            busyKey === `daily:${item.key}` ? '收入中…' : '收入集散池',
                          ),
                    ),
                    h('div', { className: 'dsh-hub-entry-title' }, item.title || item.text),
                    item.text && item.title && item.text.trim() !== item.title.trim() && h(
                      'div',
                      { className: 'dsh-hub-entry-text' },
                      item.text,
                    ),
                  ),
                ),

            reports.length > 0 && h(
              'div',
              { className: 'dsh-hub-dormant-capsule' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-hub-collapse-head',
                  onClick: () => setReportsOpen(v => !v),
                  'aria-expanded': String(reportsOpen),
                },
                h('span', null, `${reportsOpen ? '▾' : '▸'} 日报 / 周报清单（${reports.length}）`),
                h('span', { className: 'dsh-hub-section-sub' }, reportsOpen ? '收起' : '展开查看'),
              ),
              reportsOpen && h(
                'div',
                { className: 'dsh-hub-section-body' },
                reports.map((rep, idx) =>
                  h(
                    'div',
                    { key: rep.path || rep.date || idx, className: 'dsh-hub-routed-row' },
                    h(
                      'div',
                      { style: { minWidth: 0, flex: 1 } },
                      h('div', { className: 'dsh-hub-entry-title' }, rep.title || rep.date || baseNameOfPath(rep.path)),
                      rep.excerpt && h('div', { className: 'dsh-hub-entry-text' }, rep.excerpt),
                      rep.path && h('div', { className: 'dsh-hub-hit-meta' }, baseNameOfPath(rep.path)),
                    ),
                    rep.kind && h('span', { className: 'dsh-hub-badge' }, rep.kind === 'weekly' ? '周报' : '日报'),
                  ),
                ),
              ),
            ),
          ),
        ),

        // Right: Sediment Riverbed Index (Both Sink & Source)
        h(
          'section',
          { className: 'dsh-hub-section', 'data-hub-section': 'sediment-riverbed' },
          h(
            'div',
            { className: 'dsh-hub-section-head' },
            h(
              'div',
              null,
              h('h2', { className: 'dsh-hub-section-title' }, h(LeafBookIcon, { size: 14 }), '沉淀河床索引'),
              h('div', { className: 'dsh-hub-section-sub' }, '沉淀既是集散去处，也是随时可唤醒的来处'),
            ),
            sedTargets.length > 0 && h(
              'div',
              { className: 'dsh-hub-entry-badges' },
              sedTargets.map(t => h('span', { key: t.id, className: 'dsh-hub-badge' }, t.label || t.id)),
            ),
          ),
          h(
            'div',
            { className: 'dsh-hub-section-body' },
            sedEntries.length === 0
              ? h('div', { className: 'dsh-hub-empty' }, '河床暂无沉淀条目；在集散枢纽把条目分流到「沉淀整理」后会出现在这里。')
              : sedEntries.map(entry =>
                  h(
                    'div',
                    { key: entry.id, className: 'dsh-hub-entry', 'data-sediment-id': entry.id },
                    h(
                      'div',
                      { className: 'dsh-hub-entry-top' },
                      h(
                        'div',
                        { className: 'dsh-hub-entry-badges' },
                        h('span', { className: 'dsh-hub-badge' }, entry.kind || '沉淀笔记'),
                        entry.updatedAt && h('span', { className: 'dsh-hub-section-sub' }, formatShortTime(entry.updatedAt)),
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'dsh-hub-btn is-xs',
                          disabled: busyKey === 'emit',
                          onClick: () => onEmit({
                            title: entry.title,
                            text: entry.excerpt ? `${entry.title}\n${entry.excerpt}` : entry.title,
                            sourceKind: 'sediment',
                            originPath: entry.path,
                          }),
                        },
                        '反哺进集散池',
                      ),
                    ),
                    h('div', { className: 'dsh-hub-entry-title' }, entry.title),
                    entry.excerpt && h('div', { className: 'dsh-hub-entry-text' }, entry.excerpt),
                    entry.path && h('div', { className: 'dsh-hub-hit-meta' }, baseNameOfPath(entry.path)),
                  ),
                ),
          ),
        ),
      )
    }

    // ---- Main Unified Intent Tree · Guild Hub Application ----
    function GuildHubApp({ hubStore, legacyStore, onOpenSession }) {
      const hubState = useHubStore(hubStore)
      const legacyState = useStore(legacyStore)
      const [theme, setTheme] = useState(readInitialHubTheme)
      const [dropText, setDropText] = useState('')
      const [routedOpen, setRoutedOpen] = useState(false)
      const [dormantOpen, setDormantOpen] = useState(false)
      const searchTimerRef = useRef(null)

      useEffect(() => {
        void hubStore.fetchOverview({ silent: false })
      }, [hubStore])

      useEffect(() => () => {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current)
      }, [])

      function toggleTheme() {
        const next = theme === 'parchment' ? 'starlight' : 'parchment'
        setTheme(next)
        saveHubTheme(next)
      }

      async function handleQuickDrop(ev) {
        if (ev) ev.preventDefault()
        const text = dropText.trim()
        if (!text || hubState.busyKey === 'emit') return
        try {
          await hubStore.emitEntry({ text, sourceKind: 'user' })
          setDropText('')
          hubStore.showToast('已随手丢进集散池，随时可就地分流。')
        } catch (err) {
          hubStore.showToast(err instanceof Error ? err.message : String(err), 'error')
        }
      }

      function handleSearchChange(val) {
        hubStore.setState({ query: val })
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current)
        if (!val.trim()) {
          void hubStore.runQuery('')
          return
        }
        searchTimerRef.current = setTimeout(() => {
          void hubStore.runQuery(val)
        }, 160)
      }

      async function handleRoute(payload) {
        try {
          await hubStore.routeEntry(payload)
          hubStore.showToast('已完成分流，可在下方「已流转回看」追踪实时状态。')
          return true
        } catch (err) {
          hubStore.showToast(err instanceof Error ? err.message : String(err), 'error')
          return false
        }
      }

      async function handleSetState(entryId, status) {
        try {
          await hubStore.setEntryState({ entryId, status })
          const msg = status === 'dormant'
            ? '已移入沉睡收纳，不会打扰你。'
            : status === 'dismissed'
              ? '已安静收起。'
              : '已重新放回流动集散池。'
          hubStore.showToast(msg)
        } catch (err) {
          hubStore.showToast(err instanceof Error ? err.message : String(err), 'error')
        }
      }

      async function handleEmitExternal(payload) {
        try {
          await hubStore.emitEntry(payload)
          hubStore.showToast(`已收入集散池：${payload.title || payload.text.slice(0, 28)}`)
        } catch (err) {
          hubStore.showToast(err instanceof Error ? err.message : String(err), 'error')
        }
      }

      async function handleScanDaily(payload) {
        try {
          const res = await hubStore.scanDaily(payload)
          const addedCount = Array.isArray(res?.added) ? res.added.length : Number(res?.added || 0)
          hubStore.showToast(
            addedCount > 0
              ? `已从觉照断点收入 ${addedCount} 条到集散池。`
              : '所选觉照断点已在集散池中，无需重复收入。',
          )
        } catch (err) {
          hubStore.showToast(err instanceof Error ? err.message : String(err), 'error')
        }
      }

      // Graceful 404 fallback when running against an older backend before restart
      if (hubState.legacyFallback) {
        return h(
          'div',
          { className: 'dsh-hub-app', 'data-hub-theme': theme, 'data-hub-fallback': 'legacy' },
          h(
            'div',
            { className: 'dsh-hub-banner', role: 'status' },
            h(
              'span',
              { className: 'dsh-hub-banner-text' },
              '当前后端尚未启用「集散枢纽」接口，已温和回退到旧版公海面板；重启服务后点击重试即可切入新版集散枢纽。',
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-btn is-xs is-primary',
                onClick: () => void hubStore.retryHub(),
              },
              '重试集散枢纽',
            ),
          ),
          h(GuildBoardPage, { store: legacyStore, onOpenSession, embedded: true }),
        )
      }

      const overview = hubState.overview
      const inbox = overview?.hub?.inbox || []
      const routed = overview?.hub?.routed || []
      const dormant = overview?.hub?.dormant || []
      const dismissedCount = overview?.hub?.dismissedCount || 0
      const workspaces = overview?.workspaces || []
      const adapters = overview?.adapters || []
      const dailyPendingCount = (overview?.daily?.pendingItems || []).filter(i => !i.alreadyInHub).length
      const legacyOpenCount = (legacyState.board?.tickets || []).filter(t => !t.result).length
      const hasSearch = Boolean(hubState.query.trim())
      const normalizedHits = (hubState.queryHits || []).map(normalizeHit)

      return h(
        'div',
        { className: 'dsh-hub-app', 'data-hub-theme': theme },
        // 1. Unified Parchment Top Navigation
        h(
          'header',
          { className: 'dsh-hub-header' },
          h(
            'div',
            { className: 'dsh-hub-brand' },
            h('span', { className: 'dsh-hub-sigil' }, h(HubSigilIcon, { size: 17 })),
            h(
              'div',
              { className: 'dsh-hub-title-wrap' },
              h('h1', { className: 'dsh-hub-title' }, '意图树 · 公会集散枢纽'),
              h('div', { className: 'dsh-hub-subtitle' }, '全局意图集散模块 · 零摩擦收拢、穿透检索与双向流转'),
            ),
          ),

          h(
            'div',
            { className: 'dsh-hub-nav-group' },
            h(
              'nav',
              { className: 'dsh-hub-tabs', role: 'tablist', 'aria-label': '公会集散视图' },
              [
                { id: 'hub', label: '集散枢纽', count: inbox.length },
                { id: 'awareness', label: '觉照与沉淀', count: dailyPendingCount },
                { id: 'legacy', label: '公海 / 前台', count: legacyOpenCount },
              ].map(tab =>
                h(
                  'button',
                  {
                    key: tab.id,
                    type: 'button',
                    role: 'tab',
                    'aria-selected': String(hubState.activeTab === tab.id),
                    className: `dsh-hub-tab${hubState.activeTab === tab.id ? ' is-active' : ''}`,
                    onClick: () => hubStore.setState({ activeTab: tab.id }),
                  },
                  h('span', null, tab.label),
                  tab.count > 0 && h('span', { className: 'dsh-hub-tab-count' }, String(tab.count)),
                ),
              ),
            ),

            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-icon-btn',
                onClick: toggleTheme,
                title: theme === 'parchment' ? '切换到夜色手账' : '切换到手账庭院',
                'aria-label': '切换主题',
              },
              h(SunMoonIcon, { size: 14 }),
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'dsh-hub-icon-btn',
                onClick: () => {
                  void hubStore.fetchOverview({ silent: false })
                  if (hubState.activeTab === 'legacy') void legacyStore.refresh({ silent: false })
                },
                title: '刷新集散枢纽',
                'aria-label': '刷新',
              },
              h(RefreshIcon, { size: 14 }),
            ),
          ),
        ),

        // 2. Quick Drop + Global Piercing Search + Adapter Strip (shown on Hub & Awareness tabs)
        hubState.activeTab !== 'legacy' && h(
          'div',
          { className: 'dsh-hub-dock' },
          h(
            'div',
            { className: 'dsh-hub-dock-inputs' },
            h(
              'form',
              { className: 'dsh-hub-drop-box', onSubmit: handleQuickDrop },
              h('input', {
                type: 'text',
                className: 'dsh-hub-drop-input',
                'aria-label': '快速投递到集散池',
                placeholder: '随手丢一句想法、阻力或线索，回车立刻进集散池（零必填）…',
                value: dropText,
                onChange: (e) => setDropText(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void handleQuickDrop()
                  }
                },
              }),
              h(
                'button',
                {
                  type: 'submit',
                  className: 'dsh-hub-btn is-xs is-primary',
                  disabled: !dropText.trim() || hubState.busyKey === 'emit',
                },
                hubState.busyKey === 'emit' ? '投递中…' : '回车投递',
              ),
            ),

            h(
              'div',
              { className: 'dsh-hub-search-box' },
              h('span', { className: 'dsh-hub-search-icon' }, h(SearchIcon, { size: 13 })),
              h('input', {
                type: 'search',
                className: 'dsh-hub-search-input',
                'aria-label': '全局穿透搜索',
                placeholder: '穿透搜索：集散池 / 全机意图树 / 日报 / 沉淀 / 会话…',
                value: hubState.query,
                onChange: (e) => handleSearchChange(e.target.value),
                onKeyDown: (e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    if (searchTimerRef.current) clearTimeout(searchTimerRef.current)
                    void hubStore.runQuery(hubState.query)
                  } else if (e.key === 'Escape') {
                    handleSearchChange('')
                  }
                },
              }),
              hubState.query && h(
                'button',
                {
                  type: 'button',
                  className: 'dsh-hub-search-clear',
                  onClick: () => handleSearchChange(''),
                  'aria-label': '清空穿透搜索',
                },
                '×',
              ),
            ),
          ),

          adapters.length > 0 && h(
            'div',
            { className: 'dsh-hub-adapters', 'aria-label': '来处与去处适配器状态' },
            adapters.map(ad =>
              h(
                'span',
                { key: ad.id, className: 'dsh-hub-adapter-pill', 'data-adapter-id': ad.id },
                h('span', { className: 'dsh-hub-adapter-dot' }),
                h('strong', { style: { fontWeight: 600, color: 'var(--hub-text)' } }, ad.label || ad.id),
                h('span', { className: 'dsh-hub-adapter-role' }, normalizeAdapterRoles(ad.roles)),
                ad.summary && h('span', { className: 'dsh-hub-adapter-summary' }, ad.summary),
              ),
            ),
          ),
        ),

        // 3. Feedback Toast / Error Banner
        hubState.toast && h(
          'div',
          { className: `dsh-hub-banner${hubState.toast.type === 'error' ? ' is-error' : ''}`, role: 'status' },
          h('span', { className: 'dsh-hub-banner-text' }, hubState.toast.text),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-hub-btn is-xs is-ghost',
              onClick: () => hubStore.showToast(null),
              'aria-label': '关闭提示',
            },
            h(CloseIcon, { size: 12 }),
          ),
        ),

        hubState.error && hubState.activeTab !== 'legacy' && h(
          'div',
          { className: 'dsh-hub-banner is-error', role: 'alert' },
          h('span', { className: 'dsh-hub-banner-text' }, `加载集散枢纽失败：${hubState.error}`),
          h(
            'button',
            {
              type: 'button',
              className: 'dsh-hub-btn is-xs',
              onClick: () => void hubStore.fetchOverview({ silent: false }),
            },
            '重试',
          ),
        ),

        // 4. Tab Body
        hubState.activeTab === 'legacy'
          ? h(GuildBoardPage, { store: legacyStore, onOpenSession, embedded: true })
          : h(
              'main',
              { className: 'dsh-hub-body' },
              // Live Global Piercing Search Results Panel
              hasSearch && h(
                'section',
                { className: 'dsh-hub-search-panel', 'data-hub-search-results': '1' },
                h(
                  'div',
                  { className: 'dsh-hub-search-panel-head' },
                  h(
                    'span',
                    null,
                    hubState.queryLoading
                      ? `正在穿透检索「${hubState.query.trim()}」…`
                      : `全局穿透结果：${normalizedHits.length} 条命中（关键词「${hubState.query.trim()}」）`,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-hub-btn is-xs is-ghost',
                      onClick: () => handleSearchChange(''),
                    },
                    '关闭结果',
                  ),
                ),
                hubState.queryError
                  ? h('div', { className: 'dsh-hub-section-body' }, `检索失败：${hubState.queryError}`)
                  : normalizedHits.length === 0 && !hubState.queryLoading
                    ? h('div', { className: 'dsh-hub-section-body' }, '未在集散池、工作区意图树、日报、沉淀或会话中找到匹配项。')
                    : h(
                        'div',
                        { className: 'dsh-hub-hit-list' },
                        normalizedHits.map(hit =>
                          h(
                            'div',
                            { key: hit.key, className: 'dsh-hub-hit-row', 'data-hit-kind': hit.kind },
                            h(
                              'div',
                              { className: 'dsh-hub-hit-main' },
                              h(
                                'div',
                                { className: 'dsh-hub-hit-title-row' },
                                h('span', { className: 'dsh-hub-badge is-active' }, hit.kindLabel),
                                h('span', { className: 'dsh-hub-hit-title' }, hit.title),
                              ),
                              hit.excerpt && h('div', { className: 'dsh-hub-hit-excerpt' }, hit.excerpt),
                              hit.location && h('div', { className: 'dsh-hub-hit-meta' }, hit.location),
                            ),
                            h(
                              'div',
                              { className: 'dsh-hub-action-row' },
                              hit.sessionId && h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dsh-hub-btn is-xs',
                                  onClick: () => onOpenSession(hit.sessionId),
                                },
                                '打开会话 ↗',
                              ),
                              hit.kind !== 'hub' && h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'dsh-hub-btn is-xs is-ghost',
                                  disabled: hubState.busyKey === 'emit',
                                  onClick: () => handleEmitExternal({
                                    title: hit.title,
                                    text: hit.excerpt ? `${hit.title}\n${hit.excerpt}` : hit.title,
                                    sourceKind: hit.kind,
                                    originPath: hit.path,
                                  }),
                                },
                                '收入池',
                              ),
                            ),
                          ),
                        ),
                      ),
              ),

              hubState.loading && !overview
                ? h('div', { className: 'dsh-hub-empty' }, '正在翻开意图树集散枢纽…')
                : hubState.activeTab === 'hub'
                  ? h(
                      'div',
                      { className: 'dsh-hub-grid' },
                      // Left / Main Column: Flowing Inbox + Routed Peek History + Quiet Dormant Capsule
                      h(
                        'div',
                        { className: 'dsh-hub-col' },
                        h(
                          'section',
                          { className: 'dsh-hub-section', 'data-hub-section': 'inbox' },
                          h(
                            'div',
                            { className: 'dsh-hub-section-head' },
                            h('h2', { className: 'dsh-hub-section-title' }, h(SparkInboxIcon, { size: 15 }), `流动集散池（${inbox.length}）`),
                            h('span', { className: 'dsh-hub-section-sub' }, '只收拢与分流，不强迫填表'),
                          ),
                          h(
                            'div',
                            { className: 'dsh-hub-section-body' },
                            inbox.length === 0
                              ? h('div', { className: 'dsh-hub-empty' }, '集散池很清爽。随时在上方随手敲一句回车，或去「觉照与沉淀」拾取断点。')
                              : inbox.map(entry =>
                                  h(HubInboxEntryCard, {
                                    key: entry.id,
                                    entry,
                                    overview,
                                    busyKey: hubState.busyKey,
                                    onRoute: handleRoute,
                                    onSetState: handleSetState,
                                  }),
                                ),
                          ),
                        ),

                        // Collapsible Routed History with Live Peek Status Lamps
                        h(
                          'section',
                          { className: 'dsh-hub-section', 'data-hub-section': 'routed' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-hub-collapse-head',
                              onClick: () => setRoutedOpen(v => !v),
                              'aria-expanded': String(routedOpen),
                            },
                            h('span', null, `${routedOpen ? '▾' : '▸'} 已流转回看（${routed.length}）`),
                            h('span', { className: 'dsh-hub-section-sub' }, routed.length > 0 ? '带去处实时状态灯，绝不发后即忘' : '尚无流转记录'),
                          ),
                          routedOpen && h(
                            'div',
                            { className: 'dsh-hub-section-body' },
                            routed.length === 0
                              ? h('div', { className: 'dsh-hub-empty' }, '把集散池条目分流到意图树、沉淀或会话后，会在这里保留实时回看灯。')
                              : routed.map(entry => {
                                  const peek = normalizePeek(entry)
                                  const lastRoute = Array.isArray(entry.routes) && entry.routes.length > 0
                                    ? entry.routes[entry.routes.length - 1]
                                    : (entry.route || null)
                                  const isSessionRoute = detectSuggestedCategory(lastRoute?.sinkId) === 'session' && lastRoute?.target
                                  return h(
                                    'div',
                                    { key: entry.id, className: 'dsh-hub-routed-row', 'data-routed-id': entry.id },
                                    h(
                                      'div',
                                      { style: { minWidth: 0, flex: 1 } },
                                      h('div', { className: 'dsh-hub-entry-title' }, entry.title || entry.text),
                                      h(
                                        'div',
                                        { className: 'dsh-hub-entry-badges', style: { marginTop: '4px' } },
                                        h('span', { className: 'dsh-hub-badge' }, normalizeRouteSummary(entry)),
                                        h(
                                          'span',
                                          { className: `dsh-hub-peek-lamp is-${peek.kind}`, 'data-peek-status': peek.kind },
                                          h('span', { className: 'dsh-hub-peek-dot' }),
                                          peek.label,
                                        ),
                                      ),
                                      peek.summary && h('div', { className: 'dsh-hub-section-sub', style: { marginTop: '3px' } }, peek.summary),
                                    ),
                                    h(
                                      'div',
                                      { className: 'dsh-hub-action-row' },
                                      isSessionRoute && h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'dsh-hub-btn is-xs',
                                          onClick: () => onOpenSession(lastRoute.target),
                                        },
                                        '打开会话 ↗',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'dsh-hub-btn is-xs is-ghost',
                                          disabled: hubState.busyKey === `state:${entry.id}`,
                                          onClick: () => handleSetState(entry.id, 'inbox'),
                                        },
                                        '回池',
                                      ),
                                    ),
                                  )
                                }),
                          ),
                        ),

                        // Quiet Dormant Capsule (no red-dot nagging!)
                        (dormant.length > 0 || dismissedCount > 0) && h(
                          'section',
                          { className: 'dsh-hub-dormant-capsule', 'data-hub-section': 'dormant' },
                          h(
                            'button',
                            {
                              type: 'button',
                              className: 'dsh-hub-collapse-head',
                              onClick: () => setDormantOpen(v => !v),
                              'aria-expanded': String(dormantOpen),
                            },
                            h('span', null, `${dormantOpen ? '▾' : '▸'} 沉睡收纳胶囊（${dormant.length}）`),
                            h(
                              'span',
                              { className: 'dsh-hub-section-sub' },
                              dismissedCount > 0 ? `已安静收起 ${dismissedCount} 条 · 超期自动淡出` : '不堆红点催债，想看再翻',
                            ),
                          ),
                          dormantOpen && h(
                            'div',
                            { className: 'dsh-hub-section-body' },
                            dormant.length === 0
                              ? h('div', { className: 'dsh-hub-section-sub' }, `当前无沉睡条目（已安静收起 ${dismissedCount} 条）。`)
                              : dormant.map(entry =>
                                  h(
                                    'div',
                                    { key: entry.id, className: 'dsh-hub-routed-row', 'data-dormant-id': entry.id },
                                    h(
                                      'div',
                                      { style: { minWidth: 0, flex: 1 } },
                                      h('div', { className: 'dsh-hub-entry-title' }, entry.title || entry.text),
                                      h('div', { className: 'dsh-hub-section-sub' }, `${normalizeSourceLabel(entry.sourceKind)}${entry.updatedAt ? ` · ${formatShortTime(entry.updatedAt)}` : ''}`),
                                    ),
                                    h(
                                      'div',
                                      { className: 'dsh-hub-action-row' },
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'dsh-hub-btn is-xs',
                                          disabled: hubState.busyKey === `state:${entry.id}`,
                                          onClick: () => handleSetState(entry.id, 'inbox'),
                                        },
                                        '唤醒回池',
                                      ),
                                      h(
                                        'button',
                                        {
                                          type: 'button',
                                          className: 'dsh-hub-btn is-xs is-ghost',
                                          disabled: hubState.busyKey === `state:${entry.id}`,
                                          onClick: () => handleSetState(entry.id, 'dismissed'),
                                        },
                                        '收起',
                                      ),
                                    ),
                                  ),
                                ),
                          ),
                        ),
                      ),

                      // Right Column: Federated Workspace Intent Trees (L0 Overview)
                      h(
                        'div',
                        { className: 'dsh-hub-col' },
                        h(
                          'section',
                          { className: 'dsh-hub-section', 'data-hub-section': 'workspaces' },
                          h(
                            'div',
                            { className: 'dsh-hub-section-head' },
                            h('h2', { className: 'dsh-hub-section-title' }, h(HubSigilIcon, { size: 15 }), `全机工作区意图树（${workspaces.length}）`),
                            h('span', { className: 'dsh-hub-section-sub' }, '联邦 L0 主线 · 点按展开 L1'),
                          ),
                          h(
                            'div',
                            { className: 'dsh-hub-section-body' },
                            workspaces.length === 0
                              ? h('div', { className: 'dsh-hub-empty' }, '尚未发现已初始化意图树的工作区。')
                              : workspaces.map(ws =>
                                  h(FederatedWorkspaceCard, {
                                    key: ws.workspace,
                                    ws,
                                    busyKey: hubState.busyKey,
                                    onSendBackToHub: handleEmitExternal,
                                  }),
                                ),
                          ),
                        ),
                      ),
                    )
                  : h(HubAwarenessSedimentTab, {
                      overview,
                      busyKey: hubState.busyKey,
                      onScanDaily: handleScanDaily,
                      onEmit: handleEmitExternal,
                    }),
            ),
      )
    }

    return {
      inject: ['slots', 'layout', 'uiWorkspace'],
      __testHelpers: {
        PANEL_ID,
        GuildHubApp,
        GuildBoardPage,
        createHubStore,
        createGuildStore,
        normalizePeek,
        resolveSinkId,
        normalizeSourceLabel,
        normalizeRouteSummary,
        normalizeHit,
      },
      apply(ctx) {
        const store = createGuildStore()
        const hubStore = createHubStore()

        let styleEl = null
        if (typeof document !== 'undefined' && document.head) {
          styleEl = document.createElement('style')
          styleEl.setAttribute(STYLE_ATTR, '1')
          styleEl.textContent = GUILD_CSS
          document.head.appendChild(styleEl)
        }

        const openSession = (sessionId) => {
          if (!sessionId) return
          if (ctx.uiWorkspace && typeof ctx.uiWorkspace.openSession === 'function') {
            ctx.uiWorkspace.openSession(sessionId)
          }
        }

        const openGuildForSession = (sessionId) => {
          hubStore.setState({ activeTab: 'legacy' })
          store.setState({ filter: 'all', sessionFilter: sessionId })
          if (ctx.layout && typeof ctx.layout.selectPanel === 'function') {
            ctx.layout.selectPanel(PANEL_ID)
          }
          void store.refresh({ silent: true })
        }

        void store.refresh({ silent: true })
        void hubStore.fetchOverview({ silent: true })
        const onFocus = () => {
          if (document.visibilityState === 'visible') {
            void store.refresh({ silent: true })
            if (!hubStore.getState().legacyFallback) {
              void hubStore.fetchOverview({ silent: true })
            }
          }
        }
        if (typeof document !== 'undefined') {
          document.addEventListener('visibilitychange', onFocus)
        }
        const pollTimer = setInterval(() => {
          if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
            void store.refresh({ silent: true })
            if (!hubStore.getState().legacyFallback) {
              void hubStore.fetchOverview({ silent: true })
            }
          }
        }, 30000)

        const offReset = typeof ctx.on === 'function'
          ? ctx.on('connection/reset', () => {
              void store.refresh({ silent: true })
              void hubStore.fetchOverview({ silent: true })
            })
          : null

        const disposeMain = ctx.slots.inject('main', () =>
          ctx.slots.register(
            { name: 'main', key: PANEL_ID },
            () => h(GuildHubApp, { hubStore, legacyStore: store, onOpenSession: openSession }),
          ),
        )

        const disposePanelIcon = ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            {
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 15,
              label: () => '集散枢纽',
            },
            () => h(HubSigilIcon, { size: 16 }),
          ),
        )

        const disposeTrailing = ctx.slots.inject('sidebar.session.row.trailing', () =>
          ctx.slots.register(
            { name: 'sidebar.session.row.trailing', id: 'dsh-guild-badge', order: 40 },
            ({ sessionId }) => h(SessionTrailingBadge, { store, sessionId }),
          ),
        )

        const disposeHover = ctx.slots.inject('sidebar.session.row.hover', () =>
          ctx.slots.register(
            { name: 'sidebar.session.row.hover', id: 'dsh-guild-hover', order: 40 },
            ({ sessionId }) => h(SessionHoverSummary, { store, sessionId }),
          ),
        )

        const disposeMenu = ctx.slots.inject('sidebar.workspaces.session.menu.item', () =>
          ctx.slots.register(
            { name: 'sidebar.workspaces.session.menu.item', id: 'dsh-guild-open', order: 420 },
            ({ sessionId, useMenuOpenState }) =>
              h(SessionMenuGuildItem, { store, sessionId, useMenuOpenState, onOpenGuildForSession: openGuildForSession }),
          ),
        )

        return () => {
          clearInterval(pollTimer)
          if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', onFocus)
          }
          if (typeof offReset === 'function') offReset()
          for (const d of [disposeMain, disposePanelIcon, disposeTrailing, disposeHover, disposeMenu]) {
            try {
              if (typeof d === 'function') d()
            } catch {}
          }
          if (styleEl && styleEl.parentNode) {
            styleEl.parentNode.removeChild(styleEl)
          }
        }
      },
    }
  },
})
