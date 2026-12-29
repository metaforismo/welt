import type { CdpPage } from "../test/cdp.js";

export interface RouterStateSnapshot {
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly title: string;
  readonly routeId: string | null;
  readonly buildId: string | null;
  readonly hydrated: boolean;
  readonly activeTab: string | null;
  readonly openSheet: string | null;
  readonly historyLength: number;
  readonly error: { readonly status: number; readonly message: string } | null;
}

export interface DescribedControl {
  readonly role: string;
  readonly label: string;
  readonly value?: string;
  readonly href?: string;
  readonly disabled?: boolean;
  readonly testId?: string;
}

export interface PageDescription {
  readonly url: string;
  readonly title: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly colorScheme: "light" | "dark";
  readonly router: RouterStateSnapshot;
  readonly headings: readonly string[];
  readonly controls: readonly DescribedControl[];
  readonly alerts: readonly string[];
  readonly text: string;
  readonly approxTokens: number;
}

export interface ElementStyleSnapshot {
  readonly selector: string;
  readonly tag: string;
  readonly label: string;
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly styles: Readonly<Record<string, string>>;
}

interface RawPageDescribe {
  readonly url: string;
  readonly title: string;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly colorScheme: "light" | "dark";
  readonly router: RouterStateSnapshot;
  readonly headings: readonly string[];
  readonly controls: readonly DescribedControl[];
  readonly alerts: readonly string[];
  readonly summary: string;
}

const READ_PAGE_SCRIPT = `(() => {
  const isVisible = (el) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const labelFor = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.textContent) return lbl.textContent.trim().replace(/\\s+/g, " ");
      }
      const wrap = el.closest("label");
      if (wrap) {
        const c = wrap.cloneNode(true);
        c.querySelectorAll("input, textarea, select").forEach((n) => n.remove());
        const t = (c.textContent || "").trim().replace(/\\s+/g, " ");
        if (t) return t;
      }
      if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button") && el.value) {
        return el.value.trim();
      }
      if ("placeholder" in el && el.placeholder) return el.placeholder.trim();
      if (el.name) return el.name;
    }
    return (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 64);
  };
  const roleFor = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "button") return "button";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (t === "submit" || t === "button") return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      return "textbox";
    }
    return tag;
  };

  const headings = [...document.querySelectorAll("h1,h2,h3")]
    .filter(isVisible)
    .slice(0, 6)
    .map((h) => h.tagName.toLowerCase() + ' "' + (h.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60) + '"');

  const controlNodes = [...document.querySelectorAll(
    "a[href], button, input:not([type='hidden']), textarea, select, [role='button'], [role='link'], [role='tab'], [role='switch'], [role='checkbox'], [role='radio']"
  )].filter(isVisible);

  const controls = [];
  const seenKeys = new Set();
  for (const el of controlNodes) {
    const role = roleFor(el);
    const label = labelFor(el);
    let value;
    if (el instanceof HTMLInputElement) {
      const t = (el.type || "text").toLowerCase();
      if (t === "checkbox" || t === "radio") value = el.checked ? "checked" : "unchecked";
      else if (t === "password") value = el.value ? "***" : "";
      else if (t !== "submit" && t !== "button") value = el.value.slice(0, 48);
    } else if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      value = el.value.slice(0, 48);
    }
    const href = el instanceof HTMLAnchorElement ? (el.getAttribute("href") || undefined) : undefined;
    const key = role + "|" + label + "|" + (href || "") + "|" + (value || "");
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    controls.push({
      role,
      label,
      ...(value !== undefined && value !== "" ? { value } : {}),
      ...(href ? { href: href.slice(0, 64) } : {}),
      ...("disabled" in el && el.disabled ? { disabled: true } : {}),
      ...(el.getAttribute("data-testid") ? { testId: el.getAttribute("data-testid") } : {}),
    });
    if (controls.length >= 24) break;
  }

  const alerts = [...document.querySelectorAll("[role='alert'], [role='status'], [aria-live]")]
    .filter(isVisible)
    .map((el) => (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 100))
    .filter(Boolean)
    .slice(0, 4);

  const mainEl = document.querySelector("main") || document.body;
  const summary = (mainEl?.innerText || mainEl?.textContent || "")
    .replace(/\\s+/g, " ")
    .trim()
    .slice(0, 320);

  const weltData = window.__WELT_DATA__ || null;
  const rootEl = document.getElementById("welt-root");
  const activeTabEl = document.querySelector("[role='tab'][aria-selected='true']");
  const openDialog = document.querySelector("dialog[open], [role='dialog'][aria-modal='true']");
  const dark =
    document.documentElement.getAttribute("data-theme") === "dark" ||
    window.matchMedia("(prefers-color-scheme: dark)").matches;

  return {
    url: window.location.pathname + window.location.search + window.location.hash,
    title: document.title || "",
    viewport: { width: window.innerWidth, height: window.innerHeight },
    colorScheme: dark ? "dark" : "light",
    router: {
      pathname: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash,
      title: document.title || "",
      routeId: weltData && typeof weltData.routeId === "string" ? weltData.routeId : null,
      buildId: weltData && typeof weltData.buildId === "string" ? weltData.buildId : null,
      hydrated: Boolean(rootEl && rootEl.getAttribute("data-welt-hydrated") === "1"),
      activeTab: activeTabEl ? (activeTabEl.textContent || "").trim().slice(0, 40) : null,
      openSheet: openDialog ? (openDialog.querySelector("h1,h2,h3")?.textContent || "dialog").trim().slice(0, 40) : null,
      historyLength: window.history.length,
      error: weltData && weltData.error ? weltData.error : null,
    },
    headings,
    controls,
    alerts,
    summary,
  };
})()`;

const ROUTER_STATE_SCRIPT = `(() => {
  const weltData = window.__WELT_DATA__ || null;
  const rootEl = document.getElementById("welt-root");
  const activeTabEl = document.querySelector("[role='tab'][aria-selected='true']");
  const openDialog = document.querySelector("dialog[open], [role='dialog'][aria-modal='true']");
  return {
    pathname: window.location.pathname,
    search: window.location.search,
    hash: window.location.hash,
    title: document.title || "",
    routeId: weltData && typeof weltData.routeId === "string" ? weltData.routeId : null,
    buildId: weltData && typeof weltData.buildId === "string" ? weltData.buildId : null,
    hydrated: Boolean(rootEl && rootEl.getAttribute("data-welt-hydrated") === "1"),
    activeTab: activeTabEl ? (activeTabEl.textContent || "").trim().slice(0, 40) : null,
    openSheet: openDialog ? (openDialog.querySelector("h1,h2,h3")?.textContent || "dialog").trim().slice(0, 40) : null,
    historyLength: window.history.length,
    error: weltData && weltData.error ? weltData.error : null,
  };
})()`;

/**
 * Formats a live browser page into compact agent-readable text strictly capped under 400 tokens.
 */
export function formatCompactDescription(raw: RawPageDescribe, maxChars = 1360): string {
  const lines: string[] = [];
  const headerParts = [
    `ROUTE ${raw.url || "/"}`,
    raw.title ? `TITLE "${raw.title.slice(0, 60)}"` : "",
    `${raw.viewport.width}x${raw.viewport.height} ${raw.colorScheme}`,
    raw.router.openSheet ? `SHEET "${raw.router.openSheet}"` : "",
    raw.router.activeTab ? `TAB "${raw.router.activeTab}"` : "",
  ].filter(Boolean);
  lines.push(headerParts.join(" | "));

  if (raw.headings.length > 0) {
    lines.push(`HEADINGS: ${raw.headings.join(", ")}`);
  }

  if (raw.alerts.length > 0) {
    lines.push(`ALERTS: ${raw.alerts.join(" | ")}`);
  }

  if (raw.controls.length > 0) {
    lines.push("CONTROLS:");
    for (const c of raw.controls) {
      const label = c.label ? `"${c.label}"` : "(unnamed)";
      const val = c.value !== undefined ? ` = "${c.value}"` : "";
      const href = c.href ? ` -> ${c.href}` : "";
      const dis = c.disabled ? " [disabled]" : "";
      const line = `  [${c.role}] ${label}${val}${href}${dis}`;
      if (lines.join("\n").length + line.length + 120 > maxChars) {
        const remaining = raw.controls.length - (lines.length - 3);
        if (remaining > 0) lines.push(`  (+${remaining} more)`);
        break;
      }
      lines.push(line);
    }
  }

  const used = lines.join("\n").length;
  const budget = maxChars - used - 12;
  if (budget > 40 && raw.summary) {
    const excerpt =
      raw.summary.length > budget ? raw.summary.slice(0, budget - 1).trimEnd() + "…" : raw.summary;
    lines.push(`TEXT: ${excerpt}`);
  }

  let out = lines.join("\n");
  if (out.length > maxChars) {
    out = out.slice(0, maxChars - 1) + "…";
  }
  return out;
}

export async function describeLivePage(
  page: CdpPage,
  options: { readonly maxChars?: number } = {},
): Promise<PageDescription> {
  const raw = await page.evaluate<RawPageDescribe>(READ_PAGE_SCRIPT);
  const text = formatCompactDescription(raw, options.maxChars ?? 1360);
  return {
    url: raw.url,
    title: raw.title,
    viewport: raw.viewport,
    colorScheme: raw.colorScheme,
    router: raw.router,
    headings: raw.headings,
    controls: raw.controls,
    alerts: raw.alerts,
    text,
    approxTokens: Math.ceil(text.length / 4),
  };
}

export async function readLiveRouterState(page: CdpPage): Promise<RouterStateSnapshot> {
  try {
    return await page.evaluate<RouterStateSnapshot>(ROUTER_STATE_SCRIPT);
  } catch {
    return {
      pathname: "/",
      search: "",
      hash: "",
      title: "",
      routeId: null,
      buildId: null,
      hydrated: false,
      activeTab: null,
      openSheet: null,
      historyLength: 0,
      error: null,
    };
  }
}

export async function inspectLiveStyles(
  page: CdpPage,
  target: string,
): Promise<ElementStyleSnapshot | null> {
  return page.evaluate<ElementStyleSnapshot | null>(
    `(q) => {
      const qTrim = String(q).trim();
      const qLow = qTrim.toLowerCase();
      let el = null;
      if (/^[.#\\[]/.test(qTrim)) {
        try { el = document.querySelector(qTrim); } catch {}
      }
      if (!el) {
        el = document.querySelector('[data-testid="' + CSS.escape(qTrim) + '"]');
      }
      if (!el) {
        const all = [...document.querySelectorAll("h1,h2,h3,p,a,button,input,textarea,select,[role],[data-testid]")];
        el =
          all.find((n) => (n.getAttribute("aria-label") || "").trim().toLowerCase() === qLow) ||
          all.find((n) => (n.textContent || "").trim().replace(/\\s+/g, " ").toLowerCase() === qLow) ||
          all.find((n) => (n.textContent || "").trim().replace(/\\s+/g, " ").toLowerCase().includes(qLow));
      }
      if (!el) return null;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        selector: el.getAttribute("data-testid")
          ? el.tagName.toLowerCase() + '[data-testid="' + el.getAttribute("data-testid") + '"]'
          : el.id
            ? el.tagName.toLowerCase() + "#" + el.id
            : el.tagName.toLowerCase(),
        tag: el.tagName.toLowerCase(),
        label: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 80),
        rect: {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height),
        },
        styles: {
          display: st.display,
          position: st.position,
          color: st.color,
          backgroundColor: st.backgroundColor,
          fontFamily: st.fontFamily,
          fontSize: st.fontSize,
          fontWeight: st.fontWeight,
          lineHeight: st.lineHeight,
          margin: st.margin,
          padding: st.padding,
          overflow: st.overflow,
          zIndex: st.zIndex,
        },
      };
    }`,
    target,
  );
}
