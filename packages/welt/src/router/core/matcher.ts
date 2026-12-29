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

export interface CompiledMatcher {
  match(pathname: string): RouteMatch | null;
}

export function createMatcher(
  routes: readonly RouteNode[],
  tree: Pick<RouteTree, "layouts" | "middlewares">,
): CompiledMatcher {
  const indexRoutes: RouteNode[] = [];
  const staticFirst = new Map<string, RouteNode[]>();
  const dynamicFirst: RouteNode[] = [];

  for (const route of routes) {
    const first = route.segments[0];
    if (!first) {
      indexRoutes.push(route);
    } else if (first.kind === "static") {
      let bucket = staticFirst.get(first.value);
      if (!bucket) {
        bucket = [];
        staticFirst.set(first.value, bucket);
      }
      bucket.push(route);
    } else {
      dynamicFirst.push(route);
    }
  }

  function resolveCandidates(urlParts: readonly string[]): readonly RouteNode[] {
    if (urlParts.length === 0) {
      return dynamicFirst.length === 0 ? indexRoutes : [...indexRoutes, ...dynamicFirst];
    }
    const bucket = staticFirst.get(urlParts[0]!);
    if (!bucket) return dynamicFirst;
    if (dynamicFirst.length === 0) return bucket;
    return [...bucket, ...dynamicFirst];
  }

  return {
    match(pathname: string): RouteMatch | null {
      const urlParts = splitPathname(pathname);
      if (urlParts === null) return null;
      const normalized = urlParts.length === 0 ? "/" : "/" + urlParts.map(encodeURIComponent).join("/");
      const candidates = resolveCandidates(urlParts);

      let bestRoute: RouteNode | null = null;
      let bestMatch: SegmentMatchResult | null = null;

      for (const candidate of candidates) {
        const result = matchSegments(candidate.segments, urlParts);
        if (result === null) continue;
        if (bestMatch === null || bestRoute === null) {
          bestRoute = candidate;
          bestMatch = result;
          continue;
        }
        const cmp = compareScores(result.score, bestMatch.score);
        if (cmp > 0 || (cmp === 0 && candidate.id < bestRoute.id)) {
          bestRoute = candidate;
          bestMatch = result;
        }
      }

      if (bestRoute === null || bestMatch === null) return null;

      const layouts: RouteNode[] = [];
      for (const id of bestRoute.layouts) {
        const node = tree.layouts[id];
        if (node) layouts.push(node);
      }
      const middlewares: RouteNode[] = [];
      for (const id of bestRoute.middlewares) {
        const node = tree.middlewares[id];
        if (node) middlewares.push(node);
      }

      return {
        route: bestRoute,
        pathname: normalized,
        params: bestMatch.params,
        layouts,
        middlewares,
        score: bestMatch.score,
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
