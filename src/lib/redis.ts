import { Redis } from "@upstash/redis";
import { getConfig } from "../config.js";

export interface SessionMessage {
  role: "user" | "assistant";
  content: string;
}

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: "EX", time: number): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ping(): Promise<string>;
}

const SESSION_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const MAX_TURNS = 10;

let redisClient: Redis | null = null;

export function getRedis(): RedisLike {
  if (!redisClient) {
    getConfig();
    redisClient = Redis.fromEnv();
  }
  return {
    get: (key) => redisClient!.get<string>(key),
    set: (key, value, _expiryMode, time) =>
      redisClient!.set(key, value, { ex: time }),
    incr: (key) => redisClient!.incr(key),
    expire: (key, seconds) => redisClient!.expire(key, seconds),
    ping: () => redisClient!.ping(),
  };
}

export async function disconnectRedis(): Promise<void> {
  redisClient = null;
}

export function sessionKey(sessionId: string): string {
  return `session:${sessionId}`;
}

export async function getSessionHistory(
  redis: Pick<RedisLike, "get">,
  sessionId: string
): Promise<SessionMessage[]> {
  const raw = await redis.get(sessionKey(sessionId));
  if (!raw) return [];

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SessionMessage =>
        typeof item === "object" &&
        item !== null &&
        (item as SessionMessage).role !== undefined &&
        ((item as SessionMessage).role === "user" ||
          (item as SessionMessage).role === "assistant") &&
        typeof (item as SessionMessage).content === "string"
    );
  } catch {
    return [];
  }
}

export async function saveSessionHistory(
  redis: Pick<RedisLike, "set">,
  sessionId: string,
  messages: SessionMessage[]
): Promise<void> {
  const maxMessages = MAX_TURNS * 2;
  let trimmed = messages.slice(-maxMessages);
  // Ensure conversation history begins on a user turn
  while (trimmed.length > 0 && trimmed[0]?.role !== "user") {
    trimmed = trimmed.slice(1);
  }
  await redis.set(
    sessionKey(sessionId),
    JSON.stringify(trimmed),
    "EX",
    SESSION_TTL_SECONDS
  );
}
