import type { ScreenElementSummary, TestScreenSnapshot } from "./types.js";

export interface CallerLocation {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

export interface WeltTestFailureDetails {
  readonly code: string;
  readonly action: string;
  readonly target?: string;
  readonly route: string;
  readonly closestMatch: string | null;
  readonly onScreen: readonly ScreenElementSummary[];
  readonly textSnippet: string;
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
}

function normalize(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, " ");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev[j - 1]! + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n]!;
}

/**
 * Finds the closest visible element name to a failed query, or null if nothing is close.
 */
export function findClosestName(
  query: string,
  candidates: readonly string[],
): string | null {
  const q = normalize(query);
  if (!q) return null;

  let bestName: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const c = normalize(trimmed);
    if (!c) continue;

    if (c === q) return trimmed;

    let score: number;
    if (c.includes(q) || q.includes(c)) {
      score = Math.abs(c.length - q.length) * 0.25;
    } else {
      const dist = levenshtein(q, c);
      const maxLen = Math.max(q.length, c.length);
      const ratio = dist / maxLen;
      if (ratio > 0.65 && dist > 3) continue;
      score = dist;
    }

    if (score < bestScore) {
      bestScore = score;
      bestName = trimmed;
    }
  }

  return bestName;
}

const STACK_FRAME_RE = /^\s*at\s+(?:.*?\s+\()?(.+?):(\d+):(\d+)\)?$/;

function isInternalFrame(filePath: string): boolean {
  const clean = filePath.replace(/\\/g, "/");
  return (
    clean.startsWith("node:") ||
    clean.includes("/packages/welt/dist/test/") ||
    clean.includes("/packages/welt/src/test/") ||
    clean.includes("/node_modules/welt/dist/test/") ||
    clean.includes("internal/modules")
  );
}

/**
 * Extracts the user test file and line number from a captured call stack.
 */
export function extractCallerLocation(stack?: string): CallerLocation | null {
  const raw = stack ?? new Error().stack ?? "";
  const lines = raw.split(/\r?\n/);
  for (let i = 1; i < lines.length; i++) {
    const m = STACK_FRAME_RE.exec(lines[i]!);
    if (!m) continue;
    let file = m[1]!;
    if (file.startsWith("file://")) {
      try {
        file = decodeURIComponent(new URL(file).pathname);
      } catch {
        // keep raw
      }
    }
    if (isInternalFrame(file)) continue;
    return {
      file,
      line: Number(m[2]),
      column: Number(m[3]),
    };
  }
  return null;
}

function formatScreenLines(snapshot: TestScreenSnapshot): string {
  const lines: string[] = [];
  const limit = 16;
  const shown = snapshot.elements.slice(0, limit);
  for (const el of shown) {
    const labelPart = el.label ? `"${el.label.slice(0, 60)}"` : "(unnamed)";
    const valuePart = el.value !== undefined && el.value !== "" ? ` = "${el.value.slice(0, 40)}"` : "";
    const idPart = el.testId ? ` [id=${el.testId}]` : "";
    lines.push(`  - ${el.role}: ${labelPart}${valuePart}${idPart}`);
  }
  if (snapshot.elements.length > limit) {
    lines.push(`  ... +${snapshot.elements.length - limit} more elements`);
  }
  if (lines.length === 0 && snapshot.textSnippet) {
    lines.push(`  (text) "${snapshot.textSnippet.slice(0, 200)}"`);
  }
  return lines.join("\n");
}

export class WeltTestFailure extends Error {
  readonly code: string;
  readonly details: WeltTestFailureDetails;

  constructor(
    code: string,
    summary: string,
    action: string,
    target: string | undefined,
    snapshot: TestScreenSnapshot,
    callerStack?: string,
  ) {
    const candidateNames: string[] = [];
    for (const el of snapshot.elements) {
      if (el.label) candidateNames.push(el.label);
      if (el.testId) candidateNames.push(el.testId);
    }
    const closestMatch = target ? findClosestName(target, candidateNames) : null;
    const loc = extractCallerLocation(callerStack);

    const parts: string[] = [`[${code}] ${summary}`];
    if (closestMatch) {
      const matchedEl = snapshot.elements.find(
        (e) => e.label === closestMatch || e.testId === closestMatch,
      );
      const roleHint = matchedEl ? ` (${matchedEl.role})` : "";
      parts.push(`Closest match: "${closestMatch}"${roleHint}`);
    }
    parts.push(`On screen (${snapshot.url || "/"}):`);
    parts.push(formatScreenLines(snapshot) || "  (empty screen)");
    if (loc) {
      parts.push(`At: ${loc.file}:${loc.line}:${loc.column}`);
    }

    super(parts.join("\n"));
    this.name = "WeltTestFailure";
    this.code = code;
    this.details = {
      code,
      action,
      target,
      route: snapshot.url || "/",
      closestMatch,
      onScreen: snapshot.elements,
      textSnippet: snapshot.textSnippet,
      file: loc?.file ?? null,
      line: loc?.line ?? null,
      column: loc?.column ?? null,
    };
  }
}
