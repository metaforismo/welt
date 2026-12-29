import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { ElementLocatorHint } from "./types.js";

export interface ResolvedSourceSpot {
  readonly file: string;
  readonly line: number;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findLineInSource(src: string, pattern: RegExp): number | null {
  const m = pattern.exec(src);
  if (!m) return null;
  let line = 1;
  for (let i = 0; i < m.index; i++) {
    if (src.charCodeAt(i) === 10) line++;
  }
  return line;
}

function collectLocalImports(absFile: string, src: string): string[] {
  const out: string[] = [];
  const dir = dirname(absFile);
  const re = /from\s+["'](\.[^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src)) !== null) {
    const spec = m[1]!;
    const base = resolve(dir, spec.replace(/\.js$/, ""));
    for (const ext of ["", ".tsx", ".ts", ".jsx", ".js", "/index.tsx", "/index.ts"]) {
      const cand = base + ext;
      if (existsSync(cand)) {
        out.push(cand);
        break;
      }
    }
  }
  return out;
}

function scoreMatchInFile(src: string, hint: ElementLocatorHint): { line: number; weight: number } | null {
  const checks: Array<{ re: RegExp; weight: number }> = [];

  if (hint.testId) {
    checks.push({
      re: new RegExp(`data-testid\\s*=\\s*["'\`]${escapeRegExp(hint.testId)}["'\`]`),
      weight: 100,
    });
  }
  if (hint.id) {
    checks.push({
      re: new RegExp(`\\bid\\s*=\\s*["'\`]${escapeRegExp(hint.id)}["'\`]`),
      weight: 90,
    });
  }
  if (hint.src) {
    const shortSrc = hint.src.replace(/^https?:\/\/[^/]+/, "");
    checks.push({
      re: new RegExp(`\\bsrc\\s*=\\s*["'\`]${escapeRegExp(shortSrc)}["'\`]`),
      weight: 85,
    });
  }
  if (hint.href) {
    const shortHref = hint.href.replace(/^https?:\/\/[^/]+/, "");
    checks.push({
      re: new RegExp(`\\bhref\\s*=\\s*["'\`]${escapeRegExp(shortHref)}["'\`]`),
      weight: 80,
    });
  }
  if (hint.name) {
    checks.push({
      re: new RegExp(`\\bname\\s*=\\s*["'\`]${escapeRegExp(hint.name)}["'\`]`),
      weight: 75,
    });
  }
  if (hint.ariaLabel) {
    checks.push({
      re: new RegExp(`aria-label\\s*=\\s*["'\`]${escapeRegExp(hint.ariaLabel)}["'\`]`),
      weight: 75,
    });
  }
  if (hint.className) {
    const firstClass = hint.className.split(/\s+/).find((c) => c.length >= 3);
    if (firstClass) {
      checks.push({
        re: new RegExp(`class(?:Name)?\\s*=\\s*["'\`][^"'\`]*\\b${escapeRegExp(firstClass)}\\b`),
        weight: 60,
      });
    }
  }
  if (hint.text && hint.text.trim().length >= 3) {
    const snippet = hint.text.trim().slice(0, 32);
    checks.push({
      re: new RegExp(escapeRegExp(snippet)),
      weight: 50,
    });
  }
  if (hint.tag && hint.tag !== "document" && hint.tag !== "html") {
    checks.push({
      re: new RegExp(`<${escapeRegExp(hint.tag)}\\b`),
      weight: 10,
    });
  }

  for (const check of checks) {
    const line = findLineInSource(src, check.re);
    if (line !== null) {
      return { line, weight: check.weight };
    }
  }
  return null;
}

/**
 * Maps a runtime DOM finding back to its source file and line across the route file,
 * its ancestor layouts, and locally imported component files.
 */
export function locateElementInSource(
  absRoot: string,
  candidateRelFiles: readonly string[],
  hint: ElementLocatorHint,
  fallbackRoute: string,
): ResolvedSourceSpot {
  const visited = new Set<string>();
  const searchQueue: string[] = [];

  for (const rel of candidateRelFiles) {
    if (!rel) continue;
    const abs = resolve(absRoot, rel);
    if (existsSync(abs) && !visited.has(abs)) {
      visited.add(abs);
      searchQueue.push(abs);
    }
  }

  let best: { abs: string; line: number; weight: number } | null = null;

  for (let i = 0; i < searchQueue.length && i < 24; i++) {
    const abs = searchQueue[i]!;
    let src: string;
    try {
      src = readFileSync(abs, "utf8");
    } catch {
      continue;
    }

    const match = scoreMatchInFile(src, hint);
    if (match && (!best || match.weight > best.weight)) {
      best = { abs, line: match.line, weight: match.weight };
      if (match.weight >= 90) break;
    }

    if (i < candidateRelFiles.length) {
      for (const imp of collectLocalImports(abs, src)) {
        if (!visited.has(imp)) {
          visited.add(imp);
          searchQueue.push(imp);
        }
      }
    }
  }

  if (best) {
    return {
      file: relative(absRoot, best.abs).replace(/\\/g, "/") || best.abs,
      line: best.line,
    };
  }

  const primary = candidateRelFiles[0];
  return {
    file: primary || fallbackRoute,
    line: 1,
  };
}
