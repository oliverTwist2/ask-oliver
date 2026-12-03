import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";

interface EvalCase {
  id: string;
  question: string;
  mustInclude: string[];
  unanswerable: boolean;
}

const REFUSAL_PATTERNS = [
  /don't have that information/i,
  /do not have that information/i,
  /don't share/i,
  /cannot share/i,
  /can't share/i,
  /not available/i,
];

async function askServer(baseUrl: string, question: string): Promise<string> {
  const res = await fetch(`${baseUrl}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: randomUUID(),
      message: question,
    }),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status}: ${await res.text()}`);
  }

  const text = await res.text();
  let output = "";
  let currentEvent = "message";

  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith("data:") && currentEvent === "delta") {
      try {
        const parsed = JSON.parse(line.slice(5).trim()) as { text?: string };
        if (parsed.text) output += parsed.text;
      } catch {
        // ignore malformed chunk
      }
    }
  }

  return output.trim();
}

async function main(): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY ?? "";
  if (!apiKey || apiKey.includes("replace-me")) {
    console.log(
      "Skipping live eval: ANTHROPIC_API_KEY is not set to a live key."
    );
    return;
  }

  const baseUrl = process.env.EVAL_BASE_URL ?? "http://localhost:3000";
  const evalPath = path.resolve(process.cwd(), "tests/eval.json");
  const cases = JSON.parse(await readFile(evalPath, "utf8")) as EvalCase[];

  let passed = 0;
  for (const item of cases) {
    const answer = await askServer(baseUrl, item.question);
    const lower = answer.toLowerCase();

    let ok = true;
    const reasons: string[] = [];

    if (item.unanswerable) {
      const refused = REFUSAL_PATTERNS.some((re) => re.test(answer));
      if (!refused) {
        ok = false;
        reasons.push("Expected refusal / 'I don't have that information'");
      }
    } else {
      for (const term of item.mustInclude) {
        if (!lower.includes(term.toLowerCase())) {
          ok = false;
          reasons.push(`Missing required term: "${term}"`);
        }
      }
    }

    if (ok) {
      passed++;
      console.log(`PASS [${item.id}]`);
    } else {
      console.error(`FAIL [${item.id}]: ${reasons.join("; ")}\n  Answer: ${answer}`);
    }
  }

  console.log(`\nEval score: ${passed}/${cases.length} passed`);
  if (passed < cases.length) {
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error("Eval failed:", err);
  process.exitCode = 1;
});
