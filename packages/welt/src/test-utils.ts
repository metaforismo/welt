/**
 * Unified zero-dependency testing harness for Welt web apps (`welt/test`).
 * Provides `screen.tap`, `screen.type`, `screen.see`, controllable `clock`,
 * controllable `network`, and controllable `permissions`.
 */

export type PermissionState = "granted" | "denied" | "prompt";

export interface ControlledClock {
  now(): number;
  set(epochMs: number): void;
  advance(deltaMs: number): void;
  restore(): void;
}

export interface NetworkIntercept {
  readonly matcher: string | RegExp | ((url: string, init?: RequestInit) => boolean);
  readonly responder: (request: Request) => Promise<Response> | Response;
}

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
}

export interface ControlledNetwork {
  intercept(
    matcher: NetworkIntercept["matcher"],
    responder: NetworkIntercept["responder"],
  ): void;
  clear(): void;
  readonly requests: readonly RecordedRequest[];
  restore(): void;
}

export interface ControlledPermissions {
  grant(name: string): void;
  deny(name: string): void;
  reset(name?: string): void;
  status(name: string): PermissionState;
}

export interface TestScreen {
  visit(path: string, init?: { readonly headers?: Record<string, string> }): Promise<void>;
  see(expected: string | RegExp): void;
  dontSee(unexpected: string | RegExp): void;
  type(fieldName: string, value: string): void;
  tap(label: string): Promise<void>;
  html(): string;
  text(): string;
  url(): string;
  status(): number;
  headers(): Headers;
  cookies(): Readonly<Record<string, string>>;
}

export interface WeltTestSession {
  readonly screen: TestScreen;
  readonly clock: ControlledClock;
  readonly network: ControlledNetwork;
  readonly permissions: ControlledPermissions;
  fetch(path: string, init?: RequestInit): Promise<Response>;
  close(): void;
}

interface ParsedForm {
  readonly action: string;
  readonly method: string;
  readonly inputs: Array<{ readonly name: string; readonly value: string; readonly type: string }>;
  readonly buttons: Array<{ readonly label: string; readonly name?: string; readonly value?: string; readonly type: string }>;
}

interface ParsedLink {
  readonly href: string;
  readonly label: string;
}

function decodeEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function stripTags(html: string): string {
  return decodeEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    const k = m[1]!.toLowerCase();
    attrs[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return attrs;
}

function parseLinks(html: string): ParsedLink[] {
  const out: ParsedLink[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const attrs = parseAttrs(m[1] ?? "");
    if (!attrs.href) continue;
    out.push({
      href: attrs.href,
      label: stripTags(m[2] ?? ""),
    });
  }
  return out;
}

function parseForms(html: string): ParsedForm[] {
  const forms: ParsedForm[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m: RegExpExecArray | null;
  while ((m = formRe.exec(html)) !== null) {
    const formAttrs = parseAttrs(m[1] ?? "");
    const inner = m[2] ?? "";
    const inputs: Array<{ readonly name: string; readonly value: string; readonly type: string }> = [];
    const buttons: Array<{ readonly label: string; readonly name?: string; readonly value?: string; readonly type: string }> = [];

    const inputRe = /<input\b([^>]*)\/?>/gi;
    let im: RegExpExecArray | null;
    while ((im = inputRe.exec(inner)) !== null) {
      const a = parseAttrs(im[1] ?? "");
      const type = (a.type ?? "text").toLowerCase();
      if (type === "submit") {
        buttons.push({ label: a.value ?? "Submit", name: a.name, value: a.value, type: "submit" });
      } else if (a.name) {
        inputs.push({ name: a.name, value: a.value ?? "", type });
      }
    }

    const taRe = /<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = taRe.exec(inner)) !== null) {
      const a = parseAttrs(tm[1] ?? "");
      if (a.name) {
        inputs.push({ name: a.name, value: decodeEntities(tm[2] ?? ""), type: "textarea" });
      }
    }

    const btnRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    let bm: RegExpExecArray | null;
    while ((bm = btnRe.exec(inner)) !== null) {
      const a = parseAttrs(bm[1] ?? "");
      buttons.push({
        label: stripTags(bm[2] ?? ""),
        name: a.name,
        value: a.value,
        type: (a.type ?? "submit").toLowerCase(),
      });
    }

    forms.push({
      action: formAttrs.action ?? "",
      method: (formAttrs.method ?? "get").toUpperCase(),
      inputs,
      buttons,
    });
  }
  return forms;
}

export function createClock(initialMs = Date.now()): ControlledClock {
  const realNow = Date.now;
  let current = initialMs;
  Date.now = () => current;
  return {
    now: () => current,
    set(epochMs: number) {
      current = epochMs;
    },
    advance(deltaMs: number) {
      current += deltaMs;
    },
    restore() {
      Date.now = realNow;
    },
  };
}

export function createNetworkController(): ControlledNetwork {
  const realFetch = globalThis.fetch;
  const rules: NetworkIntercept[] = [];
  const recorded: RecordedRequest[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(input, init);
    recorded.push({ url: req.url, method: req.method });
    for (let i = rules.length - 1; i >= 0; i--) {
      const rule = rules[i]!;
      const matched =
        typeof rule.matcher === "string"
          ? req.url.includes(rule.matcher)
          : rule.matcher instanceof RegExp
            ? rule.matcher.test(req.url)
            : rule.matcher(req.url, init);
      if (matched) {
        return rule.responder(req);
      }
    }
    return realFetch(input, init);
  }) as typeof fetch;

  return {
    intercept(matcher, responder) {
      rules.push({ matcher, responder });
    },
    clear() {
      rules.length = 0;
      recorded.length = 0;
    },
    get requests() {
      return recorded;
    },
    restore() {
      globalThis.fetch = realFetch;
    },
  };
}

export function createPermissionsController(): ControlledPermissions {
  const map = new Map<string, PermissionState>();
  return {
    grant(name: string) {
      map.set(name, "granted");
    },
    deny(name: string) {
      map.set(name, "denied");
    },
    reset(name?: string) {
      if (name) map.delete(name);
      else map.clear();
    },
    status(name: string): PermissionState {
      return map.get(name) ?? "prompt";
    },
  };
}

export interface CreateAppTestOptions {
  readonly handler: (request: Request) => Promise<Response>;
  readonly origin?: string;
  readonly initialTimeMs?: number;
}

/**
 * Drives a Welt fetch handler with `screen.tap`, `screen.type`, `screen.see`,
 * a cookie jar, controllable clock, controllable network, and controllable permissions.
 */
export function createAppTest(options: CreateAppTestOptions): WeltTestSession {
  const origin = (options.origin ?? "http://localhost:3000").replace(/\/+$/, "");
  const cookieJar = new Map<string, string>();
  const typedValues = new Map<string, string>();
  const clock = createClock(options.initialTimeMs ?? Date.now());
  const network = createNetworkController();
  const permissions = createPermissionsController();

  let currentUrl = `${origin}/`;
  let currentHtml = "";
  let currentStatus = 0;
  let currentHeaders = new Headers();

  function buildCookieHeader(): string | null {
    if (cookieJar.size === 0) return null;
    return [...cookieJar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  function storeCookies(headers: Headers): void {
    const list = typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];
    for (const raw of list) {
      const first = raw.split(";")[0]?.trim() ?? "";
      const eq = first.indexOf("=");
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const val = first.slice(eq + 1).trim();
      if (/max-age\s*=\s*0/i.test(raw) || val === "") {
        cookieJar.delete(name);
      } else {
        cookieJar.set(name, val);
      }
    }
  }

  async function sendRequest(pathOrUrl: string, init: RequestInit = {}): Promise<Response> {
    const targetUrl = pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")
      ? pathOrUrl
      : `${origin}${pathOrUrl.startsWith("/") ? pathOrUrl : "/" + pathOrUrl}`;
    const headers = new Headers(init.headers);
    const cookieHeader = buildCookieHeader();
    if (cookieHeader && !headers.has("cookie")) {
      headers.set("cookie", cookieHeader);
    }
    const method = (init.method ?? "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD" && !headers.has("origin")) {
      headers.set("origin", origin);
    }
    const res = await options.handler(new Request(targetUrl, { ...init, method, headers }));
    storeCookies(res.headers);
    return res;
  }

  async function followAndRender(pathOrUrl: string, init: RequestInit = {}): Promise<void> {
    let target = pathOrUrl;
    let reqInit = init;
    for (let hops = 0; hops < 8; hops++) {
      const res = await sendRequest(target, reqInit);
      currentStatus = res.status;
      currentHeaders = res.headers;
      currentUrl = target.startsWith("http")
        ? target
        : `${origin}${target.startsWith("/") ? target : "/" + target}`;
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        target = loc;
        reqInit = { method: "GET" };
        continue;
      }
      currentHtml = await res.text();
      typedValues.clear();
      return;
    }
  }

  const screen: TestScreen = {
    async visit(path, init) {
      await followAndRender(path, { method: "GET", headers: init?.headers });
    },

    see(expected) {
      const plain = stripTags(currentHtml);
      const matched =
        typeof expected === "string" ? plain.includes(expected) : expected.test(plain);
      if (!matched) {
        throw new Error(
          `Expected to see ${String(expected)} on ${currentUrl} (status ${currentStatus}), got: "${plain.slice(0, 300)}"`,
        );
      }
    },

    dontSee(unexpected) {
      const plain = stripTags(currentHtml);
      const matched =
        typeof unexpected === "string" ? plain.includes(unexpected) : unexpected.test(plain);
      if (matched) {
        throw new Error(
          `Expected NOT to see ${String(unexpected)} on ${currentUrl}, but it was found.`,
        );
      }
    },

    type(fieldName, value) {
      typedValues.set(fieldName, value);
    },

    async tap(label) {
      // 1. Try matching a form submit button first.
      const forms = parseForms(currentHtml);
      for (const form of forms) {
        const btn = form.buttons.find(
          (b) => b.type !== "button" && (b.label === label || b.label.includes(label)),
        );
        if (!btn) continue;

        const targetAction = form.action || new URL(currentUrl).pathname + new URL(currentUrl).search;
        const sp = new URLSearchParams();
        for (const inp of form.inputs) {
          const val = typedValues.has(inp.name) ? typedValues.get(inp.name)! : inp.value;
          sp.append(inp.name, val);
        }
        // Also append any typed fields not present as static defaults.
        for (const [k, v] of typedValues.entries()) {
          if (!form.inputs.some((i) => i.name === k)) {
            sp.append(k, v);
          }
        }
        if (btn.name) {
          sp.append(btn.name, btn.value ?? "");
        }

        if (form.method === "GET") {
          const base = targetAction.split("?")[0] ?? "/";
          const qs = sp.toString();
          await followAndRender(qs ? `${base}?${qs}` : base, { method: "GET" });
        } else {
          await followAndRender(targetAction, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: sp.toString(),
          });
        }
        return;
      }

      // 2. Try matching a link.
      const links = parseLinks(currentHtml);
      const link = links.find((l) => l.label === label || l.label.includes(label));
      if (link) {
        await followAndRender(link.href, { method: "GET" });
        return;
      }

      throw new Error(`screen.tap("${label}") could not find a matching button or link on ${currentUrl}.`);
    },

    html: () => currentHtml,
    text: () => stripTags(currentHtml),
    url: () => currentUrl,
    status: () => currentStatus,
    headers: () => currentHeaders,
    cookies: () => Object.fromEntries(cookieJar.entries()),
  };

  return {
    screen,
    clock,
    network,
    permissions,
    fetch: sendRequest,
    close() {
      clock.restore();
      network.restore();
    },
  };
}
