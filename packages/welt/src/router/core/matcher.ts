import { safeRecord, splitPathname } from "./safety.js";
import type { RouteMatch, RouteNode, RouteSegment, RouteTree } from "./types.js";

const SCORE_STATIC = 4;
const SCORE_PARAM = 3;
const SCORE_OPTIONAL = 2;
const SCORE_REST = 1;

interface SegmentMatchResult {
  readonly params: Record<string, string | undefined>;
  readonly score: readonly number[];
}

export function compareScores(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = a[i]! - b[i]!;
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

export function matchSegments(
  segments: readonly RouteSegment[],
  urlParts: readonly string[],
): SegmentMatchResult | null {
  const nSeg = segments.length;
  const nUrl = urlParts.length;
  const scores = new Array<number>(nUrl);
  const bindings: Array<readonly [string, string | undefined]> = [];

  function step(si: number, ui: number, omitted: number): readonly number[] | null {
    if (si === nSeg) {
      if (ui === nUrl) {
        return [...scores, -omitted];
      }
      return null;
    }

    const seg = segments[si]!;
    switch (seg.kind) {
      case "static": {
        if (ui >= nUrl || urlParts[ui] !== seg.value) return null;
        scores[ui] = SCORE_STATIC;
        return step(si + 1, ui + 1, omitted);
      }
      case "param": {
        if (ui >= nUrl) return null;
        scores[ui] = SCORE_PARAM;
        bindings.push([seg.name, urlParts[ui]!]);
        const res = step(si + 1, ui + 1, omitted);
        if (res !== null) return res;
        bindings.pop();
        return null;
      }
      case "optional": {
        // Prefer consuming a URL segment first (left-to-right greedy).
        if (ui < nUrl) {
          scores[ui] = SCORE_OPTIONAL;
          bindings.push([seg.name, urlParts[ui]!]);
          const consumed = step(si + 1, ui + 1, omitted);
          if (consumed !== null) return consumed;
          bindings.pop();
        }
        bindings.push([seg.name, undefined]);
        const skipped = step(si + 1, ui, omitted + 1);
        if (skipped !== null) return skipped;
        bindings.pop();
        return null;
      }
      case "rest": {
        const remaining = nUrl - ui;
        if (!seg.optional && remaining === 0) return null;
        for (let k = ui; k < nUrl; k++) {
          scores[k] = SCORE_REST;
        }
        const value = remaining > 0 ? urlParts.slice(ui).join("/") : undefined;
        bindings.push([seg.name, value]);
        const res = step(si + 1, nUrl, remaining === 0 ? omitted + 1 : omitted);
        if (res !== null) return res;
        bindings.pop();
        return null;
      }
    }
  }

  const finalScore = step(0, 0, 0);
  if (finalScore === null) return null;

  const params = safeRecord<string | undefined>();
  for (const [key, val] of bindings) {
    params[key] = val;
  }
  return { params, score: finalScore };
}

interface TrieNode {
  statics: Map<string, TrieNode> | null;
  params: Map<string, TrieNode> | null;
  optionals: Map<string, TrieNode> | null;
  rests: Array<{ readonly name: string; readonly optional: boolean; readonly route: RouteNode }> | null;
  leaves: RouteNode[] | null;
}

function makeTrieNode(): TrieNode {
  return {
    statics: null,
    params: null,
    optionals: null,
    rests: null,
    leaves: null,
  };
}

function insertRouteIntoTrie(root: TrieNode, route: RouteNode): void {
  let cur = root;
  for (const seg of route.segments) {
    if (seg.kind === "static") {
      if (!cur.statics) cur.statics = new Map();
      let next = cur.statics.get(seg.value);
      if (!next) {
        next = makeTrieNode();
        cur.statics.set(seg.value, next);
      }
      cur = next;
    } else if (seg.kind === "param") {
      if (!cur.params) cur.params = new Map();
      let next = cur.params.get(seg.name);
      if (!next) {
        next = makeTrieNode();
        cur.params.set(seg.name, next);
      }
      cur = next;
    } else if (seg.kind === "optional") {
      if (!cur.optionals) cur.optionals = new Map();
      let next = cur.optionals.get(seg.name);
      if (!next) {
        next = makeTrieNode();
        cur.optionals.set(seg.name, next);
      }
      cur = next;
    } else {
      if (!cur.rests) cur.rests = [];
      cur.rests.push({ name: seg.name, optional: seg.optional, route });
      return;
    }
  }
  if (!cur.leaves) cur.leaves = [];
  cur.leaves.push(route);
}

export interface CompiledMatcher {
  match(pathname: string): RouteMatch | null;
}

export function createMatcher(
  routes: readonly RouteNode[],
  tree: Pick<RouteTree, "layouts" | "middlewares">,
): CompiledMatcher {
  const root = makeTrieNode();
  for (const route of routes) {
    insertRouteIntoTrie(root, route);
  }

  return {
    match(pathname: string): RouteMatch | null {
      const parsedParts = splitPathname(pathname);
      if (parsedParts === null) return null;
      const urlParts: readonly string[] = parsedParts;
      const nUrl = urlParts.length;
      const normalized = nUrl === 0 ? "/" : "/" + urlParts.map(encodeURIComponent).join("/");

      const scores = new Array<number>(nUrl);
      const bindings: Array<readonly [string, string | undefined]> = [];

      let best: {
        route: RouteNode;
        score: readonly number[];
        bindings: Array<readonly [string, string | undefined]>;
      } | null = null;
      let seenOptional: Set<string> | null = null;

      function consider(route: RouteNode, omitted: number): void {
        let candidateScore: readonly number[];
        let candidateBindings: Array<readonly [string, string | undefined]>;

        if (route.segments.some((s) => s.kind === "optional")) {
          if (!seenOptional) seenOptional = new Set();
          if (seenOptional.has(route.id)) return;
          seenOptional.add(route.id);
          const exact = matchSegments(route.segments, urlParts);
          if (!exact) return;
          candidateScore = exact.score;
          candidateBindings = Object.entries(exact.params);
        } else {
          candidateScore = [...scores, -omitted];
          candidateBindings = bindings.slice();
        }

        if (best === null) {
          best = { route, score: candidateScore, bindings: candidateBindings };
          return;
        }
        const cmp = compareScores(candidateScore, best.score);
        if (cmp > 0 || (cmp === 0 && route.id < best.route.id)) {
          best = { route, score: candidateScore, bindings: candidateBindings };
        }
      }

      function walk(node: TrieNode, ui: number, omitted: number): void {
        if (ui === nUrl && node.leaves) {
          for (const route of node.leaves) {
            consider(route, omitted);
          }
        }

        if (ui < nUrl && node.statics) {
          const next = node.statics.get(urlParts[ui]!);
          if (next) {
            scores[ui] = SCORE_STATIC;
            walk(next, ui + 1, omitted);
          }
        }

        if (ui < nUrl && node.params) {
          const part = urlParts[ui]!;
          for (const [name, next] of node.params) {
            scores[ui] = SCORE_PARAM;
            bindings.push([name, part]);
            walk(next, ui + 1, omitted);
            bindings.pop();
          }
        }

        if (node.optionals) {
          for (const [name, next] of node.optionals) {
            // 1. Greedy consume first when a URL segment is available.
            if (ui < nUrl) {
              scores[ui] = SCORE_OPTIONAL;
              bindings.push([name, urlParts[ui]!]);
              walk(next, ui + 1, omitted);
              bindings.pop();
            }
            // 2. Optional skipped.
            bindings.push([name, undefined]);
            walk(next, ui, omitted + 1);
            bindings.pop();
          }
        }

        if (node.rests) {
          const remaining = nUrl - ui;
          for (const rest of node.rests) {
            if (!rest.optional && remaining === 0) continue;
            for (let k = ui; k < nUrl; k++) {
              scores[k] = SCORE_REST;
            }
            const value = remaining > 0 ? urlParts.slice(ui).join("/") : undefined;
            bindings.push([rest.name, value]);
            consider(rest.route, remaining === 0 ? omitted + 1 : omitted);
            bindings.pop();
          }
        }
      }

      walk(root, 0, 0);

      if (best === null) return null;
      const winning: {
        route: RouteNode;
        score: readonly number[];
        bindings: Array<readonly [string, string | undefined]>;
      } = best;

      const finalRoute: RouteNode = winning.route;
      const finalScore: readonly number[] = winning.score;
      const params = safeRecord<string | undefined>();
      for (const [k, v] of winning.bindings) params[k] = v;

      const layouts: RouteNode[] = [];
      for (const id of finalRoute.layouts) {
        const node = tree.layouts[id];
        if (node) layouts.push(node);
      }
      const middlewares: RouteNode[] = [];
      for (const id of finalRoute.middlewares) {
        const node = tree.middlewares[id];
        if (node) middlewares.push(node);
      }

      return {
        route: finalRoute,
        pathname: normalized,
        params,
        layouts,
        middlewares,
        score: finalScore,
      };
    },
  };
}

export function matchRoute(tree: RouteTree, pathname: string): RouteMatch | null {
  return createMatcher(tree.routes, tree).match(pathname);
}

export function matchApiRoute(tree: RouteTree, pathname: string): RouteMatch | null {
  return createMatcher(tree.apiRoutes, tree).match(pathname);
}

export function staticRouteRank(route: RouteNode): readonly number[] {
  return route.segments.map((seg) => {
    switch (seg.kind) {
      case "static":
        return SCORE_STATIC;
      case "param":
        return SCORE_PARAM;
      case "optional":
        return SCORE_OPTIONAL;
      case "rest":
        return SCORE_REST;
    }
  });
}

export function sortRoutesDeterministically(routes: readonly RouteNode[]): RouteNode[] {
  return [...routes].sort((a, b) => {
    const cmp = compareScores(staticRouteRank(b), staticRouteRank(a));
    if (cmp !== 0) return cmp;
    return a.id.localeCompare(b.id);
  });
}
