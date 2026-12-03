import { z } from "zod";
import { logger } from "../lib/logger.js";
import { consumeNotificationQuota } from "../lib/ratelimit.js";
import type { RedisLike } from "../lib/redis.js";

export const notifyOliverSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Visitor name is required")
    .max(80, "Name must be at most 80 characters"),
  contact: z
    .string()
    .trim()
    .min(1, "Contact detail is required")
    .max(120, "Contact detail must be at most 120 characters"),
  message: z
    .string()
    .trim()
    .min(1, "Message is required")
    .max(500, "Message must be at most 500 characters"),
});

export type NotifyOliverInput = z.infer<typeof notifyOliverSchema>;

export interface NotifyOliverResult {
  sent: boolean;
  message?: string;
  error?: string;
}

export const notifyOliverToolDef = {
  name: "notify_oliver",
  description:
    "Send a direct message to Oliver via Telegram. Only call this when the visitor explicitly wants to contact Oliver and has provided their name, a contact detail (email, handle, etc.), and a message.",
  input_schema: {
    type: "object" as const,
    properties: {
      name: {
        type: "string",
        description: "Visitor's name (max 80 characters).",
      },
      contact: {
        type: "string",
        description: "Visitor's contact detail such as email or handle (max 120 characters).",
      },
      message: {
        type: "string",
        description: "Message to forward to Oliver (max 500 characters).",
      },
    },
    required: ["name", "contact", "message"],
    additionalProperties: false,
  },
};

export interface NotifyOliverDeps {
  redis: Pick<RedisLike, "incr" | "expire">;
  telegramBotToken?: string;
  telegramChatId?: string;
  fetchFn?: typeof fetch;
}

export async function runNotifyOliver(
  rawInput: unknown,
  deps: NotifyOliverDeps
): Promise<NotifyOliverResult> {
  const parsed = notifyOliverSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Error(
      `Invalid notify_oliver input: ${parsed.error.issues.map((i) => i.message).join(", ")}`
    );
  }

  if (!deps.telegramBotToken || !deps.telegramChatId) {
    return {
      sent: false,
      error:
        "Telegram notifications are not configured right now. You can reach Oliver directly at oliverikegah@gmail.com.",
    };
  }

  const quota = await consumeNotificationQuota(deps.redis);
  if (!quota.allowed) {
    return {
      sent: false,
      error:
        "Daily message limit to Oliver has been reached for today. Please email him directly at oliverikegah@gmail.com.",
    };
  }

  const { name, contact, message } = parsed.data;
  const text = [
    "New message from Ask Oliver:",
    `Name: ${name}`,
    `Contact: ${contact}`,
    `Message: ${message}`,
  ].join("\n");

  const fetchImpl = deps.fetchFn ?? fetch;

  try {
    const response = await fetchImpl(
      `https://api.telegram.org/bot${deps.telegramBotToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: deps.telegramChatId,
          text,
        }),
      }
    );

    if (!response.ok) {
      logger.warn({ status: response.status }, "Telegram sendMessage failed");
      return {
        sent: false,
        error:
          "Failed to deliver your message to Oliver right now. Please try emailing oliverikegah@gmail.com.",
      };
    }

    return {
      sent: true,
      message: "Your message has been sent to Oliver.",
    };
  } catch (err) {
    logger.warn({ err }, "Telegram API request errored");
    return {
      sent: false,
      error:
        "Failed to reach the notification service. Please try emailing oliverikegah@gmail.com.",
    };
  }
}
