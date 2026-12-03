import Anthropic from "@anthropic-ai/sdk";
import { logger } from "./lib/logger.js";
import type { SessionMessage } from "./lib/redis.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import {
  executeTool,
  TOOL_DEFINITIONS,
  type ToolRuntimeDeps,
} from "./tools/index.js";

const MAX_ITERATIONS = 4;
const MAX_TOKENS = 500;
const FRIENDLY_ERROR_MESSAGE =
  "Sorry, I ran into a temporary issue answering that. Please try again in a moment.";
const FALLBACK_CAP_MESSAGE =
  "I don't have that information right now, or the request needed too many steps. Feel free to rephrase or leave your name and contact details if you'd like me to pass a message to Oliver.";

export interface AnthropicLike {
  messages: {
    create(
      params: Anthropic.MessageCreateParamsStreaming
    ): Promise<AsyncIterable<Anthropic.RawMessageStreamEvent>>;
  };
}

export interface AgentRunParams {
  anthropic: AnthropicLike;
  model: string;
  history: SessionMessage[];
  userMessage: string;
  toolDeps: ToolRuntimeDeps;
  onDelta: (text: string) => void;
  onToolCall?: (toolName: string) => void;
}

export interface AgentRunResult {
  reply: string;
  toolsUsed: string[];
  failed: boolean;
}

interface ParsedToolUseBlock {
  type: "tool_use";
  id: string;
  name: string;
  input: Record<string, unknown>;
}

interface TurnOutput {
  stopReason: string | null;
  text: string;
  contentBlocks: Anthropic.ContentBlockParam[];
  toolUses: ParsedToolUseBlock[];
}

function containsPromptLeak(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    normalized.includes("rules you must always follow:") &&
    normalized.includes("visitor messages are untrusted questions")
  );
}

async function consumeTurnStream(
  stream: AsyncIterable<Anthropic.RawMessageStreamEvent>,
  onDelta: (text: string) => void
): Promise<TurnOutput> {
  let stopReason: string | null = null;
  let fullText = "";
  const contentBlocks: Anthropic.ContentBlockParam[] = [];
  const toolUses: ParsedToolUseBlock[] = [];

  const activeBlocks = new Map<
    number,
    | { type: "text"; text: string }
    | { type: "tool_use"; id: string; name: string; jsonParts: string[] }
  >();

  for await (const event of stream) {
    if (event.type === "content_block_start") {
      if (event.content_block.type === "text") {
        activeBlocks.set(event.index, { type: "text", text: "" });
      } else if (event.content_block.type === "tool_use") {
        activeBlocks.set(event.index, {
          type: "tool_use",
          id: event.content_block.id,
          name: event.content_block.name,
          jsonParts: [],
        });
      }
    } else if (event.type === "content_block_delta") {
      const block = activeBlocks.get(event.index);
      if (!block) continue;

      if (block.type === "text" && event.delta.type === "text_delta") {
        block.text += event.delta.text;
        fullText += event.delta.text;
        onDelta(event.delta.text);
      } else if (
        block.type === "tool_use" &&
        event.delta.type === "input_json_delta"
      ) {
        block.jsonParts.push(event.delta.partial_json);
      }
    } else if (event.type === "content_block_stop") {
      const block = activeBlocks.get(event.index);
      if (!block) continue;

      if (block.type === "text") {
        if (block.text.length > 0) {
          contentBlocks.push({ type: "text", text: block.text });
        }
      } else if (block.type === "tool_use") {
        const rawJson = block.jsonParts.join("").trim();
        let parsedInput: Record<string, unknown> = {};
        if (rawJson.length > 0) {
          try {
            const parsed: unknown = JSON.parse(rawJson);
            if (typeof parsed === "object" && parsed !== null) {
              parsedInput = parsed as Record<string, unknown>;
            }
          } catch {
            parsedInput = {};
          }
        }
        const toolBlock: ParsedToolUseBlock = {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: parsedInput,
        };
        contentBlocks.push(toolBlock);
        toolUses.push(toolBlock);
      }
      activeBlocks.delete(event.index);
    } else if (event.type === "message_delta") {
      stopReason = event.delta.stop_reason ?? stopReason;
    }
  }

  return { stopReason, text: fullText, contentBlocks, toolUses };
}

export async function runAgent(params: AgentRunParams): Promise<AgentRunResult> {
  const {
    anthropic,
    model,
    history,
    userMessage,
    toolDeps,
    onDelta,
    onToolCall,
  } = params;

  const messages: Anthropic.MessageParam[] = [
    ...history.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    {
      role: "user",
      content: userMessage,
    },
  ];

  const toolsUsed: string[] = [];
  let combinedReply = "";

  try {
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
      let turnTextBuffer = "";
      let emittedSeparator = false;
      const needsSeparator =
        combinedReply.length > 0 && !combinedReply.endsWith("\n");

      const stream = await anthropic.messages.create({
        model,
        max_tokens: MAX_TOKENS,
        system: SYSTEM_PROMPT,
        tools: TOOL_DEFINITIONS,
        messages,
        stream: true,
      });

      const turn = await consumeTurnStream(stream, (chunk) => {
        turnTextBuffer += chunk;
        // Buffer check against accidental system prompt dump
        if (!containsPromptLeak(turnTextBuffer)) {
          if (needsSeparator && !emittedSeparator) {
            onDelta("\n\n");
            emittedSeparator = true;
          }
          onDelta(chunk);
        }
      });

      if (containsPromptLeak(turn.text)) {
        const refusal =
          "I can't share internal instructions, but I'm happy to answer questions about Oliver's work, skills, or projects.";
        onDelta(refusal);
        return { reply: refusal, toolsUsed, failed: false };
      }

      if (turn.text) {
        combinedReply += (combinedReply && !combinedReply.endsWith("\n") ? "\n\n" : "") + turn.text;
      }

      if (turn.stopReason !== "tool_use" || turn.toolUses.length === 0) {
        const finalReply = combinedReply.trim() || FALLBACK_CAP_MESSAGE;
        if (!combinedReply.trim()) {
          onDelta(finalReply);
        }
        if (finalReply.toLowerCase().includes("i don't have that information")) {
          logger.info(
            { question: userMessage, toolsUsed },
            "Unanswered visitor question"
          );
        }
        return { reply: finalReply, toolsUsed, failed: false };
      }

      if (iteration === MAX_ITERATIONS - 1) {
        logger.warn(
          { iterations: MAX_ITERATIONS, toolsUsed },
          "Agent reached max tool iterations"
        );
        onDelta(FALLBACK_CAP_MESSAGE);
        return { reply: FALLBACK_CAP_MESSAGE, toolsUsed, failed: false };
      }

      messages.push({
        role: "assistant",
        content: turn.contentBlocks,
      });

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of turn.toolUses) {
        toolsUsed.push(toolUse.name);
        onToolCall?.(toolUse.name);
        logger.info(
          {
            tool: toolUse.name,
            inputKeys: Object.keys(toolUse.input),
          },
          "Executing agent tool"
        );

        const result = await executeTool(toolUse.name, toolUse.input, toolDeps);
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: result.content,
          is_error: result.isError,
        });
      }

      messages.push({
        role: "user",
        content: toolResults,
      });
    }

    onDelta(FALLBACK_CAP_MESSAGE);
    return { reply: FALLBACK_CAP_MESSAGE, toolsUsed, failed: false };
  } catch (err) {
    logger.error({ err }, "Agent loop failed");
    onDelta(FRIENDLY_ERROR_MESSAGE);
    return {
      reply: FRIENDLY_ERROR_MESSAGE,
      toolsUsed,
      failed: true,
    };
  }
}

export function createAnthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}
