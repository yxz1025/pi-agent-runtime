/**
 * Self-contained, offline-ready Admin Console HTML served at GET / and GET /admin.
 * Designed with crisp architectural studio aesthetics, strict 3-step typography,
 * built-in one-key model presets, and a live SSE chat workbench.
 */
export const ADMIN_UI_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>pi-agent-runtime 控制台</title>
  <style>
    :root {
      --bg: #f6f7f5;
      --surface: #ffffff;
      --surface-subtle: #efefe9;
      --border: #dfe2dc;
      --border-strong: #c9cec4;
      --ink: #14171a;
      --muted: #565e66;
      --accent: #0f4c81;
      --accent-hover: #0b3a63;
      --accent-soft: #eaf1f8;
      --ok: #0d7a5f;
      --danger: #b42318;
      --danger-soft: #fef2f2;
      --text-heading: 1.0625rem;
      --text-body: 0.9375rem;
      --text-sm: 0.8125rem;
      --ease: cubic-bezier(0.22, 1, 0.36, 1);
      --font-sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }

    * { box-sizing: border-box; }

    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: var(--font-sans);
      font-size: var(--text-body);
      line-height: 1.55;
      font-variant-numeric: tabular-nums;
      -webkit-font-smoothing: antialiased;
    }

    /* Top bar: single compact line, strong brand wordmark */
    header {
      position: sticky;
      top: 0;
      z-index: 20;
      background: rgba(255, 255, 255, 0.94);
      backdrop-filter: blur(8px);
      border-bottom: 1px solid var(--border);
    }

    .header-inner {
      max-width: 1200px;
      margin: 0 auto;
      padding: 0 24px;
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
    }

    .brand-group {
      display: flex;
      align-items: center;
      gap: 28px;
      min-width: 0;
    }

    .wordmark {
      font-size: 1.125rem;
      font-weight: 700;
      letter-spacing: -0.025em;
      color: var(--ink);
      white-space: nowrap;
    }

    nav.tabs {
      display: flex;
      align-items: stretch;
      gap: 4px;
      height: 60px;
    }

    .tab {
      position: relative;
      background: transparent;
      border: none;
      color: var(--muted);
      font-family: inherit;
      font-size: var(--text-body);
      font-weight: 500;
      padding: 0 14px;
      cursor: pointer;
      white-space: nowrap;
      transition: color 160ms var(--ease);
    }

    .tab:hover { color: var(--ink); }

    .tab.active {
      color: var(--accent);
      font-weight: 600;
    }

    .tab.active::after {
      content: "";
      position: absolute;
      left: 12px;
      right: 12px;
      bottom: 0;
      height: 2px;
      background: var(--accent);
    }

    .header-right {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .runtime-meta {
      font-size: var(--text-sm);
      color: var(--muted);
      white-space: nowrap;
    }

    .key-form {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    /* Controls */
    input, select, textarea {
      background: var(--surface);
      color: var(--ink);
      border: 1px solid var(--border-strong);
      border-radius: 6px;
      padding: 8px 11px;
      font-size: var(--text-sm);
      font-family: inherit;
      transition: border-color 160ms var(--ease), box-shadow 160ms var(--ease);
    }

    input:focus, select:focus, textarea:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
    }

    textarea {
      width: 100%;
      resize: vertical;
      font-family: var(--font-mono);
      line-height: 1.5;
    }

    button {
      font-family: inherit;
      font-size: var(--text-sm);
      font-weight: 600;
      border-radius: 6px;
      padding: 8px 14px;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background-color 160ms var(--ease), border-color 160ms var(--ease), color 160ms var(--ease);
    }

    button.primary {
      background: var(--accent);
      color: #ffffff;
    }

    button.primary:hover { background: var(--accent-hover); }
    button.primary:disabled { opacity: 0.5; cursor: not-allowed; }

    button.secondary {
      background: var(--surface);
      color: var(--ink);
      border-color: var(--border-strong);
    }

    button.secondary:hover {
      border-color: var(--accent);
      color: var(--accent);
    }

    button.ghost {
      background: transparent;
      color: var(--muted);
      padding: 6px 10px;
    }

    button.ghost:hover { color: var(--ink); background: var(--surface-subtle); }

    button.danger {
      background: transparent;
      color: var(--danger);
      border-color: rgba(180, 35, 24, 0.35);
    }

    button.danger:hover { background: var(--danger-soft); }

    /* Main workspace */
    main {
      max-width: 1200px;
      margin: 0 auto;
      padding: 24px 24px 56px;
    }

    .sheet {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
    }

    .section-block {
      padding: 24px;
      border-bottom: 1px solid var(--border);
    }

    .section-block:last-child { border-bottom: none; }

    h1, h2 {
      margin: 0 0 6px;
      font-size: var(--text-heading);
      font-weight: 650;
      letter-spacing: -0.015em;
      color: var(--ink);
    }

    .section-desc {
      margin: 0 0 18px;
      font-size: var(--text-sm);
      color: var(--muted);
    }

    .grid-2 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
      gap: 14px;
    }

    .field {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .field label {
      font-size: var(--text-sm);
      font-weight: 500;
      color: var(--ink);
    }

    .actions {
      display: flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 14px;
    }

    /* Model preset rows: flat hairline rows, zero nested card cages */
    .preset-list {
      border-top: 1px solid var(--border);
    }

    .preset-row {
      display: grid;
      grid-template-columns: minmax(180px, 1.1fr) minmax(170px, 1fr) minmax(210px, 1.3fr) auto;
      align-items: center;
      gap: 12px;
      padding: 14px 0;
      border-bottom: 1px solid var(--border);
    }

    .preset-info strong {
      display: block;
      font-size: var(--text-body);
      font-weight: 600;
      color: var(--ink);
    }

    .preset-sub {
      font-size: var(--text-sm);
      color: var(--muted);
    }

    .state-ok { color: var(--ok); font-weight: 600; }
    .state-accent { color: var(--accent); font-weight: 600; }
    .state-err { color: var(--danger); font-weight: 600; }
    .muted { color: var(--muted); font-size: var(--text-sm); }

    .preset-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      justify-content: flex-end;
    }

    /* Flat list rows for MCP & Skills */
    .flat-row {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding: 14px 0;
      border-bottom: 1px solid var(--border);
    }

    .flat-row:last-child { border-bottom: none; }

    .flat-row strong {
      font-size: var(--text-body);
      font-weight: 600;
    }

    details.advanced-panel summary {
      cursor: pointer;
      font-size: var(--text-body);
      font-weight: 600;
      color: var(--ink);
      list-style: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    details.advanced-panel summary::-webkit-details-marker { display: none; }

    /* Chat Workbench */
    .workbench {
      display: grid;
      grid-template-columns: 280px 1fr;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      min-height: 620px;
      overflow: hidden;
    }

    .workbench-rail {
      background: var(--surface-subtle);
      border-right: 1px solid var(--border);
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .workbench-main {
      display: flex;
      flex-direction: column;
      min-width: 0;
      height: 620px;
    }

    .workbench-bar {
      padding: 14px 20px;
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .chat-stream {
      flex: 1;
      overflow-y: auto;
      padding: 20px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }

    .msg {
      max-width: 78ch;
      font-size: var(--text-body);
      white-space: pre-wrap;
      word-break: break-word;
    }

    .msg.user {
      align-self: flex-end;
      background: var(--accent);
      color: #ffffff;
      padding: 10px 14px;
      border-radius: 10px 10px 2px 10px;
    }

    .msg.assistant {
      align-self: flex-start;
      background: var(--bg);
      color: var(--ink);
      border: 1px solid var(--border);
      padding: 12px 15px;
      border-radius: 10px 10px 10px 2px;
    }

    .msg.system {
      align-self: flex-start;
      font-size: var(--text-sm);
      color: var(--muted);
      padding: 6px 0;
      border-left: 2px solid var(--border-strong);
      padding-left: 10px;
    }

    .msg.error {
      align-self: flex-start;
      font-size: var(--text-sm);
      color: var(--danger);
      background: var(--danger-soft);
      border: 1px solid rgba(180, 35, 24, 0.25);
      padding: 10px 14px;
      border-radius: 8px;
    }

    .composer {
      border-top: 1px solid var(--border);
      padding: 14px 20px;
      background: var(--surface);
      display: flex;
      gap: 10px;
      align-items: flex-end;
    }

    .composer textarea {
      flex: 1;
      min-height: 44px;
      max-height: 140px;
      font-family: var(--font-sans);
      font-size: var(--text-body);
    }

    .check-list {
      display: flex;
      flex-direction: column;
      gap: 7px;
      max-height: 132px;
      overflow-y: auto;
    }

    .check-item {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: var(--text-sm);
      color: var(--ink);
      cursor: pointer;
    }

    .hidden { display: none !important; }

    code {
      font-family: var(--font-mono);
      font-size: var(--text-sm);
      background: var(--surface-subtle);
      padding: 1px 5px;
      border-radius: 4px;
    }

    #toast {
      position: fixed;
      right: 24px;
      bottom: 24px;
      padding: 10px 16px;
      border-radius: 8px;
      background: var(--ink);
      color: #ffffff;
      font-size: var(--text-sm);
      font-weight: 500;
      box-shadow: 0 10px 28px rgba(20, 23, 26, 0.22);
      display: none;
      z-index: 40;
    }

    #toast.error { background: var(--danger); }

    @media (max-width: 900px) {
      .header-inner { height: auto; padding: 12px 16px; flex-wrap: wrap; }
      nav.tabs { height: 42px; overflow-x: auto; }
      .preset-row { grid-template-columns: 1fr; gap: 8px; }
      .preset-actions { justify-content: flex-start; }
      .workbench { grid-template-columns: 1fr; }
      .workbench-rail { border-right: none; border-bottom: 1px solid var(--border); }
      .workbench-main { height: 520px; }
    }

    @media (prefers-reduced-motion: reduce) {
      *, *::before, *::after { transition-duration: 0.01ms !important; }
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <div class="brand-group">
        <span class="wordmark">pi-agent-runtime</span>
        <nav class="tabs" aria-label="主导航">
          <button class="tab active" data-tab="chat" onclick="switchTab('chat')">在线调试</button>
          <button class="tab" data-tab="models" onclick="switchTab('models')">模型配置</button>
          <button class="tab" data-tab="mcps" onclick="switchTab('mcps')">MCP 配置</button>
          <button class="tab" data-tab="skills" onclick="switchTab('skills')">技能配置</button>
        </nav>
      </div>
      <div class="header-right">
        <span id="healthText" class="runtime-meta">连接中...</span>
        <div class="key-form">
          <input id="apiKeyInput" type="password" placeholder="RUNTIME_API_KEY" style="width:170px" />
          <button class="secondary" onclick="saveApiKey()">应用</button>
        </div>
      </div>
    </div>
  </header>

  <main>
    <!-- 1. Chat Playground -->
    <section id="tab-chat">
      <div class="workbench">
        <aside class="workbench-rail">
          <div>
            <h2>会话参数</h2>
            <p class="muted" id="activeModelSummary" style="margin:4px 0 0">默认模型加载中...</p>
          </div>

          <div class="field">
            <label for="chatSessionId">会话 ID</label>
            <input id="chatSessionId" readonly placeholder="首条消息自动创建" />
          </div>

          <div class="field">
            <label for="chatProviderSelect">临时切换模型（可选）</label>
            <select id="chatProviderSelect" onchange="syncChatModelPlaceholder()">
              <option value="">跟随默认模型</option>
            </select>
            <input id="chatModelInput" placeholder="模型 ID（留空使用该厂商默认）" />
          </div>

          <div class="field">
            <label>挂载技能 (Skills)</label>
            <div id="chatSkillsChecks" class="check-list muted">加载中...</div>
          </div>

          <div class="field">
            <label>挂载工具 (MCP)</label>
            <div id="chatMcpsChecks" class="check-list muted">加载中...</div>
          </div>

          <div class="field">
            <label>上下文水位</label>
            <div id="chatContextInfo" class="muted">尚未建立会话</div>
            <div class="actions" style="margin-top:6px">
              <button class="secondary" onclick="resetChatSession()">新建会话</button>
              <button class="secondary" onclick="compactChatSession()">压缩上下文</button>
            </div>
          </div>
        </aside>

        <div class="workbench-main">
          <div class="workbench-bar">
            <div>
              <strong style="font-size:var(--text-body)">实时对话验证</strong>
              <span id="chatRunStatus" class="muted" style="margin-left:10px">空闲</span>
            </div>
            <div class="actions" style="margin-top:0">
              <button class="ghost" onclick="inspectChatContext()">刷新水位</button>
              <button id="chatCancelBtn" class="danger hidden" onclick="cancelActiveRun()">停止生成</button>
            </div>
          </div>

          <div id="chatMessages" class="chat-stream">
            <div class="msg system">选择已配置密钥的模型，直接发送消息验证流式回复、MCP 工具调用、人工审批与上下文压缩。</div>
          </div>

          <div class="composer">
            <textarea id="chatPrompt" rows="2" placeholder="输入测试消息，按 Cmd/Ctrl + Enter 发送" onkeydown="handleChatKeydown(event)"></textarea>
            <button id="chatSendBtn" class="primary" onclick="sendChatMessage()">发送</button>
          </div>
        </div>
      </div>
    </section>

    <!-- 2. Models Configuration -->
    <section id="tab-models" class="hidden">
      <div class="sheet">
        <div class="section-block">
          <h2>常用模型快速配置</h2>
          <p class="section-desc">内置主流厂商地址与上下文窗口参数，填入 API Key 即可使用。当前默认：<strong id="currentDefaultLabel">加载中...</strong></p>
          <div id="presetsContainer" class="preset-list">
            <div class="muted" style="padding:14px 0">加载内置模型列表...</div>
          </div>
        </div>

        <div class="section-block">
          <details class="advanced-panel">
            <summary>
              <span>自定义 OpenAI 兼容网关（私有 vLLM / OneAPI / LiteLLM）</span>
              <span class="muted">展开配置</span>
            </summary>
            <div style="margin-top:16px">
              <div class="grid-2">
                <div class="field">
                  <label for="provKey">Provider 标识</label>
                  <input id="provKey" placeholder="openai-compatible" />
                </div>
                <div class="field">
                  <label for="provModel">模型 ID</label>
                  <input id="provModel" placeholder="qwen2.5-72b-instruct" />
                </div>
                <div class="field">
                  <label for="provBaseUrl">Base URL</label>
                  <input id="provBaseUrl" placeholder="https://gateway.internal/v1" />
                </div>
                <div class="field">
                  <label for="provApiKey">API Key（留空保持已存密钥）</label>
                  <input id="provApiKey" type="password" placeholder="sk-..." />
                </div>
                <div class="field">
                  <label for="provCtx">Context Window</label>
                  <input id="provCtx" type="number" placeholder="128000" />
                </div>
                <div class="field">
                  <label for="provMaxOut">Max Output Tokens</label>
                  <input id="provMaxOut" type="number" placeholder="8192" />
                </div>
              </div>
              <div class="actions">
                <button class="primary" onclick="saveCustomProvider(true)">保存并设为默认</button>
                <button class="secondary" onclick="saveCustomProvider(false)">仅保存网关</button>
              </div>
            </div>
          </details>
        </div>
      </div>
    </section>

    <!-- 3. MCP Configuration -->
    <section id="tab-mcps" class="hidden">
      <div class="sheet">
        <div class="section-block">
          <h2>注册 MCP Server</h2>
          <p class="section-desc">连接知识库、经营指标、ERP 或自定义工具服务，保存后可在会话中按需挂载。</p>
          <div class="grid-2">
            <div class="field">
              <label for="mcpId">MCP 标识</label>
              <input id="mcpId" placeholder="knowledge-base-mcp" />
            </div>
            <div class="field">
              <label for="mcpTransport">传输协议</label>
              <select id="mcpTransport" onchange="toggleMcpFields()">
                <option value="http">Streamable HTTP (http)</option>
                <option value="sse">SSE (sse)</option>
                <option value="stdio">本地命令 (stdio，需开启白名单)</option>
              </select>
            </div>
            <div class="field" id="mcpUrlWrap">
              <label for="mcpUrl">服务地址 (URL)</label>
              <input id="mcpUrl" placeholder="https://mcp.internal/mcp" />
            </div>
            <div class="field hidden" id="mcpCmdWrap">
              <label for="mcpCmd">可执行命令</label>
              <input id="mcpCmd" placeholder="npx" />
            </div>
            <div class="field hidden" id="mcpArgsWrap">
              <label for="mcpArgs">命令参数 (JSON 数组)</label>
              <input id="mcpArgs" placeholder='["-y", "@modelcontextprotocol/server-everything"]' />
            </div>
            <div class="field">
              <label for="mcpExposure">工具暴露模式</label>
              <select id="mcpExposure">
                <option value="immediate">immediate（直接暴露全部工具）</option>
                <option value="deferred">deferred（通过 tool_search 按需发现）</option>
              </select>
            </div>
            <div class="field">
              <label for="mcpDesc">说明（可选）</label>
              <input id="mcpDesc" placeholder="例如：企业只读经营指标查询" />
            </div>
          </div>
          <div class="field" style="margin-top:12px">
            <label for="mcpHeaders">请求头 Headers（JSON 对象，可选，落库加密存储）</label>
            <textarea id="mcpHeaders" rows="2" placeholder='{"Authorization": "Bearer ..."}'></textarea>
          </div>
          <div class="actions">
            <button class="primary" onclick="saveMcp()">保存 MCP</button>
          </div>
        </div>

        <div class="section-block">
          <h2>已注册服务</h2>
          <div id="mcpsList" class="muted">加载中...</div>
        </div>
      </div>
    </section>

    <!-- 4. Skills Configuration -->
    <section id="tab-skills" class="hidden">
      <div class="sheet">
        <div class="section-block">
          <h2>上传本地技能包</h2>
          <p class="section-desc">直接选择本机已有的技能文件夹（含 SKILL.md 与 scripts/* 等全部文件）或单个 SKILL.md 文件，上传后自动存入对象存储与数据库，多实例与沙箱即时同步。</p>
          <div class="grid-2">
            <div class="field">
              <label for="uploadSkillName">安装后的技能名称（选文件夹自动识别）</label>
              <input id="uploadSkillName" placeholder="例如：deep-research" />
            </div>
            <div class="field">
              <label for="uploadSkillFolder">选择本地技能文件夹</label>
              <input id="uploadSkillFolder" type="file" webkitdirectory directory multiple onchange="handleSkillFilesPicked(this.files, true)" />
            </div>
            <div class="field">
              <label for="uploadSkillFiles">或选择单个 / 多个文件（如 SKILL.md）</label>
              <input id="uploadSkillFiles" type="file" multiple onchange="handleSkillFilesPicked(this.files, false)" />
            </div>
          </div>
          <div id="uploadSkillPreview" class="muted" style="margin-top:10px">尚未选择文件</div>
          <div class="actions">
            <button id="uploadSkillBtn" class="primary" onclick="uploadSkillPackage()" disabled>上传并安装技能</button>
            <button class="secondary" onclick="clearSkillUpload()">清空选择</button>
          </div>
        </div>

        <div class="section-block">
          <h2>在线编写技能 (SKILL.md)</h2>
          <p class="section-desc">适合快速新建或微调单文件技能；保存后自动同步至共享存储并广播全集群热刷新。</p>
          <div class="grid-2">
            <div class="field">
              <label for="skillName">技能名称</label>
              <input id="skillName" placeholder="structured-report" />
            </div>
            <div class="field">
              <label for="skillTags">标签（逗号分隔）</label>
              <input id="skillTags" placeholder="analysis, reporting" />
            </div>
          </div>
          <div class="field" style="margin-top:12px">
            <label for="skillDesc">触发描述</label>
            <input id="skillDesc" placeholder="向 Agent 说明何时激活此技能" />
          </div>
          <div class="field" style="margin-top:12px">
            <label for="skillBody">执行步骤 (Markdown)</label>
            <textarea id="skillBody" rows="8" placeholder="# Procedure&#10;1. ..."></textarea>
          </div>
          <div class="actions">
            <button class="primary" onclick="saveSkill()">保存并生效</button>
            <button class="secondary" onclick="reloadSkills()">重新扫描目录</button>
            <label class="check-item" style="margin-left:8px">
              <input id="skillDisabled" type="checkbox" /> 禁用该技能
            </label>
          </div>
        </div>

        <div class="section-block">
          <h2>已加载技能</h2>
          <div id="skillsList" class="muted">加载中...</div>
        </div>
      </div>
    </section>
  </main>

  <div id="toast"></div>

  <script>
    const apiKeyEl = document.getElementById("apiKeyInput");
    apiKeyEl.value = sessionStorage.getItem("ar_api_key") || "";

    let modelSettingsCache = null;
    let activeRunId = "";
    let chatSending = false;

    function escapeHtml(str) {
      return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
    }

    function toast(msg, isError = false) {
      const el = document.getElementById("toast");
      el.textContent = msg;
      el.className = isError ? "error" : "";
      el.style.display = "block";
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => { el.style.display = "none"; }, 3200);
    }

    function saveApiKey() {
      sessionStorage.setItem("ar_api_key", apiKeyEl.value.trim());
      toast("API Key 已应用于当前会话");
      loadAll();
    }

    async function api(path, opts = {}) {
      const key = sessionStorage.getItem("ar_api_key") || "";
      const headers = { "content-type": "application/json", ...(opts.headers || {}) };
      if (key) headers["authorization"] = "Bearer " + key;
      const res = await fetch(path, { ...opts, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error?.message || ("HTTP " + res.status));
      return data;
    }

    function switchTab(name) {
      document.querySelectorAll(".tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === name);
      });
      ["chat", "models", "mcps", "skills"].forEach((t) => {
        document.getElementById("tab-" + t).classList.toggle("hidden", t !== name);
      });
    }

    function toggleMcpFields() {
      const isStdio = document.getElementById("mcpTransport").value === "stdio";
      document.getElementById("mcpUrlWrap").classList.toggle("hidden", isStdio);
      document.getElementById("mcpCmdWrap").classList.toggle("hidden", !isStdio);
      document.getElementById("mcpArgsWrap").classList.toggle("hidden", !isStdio);
    }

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

    async function loadModels() {
      const container = document.getElementById("presetsContainer");
      try {
        const data = await api("/v1/models/settings");
        modelSettingsCache = data;

        const defText = (data.defaultProvider || "-") + " / " + (data.defaultModelId || "-");
        document.getElementById("currentDefaultLabel").textContent = defText;
        document.getElementById("activeModelSummary").textContent = "当前默认：" + defText;

        const presets = data.presets || [];
        const savedMap = data.providers || {};

        container.innerHTML = presets.map((p) => {
          const saved = savedMap[p.provider] || {};
          const isDefault = data.defaultProvider === p.provider;
          const activeModel = saved.defaultModel || (isDefault ? data.defaultModelId : p.defaultModel);
          const modelOptions = Array.from(new Set([activeModel, ...p.models].filter(Boolean)));
          const statusParts = [];
          if (isDefault) statusParts.push('<span class="state-accent">当前默认</span>');
          if (!p.requiresApiKey) statusParts.push('<span class="state-ok">无需密钥</span>');
          else if (saved.hasApiKey) statusParts.push('<span class="state-ok">已配置密钥</span>');
          else statusParts.push('<span>未配置密钥</span>');

          return \`
            <div class="preset-row">
              <div class="preset-info">
                <strong>\${escapeHtml(p.label)}</strong>
                <div class="preset-sub">\${statusParts.join(" · ")} · \${Math.round(p.contextWindow / 1000)}k 上下文</div>
              </div>
              <select id="preset-model-\${escapeHtml(p.provider)}">
                \${modelOptions.map((m) => \`<option value="\${escapeHtml(m)}" \${m === activeModel ? "selected" : ""}>\${escapeHtml(m)}</option>\`).join("")}
              </select>
              <input id="preset-key-\${escapeHtml(p.provider)}" type="password" placeholder="\${!p.requiresApiKey ? "本地运行无需 API Key" : (saved.hasApiKey ? "已保存密钥（留空保持不变）" : "粘贴 API Key")}" \${!p.requiresApiKey ? "disabled" : ""} />
              <div class="preset-actions">
                <button class="primary" onclick="savePreset('\${escapeHtml(p.provider)}', true)">保存并设为默认</button>
                <button class="secondary" onclick="savePreset('\${escapeHtml(p.provider)}', false)">保存</button>
              </div>
            </div>
          \`;
        }).join("");

        // Populate chat quick-switch dropdown
        const chatSel = document.getElementById("chatProviderSelect");
        const prevVal = chatSel.value;
        const customKeys = Object.keys(savedMap).filter((k) => !presets.some((p) => p.provider === k));
        chatSel.innerHTML = '<option value="">跟随默认模型</option>' +
          presets.map((p) => \`<option value="\${escapeHtml(p.provider)}">\${escapeHtml(p.label)} (\${escapeHtml(p.provider)})</option>\`).join("") +
          customKeys.map((k) => \`<option value="\${escapeHtml(k)}">自定义 (\${escapeHtml(k)})</option>\`).join("");
        chatSel.value = prevVal;
      } catch (e) {
        container.innerHTML = '<div class="state-err" style="padding:12px 0">' + escapeHtml(e.message) + '</div>';
      }
    }

    function syncChatModelPlaceholder() {
      const prov = document.getElementById("chatProviderSelect").value;
      const input = document.getElementById("chatModelInput");
      if (!prov || !modelSettingsCache) {
        input.placeholder = "模型 ID（留空跟随默认）";
        return;
      }
      const preset = (modelSettingsCache.presets || []).find((p) => p.provider === prov);
      const saved = (modelSettingsCache.providers || {})[prov];
      const suggested = saved?.defaultModel || preset?.defaultModel || "";
      input.placeholder = suggested ? ("留空使用 " + suggested) : "模型 ID";
    }

    async function savePreset(provider, makeDefault) {
      const presets = modelSettingsCache?.presets || [];
      const preset = presets.find((p) => p.provider === provider);
      const modelId = document.getElementById("preset-model-" + provider)?.value || preset?.defaultModel || "";
      const keyInput = document.getElementById("preset-key-" + provider);
      const apiKey = keyInput ? keyInput.value.trim() : "";

      const body = {
        providers: {
          [provider]: {
            provider,
            defaultModel: modelId,
            baseUrl: preset?.baseUrl,
            contextWindow: preset?.contextWindow,
            maxOutputTokens: preset?.maxOutputTokens,
            ...(apiKey ? { apiKey } : {}),
          },
        },
        ...(makeDefault ? { defaultProvider: provider, defaultModelId: modelId } : {}),
      };

      try {
        await api("/v1/models/settings", { method: "PUT", body: JSON.stringify(body) });
        if (keyInput) keyInput.value = "";
        toast(makeDefault ? (provider + " / " + modelId + " 已设为默认模型") : (provider + " 配置已保存"));
        loadModels();
      } catch (e) { toast(e.message, true); }
    }

    async function saveCustomProvider(makeDefault) {
      const key = document.getElementById("provKey").value.trim() || "openai-compatible";
      const modelId = document.getElementById("provModel").value.trim();
      const baseUrl = document.getElementById("provBaseUrl").value.trim();
      const apiKey = document.getElementById("provApiKey").value.trim();
      const contextWindow = Number(document.getElementById("provCtx").value) || undefined;
      const maxOutputTokens = Number(document.getElementById("provMaxOut").value) || undefined;

      if (!modelId || !baseUrl) {
        return toast("请填写模型 ID 和 Base URL", true);
      }

      try {
        await api("/v1/models/settings", {
          method: "PUT",
          body: JSON.stringify({
            providers: {
              [key]: {
                provider: key,
                defaultModel: modelId,
                baseUrl,
                ...(apiKey ? { apiKey } : {}),
                contextWindow,
                maxOutputTokens,
              },
            },
            ...(makeDefault ? { defaultProvider: key, defaultModelId: modelId } : {}),
          }),
        });
        document.getElementById("provApiKey").value = "";
        toast("自定义网关 " + key + " 已保存");
        loadModels();
      } catch (e) { toast(e.message, true); }
    }

    async function loadMcps() {
      const container = document.getElementById("mcpsList");
      try {
        const data = await api("/v1/mcps");
        const list = data.mcps || [];
        if (!list.length) {
          container.innerHTML = '<div class="muted">暂无已注册 MCP Server</div>';
        } else {
          container.innerHTML = list.map((m) => \`
            <div class="flat-row">
              <div>
                <strong>\${escapeHtml(m.id)}</strong>
                <div class="muted">\${escapeHtml(m.transport)} · \${escapeHtml(m.exposure || "immediate")} · \${escapeHtml(m.url || m.command || "")} \${m.description ? "· " + escapeHtml(m.description) : ""}</div>
                <div class="muted" id="mcp-probe-\${escapeHtml(m.id)}">Headers: \${(m.headerKeys || []).join(", ") || "无"}</div>
              </div>
              <div class="actions" style="margin-top:0">
                <button class="secondary" onclick="probeMcp('\${escapeHtml(m.id)}')">探活</button>
                <button class="danger" onclick="deleteMcp('\${escapeHtml(m.id)}')">删除</button>
              </div>
            </div>
          \`).join("");
        }
        renderChatMcps(list);
      } catch (e) {
        container.innerHTML = '<div class="state-err">' + escapeHtml(e.message) + '</div>';
      }
    }

    async function saveMcp() {
      const id = document.getElementById("mcpId").value.trim();
      if (!id) return toast("请填写 MCP 标识", true);
      const transport = document.getElementById("mcpTransport").value;
      let headers;
      const rawHeaders = document.getElementById("mcpHeaders").value.trim();
      if (rawHeaders) {
        try { headers = JSON.parse(rawHeaders); } catch { return toast("Headers 不是合法 JSON", true); }
      }
      let args;
      const rawArgs = document.getElementById("mcpArgs").value.trim();
      if (rawArgs) {
        try { args = JSON.parse(rawArgs); } catch { return toast("Args 不是合法 JSON 数组", true); }
      }
      try {
        await api("/v1/mcps/" + encodeURIComponent(id), {
          method: "PUT",
          body: JSON.stringify({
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
        if (el) el.innerHTML = '<span class="state-ok">在线（' + res.toolCount + ' 个工具）：' + escapeHtml((res.tools || []).join(", ")) + '</span>';
      } catch (e) {
        if (el) el.innerHTML = '<span class="state-err">探活失败：' + escapeHtml(e.message) + '</span>';
      }
    }

    async function deleteMcp(id) {
      try {
        await api("/v1/mcps/" + encodeURIComponent(id), { method: "DELETE" });
        toast("已删除 MCP " + id);
        loadMcps();
      } catch (e) { toast(e.message, true); }
    }

    async function loadSkills() {
      const container = document.getElementById("skillsList");
      try {
        const data = await api("/v1/skills?includeDisabled=true");
        const list = data.skills || [];
        if (!list.length) {
          container.innerHTML = '<div class="muted">暂无已加载技能</div>';
        } else {
          container.innerHTML = list.map((s) => \`
            <div class="flat-row">
              <div>
                <strong>\${escapeHtml(s.name)}</strong>
                <span class="muted" style="margin-left:8px">\${s.disabled ? "已禁用" : "已启用"}</span>
                <div class="muted">\${escapeHtml(s.description || "无描述")}</div>
                <div class="muted">标签：\${escapeHtml((s.tags || []).join(", ") || "无")} · 路径：<code>\${escapeHtml(s.filePath)}</code></div>
              </div>
              <div class="actions" style="margin-top:0">
                <button class="secondary" onclick="editSkill('\${escapeHtml(s.name)}')">编辑</button>
                <button class="danger" onclick="deleteSkill('\${escapeHtml(s.name)}')">删除</button>
              </div>
            </div>
          \`).join("");
        }
        renderChatSkills(list.filter((s) => !s.disabled));
      } catch (e) {
        container.innerHTML = '<div class="state-err">' + escapeHtml(e.message) + '</div>';
      }
    }

    async function editSkill(name) {
      try {
        const doc = await api("/v1/skills/" + encodeURIComponent(name));
        document.getElementById("skillName").value = doc.name;
        document.getElementById("skillDesc").value = doc.description || "";
        document.getElementById("skillTags").value = (doc.tags || []).join(", ");
        document.getElementById("skillBody").value = doc.body || "";
        document.getElementById("skillDisabled").checked = Boolean(doc.disabled);
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch (e) { toast(e.message, true); }
    }

    async function saveSkill() {
      const name = document.getElementById("skillName").value.trim();
      if (!name) return toast("请填写技能名称", true);
      const tags = document.getElementById("skillTags").value.split(",").map((t) => t.trim()).filter(Boolean);
      try {
        await api("/v1/skills/" + encodeURIComponent(name), {
          method: "PUT",
          body: JSON.stringify({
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

    let pendingSkillFiles = [];

    function handleSkillFilesPicked(fileList, isFolder) {
      const files = Array.from(fileList || []).filter((f) => {
        const rel = (f.webkitRelativePath || f.name).replace(/\\\\/g, "/");
        return !rel.includes("/.git/") && !rel.endsWith("/.DS_Store") && f.name !== ".DS_Store";
      });
      if (!files.length) {
        clearSkillUpload();
        return;
      }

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

      const totalBytes = pendingSkillFiles.reduce((sum, item) => sum + item.file.size, 0);
      const previewNames = pendingSkillFiles.slice(0, 6).map((item) => item.path).join(", ");
      const extra = pendingSkillFiles.length > 6 ? (" 等共 " + pendingSkillFiles.length + " 个文件") : ("（共 " + pendingSkillFiles.length + " 个文件）");
      document.getElementById("uploadSkillPreview").textContent =
        "已选择：" + previewNames + extra + " · " + (totalBytes / 1024).toFixed(1) + " KB";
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
          const result = String(reader.result || "");
          const idx = result.indexOf(",");
          resolve(idx >= 0 ? result.slice(idx + 1) : result);
        };
        reader.onerror = () => reject(new Error("读取文件失败: " + file.name));
        reader.readAsDataURL(file);
      });
    }

    async function uploadSkillPackage() {
      const name = document.getElementById("uploadSkillName").value.trim();
      if (!name) return toast("请填写技能名称", true);
      if (!pendingSkillFiles.length) return toast("请先选择技能文件夹或文件", true);

      const btn = document.getElementById("uploadSkillBtn");
      btn.disabled = true;
      btn.textContent = "上传中...";
      try {
        const encodedFiles = [];
        for (const item of pendingSkillFiles) {
          const contentBase64 = await fileToBase64(item.file);
          encodedFiles.push({ path: item.path, contentBase64 });
        }
        await api("/v1/skills/" + encodeURIComponent(name) + "/package", {
          method: "POST",
          body: JSON.stringify({ files: encodedFiles }),
        });
        toast("技能包 " + name + " 安装成功（" + encodedFiles.length + " 个文件）");
        document.getElementById("uploadSkillName").value = "";
        clearSkillUpload();
        loadSkills();
        loadHealth();
      } catch (e) {
        toast(e.message, true);
      } finally {
        btn.textContent = "上传并安装技能";
        btn.disabled = pendingSkillFiles.length === 0;
      }
    }

    function renderChatSkills(list) {
      const wrap = document.getElementById("chatSkillsChecks");
      wrap.innerHTML = list.length
        ? list.map((s) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(s.name) + '" /> ' + escapeHtml(s.name) + '</label>').join("")
        : '<span class="muted">无可用技能</span>';
    }

    function renderChatMcps(list) {
      const wrap = document.getElementById("chatMcpsChecks");
      wrap.innerHTML = list.length
        ? list.map((m) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(m.id) + '" /> ' + escapeHtml(m.id) + '</label>').join("")
        : '<span class="muted">无已注册 MCP</span>';
    }

    function getCheckedValues(containerId) {
      return Array.from(document.querySelectorAll("#" + containerId + " input:checked")).map((el) => el.value);
    }

    function appendChatMsg(role, text) {
      const box = document.getElementById("chatMessages");
      const div = document.createElement("div");
      div.className = "msg " + role;
      div.textContent = text;
      box.appendChild(div);
      box.scrollTop = box.scrollHeight;
      return div;
    }

    function resetChatSession() {
      document.getElementById("chatSessionId").value = "";
      document.getElementById("chatContextInfo").textContent = "尚未建立会话";
      document.getElementById("chatMessages").innerHTML =
        '<div class="msg system">已重置会话，发送下一条消息将自动创建新会话。</div>';
    }

    function setChatBusy(busy, statusText) {
      chatSending = busy;
      document.getElementById("chatSendBtn").disabled = busy;
      document.getElementById("chatCancelBtn").classList.toggle("hidden", !busy);
      document.getElementById("chatRunStatus").textContent = statusText || (busy ? "运行中" : "空闲");
    }

    function handleChatKeydown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        sendChatMessage();
      }
    }

    async function inspectChatContext() {
      const sid = document.getElementById("chatSessionId").value.trim();
      if (!sid) return toast("请先发送消息建立会话", true);
      try {
        const b = await api("/v1/sessions/" + encodeURIComponent(sid) + "/context");
        const pct = Math.round((b.utilization || 0) * 100);
        document.getElementById("chatContextInfo").textContent =
          b.inputTokens + " / " + b.safeInputTokens + " tokens (" + pct + "%)";
      } catch (e) { toast(e.message, true); }
    }

    async function compactChatSession() {
      const sid = document.getElementById("chatSessionId").value.trim();
      if (!sid) return toast("请先发送消息建立会话", true);
      try {
        const res = await api("/v1/sessions/" + encodeURIComponent(sid) + "/compact", {
          method: "POST",
          body: JSON.stringify({}),
        });
        toast("压缩完成：" + res.outcome);
        appendChatMsg("system", "上下文压缩：" + res.outcome + "（" + res.beforeTokens + " -> " + res.afterTokens + " tokens）");
        inspectChatContext();
      } catch (e) { toast(e.message, true); }
    }

    async function cancelActiveRun() {
      if (!activeRunId) return;
      try {
        await api("/v1/runs/" + encodeURIComponent(activeRunId) + "/cancel", { method: "POST" });
        toast("已发送停止信号");
      } catch (e) { toast(e.message, true); }
    }

    async function approvePendingRun(runId, approved) {
      try {
        await api("/v1/runs/" + encodeURIComponent(runId) + "/approve", {
          method: "POST",
          body: JSON.stringify({ approved, approverId: "admin-ui" }),
        });
        toast(approved ? "已批准执行" : "已拒绝执行");
      } catch (e) { toast(e.message, true); }
    }

    async function sendChatMessage() {
      if (chatSending) return;
      const promptEl = document.getElementById("chatPrompt");
      const prompt = promptEl.value.trim();
      if (!prompt) return;

      promptEl.value = "";
      appendChatMsg("user", prompt);
      const assistantEl = appendChatMsg("assistant", "");
      setChatBusy(true, "请求中...");

      const sessionId = document.getElementById("chatSessionId").value.trim() || undefined;
      const provider = document.getElementById("chatProviderSelect").value || undefined;
      const model = document.getElementById("chatModelInput").value.trim() || undefined;
      const skills = getCheckedValues("chatSkillsChecks");
      const mcpServers = getCheckedValues("chatMcpsChecks");

      const body = {
        sessionId,
        mode: "stream",
        input: { prompt },
        skills,
        mcpServers,
        ...(provider || model ? { agent: { ...(provider ? { provider } : {}), ...(model ? { model } : {}) } } : {}),
      };

      try {
        const key = sessionStorage.getItem("ar_api_key") || "";
        const headers = { "content-type": "application/json" };
        if (key) headers["authorization"] = "Bearer " + key;

        const res = await fetch("/v1/runs", {
          method: "POST",
          headers,
          body: JSON.stringify(body),
        });
        if (!res.ok || !res.body) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData?.error?.message || ("HTTP " + res.status));
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder("utf-8");
        let buffer = "";
        const box = document.getElementById("chatMessages");

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\\n\\n");
          buffer = frames.pop() || "";

          for (const frame of frames) {
            const dataLine = frame.split("\\n").find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            let evt;
            try { evt = JSON.parse(dataLine.slice(5).trim()); } catch { continue; }
            if (evt.runId) activeRunId = evt.runId;
            if (evt.sessionId && !document.getElementById("chatSessionId").value) {
              document.getElementById("chatSessionId").value = evt.sessionId;
            }

            if (evt.type === "message.delta" && evt.data?.delta) {
              assistantEl.textContent += evt.data.delta;
              box.scrollTop = box.scrollHeight;
            } else if (evt.type === "tool.start") {
              setChatBusy(true, "调用工具：" + evt.data?.toolName);
              appendChatMsg("system", "调用工具：" + evt.data?.toolName);
            } else if (evt.type === "tool.end") {
              appendChatMsg("system", "工具完成：" + evt.data?.toolName + (evt.data?.isError ? "（失败）" : "（" + (evt.data?.durationMs || 0) + "ms）"));
            } else if (evt.type === "context.compacting") {
              setChatBusy(true, "正在压缩上下文...");
              appendChatMsg("system", "正在自动压缩长会话上下文...");
            } else if (evt.type === "context.compacted") {
              setChatBusy(true, "运行中");
              appendChatMsg("system", "上下文自动压缩完成");
            } else if (evt.type === "approval.required") {
              const ap = evt.data?.pendingApproval;
              setChatBusy(false, "等待审批");
              const card = appendChatMsg("system", "");
              card.innerHTML =
                "需要人工审批工具 <code>" + escapeHtml(ap?.toolName || "") + "</code>：" +
                escapeHtml(ap?.reason || "") +
                '<div class="actions"><button class="primary" onclick="approvePendingRun(\\'' + escapeHtml(evt.runId) + '\\', true)">批准</button>' +
                '<button class="danger" onclick="approvePendingRun(\\'' + escapeHtml(evt.runId) + '\\', false)">拒绝</button></div>';
            } else if (evt.type === "run.completed") {
              if (!assistantEl.textContent && evt.data?.outputText) {
                assistantEl.textContent = evt.data.outputText;
              }
              setChatBusy(false, "完成");
              inspectChatContext();
            } else if (evt.type === "run.failed") {
              if (!assistantEl.textContent) assistantEl.remove();
              appendChatMsg("error", "执行失败：" + (evt.data?.error?.message || "未知错误"));
              setChatBusy(false, "失败");
            } else if (evt.type === "run.cancelled") {
              if (!assistantEl.textContent) assistantEl.remove();
              appendChatMsg("system", "任务已取消");
              setChatBusy(false, "已取消");
            }
          }
        }
      } catch (e) {
        if (!assistantEl.textContent) assistantEl.remove();
        appendChatMsg("error", "请求错误：" + e.message);
        setChatBusy(false, "错误");
      } finally {
        activeRunId = "";
        if (chatSending) setChatBusy(false, "空闲");
      }
    }

    function loadAll() {
      loadHealth();
      loadModels();
      loadMcps();
      loadSkills();
    }

    loadAll();
  </script>
</body>
</html>`;
