import React from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { createMatcher } from "../router/core/matcher.js";
import { parseSafeSearchParams, safeRecord } from "../router/core/safety.js";
import { isStandardSchema, validateWithSchema } from "../router/core/schema.js";
import type { RouteMatch, RouteTree, StandardSchemaV1 } from "../router/core/types.js";
import { WeltApp, type RouteModule, type WeltClientPayload } from "../runtime/app.js";
import { isDeferredData } from "../runtime/deferred.js";
import {
  escapeHtml,
  escapeJsonForScript,
  renderHtmlAttributes,
  renderMetaHtml,
  resolveMetaList,
  type MetaExport,
} from "../runtime/meta.js";
import { computeEtag, defaultCache, type RevalidationCache } from "./cache.js";
import {
  Cookies,
  NOT_FOUND_SYMBOL,
  SafeHeaders,
  buildRedirectResponse,
  isWeltNotFound,
  isWeltRedirect,
  type WeltNotFound,
  type WeltRedirect,
} from "./responses.js";
import {
  SecurityError,
  assertSafeRequestPathname,
  buildSecurityHeaders,
  extractRawPathname,
  generateNonce,
  parseBoundedBody,
  readBoundedBody,
  stripPrototypeKeys,
  verifyCsrfOrigin,
} from "./security.js";
import { collectSitemapEntries, generateRobotsTxt, generateSitemapXml } from "./sitemap.js";

/**
 * What is ready is sent where it belongs. React would otherwise hold back a finished part of more than 12 kB
 * and move it into place with a script, so a long page would be empty without JavaScript. Parts that are
 * still waiting for data are streamed later as before.
 */
const IN_ORDER = Number.POSITIVE_INFINITY;

export interface LoaderContext {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly search: Readonly<Record<string, string | readonly string[]>>;
  readonly signal: AbortSignal;
  readonly headers: SafeHeaders;
  readonly cookies: Cookies;
  readonly context: Record<string, unknown>;
  readonly env?: unknown;
  tags(...names: string[]): void;
}

export interface ActionContext extends LoaderContext {
  readonly formData: FormData | null;
  readonly json: unknown;
  readonly fields: Readonly<Record<string, string | readonly string[]>>;
}

type DisallowNotFound<T> = [Extract<Awaited<T>, WeltNotFound>] extends [never]
  ? T & { readonly [NOT_FOUND_SYMBOL]?: never }
  : { readonly __weltError: "Throw notFound() instead of returning it." };

type DefaultRouteReturn =
  | string
  | number
  | boolean
  | null
  | undefined
  | void
  | Response
  | WeltRedirect
  | { readonly [NOT_FOUND_SYMBOL]?: never };

export type LoaderFunction<TData = DefaultRouteReturn> = (
  ctx: LoaderContext,
) =>
  | (TData extends DefaultRouteReturn ? TData : DisallowNotFound<TData>)
  | Promise<TData extends DefaultRouteReturn ? TData : DisallowNotFound<TData>>;

export type ActionFunction<TData = DefaultRouteReturn> = (
  ctx: ActionContext,
) =>
  | (TData extends DefaultRouteReturn ? TData : DisallowNotFound<TData>)
  | Promise<TData extends DefaultRouteReturn ? TData : DisallowNotFound<TData>>;

export interface MiddlewareContext {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly headers: SafeHeaders;
  readonly cookies: Cookies;
  readonly context: Record<string, unknown>;
  readonly env?: unknown;
}

export type MiddlewareReturn = Response | WeltRedirect;

export type MiddlewareFunction = (
  ctx: MiddlewareContext,
  next: () => Promise<Response>,
) => Promise<MiddlewareReturn> | MiddlewareReturn;

export type InferSchemaOutput<T> = T extends {
  readonly "~standard": {
    readonly types: { readonly output: infer Output };
  };
}
  ? Output
  : T extends {
        readonly "~standard": {
          readonly validate: (value: unknown) => infer Res | Promise<infer Res>;
        };
      }
    ? Res extends { readonly value?: infer Output }
      ? Exclude<Output, undefined>
      : unknown
    : T;

export interface ApiContext<TBody = unknown> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Readonly<Record<string, string | undefined>>;
  readonly search: Readonly<Record<string, string | readonly string[]>>;
  readonly body: InferSchemaOutput<TBody>;
  readonly headers: SafeHeaders;
  readonly cookies: Cookies;
  readonly context: Record<string, unknown>;
  readonly env?: unknown;
}

export type ApiHandler<TBody = unknown> = (
  ctx: ApiContext<TBody>,
) => Promise<Response> | Response;

export interface ServerRouteModule extends RouteModule {
  readonly phoneData?: number;
  readonly middleware?: MiddlewareFunction;
  readonly bodySchema?: unknown;
  readonly GET?: ApiHandler;
  readonly POST?: ApiHandler;
  readonly PUT?: ApiHandler;
  readonly PATCH?: ApiHandler;
  readonly DELETE?: ApiHandler;
  readonly HEAD?: ApiHandler;
  readonly OPTIONS?: ApiHandler;
}

export interface RequestHandlerOptions {
  readonly tree: RouteTree;
  readonly loadModule: (routeId: string) => Promise<ServerRouteModule | undefined>;
  readonly clientEntryScripts?: readonly string[];
  readonly clientStyles?: readonly string[];
  readonly devHeadHtml?: string;
  readonly buildId?: string;
  readonly siteUrl?: string;
  readonly dev?: boolean;
  readonly maxBodyBytes?: number;
  readonly bodyTimeoutMs?: number;
  readonly maxUrlLength?: number;
  readonly csrfProtection?: boolean;
  readonly allowedRedirectOrigins?: readonly string[];
  readonly cspDirectives?: Readonly<Record<string, string>>;
  readonly cache?: RevalidationCache;
}

interface DeferredEntry {
  readonly id: string;
  readonly promise: Promise<unknown>;
}

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

function isPromiseLike(v: unknown): v is Promise<unknown> {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as { then?: unknown }).then === "function"
  );
}

function extractDeferredForJson(
  value: unknown,
  prefix: string,
  deferredOut: DeferredEntry[],
): { readonly serverValue: unknown; readonly clientValue: unknown } {
  if (isDeferredData(value)) {
    const serverObj: Record<string, unknown> = {};
    const clientObj: Record<string, unknown> = {};
    let idx = 0;
    for (const [k, v] of Object.entries(value.data)) {
      if (isPromiseLike(v)) {
        const id = `${prefix}:${idx++}:${k}`;
        // Attach noop catch immediately so rejections don't crash the process before streaming.
        v.catch(() => undefined);
        deferredOut.push({ id, promise: v });
        serverObj[k] = v;
        clientObj[k] = { __weltDeferred: id };
      } else {
        serverObj[k] = v;
        clientObj[k] = v;
      }
    }
    return { serverValue: serverObj, clientValue: clientObj };
  }
  return { serverValue: value, clientValue: value };
}

function sanitizeErrorMessage(err: unknown, dev: boolean): string {
  if (err instanceof SecurityError) return err.message;
  if (dev && err instanceof Error) return err.message;
  return "Internal server error.";
}

function isClientProtocolRequest(request: Request, url: URL): boolean {
  return (
    request.headers.get("x-welt-data") === "1" ||
    request.headers.get("x-welt-action") === "1" ||
    url.searchParams.get("_welt_data") === "1"
  );
}

function buildPreloadLinkHeader(
  styles: readonly string[] | undefined,
  scripts: readonly string[] | undefined,
): string | null {
  const hints: string[] = [];
  for (const href of styles ?? []) {
    hints.push(`<${href}>; rel=preload; as=style`);
  }
  for (const src of scripts ?? []) {
    hints.push(`<${src}>; rel=modulepreload`);
  }
  return hints.length > 0 ? hints.join(", ") : null;
}

function mergeSafeHeadersInto(target: Headers, extra: SafeHeaders): void {
  const src = extra.toHeaders();
  const cookies = typeof src.getSetCookie === "function" ? src.getSetCookie() : [];
  src.forEach((v, k) => {
    if (k.toLowerCase() === "set-cookie") return;
    if (!target.has(k)) target.set(k, v);
  });
  for (const c of cookies) {
    target.append("set-cookie", c);
  }
}

export function createRequestHandler(
  options: RequestHandlerOptions,
): (request: Request, env?: unknown) => Promise<Response> {
  const pageMatcher = createMatcher(options.tree.routes, options.tree);
  const apiMatcher = createMatcher(options.tree.apiRoutes, options.tree);
  const dev = options.dev ?? false;
  const buildId = options.buildId ?? (dev ? "dev" : "prod");
  const maxBodyBytes = options.maxBodyBytes ?? 1024 * 1024;
  const bodyTimeoutMs = options.bodyTimeoutMs ?? 10_000;
  const maxUrlLength = options.maxUrlLength ?? 8192;
  const csrfEnabled = options.csrfProtection ?? true;
  const allowedRedirectOrigins = options.allowedRedirectOrigins ?? [];
  const siteUrl = options.siteUrl ?? "http://localhost:3000";
  const cache = options.cache ?? defaultCache;

  function makeRedirectEnvelopeOrResponse(
    redir: WeltRedirect,
    request: Request,
    url: URL,
    extraHeaders?: Headers,
  ): Response {
    const built = buildRedirectResponse(redir, url, allowedRedirectOrigins, extraHeaders);
    if (isClientProtocolRequest(request, url)) {
      const headers = new Headers();
      if (extraHeaders) {
        const sc =
          typeof extraHeaders.getSetCookie === "function" ? extraHeaders.getSetCookie() : [];
        for (const c of sc) headers.append("set-cookie", c);
      }
      const redirCookies =
        typeof built.headers.getSetCookie === "function" ? built.headers.getSetCookie() : [];
      for (const c of redirCookies) {
        if (!headers.getSetCookie?.().includes(c)) headers.append("set-cookie", c);
      }
      headers.set("content-type", "application/json; charset=utf-8");
      headers.set("x-welt-build-id", buildId);
      headers.set("x-content-type-options", "nosniff");
      return new Response(JSON.stringify({ __weltRedirect: built.headers.get("location")! }), {
        status: 200,
        headers,
      });
    }
    return built;
  }

  async function runMiddlewareChain(
    match: RouteMatch,
    request: Request,
    url: URL,
    context: Record<string, unknown>,
    env: unknown,
    mwHeaders: SafeHeaders,
    terminal: () => Promise<Response>,
  ): Promise<Response> {
    const fns: MiddlewareFunction[] = [];
    for (const mw of match.middlewares) {
      const mod = await options.loadModule(mw.id);
      const fn =
        typeof mod?.middleware === "function"
          ? mod.middleware
          : typeof mod?.default === "function"
            ? (mod.default as unknown as MiddlewareFunction)
            : null;
      if (fn) fns.push(fn);
    }

    const cookies = new Cookies(request.headers.get("cookie"), mwHeaders);

    let index = -1;
    const dispatch = async (i: number): Promise<Response> => {
      if (i <= index) {
        throw new Error("Middleware called next() more than once.");
      }
      index = i;
      if (i === fns.length) return terminal();
      const fn = fns[i]!;
      const result = await fn(
        { request, url, params: match.params, headers: mwHeaders, cookies, context, env },
        () => dispatch(i + 1),
      );
      if (isWeltRedirect(result)) {
        return makeRedirectEnvelopeOrResponse(result, request, url, mwHeaders.toHeaders());
      }
      if (isWeltNotFound(result)) {
        return renderNotFoundDocument(request, url, match, options, buildId, dev);
      }
      return result;
    };

    const res = await dispatch(0);
    // Attach any middleware-set headers/cookies that weren't already applied.
    const pendingHeaders = mwHeaders.toHeaders();
    let hasPending = false;
    pendingHeaders.forEach(() => {
      hasPending = true;
    });
    if (!hasPending) return res;

    const finalHeaders = new Headers(res.headers);
    const existingSetCookies = new Set(
      typeof finalHeaders.getSetCookie === "function" ? finalHeaders.getSetCookie() : [],
    );
    pendingHeaders.forEach((v, k) => {
      if (k.toLowerCase() === "set-cookie") return;
      if (!finalHeaders.has(k)) finalHeaders.set(k, v);
    });
    const mwSetCookies =
      typeof pendingHeaders.getSetCookie === "function" ? pendingHeaders.getSetCookie() : [];
    for (const sc of mwSetCookies) {
      if (!existingSetCookies.has(sc)) finalHeaders.append("set-cookie", sc);
    }
    // Never mark a response carrying Set-Cookie as publicly cacheable.
    if (mwSetCookies.length > 0 && (finalHeaders.get("cache-control") ?? "").includes("public")) {
      finalHeaders.set("cache-control", "private, no-store");
    }
    return new Response(res.body, { status: res.status, headers: finalHeaders });
  }

  async function handleApiRoute(
    match: RouteMatch,
    request: Request,
    url: URL,
    context: Record<string, unknown>,
    env: unknown,
  ): Promise<Response> {
    const mod = await options.loadModule(match.route.id);
    if (!mod) return new Response("Not found", { status: 404 });

    const method = request.method.toUpperCase();
    const allowed: string[] = [];
    for (const m of HTTP_METHODS) {
      if (typeof mod[m] === "function") allowed.push(m);
    }
    if (allowed.includes("GET") && !allowed.includes("HEAD")) {
      allowed.push("HEAD");
    }

    let handler: ApiHandler | undefined = (mod as Record<string, unknown>)[method] as
      | ApiHandler
      | undefined;
    let stripBody = false;
    if (!handler && method === "HEAD" && typeof mod.GET === "function") {
      handler = mod.GET;
      stripBody = true;
    }

    if (!handler) {
      return new Response("Method not allowed", {
        status: 405,
        headers: { allow: allowed.join(", "), "x-content-type-options": "nosniff" },
      });
    }

    // Block cross-site state-changing browser requests to API routes when CSRF protection is active.
    if (csrfEnabled && method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      verifyCsrfOrigin(request, { requireOriginOnCookies: false });
    }

    const outHeaders = new SafeHeaders();
    const cookies = new Cookies(request.headers.get("cookie"), outHeaders);

    let params: Readonly<Record<string, string | undefined>> = match.params;
    if (isStandardSchema(mod.paramsSchema)) {
      const checked = await validateWithSchema(
        mod.paramsSchema as StandardSchemaV1,
        match.params,
      );
      if (!checked.ok) {
        return new Response(
          JSON.stringify({ error: "Invalid parameters", issues: checked.issues }),
          {
            status: 400,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "x-content-type-options": "nosniff",
            },
          },
        );
      }
      params = checked.value as Readonly<Record<string, string | undefined>>;
    }

    let search: Readonly<Record<string, string | readonly string[]>> = parseSafeSearchParams(
      url.search,
    );
    if (isStandardSchema(mod.searchSchema)) {
      const checked = await validateWithSchema(mod.searchSchema as StandardSchemaV1, search);
      if (!checked.ok) {
        return new Response(
          JSON.stringify({ error: "Invalid query parameters", issues: checked.issues }),
          {
            status: 400,
            headers: {
              "content-type": "application/json; charset=utf-8",
              "x-content-type-options": "nosniff",
            },
          },
        );
      }
      search = checked.value as Readonly<Record<string, string | readonly string[]>>;
    }

    // Enforce bounded body size & slow-body timeout on all state-changing API requests.
    let boundedRequest = request;
    let validatedBody: unknown = undefined;
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const rawBytes = await readBoundedBody(request, maxBodyBytes, bodyTimeoutMs);
      const reqHeaders = new Headers(request.headers);
      boundedRequest = new Request(request.url, {
        method,
        headers: reqHeaders,
        body: rawBytes.byteLength > 0 ? new Blob([rawBytes as BlobPart]) : null,
      });

      if (isStandardSchema(mod.bodySchema)) {
        const ct = (request.headers.get("content-type") ?? "").toLowerCase();
        if (!ct.includes("application/json")) {
          throw new SecurityError(
            "WELT_ERR_UNSUPPORTED_MEDIA_TYPE",
            415,
            "Expected Content-Type: application/json for schema-validated API route.",
          );
        }
        const text = new TextDecoder().decode(rawBytes);
        let rawJson: unknown;
        try {
          rawJson = text.trim() ? JSON.parse(text) : null;
        } catch {
          throw new SecurityError("WELT_ERR_BAD_JSON", 400, "Malformed JSON request body.");
        }
        const cleanJson = stripPrototypeKeys(rawJson);
        const checked = await validateWithSchema(mod.bodySchema as StandardSchemaV1, cleanJson);
        if (!checked.ok) {
          return new Response(
            JSON.stringify({ error: "Invalid request body", issues: checked.issues }),
            {
              status: 400,
              headers: {
                "content-type": "application/json; charset=utf-8",
                "x-content-type-options": "nosniff",
              },
            },
          );
        }
        validatedBody = checked.value;
      }
    }

    const res = await handler({
      request: boundedRequest,
      url,
      params,
      search,
      body: validatedBody,
      headers: outHeaders,
      cookies,
      context,
      env,
    });

    const finalHeaders = new Headers(res.headers);
    mergeSafeHeadersInto(finalHeaders, outHeaders);
    if (!finalHeaders.has("x-content-type-options")) {
      finalHeaders.set("x-content-type-options", "nosniff");
    }

    return new Response(stripBody ? null : res.body, {
      status: res.status,
      headers: finalHeaders,
    });
  }

  const phoneVersions = new WeakMap<Request, number>();
  return async function handleRequest(request: Request, env?: unknown): Promise<Response> {
    if (!request.headers.has("x-welt-app")) return respond(request, env);
    const anonymous = !request.headers.has("cookie") && !request.headers.has("authorization");
    const response = await respond(request, env);
    // Inspect the final response, including cookies added by middleware and immutable redirects.
    const headers = new Headers(response.headers);
    const shared = anonymous && !headers.has("set-cookie");
    headers.set("x-welt-shared", shared ? "1" : "0");
    headers.set("x-welt-phone-data", String(phoneVersions.get(request) ?? 1));
    if (!shared) headers.set("cache-control", "private, no-store");
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  };

  async function respond(request: Request, env?: unknown): Promise<Response> {
    if (request.url.length > maxUrlLength) {
      return new Response("URI too long", {
        status: 414,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-content-type-options": "nosniff",
        },
      });
    }

    // Validate the raw pathname BEFORE `new URL()` collapses dot segments or normalizes slashes.
    const rawPathname =
      request.headers.get("x-welt-raw-pathname") ?? extractRawPathname(request.url);
    try {
      assertSafeRequestPathname(rawPathname);
    } catch (err) {
      if (err instanceof SecurityError) {
        return new Response(JSON.stringify({ error: err.message, code: err.code }), {
          status: err.status,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        });
      }
      return new Response("Bad request", { status: 400 });
    }

    let url: URL;
    try {
      url = new URL(request.url);
    } catch {
      return new Response("Bad request", { status: 400 });
    }

    const pathname = url.pathname;
    const context = safeRecord<unknown>();
    const mwHeaders = new SafeHeaders();
    const matchedApi = apiMatcher.match(pathname);

    try {
      // Built-in sitemap.xml and robots.txt unless a user defines an explicit static override route.
      const hasExplicitOverride = (target: string): boolean =>
        options.tree.apiRoutes.some((r) => r.fullPattern === target) ||
        options.tree.routes.some((r) => r.fullPattern === target);

      if (pathname === "/sitemap.xml" && !hasExplicitOverride("/sitemap.xml")) {
        const entries = await collectSitemapEntries(options.tree, options.loadModule);
        const xml = generateSitemapXml(entries, siteUrl);
        return new Response(xml, {
          status: 200,
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        });
      }

      if (pathname === "/robots.txt" && !hasExplicitOverride("/robots.txt")) {
        return new Response(generateRobotsTxt(siteUrl), {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        });
      }

      if (matchedApi) {
        return await runMiddlewareChain(matchedApi, request, url, context, env, mwHeaders, () =>
          handleApiRoute(matchedApi, request, url, context, env),
        );
      }

      const pageMatch = pageMatcher.match(pathname);
      if (!pageMatch) {
        return await renderNotFoundDocument(request, url, null, options, buildId, dev);
      }

      return await runMiddlewareChain(pageMatch, request, url, context, env, mwHeaders, () =>
        handlePageRoute(pageMatch, request, url, context, env, mwHeaders),
      );
    } catch (err) {
      if (isWeltRedirect(err)) {
        return makeRedirectEnvelopeOrResponse(err, request, url, mwHeaders.toHeaders());
      }
      if (isWeltNotFound(err)) {
        return await renderNotFoundDocument(
          request,
          url,
          pageMatcher.match(pathname),
          options,
          buildId,
          dev,
        );
      }
      if (err instanceof SecurityError) {
        return new Response(JSON.stringify({ error: err.message, code: err.code }), {
          status: err.status,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "x-content-type-options": "nosniff",
          },
        });
      }
      return await renderErrorDocument(
        request,
        url,
        matchedApi ? null : pageMatcher.match(pathname),
        err,
        options,
        buildId,
        dev,
        Boolean(matchedApi),
      );
    }
  }

  async function handlePageRoute(
    match: RouteMatch,
    request: Request,
    url: URL,
    context: Record<string, unknown>,
    env: unknown,
    mwHeaders: SafeHeaders,
  ): Promise<Response> {
    const outHeaders = new SafeHeaders();
    const cookies = new Cookies(request.headers.get("cookie"), outHeaders);
    const method = request.method.toUpperCase();
    const isDataRequest =
      request.headers.get("x-welt-data") === "1" || url.searchParams.get("_welt_data") === "1";
    const isJsAction = request.headers.get("x-welt-action") === "1";

    // Load matched layout + page + boundary modules.
    const moduleIds = new Set<string>([
      match.route.id,
      ...match.layouts.map((l) => l.id),
      ...(match.route.errorBoundary ? [match.route.errorBoundary] : []),
      ...(match.route.notFoundBoundary ? [match.route.notFoundBoundary] : []),
      ...(match.route.loadingBoundary ? [match.route.loadingBoundary] : []),
    ]);

    const loadedEntries = await Promise.all(
      [...moduleIds].map(async (id) => [id, await options.loadModule(id)] as const),
    );
    const modules: Record<string, ServerRouteModule> = {};
    for (const [id, mod] of loadedEntries) {
      if (mod) modules[id] = mod;
    }

    if (request.headers.has("x-welt-app") && isDataRequest) {
      const versions = [...match.layouts, match.route].map((r) => modules[r.id]?.phoneData ?? 1);
      phoneVersions.set(request, Math.max(1, ...versions.filter(Number.isSafeInteger)));
    }
    const pageMod = modules[match.route.id];
    if (!pageMod) {
      return renderNotFoundDocument(request, url, match, options, buildId, dev);
    }

    let validatedParams: Readonly<Record<string, string | undefined>> = match.params;
    if (isStandardSchema(pageMod.paramsSchema)) {
      const res = await validateWithSchema(
        pageMod.paramsSchema as StandardSchemaV1,
        match.params,
      );
      if (!res.ok) {
        return renderErrorDocument(
          request,
          url,
          match,
          new SecurityError(
            "WELT_ERR_BAD_PARAMS",
            400,
            res.issues.map((i) => i.message).join("; "),
          ),
          options,
          buildId,
          dev,
          false,
        );
      }
      validatedParams = res.value as Readonly<Record<string, string | undefined>>;
    }

    let validatedSearch: Readonly<Record<string, string | readonly string[]>> =
      parseSafeSearchParams(url.search);
    if (isStandardSchema(pageMod.searchSchema)) {
      const res = await validateWithSchema(
        pageMod.searchSchema as StandardSchemaV1,
        validatedSearch,
      );
      if (!res.ok) {
        return renderErrorDocument(
          request,
          url,
          match,
          new SecurityError(
            "WELT_ERR_BAD_SEARCH",
            400,
            res.issues.map((i) => i.message).join("; "),
          ),
          options,
          buildId,
          dev,
          false,
        );
      }
      validatedSearch = res.value as Readonly<Record<string, string | readonly string[]>>;
    }

    // Handle POST/PUT/PATCH/DELETE actions (works with AND without JS!).
    let actionData: unknown = undefined;
    if (method !== "GET" && method !== "HEAD") {
      if (csrfEnabled) {
        verifyCsrfOrigin(request, { requireOriginOnCookies: true });
      }
      if (typeof pageMod.action !== "function") {
        return new Response("Method not allowed", {
          status: 405,
          headers: { allow: "GET, HEAD", "x-content-type-options": "nosniff" },
        });
      }

      const parsedBody = await parseBoundedBody(request, maxBodyBytes, {
        bodyTimeoutMs,
        requireKnownContentType: true,
      });
      const actionTags: string[] = [];
      const actionCtx: ActionContext = {
        request,
        url,
        params: validatedParams,
        search: validatedSearch,
        signal: request.signal,
        headers: outHeaders,
        cookies,
        context,
        env,
        formData: parsedBody.formData,
        json: parsedBody.json,
        fields: parsedBody.fields,
        tags(...names: string[]) {
          actionTags.push(...names);
        },
      };

      const actionResult = await pageMod.action(actionCtx);
      // Invalidate any tags touched by the action.
      for (const t of actionTags) cache.revalidateTag(t);
      cache.revalidatePath(match.pathname);

      if (actionResult instanceof Response) {
        return actionResult;
      }
      if (isWeltRedirect(actionResult)) {
        const combinedHeaders = outHeaders.toHeaders();
        mergeSafeHeadersInto(combinedHeaders, mwHeaders);
        if (isJsAction) {
          const safeTo = buildRedirectResponse(
            actionResult,
            url,
            allowedRedirectOrigins,
          ).headers.get("location")!;
          combinedHeaders.set("content-type", "application/json; charset=utf-8");
          combinedHeaders.set("x-welt-build-id", buildId);
          return new Response(JSON.stringify({ __weltRedirect: safeTo }), {
            status: 200,
            headers: combinedHeaders,
          });
        }
        return buildRedirectResponse(
          { ...actionResult, status: actionResult.status === 302 ? 303 : actionResult.status },
          url,
          allowedRedirectOrigins,
          combinedHeaders,
        );
      }
      if (isWeltNotFound(actionResult)) {
        return renderNotFoundDocument(request, url, match, options, buildId, dev);
      }

      actionData = actionResult;
      if (isJsAction) {
        const headers = outHeaders.toHeaders();
        headers.set("content-type", "application/json; charset=utf-8");
        headers.set("x-welt-build-id", buildId);
        return new Response(JSON.stringify({ actionData }), { status: 200, headers });
      }
    }

    // Run loaders for layouts + leaf route in parallel (skipping leaf loader for +client mode).
    const serverLoaderData: Record<string, unknown> = {};
    const clientLoaderData: Record<string, unknown> = {};
    const deferredEntries: DeferredEntry[] = [];
    const collectedTags = new Set<string>(pageMod.tags ?? []);
    const revalidateSeconds = pageMod.revalidate;
    const hasAuthOrCookie = Boolean(
      request.headers.get("cookie") || request.headers.get("authorization"),
    );
    const canCache =
      method === "GET" &&
      typeof revalidateSeconds === "number" &&
      revalidateSeconds > 0 &&
      actionData === undefined &&
      !dev &&
      !hasAuthOrCookie;
    const cacheKey = `${match.route.id}:${url.pathname}${url.search}`;

    if (canCache && !isDataRequest) {
      const cached = cache.get<{
        readonly html: string;
        readonly status: number;
      }>(cacheKey);
      if (cached) {
        const inm = request.headers.get("if-none-match");
        const nonce = generateNonce();
        const headers = buildSecurityHeaders(nonce, {
          dev,
          cspDirectives: options.cspDirectives,
        });
        headers.set("etag", cached.etag);
        headers.set("cache-control", `public, max-age=${revalidateSeconds}`);
        headers.set("vary", "Cookie, Authorization");
        headers.set("x-welt-cache", "HIT");
        headers.set("x-welt-build-id", buildId);
        const linkHeader = buildPreloadLinkHeader(
          options.clientStyles,
          pageMod.client === false ? [] : options.clientEntryScripts,
        );
        if (linkHeader) headers.set("link", linkHeader);
        if (inm === cached.etag) {
          return new Response(null, { status: 304, headers });
        }
        headers.set("content-type", "text/html; charset=utf-8");
        const patchedHtml = cached.value.html.replaceAll("__WELT_NONCE__", nonce);
        return new Response(patchedHtml, { status: cached.value.status, headers });
      }
    }

    const loaderTargets = [...match.layouts.map((l) => l.id), match.route.id];
    const loaderResults = await Promise.all(
      loaderTargets.map(async (id) => {
        const mod = modules[id];
        if (!mod || typeof mod.loader !== "function") {
          return { id, value: undefined };
        }
        if (match.route.mode === "client" && id === match.route.id) {
          return { id, value: undefined };
        }
        const ctx: LoaderContext = {
          request,
          url,
          params: validatedParams,
          search: validatedSearch,
          signal: request.signal,
          headers: outHeaders,
          cookies,
          context,
          env,
          tags(...names: string[]) {
            for (const n of names) collectedTags.add(n);
          },
        };
        try {
          return { id, value: await mod.loader(ctx) };
        } catch (error) {
          if (request.headers.has("x-welt-app") && error instanceof Response) return { id, value: error };
          throw error;
        }
      }),
    );

    for (const { id, value } of loaderResults) {
      if (value instanceof Response) return value;
      if (isWeltRedirect(value)) {
        return makeRedirectEnvelopeOrResponse(value, request, url, outHeaders.toHeaders());
      }
      if (isWeltNotFound(value)) {
        return renderNotFoundDocument(request, url, match, options, buildId, dev);
      }
      const extracted = extractDeferredForJson(value, id, deferredEntries);
      serverLoaderData[id] = extracted.serverValue;
      clientLoaderData[id] = extracted.clientValue;
    }

    // Client-side navigation data endpoint (supports streaming deferred promises via NDJSON!).
    if (isDataRequest) {
      const headers = outHeaders.toHeaders();
      headers.set("x-welt-build-id", buildId);
      headers.set("x-content-type-options", "nosniff");
      if (deferredEntries.length === 0) {
        headers.set("content-type", "application/json; charset=utf-8");
        return new Response(JSON.stringify({ loaderData: clientLoaderData }), {
          status: 200,
          headers,
        });
      }

      headers.set("content-type", "application/x-ndjson; charset=utf-8");
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encoder.encode(
              JSON.stringify({ type: "initial", loaderData: clientLoaderData }) + "\n",
            ),
          );
          await Promise.all(
            deferredEntries.map(async (entry) => {
              try {
                const val = await entry.promise;
                controller.enqueue(
                  encoder.encode(
                    JSON.stringify({ type: "defer", id: entry.id, ok: true, value: val }) + "\n",
                  ),
                );
              } catch (err) {
                controller.enqueue(
                  encoder.encode(
                    JSON.stringify({
                      type: "defer",
                      id: entry.id,
                      ok: false,
                      error: sanitizeErrorMessage(err, dev),
                    }) + "\n",
                  ),
                );
              }
            }),
          );
          controller.close();
        },
      });
      return new Response(stream, { status: 200, headers });
    }

    // Resolve metadata tags & <html> attributes from layouts + page.
    const metaExports: Array<MetaExport | undefined> = [
      ...match.layouts.map((l) => modules[l.id]?.meta),
      pageMod.meta,
    ];
    const perModuleData: unknown[] = [
      ...match.layouts.map((l) => serverLoaderData[l.id]),
      serverLoaderData[match.route.id],
    ];
    const resolvedMeta = resolveMetaList(
      metaExports,
      {
        data: serverLoaderData[match.route.id],
        params: validatedParams,
        location: { pathname: url.pathname, search: url.search },
      },
      perModuleData,
    );
    const htmlAttrs = renderHtmlAttributes(resolvedMeta);
    const styleLinks = (options.clientStyles ?? [])
      .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
      .join("\n");

    const nonce = generateNonce();
    const headers = buildSecurityHeaders(nonce, {
      dev,
      cspDirectives: options.cspDirectives,
    });
    const outRendered = outHeaders.toHeaders();
    const mwRendered = mwHeaders.toHeaders();
    const responseSetCookies = [
      ...(typeof outRendered.getSetCookie === "function" ? outRendered.getSetCookie() : []),
      ...(typeof mwRendered.getSetCookie === "function" ? mwRendered.getSetCookie() : []),
    ];
    const responseHasSetCookie = responseSetCookies.length > 0;
    const responseCacheControl = (outHeaders.get("cache-control") ?? "").toLowerCase();
    const responseRefusesPublicCache =
      responseHasSetCookie ||
      responseCacheControl.includes("private") ||
      responseCacheControl.includes("no-store");

    outRendered.forEach((v, k) => {
      if (k.toLowerCase() === "set-cookie") headers.append(k, v);
      else headers.set(k, v);
    });
    headers.set("content-type", "text/html; charset=utf-8");
    headers.set("x-welt-build-id", buildId);

    const effectiveCanCache = canCache && !responseRefusesPublicCache;
    if (typeof revalidateSeconds === "number" && revalidateSeconds > 0 && !effectiveCanCache) {
      headers.set("x-welt-cache", "BYPASS");
      headers.set("vary", "Cookie, Authorization");
      if (responseHasSetCookie || hasAuthOrCookie) {
        headers.set("cache-control", "private, no-store");
      }
    }

    const linkHeader = buildPreloadLinkHeader(
      options.clientStyles,
      pageMod.client === false ? [] : options.clientEntryScripts,
    );
    if (linkHeader) headers.set("link", linkHeader);

    // Zero-JS static page (`export const client = false`): ZERO <script> tags!
    if (pageMod.client === false) {
      const zeroMetaHtml = renderMetaHtml(resolvedMeta, { allowInlineScripts: false });
      const staticElement = React.createElement(WeltApp, {
        tree: options.tree,
        modules,
        initialPayload: {
          buildId,
          pathname: url.pathname,
          search: url.search,
          routeId: match.route.id,
          loaderData: serverLoaderData,
          actionData,
        },
        isServer: true,
        devMode: dev,
        nonce,
      });
      const bodyMarkup = renderToStaticMarkup(staticElement);
      const html = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${zeroMetaHtml}
${styleLinks}
</head>
<body>
<div id="welt-root">${bodyMarkup}</div>
</body>
</html>`;
      if (effectiveCanCache) {
        const entry = cache.set(
          cacheKey,
          { html, status: 200 },
          { revalidateSeconds, tags: [...collectedTags], path: match.pathname },
        );
        headers.set("etag", entry.etag);
        headers.set("cache-control", `public, max-age=${revalidateSeconds}`);
        headers.set("vary", "Cookie, Authorization");
        headers.set("x-welt-cache", "MISS");
      } else {
        headers.set("etag", computeEtag(html));
      }
      return new Response(method === "HEAD" ? null : html, { status: 200, headers });
    }

    const metaHtml = renderMetaHtml(resolvedMeta, { nonce, allowInlineScripts: true });

    const clientPayload: WeltClientPayload = {
      buildId,
      pathname: url.pathname,
      search: url.search,
      routeId: match.route.id,
      loaderData: clientLoaderData,
      ...(actionData !== undefined ? { actionData } : {}),
    };

    const devHead = (options.devHeadHtml ?? "").replaceAll("__WELT_NONCE__", nonce);
    const scriptTags = (options.clientEntryScripts ?? [])
      .map((src) => `<script type="module" nonce="${nonce}" src="${escapeHtml(src)}"></script>`)
      .join("\n");

    const bootstrapScript = `<script nonce="${nonce}">window.__WELT_DATA__=${escapeJsonForScript(clientPayload)};window.__WELT_DEFER_QUEUE__=[];window.__WELT_DEFER__=function(i,o,v){window.__WELT_DEFER_QUEUE__.push([i,o,v])};</script>`;

    // Client-only (+client) mode renders empty mount container + scripts without SSR rendering the leaf.
    if (match.route.mode === "client") {
      const html = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${metaHtml}
${styleLinks}
${devHead}
</head>
<body>
<div id="welt-root"></div>
${bootstrapScript}
${scriptTags}
</body>
</html>`;
      return new Response(method === "HEAD" ? null : html, { status: 200, headers });
    }

    const appElement = React.createElement(WeltApp, {
      tree: options.tree,
      modules,
      initialPayload: {
        buildId,
        pathname: url.pathname,
        search: url.search,
        routeId: match.route.id,
        loaderData: serverLoaderData,
        actionData,
      },
      isServer: true,
      devMode: dev,
      nonce,
    });

    // If caching is enabled and there are no deferred streams, render full buffered HTML so we can cache + ETag it.
    if (effectiveCanCache && deferredEntries.length === 0) {
      const templateNonce = "__WELT_NONCE__";
      const templateMetaHtml = renderMetaHtml(resolvedMeta, {
        nonce: templateNonce,
        allowInlineScripts: true,
      });
      const cachedElement = React.createElement(WeltApp, {
        tree: options.tree,
        modules,
        initialPayload: {
          buildId,
          pathname: url.pathname,
          search: url.search,
          routeId: match.route.id,
          loaderData: serverLoaderData,
          actionData,
        },
        isServer: true,
        devMode: dev,
        nonce: templateNonce,
      });
      const ssrStream = await renderToReadableStream(cachedElement, {
        signal: request.signal,
        nonce: templateNonce,
        progressiveChunkSize: IN_ORDER,
      });
      await ssrStream.allReady;
      const bodyMarkup = await new Response(ssrStream).text();
      const templateScripts = (options.clientEntryScripts ?? [])
        .map(
          (src) =>
            `<script type="module" nonce="${templateNonce}" src="${escapeHtml(src)}"></script>`,
        )
        .join("\n");
      const templateBootstrap = `<script nonce="${templateNonce}">window.__WELT_DATA__=${escapeJsonForScript(clientPayload)};window.__WELT_DEFER_QUEUE__=[];</script>`;
      const templateHtml = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${templateMetaHtml}
${styleLinks}
</head>
<body>
<div id="welt-root" data-welt-ssr="1">${bodyMarkup}</div>
${templateBootstrap}
${templateScripts}
</body>
</html>`;
      const entry = cache.set(
        cacheKey,
        { html: templateHtml, status: 200 },
        { revalidateSeconds, tags: [...collectedTags], path: match.pathname },
      );
      headers.set("etag", entry.etag);
      headers.set("cache-control", `public, max-age=${revalidateSeconds}`);
      headers.set("vary", "Cookie, Authorization");
      headers.set("x-welt-cache", "MISS");
      const finalHtml = templateHtml.replaceAll(templateNonce, nonce);
      return new Response(finalHtml, { status: 200, headers });
    }

    // Streaming SSR via React 19 renderToReadableStream!
    const reactStream = await renderToReadableStream(appElement, {
      signal: request.signal,
      nonce,
      progressiveChunkSize: IN_ORDER,
      onError(err) {
        if (dev) {
          console.error("[welt ssr]", err);
        }
      },
    });

    if (method === "HEAD") {
      await reactStream.cancel();
      return new Response(null, { status: 200, headers });
    }

    const encoder = new TextEncoder();
    const headChunk = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${metaHtml}
${styleLinks}
${devHead}
</head>
<body>
<div id="welt-root" data-welt-ssr="1">`;

    const responseStream = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(encoder.encode(headChunk));
        const reader = reactStream.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            controller.enqueue(value);
          }
        } finally {
          reader.releaseLock();
        }
        controller.enqueue(encoder.encode(`</div>\n${bootstrapScript}\n`));
        if (deferredEntries.length > 0) {
          await Promise.all(
            deferredEntries.map(async (entry) => {
              try {
                const val = await entry.promise;
                const chunk = `<script nonce="${nonce}">window.__WELT_DEFER__(${escapeJsonForScript(entry.id)},true,${escapeJsonForScript(val)});</script>\n`;
                controller.enqueue(encoder.encode(chunk));
              } catch (err) {
                const chunk = `<script nonce="${nonce}">window.__WELT_DEFER__(${escapeJsonForScript(entry.id)},false,${escapeJsonForScript(sanitizeErrorMessage(err, dev))});</script>\n`;
                controller.enqueue(encoder.encode(chunk));
              }
            }),
          );
        }
        controller.enqueue(encoder.encode(`${scriptTags}\n</body>\n</html>`));
        controller.close();
      },
      cancel() {
        return reactStream.cancel();
      },
    });

    return new Response(responseStream, { status: 200, headers });
  }
}

async function loadAncestorLayoutsForBoundary(
  match: RouteMatch | null,
  request: Request,
  url: URL,
  options: RequestHandlerOptions,
): Promise<{
  readonly modules: Record<string, ServerRouteModule>;
  readonly loaderData: Record<string, unknown>;
  readonly layoutIds: readonly string[];
}> {
  const layoutIds = match
    ? match.layouts.map((l) => l.id)
    : Object.keys(options.tree.layouts).sort((a, b) => a.length - b.length).slice(0, 1);

  const modules: Record<string, ServerRouteModule> = {};
  const loaderData: Record<string, unknown> = {};
  const outHeaders = new SafeHeaders();
  const cookies = new Cookies(request.headers.get("cookie"), outHeaders);
  const search = parseSafeSearchParams(url.search);

  await Promise.all(
    layoutIds.map(async (id) => {
      try {
        const mod = await options.loadModule(id);
        if (!mod) return;
        modules[id] = mod;
        if (typeof mod.loader === "function") {
          const val = await mod.loader({
            request,
            url,
            params: match?.params ?? {},
            search,
            signal: request.signal,
            headers: outHeaders,
            cookies,
            context: safeRecord<unknown>(),
            tags() {},
          });
          if (!isWeltRedirect(val) && !isWeltNotFound(val) && !(val instanceof Response)) {
            loaderData[id] = val;
          }
        }
      } catch {
        // Ancestor layout failure while rendering error/404 page: fall back gracefully.
      }
    }),
  );

  return { modules, loaderData, layoutIds };
}

async function renderNotFoundDocument(
  request: Request,
  url: URL,
  match: RouteMatch | null,
  options: RequestHandlerOptions,
  buildId: string,
  dev: boolean,
): Promise<Response> {
  const { modules, loaderData, layoutIds } = await loadAncestorLayoutsForBoundary(
    match,
    request,
    url,
    options,
  );

  if (isClientProtocolRequest(request, url)) {
    return new Response(
      JSON.stringify({
        loaderData,
        error: { status: 404, message: "Not found." },
      }),
      {
        status: 404,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "x-welt-build-id": buildId,
          "x-content-type-options": "nosniff",
        },
      },
    );
  }

  const nonce = generateNonce();
  const headers = buildSecurityHeaders(nonce, { dev, cspDirectives: options.cspDirectives });
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("x-welt-build-id", buildId);

  const nfId =
    match?.route.notFoundBoundary ??
    Object.keys(options.tree.notFounds).sort((a, b) => a.length - b.length)[0];
  if (nfId) {
    const mod = await options.loadModule(nfId);
    if (mod) modules[nfId] = mod;
  }

  const metaExports: Array<MetaExport | undefined> = [
    ...layoutIds.map((id) => modules[id]?.meta),
    nfId ? modules[nfId]?.meta : undefined,
    [{ title: "Not found" }],
  ];
  const resolvedMeta = resolveMetaList(metaExports, {
    data: undefined,
    params: match?.params ?? {},
    location: { pathname: url.pathname, search: url.search },
  });
  const htmlAttrs = renderHtmlAttributes(resolvedMeta);
  const metaHtml = renderMetaHtml(resolvedMeta, { nonce, allowInlineScripts: true });
  const styleLinks = (options.clientStyles ?? [])
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("\n");
  const devHead = (options.devHeadHtml ?? "").replaceAll("__WELT_NONCE__", nonce);
  const scriptTags = (options.clientEntryScripts ?? [])
    .map((src) => `<script type="module" nonce="${nonce}" src="${escapeHtml(src)}"></script>`)
    .join("\n");

  const payload: WeltClientPayload = {
    buildId,
    pathname: url.pathname,
    search: url.search,
    routeId: match?.route.id ?? null,
    loaderData,
    error: { status: 404, message: "Not found." },
  };
  const bootstrapScript = `<script nonce="${nonce}">window.__WELT_DATA__=${escapeJsonForScript(payload)};window.__WELT_DEFER_QUEUE__=[];</script>`;

  const markup = renderToStaticMarkup(
    React.createElement(WeltApp, {
      tree: options.tree,
      modules,
      initialPayload: payload,
      isServer: true,
      devMode: dev,
      nonce,
    }),
  );

  const html = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${metaHtml}
${styleLinks}
${devHead}
</head>
<body>
<div id="welt-root" data-welt-ssr="1">${markup}</div>
${bootstrapScript}
${scriptTags}
</body>
</html>`;
  return new Response(request.method === "HEAD" ? null : html, { status: 404, headers });
}

async function renderErrorDocument(
  request: Request,
  url: URL,
  match: RouteMatch | null,
  err: unknown,
  options: RequestHandlerOptions,
  buildId: string,
  dev: boolean,
  isApi: boolean,
): Promise<Response> {
  const status = err instanceof SecurityError ? err.status : 500;
  // NEVER include stack traces or internal error details in production!
  const message = sanitizeErrorMessage(err, dev);
  const nonce = generateNonce();
  const headers = buildSecurityHeaders(nonce, { dev, cspDirectives: options.cspDirectives });
  headers.set("x-welt-build-id", buildId);

  const wantsJson =
    isApi ||
    request.headers.get("accept")?.includes("application/json") ||
    isClientProtocolRequest(request, url);

  if (wantsJson) {
    headers.set("content-type", "application/json; charset=utf-8");
    return new Response(
      JSON.stringify({
        error: { status, message },
      }),
      { status, headers },
    );
  }

  const { modules, loaderData, layoutIds } = await loadAncestorLayoutsForBoundary(
    match,
    request,
    url,
    options,
  );

  const errId =
    match?.route.errorBoundary ??
    Object.keys(options.tree.errors).sort((a, b) => a.length - b.length)[0];
  if (errId) {
    const mod = await options.loadModule(errId);
    if (mod) modules[errId] = mod;
  }

  const metaExports: Array<MetaExport | undefined> = [
    ...layoutIds.map((id) => modules[id]?.meta),
    errId ? modules[errId]?.meta : undefined,
    [{ title: `Error ${status}` }],
  ];
  const resolvedMeta = resolveMetaList(metaExports, {
    data: undefined,
    params: match?.params ?? {},
    location: { pathname: url.pathname, search: url.search },
  });
  const htmlAttrs = renderHtmlAttributes(resolvedMeta);
  const metaHtml = renderMetaHtml(resolvedMeta, { nonce, allowInlineScripts: true });
  const styleLinks = (options.clientStyles ?? [])
    .map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`)
    .join("\n");
  const devHead = (options.devHeadHtml ?? "").replaceAll("__WELT_NONCE__", nonce);
  const scriptTags = (options.clientEntryScripts ?? [])
    .map((src) => `<script type="module" nonce="${nonce}" src="${escapeHtml(src)}"></script>`)
    .join("\n");

  const payload: WeltClientPayload = {
    buildId,
    pathname: url.pathname,
    search: url.search,
    routeId: match?.route.id ?? null,
    loaderData,
    error: { status, message },
  };
  const bootstrapScript = `<script nonce="${nonce}">window.__WELT_DATA__=${escapeJsonForScript(payload)};window.__WELT_DEFER_QUEUE__=[];</script>`;

  const markup = renderToStaticMarkup(
    React.createElement(WeltApp, {
      tree: options.tree,
      modules,
      initialPayload: payload,
      isServer: true,
      devMode: dev,
      nonce,
    }),
  );

  headers.set("content-type", "text/html; charset=utf-8");
  const html = `<!doctype html>
<html ${htmlAttrs}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${metaHtml}
${styleLinks}
${devHead}
</head>
<body>
<div id="welt-root" data-welt-ssr="1">${markup}</div>
${bootstrapScript}
${scriptTags}
</body>
</html>`;
  return new Response(request.method === "HEAD" ? null : html, { status, headers });
}
