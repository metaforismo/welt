import { fileURLToPath } from "node:url";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { loadWeltConfig } from "../config.js";
import { discoverRouteTree } from "../router/scan.js";
import { isServerOnlySpecifier, stripServerExportsFromRoute } from "../vite/ast.js";
import { EMPTY_MARKER, platformImport } from "../vite/plugin.js";

export const PHONE_APP = "virtual:welt/phone-app";
const resolvedApp = "\0" + PHONE_APP;

const runtime = fileURLToPath(new URL("./phone-app.js", import.meta.url));
const renderer = fileURLToPath(new URL("./renderer.js", import.meta.url));
const jsx = "\0virtual:welt/phone-jsx";

export function phoneAppPlugin(root: string, node = false): Plugin {
  const files = new Set<string>();
  const base = realpathSync(root);
  return {
    name: "welt:phone-app",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === PHONE_APP || id === resolve(base, PHONE_APP)) return resolvedApp;
      if (id === "welt") return runtime;
      if (importer?.startsWith(base + "/") && /^react\/jsx(-dev)?-runtime$/.test(id)) return jsx;
      if (node && (id === "react" || id === "react/jsx-runtime")) return { id, external: true };
      if (id === "client-only") return EMPTY_MARKER;
      if (id === "server-only" || (importer?.startsWith(base + "/") && isServerOnlySpecifier(id))) {
        this.error(`[WELT_ERR_SERVER_LEAK] Server-only module "${id}" cannot be imported into client code.`);
      }
      return platformImport(id, importer, "ios");
    },
    async load(id) {
      if (id === jsx)
        return `export { Fragment } from "react";
        export { phoneElement as jsx, phoneElement as jsxs, phoneElement as jsxDEV } from ${JSON.stringify(runtime)};`;
      if (id === EMPTY_MARKER) return "export {};";
      if (id !== resolvedApp) return;
      const config = await loadWeltConfig(base);
      const phone = await discoverRouteTree(config, { platform: "ios" });
      const web = await discoverRouteTree(config);
      const paths = new Set(phone.routes.map((route) => route.fullPattern));
      const webOnly = web.routes.map((route) => route.fullPattern).filter((path) => !paths.has(path));
      const webSegments = web.routes.filter((r) => webOnly.includes(r.fullPattern)).map((r) => r.segments);
      const nodes = Object.values(phone.byId)
        .filter((node) => node.kind !== "api" && node.kind !== "middleware")
        .map((node) => ({ ...node, ...(/\.native\.\w+$/.test(node.file) && { native: true }), middlewares: [] }));
      const byId = Object.fromEntries(nodes.map((node) => [node.id, node]));
      const tree = {
        ...phone,
        ...(webSegments.length && { webSegments }),
        layouts: Object.fromEntries(Object.entries(phone.layouts).map(([k, v]) => [k, byId[v.id]])),
        routes: phone.routes.map((route) => byId[route.id]),
        byId,
        apiRoutes: [],
        middlewares: {},
      };
      const loaders = nodes.map((node) => {
        files.add(resolve(base, node.file));
        return JSON.stringify(node.id) + ": () => import(" + JSON.stringify("/" + node.file) + ")";
      });
      return `export const tree = ${JSON.stringify(tree)};
        export const modules = {${loaders.join(",\n")}};
        export const webOnly = ${JSON.stringify(webOnly)};
        import { PhoneApp } from ${JSON.stringify(runtime)};
        export { PhoneApp };
        ${
          node
            ? ""
            : `import { createElement } from "react";
        import Reconciler from "react-reconciler";
        import { mountNativeApp } from ${JSON.stringify(renderer)};
        globalThis.__weltMountedApp = mountNativeApp(createElement(PhoneApp, {tree, modules, webOnly, address:"/"}), undefined, Reconciler);`
        }`;
    },
    transform(code, id) {
      if (files.has(id)) return { code: stripServerExportsFromRoute(code, id).code, map: null };
    },
  };
}
