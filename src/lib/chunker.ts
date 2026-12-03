export interface KnowledgeChunkInput {
  source: string;
  heading: string;
  content: string;
}

export function stripHtmlComments(markdown: string): string {
  return markdown.replace(/<!--[\s\S]*?-->/g, "");
}

export function parseMarkdownChunks(
  rawMarkdown: string,
  source: string
): KnowledgeChunkInput[] {
  const cleaned = stripHtmlComments(rawMarkdown).replace(/\r\n/g, "\n");
  const lines = cleaned.split("\n");

  let h1Title = source.replace(/\.md$/i, "");
  for (const line of lines) {
    const h1Match = /^#\s+(.+?)\s*$/.exec(line);
    if (h1Match?.[1]) {
      h1Title = h1Match[1].trim();
      break;
    }
  }

  const chunks: KnowledgeChunkInput[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flush = () => {
    if (!currentHeading) return;
    const body = currentBody.join("\n").trim();
    if (!body) return;
    chunks.push({
      source,
      heading: `${h1Title} — ${currentHeading}`,
      content: body,
    });
  };

  for (const line of lines) {
    const h2Match = /^##\s+(.+?)\s*$/.exec(line);
    if (h2Match?.[1]) {
      flush();
      currentHeading = h2Match[1].trim();
      currentBody = [];
    } else if (currentHeading !== null) {
      currentBody.push(line);
    }
  }

  flush();
  return chunks;
}
