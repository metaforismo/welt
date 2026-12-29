import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";
import { WELT_ERROR_CATALOG } from "welt/errors";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const SRC_DIR = join(REPO_ROOT, "packages/welt/src");
const ERRORS_DOCS_DIR = join(REPO_ROOT, "docs/errors");
const CODE_RE = /\bWELT_(?:ERR|WARN)_[A-Z0-9_]+\b/g;

function collectCodesFromSource(dir, out = new Set()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectCodesFromSource(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && entry.name !== "errors.ts") {
      const content = readFileSync(full, "utf8");
      for (const m of content.matchAll(CODE_RE)) {
        out.add(m[0]);
      }
    }
  }
  return out;
}

test("error codes match in all directions across source, WELT_ERROR_CATALOG, and docs/errors", () => {
  const srcCodes = collectCodesFromSource(SRC_DIR);
  const catalogCodes = new Set(WELT_ERROR_CATALOG.map((e) => e.code));
  const docCodes = new Set(
    readdirSync(ERRORS_DOCS_DIR)
      .filter((f) => /^WELT_(?:ERR|WARN)_[A-Z0-9_]+\.md$/.test(f))
      .map((f) => f.slice(0, -3)),
  );

  // No duplicate catalog entries.
  assert.equal(catalogCodes.size, WELT_ERROR_CATALOG.length, "WELT_ERROR_CATALOG contains duplicate codes");

  // Source -> Catalog
  const inSrcNotCatalog = [...srcCodes].filter((c) => !catalogCodes.has(c)).sort();
  assert.deepEqual(
    inSrcNotCatalog,
    [],
    `Codes in packages/welt/src missing from WELT_ERROR_CATALOG: ${inSrcNotCatalog.join(", ")}`,
  );

  // Catalog -> Source
  const inCatalogNotSrc = [...catalogCodes].filter((c) => !srcCodes.has(c)).sort();
  assert.deepEqual(
    inCatalogNotSrc,
    [],
    `Codes in WELT_ERROR_CATALOG never referenced in packages/welt/src: ${inCatalogNotSrc.join(", ")}`,
  );

  // Catalog -> Docs
  const inCatalogNotDoc = [...catalogCodes].filter((c) => !docCodes.has(c)).sort();
  assert.deepEqual(
    inCatalogNotDoc,
    [],
    `Codes in WELT_ERROR_CATALOG missing docs/errors/<code>.md: ${inCatalogNotDoc.join(", ")}`,
  );

  // Docs -> Catalog
  const inDocNotCatalog = [...docCodes].filter((c) => !catalogCodes.has(c)).sort();
  assert.deepEqual(
    inDocNotCatalog,
    [],
    `Pages in docs/errors/ missing from WELT_ERROR_CATALOG: ${inDocNotCatalog.join(", ")}`,
  );

  // Every page has required sections and is linked from docs/errors/index.md.
  const indexMd = readFileSync(join(ERRORS_DOCS_DIR, "index.md"), "utf8");
  for (const code of catalogCodes) {
    const pagePath = join(ERRORS_DOCS_DIR, `${code}.md`);
    assert.ok(existsSync(pagePath), `Missing ${pagePath}`);
    const md = readFileSync(pagePath, "utf8");
    assert.ok(md.includes(`# ${code}`), `${code}.md must contain "# ${code}"`);
    assert.match(md, /## Reason/, `${code}.md must contain "## Reason"`);
    assert.match(md, /## Fix/, `${code}.md must contain "## Fix"`);
    assert.ok(indexMd.includes(`${code}.md`), `docs/errors/index.md must link ${code}.md`);
  }
});
