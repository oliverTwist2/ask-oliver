import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import type { AnthropicLike } from "../src/agent.js";
import { createApp } from "../src/app.js";
import { parseConfig } from "../src/config.js";
import {
  checkChatRateLimit,
  consumeNotificationQuota,
} from "../src/lib/ratelimit.js";
import { runNotifyOliver } from "../src/tools/notifyOliver.js";
import { makeMockStream, MockRedis } from "./helpers/mocks.js";

function makeTestConfig(overrides: Record<string, string> = {}) {
  return parseConfig({
    NODE_ENV: "test",
    ANTHROPIC_API_KEY: "sk-ant-test",
    ANTHROPIC_MODEL: "claude-haiku-5-5",
    DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/test",
    UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
    UPSTASH_REDIS_REST_TOKEN: "test-token",
    ALLOWED_ORIGIN: "http://localhost:3000",
    DAILY_CAP: "500",
    PORT: "3000",
    ...overrides,
  });
}

describe("rate limits and API safeguards", () => {
  it("rejects the 21st message in an hour from the same IP", async () => {
    const redis = new MockRedis();
    const now = new Date("2026-12-03T12:00:00Z");

    for (let i = 1; i <= 20; i++) {
      const res = await checkChatRateLimit(redis, "1.2.3.4", 500, now);
      expect(res.allowed).toBe(true);
    }

    const blocked = await checkChatRateLimit(redis, "1.2.3.4", 500, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("ip_hourly_limit");

    // Another IP is still allowed
    const otherIp = await checkChatRateLimit(redis, "5.6.7.8", 500, now);
    expect(otherIp.allowed).toBe(true);
  });

  it("enforces the global daily request cap", async () => {
    const redis = new MockRedis();
    const now = new Date("2026-12-03T12:00:00Z");

    const r1 = await checkChatRateLimit(redis, "10.0.0.1", 2, now);
    const r2 = await checkChatRateLimit(redis, "10.0.0.2", 2, now);
    const r3 = await checkChatRateLimit(redis, "10.0.0.3", 2, now);

    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
    expect(r3.reason).toBe("daily_global_limit");
  });

  it("enforces the global 3 notifications/day cap", async () => {
    const redis = new MockRedis();
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    for (let i = 0; i < 3; i++) {
      const res = await runNotifyOliver(
        { name: "Visitor", contact: "v@example.com", message: `Hi ${i}` },
        {
          redis,
          telegramBotToken: "token",
          telegramChatId: "chat",
          fetchFn,
        }
      );
      expect(res.sent).toBe(true);
    }

    const fourth = await runNotifyOliver(
      { name: "Visitor", contact: "v@example.com", message: "Hi 4" },
      {
        redis,
        telegramBotToken: "token",
        telegramChatId: "chat",
        fetchFn,
      }
    );
    expect(fourth.sent).toBe(false);
    expect(fourth.error).toMatch(/daily message limit/i);
    expect(fetchFn).toHaveBeenCalledTimes(3);

    const quotaCheck = await consumeNotificationQuota(redis);
    expect(quotaCheck.allowed).toBe(false);
  });

  it("returns 429 on 21st POST /chat request from same IP", async () => {
    const redis = new MockRedis();
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as Pick<PrismaClient, "$queryRaw">;
    const anthropic: AnthropicLike = {
      messages: {
        create: vi.fn().mockImplementation(() =>
          Promise.resolve(
            makeMockStream([{ type: "text", text: "Hi!" }], "end_turn")
          )
        ),
      },
    };

    const app = createApp({
      config: makeTestConfig(),
      prisma,
      redis,
      anthropic,
    });

    const sessionId = "11111111-1111-4111-8111-111111111111";

    for (let i = 0; i < 20; i++) {
      const res = await app.request("/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-forwarded-for": "203.0.113.9",
        },
        body: JSON.stringify({ sessionId, message: `Question ${i}` }),
      });
      expect(res.status).toBe(200);
      await res.text();
    }

    const res21 = await app.request("/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-forwarded-for": "203.0.113.9",
      },
      body: JSON.stringify({ sessionId, message: "Question 21" }),
    });
    expect(res21.status).toBe(429);
  });

  it("validates POST /chat input and GET /health", async () => {
    const redis = new MockRedis();
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([{ "?column?": 1 }]),
    } as unknown as Pick<PrismaClient, "$queryRaw">;
    const anthropic: AnthropicLike = {
      messages: { create: vi.fn() },
    };

    const app = createApp({
      config: makeTestConfig(),
      prisma,
      redis,
      anthropic,
    });

    const healthRes = await app.request("/health");
    expect(healthRes.status).toBe(200);
    expect(await healthRes.json()).toEqual({
      status: "ok",
      db: "ok",
      redis: "ok",
    });

    const badUuid = await app.request("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "not-a-uuid", message: "Hi" }),
    });
    expect(badUuid.status).toBe(400);

    const tooLong = await app.request("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: "11111111-1111-4111-8111-111111111111",
        message: "x".repeat(501),
      }),
    });
    expect(tooLong.status).toBe(400);
  });
});
