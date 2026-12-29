export type MetaDescriptor =
  | { readonly title: string }
  | { readonly name: string; readonly content: string }
  | { readonly property: string; readonly content: string }
  | { readonly httpEquiv: string; readonly content: string }
  | { readonly charSet: string }
  | {
      readonly tagName: "link";
      readonly rel: string;
      readonly href: string;
      readonly [attr: string]: string;
    }
  | {
      readonly tagName: "html";
      readonly lang?: string;
      readonly dir?: "ltr" | "rtl" | "auto";
      readonly className?: string;
      readonly [attr: `data-${string}`]: string | undefined;
    }
  | {
      readonly tagName: "script";
      readonly content: string;
    }
  | {
      readonly tagName: "style";
      readonly content: string;
    };

export interface MetaFunctionArgs {
  readonly data: unknown;
  readonly leafData?: unknown;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly location: { readonly pathname: string; readonly search: string };
}

export type MetaExport =
  | readonly MetaDescriptor[]
  | ((args: MetaFunctionArgs) => readonly MetaDescriptor[]);

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function escapeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeInlineScript(code: string): string {
  return code.replace(/<\/script/gi, "<\\/script");
}

function escapeInlineStyle(css: string): string {
  return css.replace(/<\/style/gi, "<\\/style");
}

export function resolveMetaList(
  exportsList: ReadonlyArray<MetaExport | undefined>,
  args: MetaFunctionArgs,
  perModuleData?: ReadonlyArray<unknown>,
): readonly MetaDescriptor[] {
  const merged: MetaDescriptor[] = [];
  let titleIndex = -1;
  let htmlIndex = -1;
  const byName = new Map<string, number>();
  const byProp = new Map<string, number>();

  for (let i = 0; i < exportsList.length; i++) {
    const item = exportsList[i];
    if (!item) continue;
    const modArgs: MetaFunctionArgs =
      perModuleData && i < perModuleData.length
        ? {
            ...args,
            data: perModuleData[i] !== undefined ? perModuleData[i] : args.data,
            leafData: args.data,
          }
        : args;
    const list = typeof item === "function" ? item(modArgs) : item;
    for (const tag of list) {
      if ("title" in tag) {
        if (titleIndex >= 0) merged[titleIndex] = tag;
        else {
          titleIndex = merged.length;
          merged.push(tag);
        }
      } else if ("name" in tag) {
        const prev = byName.get(tag.name);
        if (prev !== undefined) merged[prev] = tag;
        else {
          byName.set(tag.name, merged.length);
          merged.push(tag);
        }
      } else if ("property" in tag) {
        const prev = byProp.get(tag.property);
        if (prev !== undefined) merged[prev] = tag;
        else {
          byProp.set(tag.property, merged.length);
          merged.push(tag);
        }
      } else if ("tagName" in tag && tag.tagName === "html") {
        if (htmlIndex >= 0) {
          merged[htmlIndex] = { ...(merged[htmlIndex] as Record<string, unknown>), ...tag } as MetaDescriptor;
        } else {
          htmlIndex = merged.length;
          merged.push(tag);
        }
      } else {
        merged.push(tag);
      }
    }
  }
  return merged;
}

const SAFE_HTML_ATTR_RE = /^(lang|dir|class|data-[a-z0-9-]+)$/i;

export function renderHtmlAttributes(descriptors: readonly MetaDescriptor[]): string {
  const attrs: Record<string, string> = { lang: "en" };
  for (const tag of descriptors) {
    if ("tagName" in tag && tag.tagName === "html") {
      for (const [k, v] of Object.entries(tag)) {
        if (k === "tagName" || typeof v !== "string") continue;
        const attrName = k === "className" ? "class" : k;
        if (!SAFE_HTML_ATTR_RE.test(attrName)) continue;
        attrs[attrName] = v;
      }
    }
  }
  return Object.entries(attrs)
    .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
    .join(" ");
}

export function renderMetaHtml(
  descriptors: readonly MetaDescriptor[],
  options: { readonly nonce?: string; readonly allowInlineScripts?: boolean } = {},
): string {
  const parts: string[] = [];
  const allowScripts = options.allowInlineScripts ?? true;

  for (const tag of descriptors) {
    if ("title" in tag) {
      parts.push(`<title>${escapeHtml(tag.title)}</title>`);
    } else if ("charSet" in tag) {
      parts.push(`<meta charset="${escapeHtml(tag.charSet)}">`);
    } else if ("name" in tag) {
      parts.push(
        `<meta data-welt-meta="1" name="${escapeHtml(tag.name)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("property" in tag) {
      parts.push(
        `<meta data-welt-meta="1" property="${escapeHtml(tag.property)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("httpEquiv" in tag) {
      parts.push(
        `<meta data-welt-meta="1" http-equiv="${escapeHtml(tag.httpEquiv)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("tagName" in tag && tag.tagName === "link") {
      const attrs = Object.entries(tag)
        .filter(([k]) => k !== "tagName" && /^[a-zA-Z0-9-]+$/.test(k))
        .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
        .join(" ");
      parts.push(`<link data-welt-meta="1" ${attrs}>`);
    } else if ("tagName" in tag && tag.tagName === "style") {
      parts.push(`<style data-welt-meta="1">${escapeInlineStyle(tag.content)}</style>`);
    } else if ("tagName" in tag && tag.tagName === "script" && allowScripts) {
      const nonceAttr = options.nonce ? ` nonce="${escapeHtml(options.nonce)}"` : "";
      parts.push(`<script${nonceAttr}>${escapeInlineScript(tag.content)}</script>`);
    }
  }
  return parts.join("\n");
}

export function applyMetaToDocument(descriptors: readonly MetaDescriptor[]): void {
  if (typeof document === "undefined") return;
  const head = document.head;
  if (!head) return;

  for (const old of head.querySelectorAll("[data-welt-meta]")) {
    old.remove();
  }
  for (const tag of descriptors) {
    if ("title" in tag) {
      document.title = tag.title;
    } else if ("name" in tag) {
      const el = document.createElement("meta");
      el.setAttribute("name", tag.name);
      el.setAttribute("content", tag.content);
      el.setAttribute("data-welt-meta", "1");
      head.appendChild(el);
    } else if ("property" in tag) {
      const el = document.createElement("meta");
      el.setAttribute("property", tag.property);
      el.setAttribute("content", tag.content);
      el.setAttribute("data-welt-meta", "1");
      head.appendChild(el);
    } else if ("tagName" in tag && tag.tagName === "link") {
      const el = document.createElement("link");
      el.setAttribute("data-welt-meta", "1");
      for (const [k, v] of Object.entries(tag)) {
        if (k !== "tagName" && /^[a-zA-Z0-9-]+$/.test(k)) {
          el.setAttribute(k, v);
        }
      }
      head.appendChild(el);
    } else if ("tagName" in tag && tag.tagName === "style") {
      const el = document.createElement("style");
      el.setAttribute("data-welt-meta", "1");
      el.textContent = tag.content;
      head.appendChild(el);
    } else if ("tagName" in tag && tag.tagName === "html") {
      const htmlEl = document.documentElement;
      if (tag.lang) htmlEl.setAttribute("lang", tag.lang);
      if (tag.dir) htmlEl.setAttribute("dir", tag.dir);
      for (const [k, v] of Object.entries(tag)) {
        if (k.startsWith("data-") && typeof v === "string" && SAFE_HTML_ATTR_RE.test(k)) {
          // Do not overwrite user-selected client theme attribute if already set explicitly.
          if (k === "data-theme" && htmlEl.getAttribute("data-welt-theme-locked") === "1") continue;
          htmlEl.setAttribute(k, v);
        }
      }
    }
  }
}
