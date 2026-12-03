import { serve } from "@hono/node-server";
import { createAnthropicClient } from "./agent.js";
import { createApp } from "./app.js";
import { getConfig } from "./config.js";
import { disconnectPrisma, getPrisma } from "./lib/db.js";
import { logger } from "./lib/logger.js";
import { disconnectRedis, getRedis } from "./lib/redis.js";

const config = getConfig();
const prisma = getPrisma();
const redis = getRedis();
const anthropic = createAnthropicClient(config.ANTHROPIC_API_KEY);

const app = createApp({
  config,
  prisma,
  redis,
  anthropic,
});

const server = serve(
  {
    fetch: app.fetch,
    port: config.PORT,
  },
  (info) => {
    logger.info(
      { port: info.port, model: config.ANTHROPIC_MODEL },
      "Ask Oliver server listening"
    );
  }
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, "Shutting down gracefully");
  server.close();
  await Promise.allSettled([disconnectPrisma(), disconnectRedis()]);
  process.exit(0);
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});
process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
