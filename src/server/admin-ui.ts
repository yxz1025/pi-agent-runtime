/**
 * Self-contained, offline-ready Admin Console HTML served at GET / and GET /admin.
 * Zero external CDN or frontend build dependencies.
 */
export const ADMIN_UI_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>agent-runtime 配置控制台</title>
  <style>
    :root {
      --bg: #0f172a;
      --panel: #1e293b;
      --panel-2: #0b1220;
      --border: #334155;
      --text: #e2e8f0;
      --muted: #94a3b8;
      --accent: #38bdf8;
      --accent-hover: #0ea5e9;
      --danger: #f87171;
      --ok: #34d399;
      --warn: #fbbf24;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 14px 24px;
      background: var(--panel);
      border-bottom: 1px solid var(--border);
    }
    .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 16px; }
    .badge {
      font-size: 12px;
      padding: 2px 8px;
      border-radius: 999px;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent);
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .auth-box { display: flex; align-items: center; gap: 8px; }
    input, select, textarea {
      background: var(--panel-2);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px 10px;
      font-size: 13px;
      font-family: inherit;
    }
    textarea { width: 100%; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    button {
      background: var(--accent);
      color: #082f49;
      border: none;
      border-radius: 6px;
      padding: 8px 14px;
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: var(--accent-hover); }
    button.secondary {
      background: transparent;
      color: var(--text);
      border: 1px solid var(--border);
    }
    button.secondary:hover { border-color: var(--accent); color: var(--accent); }
    button.danger {
      background: transparent;
      color: var(--danger);
      border: 1px solid rgba(248, 113, 113, 0.4);
    }
    button.danger:hover { background: rgba(248, 113, 113, 0.12); }
    main { max-width: 1120px; margin: 0 auto; padding: 20px 24px 48px; }
    .tabs { display: flex; gap: 8px; margin-bottom: 18px; border-bottom: 1px solid var(--border); padding-bottom: 10px; }
    .tab {
      background: transparent;
      color: var(--muted);
      border: 1px solid transparent;
      padding: 8px 16px;
    }
    .tab.active {
      background: rgba(56, 189, 248, 0.14);
      color: var(--accent);
      border-color: rgba(56, 189, 248, 0.35);
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 18px;
      margin-bottom: 16px;
    }
    .card h2 { margin: 0 0 12px; font-size: 15px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; }
    .field { display: flex; flex-direction: column; gap: 5px; margin-bottom: 10px; }
    .field label { font-size: 12px; color: var(--muted); }
    .row-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-top: 10px; }
    .list-item {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 12px;
      padding: 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--panel-2);
      margin-bottom: 10px;
    }
    .muted { color: var(--muted); font-size: 12px; }
    .status-ok { color: var(--ok); }
    .status-err { color: var(--danger); }
    .hidden { display: none !important; }
    .chat-layout { display: grid; grid-template-columns: 280px 1fr; gap: 16px; }
    @media (max-width: 820px) { .chat-layout { grid-template-columns: 1fr; } }
    .chat-box {
      display: flex;
      flex-direction: column;
      height: 560px;
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 10px;
      overflow: hidden;
    }
    .chat-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      padding: 10px 14px;
      border-bottom: 1px solid var(--border);
      background: rgba(15, 23, 42, 0.5);
    }
    .chat-messages {
      flex: 1;
      overflow-y: auto;
      padding: 14px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .msg {
      max-width: 88%;
      padding: 10px 13px;
      border-radius: 10px;
      font-size: 13px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .msg.user {
      align-self: flex-end;
      background: rgba(56, 189, 248, 0.18);
      border: 1px solid rgba(56, 189, 248, 0.35);
    }
    .msg.assistant {
      align-self: flex-start;
      background: var(--panel-2);
      border: 1px solid var(--border);
    }
    .msg.system {
      align-self: center;
      max-width: 95%;
      font-size: 12px;
      color: var(--muted);
      background: rgba(148, 163, 184, 0.08);
      border: 1px dashed var(--border);
    }
    .msg.error {
      align-self: flex-start;
      background: rgba(248, 113, 113, 0.12);
      border: 1px solid rgba(248, 113, 113, 0.45);
      color: var(--danger);
    }
    .chat-input-bar {
      display: flex;
      gap: 8px;
      padding: 12px;
      border-top: 1px solid var(--border);
      background: var(--panel-2);
    }
    .chat-input-bar textarea { min-height: 44px; max-height: 140px; flex: 1; }
    .check-list { display: flex; flex-direction: column; gap: 6px; max-height: 150px; overflow-y: auto; }
    .check-item { display: flex; align-items: center; gap: 6px; font-size: 12px; cursor: pointer; }
    #toast {
      position: fixed;
      right: 20px;
      bottom: 20px;
      padding: 10px 16px;
      border-radius: 8px;
      background: #0ea5e9;
      color: #082f49;
      font-weight: 600;
      font-size: 13px;
      box-shadow: 0 8px 24px rgba(0,0,0,0.4);
      display: none;
    }
    #toast.error { background: var(--danger); color: #450a0a; }
    code { background: rgba(148,163,184,0.15); padding: 1px 5px; border-radius: 4px; font-size: 12px; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <span>agent-runtime</span>
      <span id="healthBadge" class="badge">检查中...</span>
    </div>
    <div class="auth-box">
      <input id="apiKeyInput" type="password" placeholder="RUNTIME_API_KEY (若已配置)" style="width:220px" />
      <button class="secondary" onclick="saveApiKey()">应用密钥</button>
    </div>
  </header>

  <main>
    <div class="tabs">
      <button class="tab active" data-tab="chat" onclick="switchTab('chat')">在线调试（聊天框）</button>
      <button class="tab" data-tab="models" onclick="switchTab('models')">模型配置</button>
      <button class="tab" data-tab="mcps" onclick="switchTab('mcps')">MCP 配置</button>
      <button class="tab" data-tab="skills" onclick="switchTab('skills')">技能配置</button>
    </div>

    <!-- Chat Playground Tab -->
    <section id="tab-chat">
      <div class="chat-layout">
        <div class="card" style="margin-bottom:0">
          <h2>调试参数</h2>
          <div class="field">
            <label>当前会话 ID</label>
            <input id="chatSessionId" readonly placeholder="自动创建" />
          </div>
          <div class="field">
            <label>覆盖 Provider（留空用默认）</label>
            <input id="chatProvider" placeholder="默认配置" />
          </div>
          <div class="field">
            <label>覆盖 Model ID（留空用默认）</label>
            <input id="chatModel" placeholder="默认配置" />
          </div>
          <div class="field">
            <label>挂载 Skills（多选）</label>
            <div id="chatSkillsChecks" class="check-list muted">加载中...</div>
          </div>
          <div class="field">
            <label>挂载 MCPs（多选）</label>
            <div id="chatMcpsChecks" class="check-list muted">加载中...</div>
          </div>
          <div class="row-actions">
            <button class="secondary" onclick="resetChatSession()">新建会话</button>
            <button class="secondary" onclick="compactChatSession()">压缩上下文</button>
          </div>
          <div id="chatContextInfo" class="muted" style="margin-top:10px">上下文水位：-</div>
        </div>

        <div class="chat-box">
          <div class="chat-toolbar">
            <div>
              <strong>实时对话调试</strong>
              <span id="chatRunStatus" class="badge">空闲</span>
            </div>
            <div class="row-actions" style="margin-top:0">
              <button class="secondary" onclick="inspectChatContext()">刷新水位</button>
              <button id="chatCancelBtn" class="danger hidden" onclick="cancelActiveRun()">停止生成</button>
            </div>
          </div>
          <div id="chatMessages" class="chat-messages">
            <div class="msg system">在这里直接发消息测试模型、Skill、MCP 工具调用、SSE 流式输出与上下文压缩。</div>
          </div>
          <div class="chat-input-bar">
            <textarea id="chatPrompt" rows="2" placeholder="输入测试消息（Cmd/Ctrl + Enter 发送）..." onkeydown="handleChatKeydown(event)"></textarea>
            <button id="chatSendBtn" onclick="sendChatMessage()">发送</button>
          </div>
        </div>
      </div>
    </section>

    <!-- Models Tab -->
    <section id="tab-models" class="hidden">
      <div class="card">
        <h2>默认模型</h2>
        <div class="grid-2">
          <div class="field">
            <label>默认 Provider</label>
            <input id="defaultProvider" placeholder="openai / anthropic / deepseek / openai-compatible" />
          </div>
          <div class="field">
            <label>默认 Model ID</label>
            <input id="defaultModelId" placeholder="gpt-4o-mini / deepseek-chat / claude-sonnet-4-5" />
          </div>
        </div>
        <div class="row-actions">
          <button onclick="saveDefaultModel()">保存默认模型</button>
        </div>
      </div>

      <div class="card">
        <h2>新增 / 更新 Provider 凭据与网关</h2>
        <div class="grid-2">
          <div class="field">
            <label>Provider 标识</label>
            <input id="provKey" placeholder="openai-compatible / deepseek / openai / anthropic" />
          </div>
          <div class="field">
            <label>默认模型 ID（可选）</label>
            <input id="provModel" placeholder="deepseek-chat" />
          </div>
          <div class="field">
            <label>Base URL（OpenAI 兼容网关可选）</label>
            <input id="provBaseUrl" placeholder="https://api.deepseek.com/v1" />
          </div>
          <div class="field">
            <label>API Key（留空则保留已存密钥）</label>
            <input id="provApiKey" type="password" placeholder="sk-..." />
          </div>
          <div class="field">
            <label>Context Window（可选）</label>
            <input id="provCtx" type="number" placeholder="128000" />
          </div>
          <div class="field">
            <label>Max Output Tokens（可选）</label>
            <input id="provMaxOut" type="number" placeholder="8192" />
          </div>
        </div>
        <div class="row-actions">
          <button onclick="saveProvider()">保存 Provider</button>
        </div>
      </div>

      <div class="card">
        <h2>已保存的 Providers</h2>
        <div id="providersList" class="muted">加载中...</div>
      </div>
    </section>

    <!-- MCP Tab -->
    <section id="tab-mcps" class="hidden">
      <div class="card">
        <h2>新增 / 更新 MCP Server</h2>
        <div class="grid-2">
          <div class="field">
            <label>MCP ID</label>
            <input id="mcpId" placeholder="external-data-mcp" />
          </div>
          <div class="field">
            <label>传输方式</label>
            <select id="mcpTransport" onchange="toggleMcpFields()">
              <option value="http">Streamable HTTP (http)</option>
              <option value="sse">SSE (sse)</option>
              <option value="stdio">本地命令 (stdio，需白名单)</option>
            </select>
          </div>
          <div class="field" id="mcpUrlWrap">
            <label>Server URL</label>
            <input id="mcpUrl" placeholder="https://mcp.internal.example.com/mcp" />
          </div>
          <div class="field hidden" id="mcpCmdWrap">
            <label>Command</label>
            <input id="mcpCmd" placeholder="npx" />
          </div>
          <div class="field hidden" id="mcpArgsWrap">
            <label>Args（JSON 数组）</label>
            <input id="mcpArgs" placeholder='["-y", "@modelcontextprotocol/server-everything"]' />
          </div>
          <div class="field">
            <label>工具暴露模式（防爆上下文）</label>
            <select id="mcpExposure">
              <option value="immediate">immediate（直接暴露）</option>
              <option value="deferred">deferred（通过 tool_search 按需发现）</option>
            </select>
          </div>
          <div class="field">
            <label>描述（可选）</label>
            <input id="mcpDesc" placeholder="用途说明" />
          </div>
        </div>
        <div class="field">
          <label>自定义 Headers（JSON 对象，可选）</label>
          <textarea id="mcpHeaders" rows="2" placeholder='{"Authorization": "Bearer ..."}'></textarea>
        </div>
        <div class="row-actions">
          <button onclick="saveMcp()">保存 MCP</button>
        </div>
      </div>

      <div class="card">
        <h2>已注册 MCP Servers</h2>
        <div id="mcpsList" class="muted">加载中...</div>
      </div>
    </section>

    <!-- Skills Tab -->
    <section id="tab-skills" class="hidden">
      <div class="card">
        <h2>新建 / 编辑 Skill (<code>SKILL.md</code>)</h2>
        <div class="grid-2">
          <div class="field">
            <label>Skill 名称（字母/数字/._-）</label>
            <input id="skillName" placeholder="structured-report" />
          </div>
          <div class="field">
            <label>标签（逗号分隔）</label>
            <input id="skillTags" placeholder="analysis, reporting" />
          </div>
        </div>
        <div class="field">
          <label>描述（展示给 Agent 的触发摘要）</label>
          <input id="skillDesc" placeholder="何时使用该技能的简短说明" />
        </div>
        <div class="field">
          <label>正文（Markdown）</label>
          <textarea id="skillBody" rows="8" placeholder="# Procedure&#10;1. ..."></textarea>
        </div>
        <div class="row-actions">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;">
            <input id="skillDisabled" type="checkbox" /> 禁用该技能
          </label>
          <button onclick="saveSkill()">保存并热重载</button>
          <button class="secondary" onclick="reloadSkills()">重新扫描目录</button>
        </div>
      </div>

      <div class="card">
        <h2>已加载 Skills</h2>
        <div id="skillsList" class="muted">加载中...</div>
      </div>
    </section>
  </main>

  <div id="toast"></div>

  <script>
    const apiKeyEl = document.getElementById("apiKeyInput");
    apiKeyEl.value = sessionStorage.getItem("ar_api_key") || "";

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
      toast("API Key 已保存到当前会话");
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
      document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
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
        document.getElementById("healthBadge").textContent = "store: " + data.store + " · skills: " + data.skillsCount;
      } catch {
        document.getElementById("healthBadge").textContent = "离线";
      }
    }

    async function loadModels() {
      const container = document.getElementById("providersList");
      try {
        const data = await api("/v1/models/settings");
        document.getElementById("defaultProvider").value = data.defaultProvider || "";
        document.getElementById("defaultModelId").value = data.defaultModelId || "";
        const entries = Object.entries(data.providers || {});
        if (!entries.length) {
          container.innerHTML = '<div class="muted">暂无持久化 Provider（当前使用 .env 默认配置）</div>';
          return;
        }
        container.innerHTML = entries.map(([k, p]) => \`
          <div class="list-item">
            <div>
              <strong>\${k}</strong>
              <span class="badge">\${p.hasApiKey ? "已配置 API Key" : "未配 Key"}</span>
              <div class="muted">
                Model: <code>\${p.defaultModel || "-"}</code> ·
                BaseURL: <code>\${p.baseUrl || "默认"}</code> ·
                Ctx: \${p.contextWindow || "-"} / MaxOut: \${p.maxOutputTokens || "-"}
              </div>
            </div>
            <button class="secondary" onclick='fillProvider(\${JSON.stringify(k)}, \${JSON.stringify(p)})'>编辑</button>
          </div>
        \`).join("");
      } catch (e) {
        container.innerHTML = '<div class="status-err">' + e.message + '</div>';
      }
    }

    function fillProvider(key, p) {
      document.getElementById("provKey").value = key;
      document.getElementById("provModel").value = p.defaultModel || "";
      document.getElementById("provBaseUrl").value = p.baseUrl || "";
      document.getElementById("provApiKey").value = "";
      document.getElementById("provCtx").value = p.contextWindow || "";
      document.getElementById("provMaxOut").value = p.maxOutputTokens || "";
    }

    async function saveDefaultModel() {
      try {
        await api("/v1/models/settings", {
          method: "PUT",
          body: JSON.stringify({
            defaultProvider: document.getElementById("defaultProvider").value.trim(),
            defaultModelId: document.getElementById("defaultModelId").value.trim(),
          }),
        });
        toast("默认模型已保存");
        loadModels();
      } catch (e) { toast(e.message, true); }
    }

    async function saveProvider() {
      const key = document.getElementById("provKey").value.trim();
      if (!key) return toast("请填写 Provider 标识", true);
      const payload = {
        provider: key,
        defaultModel: document.getElementById("provModel").value.trim() || undefined,
        baseUrl: document.getElementById("provBaseUrl").value.trim() || undefined,
        apiKey: document.getElementById("provApiKey").value.trim() || undefined,
        contextWindow: Number(document.getElementById("provCtx").value) || undefined,
        maxOutputTokens: Number(document.getElementById("provMaxOut").value) || undefined,
      };
      try {
        await api("/v1/models/settings", {
          method: "PUT",
          body: JSON.stringify({ providers: { [key]: payload } }),
        });
        document.getElementById("provApiKey").value = "";
        toast("Provider " + key + " 已保存");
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
          return;
        }
        container.innerHTML = list.map((m) => \`
          <div class="list-item">
            <div>
              <strong>\${m.id}</strong>
              <span class="badge">\${m.transport}</span>
              <span class="badge">\${m.exposure || "immediate"}</span>
              <div class="muted">\${m.url || m.command || ""} \${m.description ? "· " + m.description : ""}</div>
              <div class="muted" id="mcp-probe-\${m.id}">Headers: \${(m.headerKeys || []).join(", ") || "无"}</div>
            </div>
            <div class="row-actions" style="margin-top:0">
              <button class="secondary" onclick="probeMcp('\${m.id}')">探活</button>
              <button class="danger" onclick="deleteMcp('\${m.id}')">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) {
        container.innerHTML = '<div class="status-err">' + e.message + '</div>';
      }
    }

    async function saveMcp() {
      const id = document.getElementById("mcpId").value.trim();
      if (!id) return toast("请填写 MCP ID", true);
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
        if (el) el.innerHTML = '<span class="status-ok">在线 (' + res.toolCount + ' 个工具): ' + (res.tools || []).join(", ") + '</span>';
      } catch (e) {
        if (el) el.innerHTML = '<span class="status-err">探活失败: ' + e.message + '</span>';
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
          container.innerHTML = '<div class="muted">暂无已加载 Skill</div>';
          return;
        }
        container.innerHTML = list.map((s) => \`
          <div class="list-item">
            <div>
              <strong>\${s.name}</strong>
              \${s.disabled ? '<span class="badge" style="color:var(--warn)">已禁用</span>' : '<span class="badge">已启用</span>'}
              <div class="muted">\${s.description || "无描述"}</div>
              <div class="muted">标签: \${(s.tags || []).join(", ") || "无"} · 路径: <code>\${s.filePath}</code></div>
            </div>
            <div class="row-actions" style="margin-top:0">
              <button class="secondary" onclick="editSkill('\${s.name}')">编辑</button>
              <button class="danger" onclick="deleteSkill('\${s.name}')">删除</button>
            </div>
          </div>
        \`).join("");
      } catch (e) {
        container.innerHTML = '<div class="status-err">' + e.message + '</div>';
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
      if (!name) return toast("请填写 Skill 名称", true);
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
        toast("Skill " + name + " 已保存并生效");
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    async function deleteSkill(name) {
      try {
        await api("/v1/skills/" + encodeURIComponent(name), { method: "DELETE" });
        toast("已删除 Skill " + name);
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    async function reloadSkills() {
      try {
        const res = await api("/v1/skills/reload", { method: "POST" });
        toast("已重新加载 " + res.count + " 个 Skill");
        loadSkills();
        loadHealth();
      } catch (e) { toast(e.message, true); }
    }

    function loadAll() {
      loadHealth();
      loadModels();
      loadMcps().then(renderChatSelectors);
      loadSkills().then(renderChatSelectors);
    }

    // ===== Chat Playground =====
    let activeRunId = "";
    let chatSending = false;
    let cachedSkills = [];
    let cachedMcps = [];

    function escapeHtml(str) {
      return String(str)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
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

    function getCheckedValues(containerId) {
      return Array.from(document.querySelectorAll("#" + containerId + " input:checked"))
        .map((el) => el.value);
    }

    async function renderChatSelectors() {
      try {
        const [sRes, mRes] = await Promise.all([
          api("/v1/skills").catch(() => ({ skills: [] })),
          api("/v1/mcps").catch(() => ({ mcps: [] })),
        ]);
        cachedSkills = sRes.skills || [];
        cachedMcps = mRes.mcps || [];

        const sWrap = document.getElementById("chatSkillsChecks");
        sWrap.innerHTML = cachedSkills.length
          ? cachedSkills.map((s) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(s.name) + '" /> ' + escapeHtml(s.name) + '</label>').join("")
          : '<span class="muted">无可用 Skill</span>';

        const mWrap = document.getElementById("chatMcpsChecks");
        mWrap.innerHTML = cachedMcps.length
          ? cachedMcps.map((m) => '<label class="check-item"><input type="checkbox" value="' + escapeHtml(m.id) + '" /> ' + escapeHtml(m.id) + '</label>').join("")
          : '<span class="muted">无已注册 MCP</span>';
      } catch {}
    }

    function resetChatSession() {
      document.getElementById("chatSessionId").value = "";
      document.getElementById("chatContextInfo").textContent = "上下文水位：-";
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
          "上下文水位：" + b.inputTokens + " / " + b.safeInputTokens + " tokens (" + pct + "%)";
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
        toast("压缩结果: " + res.outcome + " (" + res.beforeTokens + " -> " + res.afterTokens + " tokens)");
        appendChatMsg("system", "上下文压缩：" + res.outcome + "（" + res.beforeTokens + " → " + res.afterTokens + " tokens）");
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
      const provider = document.getElementById("chatProvider").value.trim() || undefined;
      const model = document.getElementById("chatModel").value.trim() || undefined;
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
              setChatBusy(true, "调用工具: " + evt.data?.toolName);
              appendChatMsg("system", "▶ 调用工具：" + evt.data?.toolName);
            } else if (evt.type === "tool.end") {
              appendChatMsg("system", "✓ 工具结束：" + evt.data?.toolName + (evt.data?.isError ? "（失败）" : "（" + (evt.data?.durationMs || 0) + "ms）"));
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
                '<div class="row-actions"><button onclick="approvePendingRun(\\'' + escapeHtml(evt.runId) + '\\', true)">批准</button>' +
                '<button class="danger" onclick="approvePendingRun(\\'' + escapeHtml(evt.runId) + '\\', false)">拒绝</button></div>';
            } else if (evt.type === "run.completed") {
              if (!assistantEl.textContent && evt.data?.outputText) {
                assistantEl.textContent = evt.data.outputText;
              }
              setChatBusy(false, "完成");
              inspectChatContext();
            } else if (evt.type === "run.failed") {
              appendChatMsg("error", "执行失败：" + (evt.data?.error?.message || "未知错误"));
              setChatBusy(false, "失败");
            } else if (evt.type === "run.cancelled") {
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

    loadAll();
  </script>
</body>
</html>`;
