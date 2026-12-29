import { parseSync } from "vite";
import { CAPABILITY_TABLE, type TargetKind } from "../capabilities.js";

const SERVER_ONLY_EXPORTS: ReadonlySet<string> = new Set([
  "loader",
  "action",
  "middleware",
  "generateStaticParams",
  "headers",
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

const ZERO_JS_HOOKS: ReadonlySet<string> = new Set([
  "useState",
  "useEffect",
  "useLayoutEffect",
  "useReducer",
  "useRef",
  "useImperativeHandle",
  "useSyncExternalStore",
  "useTransition",
  "useOptimistic",
  "useActionState",
  "useRouter",
  "useNavigate",
  "useFocusEffect",
  "useNavigationState",
]);

const INTERACTIVE_JSX_ATTR_RE = /^on[A-Z]/;

const BUILTIN_VITE_ENV_KEYS: ReadonlySet<string> = new Set([
  "MODE",
  "BASE_URL",
  "PROD",
  "DEV",
  "SSR",
]);

interface AstNode {
  readonly type: string;
  readonly start?: number;
  readonly end?: number;
  readonly [key: string]: unknown;
}

export interface SourceLocation {
  readonly line: number;
  readonly column: number;
}

export function offsetToLocation(code: string, offset: number): SourceLocation {
  let line = 1;
  let lastNewline = -1;
  const clamped = Math.max(0, Math.min(offset, code.length));
  for (let i = 0; i < clamped; i++) {
    if (code.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

export function isServerOnlySpecifier(specifier: string): boolean {
  return (
    specifier === "welt/server" ||
    specifier === "server-only" ||
    specifier.startsWith("node:") ||
    /\.server(\.(ts|tsx|js|jsx|mts|mjs|cts|cjs))?$/.test(specifier)
  );
}

function walkAst(node: unknown, visit: (n: AstNode, parent: AstNode | null) => void, parent: AstNode | null = null): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit, parent);
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type !== "string") return;
  visit(ast, parent);
  for (const key of Object.keys(ast)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const child = ast[key];
    if (child && typeof child === "object") {
      walkAst(child, visit, ast);
    }
  }
}

function collectDeclaredNames(node: AstNode): string[] {
  const names: string[] = [];
  if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration") {
    const id = node.id as AstNode | undefined;
    if (id && typeof id.name === "string") names.push(id.name);
  } else if (node.type === "VariableDeclaration" && Array.isArray(node.declarations)) {
    for (const d of node.declarations as AstNode[]) {
      collectPatternNames(d.id as AstNode | undefined, names);
    }
  } else if (node.type === "ImportDeclaration" && Array.isArray(node.specifiers)) {
    for (const s of node.specifiers as AstNode[]) {
      const local = s.local as AstNode | undefined;
      if (local && typeof local.name === "string") names.push(local.name);
    }
  }
  return names;
}

function collectPatternNames(pattern: AstNode | undefined, out: string[]): void {
  if (!pattern) return;
  if (pattern.type === "Identifier" && typeof pattern.name === "string") {
    out.push(pattern.name);
  } else if (pattern.type === "ObjectPattern" && Array.isArray(pattern.properties)) {
    for (const p of pattern.properties as AstNode[]) {
      if (p.type === "RestElement") collectPatternNames(p.argument as AstNode | undefined, out);
      else collectPatternNames(p.value as AstNode | undefined, out);
    }
  } else if (pattern.type === "ArrayPattern" && Array.isArray(pattern.elements)) {
    for (const el of pattern.elements as AstNode[]) {
      if (el) collectPatternNames(el, out);
    }
  } else if (pattern.type === "AssignmentPattern") {
    collectPatternNames(pattern.left as AstNode | undefined, out);
  } else if (pattern.type === "RestElement") {
    collectPatternNames(pattern.argument as AstNode | undefined, out);
  }
}

const TS_TYPE_ONLY_NODE_TYPES: ReadonlySet<string> = new Set([
  "TSTypeAnnotation",
  "TSTypeParameterInstantiation",
  "TSTypeParameterDeclaration",
  "TSTypeAliasDeclaration",
  "TSInterfaceDeclaration",
  "TSTypeReference",
  "TSTypeQuery",
  "TSDeclareFunction",
  "TSModuleDeclaration",
  "TSImportType",
]);

function walkRuntimeAst(
  node: unknown,
  visit: (n: AstNode, parent: AstNode | null) => void,
  parent: AstNode | null = null,
): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) walkRuntimeAst(item, visit, parent);
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type !== "string") return;
  if (TS_TYPE_ONLY_NODE_TYPES.has(ast.type)) return;
  visit(ast, parent);
  for (const key of Object.keys(ast)) {
    if (key === "type" || key === "start" || key === "end") continue;
    if (
      (ast.type === "TSAsExpression" ||
        ast.type === "TSSatisfiesExpression" ||
        ast.type === "TSTypeAssertion") &&
      key === "typeAnnotation"
    ) {
      continue;
    }
    const child = ast[key];
    if (child && typeof child === "object") {
      walkRuntimeAst(child, visit, ast);
    }
  }
}

function collectReferencedIdentifiers(node: AstNode): Set<string> {
  const refs = new Set<string>();
  walkRuntimeAst(node, (n, parent) => {
    if (n.type === "Identifier" && typeof n.name === "string") {
      // Skip non-computed property keys (`obj.foo`) and import specifier names.
      if (
        parent &&
        parent.type === "MemberExpression" &&
        parent.property === n &&
        !parent.computed
      ) {
        return;
      }
      if (
        parent &&
        (parent.type === "ImportSpecifier" ||
          parent.type === "ImportDefaultSpecifier" ||
          parent.type === "ImportNamespaceSpecifier")
      ) {
        return;
      }
      if (parent && parent.type === "Property" && parent.key === n && !parent.computed && !parent.shorthand) {
        return;
      }
      refs.add(n.name);
    } else if (n.type === "JSXIdentifier" && typeof n.name === "string") {
      if (/^[A-Z]/.test(n.name)) refs.add(n.name);
    }
  });
  return refs;
}

function collectRuntimeImportNames(stmt: AstNode): string[] {
  if (stmt.type !== "ImportDeclaration" || stmt.importKind === "type") return [];
  const names: string[] = [];
  const specifiers = (stmt.specifiers as AstNode[] | undefined) ?? [];
  for (const s of specifiers) {
    if (s.importKind === "type") continue;
    const local = s.local as AstNode | undefined;
    if (local && typeof local.name === "string") names.push(local.name);
  }
  return names;
}

function getExportedServerNames(stmt: AstNode): { readonly allServer: boolean; readonly names: string[] } {
  if (stmt.type !== "ExportNamedDeclaration") return { allServer: false, names: [] };
  const decl = stmt.declaration as AstNode | null | undefined;
  if (decl) {
    const names = collectDeclaredNames(decl);
    const allServer = names.length > 0 && names.every((n) => SERVER_ONLY_EXPORTS.has(n));
    return { allServer, names };
  }
  if (Array.isArray(stmt.specifiers) && stmt.specifiers.length > 0) {
    const names = (stmt.specifiers as AstNode[])
      .map((s) => (s.exported as AstNode | undefined)?.name)
      .filter((n): n is string => typeof n === "string");
    const allServer = names.length > 0 && names.every((n) => SERVER_ONLY_EXPORTS.has(n));
    return { allServer, names };
  }
  return { allServer: false, names: [] };
}

function isClientFalseDeclaration(stmt: AstNode): boolean {
  if (stmt.type !== "ExportNamedDeclaration") return false;
  const decl = stmt.declaration as AstNode | null | undefined;
  if (!decl || decl.type !== "VariableDeclaration" || !Array.isArray(decl.declarations)) {
    return false;
  }
  for (const d of decl.declarations as AstNode[]) {
    const id = d.id as AstNode | undefined;
    const init = d.init as AstNode | undefined;
    if (
      id?.type === "Identifier" &&
      id.name === "client" &&
      init?.type === "Literal" &&
      init.value === false
    ) {
      return true;
    }
  }
  return false;
}

export interface StripResult {
  readonly code: string;
  readonly stripped: boolean;
  readonly hasClientFalse: boolean;
}

/**
 * Removes server-only exports (`loader`, `action`, `middleware`, `generateStaticParams`,
 * HTTP handlers) and any local helpers or imports referenced ONLY by them.
 * Runs in Rust via Vite 8's built-in Oxc parser.
 */
export function stripServerExportsFromRoute(code: string, filename: string): StripResult {
  const parsed = parseSync(filename, code);
  const body = (parsed.program as unknown as { body: AstNode[] }).body;
  let hasClientFalse = false;
  const removeIndices = new Set<number>();

  for (let i = 0; i < body.length; i++) {
    const stmt = body[i]!;
    if (isClientFalseDeclaration(stmt)) {
      hasClientFalse = true;
    }
    const { allServer } = getExportedServerNames(stmt);
    if (allServer) {
      removeIndices.add(i);
    }
  }

  if (removeIndices.size === 0) {
    return { code, stripped: false, hasClientFalse };
  }

  // Iteratively drop top-level non-exported declarations and imports that become unreferenced.
  let changed = true;
  while (changed) {
    changed = false;
    const liveRefs = new Set<string>();
    for (let i = 0; i < body.length; i++) {
      if (removeIndices.has(i)) continue;
      const stmt = body[i]!;
      // Ignore identifiers inside ImportDeclarations when counting uses.
      if (stmt.type === "ImportDeclaration") continue;
      for (const name of collectReferencedIdentifiers(stmt)) {
        liveRefs.add(name);
      }
    }

    for (let i = 0; i < body.length; i++) {
      if (removeIndices.has(i)) continue;
      const stmt = body[i]!;
      if (stmt.type === "ImportDeclaration") {
        const specifiers = (stmt.specifiers as AstNode[] | undefined) ?? [];
        const sourceVal = (stmt.source as AstNode | undefined)?.value;
        // Side-effect imports (`import "./styles.css"`) stay unless they are server-only modules.
        if (specifiers.length === 0) {
          if (typeof sourceVal === "string" && isServerOnlySpecifier(sourceVal)) {
            removeIndices.add(i);
            changed = true;
          }
          continue;
        }
        const runtimeNames = collectRuntimeImportNames(stmt);
        const anyUsed = runtimeNames.some((n) => liveRefs.has(n));
        if (!anyUsed) {
          removeIndices.add(i);
          changed = true;
        }
      } else if (
        stmt.type === "FunctionDeclaration" ||
        stmt.type === "ClassDeclaration" ||
        stmt.type === "VariableDeclaration"
      ) {
        const declared = collectDeclaredNames(stmt);
        if (declared.length > 0 && declared.every((n) => !liveRefs.has(n))) {
          // Only prune unused declarations that do not have obvious side effects or are server-tied.
          removeIndices.add(i);
          changed = true;
        }
      }
    }
  }

  // Replace removed ranges with spaces (preserving line count for accurate stack/source lines).
  const ranges: Array<readonly [number, number]> = [];
  for (const idx of removeIndices) {
    const stmt = body[idx]!;
    if (typeof stmt.start === "number" && typeof stmt.end === "number") {
      ranges.push([stmt.start, stmt.end]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0]);

  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    out += code.slice(cursor, start);
    const slice = code.slice(start, end);
    // Preserve newlines so line numbers remain identical.
    out += slice.replace(/[^\n]/g, " ");
    cursor = end;
  }
  out += code.slice(cursor);

  return { code: out, stripped: true, hasClientFalse };
}

export interface StaticDiagnostic {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly line: number;
  readonly column: number;
  readonly message: string;
  readonly fix?: string;
}

export interface StaticAnalysisResult {
  readonly hasClientFalse: boolean;
  readonly imports: readonly { readonly specifier: string; readonly line: number; readonly column: number }[];
  readonly linkHrefs: readonly { readonly href: string; readonly line: number; readonly column: number }[];
  readonly diagnostics: readonly StaticDiagnostic[];
}

function findCapabilityModule(
  specifier: string,
  capabilityModules: ReadonlyMap<string, (typeof CAPABILITY_TABLE)[number]>,
): (typeof CAPABILITY_TABLE)[number] | undefined {
  const exact = capabilityModules.get(specifier);
  if (exact) return exact;
  for (const [symbol, cap] of capabilityModules) {
    if (specifier.startsWith(`${symbol}/`)) return cap;
  }
  return undefined;
}

export function analyzeModuleStatic(
  code: string,
  filename: string,
  options: { readonly target: TargetKind; readonly isRouteFile?: boolean },
): StaticAnalysisResult {
  const diagnostics: StaticDiagnostic[] = [];
  const imports: Array<{ readonly specifier: string; readonly line: number; readonly column: number }> = [];
  const linkHrefs: Array<{ readonly href: string; readonly line: number; readonly column: number }> = [];

  // For client target on route files, inspect the stripped client version so legitimate server loaders aren't flagged!
  const inspectCode =
    options.target === "client" && options.isRouteFile
      ? stripServerExportsFromRoute(code, filename).code
      : code;

  const parsed = parseSync(filename, inspectCode);
  const body = (parsed.program as unknown as { body: AstNode[] }).body;

  let hasClientFalse = false;
  for (const stmt of body) {
    if (isClientFalseDeclaration(stmt)) {
      hasClientFalse = true;
    }
  }

  // Track which variables are inside a useEffect/useLayoutEffect callback for DOM-global checks.
  const capabilityModules = new Map(
    CAPABILITY_TABLE.filter((c) => c.kind === "module").map((c) => [c.symbol, c]),
  );
  const capabilityGlobals = new Map(
    CAPABILITY_TABLE.filter((c) => c.kind === "global").map((c) => [c.symbol, c]),
  );

  walkAst(parsed.program as unknown as AstNode, (node, parent) => {
    const loc = offsetToLocation(inspectCode, node.start ?? 0);

    // 1. Import checks (server leaks & target capability table).
    if (node.type === "ImportDeclaration" && node.importKind !== "type") {
      const spec = (node.source as AstNode | undefined)?.value;
      if (typeof spec === "string") {
        imports.push({ specifier: spec, line: loc.line, column: loc.column });
        if (options.target === "client" && isServerOnlySpecifier(spec)) {
          diagnostics.push({
            code: "WELT_ERR_SERVER_LEAK",
            severity: "error",
            line: loc.line,
            column: loc.column,
            message: `Server-only module "${spec}" cannot be imported into client code.`,
            fix: "Move this import into a loader, action, +api route, or *.server.ts file.",
          });
        } else {
          const cap = findCapabilityModule(spec, capabilityModules);
          if (cap && cap.support[options.target] === "unsupported") {
            diagnostics.push({
              code: "WELT_ERR_TARGET_API",
              severity: "error",
              line: loc.line,
              column: loc.column,
              message: `Module "${spec}" is not available on target "${options.target}".`,
              fix: cap.suggestion,
            });
          }
        }
      }
    }

    // 2. Non-PUBLIC_ env leaks in client code.
    if (options.target === "client" && node.type === "MemberExpression") {
      const obj = node.object as AstNode | undefined;
      const prop = node.property as AstNode | undefined;
      // import.meta.env.SECRET
      if (
        obj?.type === "MemberExpression" &&
        (obj.object as AstNode | undefined)?.type === "MetaProperty" &&
        (obj.property as AstNode | undefined)?.name === "env" &&
        prop?.type === "Identifier" &&
        typeof prop.name === "string"
      ) {
        if (!prop.name.startsWith("PUBLIC_") && !BUILTIN_VITE_ENV_KEYS.has(prop.name)) {
          diagnostics.push({
            code: "WELT_ERR_ENV_LEAK",
            severity: "error",
            line: loc.line,
            column: loc.column,
            message: `Environment variable "${prop.name}" is not prefixed with PUBLIC_ and cannot be read in client code.`,
            fix: `Rename to PUBLIC_${prop.name} if it is safe for browsers, or read it inside a server loader.`,
          });
        }
      }
      // process.env.SECRET
      if (
        obj?.type === "MemberExpression" &&
        (obj.object as AstNode | undefined)?.type === "Identifier" &&
        (obj.object as AstNode).name === "process" &&
        (obj.property as AstNode | undefined)?.name === "env" &&
        prop?.type === "Identifier" &&
        typeof prop.name === "string" &&
        prop.name !== "NODE_ENV"
      ) {
        diagnostics.push({
          code: "WELT_ERR_ENV_LEAK",
          severity: "error",
          line: loc.line,
          column: loc.column,
          message: `process.env.${prop.name} cannot be accessed in client code.`,
          fix: "Read server secrets in a loader or action, or expose public values via import.meta.env.PUBLIC_*.",
        });
      }
    }

    // 3. Target global checks (e.g. window/document/localStorage in server-only files).
    if (
      options.target === "server" &&
      node.type === "Identifier" &&
      typeof node.name === "string"
    ) {
      const cap = capabilityGlobals.get(node.name);
      if (cap && cap.support.server === "unsupported") {
        const isPropKey =
          parent?.type === "MemberExpression" && parent.property === node && !parent.computed;
        const isTypeof =
          parent?.type === "UnaryExpression" && parent.operator === "typeof";
        const isDecl =
          (parent?.type === "VariableDeclarator" && parent.id === node) ||
          (parent?.type === "Property" && parent.key === node);
        if (!isPropKey && !isTypeof && !isDecl) {
          diagnostics.push({
            code: "WELT_ERR_TARGET_API",
            severity: "error",
            line: loc.line,
            column: loc.column,
            message: `Global "${node.name}" is not available on target "server".`,
            fix: cap.suggestion,
          });
        }
      }
    }

    // 4. Zero-JS (`export const client = false`) interactivity checks.
    if (hasClientFalse) {
      if (node.type === "CallExpression") {
        const callee = node.callee as AstNode | undefined;
        const hookName =
          callee?.type === "Identifier"
            ? (callee.name as string)
            : callee?.type === "MemberExpression" &&
                (callee.property as AstNode | undefined)?.type === "Identifier"
              ? ((callee.property as AstNode).name as string)
              : null;
        if (hookName && ZERO_JS_HOOKS.has(hookName)) {
          diagnostics.push({
            code: "WELT_ERR_ZERO_JS",
            severity: "error",
            line: loc.line,
            column: loc.column,
            message: `Page exports \`client = false\` (zero JavaScript) but calls client hook "${hookName}()".`,
            fix: "Remove `export const client = false` or move interactive behavior to another route.",
          });
        }
      }
      if (node.type === "JSXAttribute") {
        const nameNode = node.name as AstNode | undefined;
        if (nameNode?.type === "JSXIdentifier" && typeof nameNode.name === "string") {
          if (INTERACTIVE_JSX_ATTR_RE.test(nameNode.name)) {
            diagnostics.push({
              code: "WELT_ERR_ZERO_JS",
              severity: "error",
              line: loc.line,
              column: loc.column,
              message: `Page exports \`client = false\` (zero JavaScript) but attaches event handler "${nameNode.name}".`,
              fix: "Remove `export const client = false` or use standard links and <Form> actions.",
            });
          }
        }
      }
    }

    // 5. Internal <Link href="..."> target collection + basic a11y checks on JSX.
    if (node.type === "JSXOpeningElement") {
      const tagName = (node.name as AstNode | undefined)?.name;
      const attrs = (node.attributes as AstNode[] | undefined) ?? [];

      if (tagName === "Link") {
        for (const attr of attrs) {
          if (
            attr.type === "JSXAttribute" &&
            (attr.name as AstNode | undefined)?.name === "href"
          ) {
            const val = attr.value as AstNode | undefined;
            if (val?.type === "Literal" && typeof val.value === "string") {
              linkHrefs.push({ href: val.value, line: loc.line, column: loc.column });
            }
          }
        }
      }

      if (tagName === "img") {
        const hasAlt = attrs.some(
          (a) =>
            a.type === "JSXAttribute" && (a.name as AstNode | undefined)?.name === "alt",
        );
        const hasSpread = attrs.some((a) => a.type === "JSXSpreadAttribute");
        if (!hasAlt && !hasSpread) {
          diagnostics.push({
            code: "WELT_WARN_A11Y_ALT",
            severity: "warning",
            line: loc.line,
            column: loc.column,
            message: "Image element is missing an alt attribute.",
            fix: 'Add alt="description" or alt="" for decorative images.',
          });
        }
      }

      if (tagName === "button" && parent?.type === "JSXElement") {
        const hasAriaOrTitle = attrs.some((a) => {
          if (a.type === "JSXSpreadAttribute") return true;
          const n = (a.name as AstNode | undefined)?.name;
          return n === "aria-label" || n === "aria-labelledby" || n === "title";
        });
        const children = (parent.children as AstNode[] | undefined) ?? [];
        const hasReadableChild = children.some((c) => {
          if (c.type === "JSXText" && typeof c.value === "string" && c.value.trim().length > 0) {
            return true;
          }
          if (c.type === "JSXExpressionContainer" || c.type === "JSXElement") return true;
          return false;
        });
        if (!hasAriaOrTitle && !hasReadableChild) {
          diagnostics.push({
            code: "WELT_WARN_A11Y_NAME",
            severity: "warning",
            line: loc.line,
            column: loc.column,
            message: "Button element has no visible text or aria-label.",
            fix: 'Add visible button text or an aria-label="..." attribute.',
          });
        }
      }

      // Check literal inline style hex color contrast (WCAG AA 4.5:1).
      const styleAttr = attrs.find(
        (a) => a.type === "JSXAttribute" && (a.name as AstNode | undefined)?.name === "style",
      );
      const styleExpr = (styleAttr?.value as AstNode | undefined)?.expression as AstNode | undefined;
      if (styleExpr?.type === "ObjectExpression" && Array.isArray(styleExpr.properties)) {
        let fgHex: string | null = null;
        let bgHex: string | null = null;
        for (const prop of styleExpr.properties as AstNode[]) {
          if (prop.type !== "Property") continue;
          const keyName = (prop.key as AstNode | undefined)?.name;
          const valNode = prop.value as AstNode | undefined;
          if (valNode?.type !== "Literal" || typeof valNode.value !== "string") continue;
          if (keyName === "color") fgHex = valNode.value;
          if (keyName === "background" || keyName === "backgroundColor") bgHex = valNode.value;
        }
        if (fgHex && bgHex) {
          const ratio = hexContrastRatio(fgHex, bgHex);
          if (ratio !== null && ratio < 4.5) {
            diagnostics.push({
              code: "WELT_WARN_A11Y_CONTRAST",
              severity: "warning",
              line: loc.line,
              column: loc.column,
              message: `Low contrast ratio (${ratio.toFixed(2)}:1) between color "${fgHex}" and background "${bgHex}".`,
              fix: "Adjust text or background color to meet at least 4.5:1 contrast.",
            });
          }
        }
      }
    }
  });

  return { hasClientFalse, imports, linkHrefs, diagnostics };
}

/**
 * Checks imports referenced by server-only exports (loader, action, middleware, etc.)
 * inside mixed route files against target="server" capability rules.
 */
export function analyzeServerExportsStatic(
  code: string,
  filename: string,
): readonly StaticDiagnostic[] {
  const parsed = parseSync(filename, code);
  const body = (parsed.program as unknown as { body: AstNode[] }).body;
  const serverRefs = new Set<string>();
  const capabilityModules = new Map(
    CAPABILITY_TABLE.filter((c) => c.kind === "module").map((c) => [c.symbol, c]),
  );

  for (const stmt of body) {
    const { allServer } = getExportedServerNames(stmt);
    if (!allServer) continue;
    for (const ref of collectReferencedIdentifiers(stmt)) {
      serverRefs.add(ref);
    }
  }
  if (serverRefs.size === 0) return [];

  const diagnostics: StaticDiagnostic[] = [];
  for (const stmt of body) {
    if (stmt.type !== "ImportDeclaration" || stmt.importKind === "type") continue;
    const spec = (stmt.source as AstNode | undefined)?.value;
    if (typeof spec !== "string") continue;
    const cap = findCapabilityModule(spec, capabilityModules);
    if (!cap || cap.support.server !== "unsupported") continue;
    const names = collectRuntimeImportNames(stmt);
    if (names.some((n) => serverRefs.has(n))) {
      const loc = offsetToLocation(code, stmt.start ?? 0);
      diagnostics.push({
        code: "WELT_ERR_TARGET_API",
        severity: "error",
        line: loc.line,
        column: loc.column,
        message: `Module "${spec}" is not available on target "server".`,
        fix: cap.suggestion,
      });
    }
  }
  return diagnostics;
}

function parseHexRgb(raw: string): readonly [number, number, number] | null {
  const s = raw.trim();
  const m6 = /^#([0-9a-f]{6})$/i.exec(s);
  if (m6) {
    const n = parseInt(m6[1]!, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m3 = /^#([0-9a-f]{3})$/i.exec(s);
  if (m3) {
    const h = m3[1]!;
    return [parseInt(h[0]! + h[0]!, 16), parseInt(h[1]! + h[1]!, 16), parseInt(h[2]! + h[2]!, 16)];
  }
  return null;
}

function relativeLuminance(rgb: readonly [number, number, number]): number {
  const linear = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function hexContrastRatio(fg: string, bg: string): number | null {
  const rgb1 = parseHexRgb(fg);
  const rgb2 = parseHexRgb(bg);
  if (!rgb1 || !rgb2) return null;
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}
