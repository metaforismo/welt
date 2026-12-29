export interface WeltErrorInfo {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly status?: number;
  readonly title: string;
  readonly reason: string;
  readonly fix: string;
}

/**
 * Canonical registry of stable Welt error and warning codes.
 * Every code listed here has a matching documentation page in `docs/errors/<code>.md`.
 */
export const WELT_ERROR_CATALOG: readonly WeltErrorInfo[] = [
  {
    code: "WELT_ERR_ROUTES_BOTH",
    severity: "error",
    title: "Both routes.ts and app/ directory present",
    reason: "A project defined both a programmatic routes.ts file and file-based routes under app/.",
    fix: "Choose one routing mode: delete routes.ts to use app/ file routes, or move files out of app/ to use routes.ts.",
  },
  {
    code: "WELT_ERR_ROUTES_CONFIG",
    severity: "error",
    title: "Invalid routes.ts default export",
    reason: "The default export of routes.ts is not an array produced by defineRoutes().",
    fix: "Export `defineRoutes([...])` as the default export from routes.ts.",
  },
  {
    code: "WELT_ERR_ROUTE_INVALID",
    severity: "error",
    title: "Invalid route definition",
    reason: "A route node is missing a required file path or combines incompatible flags such as .sheet and +api.",
    fix: "Provide a valid file path and keep API routes separate from modal .sheet routes.",
  },
  {
    code: "WELT_ERR_ROUTE_CONFLICT",
    severity: "error",
    title: "Conflicting route patterns",
    reason: "Two route files or API routes resolve to the same structural URL pattern (for example posts/[id].tsx and posts/[slug].tsx).",
    fix: "Rename or remove one of the conflicting routes so each URL structure has one owner.",
  },
  {
    code: "WELT_ERR_ROUTE_MODE",
    severity: "error",
    title: "Unknown render mode suffix",
    reason: "A route file or folder uses a +suffix other than +static, +server, +client, or +api.",
    fix: "Use one of +static, +server, +client, or +api.",
  },
  {
    code: "WELT_ERR_ROUTE_SEGMENT",
    severity: "error",
    title: "Invalid dynamic route segment",
    reason: "A filename mixes static text and brackets inside one segment (for example item-[id].tsx).",
    fix: "Place dynamic parameters in their own path segment, such as items/[id].tsx.",
  },
  {
    code: "WELT_ERR_ROUTE_PARAM",
    severity: "error",
    title: "Invalid route parameter name",
    reason: "A route parameter name is not a valid identifier or uses a forbidden prototype key (__proto__, constructor, prototype).",
    fix: "Use an alphanumeric/underscore identifier starting with a letter or underscore, such as [slug] or [id].",
  },
  {
    code: "WELT_ERR_ROUTE_REST",
    severity: "error",
    title: "Rest parameter not in final segment",
    reason: "A catch-all segment ([...path] or [[...path]]) appeared before another path segment.",
    fix: "Move the catch-all segment to the final position in the route path.",
  },
  {
    code: "WELT_ERR_ROUTE_DUP_PARAM",
    severity: "error",
    title: "Duplicate parameter name in route",
    reason: "The same dynamic parameter name appears more than once in one route path.",
    fix: "Give each parameter in the path a distinct name, such as /[lang]/products/[slug].",
  },
  {
    code: "WELT_ERR_SERVER_LEAK",
    severity: "error",
    title: "Server-only module imported into client code",
    reason: "Client-reachable code imports welt/server, server-only, a node:* built-in, or a *.server.* module.",
    fix: "Move the import into a loader, action, +api route, _middleware.ts, or *.server.ts module, or use `import type` for types.",
  },
  {
    code: "WELT_ERR_ENV_LEAK",
    severity: "error",
    title: "Non-public environment variable read in client code",
    reason: "Client code accesses import.meta.env.* without the PUBLIC_ prefix, or reads process.env.* directly.",
    fix: "Prefix browser-safe variables with PUBLIC_, or read private secrets inside a server loader or action.",
  },
  {
    code: "WELT_ERR_ZERO_JS",
    severity: "error",
    title: "Interactive hook or event handler in client = false page",
    reason: "A route exports `client = false` (zero JavaScript) while calling client React hooks or attaching JSX event handlers.",
    fix: "Remove `export const client = false`, or replace interactive handlers with links and progressive-enhancement <Form> actions.",
  },
  {
    code: "WELT_ERR_TARGET_API",
    severity: "error",
    title: "API unavailable on target platform",
    reason: "A module or global is used in a file compiled for a target that does not support it (for example window in *.server.ts).",
    fix: "Guard browser globals inside useEffect() or *.client.ts, and keep server modules in *.server.ts or loaders.",
  },
  {
    code: "WELT_ERR_BROKEN_LINK",
    severity: "error",
    title: "Internal Link points to unknown route",
    reason: "A static <Link href=\"/...\"> target does not match any page route, API route, or file in public/.",
    fix: "Create the missing route file or update the href attribute to a valid route.",
  },
  {
    code: "WELT_ERR_ADAPTER_STATIC",
    severity: "error",
    title: "Static adapter cannot export server or API routes",
    reason: "The static deployment adapter was selected for a project containing +server or +api routes.",
    fix: "Switch the adapter to node, bun, deno, vercel, cloudflare, or docker, or convert routes to +static.",
  },
  {
    code: "WELT_ERR_NOT_BUILT",
    severity: "error",
    title: "Production build output not found",
    reason: "`welt start` was run before `welt build` generated dist/manifest.json and dist/server/entry.mjs.",
    fix: "Run `welt build` before starting the production server.",
  },
  {
    code: "WELT_ERR_BAD_PATH",
    severity: "error",
    status: 400,
    title: "Malformed request pathname",
    reason: "The request pathname contains double slashes (//) or disallowed control characters.",
    fix: "Send canonical single-slash URL paths without control characters.",
  },
  {
    code: "WELT_ERR_PATH_ESCAPE",
    severity: "error",
    status: 400,
    title: "Path traversal or encoded slash rejected",
    reason: "The request path contains dot traversal (..), encoded slashes (%2f), encoded dots (%2e), backslashes, NUL bytes, or a symlink escaping the root directory.",
    fix: "Keep request paths confined to valid route segments and static files under public/ or dist/client/.",
  },
  {
    code: "WELT_ERR_OPEN_REDIRECT",
    severity: "error",
    status: 400,
    title: "Blocked unsafe or cross-origin redirect",
    reason: "redirect() received a protocol-relative URL (//), backslash path, javascript:/data: scheme, or unapproved external origin.",
    fix: "Use a same-origin path starting with a single /, or explicitly allow the origin via `{ external: true }` or `security.allowedRedirectOrigins`.",
  },
  {
    code: "WELT_ERR_HEADER_INJECTION",
    severity: "error",
    status: 400,
    title: "HTTP header or cookie injection blocked",
    reason: "A header name, header value, redirect target, or cookie attribute contained CR/LF, NUL, control characters, or invalid syntax.",
    fix: "Strip control characters and untrusted semicolons before writing HTTP headers or cookies.",
  },
  {
    code: "WELT_ERR_INVALID_STATUS",
    severity: "error",
    status: 500,
    title: "Invalid redirect HTTP status code",
    reason: "redirect() received a status code outside 301, 302, 303, 307, or 308.",
    fix: "Pass one of 301, 302, 303, 307, or 308 to redirect().",
  },
  {
    code: "WELT_ERR_CSRF",
    severity: "error",
    status: 403,
    title: "Cross-site state-changing request blocked",
    reason: "A non-GET request failed Origin, Referer, or Sec-Fetch-Site verification (or lacked all three while carrying cookies).",
    fix: "Submit forms from the same origin, or configure trusted endpoints appropriately if intentionally exposing a public cross-origin API.",
  },
  {
    code: "WELT_ERR_BODY_TOO_LARGE",
    severity: "error",
    status: 413,
    title: "Request body exceeds configured byte limit",
    reason: "The declared Content-Length or streamed body size exceeded `security.maxBodyBytes` (default 1 MiB).",
    fix: "Send a smaller payload or raise `security.maxBodyBytes` in welt.config.ts when handling larger uploads.",
  },
  {
    code: "WELT_ERR_BODY_TIMEOUT",
    severity: "error",
    status: 408,
    title: "Request body read timed out",
    reason: "A client took longer than `security.bodyTimeoutMs` (default 10 s) to finish sending the request body.",
    fix: "Ensure clients finish uploading promptly, or increase `security.bodyTimeoutMs` for large file uploads.",
  },
  {
    code: "WELT_ERR_UNSUPPORTED_MEDIA_TYPE",
    severity: "error",
    status: 415,
    title: "Unsupported Content-Type for request body",
    reason: "A form action or schema-validated API route received a Content-Type it does not accept (such as text/plain).",
    fix: "Send application/x-www-form-urlencoded, multipart/form-data, or application/json (application/json for JSON API body schemas).",
  },
  {
    code: "WELT_ERR_BAD_JSON",
    severity: "error",
    status: 400,
    title: "Malformed JSON request body",
    reason: "A request declared Content-Type: application/json but its body could not be parsed as valid JSON.",
    fix: "Send well-formed UTF-8 JSON matching the expected schema.",
  },
  {
    code: "WELT_ERR_BAD_BODY",
    severity: "error",
    status: 400,
    title: "Malformed request body",
    reason: "A multipart/form-data or form-encoded request body was malformed or missing its boundary.",
    fix: "Let the browser or fetch FormData construct the Content-Type boundary automatically.",
  },
  {
    code: "WELT_ERR_JSON_DEPTH",
    severity: "error",
    status: 400,
    title: "JSON payload exceeds maximum nesting depth",
    reason: "A JSON request body nested objects or arrays deeper than 32 levels.",
    fix: "Flatten the JSON structure before sending it to the server.",
  },
  {
    code: "WELT_ERR_BAD_PARAMS",
    severity: "error",
    status: 400,
    title: "Route parameter schema validation failed",
    reason: "URL path parameters failed the route's exported `paramsSchema` Standard Schema validator.",
    fix: "Pass valid route parameters matching `paramsSchema`.",
  },
  {
    code: "WELT_ERR_BAD_SEARCH",
    severity: "error",
    status: 400,
    title: "Query string schema validation failed",
    reason: "URL query parameters failed the route's exported `searchSchema` Standard Schema validator.",
    fix: "Provide valid query parameters matching `searchSchema`.",
  },
  {
    code: "WELT_WARN_A11Y_ALT",
    severity: "warning",
    title: "Image missing alt attribute",
    reason: "An <img> element has no alt attribute for screen readers.",
    fix: "Add a descriptive `alt=\"...\"` attribute, or `alt=\"\"` if the image is purely decorative.",
  },
  {
    code: "WELT_WARN_A11Y_NAME",
    severity: "warning",
    title: "Interactive control missing accessible name",
    reason: "A <button> has no visible text or aria-label, or an <input> has no aria-label/id/title.",
    fix: "Add visible text content or an `aria-label` attribute to buttons, and associate inputs with a <label> or `aria-label`.",
  },
  {
    code: "WELT_WARN_A11Y_CONTRAST",
    severity: "warning",
    title: "Low foreground/background contrast in inline style",
    reason: "An element sets literal hex `color` and `background` / `backgroundColor` inline styles with WCAG contrast ratio under 4.5:1.",
    fix: "Increase luminance difference between text color and background color to at least 4.5:1.",
  },
];

export const WELT_ERROR_BY_CODE: Readonly<Record<string, WeltErrorInfo>> = Object.fromEntries(
  WELT_ERROR_CATALOG.map((item) => [item.code, item]),
);

export function getErrorInfo(code: string): WeltErrorInfo | undefined {
  return WELT_ERROR_BY_CODE[code];
}
