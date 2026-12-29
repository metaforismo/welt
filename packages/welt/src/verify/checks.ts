import type { ElementLocatorHint, VerifyRule } from "./types.js";

export interface RawBrowserFinding {
  readonly rule: VerifyRule;
  readonly severity: "error" | "warning";
  readonly element: string;
  readonly hint: ElementLocatorHint;
  readonly message: string;
  readonly fix: string;
}

export interface BrowserAuditOutput {
  readonly cls: number;
  readonly maxShiftPx: number;
  readonly clsElement?: ElementLocatorHint;
  readonly bodyTextLength: number;
  readonly hasFaviconLink: boolean;
  readonly findings: readonly RawBrowserFinding[];
}

/**
 * Script injected BEFORE document parsing to record Cumulative Layout Shift (CLS)
 * while the page loads.
 */
export const CLS_INIT_SCRIPT = `(() => {
  window.__WELT_CLS__ = { score: 0, maxEntry: 0, source: null, initialRects: [], initialScrollY: 0, hadInput: false };
  const markInput = () => { window.__WELT_CLS__.hadInput = true; };
  window.addEventListener("pointerdown", markInput, { passive: true, capture: true });
  window.addEventListener("keydown", markInput, { passive: true, capture: true });
  const captureInitial = () => {
    window.__WELT_CLS__.initialScrollY = window.scrollY;
    const nodes = [...document.querySelectorAll("h1, h2, h3, p, article, main > *")].slice(0, 24);
    const rects = [];
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top < window.innerHeight) {
        rects.push({ el, top: r.top, left: r.left, width: r.width, height: r.height });
      }
    }
    window.__WELT_CLS__.initialRects = rects;
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => captureInitial(), { once: true });
  } else {
    captureInitial();
  }
  if (typeof PerformanceObserver !== "function") return;
  try {
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.hadRecentInput) continue;
        window.__WELT_CLS__.score += entry.value || 0;
        if ((entry.value || 0) >= window.__WELT_CLS__.maxEntry) {
          window.__WELT_CLS__.maxEntry = entry.value || 0;
          const src = Array.isArray(entry.sources) && entry.sources.length > 0 ? entry.sources[0] : null;
          if (src && src.node instanceof Element) {
            const el = src.node;
            window.__WELT_CLS__.source = {
              tag: el.tagName.toLowerCase(),
              selector: el.id ? "#" + el.id : el.tagName.toLowerCase(),
              id: el.id || undefined,
              testId: el.getAttribute("data-testid") || undefined,
              src: el.getAttribute("src") || undefined,
              className: typeof el.className === "string" ? el.className : undefined,
              text: (el.textContent || "").trim().slice(0, 60) || undefined,
            };
          }
        }
      }
    });
    obs.observe({ type: "layout-shift", buffered: true });
  } catch {}
})();`;

/**
 * Comprehensive DOM, layout, accessibility, keyboard, contrast, and broken-media audit
 * executed inside the live Chromium document. Engineered for zero false positives on valid pages.
 */
export const BROWSER_AUDIT_SCRIPT = `(opts) => {
  const findings = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isRtl = document.documentElement.dir === "rtl" || getComputedStyle(document.documentElement).direction === "rtl";

  const describeEl = (el) => {
    const tag = el.tagName.toLowerCase();
    const tid = el.getAttribute("data-testid");
    if (tid) return tag + '[data-testid="' + tid + '"]';
    if (el.id) return tag + "#" + el.id;
    const name = el.getAttribute("name");
    if (name) return tag + '[name="' + name + '"]';
    const aria = el.getAttribute("aria-label");
    if (aria) return tag + '[aria-label="' + aria.slice(0, 32) + '"]';
    const text = (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 36);
    if (text) return tag + ' "' + text + '"';
    const src = el.getAttribute("src");
    if (src) return tag + '[src="' + src.slice(0, 48) + '"]';
    const href = el.getAttribute("href");
    if (href) return tag + '[href="' + href.slice(0, 48) + '"]';
    return tag;
  };

  const makeHint = (el) => ({
    tag: el.tagName.toLowerCase(),
    selector: describeEl(el),
    id: el.id || undefined,
    testId: el.getAttribute("data-testid") || undefined,
    name: el.getAttribute("name") || undefined,
    href: el.getAttribute("href") || undefined,
    src: el.getAttribute("src") || undefined,
    ariaLabel: el.getAttribute("aria-label") || undefined,
    text: (el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 60) || undefined,
    className: typeof el.className === "string" && el.className ? el.className : undefined,
  });

  const isSrOnly = (el, st) => {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 && r.height <= 2 && (st.overflow === "hidden" || st.clip !== "auto" || st.clipPath !== "none")) {
      return true;
    }
    if (st.clip === "rect(0px, 0px, 0px, 0px)" || st.clipPath === "inset(50%)") return true;
    return false;
  };

  const isVisible = (el) => {
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    if (isSrOnly(el, st)) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    return true;
  };

  const isInScrollableX = (el) => {
    let cur = el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const st = getComputedStyle(cur);
      if (st.overflowX === "auto" || st.overflowX === "scroll") return true;
      cur = cur.parentElement;
    }
    return false;
  };

  const isClippedByHiddenAncestor = (el) => {
    const r = el.getBoundingClientRect();
    let cur = el.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const st = getComputedStyle(cur);
      if (st.overflow === "hidden" || st.overflow === "clip") {
        const cr = cur.getBoundingClientRect();
        if (r.right <= cr.left || r.left >= cr.right || r.bottom <= cr.top || r.top >= cr.bottom) {
          return true;
        }
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const getAccessibleName = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria && aria.trim()) return aria.trim();
    const labelledBy = el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const txt = labelledBy.split(/\\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ").trim();
      if (txt) return txt;
    }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button" || el.type === "reset")) {
        if (el.value && el.value.trim()) return el.value.trim();
      }
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl && lbl.textContent && lbl.textContent.trim()) return lbl.textContent.trim();
      }
      const wrapping = el.closest("label");
      if (wrapping) {
        const clone = wrapping.cloneNode(true);
        clone.querySelectorAll("input, textarea, select").forEach((n) => n.remove());
        const txt = (clone.textContent || "").trim();
        if (txt) return txt;
      }
      const title = el.getAttribute("title");
      if (title && title.trim()) return title.trim();
      return "";
    }
    const text = (el.textContent || "").trim();
    if (text) return text;
    const imgAlt = el.querySelector("img[alt]");
    if (imgAlt && (imgAlt.getAttribute("alt") || "").trim()) return imgAlt.getAttribute("alt").trim();
    const svgLabel = el.querySelector("svg[aria-label], svg title");
    if (svgLabel) {
      const t = svgLabel.getAttribute("aria-label") || svgLabel.textContent || "";
      if (t.trim()) return t.trim();
    }
    const title = el.getAttribute("title");
    if (title && title.trim()) return title.trim();
    return "";
  };

  // --- Color & WCAG 2.1 contrast helpers ---
  const parseRgba = (str) => {
    if (!str || str === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
    const m = /^rgba?\\(\\s*([\\d.]+)[,\\s]+([\\d.]+)[,\\s]+([\\d.]+)(?:\\s*[,/]\\s*([\\d.]+))?\\s*\\)$/i.exec(str.trim());
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] !== undefined ? Number(m[4]) : 1,
    };
  };

  const compositeOver = (fg, bg) => {
    const a = fg.a + bg.a * (1 - fg.a);
    if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
      g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
      b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
      a,
    };
  };

  const toHex = (c) =>
    "#" +
    [c.r, c.g, c.b]
      .map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0"))
      .join("");

  const relLum = (c) => {
    const lin = [c.r, c.g, c.b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  };

  const contrastRatio = (c1, c2) => {
    const l1 = relLum(c1);
    const l2 = relLum(c2);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  };

  const effectiveBackground = (el) => {
    const layers = [];
    let cur = el;
    while (cur && cur instanceof Element) {
      const st = getComputedStyle(cur);
      if (st.backgroundImage && st.backgroundImage !== "none") {
        return null; // Cannot compute solid contrast reliably over gradients/images.
      }
      const bg = parseRgba(st.backgroundColor);
      if (bg && bg.a > 0) {
        layers.push(bg);
        if (bg.a >= 0.99) break;
      }
      cur = cur.parentElement;
    }
    const rootScheme = (getComputedStyle(document.documentElement).colorScheme || "normal").toLowerCase();
    const canvasIsDark = Boolean(opts.dark && rootScheme.includes("dark"));
    const base = canvasIsDark ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
    let acc = base;
    for (let i = layers.length - 1; i >= 0; i--) {
      acc = compositeOver(layers[i], acc);
    }
    return acc;
  };

  const allElements = [...document.querySelectorAll("body *")];

  // 1. CUTOFF: viewport horizontal overflow & clipped overflow:hidden containers
  if (opts.checkLayout) {
    const targetVw = Number(opts.viewportWidth || vw);
    const docOverflowX = Math.max(document.documentElement.scrollWidth - targetVw, vw - targetVw);
    if (docOverflowX > 2) {
      let offender = null;
      let worst = 0;
      for (const el of allElements) {
        if (!isVisible(el) || isInScrollableX(el)) continue;
        const r = el.getBoundingClientRect();
        const spill = isRtl ? Math.max(0, -r.left) : Math.max(0, r.right - targetVw);
        if (spill > worst + 0.5) {
          worst = spill;
          offender = el;
        }
      }
      const targetEl = offender || document.body;
      findings.push({
        rule: "cutoff",
        severity: "error",
        element: describeEl(targetEl),
        hint: makeHint(targetEl),
        message: "Content overflows viewport width by " + Math.round(Math.max(docOverflowX, worst)) + " px at " + targetVw + " px width.",
        fix: "Constrain element width with max-width: 100%, flex-wrap: wrap, or overflow-wrap: anywhere.",
      });
    }

    const reportedClipped = new Set();
    for (const el of allElements) {
      if (!isVisible(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || tag === "img" || tag === "svg" || tag === "picture" || tag === "video" || tag === "canvas") {
        continue;
      }
      const st = getComputedStyle(el);
      const hiddenX = st.overflowX === "hidden" || st.overflowX === "clip";
      const hiddenY = st.overflowY === "hidden" || st.overflowY === "clip";
      if (!hiddenX && !hiddenY) continue;
      const clippedX = hiddenX && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 4;
      const clippedY = hiddenY && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 4;
      if (!clippedX && !clippedY) continue;
      // Intentional single-line ellipsis with title/aria-label is allowed when not clipped vertically.
      if (clippedX && !clippedY && st.textOverflow === "ellipsis" && (el.getAttribute("title") || el.getAttribute("aria-label"))) {
        continue;
      }

      // Only flag if element actually has visible text/controls inside it.
      const hasContent = (el.textContent || "").trim().length > 0;
      if (!hasContent) continue;
      // Avoid flagging an outer wrapper if an inner child is already clipped.
      if (el.parentElement && reportedClipped.has(el.parentElement)) continue;
      reportedClipped.add(el);

      const details = [];
      if (clippedX) details.push("horizontally (" + el.scrollWidth + "px in " + el.clientWidth + "px)");
      if (clippedY) details.push("vertically (" + el.scrollHeight + "px in " + el.clientHeight + "px)");
      findings.push({
        rule: "cutoff",
        severity: "error",
        element: describeEl(el),
        hint: makeHint(el),
        message: "Element content is cut off " + details.join(" and ") + ".",
        fix: "Remove fixed width/height or overflow: hidden, allow text wrapping, or use overflow: auto.",
      });
    }
  }

  // 2. OVERLAP: unintended intersection of visible interactive controls or text blocks
  if (opts.checkLayout) {
    const hasDirectText = (el) => {
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0) return true;
      }
      return false;
    };
    const isInteractiveTag = (el) => {
      const tag = el.tagName.toLowerCase();
      if (tag === "button" || tag === "input" || tag === "select" || tag === "textarea" || (tag === "a" && el.hasAttribute("href"))) return true;
      const role = el.getAttribute("role");
      return role === "button" || role === "link" || role === "tab" || role === "switch";
    };
    const isBlockText = (el) => {
      const tag = el.tagName.toLowerCase();
      return (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "p" || tag === "label") && hasDirectText(el);
    };

    const modal = document.querySelector("dialog[open], [role='dialog'][aria-modal='true'], [role='alertdialog']");
    const items = [];
    for (const el of allElements) {
      if (!isVisible(el) || isClippedByHiddenAncestor(el)) continue;
      if (modal && !modal.contains(el)) continue;
      const st = getComputedStyle(el);
      if (st.pointerEvents === "none") continue;
      if (!isInteractiveTag(el) && !isBlockText(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      items.push({ el, r, interactive: isInteractiveTag(el) });
    }

    const reportedPairs = new Set();
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (ox < 4 || oy < 4) continue;
        const interArea = ox * oy;
        const minArea = Math.min(a.r.width * a.r.height, b.r.width * b.r.height);
        if (interArea / minArea < 0.1) continue;
        const key = describeEl(a.el) + "::" + describeEl(b.el);
        if (reportedPairs.has(key)) continue;
        reportedPairs.add(key);
        findings.push({
          rule: "overlap",
          severity: "error",
          element: describeEl(a.el) + " & " + describeEl(b.el),
          hint: makeHint(a.el),
          message: "Elements overlap by " + Math.round(ox) + "x" + Math.round(oy) + " px at " + vw + " px width.",
          fix: "Adjust layout spacing, flex/grid wrapping, or positioning so sibling elements do not collide.",
        });
      }
    }
  }

  // 3. UNNAMED: interactive controls, form fields, and non-decorative images without accessible names
  if (opts.checkA11y) {
    for (const el of allElements) {
      if (!isVisible(el)) continue;
      if (el.getAttribute("aria-hidden") === "true" || el.closest("[aria-hidden='true']")) continue;
      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");

      if (tag === "img") {
        if (!el.hasAttribute("alt") && role !== "presentation" && role !== "none") {
          findings.push({
            rule: "unnamed",
            severity: "error",
            element: describeEl(el),
            hint: makeHint(el),
            message: "Image is missing an alt attribute.",
            fix: 'Add descriptive alt="…" text, or alt="" if the image is purely decorative.',
          });
        }
        continue;
      }

      if (tag === "input" || tag === "textarea" || tag === "select") {
        if (el instanceof HTMLInputElement && el.type === "hidden") continue;
        if (!getAccessibleName(el)) {
          findings.push({
            rule: "unnamed",
            severity: "error",
            element: describeEl(el),
            hint: makeHint(el),
            message: "Form control has no accessible label.",
            fix: 'Associate a <label htmlFor="…">, wrap the control in <label>, or add aria-label="…".',
          });
        }
        continue;
      }

      const isAction =
        tag === "button" ||
        (tag === "a" && el.hasAttribute("href")) ||
        role === "button" ||
        role === "link" ||
        role === "tab" ||
        role === "switch" ||
        role === "menuitem";
      if (isAction && !getAccessibleName(el)) {
        findings.push({
          rule: "unnamed",
          severity: "error",
          element: describeEl(el),
          hint: makeHint(el),
          message: "Interactive control has no accessible name.",
          fix: 'Add visible text content or an aria-label="…" attribute.',
        });
      }
    }
  }

  // 4. KEYBOARD: interactive controls unreachable by Tab
  if (opts.checkA11y) {
    const nativeFocusable = new Set(["a", "button", "input", "select", "textarea", "summary"]);
    const rovingRoles = new Set(["tab", "menuitem", "option", "radio", "treeitem", "gridcell"]);

    const hasReactClickHandler = (el) => {
      for (const k of Object.keys(el)) {
        if (k.startsWith("__reactProps$")) {
          const props = el[k];
          if (props && typeof props.onClick === "function") return true;
        }
      }
      return false;
    };

    for (const el of allElements) {
      if (!isVisible(el)) continue;
      if (el.getAttribute("aria-hidden") === "true" || el.closest("[aria-hidden='true']")) continue;
      if (("disabled" in el && el.disabled) || el.getAttribute("aria-disabled") === "true") continue;

      const tag = el.tagName.toLowerCase();
      const role = el.getAttribute("role");
      const tabIndexAttr = el.getAttribute("tabindex");
      const isNative =
        (tag === "a" && el.hasAttribute("href")) ||
        (nativeFocusable.has(tag) && tag !== "a");

      if (isNative) {
        if (tabIndexAttr !== null && Number(tabIndexAttr) < 0) {
          // Skip roving-tabindex widgets if a sibling is focusable.
          if (role && rovingRoles.has(role)) continue;
          findings.push({
            rule: "keyboard",
            severity: "error",
            element: describeEl(el),
            hint: makeHint(el),
            message: "Interactive " + tag + " is removed from Tab order via tabindex=" + tabIndexAttr + ".",
            fix: "Remove negative tabIndex so keyboard users can reach this control with Tab.",
          });
        }
        continue;
      }

      const isInteractiveRole =
        role === "button" ||
        role === "link" ||
        role === "checkbox" ||
        role === "switch" ||
        role === "menuitem" ||
        role === "tab";
      const hasInlineClick = el.hasAttribute("onclick") || hasReactClickHandler(el);

      if ((isInteractiveRole || hasInlineClick) && tag !== "label" && tag !== "form") {
        // Skip container wrappers that already contain a native focusable control.
        if (!isInteractiveRole && el.querySelector("a[href], button, input, select, textarea")) {
          continue;
        }
        if (role && rovingRoles.has(role) && tabIndexAttr === "-1") {
          continue;
        }
        const focusable = tabIndexAttr !== null && Number(tabIndexAttr) >= 0;
        if (!focusable) {
          findings.push({
            rule: "keyboard",
            severity: "error",
            element: describeEl(el),
            hint: makeHint(el),
            message: "Clickable <" + tag + "> element is not reachable by keyboard.",
            fix: "Replace with a native <button> or <a href>, or add tabIndex={0} with Enter/Space keyboard handlers.",
          });
        }
      }
    }
  }

  // 5. CONTRAST: WCAG AA ratio on visible text against actual composited background
  if (opts.checkContrast) {
    for (const el of allElements) {
      if (!isVisible(el)) continue;
      if (("disabled" in el && el.disabled) || el.getAttribute("aria-disabled") === "true") continue;
      let directText = "";
      for (const n of el.childNodes) {
        if (n.nodeType === 3 && n.textContent) directText += n.textContent;
      }
      if (directText.trim().length === 0) continue;

      const st = getComputedStyle(el);
      const fgRaw = parseRgba(st.color);
      if (!fgRaw) continue;
      const bg = effectiveBackground(el);
      if (!bg) continue;
      const fg = fgRaw.a < 0.99 ? compositeOver(fgRaw, bg) : fgRaw;
      const ratio = contrastRatio(fg, bg);

      const fontSize = parseFloat(st.fontSize) || 16;
      const fontWeight = parseInt(st.fontWeight, 10) || 400;
      const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
      const required = isLarge ? 3.0 : 4.5;
      const threshold = required - 0.05;

      if (ratio < threshold) {
        findings.push({
          rule: "contrast",
          severity: "error",
          element: describeEl(el),
          hint: makeHint(el),
          message:
            "Text contrast ratio is " +
            ratio.toFixed(2) +
            ":1 (" +
            toHex(fg) +
            " on " +
            toHex(bg) +
            "), below WCAG AA " +
            required.toFixed(1) +
            ":1.",
          fix: "Increase luminance difference between text color and background to at least " + required.toFixed(1) + ":1.",
        });
      }
    }
  }

  // 6. BROKEN: broken images
  if (opts.checkBroken) {
    for (const img of document.querySelectorAll("img")) {
      const st = getComputedStyle(img);
      if (st.display === "none" || st.visibility === "hidden") continue;
      if (img.getAttribute("src") && img.complete && img.naturalWidth === 0) {
        findings.push({
          rule: "broken",
          severity: "error",
          element: describeEl(img),
          hint: makeHint(img),
          message: 'Image failed to load (src="' + img.getAttribute("src") + '").',
          fix: "Fix the image path or ensure the file exists in public/.",
        });
      }
    }
  }

  const clsInfo = window.__WELT_CLS__ || { score: 0, source: null, initialRects: [], initialScrollY: 0, hadInput: false };
  let clsScore = clsInfo.score || 0;
  let clsSource = clsInfo.source || undefined;
  let maxShiftPx = 0;
  if (!clsInfo.hadInput && Math.abs(window.scrollY - (clsInfo.initialScrollY || 0)) < 2 && Array.isArray(clsInfo.initialRects)) {
    let minX = vw;
    let minY = vh;
    let maxX = 0;
    let maxY = 0;
    let bestEl = null;
    for (const item of clsInfo.initialRects) {
      if (!item.el || !item.el.isConnected) continue;
      const now = item.el.getBoundingClientRect();
      const dy = Math.abs(now.top - item.top);
      const dx = Math.abs(now.left - item.left);
      const move = Math.max(dy, dx);
      if (move >= 16) {
        if (move > maxShiftPx) {
          maxShiftPx = move;
          bestEl = item.el;
        }
        minX = Math.min(minX, Math.max(0, Math.min(item.left, now.left)));
        minY = Math.min(minY, Math.max(0, Math.min(item.top, now.top)));
        maxX = Math.max(maxX, Math.min(vw, Math.max(item.left + item.width, now.left + now.width)));
        maxY = Math.max(maxY, Math.min(vh, Math.max(item.top + item.height, now.top + now.height)));
      }
    }
    if (maxShiftPx >= 16 && maxX > minX && maxY > minY) {
      const impactFrac = ((maxX - minX) * (maxY - minY)) / Math.max(1, vw * vh);
      const distFrac = Math.min(1, maxShiftPx / Math.max(1, Math.max(vw, vh)));
      const est = impactFrac * distFrac;
      if (est > clsScore) clsScore = est;
      if (!clsSource && bestEl) clsSource = makeHint(bestEl);
    }
  }
  const bodyText = (document.body?.innerText || document.body?.textContent || "").trim();
  const hasFaviconLink = document.querySelector('link[rel~="icon"]') !== null;

  return {
    cls: Number(clsScore.toFixed(4)),
    maxShiftPx: Math.round(maxShiftPx),
    clsElement: clsSource,
    bodyTextLength: bodyText.length,
    hasFaviconLink,
    findings,
  };
}`;
