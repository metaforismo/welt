import { existsSync, statSync, watch, type FSWatcher } from "node:fs";
import { join, resolve } from "node:path";
import { createServer, isRunnableDevEnvironment, type Plugin, type ViteDevServer } from "vite";
import type { ResolvedWeltConfig } from "../config.js";
import { discoverRouteTree } from "../router/scan.js";
import { generateRouteTypes } from "../router/typegen.js";
import { createRequestHandler, type ServerRouteModule } from "../server/handler.js";
import { nodeRequestToWeb, tryServeConfinedStatic, writeWebResponseToNode } from "./node-http.js";
import {
  VIRTUAL_CLIENT_URL,
  VIRTUAL_REFRESH_PATH,
  createWeltPlugins,
  type WeltPluginState,
} from "./plugin.js";

export interface DevServerOptions {
  readonly port?: number;
  readonly host?: string;
}

export interface RunningDevServer {
  readonly url: string;
  readonly port: number;
  readonly host: string;
  readonly vite: ViteDevServer;
  close(): Promise<void>;
}

export async function startDevServer(
  config: ResolvedWeltConfig,
  options: DevServerOptions = {},
): Promise<RunningDevServer> {
  const absRoot = resolve(config.root);
  const initialTree = await discoverRouteTree(config);
  generateRouteTypes(absRoot, initialTree);

  const state: WeltPluginState = {
    tree: initialTree,
    zeroJsRouteIds: new Set(),
  };

  let activeHandler = buildDevHandler();

  function buildDevHandler(): (req: Request) => Promise<Response> {
    const devHeadHtml = `<script type="module" nonce="__WELT_NONCE__" src="/@vite/client"></script>
<script type="module" nonce="__WELT_NONCE__">
import * as __wr from "${VIRTUAL_REFRESH_PATH}";
__wr.injectIntoGlobalHook(window);
window.$RefreshReg$ = () => {};
window.$RefreshSig$ = () => (t) => t;
</script>`;

    return createRequestHandler({
      tree: state.tree,
      dev: true,
      buildId: "dev",
      siteUrl: config.web.siteUrl,
      clientEntryScripts: [VIRTUAL_CLIENT_URL],
      devHeadHtml,
      maxBodyBytes: config.security.maxBodyBytes,
      bodyTimeoutMs: config.security.bodyTimeoutMs,
      maxUrlLength: config.security.maxUrlLength,
      csrfProtection: config.security.csrfProtection,
      allowedRedirectOrigins: config.security.allowedRedirectOrigins,
      cspDirectives: config.security.cspDirectives,
      loadModule: async (routeId: string): Promise<ServerRouteModule | undefined> => {
        const node = state.tree.byId[routeId];
        if (!node) return undefined;
        const ssrEnv = viteServer.environments.ssr;
        if (!isRunnableDevEnvironment(ssrEnv)) {
          throw new Error("Vite SSR environment is not runnable.");
        }
        const absFile = resolve(absRoot, node.file);
        const mod = (await ssrEnv.runner.import(absFile)) as ServerRouteModule;
        return mod;
      },
    });
  }

  let viteServer!: ViteDevServer;
  let fastWatcher: FSWatcher | null = null;
  const useFastNativeWatch = process.platform === "darwin" || process.platform === "win32";
  const routesDirAbs = resolve(absRoot, config.routesDir);

  const devMiddlewarePlugin: Plugin = {
    name: "welt:dev-server",
    configureServer(server) {
      const reloadTree = async (): Promise<void> => {
        try {
          state.tree = await discoverRouteTree(config);
          generateRouteTypes(absRoot, state.tree);
          activeHandler = buildDevHandler();
          const clientMod = server.environments.client.moduleGraph.getModuleById(
            "\0virtual:welt/client-entry",
          );
          if (clientMod) {
            server.environments.client.moduleGraph.invalidateModule(clientMod);
          }
          server.environments.client.hot.send({ type: "full-reload" });
        } catch (err) {
          console.error("[welt dev] route discovery error:", err);
        }
      };

      if (useFastNativeWatch && existsSync(routesDirAbs)) {
        const knownFiles = new Set<string>(
          Object.values(state.tree.byId).map((n) => resolve(absRoot, n.file)),
        );
        const lastStamp = new Map<string, string>();
        try {
          fastWatcher = watch(routesDirAbs, { recursive: true }, (_ev, relName) => {
            if (!relName || relName.startsWith(".")) return;
            const absFile = join(routesDirAbs, String(relName));
            if (!existsSync(absFile)) {
              if (knownFiles.delete(absFile)) {
                lastStamp.delete(absFile);
                void reloadTree();
              }
              return;
            }
            let st;
            try {
              st = statSync(absFile);
            } catch {
              return;
            }
            if (!st.isFile()) return;
            if (!knownFiles.has(absFile)) {
              knownFiles.add(absFile);
              void reloadTree();
              return;
            }
            const stamp = `${st.mtimeMs}:${st.size}`;
            if (lastStamp.get(absFile) === stamp) return;
            lastStamp.set(absFile, stamp);
            server.watcher.emit("change", absFile);
          });
        } catch {
          fastWatcher = null;
        }
      }

      server.watcher.on("add", (file) => {
        if (file.startsWith(routesDirAbs) || file.endsWith("routes.ts")) {
          void reloadTree();
        }
      });
      server.watcher.on("unlink", (file) => {
        if (file.startsWith(routesDirAbs) || file.endsWith("routes.ts")) {
          void reloadTree();
        }
      });

      // Return post-hook so Vite serves HMR, client modules, CSS, and public assets first.
      return () => {
        server.middlewares.use((req, res, next) => {
          const rawUrl = req.url ?? "/";
          // Confined static check for publicDir traversal safety before passing to SSR.
          if (rawUrl.includes("..") || /%2e/i.test(rawUrl) || rawUrl.includes("\\")) {
            const checked = tryServeConfinedStatic(resolve(absRoot, config.publicDir), req, res);
            if (checked.handled) return;
          }

          const hostHeader = req.headers.host ?? `${options.host ?? "127.0.0.1"}:${options.port ?? 3000}`;
          const origin = `http://${hostHeader}`;
          const webReq = nodeRequestToWeb(req, origin);
          activeHandler(webReq)
            .then((webRes) => writeWebResponseToNode(webRes, res))
            .catch(next);
        });
      };
    },
  };

  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 3000;

  viteServer = await createServer({
    configFile: false,
    mode: "development",
    root: absRoot,
    logLevel: "error",
    server: {
      host,
      port: requestedPort,
      strictPort: false,
      watch:
        useFastNativeWatch && existsSync(routesDirAbs)
          ? { ignored: [`${routesDirAbs}/**`] }
          : undefined,
    },
    plugins: [...createWeltPlugins(config, state, { command: "serve" }), devMiddlewarePlugin],
  });

  await viteServer.listen();
  const addr = viteServer.httpServer?.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}`;

  return {
    url,
    port: actualPort,
    host,
    vite: viteServer,
    async close() {
      fastWatcher?.close();
      await viteServer.close();
    },
  };
}
