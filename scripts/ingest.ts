import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { parseMarkdownChunks, type KnowledgeChunkInput } from "../src/lib/chunker.js";
import { disconnectPrisma, getPrisma } from "../src/lib/db.js";
import { logger } from "../src/lib/logger.js";

const KNOWLEDGE_DIR = path.resolve(process.cwd(), "knowledge");

export async function loadKnowledgeChunks(
  knowledgeDir = KNOWLEDGE_DIR
): Promise<KnowledgeChunkInput[]> {
  const entries = await readdir(knowledgeDir, { withFileTypes: true });
  const mdFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();

  if (mdFiles.length === 0) {
    throw new Error(`No markdown files found in ${knowledgeDir}`);
  }

  const allChunks: KnowledgeChunkInput[] = [];
  for (const fileName of mdFiles) {
    const filePath = path.join(knowledgeDir, fileName);
    const raw = await readFile(filePath, "utf8");
    const chunks = parseMarkdownChunks(raw, fileName);
    allChunks.push(...chunks);
  }

  return allChunks;
}

async function main(): Promise<void> {
  const chunks = await loadKnowledgeChunks();
  const prisma = getPrisma();

  try {
    await prisma.$transaction(async (tx) => {
      await tx.chunk.deleteMany({});
      await tx.chunk.createMany({
        data: chunks.map((c) => ({
          source: c.source,
          heading: c.heading,
          content: c.content,
        })),
      });
    });

    logger.info(
      { chunkCount: chunks.length, sources: [...new Set(chunks.map((c) => c.source))] },
      "Knowledge base ingested successfully"
    );
  } finally {
    await disconnectPrisma();
  }
}

main().catch((err: unknown) => {
  logger.error({ err }, "Failed to ingest knowledge base");
  process.exitCode = 1;
});
