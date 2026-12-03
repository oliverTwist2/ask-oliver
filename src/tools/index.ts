import type Anthropic from "@anthropic-ai/sdk";
import type { PrismaClient } from "@prisma/client";
import type { RedisLike } from "../lib/redis.js";
import {
  getGithubProjectsToolDef,
  runGetGithubProjects,
} from "./getGithubProjects.js";
import { notifyOliverToolDef, runNotifyOliver } from "./notifyOliver.js";
import {
  runSearchKnowledge,
  searchKnowledgeToolDef,
} from "./searchKnowledge.js";

export const TOOL_DEFINITIONS: Anthropic.Tool[] = [
  searchKnowledgeToolDef,
  getGithubProjectsToolDef,
  notifyOliverToolDef,
];

export interface ToolRuntimeDeps {
  prisma: Pick<PrismaClient, "$queryRaw">;
  redis: Pick<RedisLike, "get" | "set" | "incr" | "expire">;
  githubToken?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  fetchFn?: typeof fetch;
}

export async function executeTool(
  name: string,
  input: unknown,
  deps: ToolRuntimeDeps
): Promise<{ content: string; isError: boolean }> {
  try {
    switch (name) {
      case "search_knowledge": {
        const result = await runSearchKnowledge(input, deps.prisma);
        return { content: JSON.stringify(result), isError: false };
      }
      case "get_github_projects": {
        const result = await runGetGithubProjects(input, {
          redis: deps.redis,
          githubToken: deps.githubToken,
          fetchFn: deps.fetchFn,
        });
        return { content: JSON.stringify(result), isError: false };
      }
      case "notify_oliver": {
        const result = await runNotifyOliver(input, {
          redis: deps.redis,
          telegramBotToken: deps.telegramBotToken,
          telegramChatId: deps.telegramChatId,
          fetchFn: deps.fetchFn,
        });
        return { content: JSON.stringify(result), isError: false };
      }
      default:
        return {
          content: JSON.stringify({ error: `Unknown tool: ${name}` }),
          isError: true,
        };
    }
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Tool execution failed";
    return {
      content: JSON.stringify({ error: message }),
      isError: true,
    };
  }
}
