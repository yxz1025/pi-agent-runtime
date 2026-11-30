# `pi-agent-runtime` 部署流程文档

本文档涵盖从本地开发、单机 Docker Compose 到生产级多实例 Kubernetes（含免费沙箱与自动扩容）的完整部署流程。

---

## 一、部署模式选型

| 场景 | 存储 (`STORE_TYPE`) | 产物存储 (`ARTIFACT_STORE_TYPE`) | 沙箱 (`SANDBOX_PROVIDER`) | 适用规模 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 本地开发 / 嵌入式** | `sqlite` 或 `memory` | `local` | `none` 或 `docker` | 开发调试、单机工具 |
| **2. 单机服务器部署** | `sqlite` 或 `postgres` | `local` | `docker` | 中小团队、单台高配服务器 |
| **3. 生产多实例集群** | `postgres` | `s3`（自建 MinIO / 私有 OSS） | `kubernetes` | 单业务线多副本高可用与自动扩容 |

---

## 二、模式 1：本地 / 单机 Node.js 直接运行

### 1. 环境准备
* Node.js >= 22.0.0（内置 `node:sqlite`，无需额外编译原生模块）
* 如需启用 Docker 沙箱：安装并启动 Docker Engine

### 2. 配置与启动
```bash
cp .env.example .env
# 编辑 .env 填入模型 API Key（或启动后在 Web 控制台配置）
npm install
npm run build
npm start
```

验证服务：
```bash
curl http://127.0.0.1:8787/healthz
curl http://127.0.0.1:8787/readyz
```

---

## 三、模式 2：Docker Compose 单机部署（含 PostgreSQL + MinIO）

适合单台 Linux 服务器快速上线，自带 PostgreSQL 与 MinIO。

```bash
# 1. 配置环境变量
export RUNTIME_API_KEY="replace-with-strong-key"
export RUNTIME_ENCRYPTION_KEY="replace-with-32-char-secret"
export RUNTIME_WEBHOOK_SECRET="replace-with-webhook-secret"
export DEEPSEEK_API_KEY="sk-..."

# 2. 启动全套服务
docker compose up -d --build

# 3. 查看日志
docker compose logs -f agent-runtime
```

> **开启免费 Docker 沙箱（安全提示）**：
> 生产环境不建议直接将宿主机 `/var/run/docker.sock` 挂载进 `agent-runtime` 容器；推荐部署一个极薄的内部 Sandbox Supervisor 服务，并在 `.env` 中配置 `SANDBOX_PROVIDER=docker`、`SANDBOX_SUPERVISOR_URL` 与 `SANDBOX_SUPERVISOR_TOKEN`。

---

## 四、模式 3：Kubernetes 生产多实例部署（推荐）

适用于单业务线多副本部署，**全栈零商业沙箱付费**，支持控制面 HPA 扩容与沙箱 Pod 节点自动扩容。

### 1. 准备基础组件
* Kubernetes / k3s 集群（>= 1.26）
* PostgreSQL 15+（用于会话/Run/锁/租约/`LISTEN/NOTIFY`）
* MinIO 或兼容 S3 协议的对象存储（用于 Skill 完整包、Workspace 快照与产物存储）

### 2. 构建并推送镜像
```bash
docker build -t your-registry.internal/agent-runtime:v0.1.0 .
docker push your-registry.internal/agent-runtime:v0.1.0
```
> 若启用 `SANDBOX_PROVIDER=kubernetes`，请在运行镜像中包含 `kubectl`（供 `KubernetesSandboxProvider` 执行 `kubectl exec` 与文件同步）。

### 3. 准备自定义沙箱镜像（可选）
默认 `SANDBOX_IMAGE=python:3.12-slim`。如果你们的 Skill 脚本常用 `pandas`、`openpyxl`、`python-pptx` 或 Node.js，建议构建一个轻量化团队公共沙箱镜像并推入内网镜像仓库：
```dockerfile
FROM python:3.12-slim
RUN pip install --no-cache-dir pandas openpyxl python-pptx requests
WORKDIR /workspace
```

### 4. 配置密钥并应用 K8s 清单
编辑 [deploy/k8s/01-config-secret.yaml](../deploy/k8s/01-config-secret.yaml) 填入真实的 `DATABASE_URL`、`S3_*`、`RUNTIME_API_KEY`、`RUNTIME_ENCRYPTION_KEY` 等密钥，然后依次执行：

```bash
# 1. 创建 agent-runtime 与 agent-sandboxes 命名空间、最小权限 RBAC 与默认断网 NetworkPolicy
kubectl apply -f deploy/k8s/00-namespaces-rbac.yaml

# 2. 创建 ConfigMap 与 Secret
kubectl apply -f deploy/k8s/01-config-secret.yaml

# 3. 部署多副本 Deployment、Service、HPA 与 PodDisruptionBudget
kubectl apply -f deploy/k8s/02-deployment-service-hpa.yaml
```

### 5. 检查部署与自动扩容状态
```bash
kubectl -n agent-runtime get pods,svc,hpa,pdb
kubectl -n agent-sandboxes get pods,networkpolicy
```

### 6. 自动扩容机制说明
* **控制面扩容**：HPA 监控 `agent-runtime` Pod 的 CPU（70%）和内存（80%），自动在 `2 ~ 10` 副本间弹性伸缩；所有副本通过 PostgreSQL 共享会话锁、Worker 租约、事件流（`LISTEN/NOTIFY`）和 Skill 配置，完全无状态。
* **沙箱算力扩容**：会话触发沙箱任务时在 `agent-sandboxes` 命名空间动态拉起 Pod，空闲超过 `SANDBOX_IDLE_MS`（默认 10 分钟）先将 `/workspace` 打包回传 S3/MinIO 再自动销毁 Pod；集群侧配合 **Cluster Autoscaler** 或 **Karpenter** 即可实现底层算力节点全自动弹升与回收。

---

## 五、生产安全加固检查清单

1. **必须配置 `RUNTIME_API_KEY`**：防止未授权外部系统调用 `/v1/*` 接口。
2. **必须配置 `RUNTIME_ENCRYPTION_KEY`**：开启 AES-256-GCM 静态加密，避免数据库泄露导致模型 API Key 和 MCP 凭据明文暴露。
3. **必须配置 `RUNTIME_WEBHOOK_SECRET`**：确保 Trigger 触发入口验签和出站回调签名有效。
4. **公网/内网入口走 HTTPS 反向代理**：生产前置 Ingress / Nginx / Caddy 终止 TLS；若不需要内置配置台，设置 `ENABLE_ADMIN_UI=false`。
5. **保持 `MCP_STDIO_ENABLED=false` 与 `HTTP_TOOL_ALLOW_PRIVATE_NETWORK=false`**：仅通过 `HTTP_TOOL_ALLOWED_HOSTS` 显式放行允许访问的内部服务域名。
6. **自定义模型准确填写 `contextWindow`**：在 Web 控制台或请求参数中填入真实上下文窗口大小，确保 30% 自动提前压缩阈值准确触发。

---

## 六、常见运维操作

### 1. 安装包含脚本的多文件 Skill 包
```bash
curl -X POST http://127.0.0.1:8787/v1/skills/my-script-skill/package \
  -H "Authorization: Bearer $RUNTIME_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "files": [
      { "path": "SKILL.md", "content": "---\nname: my-script-skill\ndescription: Run python script\n---\nRun python3 /workspace/skills/my-script-skill/scripts/run.py" },
      { "path": "scripts/run.py", "content": "print(\"done\")" }
    ]
  }'
```

### 2. 下载沙箱产出的文件
当 Run 返回 `artifacts: [{ "id": "art_xxx", "filename": "report.xlsx" }]` 后：
```bash
curl -L -H "Authorization: Bearer $RUNTIME_API_KEY" \
  http://127.0.0.1:8787/v1/artifacts/art_xxx -o report.xlsx
```

### 3. 运行内置回归测试
```bash
cd agent-runtime
npm test
```
