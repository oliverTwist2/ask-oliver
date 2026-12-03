import { z } from "zod";
import { logger } from "../lib/logger.js";
import type { RedisLike } from "../lib/redis.js";

export const getGithubProjectsSchema = z.object({}).strict();

export interface GithubRepoSummary {
  name: string;
  description: string | null;
  language: string | null;
  stars: number;
  url: string;
  updated_at: string;
}

export interface GetGithubProjectsResult {
  repos: GithubRepoSummary[];
  cached?: boolean;
  error?: string;
}

interface RawGithubRepo {
  name: string;
  description: string | null;
  language: string | null;
  stargazers_count: number;
  html_url: string;
  updated_at: string;
  fork: boolean;
}

const GITHUB_USERNAME = "oliverTwist2";
const CACHE_KEY = `github:repos:${GITHUB_USERNAME}`;
const CACHE_TTL_SECONDS = 600; // 10 minutes

export const getGithubProjectsToolDef = {
  name: "get_github_projects",
  description:
    "Fetch Oliver's live public non-fork repositories from GitHub (oliverTwist2), including name, description, primary language, star count, URL, and last updated timestamp.",
  input_schema: {
    type: "object" as const,
    properties: {},
    additionalProperties: false,
  },
};

export interface GithubProjectsDeps {
  redis: Pick<RedisLike, "get" | "set">;
  githubToken?: string;
  fetchFn?: typeof fetch;
}

export async function runGetGithubProjects(
  rawInput: unknown,
  deps: GithubProjectsDeps
): Promise<GetGithubProjectsResult> {
  const parsed = getGithubProjectsSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new Error(
      `Invalid get_github_projects input: ${parsed.error.issues.map((i) => i.message).join(", ")}`
    );
  }

  try {
    const cached = await deps.redis.get(CACHE_KEY);
    if (cached) {
      const repos = JSON.parse(cached) as GithubRepoSummary[];
      return { repos, cached: true };
    }
  } catch (err) {
    logger.warn({ err }, "Failed to read GitHub cache from Redis");
  }

  const fetchImpl = deps.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "ask-oliver-portfolio-agent",
  };
  if (deps.githubToken) {
    headers.Authorization = `Bearer ${deps.githubToken}`;
  }

  try {
    const response = await fetchImpl(
      `https://api.github.com/users/${GITHUB_USERNAME}/repos?per_page=100&sort=updated`,
      { headers }
    );

    const rateRemaining = response.headers.get("x-ratelimit-remaining");
    if (
      response.status === 429 ||
      (response.status === 403 && rateRemaining === "0")
    ) {
      return {
        repos: [],
        error:
          "GitHub API rate limit reached right now. Please try again in a few minutes.",
      };
    }

    if (!response.ok) {
      return {
        repos: [],
        error: `Unable to fetch GitHub repositories at the moment (status ${response.status}).`,
      };
    }

    const rawRepos = (await response.json()) as RawGithubRepo[];
    if (!Array.isArray(rawRepos)) {
      return {
        repos: [],
        error: "Received unexpected response from GitHub.",
      };
    }

    const repos: GithubRepoSummary[] = rawRepos
      .filter((repo) => !repo.fork)
      .map((repo) => ({
        name: repo.name,
        description: repo.description ?? null,
        language: repo.language ?? null,
        stars: repo.stargazers_count ?? 0,
        url: repo.html_url,
        updated_at: repo.updated_at,
      }));

    try {
      await deps.redis.set(
        CACHE_KEY,
        JSON.stringify(repos),
        "EX",
        CACHE_TTL_SECONDS
      );
    } catch (err) {
      logger.warn({ err }, "Failed to write GitHub cache to Redis");
    }

    return { repos, cached: false };
  } catch (err) {
    logger.warn({ err }, "GitHub API request failed");
    return {
      repos: [],
      error: "GitHub is currently unreachable. Please try again later.",
    };
  }
}
