# Deploying Ask Oliver

This guide walks through deploying **Ask Oliver** using **Neon** (PostgreSQL), **Upstash** (Redis), and **Render** (Docker web service via `render.yaml`).

## 1. Provision Neon PostgreSQL

1. Create a free project in [Neon](https://neon.tech/).
2. Copy the pooled or direct PostgreSQL connection string (`postgresql://USER:PASSWORD@HOST/DB?sslmode=require`).
3. Keep this value ready as `DATABASE_URL`.

## 2. Provision Upstash Redis

1. Create a free Redis database in [Upstash](https://upstash.com/).
2. Copy the Redis connection URL (`rediss://default:PASSWORD@HOST:PORT`).
3. Keep this value ready as `REDIS_URL`.

## 3. Configure Environment Variables

Set these variables in your Render service (defined in `render.yaml`):

| Variable | Description | Example / Default |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | Your Anthropic API key | `sk-ant-...` |
| `ANTHROPIC_MODEL` | Claude model ID | `claude-haiku-5-5` |
| `DATABASE_URL` | Neon PostgreSQL connection string | `postgresql://...` |
| `REDIS_URL` | Upstash Redis connection URL | `rediss://...` |
| `GITHUB_TOKEN` | Optional GitHub PAT for higher API rate limits | *(optional)* |
| `TELEGRAM_BOT_TOKEN` | Bot token from `@BotFather` | `123456:ABC...` |
| `TELEGRAM_CHAT_ID` | Your personal Telegram chat ID | `123456789` |
| `ALLOWED_ORIGIN` | Public origin of your deployed app | `https://ask-oliver.onrender.com` |
| `DAILY_CAP` | Global daily chat request cap | `500` |
| `PORT` | Server listening port | `3000` |

## 4. Deploy on Render

1. Push this repository to GitHub.
2. In Render, choose **New -> Blueprint** and select the repo (`render.yaml` is detected automatically).
3. Fill in the secret environment variables (`ANTHROPIC_API_KEY`, `DATABASE_URL`, `REDIS_URL`, `ALLOWED_ORIGIN`, and optional Telegram/GitHub tokens).
4. Deploy. On startup, the container runs `npx prisma migrate deploy` and starts `node dist/src/server.js`.

## 5. Run the Knowledge Base Ingest

Once the service is live and migrations have succeeded, populate the `Chunk` table from `/knowledge/*.md`:

- **Via Render Shell:**
  ```bash
  npm run ingest:prod
  ```
- **Or locally against your Neon `DATABASE_URL`:**
  ```bash
  DATABASE_URL="postgresql://..." npm run ingest
  ```

The ingest script strips HTML comments, splits by `## ` headings, prefixes each heading with the file's `# ` H1 title, and atomically replaces existing rows—so it is safe to re-run whenever you update `/knowledge/*.md`.

## 6. Smoke Test

1. Check `/health`:
   ```bash
   curl https://YOUR-APP-URL/health
   # Expected: {"status":"ok","db":"ok","redis":"ok"}
   ```
2. Open `https://YOUR-APP-URL/` in a browser and ask `"What did Oliver do at PRODEVS?"`.

> **Free-tier sleep note:** Render free-tier web services (and some free Postgres tiers) spin down after inactivity, causing a 30–60 second cold start on the first request. **Ping `/health` a minute before sharing your portfolio link** (or before interviews) so the container and database are warm.
