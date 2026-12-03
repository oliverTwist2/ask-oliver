import { serveStatic } from "@hono/node-server/serve-static";
import type { PrismaClient } from "@prisma/client";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { runAgent, type AnthropicLike } from "./agent.js";
import type { AppConfig } from "./config.js";
import { logger } from "./lib/logger.js";
import { checkChatRateLimit } from "./lib/ratelimit.js";
import {
  getSessionHistory,
  saveSessionHistory,
  type RedisLike,
  type SessionMessage,
} from "./lib/redis.js";

const chatRequestSchema = z.object({
  sessionId: z.string().uuid("sessionId must be a valid UUID"),
  message: z
    .string()
    .trim()
    .min(1, "Message cannot be empty")
    .max(500, "Message must be at most 500 characters"),
});

export interface AppDeps {
  config: AppConfig;
  prisma: Pick<PrismaClient, "$queryRaw">;
  redis: RedisLike;
  anthropic: AnthropicLike;
  fetchFn?: typeof fetch;
  getClientIp?: (headers: Headers) => string;
}

function defaultGetClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();
  const { config, prisma, redis, anthropic } = deps;

  const allowedOrigins = config.ALLOWED_ORIGIN.split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
      },
      xFrameOptions: "DENY",
    })
  );

  app.use(
    "/chat",
    cors({
      origin: (origin) => {
        if (!origin) return allowedOrigins[0] ?? "";
        return allowedOrigins.includes(origin) ? origin : "";
      },
      allowMethods: ["POST", "OPTIONS"],
      allowHeaders: ["Content-Type"],
    })
  );

  app.get("/health", async (c) => {
    let dbOk = false;
    let redisOk = false;

    try {
      await prisma.$queryRaw`SELECT 1`;
      dbOk = true;
    } catch (err) {
      logger.warn({ err }, "Health check DB failed");
    }

    try {
      const pong = await redis.ping();
      redisOk = pong === "PONG";
    } catch (err) {
      logger.warn({ err }, "Health check Redis failed");
    }

    const ok = dbOk && redisOk;
    return c.json(
      {
        status: ok ? "ok" : "degraded",
        db: dbOk ? "ok" : "error",
        redis: redisOk ? "ok" : "error",
      },
      ok ? 200 : 503
    );
  });

  app.post("/chat", async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: "Invalid JSON request body." }, 400);
    }

    const parsed = chatRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join("; "),
        },
        400
      );
    }

    const { sessionId, message } = parsed.data;
    const clientIp = (deps.getClientIp ?? defaultGetClientIp)(c.req.raw.headers);

    try {
      const rateLimit = await checkChatRateLimit(
        redis,
        clientIp,
        config.DAILY_CAP
      );
      if (!rateLimit.allowed) {
        const msg =
          rateLimit.reason === "ip_hourly_limit"
            ? "Rate limit reached: max 20 messages per hour. Please try again later."
            : "Daily request limit reached. Please try again tomorrow.";
        return c.json({ error: msg }, 429);
      }
    } catch (err) {
      logger.error({ err }, "Rate limit check failed");
      return c.json(
        { error: "Service temporarily unavailable. Please try again shortly." },
        503
      );
    }

    let history: SessionMessage[] = [];
    try {
      history = await getSessionHistory(redis, sessionId);
    } catch (err) {
      logger.warn({ err }, "Failed to load session history");
    }

    return streamSSE(c, async (stream) => {
      const result = await runAgent({
        anthropic,
        model: config.ANTHROPIC_MODEL,
        history,
        userMessage: message,
        toolDeps: {
          prisma,
          redis,
          githubToken: config.GITHUB_TOKEN,
          telegramBotToken: config.TELEGRAM_BOT_TOKEN,
          telegramChatId: config.TELEGRAM_CHAT_ID,
          fetchFn: deps.fetchFn,
        },
        onToolCall: (toolName) => {
          void stream.writeSSE({
            event: "tool",
            data: JSON.stringify({ tool: toolName }),
          });
        },
        onDelta: (text) => {
          void stream.writeSSE({
            event: "delta",
            data: JSON.stringify({ text }),
          });
        },
      });

      if (!result.failed && result.reply) {
        try {
          await saveSessionHistory(redis, sessionId, [
            ...history,
            { role: "user", content: message },
            { role: "assistant", content: result.reply },
          ]);
        } catch (err) {
          logger.warn({ err }, "Failed to save session history");
        }
      }

      await stream.writeSSE({
        event: "done",
        data: JSON.stringify({
          done: true,
          toolsUsed: result.toolsUsed,
          failed: result.failed,
        }),
      });
    });
  });

  app.use("/*", serveStatic({ root: "./public" }));

  app.onError((err, c) => {
    logger.error({ err }, "Unhandled HTTP error");
    return c.json({ error: "An unexpected error occurred." }, 500);
  });

  return app;
}
