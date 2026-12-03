import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { runAgent, type AnthropicLike } from "../src/agent.js";
import { makeMockStream, MockRedis } from "./helpers/mocks.js";

function makePrismaMock(rows: unknown[] = []) {
  return {
    $queryRaw: vi.fn().mockResolvedValue(rows),
  } as unknown as Pick<PrismaClient, "$queryRaw">;
}

describe("agent loop", () => {
  it("handles a single tool call and streams final text", async () => {
    const redis = new MockRedis();
    const prisma = makePrismaMock([
      {
        id: 1,
        source: "experience.md",
        heading: "Experience — PRODEVS",
        content: "Used Redis caching which reduced database load by 30%.",
      },
    ]);

    const create = vi
      .fn()
      .mockResolvedValueOnce(
        makeMockStream(
          [
            {
              type: "tool_use",
              id: "tu_1",
              name: "search_knowledge",
              input: { query: "PRODEVS" },
            },
          ],
          "tool_use"
        )
      )
      .mockResolvedValueOnce(
        makeMockStream(
          [
            {
              type: "text",
              text: "At PRODEVS, Oliver used Redis caching to reduce DB load by 30%.",
            },
          ],
          "end_turn"
        )
      );

    const anthropic: AnthropicLike = { messages: { create } };
    const deltas: string[] = [];

    const result = await runAgent({
      anthropic,
      model: "claude-haiku-5-5",
      history: [],
      userMessage: "What did Oliver do at PRODEVS?",
      toolDeps: { prisma, redis },
      onDelta: (t) => deltas.push(t),
    });

    expect(result.failed).toBe(false);
    expect(result.toolsUsed).toEqual(["search_knowledge"]);
    expect(deltas.join("")).toContain("30%");
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("handles multiple tool calls in a single conversation", async () => {
    const redis = new MockRedis();
    const prisma = makePrismaMock([
      {
        id: 2,
        source: "projects.md",
        heading: "Projects — Route-Pilot",
        content: "Route-Pilot is an npm CLI for Express.js routes.",
      },
    ]);
    const fetchFn = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            name: "route-pilot",
            description: "Express route CLI",
            language: "JavaScript",
            stargazers_count: 5,
            html_url: "https://github.com/oliverTwist2/route-pilot",
            updated_at: "2026-01-01T00:00:00Z",
            fork: false,
          },
        ]),
        { status: 200 }
      )
    );

    const create = vi
      .fn()
      .mockResolvedValueOnce(
        makeMockStream(
          [
            {
              type: "tool_use",
              id: "tu_1",
              name: "search_knowledge",
              input: { query: "projects" },
            },
            {
              type: "tool_use",
              id: "tu_2",
              name: "get_github_projects",
              input: {},
            },
          ],
          "tool_use"
        )
      )
      .mockResolvedValueOnce(
        makeMockStream(
          [{ type: "text", text: "Oliver built Route-Pilot on GitHub." }],
          "end_turn"
        )
      );

    const result = await runAgent({
      anthropic: { messages: { create } },
      model: "claude-haiku-5-5",
      history: [],
      userMessage: "What has Oliver built on GitHub?",
      toolDeps: { prisma, redis, fetchFn },
      onDelta: () => {},
    });

    expect(result.failed).toBe(false);
    expect(result.toolsUsed).toEqual(["search_knowledge", "get_github_projects"]);
    expect(result.reply).toContain("Route-Pilot");
  });

  it("enforces the 4-iteration cap when Claude keeps requesting tools", async () => {
    const redis = new MockRedis();
    const prisma = makePrismaMock([]);
    const create = vi.fn().mockImplementation(() =>
      Promise.resolve(
        makeMockStream(
          [
            {
              type: "tool_use",
              id: "tu_loop",
              name: "search_knowledge",
              input: { query: "oliver" },
            },
          ],
          "tool_use"
        )
      )
    );

    const deltas: string[] = [];
    const result = await runAgent({
      anthropic: { messages: { create } },
      model: "claude-haiku-5-5",
      history: [],
      userMessage: "Loop forever",
      toolDeps: { prisma, redis },
      onDelta: (t) => deltas.push(t),
    });

    expect(create).toHaveBeenCalledTimes(4);
    expect(result.failed).toBe(false);
    expect(deltas.join("")).toContain("I don't have that information");
  });

  it("returns a friendly error without leaking secrets on Anthropic API failure", async () => {
    const redis = new MockRedis();
    const prisma = makePrismaMock([]);
    const create = vi
      .fn()
      .mockRejectedValue(
        new Error("401 Unauthorized sk-ant-secret-key-leak")
      );

    const deltas: string[] = [];
    const result = await runAgent({
      anthropic: { messages: { create } },
      model: "claude-haiku-5-5",
      history: [],
      userMessage: "Hello",
      toolDeps: { prisma, redis },
      onDelta: (t) => deltas.push(t),
    });

    expect(result.failed).toBe(true);
    expect(result.reply).not.toContain("sk-ant-secret-key-leak");
    expect(result.reply).toContain("temporary issue");
    expect(deltas.join("")).toContain("temporary issue");
  });
});
