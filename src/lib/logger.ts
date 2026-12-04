import pino from "pino";

export const logger = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "*.apiKey",
      "*.token",
      "*.botToken",
      "*.password",
      "*.secret",
      "ANTHROPIC_API_KEY",
      "GITHUB_TOKEN",
      "TELEGRAM_BOT_TOKEN",
      "DATABASE_URL",
      "DATABASE_URL_UNPOOLED",
      "UPSTASH_REDIS_REST_URL",
      "UPSTASH_REDIS_REST_TOKEN",
    ],
    censor: "[REDACTED]",
  },
});
