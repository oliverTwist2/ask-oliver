import { describe, expect, it } from "vitest";
import { loadKnowledgeChunks } from "../scripts/ingest.js";
import { parseMarkdownChunks, stripHtmlComments } from "../src/lib/chunker.js";

describe("markdown chunker", () => {
  it("strips HTML comments before chunking and prefixes headings with H1", () => {
    const md = `# Oliver's projects

## Ask Oliver
<!-- TODO: remove me -->
Built with Hono and Postgres.

<!--
multi-line comment
-->
## Empty Section
<!-- only a comment here -->

## Route-Pilot
CLI for Express routes.
`;
    const chunks = parseMarkdownChunks(md, "projects.md");
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toEqual({
      source: "projects.md",
      heading: "Oliver's projects — Ask Oliver",
      content: "Built with Hono and Postgres.",
    });
    expect(chunks[1]).toEqual({
      source: "projects.md",
      heading: "Oliver's projects — Route-Pilot",
      content: "CLI for Express routes.",
    });
  });

  it("strips multiline HTML comments cleanly", () => {
    const cleaned = stripHtmlComments("Before\n<!-- hidden\nblock -->\nAfter");
    expect(cleaned).toBe("Before\n\nAfter");
  });

  it("loads real /knowledge/*.md files without TODO placeholders", async () => {
    const chunks = await loadKnowledgeChunks();
    expect(chunks.length).toBeGreaterThanOrEqual(15);
    for (const chunk of chunks) {
      expect(chunk.heading).toContain("—");
      expect(chunk.content).not.toContain("TODO(Oliver)");
      expect(chunk.content).not.toContain("YOUR-PORTFOLIO-URL");
    }
  });
});
