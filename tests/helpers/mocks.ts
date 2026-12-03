import type Anthropic from "@anthropic-ai/sdk";
import type { RedisLike } from "../../src/lib/redis.js";

export class MockRedis implements RedisLike {
  private store = new Map<string, string>();
  public lastSetTtl = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(
    key: string,
    value: string,
    _expiryMode: "EX",
    time: number
  ): Promise<"OK"> {
    this.store.set(key, value);
    this.lastSetTtl.set(key, time);
    return "OK";
  }

  async incr(key: string): Promise<number> {
    const current = Number(this.store.get(key) ?? "0");
    const next = current + 1;
    this.store.set(key, String(next));
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    if (!this.store.has(key)) return 0;
    this.lastSetTtl.set(key, seconds);
    return 1;
  }

  async ping(): Promise<string> {
    return "PONG";
  }
}

export type StreamEventSpec =
  | { type: "text"; text: string }
  | {
      type: "tool_use";
      id: string;
      name: string;
      input: Record<string, unknown>;
    };

export async function* makeMockStream(
  blocks: StreamEventSpec[],
  stopReason: "end_turn" | "tool_use"
): AsyncIterable<Anthropic.RawMessageStreamEvent> {
  yield {
    type: "message_start",
    message: {
      id: "msg_mock",
      type: "message",
      role: "assistant",
      content: [],
      model: "claude-haiku-5-5",
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 10,
        output_tokens: 10,
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
      },
    },
  };

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block) continue;

    if (block.type === "text") {
      yield {
        type: "content_block_start",
        index: i,
        content_block: { type: "text", text: "", citations: null },
      };
      yield {
        type: "content_block_delta",
        index: i,
        delta: { type: "text_delta", text: block.text },
      };
      yield { type: "content_block_stop", index: i };
    } else {
      yield {
        type: "content_block_start",
        index: i,
        content_block: {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: {},
        },
      };
      yield {
        type: "content_block_delta",
        index: i,
        delta: {
          type: "input_json_delta",
          partial_json: JSON.stringify(block.input),
        },
      };
      yield { type: "content_block_stop", index: i };
    }
  }

  yield {
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 15 },
  };
  yield { type: "message_stop" };
}
