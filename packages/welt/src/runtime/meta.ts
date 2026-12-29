export type MetaDescriptor =
  | { readonly title: string }
  | { readonly name: string; readonly content: string }
  | { readonly property: string; readonly content: string }
  | { readonly httpEquiv: string; readonly content: string }
  | { readonly charSet: string }
  | { readonly tagName: "link"; readonly rel: string; readonly href: string; readonly [attr: string]: string };

export interface MetaFunctionArgs {
  readonly data: unknown;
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

export function resolveMetaList(
  exportsList: ReadonlyArray<MetaExport | undefined>,
  args: MetaFunctionArgs,
): readonly MetaDescriptor[] {
  const merged: MetaDescriptor[] = [];
  let titleIndex = -1;
  const byName = new Map<string, number>();
  const byProp = new Map<string, number>();

  for (const item of exportsList) {
    if (!item) continue;
    const list = typeof item === "function" ? item(args) : item;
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
      } else {
        merged.push(tag);
      }
    }
  }
  return merged;
}

export function renderMetaHtml(descriptors: readonly MetaDescriptor[]): string {
  const parts: string[] = [];
  for (const tag of descriptors) {
    if ("title" in tag) {
      parts.push(`<title>${escapeHtml(tag.title)}</title>`);
    } else if ("charSet" in tag) {
      parts.push(`<meta charset="${escapeHtml(tag.charSet)}">`);
    } else if ("name" in tag) {
      parts.push(
        `<meta name="${escapeHtml(tag.name)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("property" in tag) {
      parts.push(
        `<meta property="${escapeHtml(tag.property)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("httpEquiv" in tag) {
      parts.push(
        `<meta http-equiv="${escapeHtml(tag.httpEquiv)}" content="${escapeHtml(tag.content)}">`,
      );
    } else if ("tagName" in tag && tag.tagName === "link") {
      const attrs = Object.entries(tag)
        .filter(([k]) => k !== "tagName" && /^[a-zA-Z0-9-]+$/.test(k))
        .map(([k, v]) => `${k}="${escapeHtml(v)}"`)
        .join(" ");
      parts.push(`<link ${attrs}>`);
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
      let el = head.querySelector(`meta[name="${CSS.escape(tag.name)}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute("name", tag.name);
        el.setAttribute("data-welt-meta", "1");
        head.appendChild(el);
      }
      el.setAttribute("content", tag.content);
    } else if ("property" in tag) {
      let el = head.querySelector(`meta[property="${CSS.escape(tag.property)}"]`);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute("property", tag.property);
        el.setAttribute("data-welt-meta", "1");
        head.appendChild(el);
      }
      el.setAttribute("content", tag.content);
    } else if ("tagName" in tag && tag.tagName === "link") {
      const el = document.createElement("link");
      el.setAttribute("data-welt-meta", "1");
      for (const [k, v] of Object.entries(tag)) {
        if (k !== "tagName" && /^[a-zA-Z0-9-]+$/.test(k)) {
          el.setAttribute(k, v);
        }
      }
      head.appendChild(el);
    }
  }
}
