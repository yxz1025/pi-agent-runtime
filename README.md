# pi-agent-runtime

**独立、业务无关的企业级通用 AI Agent 执行底座**（基于 `@earendil-works/pi-coding-agent` / `pi-agent-core` / `pi-ai` 构建）。

设计目标：作为企业 AI 中台的执行核心，向下统一纳管大模型、Skill 技能包、MCP 工具与免费 Docker/Kubernetes 隔离沙箱；向上为钉钉/企微通道、编排引擎（n8n / Temporal / Kestra）、业务系统提供标准化的 REST / SSE / Webhook Trigger 接口，同时支持以 TypeScript SDK 嵌入任意 Node.js 进程。

---

## 核心特性

* **三面彻底解耦（无厂商锁定、零付费沙箱）**
  * **控制面（无状态多实例）**：Pi 原生多轮 `AgentSession`、上下文预算管理、自动/手动上下文压缩、超大工具结果投影裁剪、`ToolSearch`/`Codemode` 按需发现、每轮增量 Checkpoint 与 `maxTurns` 硬熔断。
  * **资产面（`ArtifactStore` + `StateStore`）**：支持 `memory` / `sqlite`（Node 内置 WAL）/ `postgres` 三种存储驱动；支持 `local` / `s3`（兼容 AWS S3 / 阿里云 OSS / 自建 MinIO）存储多文件 Skill 包（`SKILL.md` + `scripts/*`）与产物文件。
  * **执行面（免费原生沙箱）**：支持 `SANDBOX_PROVIDER=docker`（含独立 Supervisor 代理模式）与 `SANDBOX_PROVIDER=kubernetes`（独立 Namespace + `automountServiceAccountToken: false` + 默认断网 `NetworkPolicy`），支持会话 `/workspace` tar 快照跨 Pod 恢复与 `/workspace/output/` 产物自动收集。
* **开箱即用的多实例高可用（无需 Redis / MQ）**
  * 基于 PostgreSQL 原生实现：会话级分布式互斥锁、Worker 心跳租约与崩溃僵尸任务回收、`LISTEN/NOTIFY` 跨实例 SSE 广播与跨实例取消、Skill 多实例共享热刷新、Cron 多实例去重锁。
* **企业级安全与编排闭环**
  * **凭据静态加密**：配置 `RUNTIME_ENCRYPTION_KEY` 后使用 AES-256-GCM 加密模型 API Key 与 MCP Headers/Env。
  * **细粒度 `PolicyGuard`**：支持 `allow` / `deny` / `require_approval` 通配符策略及 `http_request:METHOD:host` 精细控制，命中审批自动挂起（`waiting_approval`）并发送带 HMAC 签名的出站 Webhook。
  * **身份透传（RLS）**：每次请求可通过 `callerContext.forwardHeaders` 将调用方身份透传至后端 MCP 与外部 HTTP 服务。
  * **异步长任务与结构化输出**：支持 `mode: "async" | "sync" | "stream"`、`idempotencyKey` 幂等键、`outputSchema` JSON Schema 强校验（自动纠错重试）、`wait_external_task` 长耗时挂起与 `/resume` 唤醒。
* **内置零构建 Web 控制台 + 在线聊天调试台**
  * 启动即访问 `http://127.0.0.1:8787/`，提供 **在线调试（SSE 聊天框 + 审批 + 上下文水位/压缩）**、**模型配置**、**MCP 配置与一键探活**、**技能在线编辑与热重载**（生产可通过 `ENABLE_ADMIN_UI=false` 关闭）。

---

## 架构总览

```mermaid
flowchart TB
    subgraph Callers["外部调用方"]
        IM["钉钉 / 企微 / Web 门户"]
        ORCH["编排引擎 (n8n / Temporal / Kestra)"]
        BIZ["业务系统 / Cron / Webhook"]
    end

    subgraph CP["控制面：pi-agent-runtime (无状态多实例)"]
        API["Native node:http REST / SSE / Trigger API + Admin Web UI"]
        ENGINE["PiSessionEngine (自动压缩 · 增量 Checkpoint · ToolSearch)"]
        GUARD["PolicyGuard (allow / deny / require_approval)"]
        TOOLS["Builtin Tools (http_request · dispatch_webhook · wait_external_task · sandbox_*)"]
    end

    subgraph AP["资产与状态面"]
        DB["PostgreSQL / SQLite / Memory<br/>(Session · Run · Lease · Lock · LISTEN/NOTIFY · 加密凭据)"]
        OSS["ArtifactStore (S3 / MinIO / OSS / Local)<br/>(Skill 多文件包 · Workspace 快照 · 产物文件)"]
    end

    subgraph EP["执行与能力面"]
        MCP["外部 MCP Servers (知识库 / BI 指标 / ERP / ComfyUI)"]
        SB["免费原生沙箱 (Docker 容器 / Kubernetes Pod)"]
    end

    Callers --> API --> ENGINE
    ENGINE --> GUARD
    ENGINE --> TOOLS
    CP <--> DB
    CP <--> OSS
    ENGINE --> MCP
    TOOLS --> SB
    SB <--> OSS
```

---

## 快速开始（本地 1 分钟启动）

前置要求：**Node.js >= 22**（内置 `node:sqlite`）。

```bash
git clone https://github.com/<your-org>/pi-agent-runtime.git
cd pi-agent-runtime
cp .env.example .env
npm install
npm run dev
```

启动后：
* Web 配置台 & 聊天调试框：`http://127.0.0.1:8787/`
* 健康检查：`GET http://127.0.0.1:8787/healthz`、`GET http://127.0.0.1:8787/readyz`

---

## 核心 API 速查

> 所有 `/v1/*` 接口在配置 `RUNTIME_API_KEY` 后需携带 `Authorization: Bearer <RUNTIME_API_KEY>`。

| 分类 | 接口 | 说明 |
| :--- | :--- | :--- |
| **Session & 上下文** | `POST /v1/sessions` · `GET /v1/sessions/:id` · `DELETE /v1/sessions/:id` | 多轮会话管理（可预绑模型、Skills、MCPs、Sandbox、ToolPolicy） |
| **上下文水位 & 压缩** | `GET /v1/sessions/:id/context` · `POST /v1/sessions/:id/compact` | 实时 Token 水位诊断 / 手动触发 Pi 原生压缩 |
| **Run 执行** | `POST /v1/runs` · `GET /v1/runs/:id` · `GET /v1/runs/:id/events` | 支持 `async`（默认 202 秒回）/ `sync` / `stream`（SSE）与 `idempotencyKey` |
| **审批 & 异步恢复** | `POST /v1/runs/:id/approve` · `POST /v1/runs/:id/resume` · `POST /v1/runs/:id/cancel` | 人工审批放行 / 外部长任务回调唤醒 / 跨实例取消 |
| **Trigger 触发器** | `PUT /v1/triggers/:id` · `POST /v1/triggers/:id/fire` | 任意外部系统 HMAC-SHA256 Webhook 触发 + 可选多实例去重 Cron |
| **Skill & 包安装** | `GET/PUT/DELETE /v1/skills/:name` · `POST /v1/skills/:name/package` · `POST /v1/skills/reload` | 在线读写 `SKILL.md` / 安装多文件 Skill 包（含 `scripts/*`） |
| **MCP 管理** | `GET /v1/mcps` · `PUT/DELETE /v1/mcps/:id` · `POST /v1/mcps/:id/health` | 动态注册 HTTP/SSE/白名单 `stdio` MCP 与一键探活 |
| **模型配置** | `GET /v1/models/settings` · `PUT /v1/models/settings` | 持久化默认模型与 Provider 网关/密钥（脱敏返回） |
| **产物与沙箱** | `GET /v1/artifacts/:id` · `GET /v1/sandboxes` · `DELETE /v1/sandboxes/:sessionId` | 下载沙箱产物 / 查看与销毁会话沙箱 |

### 异步脚本触发示例（发完即走）

```bash
curl -X POST http://127.0.0.1:8787/v1/runs \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: task-20261130-001" \
  -d '{
    "mode": "async",
    "input": {
      "prompt": "读取输入数据并生成结构化分析结论",
      "payload": { "batchId": "20261130_01" }
    },
    "skills": ["structured-report"],
    "mcpServers": ["bi-metrics-mcp"],
    "outputSchema": {
      "type": "object",
      "required": ["summary", "metrics"],
      "properties": {
        "summary": { "type": "string" },
        "metrics": { "type": "array" }
      }
    },
    "callbackUrl": "https://your-system.internal/webhooks/agent-done"
  }'
```

### TypeScript SDK 嵌入用法

```ts
import { createAgentRuntime } from "pi-agent-runtime";

const runtime = await createAgentRuntime({
  store: { type: "sqlite", dataDir: "./data", databaseUrl: "" },
  skillsDirs: ["./skills"],
});

const run = await runtime.startRun({
  mode: "sync",
  input: { prompt: "Summarize the payload", payload: { orderCount: 128 } },
  skills: ["structured-report"],
});

console.log(run.outputText, run.artifacts);
await runtime.close();
```

---

## 部署文档

完整部署流程（单机、Docker Compose、生产多实例 Kubernetes + RBAC + HPA + 免费沙箱 + MinIO + 安全加固）请查阅：

* [完整部署流程文档 (docs/DEPLOYMENT.md)](./docs/DEPLOYMENT.md)
* [Kubernetes 生产清单 (deploy/k8s/)](./deploy/k8s/README.md)

## 许可协议

[MIT License](./LICENSE)
