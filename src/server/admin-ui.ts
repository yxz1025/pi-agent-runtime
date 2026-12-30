/**
 * Self-contained, offline-ready AgentCore-style Admin Console HTML served at GET / and GET /admin.
 * Supports multi-Space isolation, dynamic Agent Harness lifecycle, version rollback,
 * dedicated Agent API keys, live SSE debug workbench, and unified Asset Registry (Models / Skills / MCPs).
 */
export const ADMIN_UI_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>AgentCore · pi-agent-runtime 控制台</title>
  <style>
    :root {
      --bg: #f7f8fa;
      --surface: #ffffff;
      --surface-muted: #f3f4f6;
      --surface-mint: linear-gradient(135deg, #f2fbf6 0%, #f7fafc 100%);
      --border: #e5e7eb;
      --border-strong: #d1d5db;
      --ink: #111827;
      --ink-secondary: #4b5563;
      --muted: #6b7280;
      --primary: #111827;
      --primary-hover: #1f2937;
      --brand: #059669;
      --brand-soft: #ecfdf5;
      --accent: #2563eb;
      --accent-soft: #eff6ff;
      --ok: #059669;
      --ok-soft: #ecfdf5;
      --warn: #d97706;
      --warn-soft: #fffbeb;
      --danger: #dc2626;
      --danger-soft: #fef2f2;
      --radius-sm: 6px;
      --radius-md: 10px;
      --radius-lg: 12px;
      --shadow-sm: 0 1px 2px rgba(17, 24, 39, 0.04);
      --shadow-md: 0 4px 16px rgba(17, 24, 39, 0.08);
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; }
    body {
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: 14px;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .hidden { display: none !important; }
    .muted { color: var(--muted); font-size: 12.5px; }
    .mono { font-family: var(--font-mono); }

    /* Top Header */
    .topbar {
      height: 52px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 20px;
      flex-shrink: 0;
      z-index: 30;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-weight: 700;
      font-size: 16px;
      letter-spacing: -0.02em;
    }
    .brand-logo {
      width: 26px;
      height: 26px;
      border-radius: 7px;
      background: linear-gradient(135deg, #10b981, #059669);
      color: #fff;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 13px;
    }
    .brand-sub {
      font-size: 12px;
      font-weight: 500;
      color: var(--muted);
      padding: 2px 8px;
      background: var(--surface-muted);
      border-radius: 999px;
    }
    .topbar-right {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .health-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12px;
      color: var(--ink-secondary);
      background: var(--surface-muted);
      padding: 4px 10px;
      border-radius: 999px;
    }
    .dot-ok {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--ok);
      display: inline-block;
    }
    .key-bar {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .key-bar input {
      width: 170px;
      height: 30px;
      padding: 0 10px;
      font-size: 12px;
    }

    /* Main Shell */
    .app-shell {
      display: flex;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }

    /* Primary Sidebar */
    .sidebar {
      width: 224px;
      background: var(--surface);
      border-right: 1px solid var(--border);
      display: flex;
      flex-direction: column;
      padding: 14px 12px;
      flex-shrink: 0;
      overflow-y: auto;
    }
    .space-box {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-bottom: 16px;
    }
    .space-select-wrap {
      flex: 1;
      position: relative;
      display: flex;
      align-items: center;
    }
    .space-dot {
      position: absolute;
      left: 10px;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--ok);
      pointer-events: none;
    }
    .space-select-wrap select {
      width: 100%;
      height: 34px;
      padding: 0 26px 0 24px;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: var(--surface);
      font-size: 13px;
      font-weight: 500;
      color: var(--ink);
      cursor: pointer;
    }
    .space-add-btn {
      width: 34px;
      height: 34px;
      padding: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: var(--surface);
      color: var(--ink-secondary);
      cursor: pointer;
      font-size: 16px;
    }
    .space-add-btn:hover { background: var(--surface-muted); color: var(--ink); }

    .nav-group-label {
      font-size: 11px;
      font-weight: 600;
      color: var(--muted);
      letter-spacing: 0.04em;
      padding: 12px 10px 6px;
      text-transform: uppercase;
    }
    .nav-item {
      display: flex;
      align-items: center;
      gap: 9px;
      width: 100%;
      padding: 8px 10px;
      border: none;
      border-radius: var(--radius-sm);
      background: transparent;
      color: var(--ink-secondary);
      font-size: 13.5px;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: background 120ms ease, color 120ms ease;
    }
    .nav-item:hover { background: var(--surface-muted); color: var(--ink); }
    .nav-item.active {
      background: #f0f2f5;
      color: var(--ink);
      font-weight: 600;
    }
    .nav-icon {
      width: 16px;
      text-align: center;
      font-size: 14px;
      opacity: 0.8;
    }

    /* Main Content Workspace */
    .workspace {
      flex: 1;
      min-width: 0;
      overflow-y: auto;
      padding: 24px 28px;
    }
    .workspace.no-pad {
      padding: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    .page-title {
      font-size: 20px;
      font-weight: 700;
      margin: 0 0 18px;
      letter-spacing: -0.02em;
    }

    /* Buttons & Inputs */
    button {
      font-family: inherit;
      font-size: 13px;
      font-weight: 500;
      border-radius: var(--radius-sm);
      padding: 7px 14px;
      cursor: pointer;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--ink);
      transition: all 120ms ease;
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    button:hover:not(:disabled) { background: var(--surface-muted); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    button.primary {
      background: var(--primary);
      border-color: var(--primary);
      color: #fff;
    }
    button.primary:hover:not(:disabled) { background: var(--primary-hover); }
    button.danger {
      color: var(--danger);
      border-color: #fecaca;
      background: #fff;
    }
    button.danger:hover:not(:disabled) { background: var(--danger-soft); }
    button.sm { padding: 4px 10px; font-size: 12px; }

    input, select, textarea {
      font-family: inherit;
      font-size: 13px;
      color: var(--ink);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 7px 10px;
      outline: none;
      transition: border-color 120ms ease;
    }
    input:focus, select:focus, textarea:focus {
      border-color: var(--ink);
    }
    textarea { resize: vertical; line-height: 1.5; }

    /* KPI Row */
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      margin-bottom: 18px;
    }
    .kpi-grid-4 {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 14px;
      margin-bottom: 18px;
    }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 16px 20px;
      box-shadow: var(--shadow-sm);
    }
    .kpi-label {
      font-size: 12.5px;
      color: var(--muted);
      margin-bottom: 8px;
    }
    .kpi-value {
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }

    /* Toolbar */
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 18px;
      flex-wrap: wrap;
    }
    .toolbar-left, .toolbar-right {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .search-input { width: 280px; }

    /* Status Badges */
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 500;
    }
    .badge-healthy { color: var(--ok); background: var(--ok-soft); }
    .badge-error { color: var(--danger); background: var(--danger-soft); }
    .badge-stopped { color: var(--muted); background: var(--surface-muted); }
    .badge-tag {
      color: var(--ink-secondary);
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 12px;
    }

    /* Agent Cards Grid */
    .agent-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
      gap: 16px;
    }
    .agent-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 18px;
      box-shadow: var(--shadow-sm);
      cursor: pointer;
      transition: border-color 140ms ease, box-shadow 140ms ease, transform 140ms ease;
    }
    .agent-card:hover {
      border-color: var(--border-strong);
      box-shadow: var(--shadow-md);
      transform: translateY(-1px);
    }
    .agent-card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 6px;
    }
    .agent-card-name {
      font-size: 15px;
      font-weight: 700;
      color: var(--ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .agent-card-meta {
      font-size: 12px;
      color: var(--muted);
      margin-bottom: 12px;
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: center;
    }
    .agent-spec-box {
      background: var(--surface-mint);
      border: 1px solid #e6f4ec;
      border-radius: var(--radius-md);
      padding: 12px 14px;
      margin-bottom: 12px;
    }
    .agent-spec-row {
      display: grid;
      grid-template-columns: 1fr 1.4fr;
      gap: 10px;
      padding-bottom: 10px;
      margin-bottom: 10px;
      border-bottom: 1px solid rgba(16, 185, 129, 0.12);
    }
    .spec-k { font-size: 11.5px; color: var(--muted); margin-bottom: 2px; }
    .spec-v { font-size: 13px; font-weight: 600; color: var(--ink); }
    .agent-pills {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .model-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      background: #fff;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 12px;
      font-weight: 500;
      color: var(--ink);
    }
    .agent-card-desc {
      font-size: 12.5px;
      color: var(--muted);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* Tables */
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 20px;
      box-shadow: var(--shadow-sm);
      margin-bottom: 16px;
    }
    .card h3 {
      margin: 0 0 14px;
      font-size: 15px;
      font-weight: 600;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th {
      text-align: left;
      font-weight: 600;
      color: var(--muted);
      font-size: 12px;
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      background: #fafafa;
    }
    td {
      padding: 11px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    tr:last-child td { border-bottom: none; }

    /* Agent Detail Layout */
    .detail-header {
      background: var(--surface);
      border-bottom: 1px solid var(--border);
      padding: 12px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
    }
    .detail-header-left {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .detail-back {
      border: none;
      background: transparent;
      padding: 4px 8px;
      font-size: 16px;
    }
    .detail-title { font-size: 16px; font-weight: 700; }
    .detail-body {
      display: flex;
      flex: 1;
      min-height: 0;
      overflow: hidden;
    }
    .detail-nav {
      width: 196px;
      background: var(--surface);
      border-right: 1px solid var(--border);
      padding: 16px 10px;
      flex-shrink: 0;
      overflow-y: auto;
    }
    .detail-nav-title {
      font-size: 12px;
      color: var(--muted);
      padding: 0 10px 8px;
      font-weight: 600;
    }
    .detail-content {
      flex: 1;
      min-width: 0;
      overflow-y: auto;
      padding: 22px 28px;
      background: var(--bg);
    }

    /* Overview Info Grid */
    .info-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px 28px;
    }
    .info-item-label { font-size: 12px; color: var(--muted); margin-bottom: 3px; }
    .info-item-value { font-size: 13.5px; font-weight: 500; color: var(--ink); word-break: break-all; }

    /* Chat Debug Panel */
    .chat-wrap {
      display: flex;
      flex-direction: column;
      height: calc(100vh - 165px);
      min-height: 460px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      overflow: hidden;
    }
    .chat-bar {
      padding: 10px 16px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      background: #fafafa;
      flex-wrap: wrap;
    }
    .chat-messages {
      flex: 1;
      overflow-y: auto;
      padding: 16px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .msg {
      max-width: 82%;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 13.5px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .msg.user {
      align-self: flex-end;
      background: var(--primary);
      color: #fff;
    }
    .msg.assistant {
      align-self: flex-start;
      background: #f3f4f6;
      color: var(--ink);
      white-space: normal;
      line-height: 1.65;
    }
    .msg.assistant p { margin: 0 0 8px; }
    .msg.assistant p:last-child { margin-bottom: 0; }
    .msg.assistant h1, .msg.assistant h2, .msg.assistant h3, .msg.assistant h4 {
      margin: 12px 0 6px;
      font-weight: 700;
      line-height: 1.35;
    }
    .msg.assistant h1 { font-size: 16px; }
    .msg.assistant h2 { font-size: 15px; }
    .msg.assistant h3 { font-size: 14px; }
    .msg.assistant h4 { font-size: 13.5px; }
    .msg.assistant blockquote {
      margin: 8px 0;
      padding: 8px 12px;
      border-left: 3px solid var(--brand);
      background: #ecfdf5;
      border-radius: 0 6px 6px 0;
      color: #065f46;
    }
    .msg.assistant ul, .msg.assistant ol {
      margin: 6px 0 8px;
      padding-left: 20px;
    }
    .msg.assistant li { margin: 3px 0; }
    .msg.assistant hr {
      border: none;
      border-top: 1px solid var(--border-strong);
      margin: 10px 0;
    }
    .msg.assistant code {
      font-family: var(--font-mono);
      font-size: 12.5px;
      background: rgba(17, 24, 39, 0.08);
      padding: 1px 5px;
      border-radius: 4px;
    }
    .msg.assistant pre {
      background: #111827;
      color: #e5e7eb;
      padding: 10px 12px;
      border-radius: 8px;
      overflow-x: auto;
      margin: 8px 0;
    }
    .msg.assistant pre code {
      background: transparent;
      padding: 0;
      color: inherit;
      font-size: 12px;
    }
    .msg.assistant table {
      width: 100%;
      border-collapse: collapse;
      margin: 8px 0;
      font-size: 12.5px;
      background: #fff;
      border-radius: 6px;
      overflow: hidden;
    }
    .msg.assistant th, .msg.assistant td {
      border: 1px solid var(--border);
      padding: 6px 10px;
      text-align: left;
    }
    .msg.assistant th { background: #f9fafb; font-weight: 600; }
    .msg.assistant a { color: var(--accent); text-decoration: underline; }
    .tool-trace {
      align-self: flex-start;
      max-width: 82%;
      width: 100%;
      background: #fafafa;
      border: 1px solid var(--border);
      border-radius: 8px;
      font-size: 12.5px;
      overflow: hidden;
    }
    .tool-trace summary {
      padding: 7px 12px;
      cursor: pointer;
      color: var(--ink-secondary);
      font-weight: 500;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      list-style: none;
      user-select: none;
    }
    .tool-trace summary::-webkit-details-marker { display: none; }
    .tool-trace summary:hover { background: var(--surface-muted); }
    .tool-trace-list {
      border-top: 1px solid var(--border);
      padding: 6px 12px;
      max-height: 220px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 4px;
      background: #fff;
    }
    .tool-step {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12px;
      padding: 3px 0;
      border-bottom: 1px dashed #f0f0f0;
    }
    .tool-step:last-child { border-bottom: none; }
    .tool-step-name {
      font-family: var(--font-mono);
      color: var(--ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .tool-step-meta {
      color: var(--muted);
      font-size: 11.5px;
      flex-shrink: 0;
    }
    .msg.system {
      align-self: center;
      background: var(--accent-soft);
      color: #1e40af;
      font-size: 12px;
      padding: 6px 12px;
    }
    .msg.error {
      align-self: flex-start;
      background: var(--danger-soft);
      color: var(--danger);
      border: 1px solid #fecaca;
    }
    .chat-composer {
      border-top: 1px solid var(--border);
      padding: 12px 16px;
      display: flex;
      gap: 10px;
      align-items: flex-end;
      background: var(--surface);
    }
    .chat-composer textarea {
      flex: 1;
      min-height: 42px;
      max-height: 140px;
    }

    /* Forms & Modals */
    .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 5px; }
    .field label { font-size: 12.5px; font-weight: 500; color: var(--ink-secondary); }
    .check-list {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      background: #fafafa;
      min-height: 42px;
    }
    .check-item {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 12.5px;
      background: #fff;
      border: 1px solid var(--border);
      padding: 4px 10px;
      border-radius: 6px;
      cursor: pointer;
    }
    .env-row {
      display: grid;
      grid-template-columns: 1fr 1.4fr auto;
      gap: 8px;
      margin-bottom: 8px;
    }
    /* Searchable Model Combobox */
    .combo-wrap {
      position: relative;
      display: flex;
      align-items: center;
    }
    .combo-wrap input {
      width: 100%;
      padding-right: 30px;
    }
    .combo-toggle {
      position: absolute;
      right: 4px;
      top: 50%;
      transform: translateY(-50%);
      border: none;
      background: transparent;
      color: var(--muted);
      padding: 3px 6px;
      font-size: 11px;
      cursor: pointer;
    }
    .combo-toggle:hover { background: var(--surface-muted); color: var(--ink); }
    .combo-menu {
      position: absolute;
      left: 0;
      right: 0;
      top: calc(100% + 4px);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: var(--radius-sm);
      box-shadow: var(--shadow-md);
      max-height: 240px;
      overflow-y: auto;
      z-index: 80;
    }
    .combo-item {
      padding: 7px 10px;
      font-size: 12.5px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .combo-item:hover, .combo-item.selected {
      background: var(--accent-soft);
      color: var(--ink);
    }
    .combo-item.selected { font-weight: 600; }
    .combo-empty {
      padding: 10px;
      font-size: 12px;
      color: var(--muted);
      text-align: center;
    }
    .code-block {
      background: #111827;
      color: #e5e7eb;
      padding: 14px 16px;
      border-radius: var(--radius-md);
      font-family: var(--font-mono);
      font-size: 12.5px;
      overflow-x: auto;
      white-space: pre;
      margin: 8px 0 0;
    }

    /* Modal Backdrop */
    .modal-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(17, 24, 39, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 60;
      padding: 20px;
    }
    .modal {
      background: var(--surface);
      border-radius: var(--radius-lg);
      width: 100%;
      max-width: 760px;
      max-height: 90vh;
      display: flex;
      flex-direction: column;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.2);
      overflow: hidden;
    }
    .modal.modal-sm { max-width: 460px; }
    .modal-head {
      padding: 16px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .modal-head h3 { margin: 0; font-size: 16px; font-weight: 700; }
    .modal-body {
      padding: 20px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }
    .modal-foot {
      padding: 14px 20px;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      background: #fafafa;
    }

    /* Asset rows */
    .preset-row {
      display: grid;
      grid-template-columns: 1.2fr 1fr 1.2fr auto;
      gap: 10px;
      align-items: center;
      padding: 12px 0;
      border-bottom: 1px solid var(--border);
    }
    .preset-row:last-child { border-bottom: none; }
    .flat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 0;
      border-bottom: 1px solid var(--border);
    }
    .flat-row:last-child { border-bottom: none; }

    /* Toast */
    #toast {
      position: fixed;
      right: 24px;
      bottom: 24px;
      background: #111827;
      color: #fff;
      padding: 10px 16px;
      border-radius: 8px;
      font-size: 13px;
      box-shadow: var(--shadow-md);
      display: none;
      z-index: 90;
    }
    #toast.error { background: var(--danger); }

    /* Empty state */
    .empty-state {
      text-align: center;
      padding: 56px 20px;
      background: var(--surface);
      border: 1px dashed var(--border-strong);
      border-radius: var(--radius-lg);
    }
    .empty-state h4 { margin: 0 0 6px; font-size: 15px; }
    .empty-state p { margin: 0 0 16px; color: var(--muted); font-size: 13px; }
  </style>
</head>
<body>
  <!-- Top Bar -->
  <header class="topbar">
    <div class="brand">
      <span class="brand-logo">A</span>
      <span>AgentCore</span>
      <span class="brand-sub">pi-agent-runtime</span>
    </div>
    <div class="topbar-right">
      <div class="health-pill">
        <span class="dot-ok"></span>
        <span id="healthText">连接中...</span>
      </div>
      <div class="key-bar">
        <input id="apiKeyInput" type="password" placeholder="RUNTIME_API_KEY (可选)" />
        <button class="sm" onclick="saveApiKey()">应用</button>
      </div>
    </div>
  </header>

  <!-- Main Shell -->
  <div class="app-shell">
    <!-- Primary Sidebar -->
    <aside class="sidebar">
      <div class="space-box">
        <div class="space-select-wrap">
          <span class="space-dot"></span>
          <select id="spaceSelect" onchange="onSpaceChange(this.value)"></select>
        </div>
        <button class="space-add-btn" title="新建工作空间" onclick="openSpaceModal()">+</button>
      </div>

      <div class="nav-group-label">AGENT 构建</div>
      <button class="nav-item active" data-view="agents" onclick="navigate('agents')">
        <span class="nav-icon">🤖</span> Agent
      </button>
      <button class="nav-item" data-view="sessions" onclick="navigate('sessions')">
        <span class="nav-icon">💬</span> 会话
      </button>

      <div class="nav-group-label">资产管理</div>
      <button class="nav-item" data-view="models" onclick="navigate('models')">
        <span class="nav-icon">🧠</span> 模型连接
      </button>
      <button class="nav-item" data-view="skills" onclick="navigate('skills')">
        <span class="nav-icon">🧩</span> Skill 管理
      </button>
      <button class="nav-item" data-view="mcps" onclick="navigate('mcps')">
        <span class="nav-icon">🔌</span> 工具管理
      </button>
      <button class="nav-item" data-view="channels" onclick="navigate('channels')">
        <span class="nav-icon">📡</span> 消息通道
      </button>
    </aside>

    <!-- Main Workspace -->
    <main id="workspace" class="workspace">
      <!-- 1. Agent List View -->
      <section id="view-agents">
        <h1 class="page-title">Agent</h1>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Agent 总数</div>
            <div class="kpi-value" id="kpiTotal">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">正常 Agent</div>
            <div class="kpi-value" id="kpiHealthy">0</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">异常 Agent</div>
            <div class="kpi-value" id="kpiError">0</div>
          </div>
        </div>

        <div class="toolbar">
          <div class="toolbar-left">
            <input id="agentSearchInput" class="search-input" placeholder="🔍 搜索 Agent 名称 / ID / 描述" oninput="loadAgents()" />
            <select id="agentStatusFilter" onchange="loadAgents()">
              <option value="">全部状态</option>
              <option value="healthy">正常</option>
              <option value="error">异常</option>
              <option value="stopped">已停用</option>
            </select>
            <button onclick="loadAgents()" title="刷新">↻ 刷新</button>
          </div>
          <div class="toolbar-right">
            <button id="viewModeCardBtn" onclick="setAgentViewMode('card')">⊞ 卡片</button>
            <button id="viewModeTableBtn" onclick="setAgentViewMode('table')">☰ 列表</button>
            <button class="primary" onclick="openAgentModal()">+ 创建 Agent</button>
          </div>
        </div>

        <div id="agentsContainer"></div>
      </section>

      <!-- 2. Agent Detail View -->
      <section id="view-agent-detail" class="hidden" style="height:100%;display:flex;flex-direction:column;">
        <div class="detail-header">
          <div class="detail-header-left">
            <button class="detail-back" onclick="navigate('agents')" title="返回 Agent 列表">←</button>
            <span class="detail-title" id="detailAgentName">-</span>
            <span id="detailAgentStatusBadge"></span>
            <select id="detailVersionSelect" onchange="onDetailVersionSwitch(this.value)" style="height:30px;font-size:12.5px;"></select>
            <span class="badge-tag">托管 Harness 创建</span>
          </div>
          <div style="display:flex;gap:8px;">
            <button onclick="copyAgentShareLink()" title="复制该 Agent 的专属网页版对话链接，发给同事登录后即可直接使用">🔗 分享对话链接</button>
            <button onclick="openAgentShareChat()" title="在新标签页打开该 Agent 的专属网页版对话窗口">↗ 打开对话页</button>
            <button class="primary" onclick="openAgentModal(currentAgent)">编辑配置</button>
            <button class="danger" onclick="deleteCurrentAgent()">删除</button>
          </div>
        </div>

        <div class="detail-body">
          <nav class="detail-nav">
            <div class="detail-nav-title">Agent</div>
            <button class="nav-item active" data-dtab="overview" onclick="switchDetailTab('overview')">概览与配置</button>
            <button class="nav-item" data-dtab="debug" onclick="switchDetailTab('debug')">调试</button>
            <button class="nav-item" data-dtab="prompt" onclick="switchDetailTab('prompt')">系统提示词</button>
            <button class="nav-item" data-dtab="versions" onclick="switchDetailTab('versions')">Endpoint 与版本</button>
            <button class="nav-item" data-dtab="sessions" onclick="switchDetailTab('sessions')">实例与 Session</button>
            <button class="nav-item" data-dtab="api" onclick="switchDetailTab('api')">API 访问</button>
            <button class="nav-item" data-dtab="channels" onclick="switchDetailTab('channels')">外部渠道配置</button>
            <button class="nav-item" data-dtab="memories" onclick="switchDetailTab('memories')">长期记忆</button>
            <button class="nav-item" data-dtab="observability" onclick="switchDetailTab('observability')">可观测</button>
          </nav>

          <div class="detail-content">
            <!-- Subtab 1: Overview -->
            <div id="dtab-overview">
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
                  <h3 style="margin:0;">基本信息</h3>
                  <button class="sm" onclick="refreshCurrentAgent()">↻ 刷新</button>
                </div>
                <div class="info-grid" id="detailBasicInfo"></div>
              </div>

              <div class="card">
                <h3>已绑定资产（Skill / 自定义工具 / MCP）</h3>
                <div class="grid-3">
                  <div>
                    <div class="info-item-label">Skill 技能</div>
                    <div id="detailBoundSkills" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;"></div>
                  </div>
                  <div>
                    <div class="info-item-label">自定义工具 (Tool)</div>
                    <div id="detailBoundTools" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;"></div>
                  </div>
                  <div>
                    <div class="info-item-label">MCP 工具服务</div>
                    <div id="detailBoundMcps" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;"></div>
                  </div>
                </div>
                <div style="margin-top:12px;">
                  <div class="info-item-label">已启用内置工具 (Built-in)</div>
                  <div id="detailBoundBuiltins" style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;"></div>
                </div>
              </div>

              <div class="card">
                <h3>环境变量</h3>
                <div id="detailEnvVars"></div>
              </div>

              <div class="card">
                <h3>资源配置</h3>
                <div class="info-grid" id="detailResourcesInfo"></div>
              </div>
            </div>

            <!-- Subtab 2: Debug Playground -->
            <div id="dtab-debug" class="hidden">
              <div class="chat-wrap">
                <div class="chat-bar">
                  <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                    <span style="font-weight:600;font-size:13px;">在线调试</span>
                    <span class="muted">Session: <code id="debugSessionId">未创建</code></span>
                    <span class="muted" id="debugContextInfo"></span>
                    <span class="badge-tag" id="debugRunStatus">空闲</span>
                  </div>
                  <div style="display:flex;gap:8px;">
                    <button class="sm" onclick="inspectDebugContext()">上下文水位</button>
                    <button class="sm" onclick="compactDebugSession()">压缩上下文</button>
                    <button class="sm" onclick="resetDebugSession()">新会话</button>
                    <button id="debugCancelBtn" class="sm danger hidden" onclick="cancelDebugRun()">停止</button>
                  </div>
                </div>
                <div id="debugMessages" class="chat-messages">
                  <div class="msg system">当前已加载该 Agent 的独立模型、系统提示词、Skill 与 MCP 配置。发送消息即可实时流式调试。</div>
                </div>
                <div class="chat-composer">
                  <textarea id="debugInput" rows="2" placeholder="输入测试问题，Cmd/Ctrl + Enter 发送..." onkeydown="handleDebugKeydown(event)"></textarea>
                  <button id="debugSendBtn" class="primary" onclick="sendDebugMessage()">发送</button>
                </div>
              </div>
            </div>

            <!-- Subtab 3: System Prompt -->
            <div id="dtab-prompt" class="hidden">
              <div class="card">
                <h3>系统提示词 (System Prompt)</h3>
                <p class="muted" style="margin-top:0;">独立注入到当前 Agent 的 Pi Harness 会话中；保存将自动生成一个新的配置版本。</p>
                <div class="field" style="margin-bottom:12px;">
                  <textarea id="detailPromptEditor" rows="14" placeholder="输入该 Agent 的角色定位、业务规则、输出规范..."></textarea>
                </div>
                <div style="display:flex;gap:10px;align-items:center;">
                  <input id="detailPromptNote" placeholder="版本变更说明（可选）" style="flex:1;" />
                  <button class="primary" onclick="saveDetailPrompt()">保存并发布新版本</button>
                </div>
              </div>
            </div>

            <!-- Subtab 4: Versions -->
            <div id="dtab-versions" class="hidden">
              <div class="card">
                <h3>Endpoint 与版本管理</h3>
                <div id="detailVersionsTable">加载中...</div>
              </div>
            </div>

            <!-- Subtab 5: Sessions -->
            <div id="dtab-sessions" class="hidden">
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                  <h3 style="margin:0;">实例与 Session</h3>
                  <button class="sm" onclick="loadAgentSessions()">↻ 刷新</button>
                </div>
                <div id="detailSessionsTable">加载中...</div>
              </div>
            </div>

            <!-- Subtab 6: API Access -->
            <div id="dtab-api" class="hidden">
              <div class="card">
                <h3>专属调用 Endpoint 与 API Key</h3>
                <div class="info-grid" style="margin-bottom:16px;">
                  <div>
                    <div class="info-item-label">Endpoint URL</div>
                    <div class="info-item-value mono" id="apiEndpointUrl">-</div>
                  </div>
                  <div>
                    <div class="info-item-label">Agent API Key</div>
                    <div style="display:flex;align-items:center;gap:8px;">
                      <span class="mono" id="apiKeyPreview">-</span>
                      <button class="sm" onclick="rotateCurrentAgentKey()">重置 API Key</button>
                    </div>
                  </div>
                </div>
                <div id="newApiKeyBanner" class="hidden" style="padding:12px 14px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;margin-bottom:16px;">
                  <div style="font-weight:600;color:#065f46;margin-bottom:4px;">新 API Key 已生成（仅展示一次，请立即保存）：</div>
                  <div style="display:flex;align-items:center;gap:10px;">
                    <code id="newApiKeyValue" style="font-size:13px;word-break:break-all;"></code>
                    <button class="sm primary" onclick="copyText(document.getElementById('newApiKeyValue').textContent)">复制</button>
                  </div>
                </div>

                <div style="display:flex;gap:8px;margin-bottom:8px;">
                  <button class="sm" onclick="renderApiSnippet('curl')">cURL</button>
                  <button class="sm" onclick="renderApiSnippet('node')">Node.js</button>
                  <button class="sm" onclick="renderApiSnippet('python')">Python</button>
                  <button class="sm" style="margin-left:auto;" onclick="copyText(document.getElementById('apiSnippetCode').textContent)">复制代码</button>
                </div>
                <pre id="apiSnippetCode" class="code-block"></pre>
              </div>
            </div>

            <!-- Subtab 7: Channels / Triggers -->
            <div id="dtab-channels" class="hidden">
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                  <h3 style="margin:0;">关联消息通道（1 通道独占 1 Agent，支持一机器人自动分群）</h3>
                  <button class="sm" onclick="navigate('channels')">前往消息通道管理 →</button>
                </div>
                <p class="muted" style="margin-top:0;">已被其他 Agent 绑定的消息通道不可重复绑定，需先解绑后再关联。</p>
                <div style="display:flex;gap:10px;align-items:center;margin-bottom:14px;flex-wrap:wrap;">
                  <select id="agentChannelBindSelect" style="min-width:280px;flex:1;"></select>
                  <button class="primary" onclick="bindSelectedChannelToCurrentAgent()">+ 关联消息通道</button>
                </div>
                <div id="agentBoundChannelsList">加载中...</div>
              </div>

              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                  <h3 id="trgFormTitle" style="margin:0;">定时任务与 Webhook 触发器（默认北京时间）</h3>
                  <button id="trgFormResetBtn" class="sm hidden" onclick="resetAgentTriggerForm()">取消编辑</button>
                </div>
                <div class="grid-3" style="margin-bottom:10px;">
                  <div class="field">
                    <label>任务 / 触发器名称 *</label>
                    <input id="trgName" placeholder="例如：每日 9 点异常日志巡检" />
                  </div>
                  <div class="field">
                    <label>触发方式</label>
                    <select id="trgType" onchange="toggleTriggerFormFields()">
                      <option value="cron">Cron 定时任务（北京时间）</option>
                      <option value="webhook">Webhook 回调触发</option>
                    </select>
                  </div>
                  <div class="field" id="trgCronWrap">
                    <label>Cron 表达式（分 时 日 月 周）</label>
                    <div style="display:flex;gap:6px;">
                      <input id="trgCron" placeholder="0 9 * * 1-5" style="flex:1;" />
                      <select style="width:110px;" onchange="if(this.value) document.getElementById('trgCron').value = this.value; this.value='';">
                        <option value="">常用预设</option>
                        <option value="0 9 * * *">每天 9:00</option>
                        <option value="0 9 * * 1-5">工作日 9:00</option>
                        <option value="0 18 * * 1-5">工作日 18:00</option>
                        <option value="0 * * * *">每小时整点</option>
                        <option value="*/30 * * * *">每 30 分钟</option>
                      </select>
                    </div>
                  </div>
                  <div class="field hidden" id="trgSecretWrap">
                    <label>Webhook Secret（可选）</label>
                    <input id="trgSecret" placeholder="留空则使用全局配置" />
                  </div>
                </div>

                <div class="grid-2" style="margin-bottom:10px;">
                  <div class="field">
                    <label>执行结果自动推送目标</label>
                    <select id="trgDeliveryType" onchange="toggleTriggerDeliveryFields()">
                      <option value="none">不推送（仅留存在「可观测」记录）</option>
                      <option value="dingtalk_group">推送到已绑定的钉钉群 / 会话</option>
                      <option value="webhook">推送到 Webhook URL（支持钉钉群机器人 Webhook）</option>
                    </select>
                  </div>
                  <div class="field hidden" id="trgDeliveryGroupWrap">
                    <label>选择推送目标钉钉群</label>
                    <select id="trgDeliveryGroupSelect"></select>
                  </div>
                  <div class="field hidden" id="trgDeliveryWebhookWrap">
                    <label>推送目标 Webhook URL</label>
                    <input id="trgDeliveryWebhookUrl" placeholder="https://oapi.dingtalk.com/robot/send?access_token=..." />
                  </div>
                </div>

                <div class="field" style="margin-bottom:12px;">
                  <label>Prompt 执行指令（支持 <code>{{payload.xxx}}</code> 变量）</label>
                  <textarea id="trgPrompt" rows="3" placeholder="请巡检近 24 小时核心交易与退款异常日志，汇总 TOP 3 根因并给出处理建议。"></textarea>
                </div>
                <div style="display:flex;gap:10px;align-items:center;">
                  <button class="primary" id="trgSubmitBtn" onclick="saveAgentTrigger()">+ 保存任务</button>
                  <label class="check-item"><input id="trgEnabled" type="checkbox" checked /> 立即启用</label>
                </div>
              </div>

              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
                  <h3 style="margin:0;">已配置的定时任务与触发器</h3>
                  <button class="sm" onclick="loadAgentTriggers()">↻ 刷新</button>
                </div>
                <div id="detailTriggersList">加载中...</div>
              </div>
            </div>

            <!-- Subtab 8: Observability -->
            <div id="dtab-observability" class="hidden">
              <div class="kpi-grid-4">
                <div class="kpi-card">
                  <div class="kpi-label">总运行次数</div>
                  <div class="kpi-value" id="obsTotalRuns">0</div>
                </div>
                <div class="kpi-card">
                  <div class="kpi-label">成功率</div>
                  <div class="kpi-value" id="obsSuccessRate">-</div>
                </div>
                <div class="kpi-card">
                  <div class="kpi-label">平均耗时</div>
                  <div class="kpi-value" id="obsAvgLatency">-</div>
                </div>
                <div class="kpi-card">
                  <div class="kpi-label">累计 Input Tokens</div>
                  <div class="kpi-value" id="obsTotalTokens">0</div>
                </div>
              </div>
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
                  <h3 style="margin:0;">最近运行记录</h3>
                  <button class="sm" onclick="loadAgentObservability()">↻ 刷新</button>
                </div>
                <div id="detailRunsTable">加载中...</div>
              </div>
            </div>

            <!-- Subtab 9: Long-Term Memories & Evolved Skill Candidates -->
            <div id="dtab-memories" class="hidden">
              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                  <h3 style="margin:0;">🧩 待审核专属 Skill 候选（仅当前 Agent 生效）</h3>
                  <button class="sm" onclick="loadAgentSkillCandidates()">↻ 刷新候选</button>
                </div>
                <p class="muted" style="margin-top:0;">
                  同一正向排查经验在 ≥ 2 个不同会话中被实查确认时自动聚合生成 Skill 候选（也可对下方任意记忆手动点击「升级为 Skill」）。审核通过后自动落为当前 Agent 专属 <code>SKILL.md</code> 并热生效，不影响其他 Agent。
                </p>
                <div id="detailSkillCandidatesList">加载中...</div>
              </div>

              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                  <h3 id="memFormTitle" style="margin:0;">新增 / 更新长期记忆</h3>
                  <button id="memCancelEditBtn" class="sm hidden" onclick="resetMemoryForm()">取消编辑</button>
                </div>
                <p class="muted" style="margin-top:0;">
                  复杂排查完成后后台自动沉淀可复用的库表路由、字段口径与排查路径；每次新对话启动前自动召回注入上下文，也可在此手动维护。
                </p>
                <input id="memEditId" type="hidden" />
                <div class="grid-3" style="margin-bottom:10px;">
                  <div class="field">
                    <label>记忆标识 Key（相同 Key 自动覆盖更新）</label>
                    <input id="memKey" placeholder="例如：refund_order_tables" />
                  </div>
                  <div class="field">
                    <label>分类</label>
                    <select id="memCategory">
                      <option value="db_route">数据库路由 (db_route)</option>
                      <option value="log_route">日志排查 (log_route)</option>
                      <option value="code_route">代码仓库 (code_route)</option>
                      <option value="business_rule">业务规则 (business_rule)</option>
                      <option value="manual">手动备注 (manual)</option>
                    </select>
                  </div>
                  <div class="field">
                    <label>标签（逗号分隔）</label>
                    <input id="memTags" placeholder="售后单, 退款, 数据库" />
                  </div>
                </div>
                <div class="field" style="margin-bottom:10px;">
                  <label>可复用经验内容 *</label>
                  <textarea id="memContent" rows="4" placeholder="记录可复用的数据源、核心表名、关联字段或排查规则..."></textarea>
                </div>
                <button class="primary" onclick="saveAgentMemory()">保存长期记忆</button>
              </div>

              <div class="card">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
                  <h3 style="margin:0;">已沉淀长期记忆</h3>
                  <div style="display:flex;gap:8px;align-items:center;">
                    <input id="memSearchInput" placeholder="搜索关键词 / 表名 / 标签..." style="width:220px;" onkeydown="if(event.key==='Enter')loadAgentMemories()" />
                    <button class="sm" onclick="loadAgentMemories()">搜索 / 刷新</button>
                  </div>
                </div>
                <div id="detailMemoriesList">加载中...</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- 3. Global Sessions View -->
      <section id="view-sessions" class="hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <h1 class="page-title" style="margin:0;">会话</h1>
          <button onclick="loadGlobalSessions()">↻ 刷新</button>
        </div>
        <div class="card">
          <div id="globalSessionsTable">加载中...</div>
        </div>
      </section>

      <!-- 4. Model Connections View -->
      <section id="view-models" class="hidden">
        <h1 class="page-title">模型连接</h1>
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h3 style="margin:0;">平台内置模型连接</h3>
            <span class="muted">当前全局默认：<strong id="currentDefaultLabel">-</strong></span>
          </div>
          <p class="muted" style="margin-top:0;">在管理平台统一配置模型 API Key 后，创建任意 Agent 时可直接选择应用。</p>
          <div id="presetsContainer">加载中...</div>
        </div>

        <div class="card">
          <h3>自定义 OpenAI 兼容网关 / 私有模型</h3>
          <div class="grid-3" style="margin-bottom:12px;">
            <div class="field"><label>Provider 标识</label><input id="provKey" placeholder="vllm-internal" /></div>
            <div class="field"><label>Base URL</label><input id="provBaseUrl" placeholder="https://api.example.com/v1" /></div>
            <div class="field"><label>API Key</label><input id="provApiKey" type="password" placeholder="sk-..." /></div>
            <div class="field">
              <label>模型 ID（支持拉取后选择或手填）</label>
              <input id="provModel" list="customModelsDatalist" placeholder="Qwen2.5-72B-Instruct" />
              <datalist id="customModelsDatalist"></datalist>
            </div>
            <div class="field"><label>Context Window</label><input id="provCtx" type="number" placeholder="128000" /></div>
            <div class="field"><label>Max Output Tokens</label><input id="provMaxOut" type="number" placeholder="8192" /></div>
          </div>
          <div id="customCatalogStatus" class="muted" style="margin-bottom:10px;">填写 Base URL 与 API Key 后可点击「拉取模型」自动获取接口下所有模型 ID。</div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            <select id="provScope" style="height:32px;">
              <option value="space">仅当前空间可见</option>
              <option value="global">全局共享</option>
            </select>
            <button onclick="fetchCustomProviderModels()">↻ 拉取模型</button>
            <button class="primary" onclick="saveCustomProvider(true)">保存并设为默认</button>
            <button onclick="saveCustomProvider(false)">仅保存连接</button>
          </div>
          <div id="customProvidersList" style="margin-top:16px;"></div>
        </div>
      </section>

      <!-- 5. Skill Management View -->
      <section id="view-skills" class="hidden">
        <h1 class="page-title">Skill 管理</h1>
        <div class="card">
          <h3>上传本地技能包</h3>
          <p class="muted" style="margin-top:0;">选择本机技能文件夹（含 SKILL.md 与 scripts/* 等全部文件）或单个 SKILL.md，上传后自动同步集群，创建 Agent 时可直接勾选挂载。</p>
          <div class="grid-3" style="margin-bottom:10px;">
            <div class="field">
              <label>技能名称（选文件夹自动识别）</label>
              <input id="uploadSkillName" placeholder="例如：deep-research" />
            </div>
            <div class="field">
              <label>选择本地技能文件夹</label>
              <input id="uploadSkillFolder" type="file" webkitdirectory directory multiple onchange="handleSkillFilesPicked(this.files, true)" />
            </div>
            <div class="field">
              <label>或选择单个/多个文件</label>
              <input id="uploadSkillFiles" type="file" multiple onchange="handleSkillFilesPicked(this.files, false)" />
            </div>
          </div>
          <div id="uploadSkillPreview" class="muted" style="margin-bottom:10px;">尚未选择文件</div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
            <select id="uploadSkillScope" style="height:32px;">
              <option value="space">仅当前空间可见</option>
              <option value="global">全局共享</option>
            </select>
            <button id="uploadSkillBtn" class="primary" onclick="uploadSkillPackage()" disabled>上传并安装技能</button>
            <button onclick="clearSkillUpload()">清空选择</button>
          </div>
        </div>

        <div class="card">
          <h3>在线编写技能 (SKILL.md)</h3>
          <div class="grid-2" style="margin-bottom:10px;">
            <div class="field"><label>技能名称</label><input id="skillName" placeholder="structured-report" /></div>
            <div class="field"><label>标签（逗号分隔）</label><input id="skillTags" placeholder="analysis, reporting" /></div>
          </div>
          <div class="field" style="margin-bottom:10px;">
            <label>触发描述</label>
            <input id="skillDesc" placeholder="向 Agent 说明何时激活此技能" />
          </div>
          <div class="field" style="margin-bottom:12px;">
            <label>执行步骤 (Markdown)</label>
            <textarea id="skillBody" rows="7" placeholder="# Procedure&#10;1. ..."></textarea>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <select id="skillScope" style="height:32px;">
              <option value="space">仅当前空间可见</option>
              <option value="global">全局共享</option>
            </select>
            <button class="primary" onclick="saveSkill()">保存并生效</button>
            <button onclick="reloadSkills()">重新扫描目录</button>
            <label class="check-item"><input id="skillDisabled" type="checkbox" /> 禁用该技能</label>
          </div>
        </div>

        <div class="card">
          <h3>已加载技能</h3>
          <div id="skillsList">加载中...</div>
        </div>
      </section>

      <!-- 6. Tools & MCP Management View -->
      <section id="view-mcps" class="hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;gap:12px;flex-wrap:wrap;">
          <h1 class="page-title" style="margin:0;">工具管理</h1>
          <div style="display:flex;gap:8px;">
            <button id="toolsTabCustomBtn" class="primary" onclick="switchToolsSubtab('custom')">🛠 自定义工具 (Tool)</button>
            <button id="toolsTabMcpBtn" onclick="switchToolsSubtab('mcp')">🔌 MCP 服务</button>
          </div>
        </div>

        <!-- Subtab A: Online Custom Tools -->
        <div id="toolsSubtab-custom">
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <h3 id="customToolFormTitle" style="margin:0;">在线创建自定义工具 (Tool)</h3>
              <button id="customToolResetBtn" class="sm hidden" onclick="resetCustomToolForm()">取消编辑</button>
            </div>
            <p class="muted" style="margin-top:0;">无需写代码部署服务，直接在线创建 <strong>HTTP API 工具</strong> 或 <strong>JavaScript 脚本工具</strong>，支持一键测试运行，并可在任意 Agent 中直接勾选关联。</p>

            <div class="grid-3" style="margin-bottom:10px;">
              <div class="field"><label>工具名称 *（英文标识符）</label><input id="ctName" placeholder="例如：query_order_status" /></div>
              <div class="field">
                <label>工具类型</label>
                <select id="ctKind" onchange="toggleCustomToolKindFields()">
                  <option value="http">HTTP API 工具（调内部/外部接口）</option>
                  <option value="script">JavaScript 脚本工具（数据计算/解析）</option>
                </select>
              </div>
              <div class="field"><label>超时时间 (ms)</label><input id="ctTimeout" type="number" value="15000" min="1000" max="60000" /></div>
            </div>
            <div class="field" style="margin-bottom:12px;">
              <label>工具描述 *（告诉大模型何时调用这个工具）</label>
              <input id="ctDesc" placeholder="例如：根据订单号查询实时订单状态与物流信息" />
            </div>

            <!-- Parameters Visual Builder -->
            <div class="field" style="margin-bottom:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <label>入参定义（自动生成 JSON Schema 供模型填参）</label>
                <button type="button" class="sm" onclick="addCustomToolParamRow()">+ 添加参数</button>
              </div>
              <div id="ctParamsRows" style="margin-top:6px;"></div>
            </div>

            <!-- HTTP Config -->
            <div id="ctHttpPanel">
              <div class="grid-3" style="margin-bottom:10px;">
                <div class="field">
                  <label>HTTP 方法</label>
                  <select id="ctHttpMethod">
                    <option value="GET">GET</option>
                    <option value="POST">POST</option>
                    <option value="PUT">PUT</option>
                    <option value="PATCH">PATCH</option>
                    <option value="DELETE">DELETE</option>
                  </select>
                </div>
                <div class="field" style="grid-column:span 2;">
                  <label>请求 URL *（支持 <code>{{参数名}}</code> 占位符）</label>
                  <input id="ctHttpUrl" placeholder="https://api.example.com/v1/orders/{{orderId}}" />
                </div>
              </div>
              <div class="grid-2" style="margin-bottom:12px;">
                <div class="field">
                  <label>Headers (JSON 对象，加密存库，可选)</label>
                  <input id="ctHttpHeaders" placeholder='{"Authorization": "Bearer ..."}' />
                </div>
                <div class="field">
                  <label>Body 模板（POST/PUT 可选，留空自动传参数 JSON）</label>
                  <input id="ctHttpBody" placeholder='{"order_id": "{{orderId}}"}' />
                </div>
              </div>
            </div>

            <!-- Script Config -->
            <div id="ctScriptPanel" class="hidden" style="margin-bottom:12px;">
              <div class="field">
                <label>JavaScript 执行代码（入参为 <code>params</code> 对象，支持 <code>async/await</code> 与 <code>fetch</code>，直接 <code>return</code> 结果）</label>
                <textarea id="ctScriptCode" class="mono" rows="7" placeholder="// 示例：计算折扣后金额
const total = Number(params.price || 0) * Number(params.discount || 1);
return { total: Number(total.toFixed(2)), currency: 'CNY' };"></textarea>
              </div>
            </div>

            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <select id="ctScope" style="height:32px;">
                <option value="space">仅当前空间可见</option>
                <option value="global">全局共享</option>
              </select>
              <button class="primary" id="ctSubmitBtn" onclick="saveCustomToolForm()">保存工具</button>
              <label class="check-item"><input id="ctEnabled" type="checkbox" checked /> 启用该工具</label>
            </div>
          </div>

          <div class="card">
            <h3>已创建自定义工具</h3>
            <div id="customToolsList">加载中...</div>
          </div>
        </div>

        <!-- Subtab B: MCP Services -->
        <div id="toolsSubtab-mcp" class="hidden">
        <div class="card">
          <h3>内置连接器（开箱即用）</h3>
          <p class="muted" style="margin-top:0;">已内置预装官方 MCP 服务，填入连接地址与 Token 后即可启用，创建 Agent 时可直接勾选挂载。</p>
          <div id="builtinMcpsGrid" class="grid-2">加载中...</div>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:12px;flex-wrap:wrap;">
            <h3 style="margin:0;">注册 / 更新 MCP 服务</h3>
            <div style="display:flex;gap:6px;">
              <button id="mcpModeFormBtn" class="sm primary" onclick="switchMcpMode('form')">表单配置</button>
              <button id="mcpModeJsonBtn" class="sm" onclick="switchMcpMode('json')">JSON 配置</button>
            </div>
          </div>
          <p class="muted" style="margin-top:0;">在此统一配置 MCP Server 后，可在任意 Agent 中按需勾选挂载，实现工具权限隔离。支持标准 <code>mcpServers</code> JSON 批量导入。</p>

          <!-- Form Mode -->
          <div id="mcpFormPanel">
            <div class="grid-3" style="margin-bottom:10px;">
              <div class="field"><label>MCP 标识 (ID)</label><input id="mcpId" placeholder="oracle-prod" /></div>
              <div class="field">
                <label>传输协议</label>
                <select id="mcpTransport" onchange="toggleMcpFields()">
                  <option value="http">Streamable HTTP (http)</option>
                  <option value="sse">SSE (sse)</option>
                  <option value="stdio">Stdio (本地命令)</option>
                </select>
              </div>
              <div class="field">
                <label>工具暴露模式</label>
                <select id="mcpExposure">
                  <option value="immediate">immediate (直接加载)</option>
                  <option value="deferred">deferred (按需检索)</option>
                </select>
              </div>
            </div>
            <div class="grid-2" style="margin-bottom:10px;">
              <div class="field" id="mcpUrlWrap"><label>服务 URL</label><input id="mcpUrl" placeholder="https://mcp.example.com/mcp" /></div>
              <div class="field hidden" id="mcpCmdWrap"><label>Command</label><input id="mcpCmd" placeholder="npx" /></div>
              <div class="field hidden" id="mcpArgsWrap"><label>Args (JSON 数组)</label><input id="mcpArgs" placeholder='["-y", "@modelcontextprotocol/server-xxx"]' /></div>
              <div class="field"><label>描述</label><input id="mcpDesc" placeholder="用途说明" /></div>
            </div>
            <div class="field" style="margin-bottom:12px;">
              <label>Headers (JSON 对象，可选)</label>
              <input id="mcpHeaders" placeholder='{"Authorization": "Bearer ..."}' />
            </div>
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
              <select id="mcpScope" style="height:32px;">
                <option value="space">仅当前空间可见</option>
                <option value="global">全局共享</option>
              </select>
              <button class="primary" onclick="saveMcp()">保存 MCP 服务</button>
            </div>
          </div>

          <!-- JSON Mode -->
          <div id="mcpJsonPanel" class="hidden">
            <div class="field" style="margin-bottom:10px;">
              <label>粘贴 MCP JSON 配置（支持 <code>{ "mcpServers": { ... } }</code>、单个对象或数组，可一次导入多个）</label>
              <textarea id="mcpJsonInput" class="mono" rows="12" placeholder='{
  "mcpServers": {
    "oracle-prod": {
      "transport": "http",
      "url": "https://mcp.example.com/mcp",
      "headers": {
        "Authorization": "Bearer your-token"
      },
      "description": "Oracle 数据库查询服务"
    }
  }
}'></textarea>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button class="primary" onclick="saveMcpFromJson()">解析并保存 MCP</button>
              <button onclick="formatMcpJson()">格式化 JSON</button>
              <button onclick="insertMcpJsonExample()">填充示例</button>
            </div>
          </div>
        </div>

        <div class="card">
          <h3>已注册 MCP 服务</h3>
          <div id="mcpsList">加载中...</div>
        </div>
        </div>
      </section>

      <!-- 7. Message Channels & Group Management View -->
      <section id="view-channels" class="hidden">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <h1 class="page-title" style="margin:0;">消息通道</h1>
          <button onclick="loadChannelsView()">↻ 刷新状态</button>
        </div>

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h3 id="channelFormTitle" style="margin:0;">新建消息通道（钉钉机器人 Stream）</h3>
            <button id="channelFormResetBtn" class="sm hidden" onclick="resetChannelForm()">取消编辑</button>
          </div>
          <p class="muted" style="margin-top:0;">在此统一配置机器人凭证（App Secret 加密落盘），然后在 Agent 详情页的「外部渠道配置」中独占关联。同一个机器人可拉入多个钉钉群，系统将自动识别并按群隔离上下文。</p>
          <div class="grid-3" style="margin-bottom:10px;">
            <div class="field"><label>通道名称 *</label><input id="chName" placeholder="例如：运维值班钉钉机器人" /></div>
            <div class="field"><label>钉钉 App Key (Client ID) *</label><input id="chClientId" placeholder="dingxxxxxxxx" /></div>
            <div class="field"><label>钉钉 App Secret *</label><input id="chClientSecret" type="password" placeholder="粘贴 App Secret（编辑留空不变）" /></div>
          </div>
          <div class="grid-3" style="margin-bottom:10px;">
            <div class="field"><label>AI 卡片模板 ID（可选，填写启用流式卡片）</label><input id="chCardTemplateId" placeholder="例如：0700552f-....schema" /></div>
            <div class="field"><label>AI 卡片正文变量名（默认 content）</label><input id="chCardContentKey" placeholder="content" /></div>
            <div class="field"><label>描述（可选）</label><input id="chDesc" placeholder="用于哪条业务线或哪些群" /></div>
          </div>
          <div class="grid-2" style="margin-bottom:12px;">
            <div class="field"><label>允许的群 ID 白名单（可选，逗号分隔，留空允许所有群）</label><input id="chAllowedConvs" placeholder="cidxxxx,cidyyyy" /></div>
            <div class="field"><label>允许的发送人 ID 白名单（可选，逗号分隔）</label><input id="chAllowedSenders" placeholder="staffId1,staffId2" /></div>
          </div>
          <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
            <select id="chScope" style="height:32px;">
              <option value="space">仅当前空间可见</option>
              <option value="global">全局共享</option>
            </select>
            <button class="primary" id="channelFormSubmitBtn" onclick="saveChannelForm()">保存消息通道</button>
            <label class="check-item"><input id="chAutoReplyGroups" type="checkbox" checked /> 新发现的群默认开启自动回复</label>
            <label class="check-item"><input id="chEnabled" type="checkbox" checked /> 启用该通道</label>
          </div>
        </div>

        <div class="card">
          <h3>已配置消息通道</h3>
          <div id="channelsList">加载中...</div>
        </div>

        <div id="channelGroupsCard" class="card hidden">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:10px;flex-wrap:wrap;">
            <div>
              <h3 id="channelGroupsTitle" style="margin:0;">群管理</h3>
              <div class="muted">机器人被拉入任意群并收到消息后会自动在此建档并分配独立 Session，可逐群启停、设置群备注/专属提示词、压缩上下文或重置会话。</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="sm" onclick="reloadActiveChannelGroups()">↻ 刷新群列表</button>
              <button class="sm" onclick="closeChannelGroups()">关闭</button>
            </div>
          </div>
          <div id="channelGroupsTable">加载中...</div>
        </div>
      </section>
    </main>
  </div>

  <!-- Modal: Create / Edit Agent -->
  <div id="agentModalBackdrop" class="modal-backdrop hidden">
    <div class="modal">
      <div class="modal-head">
        <h3 id="agentModalTitle">创建 Agent</h3>
        <button class="sm" onclick="closeAgentModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="grid-2">
          <div class="field">
            <label>Agent 名称 *</label>
            <input id="agName" placeholder="例如：agent-harness-ops" />
          </div>
          <div class="field">
            <label>状态</label>
            <select id="agStatus">
              <option value="healthy">正常 (healthy)</option>
              <option value="stopped">已停用 (stopped)</option>
              <option value="error">异常 (error)</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>描述</label>
          <input id="agDesc" placeholder="简要说明该 Agent 的职责与使用场景" />
        </div>

        <div class="grid-3">
          <div class="field">
            <label>模型连接 (复用主平台资产)</label>
            <select id="agProvider" onchange="onAgProviderChange(true)"></select>
            <div id="agProviderHint" class="muted" style="font-size:11.5px;"></div>
          </div>
          <div class="field">
            <label>模型 ID（下拉搜索选择或手填）</label>
            <div class="combo-wrap" id="agModelCombo">
              <input id="agModelId" autocomplete="off" placeholder="留空跟随主连接默认模型" onfocus="openAgModelMenu(false)" oninput="openAgModelMenu(true)" />
              <button type="button" class="combo-toggle" title="展开全部模型" onclick="toggleAgModelMenu(event)">▾</button>
              <div id="agModelMenu" class="combo-menu hidden"></div>
            </div>
          </div>
          <div class="field">
            <label>思考强度</label>
            <select id="agThinking">
              <option value="off">off</option>
              <option value="minimal">minimal</option>
              <option value="low">low</option>
              <option value="medium" selected>medium</option>
              <option value="high">high</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label>系统提示词 (System Prompt)</label>
          <textarea id="agSystemPrompt" rows="4" placeholder="定义该 Agent 的独立系统提示词..."></textarea>
        </div>

        <div class="field">
          <label>绑定 Skill（来自平台 Skill 管理）</label>
          <div id="agSkillsPicker" class="check-list"></div>
        </div>

        <div class="field">
          <label>内置工具 (Built-in Tools，按需开启)</label>
          <div id="agBuiltinsPicker" class="check-list"></div>
        </div>

        <div class="field">
          <label>绑定自定义工具 (Tool，来自「工具管理」)</label>
          <div id="agToolsPicker" class="check-list"></div>
        </div>

        <div class="field">
          <label>绑定 MCP 工具服务（来自「工具管理」）</label>
          <div id="agMcpsPicker" class="check-list"></div>
        </div>

        <div class="field">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <label>环境变量（加密落盘，注入独立运行环境）</label>
            <button class="sm" type="button" onclick="addEnvRow()">+ 添加变量</button>
          </div>
          <div id="agEnvRows"></div>
        </div>

        <div class="grid-3">
          <div class="field">
            <label>CPU 规格</label>
            <select id="agCpu">
              <option value="1核">1核</option>
              <option value="2核">2核</option>
              <option value="4核">4核</option>
            </select>
          </div>
          <div class="field">
            <label>内存规格</label>
            <select id="agMemoryMb">
              <option value="1024">1G (1024MB)</option>
              <option value="2048" selected>2G (2048MB)</option>
              <option value="4096">4G (4096MB)</option>
              <option value="8192">8G (8192MB)</option>
            </select>
          </div>
          <div class="field">
            <label>并行 Session 上限</label>
            <input id="agMaxSessions" type="number" value="5" min="1" max="100" />
          </div>
        </div>

        <div class="grid-3">
          <div class="field">
            <label>Session TTL (秒)</label>
            <input id="agSessionTtl" type="number" value="3600" min="60" />
          </div>
          <div class="field">
            <label>沙箱网络策略</label>
            <select id="agNetworkPolicy">
              <option value="none">none (无外网)</option>
              <option value="bridge">bridge (允许外网)</option>
            </select>
          </div>
          <div class="field" style="justify-content:flex-end;">
            <label class="check-item" style="height:34px;">
              <input id="agSandboxEnabled" type="checkbox" /> 启用容器沙箱隔离
            </label>
          </div>
        </div>

        <div style="border-top:1px solid var(--border);padding-top:12px;">
          <div style="font-size:12.5px;font-weight:600;color:var(--ink-secondary);margin-bottom:8px;">上下文自动压缩策略</div>
          <div class="grid-3">
            <div class="field" style="justify-content:flex-end;">
              <label class="check-item" style="height:34px;">
                <input id="agAutoCompact" type="checkbox" checked /> 启用自动上下文压缩
              </label>
            </div>
            <div class="field">
              <label>触发比例 (0.1~0.9，默认 0.3)</label>
              <input id="agCompactThreshold" type="number" step="0.05" min="0.1" max="0.9" value="0.3" />
            </div>
            <div class="field">
              <label>绝对上限封顶 (Tokens，默认 64000)</label>
              <input id="agCompactMaxTokens" type="number" step="4000" min="8000" value="64000" />
            </div>
          </div>
          <div class="field" style="margin-top:8px;">
            <label>单条工具输出最大保留字符数（默认 16000）</label>
            <input id="agMaxToolResultChars" type="number" step="1000" min="2000" value="16000" />
          </div>
        </div>

        <div class="field hidden" id="agChangeNoteWrap">
          <label>版本变更说明</label>
          <input id="agChangeNote" placeholder="例如：新增 oracle-mcp 工具绑定" />
        </div>
      </div>
      <div class="modal-foot">
        <button onclick="closeAgentModal()">取消</button>
        <button class="primary" id="agentModalSubmitBtn" onclick="submitAgentModal()">创建 Agent</button>
      </div>
    </div>
  </div>

  <!-- Modal: Create Space -->
  <div id="spaceModalBackdrop" class="modal-backdrop hidden">
    <div class="modal modal-sm">
      <div class="modal-head">
        <h3>新建工作空间 (Space)</h3>
        <button class="sm" onclick="closeSpaceModal()">✕</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label>空间名称 *</label>
          <input id="spName" placeholder="例如：finance-ops" />
        </div>
        <div class="field">
          <label>空间描述</label>
          <input id="spDesc" placeholder="该业务线或团队的工作空间说明" />
        </div>
      </div>
      <div class="modal-foot">
        <button onclick="closeSpaceModal()">取消</button>
        <button class="primary" onclick="submitSpaceModal()">创建空间</button>
      </div>
    </div>
  </div>

  <div id="toast"></div>

  <script>
    const apiKeyEl = document.getElementById("apiKeyInput");
    apiKeyEl.value = sessionStorage.getItem("ar_api_key") || "";

    let spacesCache = [];
    let currentSpaceId = localStorage.getItem("ar_space_id") || "";
    let agentsCache = [];
    let agentViewMode = "card";
    let currentAgent = null;
    let editingAgentId = null;
    let modelSettingsCache = null;
    let skillsCache = [];
    let mcpsCache = [];
    let customToolsCache = [];

    // Debug state
    let debugSessionId = "";
    let debugActiveRunId = "";
    let debugSending = false;
    let currentApiSnippetLang = "curl";

    function escapeHtml(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function fmtDate(iso) {
      if (!iso) return "-";
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      const p = (n) => String(n).padStart(2, "0");
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
    }

    function fmtDateShort(iso) {
      if (!iso) return "-";
      return String(iso).slice(0, 10);
    }

    function fmtMem(mb) {
      if (!mb) return "2G";
      return mb >= 1024 ? (Math.round((mb / 1024) * 10) / 10) + "G" : mb + "M";
    }

    function statusBadgeHtml(status) {
      if (status === "healthy") return '<span class="badge badge-healthy">✓ 正常</span>';
      if (status === "error") return '<span class="badge badge-error">✕ 异常</span>';
      return '<span class="badge badge-stopped">● 已停用</span>';
    }

    function toast(msg, isError = false) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.className = isError ? "error" : "";
      el.style.display = "block";
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => { el.style.display = "none"; }, 3200);
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        toast("已复制到剪贴板");
      } catch {
        toast("复制失败，请手动选中复制", true);
      }
    }

    function saveApiKey() {
      sessionStorage.setItem("ar_api_key", apiKeyEl.value.trim());
      toast("API Key 已应用于当前会话");
      boot();
    }

    async function api(path, opts = {}) {
      const key = sessionStorage.getItem("ar_api_key") || "";
      const headers = { "content-type": "application/json", ...(opts.headers || {}) };
      if (key) headers["authorization"] = "Bearer " + key;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || (typeof data?.error === "string" ? data.error : "") || ("HTTP " + res.status));
      return data;
    }

    let currentView = "agents";

    // ===== Navigation =====
    function navigate(view) {
      currentView = view;
      const ws = document.getElementById("workspace");
      ws.classList.toggle("no-pad", view === "agent-detail");

      document.querySelectorAll(".sidebar .nav-item").forEach((el) => {
        el.classList.toggle("active", el.dataset.view === (view === "agent-detail" ? "agents" : view));
      });

      ["agents", "agent-detail", "sessions", "models", "skills", "mcps", "channels"].forEach((v) => {
        document.getElementById("view-" + v).classList.toggle("hidden", v !== view);
      });

      if (view === "agents") loadAgents();
      if (view === "sessions") loadGlobalSessions();
      if (view === "models") loadModels();
      if (view === "skills") loadSkills();
      if (view === "mcps") { loadCustomTools(); loadMcps(); }
      if (view === "channels") loadChannelsView();
    }

    // ===== Health & Spaces =====
    async function loadHealth() {
      try {
        const res = await fetch("/readyz");
        const data = await res.json();
        document.getElementById("healthText").textContent =
          "存储 " + data.store + " · 技能 " + data.skillsCount;
      } catch {
        document.getElementById("healthText").textContent = "服务离线";
      }
    }

    async function loadSpaces() {
      const data = await api("/v1/admin/spaces");
      spacesCache = data.spaces || [];
      if (!currentSpaceId || !spacesCache.some((s) => s.id === currentSpaceId)) {
        currentSpaceId = spacesCache[0]?.id || "space_default";
        localStorage.setItem("ar_space_id", currentSpaceId);
      }
      const sel = document.getElementById("spaceSelect");
      sel.innerHTML = spacesCache.map((s) =>
        '<option value="' + escapeHtml(s.id) + '" ' + (s.id === currentSpaceId ? "selected" : "") + '>' + escapeHtml(s.name) + '</option>'
      ).join("");
    }

    function onSpaceChange(spaceId) {
      currentSpaceId = spaceId;
      localStorage.setItem("ar_space_id", spaceId);
      navigate(currentView === "agent-detail" ? "agents" : currentView);
    }

    function openSpaceModal() {
      document.getElementById("spName").value = "";
      document.getElementById("spDesc").value = "";
      document.getElementById("spaceModalBackdrop").classList.remove("hidden");
    }
    function closeSpaceModal() {
      document.getElementById("spaceModalBackdrop").classList.add("hidden");
    }
    async function submitSpaceModal() {
      const name = document.getElementById("spName").value.trim();
      if (!name) return toast("请填写空间名称", true);
      try {
        const created = await api("/v1/admin/spaces", {
          method: "POST",
          body: JSON.stringify({ name, description: document.getElementById("spDesc").value.trim() }),
        });
        currentSpaceId = created.id;
        localStorage.setItem("ar_space_id", currentSpaceId);
        closeSpaceModal();
        await loadSpaces();
        navigate("agents");
        toast("空间 " + created.name + " 创建成功");
      } catch (e) { toast(e.message, true); }
    }

    // ===== Agent List =====
    function setAgentViewMode(mode) {
      agentViewMode = mode;
      renderAgents();
    }

    async function loadAgents() {
      const search = document.getElementById("agentSearchInput").value.trim();
      const status = document.getElementById("agentStatusFilter").value;
      const params = new URLSearchParams();
      if (currentSpaceId) params.set("spaceId", currentSpaceId);
      if (status) params.set("status", status);
      if (search) params.set("search", search);

      try {
        const data = await api("/v1/admin/agents?" + params.toString());
        agentsCache = data.items || [];
        document.getElementById("kpiTotal").textContent = data.stats?.total ?? agentsCache.length;
        document.getElementById("kpiHealthy").textContent = data.stats?.healthy ?? 0;
        document.getElementById("kpiError").textContent = data.stats?.error ?? 0;
        renderAgents();
      } catch (e) {
        document.getElementById("agentsContainer").innerHTML = '<div class="card" style="color:var(--danger)">' + escapeHtml(e.message) + '</div>';
      }
    }

    function renderAgents() {
      const container = document.getElementById("agentsContainer");
      if (!agentsCache.length) {
        container.innerHTML = \`
          <div class="empty-state">
            <h4>暂无 Agent</h4>
            <p>创建一个独立隔离的 Agent Harness，按需挂载平台已配置的模型、Skill 与 MCP 工具。</p>
            <button class="primary" onclick="openAgentModal()">+ 创建 Agent</button>
          </div>
        \`;
        return;
      }

      if (agentViewMode === "table") {
        container.innerHTML = \`
          <div class="card" style="padding:0;overflow:hidden;">
            <table>
              <thead>
                <tr>
                  <th>Agent 名称 / ID</th>
                  <th>状态</th>
                  <th>模型</th>
                  <th>版本</th>
                  <th>规格</th>
                  <th>已绑定资产</th>
                  <th>创建时间</th>
                </tr>
              </thead>
              <tbody>
                \${agentsCache.map((a) => \`
                  <tr style="cursor:pointer;" onclick="openAgentDetail('\${escapeHtml(a.id)}')">
                    <td>
                      <div style="font-weight:600;">\${escapeHtml(a.name)}</div>
                      <div class="muted mono">\${escapeHtml(a.id)}</div>
                    </td>
                    <td>\${statusBadgeHtml(a.status)}</td>
                    <td><span class="model-pill">\${escapeHtml(a.config?.modelId || "默认模型")}</span></td>
                    <td class="mono">\${escapeHtml(a.activeVersion)}</td>
                    <td>\${escapeHtml(a.config?.resources?.cpu || "1核")} \${fmtMem(a.config?.resources?.memoryMb)}</td>
                    <td class="muted">Skill \${(a.config?.skillNames || []).length} · MCP \${(a.config?.mcpServerIds || []).length}</td>
                    <td class="muted">\${fmtDateShort(a.createdAt)}</td>
                  </tr>
                \`).join("")}
              </tbody>
            </table>
          </div>
        \`;
        return;
      }

      container.innerHTML = '<div class="agent-grid">' + agentsCache.map((a) => {
        const res = a.config?.resources || {};
        const skillCnt = (a.config?.skillNames || []).length;
        const toolCnt = (a.config?.customToolIds || []).length;
        const mcpCnt = (a.config?.mcpServerIds || []).length;
        return \`
          <div class="agent-card" onclick="openAgentDetail('\${escapeHtml(a.id)}')">
            <div class="agent-card-head">
              <div class="agent-card-name">\${escapeHtml(a.name)}</div>
              \${statusBadgeHtml(a.status)}
            </div>
            <div class="agent-card-meta">
              <span>⚙ 托管 Harness</span>
              <span>|</span>
              <span>创建: \${fmtDateShort(a.createdAt)}</span>
              <span>|</span>
              <span class="mono">ID: \${escapeHtml(a.id.slice(0, 22))}\${a.id.length > 22 ? "..." : ""}</span>
            </div>
            <div class="agent-spec-box">
              <div class="agent-spec-row">
                <div>
                  <div class="spec-k">规格</div>
                  <div class="spec-v">\${escapeHtml(res.cpu || "1核")} \${fmtMem(res.memoryMb)}</div>
                </div>
                <div>
                  <div class="spec-k">Harness 类型</div>
                  <div class="spec-v">Pi Harness (\${escapeHtml(a.harnessVersion || "latest")})</div>
                </div>
              </div>
              <div class="agent-pills">
                <span class="model-pill">✦ \${escapeHtml(a.config?.modelId || "默认模型")}</span>
                \${skillCnt ? '<span class="model-pill">🧩 Skill ' + skillCnt + '</span>' : ''}
                \${toolCnt ? '<span class="model-pill">🛠 Tool ' + toolCnt + '</span>' : ''}
                \${mcpCnt ? '<span class="model-pill">🔌 MCP ' + mcpCnt + '</span>' : ''}
                <span class="model-pill mono">\${escapeHtml(a.activeVersion)}</span>
              </div>
            </div>
            <div class="agent-card-desc">\${escapeHtml(a.description || "暂无描述")}</div>
          </div>
        \`;
      }).join("") + '</div>';
    }

    // ===== Agent Detail =====
    async function openAgentDetail(agentId, initialSubtab = "overview") {
      try {
        const [ag, ct] = await Promise.all([
          api("/v1/admin/agents/" + encodeURIComponent(agentId)),
          api("/v1/admin/tools" + (spaceQuery() ? "?" + spaceQuery() : "")).catch(() => ({ tools: [] })),
        ]);
        currentAgent = ag;
        customToolsCache = ct.tools || [];
        debugSessionId = "";
        debugActiveRunId = "";
        document.getElementById("newApiKeyBanner").classList.add("hidden");
        navigate("agent-detail");
        renderAgentDetailHeader();
        renderAgentOverview();
        switchDetailTab(initialSubtab);
        loadAgentVersionsDropdown();
      } catch (e) {
        toast(e.message, true);
      }
    }

    async function refreshCurrentAgent() {
      if (!currentAgent) return;
      currentAgent = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id));
      renderAgentDetailHeader();
      renderAgentOverview();
      loadAgentVersionsDropdown();
      toast("已刷新");
    }

    function renderAgentDetailHeader() {
      if (!currentAgent) return;
      document.getElementById("detailAgentName").textContent = currentAgent.name;
      document.getElementById("detailAgentStatusBadge").innerHTML = statusBadgeHtml(currentAgent.status);
    }

    async function loadAgentVersionsDropdown() {
      if (!currentAgent) return;
      const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/versions");
      const versions = data.versions || [];
      const sel = document.getElementById("detailVersionSelect");
      sel.innerHTML = versions.map((v) =>
        '<option value="' + escapeHtml(v.version) + '" ' + (v.version === currentAgent.activeVersion ? "selected" : "") + '>版本 ' + escapeHtml(v.version) + '</option>'
      ).join("");
    }

    async function onDetailVersionSwitch(version) {
      if (!currentAgent || version === currentAgent.activeVersion) return;
      try {
        currentAgent = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/versions/" + encodeURIComponent(version) + "/activate", {
          method: "POST",
          body: JSON.stringify({}),
        });
        renderAgentDetailHeader();
        renderAgentOverview();
        toast("已切换生效版本至 " + version);
      } catch (e) { toast(e.message, true); }
    }

    function getAgentShareUrl() {
      if (!currentAgent) return "";
      return window.location.origin + "/chat/" + encodeURIComponent(currentAgent.id);
    }

    function copyAgentShareLink() {
      const url = getAgentShareUrl();
      if (!url) return;
      copyText(url);
      toast("已复制专属对话链接：" + url);
    }

    function openAgentShareChat() {
      const url = getAgentShareUrl();
      if (!url) return;
      window.open(url, "_blank", "noopener,noreferrer");
    }

    function switchDetailTab(tab) {
      document.querySelectorAll(".detail-nav .nav-item").forEach((el) => {
        el.classList.toggle("active", el.dataset.dtab === tab);
      });
      ["overview", "debug", "prompt", "versions", "sessions", "api", "channels", "memories", "observability"].forEach((t) => {
        document.getElementById("dtab-" + t).classList.toggle("hidden", t !== tab);
      });

      if (tab === "overview") renderAgentOverview();
      if (tab === "prompt") {
        document.getElementById("detailPromptEditor").value = currentAgent?.config?.systemPrompt || "";
        document.getElementById("detailPromptNote").value = "";
      }
      if (tab === "versions") loadAgentVersionsTable();
      if (tab === "sessions") loadAgentSessions();
      if (tab === "api") renderApiAccessTab();
      if (tab === "channels") { loadAgentBoundChannels(); loadAgentTriggers(); }
      if (tab === "memories") { loadAgentSkillCandidates(); loadAgentMemories(); }
      if (tab === "observability") loadAgentObservability();
    }

    let agentMemoriesCache = [];
    let agentCandidatesCache = [];

    async function loadAgentSkillCandidates() {
      if (!currentAgent) return;
      const box = document.getElementById("detailSkillCandidatesList");
      if (!box) return;
      box.innerHTML = '<div class="muted">加载中...</div>';
      try {
        const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/skill-candidates");
        const list = data.candidates || [];
        agentCandidatesCache = list;
        if (!list.length) {
          box.innerHTML = '<div class="muted">暂无待审核 Skill 候选。当同类型正向排查跨会话命中 ≥ 2 次时会自动生成，或点击下方记忆的「升级为 Skill」。</div>';
          return;
        }
        box.innerHTML = list.map((item) => {
          const c = item.candidate || {};
          const st = c.status || "pending";
          const stBadge = st === "approved"
            ? '<span class="badge-tag">✓ 已转正并绑定当前 Agent</span>'
            : st === "dismissed"
              ? '<span class="badge-tag">已忽略</span>'
              : '<span class="badge-tag">⏳ 待审核</span>';
          const sessCount = Array.isArray(c.sourceSessionIds) ? c.sourceSessionIds.length : (c.hitCount || 1);
          const actions = st === "pending"
            ? '<button class="sm primary" data-cid="' + escapeHtml(item.id) + '" onclick="approveSkillCandidate(this.dataset.cid)">审核通过并生效</button>' +
              '<button class="sm" data-cid="' + escapeHtml(item.id) + '" onclick="dismissSkillCandidate(this.dataset.cid)">忽略</button>'
            : '';
          return '<div class="flat-row" style="align-items:flex-start;flex-direction:column;gap:8px;">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;width:100%;gap:8px;flex-wrap:wrap;">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
                '<strong>' + escapeHtml(c.name || item.key || item.id) + '</strong>' +
                stBadge +
                '<span class="badge-tag">' + (c.trigger === "auto" ? "跨会话自动聚合" : "手动升级") + ' · ' + sessCount + ' 会话命中</span>' +
              '</div>' +
              '<div style="display:flex;gap:6px;">' + actions + '</div>' +
            '</div>' +
            '<div class="muted" style="font-size:12px;">' + escapeHtml(c.description || "") + '</div>' +
            '<details style="width:100%;"><summary style="cursor:pointer;font-size:12px;color:#475569;">查看 / 预览 SKILL.md 正文</summary>' +
              '<pre style="margin:6px 0 0;padding:10px;background:#f8fafc;border:1px solid var(--border);border-radius:8px;font-size:12px;white-space:pre-wrap;max-height:240px;overflow:auto;">' + escapeHtml(c.body || "") + '</pre>' +
            '</details>' +
          '</div>';
        }).join("");
      } catch (e) {
        box.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>';
      }
    }

    async function approveSkillCandidate(candidateId) {
      if (!currentAgent) return;
      try {
        const res = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/skill-candidates/" + encodeURIComponent(candidateId) + "/approve", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("已审核通过并自动绑定到当前 Agent：" + (res.skill?.name || "") + "（立即生效）");
        await refreshCurrentAgent();
        await loadAgentSkillCandidates();
        await loadSkills();
      } catch (e) { toast("审核失败：" + e.message, true); }
    }

    async function dismissSkillCandidate(candidateId) {
      if (!currentAgent) return;
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/skill-candidates/" + encodeURIComponent(candidateId) + "/dismiss", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("已忽略该候选（后续不会重复生成）");
        loadAgentSkillCandidates();
      } catch (e) { toast(e.message, true); }
    }

    async function promoteMemoryToSkill(memoryId) {
      if (!currentAgent) return;
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/memories/" + encodeURIComponent(memoryId) + "/promote", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("已生成专属 Skill 候选，请在上方审核通过生效");
        loadAgentSkillCandidates();
        document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
      } catch (e) { toast(e.message, true); }
    }

    function resetMemoryForm() {
      document.getElementById("memEditId").value = "";
      document.getElementById("memKey").value = "";
      document.getElementById("memCategory").value = "db_route";
      document.getElementById("memTags").value = "";
      document.getElementById("memContent").value = "";
      document.getElementById("memFormTitle").textContent = "新增 / 更新长期记忆";
      document.getElementById("memCancelEditBtn").classList.add("hidden");
    }

    function editAgentMemory(memoryId) {
      const m = agentMemoriesCache.find((item) => item.id === memoryId);
      if (!m) return;
      document.getElementById("memEditId").value = m.id;
      document.getElementById("memKey").value = m.key || "";
      document.getElementById("memCategory").value = m.category || "manual";
      document.getElementById("memTags").value = (m.tags || []).join(", ");
      document.getElementById("memContent").value = m.content || "";
      document.getElementById("memFormTitle").textContent = "编辑长期记忆：" + (m.key || m.id);
      document.getElementById("memCancelEditBtn").classList.remove("hidden");
      document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
    }

    async function loadAgentMemories() {
      if (!currentAgent) return;
      const box = document.getElementById("detailMemoriesList");
      box.innerHTML = '<div class="muted">加载中...</div>';
      try {
        const q = (document.getElementById("memSearchInput")?.value || "").trim();
        const url = "/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/memories" + (q ? "?q=" + encodeURIComponent(q) : "");
        const data = await api(url);
        const list = data.memories || [];
        agentMemoriesCache = list;
        if (!list.length) {
          box.innerHTML = '<div class="muted">暂无长期记忆。完成复杂排查后会自动沉淀，或点击上方表单手动添加。</div>';
          return;
        }
        box.innerHTML = list.map((m) => {
          const tagsHtml = (m.tags || []).map((t) => '<span class="badge-tag">' + escapeHtml(t) + '</span>').join("");
          return '<div class="flat-row" style="align-items:flex-start;">' +
            '<div style="flex:1;min-width:0;">' +
              '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:4px;">' +
                '<strong>' + escapeHtml(m.key || m.id) + '</strong>' +
                '<span class="badge-tag">' + escapeHtml(m.category || "general") + '</span>' +
                tagsHtml +
              '</div>' +
              '<div style="font-size:13px;color:#334155;white-space:pre-wrap;line-height:1.5;">' + escapeHtml(m.content || "") + '</div>' +
              '<div class="muted" style="font-size:11px;margin-top:4px;">更新于 ' + fmtDate(m.updatedAt) + (m.hitCount ? ' · 已命中 ' + m.hitCount + ' 次' : '') + '</div>' +
            '</div>' +
            '<div style="display:flex;gap:6px;flex-shrink:0;">' +
              '<button class="sm" data-mid="' + escapeHtml(m.id) + '" onclick="promoteMemoryToSkill(this.dataset.mid)">升级为 Skill</button>' +
              '<button class="sm" data-mid="' + escapeHtml(m.id) + '" onclick="editAgentMemory(this.dataset.mid)">编辑</button>' +
              '<button class="sm danger" data-mid="' + escapeHtml(m.id) + '" onclick="deleteAgentMemory(this.dataset.mid)">删除</button>' +
            '</div>' +
          '</div>';
        }).join("");
      } catch (e) {
        box.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>';
      }
    }

    async function saveAgentMemory() {
      if (!currentAgent) return;
      const content = document.getElementById("memContent").value.trim();
      if (!content) return toast("请填写记忆内容", true);
      const id = document.getElementById("memEditId").value.trim() || undefined;
      const key = document.getElementById("memKey").value.trim() || undefined;
      const category = document.getElementById("memCategory").value;
      const tags = document.getElementById("memTags").value.split(",").map((t) => t.trim()).filter(Boolean);
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/memories", {
          method: "POST",
          body: JSON.stringify({ id, key, category, content, tags }),
        });
        toast("长期记忆已保存，下次对话自动生效");
        resetMemoryForm();
        loadAgentMemories();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteAgentMemory(memoryId) {
      if (!currentAgent) return;
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/memories/" + encodeURIComponent(memoryId), {
          method: "DELETE",
        });
        toast("已删除该条记忆");
        loadAgentMemories();
      } catch (e) { toast(e.message, true); }
    }

    function renderAgentOverview() {
      if (!currentAgent) return;
      const cfg = currentAgent.config || {};
      const res = cfg.resources || {};

      document.getElementById("detailBasicInfo").innerHTML = \`
        <div><div class="info-item-label">Agent ID</div><div class="info-item-value mono">\${escapeHtml(currentAgent.id)}</div></div>
        <div><div class="info-item-label">部署方式</div><div class="info-item-value">Managed (云端托管)</div></div>
        <div><div class="info-item-label">创建时间</div><div class="info-item-value">\${fmtDate(currentAgent.createdAt)}</div></div>
        <div><div class="info-item-label">更新时间</div><div class="info-item-value">\${fmtDate(currentAgent.updatedAt)}</div></div>
        <div><div class="info-item-label">模型连接</div><div class="info-item-value">\${escapeHtml(cfg.modelProvider || "平台默认")}</div></div>
        <div><div class="info-item-label">模型</div><div class="info-item-value"><span class="model-pill">✦ \${escapeHtml(cfg.modelId || "平台默认")}</span></div></div>
        <div><div class="info-item-label">思考强度</div><div class="info-item-value">\${escapeHtml(cfg.thinkingLevel || "medium")}</div></div>
        <div><div class="info-item-label">配置版本</div><div class="info-item-value mono">\${escapeHtml(currentAgent.activeVersion)}</div></div>
        <div><div class="info-item-label">Harness</div><div class="info-item-value">Pi Harness</div></div>
        <div><div class="info-item-label">Harness 版本</div><div class="info-item-value mono">latest(\${escapeHtml(currentAgent.harnessVersion || "20261223")})</div></div>
      \`;

      const skills = cfg.skillNames || [];
      document.getElementById("detailBoundSkills").innerHTML = skills.length
        ? skills.map((s) => '<span class="badge-tag">🧩 ' + escapeHtml(s) + '</span>').join("")
        : '<span class="muted">未绑定 Skill</span>';

      const toolIds = cfg.customToolIds || [];
      document.getElementById("detailBoundTools").innerHTML = toolIds.length
        ? toolIds.map((tid) => {
            const found = customToolsCache.find((t) => t.id === tid);
            return '<span class="badge-tag">🛠 ' + escapeHtml(found ? found.name : tid) + '</span>';
          }).join("")
        : '<span class="muted">未绑定自定义工具</span>';

      const mcps = cfg.mcpServerIds || [];
      document.getElementById("detailBoundMcps").innerHTML = mcps.length
        ? mcps.map((m) => '<span class="badge-tag">🔌 ' + escapeHtml(m) + '</span>').join("")
        : '<span class="muted">未绑定 MCP 工具</span>';

      const builtins = cfg.builtinTools || [];
      document.getElementById("detailBoundBuiltins").innerHTML = builtins.length
        ? builtins.map((b) => '<span class="badge-tag">⚡ ' + escapeHtml(b) + '</span>').join("")
        : '<span class="muted">未启用内置工具</span>';

      const envKeys = cfg.envVarKeys || [];
      document.getElementById("detailEnvVars").innerHTML = envKeys.length
        ? '<table><thead><tr><th>Key</th><th>Value (脱敏)</th></tr></thead><tbody>' +
          envKeys.map((k) => '<tr><td class="mono">' + escapeHtml(k) + '</td><td class="mono muted">' + escapeHtml(cfg.envVars?.[k] || "••••••") + '</td></tr>').join("") +
          '</tbody></table>'
        : '<div class="muted" style="text-align:center;padding:12px;">暂无环境变量</div>';

      const cp = cfg.contextPolicy || {};
      document.getElementById("detailResourcesInfo").innerHTML = \`
        <div><div class="info-item-label">规格</div><div class="info-item-value">\${escapeHtml(res.cpu || "1核")} \${fmtMem(res.memoryMb)}</div></div>
        <div><div class="info-item-label">并行 Session 数</div><div class="info-item-value">\${res.maxConcurrentSessions ?? 5}</div></div>
        <div><div class="info-item-label">Session TTL (s)</div><div class="info-item-value">\${res.sessionTtlSec ?? 3600}</div></div>
        <div><div class="info-item-label">沙箱隔离</div><div class="info-item-value">\${res.sandboxEnabled ? ("已开启 (" + escapeHtml(res.networkPolicy || "none") + ")") : "未开启"}</div></div>
        <div><div class="info-item-label">自动压缩</div><div class="info-item-value">\${cp.autoCompact === false ? "已关闭" : ("已开启 · 比例 " + (cp.preTurnCompactThreshold ?? 0.3) + " / 封顶 " + (cp.preTurnCompactMaxTokens ?? 64000) + " tokens")}</div></div>
        <div><div class="info-item-label">工具结果裁剪上限</div><div class="info-item-value">\${cp.maxToolResultChars ?? 16000} 字符</div></div>
      \`;
    }

    async function saveDetailPrompt() {
      if (!currentAgent) return;
      try {
        currentAgent = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id), {
          method: "PUT",
          body: JSON.stringify({
            systemPrompt: document.getElementById("detailPromptEditor").value,
            changeNote: document.getElementById("detailPromptNote").value.trim() || "Updated system prompt",
            publishNewVersion: true,
          }),
        });
        renderAgentDetailHeader();
        loadAgentVersionsDropdown();
        toast("系统提示词已保存，当前生效版本：" + currentAgent.activeVersion);
      } catch (e) { toast(e.message, true); }
    }

    async function loadAgentVersionsTable() {
      if (!currentAgent) return;
      const el = document.getElementById("detailVersionsTable");
      try {
        const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/versions");
        const list = data.versions || [];
        if (!list.length) { el.innerHTML = '<div class="muted">暂无版本记录</div>'; return; }
        el.innerHTML = \`
          <table>
            <thead><tr><th>版本</th><th>模型</th><th>绑定资产</th><th>变更说明</th><th>创建时间</th><th>操作</th></tr></thead>
            <tbody>
              \${list.map((v) => \`
                <tr>
                  <td class="mono"><strong>\${escapeHtml(v.version)}</strong> \${v.version === currentAgent.activeVersion ? '<span class="badge badge-healthy">当前生效</span>' : ''}</td>
                  <td>\${escapeHtml(v.config?.modelProvider || "-")} / \${escapeHtml(v.config?.modelId || "-")}</td>
                  <td class="muted">Skill \${(v.config?.skillNames || []).length} · MCP \${(v.config?.mcpServerIds || []).length}</td>
                  <td>\${escapeHtml(v.changeNote || "-")}</td>
                  <td class="muted">\${fmtDate(v.createdAt)}</td>
                  <td>
                    \${v.version === currentAgent.activeVersion
                      ? '<span class="muted">已生效</span>'
                      : '<button class="sm" onclick="onDetailVersionSwitch(\\'' + escapeHtml(v.version) + '\\').then(loadAgentVersionsTable)">切换生效</button>'}
                  </td>
                </tr>
              \`).join("")}
            </tbody>
          </table>
        \`;
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function loadAgentSessions() {
      if (!currentAgent) return;
      const el = document.getElementById("detailSessionsTable");
      try {
        const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/sessions");
        const list = data.sessions || [];
        if (!list.length) { el.innerHTML = '<div class="muted">该 Agent 暂无会话记录</div>'; return; }
        el.innerHTML = \`
          <table>
            <thead><tr><th>Session ID</th><th>版本</th><th>运行次数</th><th>压缩次数</th><th>Input Tokens</th><th>最后活跃</th><th>操作</th></tr></thead>
            <tbody>
              \${list.map((s) => \`
                <tr>
                  <td class="mono">\${escapeHtml(s.id)}</td>
                  <td class="mono">\${escapeHtml(s.agentVersion || "-")}</td>
                  <td>\${s.stats?.runCount ?? 0}</td>
                  <td>\${s.stats?.compactionCount ?? 0}</td>
                  <td>\${s.stats?.totalInputTokens ?? 0}</td>
                  <td class="muted">\${fmtDate(s.updatedAt)}</td>
                  <td>
                    <button class="sm" onclick="attachSessionToDebug('\${escapeHtml(s.id)}')">调试</button>
                    <button class="sm" onclick="compactSessionById('\${escapeHtml(s.id)}')">压缩</button>
                    <button class="sm danger" onclick="deleteSessionById('\${escapeHtml(s.id)}', true)">删除</button>
                  </td>
                </tr>
              \`).join("")}
            </tbody>
          </table>
        \`;
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    function attachSessionToDebug(sid) {
      debugSessionId = sid;
      document.getElementById("debugSessionId").textContent = sid;
      switchDetailTab("debug");
      toast("已切换到会话 " + sid);
    }

    async function compactSessionById(sid) {
      try {
        const res = await api("/v1/sessions/" + encodeURIComponent(sid) + "/compact", { method: "POST", body: JSON.stringify({}) });
        toast("会话压缩结果：" + res.outcome);
        loadAgentSessions();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteSessionById(sid, isAgentTab) {
      if (!confirm("确定删除会话 " + sid + " ？")) return;
      try {
        await api("/v1/sessions/" + encodeURIComponent(sid), { method: "DELETE" });
        toast("会话已删除");
        if (isAgentTab) loadAgentSessions(); else loadGlobalSessions();
      } catch (e) { toast(e.message, true); }
    }

    // ===== API Access Tab =====
    function renderApiAccessTab() {
      if (!currentAgent) return;
      const endpoint = window.location.origin + "/v1/agents/" + currentAgent.id + "/runs";
      document.getElementById("apiEndpointUrl").textContent = endpoint;
      document.getElementById("apiKeyPreview").textContent = currentAgent.apiKeyPreview || "未生成";
      renderApiSnippet(currentApiSnippetLang);
    }

    function renderApiSnippet(lang) {
      currentApiSnippetLang = lang;
      if (!currentAgent) return;
      const endpoint = window.location.origin + "/v1/agents/" + currentAgent.id + "/runs";
      const tokenPlaceholder = document.getElementById("newApiKeyValue").textContent || "<YOUR_AGENT_API_KEY>";
      let code = "";
      if (lang === "curl") {
        code = \`curl -X POST "\${endpoint}" \\\\
  -H "Authorization: Bearer \${tokenPlaceholder}" \\\\
  -H "Content-Type: application/json" \\\\
  -d '{
    "mode": "sync",
    "input": { "prompt": "你好，请介绍一下你的能力" }
  }'\`;
      } else if (lang === "node") {
        code = \`const res = await fetch("\${endpoint}", {
  method: "POST",
  headers: {
    "Authorization": "Bearer \${tokenPlaceholder}",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    mode: "sync",
    input: { prompt: "你好，请介绍一下你的能力" },
  }),
});
const run = await res.json();
console.log(run.outputText);\`;
      } else {
        code = \`import requests

resp = requests.post(
    "\${endpoint}",
    headers={"Authorization": "Bearer \${tokenPlaceholder}"},
    json={
        "mode": "sync",
        "input": {"prompt": "你好，请介绍一下你的能力"},
    },
)
print(resp.json()["outputText"])\`;
      }
      document.getElementById("apiSnippetCode").textContent = code;
    }

    async function rotateCurrentAgentKey() {
      if (!currentAgent) return;
      if (!confirm("重置后旧的 Agent API Key 将立即失效，确定继续？")) return;
      try {
        const res = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/api-key/rotate", {
          method: "POST",
          body: JSON.stringify({}),
        });
        currentAgent = res.agent;
        document.getElementById("apiKeyPreview").textContent = currentAgent.apiKeyPreview || "-";
        document.getElementById("newApiKeyValue").textContent = res.apiKey;
        document.getElementById("newApiKeyBanner").classList.remove("hidden");
        renderApiSnippet(currentApiSnippetLang);
        toast("API Key 已重置");
      } catch (e) { toast(e.message, true); }
    }

    function scopeBadgeHtml(spaceId) {
      return spaceId
        ? '<span class="badge badge-healthy" style="margin-left:6px;">本空间</span>'
        : '<span class="badge-tag" style="margin-left:6px;">全局共享</span>';
    }

    function spaceQuery() {
      return currentSpaceId ? ("spaceId=" + encodeURIComponent(currentSpaceId)) : "";
    }

    // ===== Channels & Group Management =====
    let channelsCache = [];
    let editingChannelId = null;
    let activeGroupsChannelId = null;

    function channelStatusBadge(st, err) {
      if (st === "connected") return '<span class="badge badge-healthy">● 在线</span>';
      if (st === "connecting" || st === "reconnecting") return '<span class="badge badge-tag">↻ 连接中</span>';
      if (st === "error") return '<span class="badge badge-error" title="' + escapeHtml(err || "") + '">✕ 异常</span>';
      return '<span class="badge badge-stopped">○ 未连接</span>';
    }

    function resetChannelForm() {
      editingChannelId = null;
      document.getElementById("channelFormTitle").textContent = "新建消息通道（钉钉机器人 Stream）";
      document.getElementById("channelFormSubmitBtn").textContent = "保存消息通道";
      document.getElementById("channelFormResetBtn").classList.add("hidden");
      document.getElementById("chName").value = "";
      document.getElementById("chClientId").value = "";
      document.getElementById("chClientSecret").value = "";
      document.getElementById("chCardTemplateId").value = "";
      document.getElementById("chCardContentKey").value = "content";
      document.getElementById("chDesc").value = "";
      document.getElementById("chAllowedConvs").value = "";
      document.getElementById("chAllowedSenders").value = "";
      document.getElementById("chAutoReplyGroups").checked = true;
      document.getElementById("chEnabled").checked = true;
    }

    function editChannelItem(channelId) {
      const c = channelsCache.find((item) => item.id === channelId);
      if (!c) return;
      editingChannelId = c.id;
      document.getElementById("channelFormTitle").textContent = "编辑消息通道：" + c.name;
      document.getElementById("channelFormSubmitBtn").textContent = "更新消息通道";
      document.getElementById("channelFormResetBtn").classList.remove("hidden");
      document.getElementById("chName").value = c.name || "";
      document.getElementById("chClientId").value = c.credentials?.clientId || "";
      document.getElementById("chClientSecret").value = "";
      document.getElementById("chCardTemplateId").value = c.config?.cardTemplateId || "";
      document.getElementById("chCardContentKey").value = c.config?.cardContentKey || "content";
      document.getElementById("chDesc").value = c.description || "";
      document.getElementById("chAllowedConvs").value = (c.config?.allowedConversationIds || []).join(",");
      document.getElementById("chAllowedSenders").value = (c.config?.allowedSenderIds || []).join(",");
      document.getElementById("chAutoReplyGroups").checked = c.config?.autoReplyGroups !== false;
      document.getElementById("chEnabled").checked = c.enabled !== false;
      document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
    }

    async function saveChannelForm() {
      const name = document.getElementById("chName").value.trim();
      const clientId = document.getElementById("chClientId").value.trim();
      const clientSecret = document.getElementById("chClientSecret").value.trim();
      if (!name) return toast("请填写通道名称", true);
      if (!clientId) return toast("请填写钉钉 App Key", true);
      if (!editingChannelId && !clientSecret) return toast("请填写钉钉 App Secret", true);

      const allowedConversationIds = document.getElementById("chAllowedConvs").value.split(",").map((s) => s.trim()).filter(Boolean);
      const allowedSenderIds = document.getElementById("chAllowedSenders").value.split(",").map((s) => s.trim()).filter(Boolean);
      const payload = {
        spaceId: document.getElementById("chScope").value === "global" ? "" : currentSpaceId,
        type: "dingtalk",
        name,
        description: document.getElementById("chDesc").value.trim() || undefined,
        enabled: document.getElementById("chEnabled").checked,
        credentials: {
          clientId,
          ...(clientSecret ? { clientSecret } : {}),
        },
        config: {
          cardTemplateId: document.getElementById("chCardTemplateId").value.trim() || "",
          cardContentKey: document.getElementById("chCardContentKey").value.trim() || "content",
          allowedConversationIds,
          allowedSenderIds,
          autoReplyGroups: document.getElementById("chAutoReplyGroups").checked,
        },
      };
      try {
        if (editingChannelId) {
          await api("/v1/admin/channels/" + encodeURIComponent(editingChannelId), {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          toast("消息通道已更新");
        } else {
          await api("/v1/admin/channels", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("消息通道创建成功");
        }
        resetChannelForm();
        await loadChannelsView();
      } catch (e) { toast(e.message, true); }
    }

    async function loadChannelsView() {
      const el = document.getElementById("channelsList");
      try {
        const data = await api("/v1/admin/channels?" + spaceQuery());
        channelsCache = data.channels || [];
        if (!channelsCache.length) {
          el.innerHTML = '<div class="muted">暂无消息通道，请在上方新建钉钉机器人通道。</div>';
          return;
        }
        el.innerHTML = channelsCache.map((c) => \`
          <div class="flat-row">
            <div>
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <strong>\${escapeHtml(c.name)}</strong>
                <span class="badge-tag">钉钉 Stream</span>
                \${scopeBadgeHtml(c.spaceId)}
                \${channelStatusBadge(c.connectionStatus, c.lastError)}
                \${c.boundAgentId
                  ? '<span class="badge badge-healthy">已绑定 Agent：' + escapeHtml(c.boundAgentName || c.boundAgentId) + '</span>'
                  : '<span class="badge badge-stopped">未绑定 Agent</span>'}
              </div>
              <div class="muted" style="margin-top:4px;">
                AppKey: <span class="mono">\${escapeHtml(c.credentials?.clientId || "-")}</span>
                · 已发现群/会话: <strong>\${c.groupCount ?? 0}</strong>
                \${c.config?.cardTemplateId ? " · AI 卡片已配置" : " · Markdown 回复"}
                \${c.lastError ? ' · <span style="color:var(--danger)">' + escapeHtml(c.lastError) + '</span>' : ""}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="sm" data-ch-id="\${escapeHtml(c.id)}" onclick="openChannelGroups(this.dataset.chId)">群管理 (\${c.groupCount ?? 0})</button>
              \${c.boundAgentId ? '<button class="sm" data-ch-id="' + escapeHtml(c.id) + '" onclick="reconnectChannelById(this.dataset.chId)">重连</button>' : ""}
              \${c.boundAgentId ? '<button class="sm" data-ch-id="' + escapeHtml(c.id) + '" onclick="unbindChannelById(this.dataset.chId, false)">解绑</button>' : ""}
              <button class="sm" data-ch-id="\${escapeHtml(c.id)}" onclick="editChannelItem(this.dataset.chId)">编辑</button>
              <button class="sm danger" data-ch-id="\${escapeHtml(c.id)}" onclick="deleteChannelById(this.dataset.chId)">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function reconnectChannelById(channelId) {
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(channelId) + "/reconnect", { method: "POST", body: JSON.stringify({}) });
        toast("重连指令已发送");
        await loadChannelsView();
      } catch (e) { toast(e.message, true); }
    }

    async function unbindChannelById(channelId, fromAgentDetail) {
      if (!confirm("解绑后该通道将停止接收消息，之后可重新绑定给其他 Agent。确定解绑？")) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(channelId) + "/unbind", { method: "POST", body: JSON.stringify({}) });
        toast("已解绑消息通道");
        if (fromAgentDetail) await loadAgentBoundChannels();
        else await loadChannelsView();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteChannelById(channelId) {
      if (!confirm("确定删除该消息通道及其全部群记录？")) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(channelId), { method: "DELETE" });
        toast("消息通道已删除");
        if (activeGroupsChannelId === channelId) closeChannelGroups();
        await loadChannelsView();
      } catch (e) { toast(e.message, true); }
    }

    async function openChannelGroups(channelId) {
      activeGroupsChannelId = channelId;
      const ch = channelsCache.find((c) => c.id === channelId);
      document.getElementById("channelGroupsTitle").textContent = "群管理 · " + (ch?.name || channelId);
      document.getElementById("channelGroupsCard").classList.remove("hidden");
      await reloadActiveChannelGroups();
      document.getElementById("channelGroupsCard").scrollIntoView({ behavior: "smooth" });
    }

    function closeChannelGroups() {
      activeGroupsChannelId = null;
      document.getElementById("channelGroupsCard").classList.add("hidden");
    }

    async function reloadActiveChannelGroups() {
      if (!activeGroupsChannelId) return;
      const el = document.getElementById("channelGroupsTable");
      try {
        const data = await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups");
        const groups = data.groups || [];
        if (!groups.length) {
          el.innerHTML = '<div class="muted" style="padding:14px 0;">暂未发现任何群聊或单聊。将机器人拉进钉钉群并 @机器人 发一条消息，系统会自动分群建档。</div>';
          return;
        }
        el.innerHTML = \`
          <table>
            <thead>
              <tr>
                <th>群名称 / 备注</th>
                <th>类型</th>
                <th>状态</th>
                <th>消息数</th>
                <th>最后活跃</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              \${groups.map((g) => \`
                <tr>
                  <td>
                    <div style="font-weight:600;">\${escapeHtml(g.alias || g.title)}</div>
                    \${g.alias ? '<div class="muted">原群名：' + escapeHtml(g.title) + '</div>' : ''}
                    <div class="muted mono" style="font-size:11.5px;">ID: \${escapeHtml(g.conversationId.slice(0, 26))}\${g.conversationId.length > 26 ? "..." : ""}</div>
                    \${g.responsePrompt ? '<div class="muted">专属提示词：' + escapeHtml(g.responsePrompt.slice(0, 40)) + '</div>' : ''}
                  </td>
                  <td><span class="badge-tag">\${g.conversationType === "group" ? "群聊" : "单聊"}</span></td>
                  <td>\${g.enabled ? '<span class="badge badge-healthy">启用中</span>' : '<span class="badge badge-stopped">已静音</span>'}</td>
                  <td>\${g.messageCount ?? 0}</td>
                  <td class="muted">\${fmtDate(g.lastActiveAt)}</td>
                  <td>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="sm" data-gid="\${escapeHtml(g.id)}" data-enabled="\${g.enabled ? "1" : "0"}" onclick="toggleGroupEnabled(this.dataset.gid, this.dataset.enabled !== '1')">\${g.enabled ? "静音" : "启用"}</button>
                      <button class="sm" data-gid="\${escapeHtml(g.id)}" data-alias="\${escapeHtml(g.alias || "")}" data-prompt="\${escapeHtml(g.responsePrompt || "")}" onclick="editGroupMeta(this.dataset.gid, this.dataset.alias, this.dataset.prompt)">备注/提示词</button>
                      <button class="sm" data-gid="\${escapeHtml(g.id)}" onclick="compactGroupSession(this.dataset.gid)">压缩</button>
                      <button class="sm" data-gid="\${escapeHtml(g.id)}" onclick="resetGroupSession(this.dataset.gid)">重置会话</button>
                      <button class="sm danger" data-gid="\${escapeHtml(g.id)}" onclick="deleteGroupRecord(this.dataset.gid)">删除</button>
                    </div>
                  </td>
                </tr>
              \`).join("")}
            </tbody>
          </table>
        \`;
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function toggleGroupEnabled(groupId, nextEnabled) {
      if (!activeGroupsChannelId) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups/" + encodeURIComponent(groupId), {
          method: "PUT",
          body: JSON.stringify({ enabled: nextEnabled }),
        });
        toast(nextEnabled ? "已开启该群自动回复" : "已静音该群");
        await reloadActiveChannelGroups();
      } catch (e) { toast(e.message, true); }
    }

    async function editGroupMeta(groupId, curAlias, curPrompt) {
      if (!activeGroupsChannelId) return;
      const alias = prompt("群备注名（留空使用钉钉原群名）：", curAlias || "");
      if (alias === null) return;
      const responsePrompt = prompt("该群专属回答提示词（可选，留空不覆盖）：", curPrompt || "");
      if (responsePrompt === null) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups/" + encodeURIComponent(groupId), {
          method: "PUT",
          body: JSON.stringify({ alias, responsePrompt }),
        });
        toast("群配置已更新");
        await reloadActiveChannelGroups();
      } catch (e) { toast(e.message, true); }
    }

    async function compactGroupSession(groupId) {
      if (!activeGroupsChannelId) return;
      try {
        const res = await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups/" + encodeURIComponent(groupId) + "/compact", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("群上下文压缩：" + res.outcome + "（" + res.beforeTokens + " -> " + res.afterTokens + "）");
      } catch (e) { toast(e.message, true); }
    }

    async function resetGroupSession(groupId) {
      if (!activeGroupsChannelId) return;
      if (!confirm("确定为该群重置会话？下一条消息将开启全新上下文。")) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups/" + encodeURIComponent(groupId) + "/reset-session", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("群会话已重置");
        await reloadActiveChannelGroups();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteGroupRecord(groupId) {
      if (!activeGroupsChannelId) return;
      if (!confirm("确定删除该群记录？")) return;
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(activeGroupsChannelId) + "/groups/" + encodeURIComponent(groupId), {
          method: "DELETE",
        });
        toast("群记录已删除");
        await reloadActiveChannelGroups();
        await loadChannelsView();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Agent Detail: Bound Channels =====
    async function loadAgentBoundChannels() {
      if (!currentAgent) return;
      const listEl = document.getElementById("agentBoundChannelsList");
      const selEl = document.getElementById("agentChannelBindSelect");
      try {
        const data = await api("/v1/admin/channels?" + spaceQuery());
        channelsCache = data.channels || [];
        const boundToMe = channelsCache.filter((c) => c.boundAgentId === currentAgent.id);

        const optionsHtml = ['<option value="">选择要关联的空闲消息通道...</option>'].concat(
          channelsCache
            .filter((c) => c.boundAgentId !== currentAgent.id)
            .map((c) => {
              const occupied = Boolean(c.boundAgentId);
              const label = c.name + " (" + (c.credentials?.clientId || c.id) + ")" +
                (occupied ? " — 已绑定至 " + (c.boundAgentName || c.boundAgentId) + "，不可再选" : " — 可用");
              return '<option value="' + escapeHtml(c.id) + '" ' + (occupied ? "disabled" : "") + '>' + escapeHtml(label) + '</option>';
            })
        );
        selEl.innerHTML = optionsHtml.join("");

        if (!boundToMe.length) {
          listEl.innerHTML = '<div class="muted">该 Agent 尚未关联任何消息通道。可从上方下拉框选择一个空闲通道进行绑定。</div>';
          return;
        }
        listEl.innerHTML = boundToMe.map((c) => \`
          <div class="flat-row">
            <div>
              <strong>\${escapeHtml(c.name)}</strong>
              <span class="badge-tag" style="margin-left:6px;">钉钉 Stream</span>
              \${channelStatusBadge(c.connectionStatus, c.lastError)}
              <div class="muted" style="margin-top:3px;">AppKey: <span class="mono">\${escapeHtml(c.credentials?.clientId || "-")}</span> · 已发现群：\${c.groupCount ?? 0} 个</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="sm" data-ch-id="\${escapeHtml(c.id)}" onclick="navigate('channels'); setTimeout(() => openChannelGroups(this.dataset.chId), 150);">群管理 (\${c.groupCount ?? 0})</button>
              <button class="sm danger" data-ch-id="\${escapeHtml(c.id)}" onclick="unbindChannelById(this.dataset.chId, true)">解绑</button>
            </div>
          </div>
        \`).join("");
      } catch (e) { listEl.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function bindSelectedChannelToCurrentAgent() {
      if (!currentAgent) return;
      const channelId = document.getElementById("agentChannelBindSelect").value;
      if (!channelId) return toast("请先选择一个空闲的消息通道", true);
      try {
        await api("/v1/admin/channels/" + encodeURIComponent(channelId) + "/bind", {
          method: "POST",
          body: JSON.stringify({ agentId: currentAgent.id }),
        });
        toast("消息通道关联成功并已启动连接");
        await loadAgentBoundChannels();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Channels / Triggers Tab =====
    let agentTriggersCache = [];
    let editingTriggerId = null;

    function toggleTriggerFormFields() {
      const isCron = document.getElementById("trgType").value === "cron";
      document.getElementById("trgCronWrap").classList.toggle("hidden", !isCron);
      document.getElementById("trgSecretWrap").classList.toggle("hidden", isCron);
    }

    function toggleTriggerDeliveryFields() {
      const dt = document.getElementById("trgDeliveryType").value;
      document.getElementById("trgDeliveryGroupWrap").classList.toggle("hidden", dt !== "dingtalk_group");
      document.getElementById("trgDeliveryWebhookWrap").classList.toggle("hidden", dt !== "webhook");
      if (dt === "dingtalk_group") populateTriggerDeliveryGroups();
    }

    async function populateTriggerDeliveryGroups(selectedVal = "") {
      const sel = document.getElementById("trgDeliveryGroupSelect");
      if (!sel || !currentAgent) return;
      const bound = channelsCache.filter((c) => c.boundAgentId === currentAgent.id);
      if (!bound.length) {
        sel.innerHTML = '<option value="">请先在上方关联钉钉消息通道</option>';
        return;
      }
      const opts = ['<option value="">选择推送目标群 / 会话...</option>'];
      for (const ch of bound) {
        try {
          const gData = await api("/v1/admin/channels/" + encodeURIComponent(ch.id) + "/groups");
          for (const g of (gData.groups || [])) {
            const val = ch.id + "|" + g.id;
            const label = "[" + ch.name + "] " + (g.alias || g.title) + " (" + (g.conversationType === "group" ? "群聊" : "单聊") + ")";
            opts.push('<option value="' + escapeHtml(val) + '" ' + (val === selectedVal ? "selected" : "") + '>' + escapeHtml(label) + '</option>');
          }
        } catch {}
      }
      if (opts.length === 1) {
        opts[0] = '<option value="">暂无已发现群（请先在钉钉群 @机器人发一条消息）</option>';
      }
      sel.innerHTML = opts.join("");
    }

    function resetAgentTriggerForm() {
      editingTriggerId = null;
      document.getElementById("trgFormTitle").textContent = "定时任务与 Webhook 触发器（默认北京时间）";
      document.getElementById("trgSubmitBtn").textContent = "+ 保存任务";
      document.getElementById("trgFormResetBtn").classList.add("hidden");
      document.getElementById("trgName").value = "";
      document.getElementById("trgType").value = "cron";
      document.getElementById("trgCron").value = "";
      document.getElementById("trgSecret").value = "";
      document.getElementById("trgDeliveryType").value = "none";
      document.getElementById("trgDeliveryWebhookUrl").value = "";
      document.getElementById("trgPrompt").value = "";
      document.getElementById("trgEnabled").checked = true;
      toggleTriggerFormFields();
      toggleTriggerDeliveryFields();
    }

    async function editAgentTrigger(triggerId) {
      const t = agentTriggersCache.find((x) => x.id === triggerId);
      if (!t) return;
      editingTriggerId = t.id;
      document.getElementById("trgFormTitle").textContent = "编辑定时任务 / 触发器：" + (t.name || t.id);
      document.getElementById("trgSubmitBtn").textContent = "更新任务";
      document.getElementById("trgFormResetBtn").classList.remove("hidden");
      document.getElementById("trgName").value = t.name || "";
      document.getElementById("trgType").value = t.cron ? "cron" : "webhook";
      document.getElementById("trgCron").value = t.cron || "";
      document.getElementById("trgSecret").value = t.webhookSecret || "";
      document.getElementById("trgPrompt").value = t.promptTemplate || "";
      document.getElementById("trgEnabled").checked = t.enabled !== false;
      const dType = t.delivery?.type || "none";
      document.getElementById("trgDeliveryType").value = dType;
      document.getElementById("trgDeliveryWebhookUrl").value = t.delivery?.webhookUrl || "";
      toggleTriggerFormFields();
      toggleTriggerDeliveryFields();
      if (dType === "dingtalk_group" && t.delivery?.channelId && t.delivery?.groupId) {
        await populateTriggerDeliveryGroups(t.delivery.channelId + "|" + t.delivery.groupId);
      }
    }

    async function loadAgentTriggers() {
      if (!currentAgent) return;
      const el = document.getElementById("detailTriggersList");
      try {
        const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/triggers");
        const list = data.triggers || [];
        agentTriggersCache = list;
        if (!list.length) { el.innerHTML = '<div class="muted">暂无定时任务或 Webhook 触发器</div>'; return; }
        el.innerHTML = list.map((t) => {
          const fireUrl = window.location.origin + "/v1/triggers/" + encodeURIComponent(t.id) + "/fire";
          const isCron = Boolean(t.cron);
          const deliveryLabel = t.delivery?.type === "dingtalk_group"
            ? "推送钉钉群"
            : t.delivery?.type === "webhook"
            ? "推送 Webhook"
            : "仅记录";
          return \`
            <div class="flat-row" style="align-items:flex-start;">
              <div style="flex:1;min-width:0;">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong>\${escapeHtml(t.name || t.id)}</strong>
                  <span class="badge-tag">\${isCron ? "Cron 定时" : "Webhook"}</span>
                  \${t.enabled !== false ? '<span class="badge badge-healthy">启用中</span>' : '<span class="badge badge-stopped">已停用</span>'}
                  <span class="badge-tag">\${escapeHtml(deliveryLabel)}</span>
                  \${t.cron ? '<span class="muted mono">' + escapeHtml(t.cron) + ' (' + escapeHtml(t.timezone || "Asia/Shanghai") + ')</span>' : ''}
                </div>
                <div class="muted" style="margin-top:4px;">\${escapeHtml((t.promptTemplate || "").slice(0, 120))}</div>
                \${!isCron ? '<div class="muted mono" style="margin-top:2px;font-size:11.5px;">POST ' + escapeHtml(fireUrl) + '</div>' : ''}
                \${t.lastFiredAt ? '<div class="muted" style="margin-top:2px;font-size:11.5px;">最近执行：' + fmtDate(t.lastFiredAt) + ' · 状态：' + escapeHtml(t.lastStatus || "-") + (t.lastError ? ' · <span style="color:var(--danger)">' + escapeHtml(t.lastError) + '</span>' : '') + '</div>' : ''}
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap;">
                <button class="sm primary" data-tid="\${escapeHtml(t.id)}" onclick="runAgentTriggerNow(this.dataset.tid)">立即试跑</button>
                <button class="sm" data-tid="\${escapeHtml(t.id)}" data-en="\${t.enabled !== false ? "1" : "0"}" onclick="toggleAgentTriggerEnabled(this.dataset.tid, this.dataset.en !== '1')">\${t.enabled !== false ? "停用" : "启用"}</button>
                <button class="sm" data-tid="\${escapeHtml(t.id)}" onclick="editAgentTrigger(this.dataset.tid)">编辑</button>
                \${!isCron ? '<button class="sm" data-url="' + escapeHtml(fireUrl) + '" onclick="copyText(this.dataset.url)">复制地址</button>' : ''}
                <button class="sm danger" data-tid="\${escapeHtml(t.id)}" onclick="deleteAgentTrigger(this.dataset.tid)">删除</button>
              </div>
            </div>
          \`;
        }).join("");
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function saveAgentTrigger() {
      if (!currentAgent) return;
      const promptTemplate = document.getElementById("trgPrompt").value.trim();
      if (!promptTemplate) return toast("请填写 Prompt 执行指令", true);
      const isCron = document.getElementById("trgType").value === "cron";
      const cron = isCron ? document.getElementById("trgCron").value.trim() : undefined;
      if (isCron && !cron) return toast("定时任务必须填写 Cron 表达式", true);

      const dType = document.getElementById("trgDeliveryType").value;
      let delivery = { type: "none" };
      if (dType === "dingtalk_group") {
        const val = document.getElementById("trgDeliveryGroupSelect").value;
        if (!val || !val.includes("|")) return toast("请选择要推送的目标钉钉群", true);
        const [channelId, groupId] = val.split("|");
        delivery = { type: "dingtalk_group", channelId, groupId };
      } else if (dType === "webhook") {
        const webhookUrl = document.getElementById("trgDeliveryWebhookUrl").value.trim();
        if (!webhookUrl) return toast("请填写推送目标 Webhook URL", true);
        delivery = { type: "webhook", webhookUrl };
      }

      const payload = {
        name: document.getElementById("trgName").value.trim() || undefined,
        cron,
        timezone: "Asia/Shanghai",
        webhookSecret: !isCron ? (document.getElementById("trgSecret").value.trim() || undefined) : undefined,
        promptTemplate,
        delivery,
        enabled: document.getElementById("trgEnabled").checked,
      };
      try {
        if (editingTriggerId) {
          await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/triggers/" + encodeURIComponent(editingTriggerId), {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          toast("定时任务 / 触发器已更新");
        } else {
          await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/triggers", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("定时任务 / 触发器已保存");
        }
        resetAgentTriggerForm();
        await loadAgentTriggers();
      } catch (e) { toast(e.message, true); }
    }

    async function toggleAgentTriggerEnabled(triggerId, nextEnabled) {
      if (!currentAgent) return;
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/triggers/" + encodeURIComponent(triggerId), {
          method: "PUT",
          body: JSON.stringify({ enabled: nextEnabled }),
        });
        toast(nextEnabled ? "已启用任务" : "已停用任务");
        await loadAgentTriggers();
      } catch (e) { toast(e.message, true); }
    }

    async function runAgentTriggerNow(triggerId) {
      if (!currentAgent) return;
      try {
        const run = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/triggers/" + encodeURIComponent(triggerId) + "/run", {
          method: "POST",
          body: JSON.stringify({ mode: "async" }),
        });
        toast("已触发试跑（Run ID: " + run.id + "），完成后将自动投递并记录在「可观测」中");
        setTimeout(() => loadAgentTriggers(), 2000);
      } catch (e) { toast(e.message, true); }
    }

    async function deleteAgentTrigger(id) {
      try {
        await api("/v1/triggers/" + encodeURIComponent(id), { method: "DELETE" });
        toast("已删除触发器");
        if (editingTriggerId === id) resetAgentTriggerForm();
        loadAgentTriggers();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Observability Tab =====
    async function loadAgentObservability() {
      if (!currentAgent) return;
      const el = document.getElementById("detailRunsTable");
      try {
        const data = await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id) + "/runs?limit=50");
        const runs = data.runs || [];
        const total = runs.length;
        const completed = runs.filter((r) => r.status === "completed").length;
        const durations = runs.map((r) => r.metrics?.durationMs).filter((d) => typeof d === "number");
        const avgMs = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
        const totalTokens = runs.reduce((a, r) => a + (r.metrics?.inputTokens || 0), 0);

        document.getElementById("obsTotalRuns").textContent = total;
        document.getElementById("obsSuccessRate").textContent = total ? Math.round((completed / total) * 100) + "%" : "-";
        document.getElementById("obsAvgLatency").textContent = avgMs ? (avgMs / 1000).toFixed(2) + "s" : "-";
        document.getElementById("obsTotalTokens").textContent = totalTokens.toLocaleString();

        if (!runs.length) { el.innerHTML = '<div class="muted">暂无运行记录</div>'; return; }
        el.innerHTML = \`
          <table>
            <thead><tr><th>Run ID</th><th>版本</th><th>状态</th><th>耗时</th><th>工具调用</th><th>Input Tokens</th><th>时间</th></tr></thead>
            <tbody>
              \${runs.map((r) => \`
                <tr>
                  <td class="mono">\${escapeHtml(r.id)}</td>
                  <td class="mono">\${escapeHtml(r.agentVersion || "-")}</td>
                  <td>\${escapeHtml(r.status)}</td>
                  <td>\${r.metrics?.durationMs ? (r.metrics.durationMs / 1000).toFixed(2) + "s" : "-"}</td>
                  <td>\${r.metrics?.toolCalls ?? 0}</td>
                  <td>\${r.metrics?.inputTokens ?? 0}</td>
                  <td class="muted">\${fmtDate(r.createdAt)}</td>
                </tr>
              \`).join("")}
            </tbody>
          </table>
        \`;
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    function renderInlineMd(raw) {
      let s = escapeHtml(raw);
      // Inline code
      s = s.replace(/\`([^\`]+)\`/g, "<code>$1</code>");
      // Links [text](https://...)
      s = s.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)\\s]+)\\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      // Bold & Italic
      s = s.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
      s = s.replace(/\\*([^*]+)\\*/g, "<em>$1</em>");
      return s;
    }

    function renderMarkdown(mdText) {
      const src = String(mdText || "").replace(/\\r\\n/g, "\\n");
      if (!src.trim()) return "";

      // Extract fenced code blocks first so their contents are never parsed as markdown
      const codeBlocks = [];
      const withPlaceholders = src.replace(/\`\`\`([a-zA-Z0-9_-]*)\\n([\\s\\S]*?)\`\`\`/g, (_m, _lang, code) => {
        const idx = codeBlocks.length;
        codeBlocks.push("<pre><code>" + escapeHtml(code.replace(/\\n$/, "")) + "</code></pre>");
        return "@@CODEBLOCK_" + idx + "@@";
      });

      const lines = withPlaceholders.split("\\n");
      const out = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
          i++;
          continue;
        }
        if (/^@@CODEBLOCK_(\\d+)@@$/.test(trimmed)) {
          const idx = Number(trimmed.match(/^@@CODEBLOCK_(\\d+)@@$/)[1]);
          out.push(codeBlocks[idx]);
          i++;
          continue;
        }
        if (/^(-{3,}|\\*{3,}|_{3,})$/.test(trimmed)) {
          out.push("<hr />");
          i++;
          continue;
        }
        const hMatch = trimmed.match(/^(#{1,4})\\s+(.+)$/);
        if (hMatch) {
          const lvl = hMatch[1].length;
          out.push("<h" + lvl + ">" + renderInlineMd(hMatch[2]) + "</h" + lvl + ">");
          i++;
          continue;
        }
        if (trimmed.startsWith("> ")) {
          const qLines = [];
          while (i < lines.length && lines[i].trim().startsWith(">")) {
            qLines.push(lines[i].trim().replace(/^>\\s?/, ""));
            i++;
          }
          out.push("<blockquote>" + qLines.map(renderInlineMd).join("<br />") + "</blockquote>");
          continue;
        }
        // Markdown table
        if (trimmed.includes("|") && i + 1 < lines.length && /^\\|?[\\s:-]+\\|[\\s|:-]+$/.test(lines[i + 1].trim())) {
          const parseRow = (row) => row.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map((c) => c.trim());
          const headers = parseRow(trimmed);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
            rows.push(parseRow(lines[i]));
            i++;
          }
          const thead = "<thead><tr>" + headers.map((h) => "<th>" + renderInlineMd(h) + "</th>").join("") + "</tr></thead>";
          const tbody = "<tbody>" + rows.map((r) => "<tr>" + r.map((c) => "<td>" + renderInlineMd(c) + "</td>").join("") + "</tr>").join("") + "</tbody>";
          out.push("<table>" + thead + tbody + "</table>");
          continue;
        }
        // Unordered list
        if (/^[-*+]\\s+/.test(trimmed)) {
          const items = [];
          while (i < lines.length && /^[-*+]\\s+/.test(lines[i].trim())) {
            items.push("<li>" + renderInlineMd(lines[i].trim().replace(/^[-*+]\\s+/, "")) + "</li>");
            i++;
          }
          out.push("<ul>" + items.join("") + "</ul>");
          continue;
        }
        // Ordered list
        if (/^\\d+\\.\\s+/.test(trimmed)) {
          const items = [];
          while (i < lines.length && /^\\d+\\.\\s+/.test(lines[i].trim())) {
            items.push("<li>" + renderInlineMd(lines[i].trim().replace(/^\\d+\\.\\s+/, "")) + "</li>");
            i++;
          }
          out.push("<ol>" + items.join("") + "</ol>");
          continue;
        }

        // Paragraph
        const pLines = [];
        while (
          i < lines.length &&
          lines[i].trim() !== "" &&
          !/^(#{1,4}\\s|>|[-*+]\\s|\\d+\\.\\s|-{3,}|@@CODEBLOCK_)/.test(lines[i].trim())
        ) {
          pLines.push(lines[i]);
          i++;
        }
        out.push("<p>" + pLines.map(renderInlineMd).join("<br />") + "</p>");
      }

      return out.join("");
    }

    // ===== Debug SSE Chat =====
    function appendDebugMsg(role, text) {
      const box = document.getElementById("debugMessages");
      const div = document.createElement("div");
      div.className = "msg " + role;
      div.textContent = text;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
      return div;
    }

    function resetDebugSession() {
      debugSessionId = "";
      document.getElementById("debugSessionId").textContent = "未创建";
      document.getElementById("debugContextInfo").textContent = "";
      document.getElementById("debugMessages").innerHTML =
        '<div class="msg system">已重置会话，下一条消息将创建新的独立 Session。</div>';
    }

    function setDebugBusy(busy, statusText) {
      debugSending = busy;
      document.getElementById("debugSendBtn").disabled = busy;
      document.getElementById("debugCancelBtn").classList.toggle("hidden", !busy);
      document.getElementById("debugRunStatus").textContent = statusText || (busy ? "运行中" : "空闲");
    }

    function handleDebugKeydown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        sendDebugMessage();
      }
    }

    async function inspectDebugContext() {
      if (!debugSessionId) return toast("请先发送消息建立会话", true);
      try {
        const b = await api("/v1/sessions/" + encodeURIComponent(debugSessionId) + "/context");
        const pct = Math.round((b.utilization || 0) * 100);
        document.getElementById("debugContextInfo").textContent =
          "上下文: " + b.inputTokens + " / " + b.safeInputTokens + " (" + pct + "%)";
      } catch (e) { toast(e.message, true); }
    }

    async function compactDebugSession() {
      if (!debugSessionId) return toast("请先发送消息建立会话", true);
      try {
        const res = await api("/v1/sessions/" + encodeURIComponent(debugSessionId) + "/compact", {
          method: "POST",
          body: JSON.stringify({}),
        });
        appendDebugMsg("system", "上下文压缩：" + res.outcome + "（" + res.beforeTokens + " -> " + res.afterTokens + " tokens）");
        inspectDebugContext();
      } catch (e) { toast(e.message, true); }
    }

    async function cancelDebugRun() {
      if (!debugActiveRunId) return;
      try {
        await api("/v1/runs/" + encodeURIComponent(debugActiveRunId) + "/cancel", { method: "POST" });
        toast("已发送停止信号");
      } catch (e) { toast(e.message, true); }
    }

    async function sendDebugMessage() {
      if (debugSending || !currentAgent) return;
      const inputEl = document.getElementById("debugInput");
      const prompt = inputEl.value.trim();
      if (!prompt) return;

      inputEl.value = "";
      appendDebugMsg("user", prompt);

      // Create a collapsible tool-trace card (hidden until first tool call) + assistant reply bubble below it
      const box = document.getElementById("debugMessages");
      const traceEl = document.createElement("details");
      traceEl.className = "tool-trace hidden";
      const traceSummary = document.createElement("summary");
      const traceList = document.createElement("div");
      traceList.className = "tool-trace-list";
      traceEl.appendChild(traceSummary);
      traceEl.appendChild(traceList);
      box.appendChild(traceEl);

      const assistantDiv = document.createElement("div");
      assistantDiv.className = "msg assistant hidden";
      box.appendChild(assistantDiv);
      box.scrollTop = box.scrollHeight;

      const toolSteps = [];
      function updateTraceSummary(finished) {
        const total = toolSteps.length;
        if (!total) return;
        traceEl.classList.remove("hidden");
        const running = toolSteps.filter((s) => s.status === "running");
        const failed = toolSteps.filter((s) => s.status === "error").length;
        const last = toolSteps[total - 1];
        if (!finished && running.length > 0) {
          traceSummary.innerHTML =
            '<span>⚙ 正在调用工具（已完成 ' + (total - running.length) + '/' + total + '）· <code class="mono">' + escapeHtml(last.name) + '</code></span>' +
            '<span class="muted">展开 ▾</span>';
        } else {
          const icon = failed > 0 ? '<span style="color:var(--warn);">⚠</span>' : '<span style="color:var(--ok);">✓</span>';
          traceSummary.innerHTML =
            '<span>' + icon + ' 共执行 ' + total + ' 次工具调用' + (failed ? '（' + failed + ' 次失败）' : '') + '</span>' +
            '<span class="muted">查看过程 ▾</span>';
        }
      }

      setDebugBusy(true, "执行中...");

      const key = sessionStorage.getItem("ar_api_key") || "";
      const headers = { "content-type": "application/json" };
      if (key) headers["authorization"] = "Bearer " + key;

      try {
        const res = await fetch("/v1/agents/" + encodeURIComponent(currentAgent.id) + "/runs", {
          method: "POST",
          headers,
          body: JSON.stringify({
            sessionId: debugSessionId || undefined,
            mode: "stream",
            input: { prompt },
          }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({}));
          throw new Error(err?.error?.message || (typeof err?.error === "string" ? err.error : "") || ("HTTP " + res.status));
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let accText = "";
        const renderedWidgetIds = new Set();

        const appendWidgetCard = (widget) => {
          if (!widget || !widget.code) return;
          const wid = widget.id || ("wdg_" + renderedWidgetIds.size);
          if (renderedWidgetIds.has(wid)) return;
          renderedWidgetIds.add(wid);

          const wrap = document.createElement("div");
          wrap.style.cssText = "border:1px solid var(--border);border-radius:12px;background:#fff;margin:8px 0;overflow:hidden;box-shadow:0 2px 8px rgba(15,23,42,0.04);";

          const head = document.createElement("div");
          head.style.cssText = "display:flex;justify-content:space-between;align-items:center;padding:8px 12px;background:#f8fafc;border-bottom:1px solid var(--border);font-size:12px;";
          head.innerHTML =
            '<span><strong>📊 ' + escapeHtml(widget.title || "可视化图表") + '</strong> <span class="badge-tag" style="margin-left:6px;">' + escapeHtml(widget.module || "chart") + '</span></span>' +
            '<span class="muted">' + escapeHtml(widget.renderMode || "html") + '</span>';

          const iframe = document.createElement("iframe");
          iframe.setAttribute("sandbox", "allow-scripts");
          iframe.style.cssText = "width:100%;border:none;display:block;min-height:220px;height:360px;background:#fff;";
          const srcDoc =
            '<!doctype html><html><head><meta charset="utf-8"><style>' +
            ':root{--bg:#ffffff;--surface:#f8fafc;--text:#0f172a;--muted:#64748b;--border:#e2e8f0;--accent:#2563eb;--success:#059669;--warn:#d97706;--danger:#dc2626;}' +
            '*{box-sizing:border-box;}body{margin:0;padding:14px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;font-size:13px;line-height:1.5;}' +
            'svg{max-width:100%;height:auto;display:block;margin:0 auto;}' +
            '</style></head><body>' +
            String(widget.code) +
            '<script>function _r(){try{var h=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight);parent.postMessage({type:"ar-widget-height",id:' +
            JSON.stringify(wid) +
            ',height:h},"*");}catch(e){}}window.addEventListener("load",_r);setTimeout(_r,120);setTimeout(_r,500);</' +
            'script></body></html>';
          iframe.dataset.wid = wid;
          iframe.srcdoc = srcDoc;

          wrap.appendChild(head);
          wrap.appendChild(iframe);
          box.appendChild(wrap);
          box.scrollTop = box.scrollHeight;
        };

        if (!window._arWidgetResizeBound) {
          window._arWidgetResizeBound = true;
          window.addEventListener("message", (ev) => {
            if (ev?.data?.type === "ar-widget-height" && ev.data.id) {
              const h = Math.min(900, Math.max(180, Number(ev.data.height) + 16));
              document.querySelectorAll('iframe[data-wid]').forEach((f) => {
                if (f.dataset.wid === ev.data.id) f.style.height = h + "px";
              });
            }
          });
        }

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\\n\\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const dataLine = frame.split("\\n").find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            const evt = JSON.parse(dataLine.slice(5).trim());
            if (evt.runId) debugActiveRunId = evt.runId;
            if (evt.sessionId && !debugSessionId) {
              debugSessionId = evt.sessionId;
              document.getElementById("debugSessionId").textContent = debugSessionId;
            }
            if (evt.type === "message.delta" && evt.data?.delta) {
              accText += evt.data.delta;
              assistantDiv.classList.remove("hidden");
              assistantDiv.innerHTML = renderMarkdown(accText);
              box.scrollTop = box.scrollHeight;
            } else if (evt.type === "tool.start") {
              const name = evt.data?.toolName || "tool";
              const callId = evt.data?.toolCallId || ("t_" + toolSteps.length);
              const row = document.createElement("div");
              row.className = "tool-step";
              row.innerHTML =
                '<span class="tool-step-name">#' + (toolSteps.length + 1) + ' ⏳ ' + escapeHtml(name) + '</span>' +
                '<span class="tool-step-meta">执行中...</span>';
              traceList.appendChild(row);
              toolSteps.push({ id: callId, name, status: "running", startedAt: Date.now(), row });
              updateTraceSummary(false);
              box.scrollTop = box.scrollHeight;
            } else if (evt.type === "tool.end") {
              const callId = evt.data?.toolCallId;
              const step = (callId && toolSteps.find((s) => s.id === callId)) || toolSteps[toolSteps.length - 1];
              if (step) {
                const isErr = evt.data?.status === "error" || Boolean(evt.data?.error);
                step.status = isErr ? "error" : "ok";
                const sec = ((Date.now() - step.startedAt) / 1000).toFixed(1) + "s";
                const idx = toolSteps.indexOf(step) + 1;
                step.row.innerHTML =
                  '<span class="tool-step-name">#' + idx + ' ' + (isErr ? '<span style="color:var(--danger);">✕</span>' : '<span style="color:var(--ok);">✓</span>') + ' ' + escapeHtml(step.name) + '</span>' +
                  '<span class="tool-step-meta">' + sec + '</span>';
                updateTraceSummary(false);
              }
            } else if (evt.type === "widget.created" && evt.data?.widget) {
              appendWidgetCard(evt.data.widget);
            } else if (evt.type === "context.compacting") {
              appendDebugMsg("system", "触发自动上下文压缩...");
            } else if (evt.type === "run.completed") {
              updateTraceSummary(true);
              const finalMd = accText || evt.data?.outputText || "";
              if (finalMd) {
                assistantDiv.classList.remove("hidden");
                assistantDiv.innerHTML = renderMarkdown(finalMd);
              }
              if (Array.isArray(evt.data?.widgets)) {
                evt.data.widgets.forEach((w) => appendWidgetCard(w));
              }
              setDebugBusy(false, "已完成");
              inspectDebugContext();
              box.scrollTop = box.scrollHeight;
            } else if (evt.type === "run.failed") {
              updateTraceSummary(true);
              assistantDiv.classList.remove("hidden");
              assistantDiv.className = "msg error";
              assistantDiv.textContent = "执行失败: " + (evt.data?.error?.message || "未知错误");
              setDebugBusy(false, "失败");
              box.scrollTop = box.scrollHeight;
            } else if (evt.type === "run.cancelled") {
              updateTraceSummary(true);
              appendDebugMsg("system", "运行已取消");
              setDebugBusy(false, "已取消");
            }
          }
        }
        if (debugSending) setDebugBusy(false, "空闲");
      } catch (e) {
        updateTraceSummary(true);
        assistantDiv.classList.remove("hidden");
        assistantDiv.className = "msg error";
        assistantDiv.textContent = "请求失败: " + e.message;
        setDebugBusy(false, "失败");
      }
    }

    // ===== Create / Edit Agent Modal =====
    async function ensureAssetCaches() {
      const sq = spaceQuery();
      const [ms, sk, mc, ct] = await Promise.all([
        api("/v1/models/settings" + (sq ? "?" + sq : "")),
        api("/v1/skills?includeDisabled=false" + (sq ? "&" + sq : "")),
        api("/v1/mcps" + (sq ? "?" + sq : "")),
        api("/v1/admin/tools" + (sq ? "?" + sq : "")),
      ]);
      modelSettingsCache = ms;
      skillsCache = sk.skills || [];
      mcpsCache = mc.mcps || [];
      customToolsCache = (ct.tools || []).filter((t) => t.enabled !== false);
    }

    function addEnvRow(k = "", v = "") {
      const wrap = document.getElementById("agEnvRows");
      const row = document.createElement("div");
      row.className = "env-row";
      row.innerHTML = \`
        <input class="env-k" placeholder="KEY" value="\${escapeHtml(k)}" />
        <input class="env-v" placeholder="VALUE" value="\${escapeHtml(v)}" />
        <button type="button" class="sm danger" onclick="this.parentElement.remove()">删除</button>
      \`;
      wrap.appendChild(row);
    }

    function getProviderModelOptions(prov) {
      if (!modelSettingsCache) return [];
      const effectiveProv = prov || modelSettingsCache.defaultProvider;
      const preset = (modelSettingsCache.presets || []).find((p) => p.provider === effectiveProv);
      const saved = (modelSettingsCache.providers || {})[effectiveProv];
      return Array.from(new Set([
        ...(saved?.models || []),
        saved?.defaultModel,
        effectiveProv === modelSettingsCache.defaultProvider ? modelSettingsCache.defaultModelId : "",
        ...(preset?.models || []),
      ].filter(Boolean)));
    }

    let agModelOptionsCache = [];

    function renderAgModelMenu(filterText) {
      const menu = document.getElementById("agModelMenu");
      const currentVal = document.getElementById("agModelId").value.trim();
      const q = (filterText || "").trim().toLowerCase();
      const filtered = q
        ? agModelOptionsCache.filter((m) => m.toLowerCase().includes(q))
        : agModelOptionsCache;

      if (!filtered.length) {
        menu.innerHTML = '<div class="combo-empty">无匹配模型（可直接回车使用当前输入）</div>';
        return;
      }
      menu.innerHTML = filtered.slice(0, 200).map((m) =>
        '<div class="combo-item' + (m === currentVal ? ' selected' : '') + '" data-model="' + escapeHtml(m) + '" onmousedown="selectAgModel(this.dataset.model)">' +
        '<span class="mono">' + escapeHtml(m) + '</span>' +
        (m === currentVal ? '<span style="color:var(--ok);font-size:11px;">✓</span>' : '') +
        '</div>'
      ).join("");
    }

    function openAgModelMenu(useFilter) {
      const val = document.getElementById("agModelId").value.trim();
      // When focusing/clicking with an existing value that isn't even in this provider's list (or exact match), show ALL options
      const q = useFilter ? val : "";
      renderAgModelMenu(q);
      document.getElementById("agModelMenu").classList.remove("hidden");
    }

    function toggleAgModelMenu(e) {
      e.stopPropagation();
      const menu = document.getElementById("agModelMenu");
      if (menu.classList.contains("hidden")) {
        openAgModelMenu(false);
        document.getElementById("agModelId").focus();
      } else {
        menu.classList.add("hidden");
      }
    }

    function selectAgModel(modelId) {
      document.getElementById("agModelId").value = modelId;
      document.getElementById("agModelMenu").classList.add("hidden");
    }

    document.addEventListener("click", (e) => {
      const wrap = document.getElementById("agModelCombo");
      const menu = document.getElementById("agModelMenu");
      if (wrap && menu && !wrap.contains(e.target)) {
        menu.classList.add("hidden");
      }
    });

    function onAgProviderChange(resetModelValue = false) {
      const prov = document.getElementById("agProvider").value;
      const modelInput = document.getElementById("agModelId");
      const hintEl = document.getElementById("agProviderHint");
      if (!modelSettingsCache) return;

      const effectiveProv = prov || modelSettingsCache.defaultProvider;
      const preset = (modelSettingsCache.presets || []).find((p) => p.provider === effectiveProv);
      const saved = (modelSettingsCache.providers || {})[effectiveProv];
      const options = getProviderModelOptions(prov);
      agModelOptionsCache = options;

      const suggested = saved?.defaultModel ||
        (effectiveProv === modelSettingsCache.defaultProvider ? modelSettingsCache.defaultModelId : "") ||
        preset?.defaultModel ||
        options[0] || "";

      if (resetModelValue || !modelInput.value.trim()) {
        modelInput.value = prov ? suggested : "";
      }
      modelInput.placeholder = suggested ? ("留空默认：" + suggested) : "点击下拉选择或输入模型 ID";

      if (!prov) {
        hintEl.innerHTML = '<span style="color:var(--ok);">✓ 自动继承主平台默认连接 (' + escapeHtml(modelSettingsCache.defaultProvider || "-") + ' / ' + escapeHtml(modelSettingsCache.defaultModelId || "-") + ')</span>';
      } else if (saved?.hasApiKey || (preset && !preset.requiresApiKey)) {
        hintEl.innerHTML = '<span style="color:var(--ok);">✓ 自动复用主平台已配置密钥（可用模型 ' + options.length + ' 个）</span>';
      } else {
        hintEl.innerHTML = '<span style="color:var(--warn);">⚠ 该连接尚未在「模型连接」中配置密钥</span>';
      }
    }

    async function openAgentModal(agentToEdit = null) {
      try {
        await ensureAssetCaches();
      } catch (e) {
        return toast("加载资产失败：" + e.message, true);
      }

      editingAgentId = agentToEdit ? agentToEdit.id : null;
      document.getElementById("agentModalTitle").textContent = editingAgentId ? "编辑 Agent 配置" : "创建 Agent";
      document.getElementById("agentModalSubmitBtn").textContent = editingAgentId ? "保存并发布新版本" : "创建 Agent";
      document.getElementById("agChangeNoteWrap").classList.toggle("hidden", !editingAgentId);

      // Populate providers: configured main connections first, then unconfigured presets
      const presets = modelSettingsCache?.presets || [];
      const savedProviders = modelSettingsCache?.providers || {};
      const defProv = modelSettingsCache?.defaultProvider || "";
      const configuredOpts = [];
      const unconfiguredOpts = [];

      for (const p of presets) {
        const saved = savedProviders[p.provider];
        const isDefault = p.provider === defProv;
        const ready = Boolean(saved?.hasApiKey || !p.requiresApiKey);
        const tag = (isDefault ? " ★默认" : "") + (saved?.hasApiKey ? " ✓已配Key" : (!p.requiresApiKey ? " 本地" : ""));
        const optHtml = '<option value="' + escapeHtml(p.provider) + '">' + escapeHtml(p.label) + ' (' + escapeHtml(p.provider) + ')' + tag + '</option>';
        if (ready || isDefault) configuredOpts.push(optHtml);
        else unconfiguredOpts.push(optHtml);
      }
      for (const k of Object.keys(savedProviders)) {
        if (presets.some((p) => p.provider === k)) continue;
        const isDefault = k === defProv;
        const saved = savedProviders[k];
        const tag = (isDefault ? " ★默认" : "") + (saved?.hasApiKey ? " ✓已配Key" : "");
        configuredOpts.push('<option value="' + escapeHtml(k) + '">自定义连接: ' + escapeHtml(k) + tag + '</option>');
      }

      const provSel = document.getElementById("agProvider");
      provSel.innerHTML =
        '<option value="">跟随平台默认 (' + escapeHtml(defProv || "未设置") + ')</option>' +
        (configuredOpts.length ? '<optgroup label="主平台已配置连接">' + configuredOpts.join("") + '</optgroup>' : '') +
        (unconfiguredOpts.length ? '<optgroup label="其他内置厂商">' + unconfiguredOpts.join("") + '</optgroup>' : '');

      const cfg = agentToEdit?.config || {};
      const res = cfg.resources || {};

      document.getElementById("agName").value = agentToEdit?.name || "";
      document.getElementById("agStatus").value = agentToEdit?.status || "healthy";
      document.getElementById("agDesc").value = agentToEdit?.description || "";
      provSel.value = cfg.modelProvider || "";
      document.getElementById("agModelId").value = cfg.modelId || "";
      onAgProviderChange(false);
      document.getElementById("agThinking").value = cfg.thinkingLevel || "medium";
      document.getElementById("agSystemPrompt").value = cfg.systemPrompt || "";
      document.getElementById("agCpu").value = res.cpu || "1核";
      document.getElementById("agMemoryMb").value = String(res.memoryMb || 2048);
      document.getElementById("agMaxSessions").value = String(res.maxConcurrentSessions || 5);
      document.getElementById("agSessionTtl").value = String(res.sessionTtlSec || 3600);
      document.getElementById("agNetworkPolicy").value = res.networkPolicy || "none";
      document.getElementById("agSandboxEnabled").checked = Boolean(res.sandboxEnabled);
      const cp = cfg.contextPolicy || {};
      document.getElementById("agAutoCompact").checked = cp.autoCompact !== false;
      document.getElementById("agCompactThreshold").value = String(cp.preTurnCompactThreshold ?? 0.3);
      document.getElementById("agCompactMaxTokens").value = String(cp.preTurnCompactMaxTokens ?? 64000);
      document.getElementById("agMaxToolResultChars").value = String(cp.maxToolResultChars ?? 16000);
      document.getElementById("agChangeNote").value = "";

      const selectedSkills = new Set(cfg.skillNames || []);
      const visibleInstalledSkills = skillsCache.filter((s) => !s.ownerAgentId || (editingAgentId && s.ownerAgentId === editingAgentId));
      document.getElementById("agSkillsPicker").innerHTML = visibleInstalledSkills.length
        ? visibleInstalledSkills.map((s) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(s.name) + '" ' + (selectedSkills.has(s.name) ? "checked" : "") + ' /> ' + escapeHtml(s.name) + '</label>').join("")
        : '<span class="muted">暂无可用 Skill，请先在「Skill 管理」中安装</span>';

      const BUILTIN_TOOL_CATALOG = [
        { id: "web_search", label: "web_search (联网搜索)" },
        { id: "web_fetch", label: "web_fetch (网页抓取)" },
        { id: "memory_write", label: "memory_write (写长期记忆)" },
        { id: "memory_recall", label: "memory_recall (查长期记忆)" },
        { id: "consult_agent", label: "consult_agent (协同其他Agent)" },
        { id: "subagent", label: "subagent (派生子Agent)" },
        { id: "http_request", label: "http_request (HTTP请求)" },
        { id: "read_skill", label: "read_skill (读取Skill)" },
        { id: "dispatch_webhook", label: "dispatch_webhook (触发Webhook)" },
        { id: "show_widget", label: "show_widget (可视化图表/架构图 · 按需勾选)", optIn: true },
      ];
      const defaultBuiltins = BUILTIN_TOOL_CATALOG.filter((b) => !b.optIn).map((b) => b.id);
      const selectedBuiltins = new Set(cfg.builtinTools && cfg.builtinTools.length ? cfg.builtinTools : defaultBuiltins);
      document.getElementById("agBuiltinsPicker").innerHTML = BUILTIN_TOOL_CATALOG
        .map((b) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(b.id) + '" ' + (selectedBuiltins.has(b.id) ? "checked" : "") + ' /> ' + escapeHtml(b.label) + '</label>')
        .join("");

      const selectedTools = new Set(cfg.customToolIds || []);
      document.getElementById("agToolsPicker").innerHTML = customToolsCache.length
        ? customToolsCache.map((t) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(t.id) + '" ' + (selectedTools.has(t.id) ? "checked" : "") + ' /> ' + escapeHtml(t.name) + ' <span class="muted">(' + escapeHtml(t.kind) + ')</span></label>').join("")
        : '<span class="muted">暂无自定义工具，可在「工具管理」中在线创建</span>';

      const selectedMcps = new Set(cfg.mcpServerIds || []);
      document.getElementById("agMcpsPicker").innerHTML = mcpsCache.length
        ? mcpsCache.map((m) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(m.id) + '" ' + (selectedMcps.has(m.id) ? "checked" : "") + ' /> ' + escapeHtml(m.id) + '</label>').join("")
        : '<span class="muted">暂无已注册 MCP，请先在「工具管理」中配置</span>';

      const envWrap = document.getElementById("agEnvRows");
      envWrap.innerHTML = "";
      const existingEnvKeys = cfg.envVarKeys || [];
      if (existingEnvKeys.length) {
        existingEnvKeys.forEach((k) => addEnvRow(k, cfg.envVars?.[k] || "••••••"));
      }

      document.getElementById("agentModalBackdrop").classList.remove("hidden");
    }

    function closeAgentModal() {
      document.getElementById("agentModalBackdrop").classList.add("hidden");
    }

    async function submitAgentModal() {
      const name = document.getElementById("agName").value.trim();
      if (!name) return toast("请填写 Agent 名称", true);

      const skillNames = Array.from(document.querySelectorAll("#agSkillsPicker input:checked")).map((i) => i.value);
      const builtinTools = Array.from(document.querySelectorAll("#agBuiltinsPicker input:checked")).map((i) => i.value);
      const customToolIds = Array.from(document.querySelectorAll("#agToolsPicker input:checked")).map((i) => i.value);
      const mcpServerIds = Array.from(document.querySelectorAll("#agMcpsPicker input:checked")).map((i) => i.value);

      const envVars = {};
      const currentEnvKeys = new Set();
      document.querySelectorAll("#agEnvRows .env-row").forEach((row) => {
        const k = row.querySelector(".env-k").value.trim();
        const v = row.querySelector(".env-v").value;
        if (k) {
          envVars[k] = v;
          currentEnvKeys.add(k);
        }
      });

      const payload = {
        spaceId: currentSpaceId,
        name,
        description: document.getElementById("agDesc").value.trim(),
        status: document.getElementById("agStatus").value,
        modelProvider: document.getElementById("agProvider").value || undefined,
        modelId: document.getElementById("agModelId").value.trim() || undefined,
        thinkingLevel: document.getElementById("agThinking").value,
        systemPrompt: document.getElementById("agSystemPrompt").value,
        skillNames,
        builtinTools,
        customToolIds,
        mcpServerIds,
        envVars,
        resources: {
          cpu: document.getElementById("agCpu").value,
          memoryMb: Number(document.getElementById("agMemoryMb").value) || 2048,
          maxConcurrentSessions: Number(document.getElementById("agMaxSessions").value) || 5,
          sessionTtlSec: Number(document.getElementById("agSessionTtl").value) || 3600,
          sandboxEnabled: document.getElementById("agSandboxEnabled").checked,
          networkPolicy: document.getElementById("agNetworkPolicy").value,
        },
        contextPolicy: {
          autoCompact: document.getElementById("agAutoCompact").checked,
          preTurnCompactThreshold: Number(document.getElementById("agCompactThreshold").value) || 0.3,
          preTurnCompactMaxTokens: Number(document.getElementById("agCompactMaxTokens").value) || 64000,
          maxToolResultChars: Number(document.getElementById("agMaxToolResultChars").value) || 16000,
        },
      };

      try {
        if (editingAgentId) {
          const prevKeys = currentAgent?.config?.envVarKeys || [];
          payload.clearEnvVarKeys = prevKeys.filter((k) => !currentEnvKeys.has(k));
          payload.changeNote = document.getElementById("agChangeNote").value.trim() || "Updated configuration";
          payload.publishNewVersion = true;
          currentAgent = await api("/v1/admin/agents/" + encodeURIComponent(editingAgentId), {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          closeAgentModal();
          renderAgentDetailHeader();
          renderAgentOverview();
          loadAgentVersionsDropdown();
          toast("Agent 已更新并发布新版本 " + currentAgent.activeVersion);
        } else {
          const created = await api("/v1/admin/agents", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          closeAgentModal();
          toast("Agent " + created.agent.name + " 创建成功");
          await openAgentDetail(created.agent.id, "api");
          document.getElementById("newApiKeyValue").textContent = created.apiKey;
          document.getElementById("newApiKeyBanner").classList.remove("hidden");
          renderApiSnippet(currentApiSnippetLang);
        }
      } catch (e) { toast(e.message, true); }
    }

    async function deleteCurrentAgent() {
      if (!currentAgent) return;
      if (!confirm("确定永久删除 Agent「" + currentAgent.name + "」？")) return;
      try {
        await api("/v1/admin/agents/" + encodeURIComponent(currentAgent.id), { method: "DELETE" });
        currentAgent = null;
        toast("Agent 已删除");
        navigate("agents");
      } catch (e) { toast(e.message, true); }
    }

    // ===== Global Sessions =====
    async function loadGlobalSessions() {
      const el = document.getElementById("globalSessionsTable");
      try {
        const data = await api("/v1/sessions?spaceId=" + encodeURIComponent(currentSpaceId) + "&limit=100");
        const list = data.sessions || [];
        if (!list.length) { el.innerHTML = '<div class="muted">当前空间暂无会话</div>'; return; }
        el.innerHTML = \`
          <table>
            <thead><tr><th>Session ID</th><th>所属 Agent</th><th>版本</th><th>运行次数</th><th>Input Tokens</th><th>更新时间</th><th>操作</th></tr></thead>
            <tbody>
              \${list.map((s) => \`
                <tr>
                  <td class="mono">\${escapeHtml(s.id)}</td>
                  <td class="mono">\${escapeHtml(s.agentId || "独立会话")}</td>
                  <td class="mono">\${escapeHtml(s.agentVersion || "-")}</td>
                  <td>\${s.stats?.runCount ?? 0}</td>
                  <td>\${s.stats?.totalInputTokens ?? 0}</td>
                  <td class="muted">\${fmtDate(s.updatedAt)}</td>
                  <td><button class="sm danger" onclick="deleteSessionById('\${escapeHtml(s.id)}', false)">删除</button></td>
                </tr>
              \`).join("")}
            </tbody>
          </table>
        \`;
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    // ===== Asset Registry: Models =====
    let customFetchedModels = [];

    async function loadModels() {
      const container = document.getElementById("presetsContainer");
      const customListEl = document.getElementById("customProvidersList");
      try {
        const sq = spaceQuery();
        const data = await api("/v1/models/settings" + (sq ? "?" + sq : ""));
        modelSettingsCache = data;
        document.getElementById("currentDefaultLabel").textContent =
          (data.defaultProvider || "-") + " / " + (data.defaultModelId || "-");

        const presets = data.presets || [];
        const savedMap = data.providers || {};
        container.innerHTML = presets.map((p) => {
          const saved = savedMap[p.provider] || {};
          const isDefault = data.defaultProvider === p.provider;
          const activeModel = saved.defaultModel || (isDefault ? data.defaultModelId : p.defaultModel);
          const modelOptions = Array.from(new Set([...(saved.models || []), activeModel, ...p.models].filter(Boolean)));
          const statusParts = [];
          if (isDefault) statusParts.push('<span style="color:var(--accent);font-weight:600;">当前默认</span>');
          if (!p.requiresApiKey) statusParts.push('<span style="color:var(--ok);">无需密钥</span>');
          else if (saved.hasApiKey) statusParts.push('<span style="color:var(--ok);">已配置密钥</span>');
          else statusParts.push('<span>未配置密钥</span>');
          if (saved.models?.length) statusParts.push('<span>已拉取 ' + saved.models.length + ' 个模型</span>');

          return \`
            <div class="preset-row">
              <div>
                <strong>\${escapeHtml(p.label)}</strong>
                <div class="muted">\${statusParts.join(" · ")} · \${Math.round(p.contextWindow / 1000)}k</div>
              </div>
              <div>
                <input id="preset-model-\${escapeHtml(p.provider)}" list="preset-dl-\${escapeHtml(p.provider)}" value="\${escapeHtml(activeModel || "")}" placeholder="选择或输入模型 ID" style="width:100%;" />
                <datalist id="preset-dl-\${escapeHtml(p.provider)}">
                  \${modelOptions.map((m) => '<option value="' + escapeHtml(m) + '"></option>').join("")}
                </datalist>
              </div>
              <input id="preset-key-\${escapeHtml(p.provider)}" type="password" placeholder="\${!p.requiresApiKey ? "无需 API Key" : (saved.hasApiKey ? "已保存（留空不变）" : "粘贴 API Key")}" \${!p.requiresApiKey ? "disabled" : ""} />
              <div style="display:flex;gap:6px;">
                <button class="sm" id="preset-fetch-\${escapeHtml(p.provider)}" onclick="fetchPresetModels('\${escapeHtml(p.provider)}')">↻ 拉取模型</button>
                <button class="sm primary" onclick="savePreset('\${escapeHtml(p.provider)}', true)">设为默认</button>
                <button class="sm" onclick="savePreset('\${escapeHtml(p.provider)}', false)">保存</button>
              </div>
            </div>
          \`;
        }).join("");

        // Render saved custom providers
        const customEntries = Object.entries(savedMap).filter(([k]) => !presets.some((p) => p.provider === k));
        if (customEntries.length) {
          customListEl.innerHTML = '<div style="font-size:12.5px;font-weight:600;color:var(--muted);margin-bottom:6px;">已保存的自定义模型连接</div>' +
            customEntries.map(([k, s]) => \`
              <div class="flat-row">
                <div>
                  <strong>\${escapeHtml(k)}</strong>
                  \${scopeBadgeHtml(s.spaceId)}
                  \${data.defaultProvider === k ? '<span class="badge badge-healthy" style="margin-left:6px;">当前默认</span>' : ''}
                  <div class="muted">\${escapeHtml(s.baseUrl || "-")} · 默认模型：\${escapeHtml(s.defaultModel || "-")} · 已同步 \${(s.models || []).length} 个模型</div>
                </div>
                <div style="display:flex;gap:6px;">
                  <button class="sm" onclick="fetchSavedCustomModels('\${escapeHtml(k)}')">↻ 拉取模型</button>
                  <button class="sm" onclick="fillCustomProvider('\${escapeHtml(k)}')">编辑</button>
                </div>
              </div>
            \`).join("");
        } else {
          customListEl.innerHTML = "";
        }
      } catch (e) { container.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function fetchPresetModels(provider) {
      const btn = document.getElementById("preset-fetch-" + provider);
      const preset = (modelSettingsCache?.presets || []).find((p) => p.provider === provider);
      const keyInput = document.getElementById("preset-key-" + provider);
      const apiKey = keyInput ? keyInput.value.trim() : "";
      if (btn) { btn.disabled = true; btn.textContent = "拉取中..."; }
      try {
        const res = await api("/v1/models/catalog", {
          method: "POST",
          body: JSON.stringify({
            provider,
            baseUrl: preset?.baseUrl,
            apiKey: apiKey || undefined,
            persist: true,
          }),
        });
        toast("已从 " + provider + " 拉取 " + (res.models?.length || 0) + " 个可用模型");
        await loadModels();
      } catch (e) {
        toast(e.message, true);
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = "↻ 拉取模型"; }
      }
    }

    async function fetchCustomProviderModels() {
      const provider = document.getElementById("provKey").value.trim() || "openai-compatible";
      const baseUrl = document.getElementById("provBaseUrl").value.trim();
      const apiKey = document.getElementById("provApiKey").value.trim();
      if (!baseUrl) return toast("请先填写 Base URL", true);
      const statusEl = document.getElementById("customCatalogStatus");
      statusEl.textContent = "正在从 " + baseUrl + " 拉取模型列表...";
      try {
        const res = await api("/v1/models/catalog", {
          method: "POST",
          body: JSON.stringify({ provider, baseUrl, apiKey: apiKey || undefined, persist: false }),
        });
        customFetchedModels = (res.models || []).map((m) => m.id);
        document.getElementById("customModelsDatalist").innerHTML =
          customFetchedModels.map((m) => '<option value="' + escapeHtml(m) + '"></option>').join("");
        if (!document.getElementById("provModel").value.trim() && customFetchedModels[0]) {
          document.getElementById("provModel").value = customFetchedModels[0];
        }
        statusEl.innerHTML = '<span style="color:var(--ok);">✓ 已拉取 ' + customFetchedModels.length + ' 个模型，请在上方「模型 ID」下拉选择或直接输入</span>';
        toast("成功拉取 " + customFetchedModels.length + " 个模型");
      } catch (e) {
        statusEl.innerHTML = '<span style="color:var(--danger);">拉取失败：' + escapeHtml(e.message) + '</span>';
        toast(e.message, true);
      }
    }

    async function fetchSavedCustomModels(key) {
      try {
        const res = await api("/v1/models/catalog", {
          method: "POST",
          body: JSON.stringify({ provider: key, persist: true }),
        });
        toast("已为 " + key + " 拉取并同步 " + (res.models?.length || 0) + " 个模型");
        await loadModels();
      } catch (e) { toast(e.message, true); }
    }

    function fillCustomProvider(key) {
      const s = modelSettingsCache?.providers?.[key];
      if (!s) return;
      document.getElementById("provKey").value = key;
      document.getElementById("provBaseUrl").value = s.baseUrl || "";
      document.getElementById("provModel").value = s.defaultModel || "";
      document.getElementById("provCtx").value = s.contextWindow || "";
      document.getElementById("provMaxOut").value = s.maxOutputTokens || "";
      customFetchedModels = s.models || [];
      document.getElementById("customModelsDatalist").innerHTML =
        customFetchedModels.map((m) => '<option value="' + escapeHtml(m) + '"></option>').join("");
    }

    async function savePreset(provider, makeDefault) {
      const preset = (modelSettingsCache?.presets || []).find((p) => p.provider === provider);
      const saved = modelSettingsCache?.providers?.[provider];
      const modelId = document.getElementById("preset-model-" + provider)?.value.trim() || preset?.defaultModel || "";
      const keyInput = document.getElementById("preset-key-" + provider);
      const apiKey = keyInput ? keyInput.value.trim() : "";
      const mergedModels = Array.from(new Set([...(saved?.models || []), modelId].filter(Boolean)));
      try {
        await api("/v1/models/settings", {
          method: "PUT",
          body: JSON.stringify({
            providers: {
              [provider]: {
                provider,
                defaultModel: modelId,
                models: mergedModels,
                baseUrl: preset?.baseUrl,
                contextWindow: preset?.contextWindow,
                maxOutputTokens: preset?.maxOutputTokens,
                ...(apiKey ? { apiKey } : {}),
              },
            },
            ...(makeDefault ? { defaultProvider: provider, defaultModelId: modelId } : {}),
          }),
        });
        if (keyInput) keyInput.value = "";
        toast(makeDefault ? (provider + " / " + modelId + " 已设为默认") : (provider + " 已保存"));
        loadModels();
      } catch (e) { toast(e.message, true); }
    }

    async function saveCustomProvider(makeDefault) {
      const key = document.getElementById("provKey").value.trim() || "openai-compatible";
      const modelId = document.getElementById("provModel").value.trim();
      const baseUrl = document.getElementById("provBaseUrl").value.trim();
      const apiKey = document.getElementById("provApiKey").value.trim();
      if (!modelId || !baseUrl) return toast("请填写模型 ID 和 Base URL", true);
      const prevModels = modelSettingsCache?.providers?.[key]?.models || [];
      const mergedModels = Array.from(new Set([...customFetchedModels, ...prevModels, modelId].filter(Boolean)));
      const provSpaceId = document.getElementById("provScope").value === "global" ? undefined : currentSpaceId;
      try {
        await api("/v1/models/settings", {
          method: "PUT",
          body: JSON.stringify({
            providers: {
              [key]: {
                provider: key,
                spaceId: provSpaceId,
                defaultModel: modelId,
                models: mergedModels,
                baseUrl,
                ...(apiKey ? { apiKey } : {}),
                contextWindow: Number(document.getElementById("provCtx").value) || undefined,
                maxOutputTokens: Number(document.getElementById("provMaxOut").value) || undefined,
              },
            },
            ...(makeDefault ? { defaultProvider: key, defaultModelId: modelId } : {}),
          }),
        });
        document.getElementById("provApiKey").value = "";
        toast("自定义模型连接已保存");
        loadModels();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Online Custom Tools =====
    let editingCustomToolId = null;

    function switchToolsSubtab(tab) {
      const isCustom = tab === "custom";
      document.getElementById("toolsSubtab-custom").classList.toggle("hidden", !isCustom);
      document.getElementById("toolsSubtab-mcp").classList.toggle("hidden", isCustom);
      document.getElementById("toolsTabCustomBtn").classList.toggle("primary", isCustom);
      document.getElementById("toolsTabMcpBtn").classList.toggle("primary", !isCustom);
      if (isCustom) loadCustomTools();
      else loadMcps();
    }

    function toggleCustomToolKindFields() {
      const isScript = document.getElementById("ctKind").value === "script";
      document.getElementById("ctHttpPanel").classList.toggle("hidden", isScript);
      document.getElementById("ctScriptPanel").classList.toggle("hidden", !isScript);
    }

    function addCustomToolParamRow(p = {}) {
      const wrap = document.getElementById("ctParamsRows");
      const row = document.createElement("div");
      row.className = "ct-param-row";
      row.style.cssText = "display:grid;grid-template-columns:1fr 110px 70px 1.6fr auto;gap:6px;margin-bottom:6px;align-items:center;";
      const t = p.type || "string";
      row.innerHTML = \`
        <input class="ctp-name" placeholder="参数名 (如 orderId)" value="\${escapeHtml(p.name || "")}" />
        <select class="ctp-type">
          <option value="string" \${t === "string" ? "selected" : ""}>string</option>
          <option value="number" \${t === "number" ? "selected" : ""}>number</option>
          <option value="boolean" \${t === "boolean" ? "selected" : ""}>boolean</option>
          <option value="object" \${t === "object" ? "selected" : ""}>object</option>
          <option value="array" \${t === "array" ? "selected" : ""}>array</option>
        </select>
        <label class="check-item" style="justify-content:center;padding:5px;"><input class="ctp-req" type="checkbox" \${p.required ? "checked" : ""} /> 必填</label>
        <input class="ctp-desc" placeholder="参数说明（给模型看）" value="\${escapeHtml(p.description || "")}" />
        <button type="button" class="sm danger" onclick="this.parentElement.remove()">删</button>
      \`;
      wrap.appendChild(row);
    }

    function resetCustomToolForm() {
      editingCustomToolId = null;
      document.getElementById("customToolFormTitle").textContent = "在线创建自定义工具 (Tool)";
      document.getElementById("ctSubmitBtn").textContent = "保存工具";
      document.getElementById("customToolResetBtn").classList.add("hidden");
      document.getElementById("ctName").value = "";
      document.getElementById("ctDesc").value = "";
      document.getElementById("ctKind").value = "http";
      document.getElementById("ctTimeout").value = "15000";
      document.getElementById("ctHttpMethod").value = "GET";
      document.getElementById("ctHttpUrl").value = "";
      document.getElementById("ctHttpHeaders").value = "";
      document.getElementById("ctHttpBody").value = "";
      document.getElementById("ctScriptCode").value = "";
      document.getElementById("ctParamsRows").innerHTML = "";
      document.getElementById("ctEnabled").checked = true;
      toggleCustomToolKindFields();
    }

    function editCustomToolItem(toolId) {
      const t = customToolsCache.find((item) => item.id === toolId);
      if (!t) return;
      editingCustomToolId = t.id;
      document.getElementById("customToolFormTitle").textContent = "编辑自定义工具：" + t.name;
      document.getElementById("ctSubmitBtn").textContent = "更新工具";
      document.getElementById("customToolResetBtn").classList.remove("hidden");
      document.getElementById("ctName").value = t.name || "";
      document.getElementById("ctDesc").value = t.description || "";
      document.getElementById("ctKind").value = t.kind || "http";
      document.getElementById("ctTimeout").value = String(t.timeoutMs || 15000);
      document.getElementById("ctScope").value = t.spaceId ? "space" : "global";
      document.getElementById("ctEnabled").checked = t.enabled !== false;
      document.getElementById("ctParamsRows").innerHTML = "";
      (t.parameters || []).forEach((p) => addCustomToolParamRow(p));
      if (t.http) {
        document.getElementById("ctHttpMethod").value = t.http.method || "GET";
        document.getElementById("ctHttpUrl").value = t.http.url || "";
        document.getElementById("ctHttpBody").value = t.http.bodyTemplate || "";
        document.getElementById("ctHttpHeaders").value = "";
      }
      if (t.script) {
        document.getElementById("ctScriptCode").value = t.script.code || "";
      }
      toggleCustomToolKindFields();
      document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
    }

    async function saveCustomToolForm() {
      const name = document.getElementById("ctName").value.trim();
      const description = document.getElementById("ctDesc").value.trim();
      const kind = document.getElementById("ctKind").value;
      if (!name) return toast("请填写工具名称", true);

      const parameters = [];
      document.querySelectorAll("#ctParamsRows .ct-param-row").forEach((row) => {
        const pn = row.querySelector(".ctp-name").value.trim();
        if (!pn) return;
        parameters.push({
          name: pn,
          type: row.querySelector(".ctp-type").value,
          required: row.querySelector(".ctp-req").checked,
          description: row.querySelector(".ctp-desc").value.trim() || undefined,
        });
      });

      let headers;
      const rawHeaders = document.getElementById("ctHttpHeaders").value.trim();
      if (rawHeaders) {
        try { headers = JSON.parse(rawHeaders); } catch { return toast("Headers 不是合法 JSON", true); }
      }

      const payload = {
        spaceId: document.getElementById("ctScope").value === "global" ? "" : currentSpaceId,
        name,
        description,
        kind,
        enabled: document.getElementById("ctEnabled").checked,
        parameters,
        timeoutMs: Number(document.getElementById("ctTimeout").value) || 15000,
        ...(kind === "http"
          ? {
              http: {
                method: document.getElementById("ctHttpMethod").value,
                url: document.getElementById("ctHttpUrl").value.trim(),
                ...(headers ? { headers } : {}),
                bodyTemplate: document.getElementById("ctHttpBody").value.trim() || undefined,
              },
            }
          : {
              script: {
                runtime: "javascript",
                code: document.getElementById("ctScriptCode").value,
              },
            }),
      };

      try {
        if (editingCustomToolId) {
          await api("/v1/admin/tools/" + encodeURIComponent(editingCustomToolId), {
            method: "PUT",
            body: JSON.stringify(payload),
          });
          toast("自定义工具 " + name + " 已更新");
        } else {
          await api("/v1/admin/tools", {
            method: "POST",
            body: JSON.stringify(payload),
          });
          toast("自定义工具 " + name + " 创建成功");
        }
        resetCustomToolForm();
        await loadCustomTools();
      } catch (e) { toast(e.message, true); }
    }

    async function loadCustomTools() {
      const el = document.getElementById("customToolsList");
      if (!el) return;
      try {
        const sq = spaceQuery();
        const data = await api("/v1/admin/tools" + (sq ? "?" + sq : ""));
        customToolsCache = data.tools || [];
        if (!customToolsCache.length) {
          el.innerHTML = '<div class="muted">当前空间暂无自定义工具，可在上方在线创建 HTTP API 或 JS 脚本工具。</div>';
          return;
        }
        el.innerHTML = customToolsCache.map((t) => \`
          <div class="flat-row" style="align-items:flex-start;">
            <div style="flex:1;min-width:0;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong class="mono">\${escapeHtml(t.name)}</strong>
                <span class="badge-tag">\${t.kind === "script" ? "JS 脚本" : ("HTTP " + escapeHtml(t.http?.method || "GET"))}</span>
                \${scopeBadgeHtml(t.spaceId)}
                \${t.enabled === false ? '<span class="badge badge-stopped">已禁用</span>' : '<span class="badge badge-healthy">已启用</span>'}
              </div>
              <div class="muted" style="margin-top:4px;">\${escapeHtml(t.description || "无描述")}</div>
              <div class="muted mono" style="margin-top:2px;font-size:12px;">
                \${t.kind === "http" ? escapeHtml(t.http?.url || "") : "JavaScript VM Sandbox"} · 参数 \${(t.parameters || []).length} 个
              </div>
              <div id="ct-test-out-\${escapeHtml(t.id)}" class="muted" style="margin-top:4px;white-space:pre-wrap;word-break:break-all;"></div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button class="sm" data-tid="\${escapeHtml(t.id)}" onclick="testCustomToolItem(this.dataset.tid)">测试运行</button>
              <button class="sm" data-tid="\${escapeHtml(t.id)}" onclick="editCustomToolItem(this.dataset.tid)">编辑</button>
              <button class="sm danger" data-tid="\${escapeHtml(t.id)}" onclick="deleteCustomToolItem(this.dataset.tid)">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) { el.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function testCustomToolItem(toolId) {
      const t = customToolsCache.find((item) => item.id === toolId);
      const sample = {};
      (t?.parameters || []).forEach((p) => {
        sample[p.name] = p.type === "number" ? 1 : p.type === "boolean" ? true : "";
      });
      const raw = prompt("请输入测试参数 (JSON 对象)：", JSON.stringify(sample));
      if (raw === null) return;
      let params;
      try { params = raw.trim() ? JSON.parse(raw) : {}; } catch { return toast("测试参数不是合法 JSON", true); }
      const outEl = document.getElementById("ct-test-out-" + toolId);
      if (outEl) outEl.textContent = "测试执行中...";
      try {
        const res = await api("/v1/admin/tools/" + encodeURIComponent(toolId) + "/test", {
          method: "POST",
          body: JSON.stringify({ params }),
        });
        if (res.ok) {
          if (outEl) outEl.innerHTML = '<span style="color:var(--ok);">✓ 测试通过 (' + res.durationMs + 'ms)：</span>' + escapeHtml(String(res.output || "").slice(0, 400));
          toast("工具测试成功 (" + res.durationMs + "ms)");
        } else {
          if (outEl) outEl.innerHTML = '<span style="color:var(--danger);">✕ 执行失败 (' + res.durationMs + 'ms)：</span>' + escapeHtml(res.error || "未知错误");
          toast("工具测试失败", true);
        }
      } catch (e) {
        if (outEl) outEl.innerHTML = '<span style="color:var(--danger);">✕ 请求失败：</span>' + escapeHtml(e.message);
      }
    }

    async function deleteCustomToolItem(toolId) {
      if (!confirm("确定删除该自定义工具？")) return;
      try {
        await api("/v1/admin/tools/" + encodeURIComponent(toolId), { method: "DELETE" });
        toast("自定义工具已删除");
        await loadCustomTools();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Asset Registry: MCPs =====
    function switchMcpMode(mode) {
      const isJson = mode === "json";
      document.getElementById("mcpFormPanel").classList.toggle("hidden", isJson);
      document.getElementById("mcpJsonPanel").classList.toggle("hidden", !isJson);
      document.getElementById("mcpModeFormBtn").classList.toggle("primary", !isJson);
      document.getElementById("mcpModeJsonBtn").classList.toggle("primary", isJson);
    }

    function insertMcpJsonExample() {
      const example = {
        mcpServers: {
          "my-http-mcp": {
            transport: "http",
            url: "https://mcp.example.com/mcp",
            headers: { Authorization: "Bearer your-token" },
            exposure: "immediate",
            description: "Streamable HTTP MCP 示例",
          },
          "my-sse-mcp": {
            transport: "sse",
            url: "https://mcp.example.com/sse",
            description: "SSE MCP 示例",
          },
        },
      };
      document.getElementById("mcpJsonInput").value = JSON.stringify(example, null, 2);
    }

    function formatMcpJson() {
      const el = document.getElementById("mcpJsonInput");
      const raw = el.value.trim();
      if (!raw) return;
      try {
        el.value = JSON.stringify(JSON.parse(raw), null, 2);
        toast("JSON 已格式化");
      } catch (e) {
        toast("JSON 语法错误：" + e.message, true);
      }
    }

    function normalizeMcpEntry(id, raw) {
      if (!raw || typeof raw !== "object") {
        throw new Error("MCP 配置项无效：" + id);
      }
      const url = raw.url || raw.serverUrl || raw.baseUrl || undefined;
      const command = raw.command || undefined;
      const rawType = String(raw.transport || raw.type || "").trim().toLowerCase();
      let transport = "http";
      if (rawType === "stdio" || (!rawType && command)) {
        transport = "stdio";
      } else if (rawType === "sse" || (!rawType && typeof url === "string" && url.toLowerCase().split("?")[0].endsWith("/sse"))) {
        transport = "sse";
      } else {
        transport = "http";
      }
      return {
        id: String(id || raw.id || raw.name || "").trim(),
        transport,
        url: transport !== "stdio" ? url : undefined,
        command: transport === "stdio" ? command : undefined,
        args: transport === "stdio" && Array.isArray(raw.args) ? raw.args.map(String) : undefined,
        env: raw.env && typeof raw.env === "object" ? raw.env : undefined,
        headers: raw.headers && typeof raw.headers === "object" ? raw.headers : undefined,
        timeoutMs: typeof raw.timeoutMs === "number" ? raw.timeoutMs : undefined,
        enabled: raw.enabled !== false,
        exposure: raw.exposure === "deferred" ? "deferred" : "immediate",
        description: typeof raw.description === "string" ? raw.description : undefined,
      };
    }

    function parseMcpJsonPayload(parsed) {
      const items = [];
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          items.push(normalizeMcpEntry(entry?.id || entry?.name, entry));
        }
      } else if (parsed && typeof parsed === "object") {
        if (parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)) {
          for (const [k, v] of Object.entries(parsed.mcpServers)) {
            items.push(normalizeMcpEntry(k, v));
          }
        } else if (parsed.id || parsed.url || parsed.serverUrl || parsed.command) {
          items.push(normalizeMcpEntry(parsed.id || parsed.name, parsed));
        } else {
          for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === "object") {
              items.push(normalizeMcpEntry(k, v));
            }
          }
        }
      }
      if (!items.length) throw new Error("未在 JSON 中解析到任何 MCP 配置");
      for (const item of items) {
        if (!item.id) throw new Error("每个 MCP 配置都必须包含 id（或作为 mcpServers 的 key）");
        if (item.transport !== "stdio" && !item.url) {
          throw new Error("MCP「" + item.id + "」缺少 url 字段");
        }
        if (item.transport === "stdio" && !item.command) {
          throw new Error("Stdio MCP「" + item.id + "」缺少 command 字段");
        }
      }
      return items;
    }

    async function saveMcpFromJson() {
      const raw = document.getElementById("mcpJsonInput").value.trim();
      if (!raw) return toast("请先粘贴 MCP JSON 配置", true);
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        return toast("JSON 格式错误：" + e.message, true);
      }
      let items;
      try {
        items = parseMcpJsonPayload(parsed);
      } catch (e) {
        return toast(e.message, true);
      }
      const mcpScopeSpaceId = document.getElementById("mcpScope").value === "global" ? undefined : currentSpaceId;
      try {
        for (const item of items) {
          const { id, ...body } = item;
          await api("/v1/mcps/" + encodeURIComponent(id), {
            method: "PUT",
            body: JSON.stringify({ ...body, spaceId: body.spaceId ?? mcpScopeSpaceId }),
          });
        }
        toast("已成功保存 " + items.length + " 个 MCP 服务：" + items.map((i) => i.id).join(", "));
        loadMcps();
      } catch (e) {
        toast("保存失败：" + e.message, true);
      }
    }

    function editMcpItem(id) {
      const m = mcpsCache.find((item) => item.id === id);
      if (!m) return;
      document.getElementById("mcpId").value = m.id;
      document.getElementById("mcpTransport").value = m.transport || "http";
      toggleMcpFields();
      document.getElementById("mcpUrl").value = m.url || "";
      document.getElementById("mcpCmd").value = m.command || "";
      document.getElementById("mcpArgs").value = m.args ? JSON.stringify(m.args) : "";
      document.getElementById("mcpExposure").value = m.exposure || "immediate";
      document.getElementById("mcpDesc").value = m.description || "";
      document.getElementById("mcpHeaders").value = "";

      const jsonObj = {
        mcpServers: {
          [m.id]: {
            transport: m.transport || "http",
            ...(m.url ? { url: m.url } : {}),
            ...(m.command ? { command: m.command } : {}),
            ...(m.args ? { args: m.args } : {}),
            exposure: m.exposure || "immediate",
            ...(m.description ? { description: m.description } : {}),
          },
        },
      };
      document.getElementById("mcpJsonInput").value = JSON.stringify(jsonObj, null, 2);
      document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
    }

    function toggleMcpFields() {
      const isStdio = document.getElementById("mcpTransport").value === "stdio";
      document.getElementById("mcpUrlWrap").classList.toggle("hidden", isStdio);
      document.getElementById("mcpCmdWrap").classList.toggle("hidden", !isStdio);
      document.getElementById("mcpArgsWrap").classList.toggle("hidden", !isStdio);
    }

    async function loadBuiltinMcps() {
      const container = document.getElementById("builtinMcpsGrid");
      if (!container) return;
      try {
        const data = await api("/v1/mcps/builtins");
        const list = data.builtins || [];
        container.innerHTML = list.map((b) => \`
          <div style="border:1px solid var(--border);border-radius:10px;padding:14px 16px;background:#fafafa;">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
              <div>
                <strong style="font-size:14.5px;">\${escapeHtml(b.name)}</strong>
                <span class="muted mono" style="margin-left:6px;">\${escapeHtml(b.id)}</span>
              </div>
              \${b.configured
                ? '<span class="badge badge-healthy">✓ 已启用</span>'
                : (b.installed ? '<span class="badge badge-stopped">未配置</span>' : '<span class="badge badge-error">未安装</span>')}
            </div>
            <div class="muted" style="margin-bottom:12px;">\${escapeHtml(b.description)}</div>
            <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
              \${b.fields.map((f) => \`
                <div class="field">
                  <label>\${escapeHtml(f.label)}</label>
                  <input
                    id="bmcp-\${escapeHtml(b.id)}-\${escapeHtml(f.key)}"
                    type="\${f.secret ? "password" : "text"}"
                    value="\${f.secret ? "" : escapeHtml(b.values?.[f.key] || "")}"
                    placeholder="\${f.secret && b.hasSecret ? "已保存密钥（留空保持不变）" : escapeHtml(f.placeholder)}"
                  />
                </div>
              \`).join("")}
            </div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button class="sm primary" data-bmcp-id="\${escapeHtml(b.id)}" onclick="saveBuiltinMcp(this.dataset.bmcpId)">保存并启用</button>
              \${b.configured ? '<button class="sm" data-bmcp-id="' + escapeHtml(b.id) + '" onclick="probeBuiltinMcp(this.dataset.bmcpId)">探活测试</button>' : ''}
              <span class="muted" id="bmcp-probe-\${escapeHtml(b.id)}"></span>
            </div>
          </div>
        \`).join("");
      } catch (e) {
        container.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>';
      }
    }

    async function saveBuiltinMcp(id) {
      const inputs = document.querySelectorAll('[id^="bmcp-' + id + '-"]');
      const payload = {};
      inputs.forEach((el) => {
        const key = el.id.slice(("bmcp-" + id + "-").length);
        payload[key] = el.value.trim();
      });
      try {
        await api("/v1/mcps/builtins/" + encodeURIComponent(id), {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        toast("内置 " + id + " MCP 已保存并启用");
        await loadMcps();
      } catch (e) {
        toast(e.message, true);
      }
    }

    async function probeBuiltinMcp(id) {
      const el = document.getElementById("bmcp-probe-" + id);
      if (el) el.textContent = "探活中...";
      try {
        const res = await api("/v1/mcps/" + encodeURIComponent(id) + "/health", { method: "POST" });
        if (el) el.innerHTML = '<span style="color:var(--ok);">在线（' + res.toolCount + ' 个工具）</span>';
        toast(id + " 探活成功：" + res.toolCount + " 个工具");
      } catch (e) {
        if (el) el.innerHTML = '<span style="color:var(--danger);">失败：' + escapeHtml(e.message) + '</span>';
      }
    }

    async function loadMcps() {
      loadBuiltinMcps();
      const container = document.getElementById("mcpsList");
      try {
        const sq = spaceQuery();
        const data = await api("/v1/mcps" + (sq ? "?" + sq : ""));
        const list = data.mcps || [];
        mcpsCache = list;
        if (!list.length) { container.innerHTML = '<div class="muted">暂无已注册 MCP Server</div>'; return; }
        container.innerHTML = list.map((m) => \`
          <div class="flat-row">
            <div>
              <strong>\${escapeHtml(m.id)}</strong>
              <span class="badge-tag" style="margin-left:6px;">\${escapeHtml(m.transport)}</span>
              \${scopeBadgeHtml(m.spaceId)}
              <div class="muted" style="margin-top:3px;">\${escapeHtml(m.url || m.command || "")} \${m.description ? "· " + escapeHtml(m.description) : ""}</div>
              <div class="muted" id="mcp-probe-\${escapeHtml(m.id)}">Headers: \${(m.headerKeys || []).join(", ") || "无"}</div>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="sm" data-mcp-id="\${escapeHtml(m.id)}" onclick="editMcpItem(this.dataset.mcpId)">编辑</button>
              <button class="sm" data-mcp-id="\${escapeHtml(m.id)}" onclick="probeMcp(this.dataset.mcpId)">探活</button>
              <button class="sm danger" data-mcp-id="\${escapeHtml(m.id)}" onclick="deleteMcp(this.dataset.mcpId)">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) { container.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function saveMcp() {
      const id = document.getElementById("mcpId").value.trim();
      if (!id) return toast("请填写 MCP 标识", true);
      const transport = document.getElementById("mcpTransport").value;
      let headers, args;
      const rawHeaders = document.getElementById("mcpHeaders").value.trim();
      if (rawHeaders) { try { headers = JSON.parse(rawHeaders); } catch { return toast("Headers JSON 无效", true); } }
      const rawArgs = document.getElementById("mcpArgs").value.trim();
      if (rawArgs) { try { args = JSON.parse(rawArgs); } catch { return toast("Args JSON 无效", true); } }
      const mcpSpaceId = document.getElementById("mcpScope").value === "global" ? undefined : currentSpaceId;
      try {
        await api("/v1/mcps/" + encodeURIComponent(id), {
          method: "PUT",
          body: JSON.stringify({
            spaceId: mcpSpaceId,
            transport,
            url: transport !== "stdio" ? document.getElementById("mcpUrl").value.trim() : undefined,
            command: transport === "stdio" ? document.getElementById("mcpCmd").value.trim() : undefined,
            args: transport === "stdio" ? args : undefined,
            headers,
            exposure: document.getElementById("mcpExposure").value,
            description: document.getElementById("mcpDesc").value.trim() || undefined,
          }),
        });
        toast("MCP " + id + " 已保存");
        loadMcps();
      } catch (e) { toast(e.message, true); }
    }

    async function probeMcp(id) {
      const el = document.getElementById("mcp-probe-" + id);
      if (el) el.textContent = "探活中...";
      try {
        const res = await api("/v1/mcps/" + encodeURIComponent(id) + "/health", { method: "POST" });
        if (el) el.innerHTML = '<span style="color:var(--ok);">在线（' + res.toolCount + ' 个工具）：' + escapeHtml((res.tools || []).join(", ")) + '</span>';
      } catch (e) {
        if (el) el.innerHTML = '<span style="color:var(--danger);">探活失败：' + escapeHtml(e.message) + '</span>';
      }
    }

    async function deleteMcp(id) {
      try {
        await api("/v1/mcps/" + encodeURIComponent(id), { method: "DELETE" });
        toast("已删除 MCP " + id);
        loadMcps();
      } catch (e) { toast(e.message, true); }
    }

    // ===== Asset Registry: Skills =====
    let pendingSkillFiles = [];

    async function loadSkills() {
      const container = document.getElementById("skillsList");
      try {
        const sq = spaceQuery();
        const data = await api("/v1/skills?includeDisabled=true" + (sq ? "&" + sq : ""));
        const list = data.skills || [];
        skillsCache = list.filter((s) => !s.disabled);
        if (!list.length) { container.innerHTML = '<div class="muted">暂无已加载技能</div>'; return; }
        container.innerHTML = list.map((s) => \`
          <div class="flat-row">
            <div>
              <strong>\${escapeHtml(s.name)}</strong>
              <span class="badge-tag" style="margin-left:6px;">\${s.disabled ? "已禁用" : "已启用"}</span>
              \${scopeBadgeHtml(s.spaceId)}
              <div class="muted" style="margin-top:3px;">\${escapeHtml(s.description || "无描述")}</div>
              <div class="muted">标签：\${escapeHtml((s.tags || []).join(", ") || "无")} · 路径：<code>\${escapeHtml(s.filePath)}</code></div>
            </div>
            <div style="display:flex;gap:8px;">
              <button class="sm" onclick="editSkill('\${escapeHtml(s.name)}')">编辑</button>
              <button class="sm danger" onclick="deleteSkill('\${escapeHtml(s.name)}')">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) { container.innerHTML = '<div style="color:var(--danger)">' + escapeHtml(e.message) + '</div>'; }
    }

    async function editSkill(name) {
      try {
        const doc = await api("/v1/skills/" + encodeURIComponent(name));
        document.getElementById("skillName").value = doc.name;
        document.getElementById("skillDesc").value = doc.description || "";
        document.getElementById("skillTags").value = (doc.tags || []).join(", ");
        document.getElementById("skillBody").value = doc.body || "";
        document.getElementById("skillDisabled").checked = Boolean(doc.disabled);
        document.getElementById("workspace").scrollTo({ top: 0, behavior: "smooth" });
      } catch (e) { toast(e.message, true); }
    }

    async function saveSkill() {
      const name = document.getElementById("skillName").value.trim();
      if (!name) return toast("请填写技能名称", true);
      const tags = document.getElementById("skillTags").value.split(",").map((t) => t.trim()).filter(Boolean);
      const skillSpaceId = document.getElementById("skillScope").value === "global" ? undefined : currentSpaceId;
      try {
        await api("/v1/skills/" + encodeURIComponent(name), {
          method: "PUT",
          body: JSON.stringify({
            spaceId: skillSpaceId,
            description: document.getElementById("skillDesc").value.trim(),
            tags,
            disabled: document.getElementById("skillDisabled").checked,
            body: document.getElementById("skillBody").value,
          }),
        });
        toast("技能 " + name + " 已保存并生效");
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteSkill(name) {
      try {
        await api("/v1/skills/" + encodeURIComponent(name), { method: "DELETE" });
        toast("已删除技能 " + name);
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    async function reloadSkills() {
      try {
        const res = await api("/v1/skills/reload", { method: "POST" });
        toast("已重新加载 " + res.count + " 个技能");
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    function handleSkillFilesPicked(fileList, isFolder) {
      const files = Array.from(fileList || []).filter((f) => {
        const rel = (f.webkitRelativePath || f.name).replace(/\\\\/g, "/");
        return !rel.includes("/.git/") && !rel.endsWith("/.DS_Store") && f.name !== ".DS_Store";
      });
      if (!files.length) return clearSkillUpload();
      let inferredName = "";
      pendingSkillFiles = files.map((file) => {
        const rawRel = (isFolder && file.webkitRelativePath ? file.webkitRelativePath : file.name).replace(/\\\\/g, "/");
        const parts = rawRel.split("/").filter(Boolean);
        if (isFolder && parts.length > 1) {
          if (!inferredName) inferredName = parts[0];
          return { file, path: parts.slice(1).join("/") };
        }
        return { file, path: parts[parts.length - 1] };
      });
      const nameInput = document.getElementById("uploadSkillName");
      if (inferredName && !nameInput.value.trim()) {
        nameInput.value = inferredName.replace(/[^a-zA-Z0-9._-]/g, "-");
      }
      const totalBytes = pendingSkillFiles.reduce((s, i) => s + i.file.size, 0);
      document.getElementById("uploadSkillPreview").textContent =
        "已选择 " + pendingSkillFiles.length + " 个文件 · " + (totalBytes / 1024).toFixed(1) + " KB";
      document.getElementById("uploadSkillBtn").disabled = false;
    }

    function clearSkillUpload() {
      pendingSkillFiles = [];
      document.getElementById("uploadSkillFolder").value = "";
      document.getElementById("uploadSkillFiles").value = "";
      document.getElementById("uploadSkillPreview").textContent = "尚未选择文件";
      document.getElementById("uploadSkillBtn").disabled = true;
    }

    function fileToBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || "");
          const idx = res.indexOf(",");
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(file);
      });
    }

    async function uploadSkillPackage() {
      const name = document.getElementById("uploadSkillName").value.trim();
      if (!name || !pendingSkillFiles.length) return;
      const btn = document.getElementById("uploadSkillBtn");
      btn.disabled = true;
      btn.textContent = "上传中...";
      try {
        const files = [];
        for (const item of pendingSkillFiles) {
          files.push({ path: item.path, contentBase64: await fileToBase64(item.file) });
        }
        const uploadSpaceId = document.getElementById("uploadSkillScope").value === "global" ? undefined : currentSpaceId;
        await api("/v1/skills/" + encodeURIComponent(name) + "/package", {
          method: "POST",
          body: JSON.stringify({ spaceId: uploadSpaceId, files }),
        });
        toast("技能包 " + name + " 安装成功");
        document.getElementById("uploadSkillName").value = "";
        clearSkillUpload();
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
      finally {
        btn.textContent = "上传并安装技能";
        btn.disabled = pendingSkillFiles.length === 0;
      }
    }

    // ===== Boot =====
    async function boot() {
      await loadHealth();
      try {
        await loadSpaces();
        await loadAgents();
      } catch (e) {
        toast("初始化失败：" + e.message, true);
      }
    }

    boot();
  </script>
</body>
</html>`;
