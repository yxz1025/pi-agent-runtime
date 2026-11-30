#!/usr/bin/env node
import { createAgentRuntime } from "./runtime/runtime.ts";
import { startRuntimeHttpServer } from "./server/http-server.ts";

async function main(): Promise<void> {
  const runtime = await createAgentRuntime();
  const httpServer = await startRuntimeHttpServer(runtime);

  console.log(
    `[agent-runtime] listening on ${httpServer.url} (store=${runtime.config.store.type}, skills=${runtime.skills.list().length})`,
  );

  const shutdown = async (signal: string) => {
    console.log(`[agent-runtime] received ${signal}, shutting down...`);
    await httpServer.close();
    await runtime.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  console.error("[agent-runtime] fatal startup error:", error);
  process.exit(1);
});
