import type { RedisLike } from "./redis.js";

const IP_HOURLY_LIMIT = 20;
const IP_WINDOW_SECONDS = 60 * 60; // 1 hour
const DAILY_WINDOW_SECONDS = 60 * 60 * 24; // 24 hours
export const MAX_DAILY_NOTIFICATIONS = 3;

export interface RateLimitResult {
  allowed: boolean;
  reason?: "ip_hourly_limit" | "daily_global_limit";
  remaining?: number;
}

export function getUtcDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export async function checkChatRateLimit(
  redis: Pick<RedisLike, "incr" | "expire">,
  ip: string,
  dailyCap: number,
  now = new Date()
): Promise<RateLimitResult> {
  const normalizedIp = ip.trim() || "unknown";
  const ipKey = `rl:ip:${normalizedIp}`;
  const ipCount = await redis.incr(ipKey);
  if (ipCount === 1) {
    await redis.expire(ipKey, IP_WINDOW_SECONDS);
  }
  if (ipCount > IP_HOURLY_LIMIT) {
    return {
      allowed: false,
      reason: "ip_hourly_limit",
      remaining: 0,
    };
  }

  const dailyKey = `rl:daily:${getUtcDateKey(now)}`;
  const dailyCount = await redis.incr(dailyKey);
  if (dailyCount === 1) {
    await redis.expire(dailyKey, DAILY_WINDOW_SECONDS);
  }
  if (dailyCount > dailyCap) {
    return {
      allowed: false,
      reason: "daily_global_limit",
      remaining: 0,
    };
  }

  return {
    allowed: true,
    remaining: Math.min(IP_HOURLY_LIMIT - ipCount, dailyCap - dailyCount),
  };
}

export async function consumeNotificationQuota(
  redis: Pick<RedisLike, "incr" | "expire">,
  now = new Date()
): Promise<{ allowed: boolean; count: number }> {
  const key = `rl:notify:${getUtcDateKey(now)}`;
  const count = await redis.incr(key);
  if (count === 1) {
    await redis.expire(key, DAILY_WINDOW_SECONDS);
  }
  return {
    allowed: count <= MAX_DAILY_NOTIFICATIONS,
    count,
  };
}
