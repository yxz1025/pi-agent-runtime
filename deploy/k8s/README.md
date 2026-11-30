# `agent-runtime` Kubernetes 生产部署指南（零付费沙箱 + 自动扩容）

本目录提供单业务线多实例生产部署清单：
- **控制面**：`agent-runtime` 命名空间，无状态多副本 + HPA 自动扩缩容 + PDB 高可用；
- **执行面**：独立 `agent-sandboxes` 命名空间，最小权限 RBAC + 默认断网 `NetworkPolicy` + 沙箱 Pod 禁止挂载 ServiceAccount Token；
- **资产与状态面**：自建开源 PostgreSQL + 自建开源 MinIO（S3 兼容）。

## 1. 构建镜像

```bash
cd agent-runtime
docker build -t your-registry.internal/agent-runtime:latest .
docker push your-registry.internal/agent-runtime:latest
```

> 若在 K8s 中启用 `SANDBOX_PROVIDER=kubernetes`，请确保运行镜像内包含 `kubectl`（或在 `Dockerfile` 最终阶段安装 `kubectl` 二进制）。

## 2. 修改密钥与配置

编辑 `01-config-secret.yaml`，替换：
- `DATABASE_URL`（PostgreSQL 连接串）
- `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`（MinIO 或私有 OSS）
- `RUNTIME_API_KEY`、`RUNTIME_WEBHOOK_SECRET`、`RUNTIME_ENCRYPTION_KEY`

## 3. 一键部署

```bash
kubectl apply -f deploy/k8s/00-namespaces-rbac.yaml
kubectl apply -f deploy/k8s/01-config-secret.yaml
kubectl apply -f deploy/k8s/02-deployment-service-hpa.yaml
```

## 4. 自动扩容说明

- **控制面扩容**：`02-deployment-service-hpa.yaml` 中的 HPA 会在 CPU > 70% 或内存 > 80% 时自动在 `2 ~ 10` 副本之间扩缩容。
- **沙箱算力扩容**：沙箱 Pod 按会话动态创建并在空闲 `SANDBOX_IDLE_MS`（默认 10 分钟）后自动销毁；在 K8s 集群中配合 **Cluster Autoscaler** 或 **Karpenter** 监听 `Pending` 沙箱 Pod，即可实现底层节点自动扩容与缩容。
