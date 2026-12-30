export function renderSharedChatHtml(agentId: string): string {
  const safeAgentIdJson = JSON.stringify(agentId);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Agent 对话工作台</title>
  <style>
    :root {
      --bg: #f6f8fb;
      --surface: #ffffff;
      --sidebar: #f8fafc;
      --border: #e5e7eb;
      --text: #111827;
      --muted: #6b7280;
      --accent: #111827;
      --accent-hover: #1f2937;
      --blue: #2563eb;
      --ok: #10b981;
      --danger: #ef4444;
      --radius: 12px;
    }
    * { box-sizing: border-box; }
    html, body { height: 100%; margin: 0; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif; color: var(--text); background: var(--bg); }
    .hidden { display: none !important; }

    /* Auth Gate */
    .auth-gate {
      position: fixed; inset: 0; z-index: 999;
      background: linear-gradient(155deg, #f8fafc 0%, #eef2ff 50%, #f1f5f9 100%);
      display: flex; align-items: center; justify-content: center; padding: 24px;
    }
    .auth-card {
      width: min(420px, 100%); background: #fff; border: 1px solid #e2e8f0;
      border-radius: 18px; padding: 36px 32px; text-align: center;
      box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08);
    }
    .auth-logo {
      width: 52px; height: 52px; margin: 0 auto 16px; border-radius: 14px;
      background: #111827; color: #fff; font-size: 24px; font-weight: 700;
      display: flex; align-items: center; justify-content: center;
    }
    .btn-cas {
      display: inline-flex; align-items: center; justify-content: center; width: 100%;
      padding: 12px 18px; border-radius: 10px; background: #111827; color: #fff;
      text-decoration: none; font-size: 14px; font-weight: 600;
    }
    .btn-cas:hover { background: #1f2937; }

    /* App Layout */
    .layout { display: flex; height: 100vh; overflow: hidden; }
    .sidebar {
      width: 272px; flex-shrink: 0; background: var(--sidebar);
      border-right: 1px solid var(--border); display: flex; flex-direction: column;
    }
    .sb-head { padding: 16px; border-bottom: 1px solid var(--border); }
    .agent-brand { display: flex; align-items: center; gap: 10px; }
    .agent-icon {
      width: 36px; height: 36px; border-radius: 10px; background: #111827; color: #fff;
      display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 16px; flex-shrink: 0;
    }
    .agent-name { font-size: 15px; font-weight: 600; line-height: 1.3; word-break: break-word; }
    .agent-desc { font-size: 12px; color: var(--muted); margin-top: 6px; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
    .new-chat-btn {
      margin-top: 12px; width: 100%; padding: 9px 12px; border-radius: 9px;
      border: none; background: var(--accent); color: #fff; font-size: 13px; font-weight: 600;
      cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 6px;
    }
    .new-chat-btn:hover { background: var(--accent-hover); }

    .sb-list { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 4px; }
    .sb-section { font-size: 11px; color: var(--muted); padding: 6px 8px 4px; font-weight: 600; }
    .sess-item {
      display: flex; align-items: center; justify-content: space-between; gap: 6px;
      padding: 9px 10px; border-radius: 9px; cursor: pointer; font-size: 13px; color: #334155;
      transition: background 0.12s;
    }
    .sess-item:hover { background: #eef2f7; }
    .sess-item.active { background: #e5edff; color: #1d4ed8; font-weight: 600; }
    .sess-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
    .sess-del {
      opacity: 0; border: none; background: transparent; color: #94a3b8;
      cursor: pointer; font-size: 13px; padding: 2px 5px; border-radius: 5px;
    }
    .sess-item:hover .sess-del { opacity: 1; }
    .sess-del:hover { color: var(--danger); background: #fee2e2; }

    .sb-foot {
      padding: 12px 14px; border-top: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 8px; background: #fff;
    }
    .user-info { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .user-avatar {
      width: 28px; height: 28px; border-radius: 50%; background: #111827; color: #fff;
      display: flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600;
      overflow: hidden; flex-shrink: 0;
    }
    .user-avatar img { width: 100%; height: 100%; object-fit: cover; }
    .user-name { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .btn-ghost {
      border: 1px solid var(--border); background: #fff; color: #374151;
      border-radius: 7px; padding: 5px 10px; font-size: 12px; cursor: pointer;
    }
    .btn-ghost:hover { background: #f3f4f6; }

    /* Main Chat Area */
    .main { flex: 1; display: flex; flex-direction: column; min-width: 0; background: #fff; }
    .topbar {
      height: 54px; padding: 0 20px; border-bottom: 1px solid var(--border);
      display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-shrink: 0;
    }
    .topbar-left { display: flex; align-items: center; gap: 10px; min-width: 0; }
    .topbar-title { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status-pill {
      font-size: 11px; padding: 2px 9px; border-radius: 999px;
      background: #f1f5f9; color: #475569; white-space: nowrap;
    }
    .status-pill.running { background: #eff6ff; color: #1d4ed8; }
    .topbar-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }

    .messages {
      flex: 1; overflow-y: auto; padding: 24px 20px 16px;
      display: flex; flex-direction: column; gap: 18px;
    }
    .msg-inner { width: min(860px, 100%); margin: 0 auto; display: flex; flex-direction: column; gap: 8px; }
    .welcome {
      margin: auto; max-width: 600px; text-align: center; padding: 40px 20px;
    }
    .welcome h2 { margin: 14px 0 8px; font-size: 22px; }
    .welcome p { margin: 0; color: var(--muted); font-size: 14px; line-height: 1.65; }

    .turn-user { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
    .bubble-user {
      max-width: 82%; background: #111827; color: #fff; padding: 11px 15px;
      border-radius: 14px 14px 4px 14px; font-size: 14px; line-height: 1.6;
      white-space: pre-wrap; word-break: break-word;
    }
    .user-att-row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; max-width: 82%; }
    .user-att-img {
      max-width: 200px; max-height: 160px; border-radius: 10px;
      border: 1px solid var(--border); object-fit: cover; cursor: pointer;
    }
    .user-att-file {
      display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px;
      border-radius: 8px; background: #f1f5f9; border: 1px solid var(--border);
      font-size: 12px; color: #334155;
    }

    .turn-assistant { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; width: 100%; }

    /* Desktop-client (OpenBot) frameless execution progress */
    .assistant-process { width: 100%; color: #4b5563; }
    .assistant-process-header {
      width: auto; max-width: 100%; min-height: 26px; padding: 2px 0; border: 0;
      background: transparent; color: #4b5563; display: inline-flex; align-items: center;
      gap: 6px; font: inherit; font-size: 13.5px; line-height: 1.2; text-align: left;
      cursor: pointer; transition: color 0.15s ease;
    }
    .assistant-process-header:hover { color: #111827; }
    .assistant-process-done-icon { color: #10b981; flex: 0 0 auto; }
    .assistant-process-err-icon { color: #ef4444; flex: 0 0 auto; }
    .assistant-process-chevron {
      flex: 0 0 auto; color: #9ca3af; transform: rotate(-90deg);
      transition: transform 0.18s ease, color 0.15s ease;
    }
    .assistant-process-header:hover .assistant-process-chevron { color: #4b5563; }
    .assistant-process-chevron.expanded { transform: none; }
    .assistant-process-body {
      display: flex; flex-direction: column; gap: 2px;
      padding: 4px 0 6px 2px; margin-bottom: 4px;
    }
    .tool-activity-row {
      width: 100%; min-height: 26px; padding: 3px 0; border: 0; background: transparent;
      color: #6b7280; display: flex; align-items: center; justify-content: space-between;
      gap: 10px; font-size: 12.5px; line-height: 1.45;
    }
    .tool-activity-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
    .tool-activity-desc { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tool-activity-row.is-running { color: #374151; }
    .tool-activity-row.is-error { color: #dc2626; }
    .tool-activity-meta { font-size: 11.5px; color: #9ca3af; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; flex-shrink: 0; }
    @keyframes arSpin { to { transform: rotate(360deg); } }
    .ar-spinner {
      width: 14px; height: 14px; border: 1.8px solid #dbeafe; border-top-color: #2563eb;
      border-radius: 50%; display: inline-block; flex: 0 0 auto; animation: arSpin 0.85s linear infinite;
    }
    @keyframes arShimmer {
      0% { background-position: 100% 0; }
      100% { background-position: -100% 0; }
    }
    .openbot-shimmer-text {
      background: linear-gradient(90deg, #6b7280 0%, #111827 50%, #6b7280 100%);
      background-size: 200% 100%;
      -webkit-background-clip: text; background-clip: text; color: transparent;
      animation: arShimmer 2.2s linear infinite;
    }

    .bubble-assistant {
      width: 100%; background: transparent; border: 0; border-radius: 0;
      padding: 2px 0 4px; font-size: 14px; line-height: 1.72; color: #111827;
    }
    .bubble-assistant.error { background: #fef2f2; border: 1px solid #fecaca; border-radius: 10px; padding: 12px 14px; color: #991b1b; }
    .assistant-actions { display: flex; gap: 8px; align-items: center; margin-top: 2px; }

    /* Markdown Styles (matching main project) */
    .md-body p { margin: 0 0 10px; }
    .md-body p:last-child { margin-bottom: 0; }
    .md-body h1, .md-body h2, .md-body h3, .md-body h4 { margin: 14px 0 8px; font-weight: 600; line-height: 1.35; }
    .md-body h1 { font-size: 18px; }
    .md-body h2 { font-size: 16px; }
    .md-body h3 { font-size: 15px; }
    .md-body ul, .md-body ol { margin: 6px 0 10px; padding-left: 22px; }
    .md-body li { margin: 4px 0; }
    .md-body blockquote {
      margin: 8px 0 12px; padding: 9px 13px; border-left: 3px solid #2563eb;
      background: #f8fafc; border-radius: 0 8px 8px 0; color: #1e293b;
    }
    .md-body hr { border: none; border-top: 1px solid #e5e7eb; margin: 14px 0; }
    .md-body code {
      background: #f1f5f9; color: #0f172a; padding: 2px 5px; border-radius: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    }
    .md-body pre {
      margin: 10px 0; padding: 12px 14px; background: #0f172a; color: #e2e8f0;
      border-radius: 10px; overflow-x: auto; font-size: 12.5px; line-height: 1.55;
    }
    .md-body pre code { background: transparent; color: inherit; padding: 0; }
    .md-body table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 13px; display: block; overflow-x: auto; }
    .md-body th, .md-body td { border: 1px solid #e2e8f0; padding: 7px 10px; text-align: left; }
    .md-body th { background: #f8fafc; font-weight: 600; }
    .md-body a { color: #2563eb; text-decoration: none; }
    .md-body a:hover { text-decoration: underline; }

    /* Widget Card */
    .widget-card {
      width: 100%; border: 1px solid var(--border); border-radius: 12px;
      background: #fff; overflow: hidden; box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
    }
    .widget-head {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 12px; background: #f8fafc; border-bottom: 1px solid var(--border); font-size: 12px;
    }
    .badge-tag {
      display: inline-block; padding: 2px 7px; border-radius: 999px;
      background: #e2e8f0; color: #334155; font-size: 11px; font-weight: 500;
    }

    /* Composer */
    .composer-wrap {
      padding: 12px 20px 18px; border-top: 1px solid var(--border); background: #fff; flex-shrink: 0;
    }
    .composer-box {
      width: min(860px, 100%); margin: 0 auto; border: 1px solid #d1d5db;
      border-radius: 14px; background: #fff; padding: 10px 12px;
      transition: border-color 0.15s, box-shadow 0.15s;
    }
    .composer-box:focus-within { border-color: #2563eb; box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.1); }
    .composer-box.drag-over { border-color: #2563eb; background: #eff6ff; }
    .att-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
    .att-chip {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 8px;
      border-radius: 8px; background: #f1f5f9; border: 1px solid #e2e8f0; font-size: 12px; color: #334155;
    }
    .att-chip img { width: 28px; height: 28px; border-radius: 5px; object-fit: cover; }
    .att-chip button {
      border: none; background: transparent; color: #64748b; cursor: pointer; font-size: 14px; padding: 0 2px;
    }
    .att-chip button:hover { color: var(--danger); }
    .composer-input {
      width: 100%; border: none; outline: none; resize: none; font-family: inherit;
      font-size: 14px; line-height: 1.55; max-height: 180px; min-height: 44px; background: transparent;
    }
    .composer-foot {
      display: flex; align-items: center; justify-content: space-between; margin-top: 6px; gap: 8px;
    }
    .composer-tools { display: flex; align-items: center; gap: 8px; }
    .btn-attach {
      display: inline-flex; align-items: center; gap: 5px; padding: 6px 10px;
      border-radius: 8px; border: 1px solid var(--border); background: #f8fafc;
      color: #334155; font-size: 12px; cursor: pointer;
    }
    .btn-attach:hover { background: #eef2f7; }
    .btn-send {
      padding: 7px 16px; border-radius: 9px; border: none; background: #111827;
      color: #fff; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .btn-send:hover { background: #1f2937; }
    .btn-send:disabled { opacity: 0.45; cursor: not-allowed; }
    .btn-stop {
      padding: 7px 14px; border-radius: 9px; border: none; background: var(--danger);
      color: #fff; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    .toast {
      position: fixed; bottom: 24px; right: 24px; z-index: 1200;
      background: #111827; color: #fff; padding: 10px 16px; border-radius: 10px;
      font-size: 13px; box-shadow: 0 10px 30px rgba(0,0,0,0.18);
    }
    .toast.err { background: #dc2626; }
    @media (max-width: 768px) {
      .sidebar { display: none; }
    }
  </style>
</head>
<body>
  <!-- CAS Login Gate -->
  <div id="authGate" class="auth-gate hidden">
    <div class="auth-card">
      <div class="auth-logo">A</div>
      <h2 id="authAgentTitle" style="margin:0 0 8px;font-size:20px;">专属 Agent 对话工作台</h2>
      <p style="margin:0 0 24px;color:#64748b;font-size:13px;line-height:1.6;">
        请使用企业统一账号登录，登录后将直接进入当前 Agent 对话窗口并隔离保存你的个人历史会话。
      </p>
      <a id="casLoginLink" class="btn-cas" href="/api/auth/login">使用企业统一账号登录 (CAS)</a>
    </div>
  </div>

  <div class="layout">
    <!-- Left Sidebar -->
    <aside class="sidebar">
      <div class="sb-head">
        <div class="agent-brand">
          <div id="agentIcon" class="agent-icon">A</div>
          <div style="min-width:0;">
            <div id="agentName" class="agent-name">加载中...</div>
            <div id="agentModelBadge" style="font-size:11px;color:var(--muted);"></div>
          </div>
        </div>
        <div id="agentDesc" class="agent-desc"></div>
        <button class="new-chat-btn" onclick="startNewChat()">+ 新建对话</button>
      </div>
      <div class="sb-list">
        <div class="sb-section">我的历史会话</div>
        <div id="sessionList"></div>
      </div>
      <div class="sb-foot">
        <div class="user-info">
          <div id="userAvatar" class="user-avatar">U</div>
          <div id="userName" class="user-name">访客</div>
        </div>
        <button id="logoutBtn" class="btn-ghost hidden" onclick="doLogout()">退出</button>
      </div>
    </aside>

    <!-- Main Chat Workspace -->
    <main class="main">
      <header class="topbar">
        <div class="topbar-left">
          <span id="topbarTitle" class="topbar-title">新对话</span>
          <span id="runStatusPill" class="status-pill">空闲</span>
        </div>
        <div class="topbar-actions">
          <button class="btn-ghost" onclick="compactCurrentSession()" title="手动压缩当前会话上下文">🗜 压缩上下文</button>
          <button class="btn-ghost" onclick="startNewChat()">+ 新会话</button>
        </div>
      </header>

      <div id="messagesWrap" class="messages">
        <div id="welcomeBox" class="welcome">
          <div id="welcomeIcon" class="agent-icon" style="width:52px;height:52px;font-size:22px;margin:0 auto;">A</div>
          <h2 id="welcomeTitle">正在连接 Agent...</h2>
          <p id="welcomeDesc"></p>
        </div>
      </div>

      <div class="composer-wrap">
        <div id="composerBox" class="composer-box">
          <div id="attBar" class="att-bar hidden"></div>
          <textarea
            id="chatInput"
            class="composer-input"
            rows="2"
            placeholder="输入你的问题，Enter 发送，Shift + Enter 换行（支持粘贴截图或拖拽上传附件）..."
          ></textarea>
          <div class="composer-foot">
            <div class="composer-tools">
              <input id="filePicker" type="file" multiple class="hidden" onchange="handleFilesSelected(this.files)" />
              <button class="btn-attach" type="button" onclick="document.getElementById('filePicker').click()">📎 添加附件</button>
              <span style="font-size:11px;color:#94a3b8;">支持 Excel(.xlsx)、Word(.docx)、PDF、图片、CSV、JSON、代码等</span>
            </div>
            <div>
              <button id="stopBtn" class="btn-stop hidden" type="button" onclick="cancelActiveRun()">停止</button>
              <button id="sendBtn" class="btn-send" type="button" onclick="sendMessage()">发送</button>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>

  <div id="toastEl" class="toast hidden"></div>

  <script>
    const AGENT_ID = ${safeAgentIdJson};
    let agentInfo = null;
    let currentUser = null;
    let currentSessionId = null;
    let activeRunId = null;
    let isSending = false;
    let pendingAttachments = [];
    let sessionsCache = [];

    function toast(msg, isErr) {
      const el = document.getElementById("toastEl");
      el.textContent = msg;
      el.className = "toast" + (isErr ? " err" : "");
      el.classList.remove("hidden");
      clearTimeout(window._toastTimer);
      window._toastTimer = setTimeout(() => el.classList.add("hidden"), 3200);
    }

    function escapeHtml(s) {
      return String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
    }

    function renderInlineMd(text) {
      let s = escapeHtml(text);
      s = s.replace(/\\\`([^\\\`]+)\\\`/g, "<code>$1</code>");
      s = s.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
      s = s.replace(/\\*([^*]+)\\*/g, "<em>$1</em>");
      s = s.replace(/\\[([^\\]]+)\\]\\((https?:\\/\\/[^)\\s]+)\\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      return s;
    }

    function renderMarkdown(raw) {
      const src = String(raw || "").replace(/\\r\\n/g, "\\n");
      const codeBlocks = [];
      let text = src.replace(/\\\`\\\`\\\`([a-zA-Z0-9_-]*)\\n([\\s\\S]*?)\\\`\\\`\\\`/g, (_m, _lang, code) => {
        const idx = codeBlocks.length;
        codeBlocks.push("<pre><code>" + escapeHtml(code.replace(/\\n$/, "")) + "</code></pre>");
        return "@@CODEBLOCK_" + idx + "@@";
      });

      const lines = text.split("\\n");
      const out = [];
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();
        if (!trimmed) { i++; continue; }
        if (/^@@CODEBLOCK_(\\d+)@@$/.test(trimmed)) {
          const idx = Number(trimmed.match(/^@@CODEBLOCK_(\\d+)@@$/)[1]);
          out.push(codeBlocks[idx]);
          i++; continue;
        }
        if (/^---+$/.test(trimmed) || /^\\*\\*\\*+$/.test(trimmed)) {
          out.push("<hr />");
          i++; continue;
        }
        const hMatch = trimmed.match(/^(#{1,4})\\s+(.+)$/);
        if (hMatch) {
          const lvl = hMatch[1].length;
          out.push("<h" + lvl + ">" + renderInlineMd(hMatch[2]) + "</h" + lvl + ">");
          i++; continue;
        }
        if (trimmed.startsWith(">")) {
          const qLines = [];
          while (i < lines.length && lines[i].trim().startsWith(">")) {
            qLines.push(renderInlineMd(lines[i].trim().replace(/^>\\s?/, "")));
            i++;
          }
          out.push("<blockquote>" + qLines.join("<br />") + "</blockquote>");
          continue;
        }
        // Markdown Table
        if (trimmed.includes("|") && i + 1 < lines.length && /^\\|?\\s*:?-+:?\\s*(\\|\\s*:?-+:?\\s*)+\\|?$/.test(lines[i + 1].trim())) {
          const parseRow = (r) => r.trim().replace(/^\\|/, "").replace(/\\|$/, "").split("|").map((c) => renderInlineMd(c.trim()));
          const headers = parseRow(lines[i]);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim().includes("|")) {
            rows.push(parseRow(lines[i]));
            i++;
          }
          out.push(
            "<table><thead><tr>" + headers.map((h) => "<th>" + h + "</th>").join("") + "</tr></thead><tbody>" +
            rows.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("") +
            "</tbody></table>"
          );
          continue;
        }
        // Unordered list
        if (/^[-*]\\s+/.test(trimmed)) {
          const items = [];
          while (i < lines.length && /^[-*]\\s+/.test(lines[i].trim())) {
            items.push("<li>" + renderInlineMd(lines[i].trim().replace(/^[-*]\\s+/, "")) + "</li>");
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
        const pLines = [];
        while (
          i < lines.length &&
          lines[i].trim() &&
          !/^(#{1,4}\\s+|[-*]\\s+|\\d+\\.\\s+|>|---+$|@@CODEBLOCK_)/.test(lines[i].trim())
        ) {
          pLines.push(renderInlineMd(lines[i]));
          i++;
        }
        out.push("<p>" + pLines.join("<br />") + "</p>");
      }
      return '<div class="md-body">' + out.join("") + "</div>";
    }

    async function api(path, opts) {
      const res = await fetch(path, {
        ...(opts || {}),
        headers: { "content-type": "application/json", ...((opts && opts.headers) || {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || ("HTTP " + res.status));
      }
      return data;
    }

    function setBusy(busy, label) {
      isSending = busy;
      document.getElementById("sendBtn").classList.toggle("hidden", busy);
      document.getElementById("stopBtn").classList.toggle("hidden", !busy);
      const pill = document.getElementById("runStatusPill");
      pill.textContent = label || (busy ? "思考中..." : "空闲");
      pill.classList.toggle("running", busy);
    }

    // ===== Attachments (Images + Text/Code/Data Files) =====
    function readFileAsDataUrl(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.readAsDataURL(file);
      });
    }

    function readFileAsText(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取文本失败"));
        reader.readAsText(file, "utf-8");
      });
    }

    async function handleFilesSelected(fileList) {
      const files = Array.from(fileList || []);
      for (const file of files) {
        if (pendingAttachments.length >= 6) {
          toast("单次最多添加 6 个附件", true);
          break;
        }
        if (file.size > 10 * 1024 * 1024) {
          toast("文件 " + file.name + " 超过 10MB 限制", true);
          continue;
        }
        const mime = file.type || "";
        const lowerName = (file.name || "").toLowerCase();
        const isBinaryDoc =
          /\\.(xlsx|xls|docx|pdf)$/i.test(lowerName) ||
          mime.includes("spreadsheet") ||
          mime.includes("wordprocessing") ||
          mime === "application/pdf";
        if (mime.startsWith("image/")) {
          const dataUrl = await readFileAsDataUrl(file);
          const comma = dataUrl.indexOf(",");
          const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
          pendingAttachments.push({
            kind: "image",
            name: file.name || "screenshot.png",
            mimeType: mime,
            size: file.size,
            data: base64,
            previewUrl: dataUrl,
          });
        } else if (isBinaryDoc) {
          const dataUrl = await readFileAsDataUrl(file);
          const comma = dataUrl.indexOf(",");
          const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
          pendingAttachments.push({
            kind: "binary",
            name: file.name,
            mimeType: mime || "application/octet-stream",
            size: file.size,
            contentBase64: base64,
          });
        } else {
          const text = await readFileAsText(file);
          pendingAttachments.push({
            kind: "text",
            name: file.name,
            mimeType: mime || "text/plain",
            size: file.size,
            text: text.replace(/\\u0000/g, "").slice(0, 60000),
          });
        }
      }
      document.getElementById("filePicker").value = "";
      renderAttachments();
    }

    function removeAttachment(idx) {
      pendingAttachments.splice(idx, 1);
      renderAttachments();
    }

    function renderAttachments() {
      const bar = document.getElementById("attBar");
      if (!pendingAttachments.length) {
        bar.classList.add("hidden");
        bar.innerHTML = "";
        return;
      }
      bar.classList.remove("hidden");
      bar.innerHTML = pendingAttachments.map((att, idx) => {
        const thumb = att.kind === "image"
          ? '<img src="' + escapeHtml(att.previewUrl) + '" alt="" />'
          : '<span>📄</span>';
        const kb = Math.max(1, Math.round((att.size || 0) / 1024)) + "KB";
        return '<div class="att-chip">' +
          thumb +
          '<span>' + escapeHtml(att.name) + ' (' + kb + ')</span>' +
          '<button type="button" data-idx="' + idx + '" onclick="removeAttachment(Number(this.dataset.idx))">×</button>' +
        '</div>';
      }).join("");
    }

    // ===== Widget Sandboxed Renderer =====
    function createWidgetElement(widget) {
      const wid = widget.id || ("wdg_" + Math.random().toString(36).slice(2, 10));
      const wrap = document.createElement("div");
      wrap.className = "widget-card";
      const head = document.createElement("div");
      head.className = "widget-head";
      head.innerHTML =
        '<span><strong>📊 ' + escapeHtml(widget.title || "可视化图表") + '</strong> <span class="badge-tag" style="margin-left:6px;">' + escapeHtml(widget.module || "chart") + '</span></span>' +
        '<span style="color:#64748b;">' + escapeHtml(widget.renderMode || "html") + '</span>';

      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts");
      iframe.style.cssText = "width:100%;border:none;display:block;min-height:220px;height:360px;background:#fff;";
      iframe.dataset.wid = wid;
      iframe.srcdoc =
        '<!doctype html><html><head><meta charset="utf-8"><style>' +
        ':root{--bg:#ffffff;--surface:#f8fafc;--text:#0f172a;--muted:#64748b;--border:#e2e8f0;--accent:#2563eb;--success:#059669;--warn:#d97706;--danger:#dc2626;}' +
        '*{box-sizing:border-box;}body{margin:0;padding:14px;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;font-size:13px;line-height:1.5;}' +
        'svg{max-width:100%;height:auto;display:block;margin:0 auto;}' +
        '</style></head><body>' +
        String(widget.code || "") +
        '<script>function _r(){try{var h=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight);parent.postMessage({type:"ar-widget-height",id:' +
        JSON.stringify(wid) +
        ',height:h},"*");}catch(e){}}window.addEventListener("load",_r);setTimeout(_r,120);setTimeout(_r,500);</' +
        'script></body></html>';
      wrap.appendChild(head);
      wrap.appendChild(iframe);
      return wrap;
    }

    window.addEventListener("message", (ev) => {
      if (ev?.data?.type === "ar-widget-height" && ev.data.id) {
        const h = Math.min(900, Math.max(180, Number(ev.data.height) + 16));
        document.querySelectorAll("iframe[data-wid]").forEach((f) => {
          if (f.dataset.wid === ev.data.id) f.style.height = h + "px";
        });
      }
    });

    function ensureMessageContainer() {
      const wrap = document.getElementById("messagesWrap");
      const welcome = document.getElementById("welcomeBox");
      if (welcome) welcome.classList.add("hidden");
      let inner = document.getElementById("msgInner");
      if (!inner) {
        inner = document.createElement("div");
        inner.id = "msgInner";
        inner.className = "msg-inner";
        wrap.appendChild(inner);
      }
      return { wrap, inner };
    }

    function appendUserTurn(text, attachments) {
      const { wrap, inner } = ensureMessageContainer();
      const div = document.createElement("div");
      div.className = "turn-user";
      if (attachments && attachments.length) {
        const attRow = document.createElement("div");
        attRow.className = "user-att-row";
        attachments.forEach((a) => {
          if (a.kind === "image" && a.previewUrl) {
            const img = document.createElement("img");
            img.className = "user-att-img";
            img.src = a.previewUrl;
            attRow.appendChild(img);
          } else {
            const chip = document.createElement("span");
            chip.className = "user-att-file";
            chip.textContent = "📄 " + (a.name || "附件");
            attRow.appendChild(chip);
          }
        });
        div.appendChild(attRow);
      }
      if (text) {
        const bubble = document.createElement("div");
        bubble.className = "bubble-user";
        bubble.textContent = text;
        div.appendChild(bubble);
      }
      inner.appendChild(div);
      wrap.scrollTop = wrap.scrollHeight;
    }

    function formatRunDuration(ms) {
      const totalSec = Math.max(0, Math.floor((ms || 0) / 1000));
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      if (mins < 1) return "（耗时：" + secs + "s）";
      return "（耗时：" + mins + "m" + secs + "s）";
    }

    const SVG_CHECK_CIRCLE = '<svg class="assistant-process-done-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
    const SVG_ERR_CIRCLE = '<svg class="assistant-process-err-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>';
    const SVG_CHEVRON = '<svg class="assistant-process-chevron" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
    const SVG_STEP_OK = '<svg style="color:#10b981;flex:0 0 auto;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
    const SVG_STEP_ERR = '<svg style="color:#ef4444;flex:0 0 auto;" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

    function createAssistantTurn() {
      const { wrap, inner } = ensureMessageContainer();
      const turn = document.createElement("div");
      turn.className = "turn-assistant";

      const traceCard = document.createElement("section");
      traceCard.className = "assistant-process hidden";
      const traceHead = document.createElement("button");
      traceHead.type = "button";
      traceHead.className = "assistant-process-header";
      const traceList = document.createElement("div");
      traceList.className = "assistant-process-body hidden";
      traceHead.onclick = () => {
        if (!traceList.childElementCount) return;
        const nextHidden = !traceList.classList.contains("hidden");
        traceList.classList.toggle("hidden", nextHidden);
        const chev = traceHead.querySelector(".assistant-process-chevron");
        if (chev) chev.classList.toggle("expanded", !nextHidden);
      };
      traceCard.appendChild(traceHead);
      traceCard.appendChild(traceList);

      const bubble = document.createElement("div");
      bubble.className = "bubble-assistant hidden";

      const widgetsBox = document.createElement("div");
      widgetsBox.style.cssText = "width:100%;display:flex;flex-direction:column;gap:10px;";

      const actions = document.createElement("div");
      actions.className = "assistant-actions hidden";
      const copyBtn = document.createElement("button");
      copyBtn.className = "btn-ghost";
      copyBtn.style.fontSize = "11px";
      copyBtn.textContent = "复制回答";
      actions.appendChild(copyBtn);

      turn.appendChild(traceCard);
      turn.appendChild(bubble);
      turn.appendChild(widgetsBox);
      turn.appendChild(actions);
      inner.appendChild(turn);
      wrap.scrollTop = wrap.scrollHeight;

      return { wrap, turn, traceCard, traceHead, traceList, bubble, widgetsBox, actions, copyBtn };
    }

    // ===== Sessions =====
    async function loadSessions() {
      const box = document.getElementById("sessionList");
      try {
        const data = await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/sessions");
        sessionsCache = data.sessions || [];
        if (!sessionsCache.length) {
          box.innerHTML = '<div style="padding:10px;font-size:12px;color:var(--muted);">暂无历史会话</div>';
          return;
        }
        box.innerHTML = sessionsCache.map((s) => {
          const title = (s.metadata && s.metadata.title) || ("会话 " + s.id.slice(-6));
          const active = s.id === currentSessionId ? " active" : "";
          return '<div class="sess-item' + active + '" data-sid="' + escapeHtml(s.id) + '" onclick="openSession(this.dataset.sid)">' +
            '<span class="sess-title">' + escapeHtml(title) + '</span>' +
            '<button class="sess-del" title="删除会话" data-sid="' + escapeHtml(s.id) + '" onclick="event.stopPropagation();deleteSession(this.dataset.sid)">✕</button>' +
          '</div>';
        }).join("");
      } catch (e) {
        box.innerHTML = '<div style="padding:10px;font-size:12px;color:var(--danger);">' + escapeHtml(e.message) + '</div>';
      }
    }

    function startNewChat() {
      currentSessionId = null;
      document.getElementById("topbarTitle").textContent = "新对话";
      const wrap = document.getElementById("messagesWrap");
      const inner = document.getElementById("msgInner");
      if (inner) inner.remove();
      const welcome = document.getElementById("welcomeBox");
      if (welcome) welcome.classList.remove("hidden");
      loadSessions();
    }

    async function openSession(sessionId) {
      currentSessionId = sessionId;
      const found = sessionsCache.find((s) => s.id === sessionId);
      document.getElementById("topbarTitle").textContent =
        (found && found.metadata && found.metadata.title) || ("会话 " + sessionId.slice(-6));
      loadSessions();

      const innerOld = document.getElementById("msgInner");
      if (innerOld) innerOld.remove();
      const { wrap } = ensureMessageContainer();
      try {
        const data = await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/sessions/" + encodeURIComponent(sessionId) + "/messages");
        const runs = data.runs || [];
        for (const r of runs) {
          const displayPrompt = (r.metadata && r.metadata.displayPrompt) || (r.input && r.input.prompt) || "";
          const attNames = (r.metadata && Array.isArray(r.metadata.attachmentNames)) ? r.metadata.attachmentNames.map((n) => ({ kind: "text", name: n })) : [];
          appendUserTurn(displayPrompt, attNames);

          const ui = createAssistantTurn();
          if (Array.isArray(r.toolAudit) && r.toolAudit.length) {
            ui.traceCard.classList.remove("hidden");
            const durLabel = formatRunDuration(r.metrics?.durationMs || 0);
            const isFailed = r.status === "failed";
            ui.traceHead.innerHTML =
              (isFailed ? SVG_ERR_CIRCLE : SVG_CHECK_CIRCLE) +
              '<span>' + (isFailed ? "执行失败" : "已完成") + durLabel + '</span>' +
              SVG_CHEVRON;
            r.toolAudit.forEach((t) => {
              const row = document.createElement("div");
              row.className = "tool-activity-row" + (t.isError ? " is-error" : "");
              const label = describeToolStep(t.toolName, t.input);
              row.innerHTML =
                '<span class="tool-activity-left">' + (t.isError ? SVG_STEP_ERR : SVG_STEP_OK) + '<span class="tool-activity-desc">' + escapeHtml(label) + '</span></span>' +
                '<span class="tool-activity-meta">' + (t.durationMs ? (t.durationMs / 1000).toFixed(1) + 's' : '') + '</span>';
              ui.traceList.appendChild(row);
            });
          }
          if (r.status === "failed") {
            ui.bubble.classList.remove("hidden");
            ui.bubble.classList.add("error");
            ui.bubble.textContent = "执行失败：" + (r.error?.message || "未知错误");
          } else if (r.outputText) {
            ui.bubble.classList.remove("hidden");
            ui.bubble.innerHTML = renderMarkdown(r.outputText);
            ui.actions.classList.remove("hidden");
            ui.copyBtn.onclick = () => {
              navigator.clipboard?.writeText(r.outputText).then(() => toast("已复制"));
            };
          }
          if (Array.isArray(r.widgets)) {
            r.widgets.forEach((w) => ui.widgetsBox.appendChild(createWidgetElement(w)));
          }
        }
        wrap.scrollTop = wrap.scrollHeight;
      } catch (e) {
        toast("加载历史失败：" + e.message, true);
      }
    }

    async function deleteSession(sessionId) {
      try {
        await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/sessions/" + encodeURIComponent(sessionId), { method: "DELETE" });
        if (currentSessionId === sessionId) startNewChat();
        else loadSessions();
        toast("会话已删除");
      } catch (e) { toast(e.message, true); }
    }

    async function compactCurrentSession() {
      if (!currentSessionId) return toast("请先发送消息建立会话");
      try {
        const res = await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/sessions/" + encodeURIComponent(currentSessionId) + "/compact", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("上下文压缩完成（" + (res.beforeTokens || 0) + " → " + (res.afterTokens || 0) + " tokens）");
      } catch (e) { toast("压缩失败：" + e.message, true); }
    }

    async function cancelActiveRun() {
      if (!activeRunId) return;
      try {
        await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/runs/" + encodeURIComponent(activeRunId) + "/cancel", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("已发送停止指令");
      } catch (e) { toast(e.message, true); }
    }

    function describeToolStep(toolName, inputHint) {
      const name = String(toolName || "").trim();
      const lower = name.toLowerCase();
      if (lower === "consult_agent") {
        if (inputHint?.action === "list" && !inputHint?.target) return "查看可协同的专家 Agent";
        return inputHint?.target ? "协同「" + inputHint.target + "」排查中" : "协同专家 Agent 排查中";
      }
      if (lower === "subagent") return "派生子 Agent 深入分析";
      if (lower === "read_skill") return inputHint?.name ? "读取技能 " + inputHint.name : "读取技能规范";
      if (lower === "tool_search") return "检索可用工具";
      if (lower === "memory_recall") return "检索长期记忆";
      if (lower === "memory_write") return "写入长期记忆";
      if (lower === "show_widget") return "生成可视化图表";
      if (lower === "widget_guidelines") return "加载可视化设计规范";
      if (lower === "sandbox_exec") return "在沙箱中执行脚本";
      if (lower.startsWith("sandbox_")) return "操作沙箱文件";
      const sep = name.indexOf("__");
      if (sep > 0) {
        const srv = name.slice(0, sep);
        const fn = name.slice(sep + 2);
        if (/log|aiops/i.test(srv) || /log/i.test(fn)) return "查询 " + srv + " 线上日志";
        if (/gitlab|git/i.test(srv) || /mr|merge|repo|file|tree/i.test(fn)) return "检索 " + srv + " 代码仓库";
        if (/sql|table|schema|column|index|oracle|mysql|只读|库/i.test(name)) return "查询 " + srv + " 数据库";
        return "调用 " + srv + " (" + fn + ")";
      }
      return name || "执行工具";
    }

    // ===== Send & Stream =====
    async function sendMessage() {
      if (isSending) return;
      const inputEl = document.getElementById("chatInput");
      const rawText = inputEl.value.trim();
      if (!rawText && pendingAttachments.length === 0) return;

      const atts = pendingAttachments.slice();
      pendingAttachments = [];
      renderAttachments();
      inputEl.value = "";

      appendUserTurn(rawText, atts);
      const ui = createAssistantTurn();
      const toolSteps = [];
      const renderedWidgetIds = new Set();
      const startedAt = Date.now();
      let accText = "";
      let isFinished = false;

      // Desktop-client (OpenBot) frameless progress:
      // - Thinking (no tool steps yet): single shimmer line with spinner
      // - Live tool steps streaming: clean frameless live feed (no noisy header box)
      // - Settled: collapses into "已完成（耗时：Xs）" with chevron
      ui.traceCard.classList.remove("hidden");

      const updateTraceHeader = (done, failed) => {
        const elapsedMs = Date.now() - startedAt;
        const durLabel = formatRunDuration(elapsedMs);
        if (done) {
          isFinished = true;
          ui.traceHead.classList.remove("hidden");
          const statusWord = failed ? "执行失败" : "已完成";
          ui.traceHead.innerHTML =
            (failed ? SVG_ERR_CIRCLE : SVG_CHECK_CIRCLE) +
            '<span>' + statusWord + durLabel + '</span>' +
            (toolSteps.length ? SVG_CHEVRON : '');
          ui.traceList.classList.add("hidden");
        } else if (toolSteps.length > 0) {
          // OpenBot live-feed mode: hide header box and show clean frameless step rows directly
          ui.traceHead.classList.add("hidden");
          ui.traceList.classList.remove("hidden");
        } else {
          ui.traceHead.classList.remove("hidden");
          ui.traceList.classList.add("hidden");
          ui.traceHead.innerHTML =
            '<span class="ar-spinner"></span>' +
            '<span class="openbot-shimmer-text">正在思考…</span>';
        }
      };
      updateTraceHeader(false, false);
      const tickTimer = setInterval(() => {
        if (!isFinished) {
          toolSteps.forEach((s) => {
            if (s.status === "running" && s.metaEl) {
              s.metaEl.textContent = ((Date.now() - s.startedAt) / 1000).toFixed(1) + "s";
            }
          });
        }
      }, 400);

      const images = atts
        .filter((a) => a.kind === "image")
        .map((a) => ({ data: a.data, mimeType: a.mimeType }));
      const fileAtts = atts
        .filter((a) => a.kind === "text" || a.kind === "binary")
        .map((a) => a.kind === "binary" ? { name: a.name, contentBase64: a.contentBase64 } : { name: a.name, content: a.text });

      setBusy(true, "处理中...");
      try {
        const res = await fetch("/api/chat/" + encodeURIComponent(AGENT_ID) + "/runs", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "text/event-stream" },
          body: JSON.stringify({
            sessionId: currentSessionId || undefined,
            prompt: rawText || "请分析我上传的附件内容。",
            images: images.length ? images : undefined,
            attachments: fileAtts.length ? fileAtts : undefined,
          }),
        });
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.message || ("HTTP " + res.status));
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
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
            if (evt.runId) activeRunId = evt.runId;
            if (evt.sessionId && !currentSessionId) {
              currentSessionId = evt.sessionId;
              document.getElementById("topbarTitle").textContent = (rawText || atts[0]?.name || "新对话").slice(0, 28);
              loadSessions();
            }

            if (evt.type === "message.delta" && evt.data?.delta) {
              accText += evt.data.delta;
              ui.bubble.classList.remove("hidden");
              ui.bubble.innerHTML = renderMarkdown(accText);
              ui.wrap.scrollTop = ui.wrap.scrollHeight;
            } else if (evt.type === "tool.start") {
              const name = evt.data?.toolName || "tool";
              const label = describeToolStep(name, evt.data?.inputHint);
              const callId = evt.data?.toolCallId || ("t_" + toolSteps.length);
              const row = document.createElement("div");
              row.className = "tool-activity-row is-running";
              row.innerHTML =
                '<span class="tool-activity-left"><span class="ar-spinner"></span><span class="tool-activity-desc openbot-shimmer-text">' + escapeHtml(label) + '</span></span>' +
                '<span class="tool-activity-meta">0.0s</span>';
              const metaEl = row.querySelector(".tool-activity-meta");
              ui.traceList.appendChild(row);
              toolSteps.push({ id: callId, name, label, status: "running", startedAt: Date.now(), row, metaEl });
              updateTraceHeader(false, false);
              ui.wrap.scrollTop = ui.wrap.scrollHeight;
            } else if (evt.type === "tool.end") {
              const callId = evt.data?.toolCallId;
              const step = (callId && toolSteps.find((s) => s.id === callId)) || toolSteps[toolSteps.length - 1];
              if (step) {
                const isErr = Boolean(evt.data?.isError);
                step.status = isErr ? "error" : "ok";
                const sec = ((Date.now() - step.startedAt) / 1000).toFixed(1) + "s";
                step.row.className = "tool-activity-row" + (isErr ? " is-error" : "");
                step.row.innerHTML =
                  '<span class="tool-activity-left">' + (isErr ? SVG_STEP_ERR : SVG_STEP_OK) + '<span class="tool-activity-desc">' + escapeHtml(step.label) + '</span></span>' +
                  '<span class="tool-activity-meta">' + sec + '</span>';
                updateTraceHeader(false, false);
              }
            } else if (evt.type === "context.compacting") {
              const row = document.createElement("div");
              row.className = "tool-activity-row is-running";
              row.innerHTML =
                '<span class="tool-activity-left"><span class="ar-spinner"></span><span class="tool-activity-desc openbot-shimmer-text">自动压缩会话上下文</span></span>' +
                '<span class="tool-activity-meta">0.0s</span>';
              const metaEl = row.querySelector(".tool-activity-meta");
              ui.traceList.appendChild(row);
              toolSteps.push({ id: "compact_" + toolSteps.length, name: "compact", label: "自动压缩会话上下文", status: "running", startedAt: Date.now(), row, metaEl });
              updateTraceHeader(false, false);
            } else if (evt.type === "context.compacted") {
              const step = [...toolSteps].reverse().find((s) => s.name === "compact" && s.status === "running");
              if (step) {
                step.status = "ok";
                step.row.className = "tool-activity-row";
                step.row.innerHTML =
                  '<span class="tool-activity-left">' + SVG_STEP_OK + '<span class="tool-activity-desc">自动压缩会话上下文</span></span>' +
                  '<span class="tool-activity-meta">完成</span>';
                updateTraceHeader(false, false);
              }
            } else if (evt.type === "widget.created" && evt.data?.widget) {
              const w = evt.data.widget;
              if (w.id && !renderedWidgetIds.has(w.id)) {
                renderedWidgetIds.add(w.id);
                ui.widgetsBox.appendChild(createWidgetElement(w));
                ui.wrap.scrollTop = ui.wrap.scrollHeight;
              }
            } else if (evt.type === "run.completed") {
              clearInterval(tickTimer);
              updateTraceHeader(true, false);
              const finalMd = accText || evt.data?.outputText || "";
              if (finalMd) {
                ui.bubble.classList.remove("hidden");
                ui.bubble.innerHTML = renderMarkdown(finalMd);
                ui.actions.classList.remove("hidden");
                ui.copyBtn.onclick = () => {
                  navigator.clipboard?.writeText(finalMd).then(() => toast("已复制"));
                };
              }
              if (Array.isArray(evt.data?.widgets)) {
                evt.data.widgets.forEach((w) => {
                  if (w.id && !renderedWidgetIds.has(w.id)) {
                    renderedWidgetIds.add(w.id);
                    ui.widgetsBox.appendChild(createWidgetElement(w));
                  }
                });
              }
              activeRunId = null;
              setBusy(false, "已完成");
              loadSessions();
              ui.wrap.scrollTop = ui.wrap.scrollHeight;
            } else if (evt.type === "run.failed") {
              clearInterval(tickTimer);
              updateTraceHeader(true, true);
              ui.bubble.classList.remove("hidden");
              ui.bubble.classList.add("error");
              ui.bubble.textContent = "执行失败：" + (evt.data?.error?.message || "未知错误");
              activeRunId = null;
              setBusy(false, "失败");
            } else if (evt.type === "run.cancelled") {
              clearInterval(tickTimer);
              updateTraceHeader(true, false);
              ui.bubble.classList.remove("hidden");
              ui.bubble.textContent = "已停止生成。";
              activeRunId = null;
              setBusy(false, "已停止");
            }
          }
        }
        clearInterval(tickTimer);
        if (isSending) setBusy(false, "空闲");
      } catch (e) {
        clearInterval(tickTimer);
        updateTraceHeader(true, true);
        ui.bubble.classList.remove("hidden");
        ui.bubble.classList.add("error");
        ui.bubble.textContent = "请求失败：" + e.message;
        activeRunId = null;
        setBusy(false, "失败");
      }
    }

    async function doLogout() {
      await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
      window.location.reload();
    }

    // Keyboard, Paste Screenshot, Drag & Drop
    const chatInputEl = document.getElementById("chatInput");
    chatInputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendMessage();
      }
    });
    chatInputEl.addEventListener("paste", (e) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files = [];
      for (const item of items) {
        if (item.kind === "file") {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
      if (files.length) {
        e.preventDefault();
        handleFilesSelected(files);
      }
    });
    const composerBox = document.getElementById("composerBox");
    composerBox.addEventListener("dragover", (e) => {
      e.preventDefault();
      composerBox.classList.add("drag-over");
    });
    composerBox.addEventListener("dragleave", () => composerBox.classList.remove("drag-over"));
    composerBox.addEventListener("drop", (e) => {
      e.preventDefault();
      composerBox.classList.remove("drag-over");
      if (e.dataTransfer?.files?.length) handleFilesSelected(e.dataTransfer.files);
    });

    // ===== Boot =====
    async function boot() {
      const nextUrl = encodeURIComponent(window.location.pathname);
      document.getElementById("casLoginLink").href = "/api/auth/login?next=" + nextUrl;

      try {
        const authRes = await fetch("/api/auth/me");
        const auth = await authRes.json();
        if (auth.casEnabled && !auth.authenticated) {
          document.getElementById("authGate").classList.remove("hidden");
          return;
        }
        if (auth.authenticated && auth.user) {
          currentUser = auth.user;
          document.getElementById("userName").textContent =
            auth.user.nick + (auth.user.workNo ? " (" + auth.user.workNo + ")" : "");
          const av = document.getElementById("userAvatar");
          if (auth.user.avatar) av.innerHTML = '<img src="' + escapeHtml(auth.user.avatar) + '" alt="" />';
          else av.textContent = (auth.user.nick || "U").slice(0, 1).toUpperCase();
          document.getElementById("logoutBtn").classList.remove("hidden");
        }
      } catch {}

      try {
        agentInfo = await api("/api/chat/" + encodeURIComponent(AGENT_ID) + "/info");
        document.title = agentInfo.name + " · Agent 对话";
        const initial = (agentInfo.name || "A").slice(0, 1).toUpperCase();
        document.getElementById("agentIcon").textContent = initial;
        document.getElementById("welcomeIcon").textContent = initial;
        document.getElementById("agentName").textContent = agentInfo.name;
        document.getElementById("welcomeTitle").textContent = "你好，我是 " + agentInfo.name;
        document.getElementById("agentDesc").textContent = agentInfo.description || "随时向我提问，支持上传图片与文档附件";
        document.getElementById("welcomeDesc").textContent = agentInfo.description || "输入问题或添加附件开始对话，支持图表渲染与多轮上下文记忆。";
        document.getElementById("agentModelBadge").textContent = agentInfo.modelId ? ("模型 · " + agentInfo.modelId) : "";
        await loadSessions();
      } catch (e) {
        document.getElementById("welcomeTitle").textContent = "无法加载该 Agent";
        document.getElementById("welcomeDesc").textContent = e.message;
      }
    }

    boot();
  </script>
</body>
</html>`;
}
