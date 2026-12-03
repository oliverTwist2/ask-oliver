import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { runGetGithubProjects } from "../src/tools/getGithubProjects.js";
import { runNotifyOliver } from "../src/tools/notifyOliver.js";
import { runSearchKnowledge } from "../src/tools/searchKnowledge.js";
import { MockRedis } from "./helpers/mocks.js";

describe("search_knowledge tool", () => {
  it("returns top matching chunks on valid input", async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([
        {
          id: 1,
          source: "experience.md",
          heading: "Oliver's experience — PRODEVS",
          content: "Used Redis caching which cut DB load by 30%.",
          rank: 0.9,
        },
      ]),
    } as unknown as Pick<PrismaClient, "$queryRaw">;

    const result = await runSearchKnowledge({ query: "PRODEVS Redis" }, prisma);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toEqual({
      source: "experience.md",
      heading: "Oliver's experience — PRODEVS",
      content: "Used Redis caching which cut DB load by 30%.",
    });
  });

  it("rejects empty or overly long queries", async () => {
    const prisma = { $queryRaw: vi.fn() } as unknown as Pick<
      PrismaClient,
      "$queryRaw"
    >;

    await expect(runSearchKnowledge({ query: "   " }, prisma)).rejects.toThrow(
      /Invalid search_knowledge input/
    );
    await expect(
      runSearchKnowledge({ query: "a".repeat(201) }, prisma)
    ).rejects.toThrow(/Invalid search_knowledge input/);
  });

  it("handles empty database results gracefully", async () => {
    const prisma = {
      $queryRaw: vi.fn().mockResolvedValue([]),
    } as unknown as Pick<PrismaClient, "$queryRaw">;

    const result = await runSearchKnowledge({ query: "quantum physics" }, prisma);
    expect(result.results).toEqual([]);
    expect(result.message).toContain("No matching");
  });
});

describe("get_github_projects tool", () => {
  it("fetches repos, skips forks, and caches in Redis for 10 minutes", async () => {
    const redis = new MockRedis();
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            name: "route-pilot",
            description: "Express route analyzer",
            language: "JavaScript",
            stargazers_count: 12,
            html_url: "https://github.com/oliverTwist2/route-pilot",
            updated_at: "2026-01-01T00:00:00Z",
            fork: false,
          },
          {
            name: "forked-repo",
            description: "Should be skipped",
            language: "TypeScript",
            stargazers_count: 99,
            html_url: "https://github.com/oliverTwist2/forked-repo",
            updated_at: "2026-01-01T00:00:00Z",
            fork: true,
          },
        ]),
        { status: 200 }
      )
    );

    const first = await runGetGithubProjects({}, { redis, fetchFn });
    expect(first.cached).toBe(false);
    expect(first.repos).toEqual([
      {
        name: "route-pilot",
        description: "Express route analyzer",
        language: "JavaScript",
        stars: 12,
        url: "https://github.com/oliverTwist2/route-pilot",
        updated_at: "2026-01-01T00:00:00Z",
      },
    ]);
    expect(redis.lastSetTtl.get("github:repos:oliverTwist2")).toBe(600);

    const second = await runGetGithubProjects({}, { redis, fetchFn });
    expect(second.cached).toBe(true);
    expect(second.repos).toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("rejects unexpected input properties", async () => {
    const redis = new MockRedis();
    await expect(
      runGetGithubProjects({ username: "someone_else" }, { redis })
    ).rejects.toThrow(/Invalid get_github_projects input/);
  });

  it("handles empty repository lists", async () => {
    const redis = new MockRedis();
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));

    const result = await runGetGithubProjects({}, { redis, fetchFn });
    expect(result.repos).toEqual([]);
    expect(result.error).toBeUndefined();
  });

  it("returns a friendly error when GitHub API is rate-limited", async () => {
    const redis = new MockRedis();
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status: 403,
        headers: { "x-ratelimit-remaining": "0" },
      })
    );

    const result = await runGetGithubProjects({}, { redis, fetchFn });
    expect(result.repos).toEqual([]);
    expect(result.error).toMatch(/rate limit/i);
  });
});

describe("notify_oliver tool", () => {
  it("sends a Telegram message on valid input", async () => {
    const redis = new MockRedis();
    const fetchFn = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));

    const result = await runNotifyOliver(
      {
        name: "Ada Lovelace",
        contact: "ada@example.com",
        message: "Would love to discuss a backend contract.",
      },
      {
        redis,
        telegramBotToken: "bot-token",
        telegramChatId: "12345",
        fetchFn,
      }
    );

    expect(result.sent).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn).toHaveBeenCalledWith(
      "https://api.telegram.org/botbot-token/sendMessage",
      expect.objectContaining({ method: "POST" })
    );
  });

  it("rejects missing or over-length fields", async () => {
    const redis = new MockRedis();
    const deps = {
      redis,
      telegramBotToken: "bot-token",
      telegramChatId: "12345",
    };

    await expect(
      runNotifyOliver({ name: "", contact: "a@b.com", message: "Hi" }, deps)
    ).rejects.toThrow(/Invalid notify_oliver input/);
    await expect(
      runNotifyOliver(
        { name: "n".repeat(81), contact: "a@b.com", message: "Hi" },
        deps
      )
    ).rejects.toThrow(/Invalid notify_oliver input/);
    await expect(
      runNotifyOliver(
        { name: "Ada", contact: "c".repeat(121), message: "Hi" },
        deps
      )
    ).rejects.toThrow(/Invalid notify_oliver input/);
    await expect(
      runNotifyOliver(
        { name: "Ada", contact: "a@b.com", message: "m".repeat(501) },
        deps
      )
    ).rejects.toThrow(/Invalid notify_oliver input/);
  });

  it("handles missing Telegram configuration gracefully without crashing", async () => {
    const redis = new MockRedis();
    const result = await runNotifyOliver(
      { name: "Ada", contact: "ada@example.com", message: "Hello" },
      { redis, telegramBotToken: "", telegramChatId: "" }
    );
    expect(result.sent).toBe(false);
    expect(result.error).toContain("oliverikegah@gmail.com");
  });
});
