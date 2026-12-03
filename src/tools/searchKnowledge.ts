import type { PrismaClient } from "@prisma/client";
import { z } from "zod";

export const searchKnowledgeSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, "Query must not be empty")
    .max(200, "Query must be at most 200 characters"),
});

export type SearchKnowledgeInput = z.infer<typeof searchKnowledgeSchema>;

export interface SearchKnowledgeRow {
  id: number;
  source: string;
  heading: string;
  content: string;
  rank?: number;
}

export interface SearchKnowledgeResult {
  results: Array<{
    source: string;
    heading: string;
    content: string;
  }>;
  message?: string;
}

export const searchKnowledgeToolDef = {
  name: "search_knowledge",
  description:
    "Search Oliver Ikegah's verified knowledge base (bio, experience, education, projects, skills, technical writing, availability) using PostgreSQL full-text search. Returns up to 4 relevant sections with source filenames.",
  input_schema: {
    type: "object" as const,
    properties: {
      query: {
        type: "string",
        description:
          "Keywords or natural language search query about Oliver (e.g. 'PRODEVS Redis', 'Route-Pilot', 'Mechatronics degree', 'availability').",
      },
    },
    required: ["query"],
    additionalProperties: false,
  },
};

export async function runSearchKnowledge(
  rawInput: unknown,
  prisma: Pick<PrismaClient, "$queryRaw">
): Promise<SearchKnowledgeResult> {
  const parsed = searchKnowledgeSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new Error(
      `Invalid search_knowledge input: ${parsed.error.issues.map((i) => i.message).join(", ")}`
    );
  }

  const { query } = parsed.data;
  const rows = await prisma.$queryRaw<SearchKnowledgeRow[]>`
    SELECT id, source, heading, content,
           ts_rank("tsvector", websearch_to_tsquery('english', ${query})) AS rank
    FROM "Chunk"
    WHERE "tsvector" @@ websearch_to_tsquery('english', ${query})
    ORDER BY rank DESC, id ASC
    LIMIT 4
  `;

  if (rows.length === 0) {
    return {
      results: [],
      message: "No matching entries found in Oliver's knowledge base.",
    };
  }

  return {
    results: rows.map((row) => ({
      source: row.source,
      heading: row.heading,
      content: row.content,
    })),
  };
}
