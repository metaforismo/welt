import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AdapterContext } from "../vite/build.js";

function copyTree(srcDir: string, dstDir: string): void {
  if (!existsSync(srcDir)) return;
  mkdirSync(dstDir, { recursive: true });
  for (const entry of readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === ".vite") continue;
    const src = join(srcDir, entry.name);
    const dst = join(dstDir, entry.name);
    if (entry.isDirectory()) copyTree(src, dst);
    else if (entry.isFile()) copyFileSync(src, dst);
  }
}

export async function buildStaticAdapter(ctx: AdapterContext): Promise<{ readonly dir: string }> {
  const dynamicServerRoutes = ctx.tree.routes.filter((r) => r.mode === "server");
  if (dynamicServerRoutes.length > 0 || ctx.tree.apiRoutes.length > 0) {
    const names = [
      ...dynamicServerRoutes.map((r) => r.file),
      ...ctx.tree.apiRoutes.map((r) => r.file),
    ].join(", ");
    throw new Error(
      `[WELT_ERR_ADAPTER_STATIC] Static adapter cannot export +server or +api routes: ${names}. Switch adapter to node, bun, vercel, or cloudflare, or mark pages +static.`,
    );
  }

  const staticDir = join(ctx.outDir, "static");
  if (existsSync(staticDir)) rmSync(staticDir, { recursive: true, force: true });
  copyTree(ctx.clientOutDir, staticDir);

  // Emit default security headers file compatible with static hosts.
  const headersFile = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), microphone=(), geolocation=()

/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
  writeFileSync(join(staticDir, "_headers"), headersFile, "utf8");

  const notFoundHtml = join(staticDir, "404.html");
  if (!existsSync(notFoundHtml)) {
    writeFileSync(
      notFoundHtml,
      `<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Not found</title></head>\n<body><main><h1>Not found</h1><p>The requested page does not exist.</p></main></body>\n</html>\n`,
      "utf8",
    );
  }

  return { dir: staticDir };
}
