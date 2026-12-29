import { fileURLToPath } from "node:url";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { parseSync, type Plugin } from "vite";
import { loadWeltConfig } from "../config.js";
import { discoverRouteTree } from "../router/scan.js";
import { isServerOnlySpecifier, stripServerExportsFromRoute } from "../vite/ast.js";
import { EMPTY_MARKER, platformImport } from "../vite/plugin.js";

export const PHONE_APP = "virtual:welt/phone-app";
const resolvedApp = "\0" + PHONE_APP;

const runtime = fileURLToPath(new URL("./phone-app.js", import.meta.url));
const renderer = fileURLToPath(new URL("./renderer.js", import.meta.url));
const jsx = "\0virtual:welt/phone-jsx";

export function phoneAppPlugin(root: string, node = false, release = false): Plugin {
  const staticPrefix = "virtual:welt/phone-static/";
  const answers = new Map<string, string>();
  const files = new Set<string>();
  const base = realpathSync(root);
  return {
    name: "welt:phone-app",
    enforce: "pre",
    resolveId(id, importer) {
      if (answers.has(id)) return "\0" + id;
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
      if (id.startsWith("\0" + staticPrefix)) return answers.get(id.slice(1));
      if (id === jsx)
        return `export { Fragment } from "react";
        export { phoneElement as jsx, phoneElement as jsxs, phoneElement as jsxDEV } from ${JSON.stringify(runtime)};`;
      if (id === EMPTY_MARKER) return "export {};";
      if (id !== resolvedApp) return;
      const config = await loadWeltConfig(base);
      const phone = await discoverRouteTree(config, { platform: "ios" });
      const web = await discoverRouteTree(config);
      const settings = { ...config.phone };
      const loadersById: string[] = [];
      if (settings.server) {
        const url = new URL(settings.server);
        const host = url.hostname;
        const privateHost =
          /^(localhost|127\.0\.0\.1|\[::1\]|.+\.local)$/.test(host) ||
          /^(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+$/.test(host);
        if (
          url.username ||
          url.password ||
          url.search ||
          url.hash ||
          (url.protocol !== "https:" && (release || url.protocol !== "http:" || !privateHost))
        )
          this.error(
            "phone.server requires HTTPS in release builds. Development HTTP is limited to local servers.",
          );
        settings.server = url.href.replace(/\/$/, "");
      }
      const versions = new Map<string, number>();
      const builtins: string[] = [];
      const hasStatic = release && web.routes.some((r) => r.mode === "static");
      if (hasStatic) {
        const { collectStatic } = await import("./phone-static.js");
        for (const [path, answer] of await collectStatic({ root: base })) {
          const id = staticPrefix + answers.size;
          answers.set(id, "export default JSON.parse(" + JSON.stringify(JSON.stringify(answer)) + ");");
          builtins.push(JSON.stringify(path) + ":()=>import(" + JSON.stringify(id) + ").then(m=>m.default)");
        }
      }
      if (settings.server || hasStatic) {
        for (const route of Object.values(web.byId)) {
          if (!settings.server && route.kind !== "layout" && route.mode !== "static") continue;
          if (route.kind !== "layout" && (route.mode === "client" || !["page", "sheet"].includes(route.kind)))
            continue;
          const file = resolve(base, route.file);
          const parsed = parseSync(file, readFileSync(file, "utf8"));
          const exports = parsed.module.staticExports;
          for (const node of parsed.program.body) {
            if (node.type !== "ExportNamedDeclaration" || node.declaration?.type !== "VariableDeclaration")
              continue;
            for (const item of node.declaration.declarations) {
              if (item.id.type !== "Identifier" || item.id.name !== "phoneData") continue;
              const n = item.init?.type === "Literal" ? item.init.value : undefined;
              if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1)
                this.error(route.file + " needs a positive whole number for phoneData.");
              versions.set(route.id, n);
            }
          }
          if (exports.some((e) => e.entries.some((v) => !v.isType && v.exportName.name === "loader")))
            loadersById.push(route.id);
        }
      }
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
      const pageVersions: Record<string, number> = {};
      for (const route of web.routes) {
        const version = Math.max(...[route.id, ...route.layouts].map((id) => versions.get(id) ?? 1));
        if (version > 1) pageVersions[route.id] = version;
      }
      const dataImport =
        "import(" + JSON.stringify(fileURLToPath(new URL("./phone-data.js", import.meta.url))) + ")";
      const dataModule =
        settings.server || builtins.length || (hasStatic && loadersById.length)
          ? `()=>data??=${dataImport}.then(m=>m.appData(${Date.now()},{${builtins.join(",")}},${JSON.stringify(pageVersions)},phone.appStoreId))`
          : "undefined";
      return `export const tree = ${JSON.stringify(tree)};
        export const phone = ${JSON.stringify(settings)};
        export const loaderIds = ${JSON.stringify(loadersById)};
        let data;
        export const dataModule = ${dataModule};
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
        globalThis.__weltMountedApp = mountNativeApp(createElement(PhoneApp, {tree, modules, webOnly, phone, loaderIds, dataModule,
          address:globalThis.__weltAddress || "/", onExternal:globalThis.__weltExternal,
          onRouter:r=>{globalThis.__weltOnOpen=r.onOpen}}), undefined, Reconciler);`
        }`;
    },
    transform(code, id) {
      if (files.has(id)) return { code: stripServerExportsFromRoute(code, id).code, map: null };
    },
  };
}
