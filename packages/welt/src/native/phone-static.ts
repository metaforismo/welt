import { resolve } from "node:path";
import { createServer, isRunnableDevEnvironment } from "vite";
import { loadWeltConfig } from "../config.js";
import { discoverRouteTree } from "../router/scan.js";
import { createRequestHandler, type ServerRouteModule } from "../server/handler.js";
import { staticAddresses } from "../vite/build.js";
import { createWeltPlugins } from "../vite/plugin.js";
import { createPhoneData, plainValues } from "./phone-data.js";

export async function collectStatic({ root }: { root: string }) {
  const config = await loadWeltConfig(root);
  const tree = await discoverRouteTree(config);
  const answers = new Map<string, Record<string, unknown>>();
  const routes = tree.routes.filter((route) => route.mode === "static");
  if (!routes.length) return answers;
  const vite = await createServer({
    root,
    configFile: false,
    mode: "production",
    logLevel: "error",
    server: { middlewareMode: true, hmr: false, watch: null },
    environments: { client: { optimizeDeps: { noDiscovery: true, include: [] } } },
    plugins: createWeltPlugins(config, { tree, zeroJsRouteIds: new Set() }, { command: "build" }),
  });
  try {
    const ssr = vite.environments.ssr;
    if (!isRunnableDevEnvironment(ssr)) throw Error("Vite SSR environment is not runnable.");
    const loadModule = async (id: string): Promise<ServerRouteModule | undefined> => {
      const node = tree.byId[id];
      if (node) return ssr.runner.import(resolve(root, node.file));
    };
    const handle = createRequestHandler({ tree, loadModule, siteUrl: config.web.siteUrl });
    for (const route of routes) {
      const [mod, ...layouts] = await Promise.all([route.id, ...route.layouts].map(loadModule));
      if (!mod?.loader && !layouts.some((m) => m?.loader)) continue;
      for (const path of await staticAddresses(route, mod)) {
        let unsafe: string | undefined;
        const client = createPhoneData({
          server: config.web.siteUrl.replace(/\/+$/, ""),
          fetch: async (url, init) => {
            const response = await handle(new Request(url, init));
            const control = response.headers.get("cache-control") ?? "";
            unsafe = response.headers.has("set-cookie")
              ? "set-cookie"
              : control.match(/\b(no-store|private)\b/i)?.[0];
            return response;
          },
        });
        try {
          const values = await plainValues(await client.load(path));
          if (unsafe) throw Error(unsafe);
          answers.set(path, values);
        } catch (error) {
          throw Error(route.file + " " + path + " " + (unsafe ?? String(error)));
        }
      }
    }
    const sizes = Array.from(answers, ([path, data]) => ({ path, size: Buffer.byteLength(JSON.stringify(data)) }));
    const mb = 1024 * 1024;
    if (sizes.some((s) => s.size > mb) || sizes.reduce((total, s) => total + s.size, 0) > 5 * mb) {
      const largest = sizes
        .sort((a, b) => b.size - a.size)
        .slice(0, 3)
        .map((s) => s.path + " " + s.size + " B");
      throw Error("Static answers exceed 1 MB per page or 5 MB total. Largest pages " + largest.join(", "));
    }
    return answers;
  } finally {
    await vite.close();
  }
}
