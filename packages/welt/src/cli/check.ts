import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { ResolvedWeltConfig } from "../config.js";
import { createMatcher } from "../router/core/matcher.js";
import { splitUrl } from "../router/core/safety.js";
import { RouteTreeError, type RouteTree } from "../router/core/types.js";
import { discoverRouteTree } from "../router/scan.js";
import { generateRouteTypes } from "../router/typegen.js";
import { analyzeModuleStatic, analyzeServerExportsStatic } from "../vite/ast.js";

export interface CheckDiagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly message: string;
  readonly fix?: string;
}

export interface CheckResult {
  readonly webOnly: string[];
  readonly ok: boolean;
  readonly root: string;
  readonly routeCount: number;
  readonly apiRouteCount: number;
  readonly diagnostics: readonly CheckDiagnostic[];
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || entry.name === "node_modules" || entry.name === "dist") {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(full, out);
    else if (/\.(tsx|jsx|ts|js)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

function findTscBinary(absRoot: string): string | null {
  let cur = absRoot;
  for (let depth = 0; depth < 8; depth++) {
    const candidate = join(cur, "node_modules", ".bin", "tsc");
    if (existsSync(candidate)) return candidate;
    const parent = resolve(cur, "..");
    if (parent === cur) break;
    cur = parent;
  }
  return null;
}

const TSC_LINE_RE = /^(.+)\((\d+),(\d+)\):\s+(error|warning)\s+(TS\d+):\s+(.+)$/;

function runTypecheck(absRoot: string): CheckDiagnostic[] {
  const tsconfig = join(absRoot, "tsconfig.json");
  if (!existsSync(tsconfig)) return [];
  const tscBin = findTscBinary(absRoot);
  if (!tscBin) return [];

  try {
    execFileSync(tscBin, ["--noEmit", "--pretty", "false", "-p", tsconfig], {
      cwd: absRoot,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
    });
    return [];
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string };
    const output = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    const diags: CheckDiagnostic[] = [];
    for (const rawLine of output.split(/\r?\n/)) {
      const m = TSC_LINE_RE.exec(rawLine.trim());
      if (!m) continue;
      const rawAbs = resolve(absRoot, m[1]!);
      const normAbs = existsSync(rawAbs) ? realpathSync(rawAbs) : rawAbs;
      const normRoot = existsSync(absRoot) ? realpathSync(absRoot) : absRoot;
      diags.push({
        code: m[5]!,
        severity: m[4] === "warning" ? "warning" : "error",
        file: relative(normRoot, normAbs).replace(/\\/g, "/"),
        line: Number(m[2]),
        column: Number(m[3]),
        message: m[6]!,
      });
    }
    return diags;
  }
}

export interface RunCheckOptions {
  readonly types?: boolean;
}

export async function runCheck(
  config: ResolvedWeltConfig,
  options: RunCheckOptions = {},
): Promise<CheckResult> {
  const absRoot = resolve(config.root);
  const diagnostics: CheckDiagnostic[] = [];
  let tree: RouteTree;
  let webOnly: string[];

  try {
    tree = await discoverRouteTree(config);
    const phone = await discoverRouteTree(config, { platform: "ios" });
    const paths = new Set(phone.routes.map((route) => route.fullPattern));
    webOnly = tree.routes.map((route) => route.fullPattern).filter((path) => !paths.has(path));
  } catch (err) {
    if (err instanceof RouteTreeError) {
      diagnostics.push({
        code: err.code,
        severity: "error",
        file: err.file ?? config.routesDir,
        line: 1,
        column: 1,
        message: err.message,
      });
      return { ok: false, webOnly: [], root: absRoot, routeCount: 0, apiRouteCount: 0, diagnostics };
    }
    throw err;
  }

  generateRouteTypes(absRoot, tree);

  const pageMatcher = createMatcher(tree.routes, tree);
  const apiMatcher = createMatcher(tree.apiRoutes, tree);
  const routeFileSet = new Set(Object.values(tree.byId).map((n) => resolve(absRoot, n.file)));
  const serverOnlyFiles = new Set([
    ...tree.apiRoutes.map((n) => resolve(absRoot, n.file)),
    ...Object.values(tree.middlewares).map((n) => resolve(absRoot, n.file)),
  ]);

  const files = [
    ...collectSourceFiles(resolve(absRoot, config.routesDir)),
    ...collectSourceFiles(resolve(absRoot, "src")),
  ];
  const uniqueFiles = [...new Set(files)];

  for (const absFile of uniqueFiles) {
    const relFile = relative(absRoot, absFile).replace(/\\/g, "/");
    const src = readFileSync(absFile, "utf8");
    const isServerFile =
      serverOnlyFiles.has(absFile) || /\.server\.(tsx|jsx|ts|js)$/.test(absFile);

    const analysis = analyzeModuleStatic(src, absFile, {
      target: isServerFile ? "server" : "client",
      isRouteFile: routeFileSet.has(absFile) && !isServerFile,
    });

    for (const d of analysis.diagnostics) {
      diagnostics.push({
        code: d.code,
        severity: d.severity,
        file: relFile,
        line: d.line,
        column: d.column,
        message: d.message,
        ...(d.fix ? { fix: d.fix } : {}),
      });
    }

    if (!isServerFile && routeFileSet.has(absFile)) {
      for (const d of analyzeServerExportsStatic(src, absFile)) {
        diagnostics.push({
          code: d.code,
          severity: d.severity,
          file: relFile,
          line: d.line,
          column: d.column,
          message: d.message,
          ...(d.fix ? { fix: d.fix } : {}),
        });
      }
    }

    // Check internal <Link href="..."> targets against compiled route tree and public/ files.
    const publicDirAbs = resolve(absRoot, config.publicDir);
    for (const link of analysis.linkHrefs) {
      if (!link.href.startsWith("/") || link.href.startsWith("//")) continue;
      const { pathname } = splitUrl(link.href);
      if (pathname === "/sitemap.xml" || pathname === "/robots.txt") continue;
      const publicCandidate = resolve(publicDirAbs, pathname.replace(/^\/+/, ""));
      if (
        !pageMatcher.match(pathname) &&
        !apiMatcher.match(pathname) &&
        !existsSync(publicCandidate)
      ) {
        diagnostics.push({
          code: "WELT_ERR_BROKEN_LINK",
          severity: "error",
          file: relFile,
          line: link.line,
          column: link.column,
          message: `Link target "${link.href}" does not match any route.`,
          fix: `Create a matching route file or update href to a valid route.`,
        });
      }
    }
  }

  if (options.types !== false) {
    diagnostics.push(...runTypecheck(absRoot));
  }

  const hasError = diagnostics.some((d) => d.severity === "error");
  return {
    ok: !hasError,
    webOnly,
    root: absRoot,
    routeCount: tree.routes.length,
    apiRouteCount: tree.apiRoutes.length,
    diagnostics,
  };
}
