import { sortRoutesDeterministically } from "./matcher.js";
import { safeRecord } from "./safety.js";
import {
  formatSegmentsPattern,
  isGroupSegment,
  parseModeSuffix,
  parsePathToSegments,
  parseSegmentToken,
  validateSegmentSequence,
} from "./segments.js";
import {
  RouteTreeError,
  type CompileOptions,
  type FileEntry,
  type RenderMode,
  type RouteConfigNode,
  type RouteKind,
  type RouteNode,
  type RouteSegment,
  type RouteTree,
} from "./types.js";

const ROUTE_EXT_RE = /\.(tsx|jsx|ts|js)$/;
const IGNORED_FILE_RE = /(\.d\.ts|\.(test|spec|server|client)\.(tsx|jsx|ts|js))$/;

interface ScopeState {
  readonly segments: readonly RouteSegment[];
  readonly layouts: readonly string[];
  readonly middlewares: readonly string[];
  readonly errorBoundary?: string;
  readonly notFoundBoundary?: string;
  readonly loadingBoundary?: string;
  readonly mode?: RenderMode;
}

interface DirectoryBucket {
  readonly relDir: string;
  readonly dirParts: readonly string[];
  layout?: FileEntry;
  middleware?: FileEntry;
  error?: FileEntry;
  notFound?: FileEntry;
  loading?: FileEntry;
  readonly files: FileEntry[];
}

function stripExtension(name: string): string {
  return name.replace(ROUTE_EXT_RE, "");
}

function structuralKey(segments: readonly RouteSegment[]): string {
  if (segments.length === 0) return "/";
  return segments
    .map((s) => {
      switch (s.kind) {
        case "static":
          return `s:${s.value}`;
        case "param":
          return "p";
        case "optional":
          return "o";
        case "rest":
          return s.optional ? "ro" : "r";
      }
    })
    .join("/");
}

function makeBoundaryNode(
  kind: RouteKind,
  id: string,
  file: string,
  segments: readonly RouteSegment[],
): RouteNode {
  return {
    id,
    kind,
    file,
    path: "",
    fullPattern: formatSegmentsPattern(segments),
    segments,
    isIndex: false,
    isSheet: false,
    children: [],
    layouts: [],
    middlewares: [],
  };
}

export function compileFromFiles(
  entries: readonly FileEntry[],
  options: CompileOptions = {},
): RouteTree {
  const rootDir = options.rootDir ?? "app";
  const defaultMode: Exclude<RenderMode, "api"> = options.defaultMode ?? "static";

  const dirs = new Map<string, DirectoryBucket>();
  const ensureDir = (relDir: string): DirectoryBucket => {
    let bucket = dirs.get(relDir);
    if (!bucket) {
      bucket = {
        relDir,
        dirParts: relDir ? relDir.split("/") : [],
        files: [],
      };
      dirs.set(relDir, bucket);
    }
    return bucket;
  };
  ensureDir("");

  const sortedEntries = [...entries].sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );

  for (const entry of sortedEntries) {
    const rel = entry.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!ROUTE_EXT_RE.test(rel) || IGNORED_FILE_RE.test(rel)) continue;
    const parts = rel.split("/");
    const filename = parts.pop()!;
    // Ignore helper folders whose name starts with `_` (e.g. app/_lib/db.ts, app/_components/Card.tsx).
    if (parts.some((seg) => seg.startsWith("_"))) continue;
    const relDir = parts.join("/");
    // Ensure all ancestor directories exist in the map so boundaries inherit reliably.
    for (let i = 0; i <= parts.length; i++) {
      ensureDir(parts.slice(0, i).join("/"));
    }
    const bucket = ensureDir(relDir);
    const stem = stripExtension(filename);

    if (stem === "_layout") {
      bucket.layout = entry;
    } else if (stem === "_middleware") {
      bucket.middleware = entry;
    } else if (stem === "+error") {
      bucket.error = entry;
    } else if (stem === "+not-found") {
      bucket.notFound = entry;
    } else if (stem === "+loading") {
      bucket.loading = entry;
    } else if (stem.startsWith("_")) {
      // Helper file (e.g. _utils.ts), not a route.
      continue;
    } else {
      bucket.files.push(entry);
    }
  }

  const byId = safeRecord<RouteNode>();
  const layouts = safeRecord<RouteNode>();
  const middlewares = safeRecord<RouteNode>();
  const errors = safeRecord<RouteNode>();
  const notFounds = safeRecord<RouteNode>();
  const loadings = safeRecord<RouteNode>();
  const pageRoutes: RouteNode[] = [];
  const apiRoutes: RouteNode[] = [];
  const pageSignatures = new Map<string, RouteNode>();
  const apiSignatures = new Map<string, RouteNode>();

  const scopes = new Map<string, ScopeState>();
  const sortedDirs = [...dirs.keys()].sort((a, b) => {
    const depthA = a ? a.split("/").length : 0;
    const depthB = b ? b.split("/").length : 0;
    return depthA - depthB || a.localeCompare(b);
  });

  for (const relDir of sortedDirs) {
    const bucket = dirs.get(relDir)!;
    const parentDir =
      bucket.dirParts.length <= 1 ? "" : bucket.dirParts.slice(0, -1).join("/");
    const parentScope: ScopeState =
      relDir === ""
        ? { segments: [], layouts: [], middlewares: [] }
        : (scopes.get(parentDir) ?? { segments: [], layouts: [], middlewares: [] });

    const dirSegments = [...parentScope.segments];
    let dirMode = parentScope.mode;

    if (bucket.dirParts.length > 0) {
      const rawFolder = bucket.dirParts[bucket.dirParts.length - 1]!;
      const parsed = parseModeSuffix(rawFolder, bucket.files[0]?.file);
      if (parsed.mode) {
        dirMode = parsed.mode;
      }
      if (isGroupSegment(parsed.base) === null) {
        dirSegments.push(parseSegmentToken(parsed.base, bucket.files[0]?.file));
        validateSegmentSequence(dirSegments, bucket.files[0]?.file);
      }
    }

    const scopeLayouts = [...parentScope.layouts];
    const scopeMiddlewares = [...parentScope.middlewares];
    let errorBoundary = parentScope.errorBoundary;
    let notFoundBoundary = parentScope.notFoundBoundary;
    let loadingBoundary = parentScope.loadingBoundary;

    const prefix = relDir ? `${relDir}/` : "";
    if (bucket.layout) {
      const id = `${prefix}_layout`;
      const node = makeBoundaryNode("layout", id, bucket.layout.file, dirSegments);
      layouts[id] = node;
      byId[id] = node;
      scopeLayouts.push(id);
    }
    if (bucket.middleware) {
      const id = `${prefix}_middleware`;
      const node = makeBoundaryNode("middleware", id, bucket.middleware.file, dirSegments);
      middlewares[id] = node;
      byId[id] = node;
      scopeMiddlewares.push(id);
    }
    if (bucket.error) {
      const id = `${prefix}+error`;
      const node = makeBoundaryNode("error", id, bucket.error.file, dirSegments);
      errors[id] = node;
      byId[id] = node;
      errorBoundary = id;
    }
    if (bucket.notFound) {
      const id = `${prefix}+not-found`;
      const node = makeBoundaryNode("not-found", id, bucket.notFound.file, dirSegments);
      notFounds[id] = node;
      byId[id] = node;
      notFoundBoundary = id;
    }
    if (bucket.loading) {
      const id = `${prefix}+loading`;
      const node = makeBoundaryNode("loading", id, bucket.loading.file, dirSegments);
      loadings[id] = node;
      byId[id] = node;
      loadingBoundary = id;
    }

    scopes.set(relDir, {
      segments: dirSegments,
      layouts: scopeLayouts,
      middlewares: scopeMiddlewares,
      errorBoundary,
      notFoundBoundary,
      loadingBoundary,
      mode: dirMode,
    });

    for (const fileEntry of bucket.files) {
      const rel = fileEntry.relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
      const filename = rel.split("/").pop()!;
      const rawStem = stripExtension(filename);
      const parsed = parseModeSuffix(rawStem, fileEntry.file);
      let base = parsed.base;
      let isSheet = false;
      if (base.endsWith(".sheet")) {
        isSheet = true;
        base = base.slice(0, -".sheet".length);
      }

      const mode: RenderMode = parsed.mode ?? dirMode ?? defaultMode;
      const isApi = mode === "api";
      if (isApi && isSheet) {
        throw new RouteTreeError(
          "WELT_ERR_ROUTE_INVALID",
          `Route "${fileEntry.file}" cannot be both a sheet and an API route.`,
          fileEntry.file,
        );
      }

      const isIndex = base === "index";
      const fullSegments = [...dirSegments];
      if (!isIndex) {
        fullSegments.push(parseSegmentToken(base, fileEntry.file));
      }
      validateSegmentSequence(fullSegments, fileEntry.file);

      const id = stripExtension(rel);
      const fullPattern = formatSegmentsPattern(fullSegments);
      const node: RouteNode = {
        id,
        kind: isApi ? "api" : isSheet ? "sheet" : "page",
        file: fileEntry.file,
        path: isIndex ? "" : base,
        fullPattern,
        segments: fullSegments,
        mode,
        isIndex,
        isSheet,
        children: [],
        layouts: isApi ? [] : scopeLayouts,
        middlewares: scopeMiddlewares,
        ...(errorBoundary ? { errorBoundary } : {}),
        ...(notFoundBoundary ? { notFoundBoundary } : {}),
        ...(loadingBoundary ? { loadingBoundary } : {}),
      };

      registerLeafNode(node, byId, pageRoutes, apiRoutes, pageSignatures, apiSignatures);
    }
  }

  return {
    source: "files",
    rootDir,
    routes: sortRoutesDeterministically(pageRoutes),
    apiRoutes: sortRoutesDeterministically(apiRoutes),
    byId,
    layouts,
    middlewares,
    errors,
    notFounds,
    loadings,
  };
}

export function compileFromConfig(
  entries: readonly RouteConfigNode[],
  options: CompileOptions = {},
): RouteTree {
  const rootDir = options.rootDir ?? ".";
  const defaultMode: Exclude<RenderMode, "api"> = options.defaultMode ?? "static";

  const byId = safeRecord<RouteNode>();
  const layouts = safeRecord<RouteNode>();
  const middlewares = safeRecord<RouteNode>();
  const errors = safeRecord<RouteNode>();
  const notFounds = safeRecord<RouteNode>();
  const loadings = safeRecord<RouteNode>();
  const pageRoutes: RouteNode[] = [];
  const apiRoutes: RouteNode[] = [];
  const pageSignatures = new Map<string, RouteNode>();
  const apiSignatures = new Map<string, RouteNode>();

  let counter = 0;
  const nextId = (prefix: string, file?: string): string => {
    const clean = file ? stripExtension(file.replace(/^\.\//, "")) : `${prefix}-${++counter}`;
    return byId[clean] ? `${clean}#${++counter}` : clean;
  };

  function visitList(nodes: readonly RouteConfigNode[], scope: ScopeState): void {
    // First pass: capture sibling boundary definitions (+error, +not-found, +loading).
    let errorBoundary = scope.errorBoundary;
    let notFoundBoundary = scope.notFoundBoundary;
    let loadingBoundary = scope.loadingBoundary;

    for (const item of nodes) {
      if (item.kind === "error" && item.file) {
        const id = nextId("error", item.file);
        const node = makeBoundaryNode("error", id, item.file, scope.segments);
        errors[id] = node;
        byId[id] = node;
        errorBoundary = id;
      } else if (item.kind === "not-found" && item.file) {
        const id = nextId("not-found", item.file);
        const node = makeBoundaryNode("not-found", id, item.file, scope.segments);
        notFounds[id] = node;
        byId[id] = node;
        notFoundBoundary = id;
      } else if (item.kind === "loading" && item.file) {
        const id = nextId("loading", item.file);
        const node = makeBoundaryNode("loading", id, item.file, scope.segments);
        loadings[id] = node;
        byId[id] = node;
        loadingBoundary = id;
      }
    }

    const activeScope: ScopeState = {
      ...scope,
      errorBoundary,
      notFoundBoundary,
      loadingBoundary,
    };

    for (const item of nodes) {
      if (item.kind === "error" || item.kind === "not-found" || item.kind === "loading") {
        continue;
      }

      if (item.kind === "layout") {
        if (!item.file) {
          throw new RouteTreeError("WELT_ERR_ROUTE_INVALID", "layout() requires a file path.");
        }
        const added = item.path ? parsePathToSegments(item.path, item.file) : [];
        const segs = [...activeScope.segments, ...added];
        validateSegmentSequence(segs, item.file);
        const id = nextId("layout", item.file);
        const node = makeBoundaryNode("layout", id, item.file, segs);
        layouts[id] = node;
        byId[id] = node;
        visitList(item.children ?? [], {
          ...activeScope,
          segments: segs,
          layouts: [...activeScope.layouts, id],
          mode: item.mode ?? activeScope.mode,
        });
        continue;
      }

      if (item.kind === "group") {
        visitList(item.children ?? [], {
          ...activeScope,
          mode: item.mode ?? activeScope.mode,
        });
        continue;
      }

      if (item.kind === "middleware") {
        if (!item.file) {
          throw new RouteTreeError("WELT_ERR_ROUTE_INVALID", "middleware() requires a file path.");
        }
        const id = nextId("middleware", item.file);
        const node = makeBoundaryNode("middleware", id, item.file, activeScope.segments);
        middlewares[id] = node;
        byId[id] = node;
        visitList(item.children ?? [], {
          ...activeScope,
          middlewares: [...activeScope.middlewares, id],
        });
        continue;
      }

      if (!item.file) {
        throw new RouteTreeError("WELT_ERR_ROUTE_INVALID", `Route "${item.path ?? ""}" requires a file path.`);
      }

      const added = item.path ? parsePathToSegments(item.path, item.file) : [];
      const fullSegments = [...activeScope.segments, ...added];
      validateSegmentSequence(fullSegments, item.file);

      const isApi = item.kind === "api" || item.mode === "api";
      const isSheet = item.kind === "sheet";
      const mode: RenderMode = isApi ? "api" : (item.mode ?? activeScope.mode ?? defaultMode);
      const id = nextId("route", item.file);
      const node: RouteNode = {
        id,
        kind: isApi ? "api" : isSheet ? "sheet" : "page",
        file: item.file,
        path: item.path ?? "",
        fullPattern: formatSegmentsPattern(fullSegments),
        segments: fullSegments,
        mode,
        isIndex: Boolean(item.isIndex),
        isSheet,
        children: [],
        layouts: isApi ? [] : activeScope.layouts,
        middlewares: activeScope.middlewares,
        ...(activeScope.errorBoundary ? { errorBoundary: activeScope.errorBoundary } : {}),
        ...(activeScope.notFoundBoundary ? { notFoundBoundary: activeScope.notFoundBoundary } : {}),
        ...(activeScope.loadingBoundary ? { loadingBoundary: activeScope.loadingBoundary } : {}),
      };

      registerLeafNode(node, byId, pageRoutes, apiRoutes, pageSignatures, apiSignatures);
    }
  }

  visitList(entries, { segments: [], layouts: [], middlewares: [] });

  return {
    source: "config",
    rootDir,
    routes: sortRoutesDeterministically(pageRoutes),
    apiRoutes: sortRoutesDeterministically(apiRoutes),
    byId,
    layouts,
    middlewares,
    errors,
    notFounds,
    loadings,
  };
}

function registerLeafNode(
  node: RouteNode,
  byId: Record<string, RouteNode>,
  pageRoutes: RouteNode[],
  apiRoutes: RouteNode[],
  pageSignatures: Map<string, RouteNode>,
  apiSignatures: Map<string, RouteNode>,
): void {
  const sig = structuralKey(node.segments);
  const existingPage = pageSignatures.get(sig);
  const existingApi = apiSignatures.get(sig);
  if (node.kind === "api") {
    if (existingApi) {
      throw new RouteTreeError(
        "WELT_ERR_ROUTE_CONFLICT",
        `Duplicate API route "${node.fullPattern}" between "${existingApi.file}" and "${node.file}".`,
        node.file,
      );
    }
    if (existingPage) {
      throw new RouteTreeError(
        "WELT_ERR_ROUTE_CONFLICT",
        `API route "${node.file}" conflicts with page route "${existingPage.file}" at "${node.fullPattern}".`,
        node.file,
      );
    }
    apiSignatures.set(sig, node);
    apiRoutes.push(node);
  } else {
    if (existingPage) {
      throw new RouteTreeError(
        "WELT_ERR_ROUTE_CONFLICT",
        `Duplicate route "${node.fullPattern}" between "${existingPage.file}" and "${node.file}".`,
        node.file,
      );
    }
    if (existingApi) {
      throw new RouteTreeError(
        "WELT_ERR_ROUTE_CONFLICT",
        `Page route "${node.file}" conflicts with API route "${existingApi.file}" at "${node.fullPattern}".`,
        node.file,
      );
    }
    pageSignatures.set(sig, node);
    pageRoutes.push(node);
  }
  byId[node.id] = node;
}
