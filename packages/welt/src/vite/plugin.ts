import { existsSync, readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { transformWithOxc, type Plugin, type UserConfig } from "vite";
import type { ResolvedWeltConfig } from "../config.js";
import { createSwiftVitePlugin } from "../native/swift-bridge.js";
import type { RouteTree } from "../router/core/types.js";
import {
  analyzeModuleStatic,
  isServerOnlySpecifier,
  stripServerExportsFromRoute,
} from "./ast.js";

export const VIRTUAL_CLIENT_ENTRY = "virtual:welt/client-entry";
export const VIRTUAL_CLIENT_URL = "/@welt-client-entry";
export const VIRTUAL_SERVER_ENTRY = "virtual:welt/server-entry";
export const VIRTUAL_REFRESH_PATH = "/@welt-refresh";

const RESOLVED_CLIENT_ENTRY = "\0virtual:welt/client-entry";
const RESOLVED_SERVER_ENTRY = "\0virtual:welt/server-entry";
export const EMPTY_MARKER = "\0virtual:welt/empty-marker";
const RESOLVED_REFRESH = "\0welt-refresh";

export interface WeltPluginState {
  tree: RouteTree;
  readonly zeroJsRouteIds: Set<string>;
}

function buildRouteFileSet(absRoot: string, tree: RouteTree): Set<string> {
  const set = new Set<string>();
  for (const node of Object.values(tree.byId)) {
    const targetRaw = resolve(absRoot, node.file);
    set.add(targetRaw.replace(/\\/g, "/"));
    if (existsSync(targetRaw)) {
      set.add(realpathSync(targetRaw).replace(/\\/g, "/"));
    }
  }
  return set;
}

function getRefreshRuntimeFile(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return resolve(here, "../client/refresh.js");
}

function detectZeroJsRoutes(root: string, tree: RouteTree): Set<string> {
  const set = new Set<string>();
  for (const route of tree.routes) {
    const abs = resolve(root, route.file);
    try {
      const src = readFileSync(abs, "utf8");
      const stripped = stripServerExportsFromRoute(src, abs);
      if (stripped.hasClientFalse) {
        set.add(route.id);
      }
    } catch {
      // File may not exist yet.
    }
  }
  return set;
}

function buildClientEntryCode(root: string, tree: RouteTree, zeroJsIds: ReadonlySet<string>, dev: boolean): string {
  const loaderEntries: string[] = [];
  const added = new Set<string>();

  const addNode = (id: string, file: string): void => {
    if (added.has(id)) return;
    added.add(id);
    const abs = resolve(root, file).replace(/\\/g, "/");
    loaderEntries.push(`  ${JSON.stringify(id)}: () => import(${JSON.stringify(abs)})`);
  };

  for (const route of tree.routes) {
    if (zeroJsIds.has(route.id)) continue;
    addNode(route.id, route.file);
  }
  for (const node of Object.values(tree.layouts)) addNode(node.id, node.file);
  for (const node of Object.values(tree.errors)) addNode(node.id, node.file);
  for (const node of Object.values(tree.notFounds)) addNode(node.id, node.file);
  for (const node of Object.values(tree.loadings)) addNode(node.id, node.file);

  // Strip middleware & API metadata from the serialized client tree to keep bundle small.
  const clientTree: RouteTree = {
    source: tree.source,
    rootDir: tree.rootDir,
    routes: tree.routes.map((r) => ({ ...r, middlewares: [] })),
    apiRoutes: [],
    byId: Object.fromEntries(
      Object.entries(tree.byId).filter(([, n]) => n.kind !== "api" && n.kind !== "middleware"),
    ),
    layouts: tree.layouts,
    middlewares: {},
    errors: tree.errors,
    notFounds: tree.notFounds,
    loadings: tree.loadings,
  };

  return `import { mountWeltClient } from "welt/client";

const tree = ${JSON.stringify(clientTree)};
const lazyModules = {
${loaderEntries.join(",\n")}
};
const zeroJsRouteIds = ${JSON.stringify([...zeroJsIds])};

void mountWeltClient({
  tree,
  modules: {},
  lazyModules,
  zeroJsRouteIds,
  devMode: ${dev ? "true" : "false"},
});
`;
}

function buildServerEntryCode(root: string, tree: RouteTree): string {
  const imports: string[] = [];
  const entries: string[] = [];
  let idx = 0;

  for (const node of Object.values(tree.byId)) {
    const varName = `M${idx++}`;
    const abs = resolve(root, node.file).replace(/\\/g, "/");
    imports.push(`import * as ${varName} from ${JSON.stringify(abs)};`);
    entries.push(`  ${JSON.stringify(node.id)}: ${varName}`);
  }

  return `${imports.join("\n")}
import { createRequestHandler } from "welt/server";

export const tree = ${JSON.stringify(tree)};
export const modules = {
${entries.join(",\n")}
};

export function createHandler(options = {}) {
  return createRequestHandler({
    tree,
    loadModule: async (id) => modules[id],
    ...options,
  });
}
`;
}

export function platformImport(id: string, importer: string | undefined, platform: "web" | "ios") {
  if (!importer || !id.startsWith(".") || importer.includes("/node_modules/")) return;
  const base = resolve(dirname(importer), id.replace(/\.[jt]sx?$/, ""));
  const variants = platform === "ios" ? ["ios", "native"] : ["web"];
  for (const variant of variants) {
    for (const ext of ["tsx", "ts", "jsx", "js"]) {
      const candidate = base + "." + variant + "." + ext;
      if (existsSync(candidate)) return candidate;
    }
  }
}

export function createWeltPlugins(
  config: ResolvedWeltConfig,
  state: WeltPluginState,
  options: { readonly command: "serve" | "build"; readonly target?: "web" | "phone" | "simulator" },
): Plugin[] {
  const isDev = options.command === "serve";
  const absRoot = existsSync(config.root) ? realpathSync(config.root) : resolve(config.root);

  let cachedTreeRef = state.tree;
  let routeFileSet = buildRouteFileSet(absRoot, state.tree);

  const isRouteFile = (absId: string): boolean => {
    if (cachedTreeRef !== state.tree) {
      cachedTreeRef = state.tree;
      routeFileSet = buildRouteFileSet(absRoot, state.tree);
    }
    const rawClean = absId.split("?")[0]!.replace(/\\/g, "/");
    if (routeFileSet.has(rawClean)) return true;
    if (existsSync(rawClean)) {
      const real = realpathSync(rawClean).replace(/\\/g, "/");
      if (routeFileSet.has(real)) return true;
    }
    return false;
  };

  const prePlugin: Plugin = {
    name: "welt:core",
    enforce: "pre",

    config(): UserConfig {
      return {
        root: absRoot,
        appType: "custom",
        publicDir: resolve(absRoot, config.publicDir),
        envPrefix: "PUBLIC_",
        resolve: {
          dedupe: ["react", "react-dom"],
        },
        oxc: {
          jsx: {
            runtime: "automatic",
            development: false,
          },
        },
        environments: {
          client: {
            define: isDev
              ? { "process.env.NODE_ENV": JSON.stringify("development") }
              : undefined,
            optimizeDeps: {
              exclude: ["welt", "welt/client", "welt/router/core"],
              include: [
                "react",
                "react-dom/client",
                "react/jsx-runtime",
                ...(isDev ? ["react/jsx-dev-runtime"] : []),
              ],
            },
            build: {
              outDir: resolve(absRoot, config.outDir, "client"),
              emptyOutDir: false,
              manifest: true,
              rolldownOptions: {
                input: VIRTUAL_CLIENT_ENTRY,
                output: {
                  entryFileNames: "assets/[name]-[hash].js",
                  chunkFileNames: "assets/[name]-[hash].js",
                  assetFileNames: "assets/[name]-[hash][extname]",
                },
              },
            },
          },
          ssr: {
            resolve: {
              external: isDev ? ["welt", "welt/server", "welt/router/core", "react", "react-dom"] : undefined,
            },
            build: {
              outDir: resolve(absRoot, config.outDir, "server"),
              emptyOutDir: true,
              ssr: true,
              rolldownOptions: {
                input: VIRTUAL_SERVER_ENTRY,
                output: {
                  entryFileNames: "entry.mjs",
                  chunkFileNames: "chunks/[name]-[hash].mjs",
                },
              },
            },
          },
        },
      };
    },

    resolveId(id, importer) {
      if (id === VIRTUAL_CLIENT_ENTRY || id === VIRTUAL_CLIENT_URL) return RESOLVED_CLIENT_ENTRY;
      if (id === VIRTUAL_SERVER_ENTRY) return RESOLVED_SERVER_ENTRY;
      if (id === VIRTUAL_REFRESH_PATH) return RESOLVED_REFRESH;

      const client = this.environment?.name === "client";
      if (id === "server-only" && !client) return EMPTY_MARKER;
      if (id === "client-only") {
        if (client) return EMPTY_MARKER;
        this.error('Client-only module "client-only" cannot be imported into server code.');
      }
      if (id.startsWith(".") && /\.(native|ios)(\.[jt]sx?)?$/.test(id)) {
        this.error("Phone-only import on web: " + id);
      }

      // Hard-block server-only imports in the client environment.
      if (this.environment?.name === "client" && isServerOnlySpecifier(id)) {
        // Note: legitimate imports inside route loaders were already stripped in `transform`.
        // If we reach resolveId in client, client-reachable code is attempting to import server code.
        this.error(
          `[WELT_ERR_SERVER_LEAK] Server-only module "${id}" cannot be imported into client code${importer ? ` (from ${importer})` : ""}. Move it into a loader, action, or *.server.ts file.`,
        );
      }
      return platformImport(id, importer, "web") ?? null;
    },

    load(id) {
      if (id === EMPTY_MARKER) return "export {};";
      if (id === RESOLVED_CLIENT_ENTRY) {
        state.zeroJsRouteIds.clear();
        for (const z of detectZeroJsRoutes(absRoot, state.tree)) {
          state.zeroJsRouteIds.add(z);
        }
        return buildClientEntryCode(absRoot, state.tree, state.zeroJsRouteIds, isDev);
      }
      if (id === RESOLVED_SERVER_ENTRY) {
        return buildServerEntryCode(absRoot, state.tree);
      }
      if (id === RESOLVED_REFRESH) {
        return readFileSync(getRefreshRuntimeFile(), "utf8");
      }
      return null;
    },

    async transform(code, id) {
      const cleanId = id.split("?")[0]!;
      if (
        cleanId.includes("/node_modules/") ||
        cleanId.startsWith("\0") ||
        !/\.(tsx|jsx|ts|js|mts|mjs)$/.test(cleanId)
      ) {
        return null;
      }

      if (this.environment?.name === "client") {
        const routeFile = isRouteFile(cleanId);
        let transformedCode = code;

        if (routeFile) {
          const stripped = stripServerExportsFromRoute(code, cleanId);
          transformedCode = stripped.code;
        }

        const analysis = analyzeModuleStatic(transformedCode, cleanId, {
          target: "client",
          isRouteFile: false,
        });

        for (const diag of analysis.diagnostics) {
          if (diag.severity === "error") {
            this.error(
              `[${diag.code}] ${cleanId}:${diag.line}:${diag.column} ${diag.message}${diag.fix ? ` ${diag.fix}` : ""}`,
            );
          }
        }

        if (isDev && /\.(tsx|jsx)$/.test(cleanId)) {
          const oxcOut = await transformWithOxc(transformedCode, cleanId, {
            jsx: {
              runtime: "automatic",
              development: true,
              refresh: true,
            },
          });
          if (oxcOut.code.includes("$RefreshReg$")) {
            const wrapped = `import * as __weltRefresh from ${JSON.stringify(VIRTUAL_REFRESH_PATH)};
const __weltPrevReg = window.$RefreshReg$;
const __weltPrevSig = window.$RefreshSig$;
window.$RefreshReg$ = (type, id) => __weltRefresh.register(type, ${JSON.stringify(cleanId)} + " " + id);
window.$RefreshSig$ = __weltRefresh.createSignatureFunctionForTransform;
${oxcOut.code}
window.$RefreshReg$ = __weltPrevReg;
window.$RefreshSig$ = __weltPrevSig;
if (import.meta.hot) {
  import.meta.hot.accept(() => {
    __weltRefresh.enqueueUpdate();
  });
}
`;
            return { code: wrapped, map: oxcOut.map ?? null };
          }
          return { code: oxcOut.code, map: oxcOut.map ?? null };
        }

        if (transformedCode !== code) {
          return { code: transformedCode, map: null };
        }
      }

      return null;
    },
  };

  const plugins: Plugin[] = [];
  if (options.target === "phone" || options.target === "simulator") {
    plugins.push(createSwiftVitePlugin() as Plugin);
  }
  plugins.push(prePlugin);
  return plugins;
}
