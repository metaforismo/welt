import type { RouteTree } from "../router/core/types.js";
import type { RouteModule } from "../runtime/app.js";

export interface SitemapEntry {
  readonly path: string;
  readonly priority?: number;
  readonly changefreq?: string;
  readonly lastmod?: string;
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export async function collectSitemapEntries(
  tree: RouteTree,
  loadModule: (routeId: string) => Promise<RouteModule | undefined>,
): Promise<readonly SitemapEntry[]> {
  const entries: SitemapEntry[] = [];
  const seen = new Set<string>();

  for (const route of tree.routes) {
    if (route.isSheet) continue;
    const mod = await loadModule(route.id);
    if (mod?.sitemap === false) continue;
    const meta = typeof mod?.sitemap === "object" ? mod.sitemap : undefined;
    const hasRequiredDynamic = route.segments.some(
      (s) => s.kind === "param" || (s.kind === "rest" && !s.optional),
    );

    if (!hasRequiredDynamic) {
      const staticParts = route.segments
        .filter((s): s is { kind: "static"; value: string } => s.kind === "static")
        .map((s) => encodeURIComponent(s.value));
      const path = staticParts.length === 0 ? "/" : "/" + staticParts.join("/");
      if (!seen.has(path)) {
        seen.add(path);
        entries.push({
          path,
          ...(meta?.priority !== undefined ? { priority: meta.priority } : {}),
          ...(meta?.changefreq ? { changefreq: meta.changefreq } : {}),
          ...(meta?.lastmod ? { lastmod: meta.lastmod } : {}),
        });
      }
      continue;
    }

    if (typeof mod?.generateStaticParams === "function") {
      const paramSets = await mod.generateStaticParams();
      for (const params of paramSets) {
        const parts: string[] = [];
        let ok = true;
        for (const seg of route.segments) {
          if (seg.kind === "static") {
            parts.push(encodeURIComponent(seg.value));
          } else {
            const val = params[seg.name];
            if (!val && seg.kind === "param") {
              ok = false;
              break;
            }
            if (val) {
              if (seg.kind === "rest") {
                for (const p of val.split("/").filter(Boolean)) {
                  parts.push(encodeURIComponent(p));
                }
              } else {
                parts.push(encodeURIComponent(val));
              }
            }
          }
        }
        if (!ok) continue;
        const path = parts.length === 0 ? "/" : "/" + parts.join("/");
        if (!seen.has(path)) {
          seen.add(path);
          entries.push({
            path,
            ...(meta?.priority !== undefined ? { priority: meta.priority } : {}),
            ...(meta?.changefreq ? { changefreq: meta.changefreq } : {}),
            ...(meta?.lastmod ? { lastmod: meta.lastmod } : {}),
          });
        }
      }
    }
  }

  return entries;
}

export function generateSitemapXml(entries: readonly SitemapEntry[], siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  const rows = entries.map((e) => {
    const loc = `${base}${e.path.startsWith("/") ? e.path : "/" + e.path}`;
    const fields = [`    <loc>${escapeXml(loc)}</loc>`];
    if (e.lastmod) fields.push(`    <lastmod>${escapeXml(e.lastmod)}</lastmod>`);
    if (e.changefreq) fields.push(`    <changefreq>${escapeXml(e.changefreq)}</changefreq>`);
    if (e.priority !== undefined) fields.push(`    <priority>${e.priority.toFixed(1)}</priority>`);
    return `  <url>\n${fields.join("\n")}\n  </url>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...rows,
    "</urlset>",
    "",
  ].join("\n");
}

export function generateRobotsTxt(siteUrl: string): string {
  const base = siteUrl.replace(/\/+$/, "");
  return `User-agent: *\nAllow: /\nSitemap: ${base}/sitemap.xml\n`;
}
