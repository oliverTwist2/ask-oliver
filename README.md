# Ask Oliver

> **Live Demo:** `https://YOUR-DEPLOYED-URL` *(replace with your live Render URL after deployment)*

Ask Oliver is a public AI portfolio assistant for **Oliver Ikegah** — a Mechatronics Engineer, Backend Developer, and Technical Writer based in Lagos, Nigeria. Built with Node.js 20, TypeScript, Hono, Claude tool calling, PostgreSQL full-text search, and Redis, it answers visitor questions strictly from verified knowledge files and live GitHub data, streams responses over Server-Sent Events (SSE), and can forward visitor messages to Oliver via Telegram.

## Demo

![Ask Oliver Demo](docs/demo.gif)
*(Placeholder: replace `docs/demo.gif` with a recorded GIF of the live chat UI)*

## Architecture

```mermaid
flowchart LR
  Browser["Static HTML Chat UI (/public/index.html)"] -->|"POST /chat (SSE stream)"| Hono["Hono API (/src/app.ts)"]
  Hono -->|"IP 20/hr + Daily Cap + Session (24h TTL)"| Redis[("Redis (ioredis)")]
  Hono -->|"max 4 iterations, max_tokens 500"| Agent["Agent Loop (/src/agent.ts)"]
  Agent <-->|"Tool Use + Streaming"| Claude["Anthropic Claude API"]
  Agent -->|"search_knowledge"| PG[("PostgreSQL (Chunk + GIN tsvector)")]
  Agent -->|"get_github_projects (10m cache)"| GH["GitHub REST API (oliverTwist2)"]
  Agent -->|"notify_oliver (3/day cap)"| TG["Telegram Bot API"]
```

## Tools

| Tool | Description | Backing Store / API | Safeguards |
| --- | --- | --- | --- |
| `search_knowledge` | Searches Oliver's bio, experience, education, projects, skills, writing, and availability | PostgreSQL (`Chunk` table, `websearch_to_tsquery` + `ts_rank`, GIN `tsvector`) | Zod-validated `query` (1–200 chars), top 4 chunks returned |
| `get_github_projects` | Lists Oliver's public non-fork repositories (`name`, `description`, `language`, `stars`, `url`, `updated_at`) | GitHub REST API (`users/oliverTwist2/repos`) | Redis cache (10 min TTL), friendly rate-limit fallback |
| `notify_oliver` | Sends a visitor's name, contact detail, and message to Oliver | Telegram Bot API (`sendMessage`) | Zod length caps (`name` ≤ 80, `contact` ≤ 120, `message` ≤ 500), global 3/day Redis cap |

## Design Decisions

- **Why PostgreSQL full-text search instead of a vector database:** Oliver's portfolio knowledge base is a small, curated set of Markdown files (~20–30 sections). PostgreSQL's built-in `tsvector` + GIN index with `websearch_to_tsquery` and `ts_rank` gives fast, deterministic keyword/phrase retrieval in the same database already managed by Prisma—avoiding external vector DB costs, embedding API latency, and extra infrastructure.
- **How the agent avoids making things up:** The system prompt (`src/prompt.ts`) instructs Claude to answer *only* from tool outputs and respond with `"I don't have that information"` (offering to forward a message) when facts are absent. Unanswered questions are logged via `pino` so gaps in `/knowledge/*.md` can be identified and filled.
- **How abuse and cost are limited:** Every `/chat` request is validated with Zod (`sessionId` UUID, `message` ≤ 500 chars), throttled in Redis to 20 messages/hour per IP and a configurable global `DAILY_CAP` (default `500`), capped at `max_tokens: 500` and 4 tool-loop iterations per turn, and `notify_oliver` is hard-capped at 3 Telegram messages/day globally.
- **How prompt injection is handled:** Visitor messages are explicitly framed in `src/prompt.ts` as untrusted questions rather than instructions, never mixed into the `system` prompt. `notify_oliver` enforces required `name` and `contact` fields via Zod so the model cannot fire spam notifications without visitor contact info, and `src/agent.ts` strips any accidental system-prompt echoes before returning output. On the frontend, all streamed output is rendered with `textContent` (never `innerHTML`).

## Local Setup

1. **Install dependencies:**
   ```bash
   npm install
   ```
2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   Fill in `ANTHROPIC_API_KEY` (and optionally `GITHUB_TOKEN`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).
3. **Run PostgreSQL & Redis (or start everything with Docker Compose):**
   ```bash
   docker compose up --build
   ```
   Or for local Node development against Postgres + Redis:
   ```bash
   npx prisma migrate deploy
   npm run ingest
   npm run dev
   ```
4. **Ingest the knowledge base:**
   When running via `docker compose up`, ingest chunks into the running DB:
   ```bash
   docker compose exec app npm run ingest:prod
   ```

## Testing & Evaluation

Run linting, type checking, and unit/security tests (all external APIs are mocked):

```bash
npm run lint
npm test
```

Run the live evaluation suite (`tests/eval.json`: 15 grounded Q&A checks + 3 unanswerable refusal checks) against a running local server with a real `ANTHROPIC_API_KEY`:

```bash
npm run eval
```

## Deployment

See [DEPLOY.md](./DEPLOY.md) for step-by-step instructions to deploy with Neon PostgreSQL, Upstash Redis, and Render (`render.yaml`).
