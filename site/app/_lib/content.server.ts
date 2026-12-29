import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

export interface DocPage {
  readonly slug: string;
  readonly title: string;
  readonly summary: string;
  readonly group: string;
  readonly order: number;
  readonly headings: readonly string[];
  readonly html: string;
  readonly searchText: string;
}

export interface ErrorDocPage {
  readonly code: string;
  readonly title: string;
  readonly severity: string;
  readonly phase: string;
  readonly summary: string;
  readonly html: string;
  readonly searchText: string;
}

export interface SearchEntry {
  readonly id: string;
  readonly kind: "guide" | "error";
  readonly title: string;
  readonly href: string;
  readonly badge: string;
  readonly summary: string;
  readonly keywords: string;
}

const GUIDE_META: Readonly<Record<string, { readonly group: string; readonly order: number }>> = {
  start: { group: "Start", order: 1 },
  routes: { group: "Web & Routing", order: 2 },
  data: { group: "Web & Routing", order: 3 },
  forms: { group: "Web & Routing", order: 4 },
  sessions: { group: "Web & Routing", order: 5 },
  streaming: { group: "Web & Routing", order: 6 },
  caching: { group: "Web & Routing", order: 7 },
  deploying: { group: "Web & Routing", order: 8 },
  "storage-and-sync": { group: "Data & Phone", order: 9 },
  phone: { group: "Data & Phone", order: 10 },
  testing: { group: "Agent Loop", order: 11 },
  verify: { group: "Agent Loop", order: 12 },
  "drive-and-mcp": { group: "Agent Loop", order: 13 },
  cli: { group: "Reference", order: 14 },
  benchmarks: { group: "Reference", order: 15 },
  "coming-from-other-frameworks": { group: "Reference", order: 16 },
  seams: { group: "Internals", order: 17 },
  protocol: { group: "Internals", order: 18 },
};

function resolveDocsRoot(): string {
  const candidates = [
    resolve(process.cwd(), "../docs"),
    resolve(process.cwd(), "docs"),
    resolve(import.meta.dirname, "../../../docs"),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, "start.md"))) return dir;
  }
  return candidates[0]!;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function rewriteHref(rawHref: string, fromErrorPage: boolean): string {
  const href = rawHref.trim();
  if (!href) return "#";
  if (/^(javascript|data|vbscript):/i.test(href)) return "#";
  if (href.startsWith("http://") || href.startsWith("https://") || href.startsWith("#")) {
    return href;
  }
  if (fromErrorPage) {
    if (href === "./index.md" || href === "index.md") return "/errors";
    const errMatch = /^\.?\/?([A-Z0-9_]+)\.md$/.exec(href);
    if (errMatch) return `/errors/${errMatch[1]}`;
    const docMatch = /^\.\.\/([a-z0-9-]+)\.md$/i.exec(href);
    if (docMatch) return `/docs/${docMatch[1]}`;
  } else {
    if (href === "./errors/index.md" || href === "errors/index.md") return "/errors";
    const errMatch = /^\.?\/?errors\/([A-Z0-9_]+)\.md$/.exec(href);
    if (errMatch) return `/errors/${errMatch[1]}`;
    const docMatch = /^\.?\/?([a-z0-9-]+)\.md$/i.exec(href);
    if (docMatch) return `/docs/${docMatch[1]}`;
  }
  return href;
}

function renderInline(raw: string, fromErrorPage: boolean): string {
  const codeSpans: string[] = [];
  const withPlaceholders = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSpans.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  let out = escapeHtml(withPlaceholders);

  // Links: [label](href)
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, href: string) => {
    const safeHref = escapeHtml(rewriteHref(href, fromErrorPage));
    return `<a href="${safeHref}">${label}</a>`;
  });

  // Strong and emphasis
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");

  // Restore inline code spans
  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idxStr: string) => codeSpans[Number(idxStr)] ?? "");
  return out;
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === "\\" && trimmed[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function markdownToHtml(
  markdown: string,
  fromErrorPage: boolean,
): { title: string; summary: string; headings: string[]; html: string; plainText: string } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  const headings: string[] = [];
  let title = "";
  let summary = "";
  const plainParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().split(/\s+/)[0] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      const cls = lang ? ` class="lang-${escapeHtml(lang)}"` : "";
      blocks.push(`<pre><code${cls}>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (hMatch) {
      const level = hMatch[1]!.length;
      const rawText = hMatch[2]!.trim();
      const cleanText = rawText.replace(/`([^`]+)`/g, "$1");
      if (level === 1 && !title) {
        title = cleanText;
        i++;
        continue; // Rendered by the page shell <h1>
      }
      headings.push(cleanText);
      plainParts.push(cleanText);
      const id = slugifyHeading(cleanText);
      blocks.push(`<h${level} id="${escapeHtml(id)}">${renderInline(rawText, fromErrorPage)}</h${level}>`);
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(trimmed)) {
      blocks.push("<hr />");
      i++;
      continue;
    }

    // Pipe table
    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|?\s*[-:| ]+\|[-:| ]*$/.test(lines[i + 1]!.trim())
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.trim().startsWith("|")) {
        rows.push(splitTableRow(lines[i]!));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h, fromErrorPage)}</th>`).join("")}</tr></thead>`;
      const tbody = `<tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, fromErrorPage)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`;
      blocks.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
      for (const r of rows) plainParts.push(r.join(" "));
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i]!.trim())) {
        const text = lines[i]!.trim().replace(/^[-*]\s+/, "");
        items.push(`<li>${renderInline(text, fromErrorPage)}</li>`);
        plainParts.push(text);
        i++;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        const text = lines[i]!.trim().replace(/^\d+\.\s+/, "");
        items.push(`<li>${renderInline(text, fromErrorPage)}</li>`);
        plainParts.push(text);
        i++;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !lines[i]!.trim().startsWith("#") &&
      !lines[i]!.trim().startsWith("```") &&
      !lines[i]!.trim().startsWith("|") &&
      !/^[-*]\s+/.test(lines[i]!.trim()) &&
      !/^\d+\.\s+/.test(lines[i]!.trim()) &&
      !/^---+$/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    const para = paraLines.join(" ");
    const cleanPara = para
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*]/g, "");
    if (!summary && cleanPara.length > 0) summary = cleanPara;
    plainParts.push(cleanPara);
    blocks.push(`<p>${renderInline(para, fromErrorPage)}</p>`);
  }

  return {
    title: title || "Documentation",
    summary: summary.slice(0, 220),
    headings,
    html: blocks.join("\n"),
    plainText: plainParts
      .join(" ")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[`*]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 1400),
  };
}

let cachedDocs: readonly DocPage[] | null = null;
let cachedErrors: readonly ErrorDocPage[] | null = null;

export function getAllDocs(): readonly DocPage[] {
  if (cachedDocs) return cachedDocs;
  const root = resolveDocsRoot();
  const files = readdirSync(root).filter((f) => f.endsWith(".md"));
  const pages: DocPage[] = [];

  for (const file of files) {
    const slug = basename(file, ".md");
    const raw = readFileSync(join(root, file), "utf8");
    const parsed = markdownToHtml(raw, false);
    const meta = GUIDE_META[slug] ?? { group: "Reference", order: 99 };
    pages.push({
      slug,
      title: parsed.title,
      summary: parsed.summary,
      group: meta.group,
      order: meta.order,
      headings: parsed.headings,
      html: parsed.html,
      searchText: `${parsed.title} ${parsed.headings.join(" ")} ${parsed.plainText}`.trim(),
    });
  }

  pages.sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
  cachedDocs = pages;
  return pages;
}

export function getDocBySlug(slug: string): DocPage | undefined {
  return getAllDocs().find((d) => d.slug === slug);
}

export function getAllErrorDocs(): readonly ErrorDocPage[] {
  if (cachedErrors) return cachedErrors;
  const errDir = join(resolveDocsRoot(), "errors");
  const files = readdirSync(errDir).filter((f) => f.endsWith(".md") && f !== "index.md");
  const pages: ErrorDocPage[] = [];

  for (const file of files) {
    const code = basename(file, ".md");
    const raw = readFileSync(join(errDir, file), "utf8");
    const parsed = markdownToHtml(raw, true);
    const sevMatch = /\*\*Severity\*\*:\s*`([^`]+)`/.exec(raw);
    const phaseMatch = /\*\*(?:Phase|HTTP status)\*\*:\s*`([^`]+)`/.exec(raw);
    pages.push({
      code,
      title: parsed.summary || code,
      severity: sevMatch?.[1] ?? "error",
      phase: phaseMatch?.[1] ?? "runtime",
      summary: parsed.summary,
      html: parsed.html,
      searchText: `${code} ${parsed.plainText}`.trim(),
    });
  }

  pages.sort((a, b) => a.code.localeCompare(b.code));
  cachedErrors = pages;
  return pages;
}

export function getErrorDocByCode(code: string): ErrorDocPage | undefined {
  return getAllErrorDocs().find((e) => e.code === code);
}

export function getOfflineSearchIndex(): readonly SearchEntry[] {
  const entries: SearchEntry[] = [];
  for (const d of getAllDocs()) {
    entries.push({
      id: `doc:${d.slug}`,
      kind: "guide",
      title: d.title,
      href: `/docs/${d.slug}`,
      badge: d.group,
      summary: d.summary,
      keywords: `${d.slug} ${d.group} ${d.headings.join(" ")} ${d.searchText.slice(0, 1200)}`,
    });
  }
  for (const e of getAllErrorDocs()) {
    entries.push({
      id: `err:${e.code}`,
      kind: "error",
      title: e.code,
      href: `/errors/${e.code}`,
      badge: `${e.severity} · ${e.phase}`,
      summary: e.summary,
      keywords: `${e.code} ${e.severity} ${e.phase} ${e.searchText.slice(0, 220)}`,
    });
  }
  return entries;
}
