import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { transformWithOxc } from "vite";
import { WELT_ERROR_CATALOG } from "welt/errors";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const DOCS_DIR = join(REPO_ROOT, "docs");

const REQUIRED_TASK_DOCS = [
  "start.md",
  "routes.md",
  "data.md",
  "forms.md",
  "sessions.md",
  "streaming.md",
  "caching.md",
  "deploying.md",
  "testing.md",
  "coming-from-other-frameworks.md",
];

function extractExamples(markdown) {
  const examples = [];
  const re = /```(ts|tsx)\s+welt-example:([a-z0-9-]+)\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(markdown)) !== null) {
    examples.push({ lang: m[1], name: m[2], code: m[3] });
  }
  return examples;
}

test("every task doc page exists and every runnable example executes cleanly", async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), "welt-docs-exec-"));
  // Place transformed .mjs scripts inside a temp dir inside REPO_ROOT so `welt` workspace imports resolve.
  const runDir = join(REPO_ROOT, ".welt-docs-test-tmp");
  mkdirSync(runDir, { recursive: true });
  try {
    let executed = 0;
    for (const file of REQUIRED_TASK_DOCS) {
      const abs = join(DOCS_DIR, file);
      assert.ok(existsSync(abs), `Missing required doc page: docs/${file}`);
      const md = readFileSync(abs, "utf8");
      const examples = extractExamples(md);
      assert.ok(
        examples.length >= 1,
        `Doc page docs/${file} must include at least one runnable welt-example block`,
      );

      for (const ex of examples) {
        const filename = `${file.replace(".md", "")}-${ex.name}.${ex.lang}`;
        const transformed = await transformWithOxc(ex.code, filename, {
          lang: ex.lang,
          jsx: { runtime: "automatic", development: false },
        });
        const mjsFile = join(runDir, `${file.replace(".md", "")}-${ex.name}.mjs`);
        writeFileSync(mjsFile, transformed.code, "utf8");
        await import(`${pathToFileURL(mjsFile).href}?run=${executed++}`);
      }
    }
    assert.ok(executed >= REQUIRED_TASK_DOCS.length);
  } finally {
    rmSync(runDir, { recursive: true, force: true });
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("llms.txt is under 6 kB, AGENTS.md is concise, and every stable error code has a page", () => {
  const llmsPath = join(REPO_ROOT, "llms.txt");
  assert.ok(existsSync(llmsPath), "Missing llms.txt at repository root");
  const llmsBuf = readFileSync(llmsPath);
  assert.ok(
    llmsBuf.byteLength < 6 * 1024,
    `llms.txt must be under 6 kB (6144 bytes), got ${llmsBuf.byteLength} bytes`,
  );
  const llmsText = llmsBuf.toString("utf8");
  for (const doc of REQUIRED_TASK_DOCS) {
    assert.ok(llmsText.includes(`docs/${doc}`), `llms.txt must link docs/${doc}`);
  }

  const agentsPath = join(REPO_ROOT, "packages/welt/AGENTS.md");
  const agentsText = readFileSync(agentsPath, "utf8");
  const approxTokens = Math.ceil(agentsText.length / 4);
  assert.ok(approxTokens < 2000, `AGENTS.md should be under 2,000 tokens, approx ${approxTokens}`);

  const errorsIndexPath = join(DOCS_DIR, "errors/index.md");
  assert.ok(existsSync(errorsIndexPath), "Missing docs/errors/index.md");
  const errorsIndex = readFileSync(errorsIndexPath, "utf8");

  assert.ok(WELT_ERROR_CATALOG.length >= 25, "Expected full error catalog");
  for (const info of WELT_ERROR_CATALOG) {
    const pagePath = join(DOCS_DIR, "errors", `${info.code}.md`);
    assert.ok(existsSync(pagePath), `Missing error page docs/errors/${info.code}.md`);
    const page = readFileSync(pagePath, "utf8");
    assert.ok(page.includes(info.code), `Error page must mention ${info.code}`);
    assert.match(page, /## Reason/, `Error page ${info.code} must explain the reason`);
    assert.match(page, /## Fix/, `Error page ${info.code} must explain the fix`);
    assert.ok(errorsIndex.includes(info.code), `docs/errors/index.md must link ${info.code}`);
  }
});
