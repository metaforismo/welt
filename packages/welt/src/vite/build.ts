import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createBuilder } from "vite";
import type { AdapterName, ResolvedWeltConfig } from "../config.js";
import { discoverRouteTree } from "../router/scan.js";
import { generateRouteTypes } from "../router/typegen.js";
import type { RouteTree } from "../router/core/types.js";
import { RevalidationCache } from "../server/cache.js";
import type { ServerRouteModule } from "../server/handler.js";
import { collectSitemapEntries, generateRobotsTxt, generateSitemapXml } from "../server/sitemap.js";
import { analyzeModuleStatic } from "./ast.js";
import { VIRTUAL_CLIENT_ENTRY, createWeltPlugins, type WeltPluginState } from "./plugin.js";

export interface BuildManifest {
  readonly buildId: string;
  readonly adapter: AdapterName;
  readonly clientEntryScripts: readonly string[];
  readonly clientStyles: readonly string[];
  readonly staticPages: readonly string[];
  readonly zeroJsPages: readonly string[];
  readonly previousAssets: readonly string[];
  readonly routeCount: number;
  readonly apiRouteCount: number;
}

export interface BuildOptions {
  readonly adapter?: AdapterName;
}

export interface BuildResult {
  readonly outDir: string;
  readonly manifest: BuildManifest;
  readonly tree: RouteTree;
  readonly durationMs: number;
}

interface ViteManifestEntry {
  readonly file: string;
  readonly css?: readonly string[];
  readonly isEntry?: boolean;
}

function collectPreviousAssets(clientOutDir: string, skewDir: string): string[] {
  const assetsDir = join(clientOutDir, "assets");
  const preserved: string[] = [];
  if (existsSync(assetsDir)) {
    mkdirSync(skewDir, { recursive: true });
    for (const file of readdirSync(assetsDir)) {
      const src = join(assetsDir, file);
      const dst = join(skewDir, file);
      copyFileSync(src, dst);
      preserved.push(file);
    }
  }
  return preserved;
}

function restorePreviousAssets(clientOutDir: string, skewDir: string): string[] {
  const assetsDir = join(clientOutDir, "assets");
  if (!existsSync(skewDir)) return [];
  mkdirSync(assetsDir, { recursive: true });
  const restored: string[] = [];
  for (const file of readdirSync(skewDir)) {
    const dst = join(assetsDir, file);
    if (!existsSync(dst)) {
      copyFileSync(join(skewDir, file), dst);
      restored.push(file);
    }
  }
  return restored;
}

function copyDirRecursive(srcDir: string, dstDir: string): void {
  if (!existsSync(srcDir)) return;
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) copyDirRecursive(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

function routePathToHtmlFile(clientOutDir: string, pathname: string): string {
  const clean = pathname.replace(/^\/+|\/+$/g, "");
  if (!clean) return join(clientOutDir, "index.html");
  return join(clientOutDir, clean, "index.html");
}

export async function staticAddresses(route: RouteTree["routes"][number], mod?: ServerRouteModule) {
  const hasRequiredDynamic = route.segments.some(
    (s) => s.kind === "param" || (s.kind === "rest" && !s.optional),
  );

  const pathsToRender: string[] = [];
  if (!hasRequiredDynamic) {
    const parts = route.segments
      .filter((s): s is { kind: "static"; value: string } => s.kind === "static")
      .map((s) => encodeURIComponent(s.value));
    pathsToRender.push(parts.length === 0 ? "/" : "/" + parts.join("/"));
  } else if (typeof mod?.generateStaticParams === "function") {
    const paramSets = await mod.generateStaticParams();
    for (const params of paramSets) {
      const parts: string[] = [];
      let ok = true;
      for (const seg of route.segments) {
        if (seg.kind === "static") parts.push(encodeURIComponent(seg.value));
        else {
          const val = params[seg.name];
          if (!val && seg.kind === "param") {
            ok = false;
            break;
          }
          if (val) {
            if (seg.kind === "rest") {
              for (const piece of val.split("/").filter(Boolean)) {
                parts.push(encodeURIComponent(piece));
              }
            } else {
              parts.push(encodeURIComponent(val));
            }
          }
        }
      }
      if (ok) pathsToRender.push(parts.length === 0 ? "/" : "/" + parts.join("/"));
    }
  }
  return pathsToRender;
}

function validateZeroJsRoutesUpfront(absRoot: string, tree: RouteTree): void {
  for (const route of tree.routes) {
    const abs = resolve(absRoot, route.file);
    if (!existsSync(abs)) continue;
    const src = readFileSync(abs, "utf8");
    const analysis = analyzeModuleStatic(src, abs, { target: "client", isRouteFile: true });
    for (const d of analysis.diagnostics) {
      if (d.severity === "error") {
        throw new Error(
          `[${d.code}] ${route.file}:${d.line}:${d.column} ${d.message}${d.fix ? ` ${d.fix}` : ""}`,
        );
      }
    }
  }
}

export async function buildProject(
  config: ResolvedWeltConfig,
  options: BuildOptions = {},
): Promise<BuildResult> {
  const began = performance.now();
  const absRoot = resolve(config.root);
  const outDir = resolve(absRoot, config.outDir);
  const clientOutDir = join(outDir, "client");
  const serverOutDir = join(outDir, "server");
  const skewDir = resolve(absRoot, ".welt/skew-assets");
  const adapter: AdapterName = options.adapter ?? config.web.adapter;

  const tree = await discoverRouteTree(config);
  generateRouteTypes(absRoot, tree);
  validateZeroJsRoutesUpfront(absRoot, tree);

  // Preserve previous build's hashed assets for skew protection before cleaning clientOutDir.
  if (config.web.skewProtection) {
    collectPreviousAssets(clientOutDir, skewDir);
  }
  if (existsSync(clientOutDir)) {
    rmSync(clientOutDir, { recursive: true, force: true });
  }
  mkdirSync(clientOutDir, { recursive: true });
  mkdirSync(serverOutDir, { recursive: true });

  const state: WeltPluginState = {
    tree,
    zeroJsRouteIds: new Set(),
  };

  const prevNodeEnv = process.env.NODE_ENV;
  try {
    const builder = await createBuilder({
      configFile: false,
      root: absRoot,
      logLevel: "error",
      plugins: createWeltPlugins(config, state, { command: "build" }),
    });

    await builder.build(builder.environments.client!);
    await builder.build(builder.environments.ssr!);
  } finally {
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }

  // Copy public/ assets into client output.
  copyDirRecursive(resolve(absRoot, config.publicDir), clientOutDir);

  // Restore previous hashed assets so already-open clients on v1 stay unbroken!
  const previousAssets = config.web.skewProtection
    ? restorePreviousAssets(clientOutDir, skewDir)
    : [];

  // Read Vite client manifest to find hashed entry JS and CSS files.
  const viteManifestPath = join(clientOutDir, ".vite/manifest.json");
  const clientEntryScripts: string[] = [];
  const clientStyles: string[] = [];
  const hashBuilder = createHash("sha256");

  if (existsSync(viteManifestPath)) {
    const rawManifest = readFileSync(viteManifestPath, "utf8");
    hashBuilder.update(rawManifest);
    const viteManifest = JSON.parse(rawManifest) as Record<string, ViteManifestEntry>;
    const entry =
      viteManifest[VIRTUAL_CLIENT_ENTRY] ??
      Object.values(viteManifest).find((e) => e.isEntry);
    if (entry) {
      clientEntryScripts.push("/" + entry.file.replace(/^\/+/, ""));
      for (const css of entry.css ?? []) {
        clientStyles.push("/" + css.replace(/^\/+/, ""));
      }
    }
  }

  const serverEntryFile = join(serverOutDir, "entry.mjs");
  if (existsSync(serverEntryFile)) {
    hashBuilder.update(readFileSync(serverEntryFile));
  }
  const buildId = hashBuilder.digest("hex").slice(0, 12);

  // Load built server entry to pre-render +static routes, zero-JS pages, sitemap, and robots.txt.
  const serverEntryMod = (await import(
    `${pathToFileURL(serverEntryFile).href}?b=${buildId}`
  )) as {
    readonly tree: RouteTree;
    readonly modules: Readonly<Record<string, ServerRouteModule>>;
    readonly createHandler: (opts: Record<string, unknown>) => (req: Request) => Promise<Response>;
  };

  const prerenderHandler = serverEntryMod.createHandler({
    dev: false,
    buildId,
    siteUrl: config.web.siteUrl,
    clientEntryScripts,
    clientStyles,
    maxBodyBytes: config.security.maxBodyBytes,
    bodyTimeoutMs: config.security.bodyTimeoutMs,
    maxUrlLength: config.security.maxUrlLength,
    csrfProtection: config.security.csrfProtection,
    allowedRedirectOrigins: config.security.allowedRedirectOrigins,
    cspDirectives: config.security.cspDirectives,
    cache: new RevalidationCache(),
  });

  const staticPages: string[] = [];
  const zeroJsPages: string[] = [];

  for (const route of tree.routes) {
    if (route.mode !== "static") continue;
    const mod = serverEntryMod.modules[route.id];
    const pathsToRender = await staticAddresses(route, mod);

    for (const pathname of pathsToRender) {
      const req = new Request(`${config.web.siteUrl.replace(/\/+$/, "")}${pathname}`);
      const res = await prerenderHandler(req);
      if (res.status === 200) {
        const html = await res.text();
        const htmlFile = routePathToHtmlFile(clientOutDir, pathname);
        mkdirSync(dirname(htmlFile), { recursive: true });
        writeFileSync(htmlFile, html, "utf8");
        staticPages.push(pathname);
        if (mod?.client === false) {
          zeroJsPages.push(pathname);
        }
      }
    }
  }

  // Generate sitemap.xml and robots.txt in client output.
  const sitemapEntries = await collectSitemapEntries(
    tree,
    async (id) => serverEntryMod.modules[id],
  );
  writeFileSync(
    join(clientOutDir, "sitemap.xml"),
    generateSitemapXml(sitemapEntries, config.web.siteUrl),
    "utf8",
  );
  writeFileSync(
    join(clientOutDir, "robots.txt"),
    generateRobotsTxt(config.web.siteUrl),
    "utf8",
  );

  // Also emit version.json for skew protection probes.
  writeFileSync(
    join(clientOutDir, "version.json"),
    JSON.stringify({ buildId }),
    "utf8",
  );

  const manifest: BuildManifest = {
    buildId,
    adapter,
    clientEntryScripts,
    clientStyles,
    staticPages,
    zeroJsPages,
    previousAssets,
    routeCount: tree.routes.length,
    apiRouteCount: tree.apiRoutes.length,
  };

  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  // Run the selected deployment adapter.
  await runDeployAdapter(adapter, { config, outDir, clientOutDir, serverOutDir, manifest, tree });

  return {
    outDir,
    manifest,
    tree,
    durationMs: Math.round((performance.now() - began) * 100) / 100,
  };
}

export interface AdapterContext {
  readonly config: ResolvedWeltConfig;
  readonly outDir: string;
  readonly clientOutDir: string;
  readonly serverOutDir: string;
  readonly manifest: BuildManifest;
  readonly tree: RouteTree;
}

async function runDeployAdapter(adapter: AdapterName, ctx: AdapterContext): Promise<void> {
  switch (adapter) {
    case "static": {
      const { buildStaticAdapter } = await import("../deploy/static.js");
      await buildStaticAdapter(ctx);
      return;
    }
    case "node": {
      const { buildNodeAdapter } = await import("../deploy/node.js");
      await buildNodeAdapter(ctx);
      return;
    }
    case "bun": {
      const { buildBunAdapter } = await import("../deploy/bun.js");
      await buildBunAdapter(ctx);
      return;
    }
    case "deno": {
      const { buildDenoAdapter } = await import("../deploy/deno.js");
      await buildDenoAdapter(ctx);
      return;
    }
    case "vercel": {
      const { buildVercelAdapter } = await import("../deploy/vercel.js");
      await buildVercelAdapter(ctx);
      return;
    }
    case "cloudflare": {
      const { buildCloudflareAdapter } = await import("../deploy/cloudflare.js");
      await buildCloudflareAdapter(ctx);
      return;
    }
    case "docker": {
      const { buildDockerAdapter } = await import("../deploy/docker.js");
      await buildDockerAdapter(ctx);
      return;
    }
  }
}
