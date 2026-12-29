import { createElement, type ReactNode } from "react";
import type { CommonProps } from "./elements.js";
import type { SimulatorRenderNode, SimulatorRenderTree } from "./simulator.js";

// MARK: - Structured Native Error (preserves Swift file & line)

export interface NativeErrorDetails {
  readonly file: string;
  readonly line: number;
  readonly column?: number;
  readonly code?: string;
}

export class WeltNativeError extends Error {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly code: string;

  constructor(message: string, details: NativeErrorDetails) {
    super(message);
    this.name = "WeltNativeError";
    this.file = details.file;
    this.line = details.line;
    this.column = details.column ?? 1;
    this.code = details.code ?? "NATIVE_ERROR";
  }
}

// MARK: - Swift Source Analyzer (SwiftUI & UIKit views + async/throwing functions)

export interface SwiftPropDef {
  readonly name: string;
  readonly swiftType: string;
  readonly tsType: string;
  readonly optional: boolean;
  readonly defaultValue?: string;
}

export interface SwiftEventDef {
  readonly name: string;
  readonly swiftType: string;
  readonly argTypes: readonly string[];
}

export interface SwiftViewDef {
  readonly name: string;
  readonly kind: "swiftui" | "uikit";
  readonly props: readonly SwiftPropDef[];
  readonly events: readonly SwiftEventDef[];
  readonly acceptsChildren: boolean;
  readonly childrenPropName?: string;
  readonly line: number;
}

export interface SwiftFunctionDef {
  readonly name: string;
  readonly params: ReadonlyArray<{ readonly name: string; readonly swiftType: string; readonly tsType: string }>;
  readonly returnSwiftType: string;
  readonly returnTsType: string;
  readonly isAsync: boolean;
  readonly isThrows: boolean;
  readonly line: number;
}

export interface SwiftFileAnalysis {
  readonly filePath: string;
  readonly moduleName: string;
  readonly views: readonly SwiftViewDef[];
  readonly primaryView: SwiftViewDef | null;
  readonly functions: readonly SwiftFunctionDef[];
}

export function mapSwiftTypeToTs(rawSwiftType: string): string {
  const s = rawSwiftType.trim();
  if (s.endsWith("?")) {
    return `${mapSwiftTypeToTs(s.slice(0, -1))} | undefined`;
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    const colonIdx = findTopLevelChar(inner, ":");
    if (colonIdx >= 0) {
      const k = mapSwiftTypeToTs(inner.slice(0, colonIdx));
      const v = mapSwiftTypeToTs(inner.slice(colonIdx + 1));
      return `Readonly<Record<${k === "string" || k === "number" ? k : "string"}, ${v}>>`;
    }
    return `readonly (${mapSwiftTypeToTs(inner)})[]`;
  }
  switch (s) {
    case "String":
    case "Substring":
    case "URL":
    case "UUID":
      return "string";
    case "Int":
    case "Int8":
    case "Int16":
    case "Int32":
    case "Int64":
    case "UInt":
    case "UInt8":
    case "UInt16":
    case "UInt32":
    case "UInt64":
    case "Float":
    case "Double":
    case "CGFloat":
    case "TimeInterval":
      return "number";
    case "Bool":
      return "boolean";
    case "Void":
    case "()":
      return "void";
    case "Data":
      return "Uint8Array";
    case "Any":
    case "AnyObject":
      return "unknown";
    default:
      return "Record<string, unknown>";
  }
}

function findTopLevelChar(text: string, ch: string): number {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "(" || c === "[" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === ">") depth--;
    else if (depth === 0 && c === ch) return i;
  }
  return -1;
}

function splitTopLevel(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "(" || c === "[" || c === "<") depth++;
    else if (c === ")" || c === "]" || c === ">") depth--;
    else if (depth === 0 && c === sep) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail.length > 0) out.push(tail);
  return out;
}

function extractBraceBlock(source: string, openBraceIndex: number): { body: string; endIndex: number } {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openBraceIndex; i < source.length; i++) {
    const c = source[i]!;
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        return { body: source.slice(openBraceIndex + 1, i), endIndex: i };
      }
    }
  }
  return { body: source.slice(openBraceIndex + 1), endIndex: source.length };
}

function lineNumberAt(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function parseClosureArgs(swiftType: string): string[] | null {
  let s = swiftType.trim();
  if (s.startsWith("@escaping")) s = s.slice("@escaping".length).trim();
  if (s.startsWith("(") && s.endsWith(")?")) {
    s = s.slice(1, -2).trim();
  } else if (s.endsWith("?")) {
    s = s.slice(0, -1).trim();
  }
  const arrow = s.indexOf("->");
  if (arrow < 0) return null;
  const lhs = s.slice(0, arrow).trim();
  const rhs = s.slice(arrow + 2).trim();
  if (rhs !== "Void" && rhs !== "()") return null;
  if (!lhs.startsWith("(") || !lhs.endsWith(")")) return null;
  const inner = lhs.slice(1, -1).trim();
  if (inner.length === 0) return [];
  return splitTopLevel(inner, ",").map((arg) => {
    const colon = findTopLevelChar(arg, ":");
    const typePart = colon >= 0 ? arg.slice(colon + 1).trim() : arg;
    return mapSwiftTypeToTs(typePart);
  });
}

function parseTypeMemberDecls(body: string, kind: "swiftui" | "uikit"): {
  props: SwiftPropDef[];
  events: SwiftEventDef[];
  acceptsChildren: boolean;
  childrenPropName?: string;
} {
  const props: SwiftPropDef[] = [];
  const events: SwiftEventDef[] = [];
  let acceptsChildren = false;
  let childrenPropName: string | undefined;

  let braceDepth = 0;
  for (const rawLine of body.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    const openDelta = (trimmed.match(/\{/g) ?? []).length;
    const closeDelta = (trimmed.match(/\}/g) ?? []).length;

    if (braceDepth === 0 && trimmed.length > 0 && !trimmed.startsWith("//")) {
      // Skip private/fileprivate, @State, @Environment, @FocusState, @ObservedObject, computed `var body`
      const isPrivate = /\b(private|fileprivate)\b/.test(trimmed);
      const isInternalWrapper = /@(State|Environment|FocusState|ObservedObject|StateObject|AppStorage|SceneStorage)\b/.test(
        trimmed,
      );
      if (!isPrivate && !isInternalWrapper) {
        const isViewBuilder = trimmed.includes("@ViewBuilder");
        const declMatch =
          /(?:^|\s)(?:let|var)\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*([^={]+?)(?:\s*=\s*([^{]+))?(?:\s*\{|$)/.exec(
            trimmed,
          );
        if (declMatch) {
          const name = declMatch[1]!;
          const rawType = declMatch[2]!.trim();
          const defaultVal = declMatch[3]?.trim();
          const isComputed = trimmed.includes("{") && !defaultVal;

          if (name === "body" || (isComputed && !isViewBuilder)) {
            // Skip computed property
          } else if (
            isViewBuilder ||
            rawType.includes("-> Content") ||
            rawType.includes("-> AnyView") ||
            (kind === "uikit" && (name === "children" || name === "childrenContainer") && rawType.includes("UIView"))
          ) {
            acceptsChildren = true;
            childrenPropName = name;
          } else {
            const closureArgs = parseClosureArgs(rawType);
            if (closureArgs !== null) {
              events.push({ name, swiftType: rawType, argTypes: closureArgs });
            } else {
              const isOpt = rawType.endsWith("?") || defaultVal !== undefined;
              const baseSwiftType = rawType.endsWith("?") ? rawType.slice(0, -1).trim() : rawType;
              props.push({
                name,
                swiftType: rawType,
                tsType: mapSwiftTypeToTs(baseSwiftType),
                optional: isOpt,
                defaultValue: defaultVal,
              });
            }
          }
        }
      }
    }

    braceDepth += openDelta - closeDelta;
    if (braceDepth < 0) braceDepth = 0;
  }

  return { props, events, acceptsChildren, childrenPropName };
}

export function parseSwiftFile(source: string, filePath: string): SwiftFileAnalysis {
  const baseName = filePath.split(/[\\/]/).pop() ?? "SwiftView.swift";
  const moduleName = baseName.replace(/\.swift$/i, "");
  const views: SwiftViewDef[] = [];
  const functions: SwiftFunctionDef[] = [];

  // 1. Discover SwiftUI structs (`struct Foo: View`) and UIKit classes (`class Foo: UIView / UIViewController`)
  const typeRe =
    /(?:^|\n)[ \t]*(?:public\s+|open\s+|internal\s+)?(?:final\s+)?(struct|class)\s+([A-Za-z_][A-Za-z0-9_]*)(?:<[^>]+>)?\s*:\s*([^{\n]+)\{/g;
  let m: RegExpExecArray | null;
  while ((m = typeRe.exec(source)) !== null) {
    const keyword = m[1]!;
    const name = m[2]!;
    const conformances = m[3]!.split(",").map((c) => c.trim());
    const isSwiftUI = keyword === "struct" && conformances.some((c) => c === "View" || c.endsWith(".View"));
    const isUIKit =
      keyword === "class" &&
      conformances.some((c) => c === "UIView" || c === "UIViewController" || c.endsWith(".UIView"));
    if (!isSwiftUI && !isUIKit) continue;

    const kind: "swiftui" | "uikit" = isSwiftUI ? "swiftui" : "uikit";
    const openIdx = m.index + m[0].lastIndexOf("{");
    const { body } = extractBraceBlock(source, openIdx);
    const parsed = parseTypeMemberDecls(body, kind);
    views.push({
      name,
      kind,
      props: parsed.props,
      events: parsed.events,
      acceptsChildren: parsed.acceptsChildren,
      childrenPropName: parsed.childrenPropName,
      line: lineNumberAt(source, m.index),
    });
  }

  // 2. Discover top-level exported Swift functions (`public func foo(...) async throws -> T`)
  const fnRe =
    /(?:^|\n)[ \t]*(?:public\s+)?func\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(async\s+)?(throws\s+)?(?:->\s*([^{\n]+))?\{/g;
  while ((m = fnRe.exec(source)) !== null) {
    // Only include top-level functions (brace depth 0 before match)
    const prefix = source.slice(0, m.index);
    const opens = (prefix.match(/\{/g) ?? []).length;
    const closes = (prefix.match(/\}/g) ?? []).length;
    if (opens !== closes) continue;

    const fnName = m[1]!;
    const rawParams = m[2]!.trim();
    const isAsync = Boolean(m[3]);
    const isThrows = Boolean(m[4]);
    const retSwift = (m[5] ?? "Void").trim();
    const params =
      rawParams.length === 0
        ? []
        : splitTopLevel(rawParams, ",").map((p, idx) => {
            const colon = findTopLevelChar(p, ":");
            if (colon < 0) return { name: `arg${idx}`, swiftType: "Any", tsType: "unknown" };
            const labelPart = p.slice(0, colon).trim().split(/\s+/).pop() ?? `arg${idx}`;
            const typePart = p.slice(colon + 1).split("=")[0]!.trim();
            return { name: labelPart, swiftType: typePart, tsType: mapSwiftTypeToTs(typePart) };
          });

    functions.push({
      name: fnName,
      params,
      returnSwiftType: retSwift,
      returnTsType: mapSwiftTypeToTs(retSwift),
      isAsync,
      isThrows,
      line: lineNumberAt(source, m.index),
    });
  }

  const primaryView = views.find((v) => v.name === moduleName) ?? views[0] ?? null;
  return { filePath, moduleName, views, primaryView, functions };
}

/** Generates strict TypeScript `.d.ts` declarations directly from a `.swift` source file (zero `any`). */
export function generateSwiftDts(analysis: SwiftFileAnalysis): string {
  const lines: string[] = [
    `// Generated by Welt from ${analysis.filePath}`,
    `import type { ReactElement, ReactNode } from "react";`,
    `import type { CommonProps } from "welt/native";`,
    "",
  ];

  if (analysis.primaryView) {
    const v = analysis.primaryView;
    lines.push(`export interface ${v.name}Props extends Omit<CommonProps, "children"> {`);
    for (const p of v.props) {
      lines.push(`  readonly ${p.name}${p.optional ? "?" : ""}: ${p.tsType};`);
    }
    for (const e of v.events) {
      const argSig = e.argTypes.map((t, idx) => `arg${idx}: ${t}`).join(", ");
      lines.push(`  readonly ${e.name}?: (${argSig}) => void;`);
    }
    if (v.acceptsChildren) {
      lines.push(`  readonly children?: ReactNode;`);
    }
    lines.push("}");
    lines.push("");
    lines.push(`export default function ${v.name}(props: ${v.name}Props): ReactElement;`);
    lines.push("");
  }

  for (const fn of analysis.functions) {
    const paramSig = fn.params.map((p) => `${p.name}: ${p.tsType}`).join(", ");
    lines.push(`export function ${fn.name}(${paramSig}): Promise<${fn.returnTsType}>;`);
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

/** Emits the JS runtime stub for `import Card from "./Card.swift"`. */
export function generateSwiftJsStub(
  analysis: SwiftFileAnalysis,
  swiftSource: string,
  nativeImportPath = "welt/native",
): string {
  const lines: string[] = [
    `import { createElement } from "react";`,
    `import { SwiftView, invokeNativeFunction } from ${JSON.stringify(nativeImportPath)};`,
    `const __SWIFT_SOURCE = ${JSON.stringify(swiftSource)};`,
  ];

  if (analysis.primaryView) {
    const v = analysis.primaryView;
    const propNames = JSON.stringify(v.props.map((p) => p.name));
    const eventNames = JSON.stringify(v.events.map((e) => e.name));
    lines.push(`const __PROP_NAMES = new Set(${propNames});`);
    lines.push(`const __EVENT_NAMES = new Set(${eventNames});`);
    lines.push(`export default function ${v.name}(props) {`);
    lines.push(`  const swiftProps = {};`);
    lines.push(`  const eventHandlers = {};`);
    lines.push(`  const hostProps = {};`);
    lines.push(`  for (const [k, val] of Object.entries(props || {})) {`);
    lines.push(`    if (k === "children") continue;`);
    lines.push(`    if (__PROP_NAMES.has(k)) swiftProps[k] = val;`);
    lines.push(`    else if (__EVENT_NAMES.has(k) && typeof val === "function") eventHandlers[k] = val;`);
    lines.push(`    else hostProps[k] = val;`);
    lines.push(`  }`);
    lines.push(`  return createElement(SwiftView, {`);
    lines.push(`    ...hostProps,`);
    lines.push(`    moduleName: ${JSON.stringify(analysis.moduleName)},`);
    lines.push(`    typeName: ${JSON.stringify(v.name)},`);
    lines.push(`    viewKind: ${JSON.stringify(v.kind)},`);
    lines.push(`    swiftSource: __SWIFT_SOURCE,`);
    lines.push(`    swiftProps,`);
    lines.push(`    onSwiftEvent: (ev) => {`);
    lines.push(`      const fn = eventHandlers[ev.name];`);
    lines.push(`      if (fn) fn(...(Array.isArray(ev.args) ? ev.args : []));`);
    lines.push(`    },`);
    lines.push(`  }, props?.children);`);
    lines.push(`}`);
  }

  for (const fn of analysis.functions) {
    const args = fn.params.map((p) => p.name).join(", ");
    lines.push(
      `export function ${fn.name}(${args}) { return invokeNativeFunction(${JSON.stringify(`${analysis.moduleName}.${fn.name}`)}, [${args}]); }`,
    );
  }

  return `${lines.join("\n")}\n`;
}

/** Generates Swift host registration glue (`WeltGeneratedSwiftRegistry.swift`) for Xcode builds. */
export function generateSwiftHostGlue(analyses: readonly SwiftFileAnalysis[]): string {
  const lines: string[] = [
    "// Generated by Welt — registers user .swift views and native functions with WeltSwiftRegistry",
    "#if canImport(UIKit)",
    "import SwiftUI",
    "import UIKit",
    "import WeltHost",
    "",
    "public enum WeltGeneratedSwiftRegistry {",
    "    public static func registerAll() {",
  ];

  for (const a of analyses) {
    for (const v of a.views) {
      if (v.kind === "swiftui") {
        const initArgs: string[] = [];
        for (const p of v.props) {
          if (p.tsType === "string") {
            initArgs.push(`${p.name}: ctx.string(${JSON.stringify(p.name)})`);
          } else if (p.tsType === "boolean") {
            initArgs.push(`${p.name}: ctx.bool(${JSON.stringify(p.name)})`);
          } else if (p.swiftType.startsWith("Int")) {
            initArgs.push(`${p.name}: ctx.int(${JSON.stringify(p.name)})`);
          } else if (p.tsType === "number") {
            initArgs.push(`${p.name}: ctx.double(${JSON.stringify(p.name)})`);
          }
        }
        for (const e of v.events) {
          const closureParams = e.argTypes.map((_, i) => `a${i}`).join(", ");
          const closureHead = closureParams ? `{ ${closureParams} in ` : "{ ";
          const argsList = e.argTypes.map((_, i) => `a${i}`).join(", ");
          initArgs.push(`${e.name}: ${closureHead}ctx.emit(${JSON.stringify(e.name)}, [${argsList}]) }`);
        }
        if (v.acceptsChildren) {
          initArgs.push(`${v.childrenPropName ?? "content"}: { ctx.childrenSlot }`);
        }
        lines.push(`        WeltSwiftRegistry.shared.registerSwiftUIView(name: ${JSON.stringify(v.name)}) { ctx in`);
        lines.push(`            AnyView(${v.name}(${initArgs.join(", ")}))`);
        lines.push("        }");
      } else {
        lines.push(`        WeltSwiftRegistry.shared.registerUIKitView(name: ${JSON.stringify(v.name)}, make: { ctx in`);
        lines.push(`            let view = ${v.name}()`);
        for (const p of v.props) {
          if (p.tsType === "string") lines.push(`            view.${p.name} = ctx.string(${JSON.stringify(p.name)})`);
          else if (p.tsType === "boolean") lines.push(`            view.${p.name} = ctx.bool(${JSON.stringify(p.name)})`);
          else if (p.swiftType.startsWith("Int")) lines.push(`            view.${p.name} = ctx.int(${JSON.stringify(p.name)})`);
          else if (p.tsType === "number") lines.push(`            view.${p.name} = ctx.double(${JSON.stringify(p.name)})`);
        }
        for (const e of v.events) {
          const closureParams = e.argTypes.map((_, i) => `a${i}`).join(", ");
          const closureHead = closureParams ? `{ ${closureParams} in ` : "{ ";
          const argsList = e.argTypes.map((_, i) => `a${i}`).join(", ");
          lines.push(`            view.${e.name} = ${closureHead}ctx.emit(${JSON.stringify(e.name)}, [${argsList}]) }`);
        }
        if (v.acceptsChildren && v.childrenPropName) {
          lines.push(`            view.${v.childrenPropName} = ctx.childrenContainer`);
        }
        lines.push("            return view");
        lines.push("        })");
      }
    }

    for (const fn of a.functions) {
      const regName = `${a.moduleName}.${fn.name}`;
      lines.push(`        WeltSwiftRegistry.shared.registerNativeFunction(name: ${JSON.stringify(regName)}) { args in`);
      const callArgs = fn.params.map((p, idx) => {
        if (p.tsType === "string") return `${p.name}: (args[${idx}] as? String) ?? ""`;
        if (p.tsType === "boolean") return `${p.name}: (args[${idx}] as? NSNumber)?.boolValue ?? false`;
        if (p.swiftType.startsWith("Int")) return `${p.name}: (args[${idx}] as? NSNumber)?.intValue ?? 0`;
        return `${p.name}: (args[${idx}] as? NSNumber)?.doubleValue ?? 0`;
      });
      const prefix = `${fn.isThrows ? "try " : ""}${fn.isAsync ? "await " : ""}`;
      lines.push(`            return ${prefix}${fn.name}(${callArgs.join(", ")})`);
      lines.push("        }");
    }
  }

  lines.push("    }");
  lines.push("}");
  lines.push("#endif");
  return `${lines.join("\n")}\n`;
}

// MARK: - `"use native"` Module Transformer

export interface UseNativeTransformResult {
  readonly isNative: boolean;
  readonly exportedFunctions: readonly string[];
  readonly code: string;
}

export function transformUseNativeModule(
  source: string,
  moduleId: string,
  nativeImportPath = "welt/native",
): UseNativeTransformResult {
  const hasFileDirective = /^\s*(?:\/\/[^\n]*\n|\s)*["']use native["']\s*;?/.test(source);
  const fnRe = /export\s+(?:async\s+)?function\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)[^{]*\{/g;
  const exportedFunctions: string[] = [];
  let m: RegExpExecArray | null;

  while ((m = fnRe.exec(source)) !== null) {
    const fnName = m[1]!;
    const openIdx = m.index + m[0].lastIndexOf("{");
    const { body } = extractBraceBlock(source, openIdx);
    const fnHasDirective = /^\s*["']use native["']\s*;?/.test(body);
    if (hasFileDirective || fnHasDirective) {
      exportedFunctions.push(fnName);
    }
  }

  if (!hasFileDirective && exportedFunctions.length === 0) {
    return { isNative: false, exportedFunctions: [], code: source };
  }

  const normalizedId = moduleId.replace(/\\/g, "/");
  const lines: string[] = [
    `import { invokeNativeFunction } from ${JSON.stringify(nativeImportPath)};`,
  ];
  for (const fnName of exportedFunctions) {
    lines.push(
      `export function ${fnName}(...args) { return invokeNativeFunction(${JSON.stringify(`${normalizedId}#${fnName}`)}, args); }`,
    );
  }
  return { isNative: true, exportedFunctions, code: `${lines.join("\n")}\n` };
}

// MARK: - Bundler Plugins (esbuild & Vite) for `import Card from "./Card.swift"` and `"use native"`

export function createSwiftEsbuildPlugin(nativeImportPath = "welt/native") {
  return {
    name: "welt-swift-files",
    setup(build: {
      onLoad(
        opts: { filter: RegExp },
        cb: (args: { path: string }) => Promise<{ contents: string; loader: "js" | "ts" } | null>,
      ): void;
    }) {
      build.onLoad({ filter: /\.swift$/ }, async (args) => {
        const fsSpec = ["node", "fs"].join(":");
        const fs = (await import(/* @vite-ignore */ fsSpec)) as typeof import("node:fs");
        const src = fs.readFileSync(args.path, "utf8");
        const analysis = parseSwiftFile(src, args.path);
        return { contents: generateSwiftJsStub(analysis, src, nativeImportPath), loader: "js" };
      });
    },
  };
}

export function createSwiftVitePlugin(nativeImportPath = "welt/native") {
  return {
    name: "welt:swift-files",
    enforce: "pre" as const,
    async transform(code: string, id: string) {
      const cleanId = id.split("?")[0]!;
      if (cleanId.endsWith(".swift")) {
        const analysis = parseSwiftFile(code, cleanId);
        return { code: generateSwiftJsStub(analysis, code, nativeImportPath), map: null };
      }
      if (/\.(ts|tsx|js|jsx|mts|mjs)$/.test(cleanId) && code.includes("use native")) {
        const res = transformUseNativeModule(code, cleanId, nativeImportPath);
        if (res.isNative) {
          return { code: res.code, map: null };
        }
      }
      return null;
    },
  };
}

// MARK: - Runtime `"use native"` Function Dispatcher

type SimulatorNativeFn = (...args: unknown[]) => unknown | Promise<unknown>;
const simulatorNativeFns = new Map<string, SimulatorNativeFn>();

export function registerSimulatorNativeFunction(name: string, fn: SimulatorNativeFn): void {
  simulatorNativeFns.set(name, fn);
}

export function clearSimulatorNativeFunctions(): void {
  simulatorNativeFns.clear();
}

export async function invokeNativeFunction<T = unknown>(
  name: string,
  args: readonly unknown[] = [],
): Promise<T> {
  const g = globalThis as Record<string, unknown>;
  const bridge = g["__weltInvokeNative"] as
    | ((
        fnName: string,
        argsJSON: string,
        resolve: (val: unknown) => void,
        reject: (err: Record<string, unknown>) => void,
      ) => void)
    | undefined;

  if (typeof bridge === "function") {
    return new Promise<T>((resolve, reject) => {
      bridge(
        name,
        JSON.stringify(args),
        (val) => resolve(val as T),
        (errObj) => {
          const msg = typeof errObj?.["message"] === "string" ? errObj["message"] : String(errObj);
          const file = typeof errObj?.["file"] === "string" ? errObj["file"] : "native.swift";
          const line = typeof errObj?.["line"] === "number" ? errObj["line"] : 0;
          const column = typeof errObj?.["column"] === "number" ? errObj["column"] : 1;
          const code = typeof errObj?.["code"] === "string" ? errObj["code"] : "NATIVE_ERROR";
          reject(new WeltNativeError(msg, { file, line, column, code }));
        },
      );
    });
  }

  const simFn = simulatorNativeFns.get(name);
  if (simFn) {
    return (await simFn(...args)) as T;
  }

  throw new WeltNativeError(`Native function "${name}" is not registered.`, {
    file: "swift-bridge.ts",
    line: 1,
    code: "UNKNOWN_NATIVE_FUNCTION",
  });
}

// MARK: - React <SwiftView> Component

export interface SwiftViewEvent {
  readonly name: string;
  readonly args: readonly unknown[];
}

export interface SwiftViewProps extends CommonProps {
  readonly moduleName: string;
  readonly typeName: string;
  readonly viewKind?: "swiftui" | "uikit";
  readonly swiftSource?: string;
  readonly swiftProps?: Readonly<Record<string, unknown>>;
  readonly onSwiftEvent?: (event: SwiftViewEvent) => void;
}

export function SwiftView(props: SwiftViewProps) {
  return createElement("welt-swiftview", props);
}

// MARK: - Simulator SwiftUI Engine Adapter (runs real `.swift` files through our simulator's WASM engine)

export interface SimulatorSwiftEvaluation {
  readonly renderNodes: readonly SimulatorRenderNode[];
  readonly elements: ReadonlyArray<{
    readonly label: string;
    readonly role: string;
    readonly kind: string;
    readonly interactive: boolean;
    readonly actionEvent?: { readonly name: string; readonly args: readonly unknown[] };
    readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  }>;
}

export interface SimulatorSwiftEngine {
  evaluateSwiftView(input: {
    readonly swiftSource: string;
    readonly typeName: string;
    readonly props: Readonly<Record<string, unknown>>;
    readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
    readonly appearance: "light" | "dark";
  }): SimulatorSwiftEvaluation;
}

interface SwiftSimWasmExports {
  memory: WebAssembly.Memory;
  sim_alloc(len: number): number;
  sim_free(ptr: number, len: number): void;
  sim_create(cfgPtr: number, cfgLen: number): number;
  sim_destroy(handle: number): void;
  sim_load_files(handle: number, jsonPtr: number, jsonLen: number): bigint;
}

const swiftTextEncoder = new TextEncoder();
const swiftTextDecoder = new TextDecoder("utf-8");

function formatSwiftLiteral(val: unknown): string {
  if (typeof val === "string") return JSON.stringify(val);
  if (typeof val === "number" && Number.isFinite(val)) return String(val);
  if (typeof val === "boolean") return val ? "true" : "false";
  if (Array.isArray(val)) return `[${val.map(formatSwiftLiteral).join(", ")}]`;
  return '""';
}

function extractButtonCallbacks(
  swiftSource: string,
  props: Readonly<Record<string, unknown>>,
): Map<string, { name: string; args: unknown[] }> {
  const map = new Map<string, { name: string; args: unknown[] }>();
  const btnRe = /Button\(\s*"([^"]+)"\s*\)\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = btnRe.exec(swiftSource)) !== null) {
    const label = m[1]!;
    const body = m[2]!;
    const callMatch = /([A-Za-z_][A-Za-z0-9_]*)\??\(([^)]*)\)/.exec(body);
    if (callMatch) {
      const eventName = callMatch[1]!;
      const rawArgs = callMatch[2]!.trim();
      const args =
        rawArgs.length === 0
          ? []
          : splitTopLevel(rawArgs, ",").map((expr) => {
              if (expr.startsWith('"') && expr.endsWith('"')) return expr.slice(1, -1);
              if (expr in props) return props[expr];
              const num = Number(expr);
              return Number.isFinite(num) ? num : expr;
            });
      map.set(label, { name: eventName, args });
    }
  }
  return map;
}

function buildRunnableSwiftHarness(
  swiftSource: string,
  typeName: string,
  props: Readonly<Record<string, unknown>>,
): string {
  const analysis = parseSwiftFile(swiftSource, `${typeName}.swift`);
  const viewDef = analysis.views.find((v) => v.name === typeName) ?? analysis.primaryView;

  // Rewrite generic `<Content: View>` / `@ViewBuilder` slots so the SwiftUI engine instantiates cleanly
  let runnable = swiftSource
    .replace(new RegExp(`struct\\s+${typeName}\\s*<[^>]+>\\s*:\\s*View`), `struct ${typeName}: View`)
    .replace(/@ViewBuilder[^\n]*\n/g, "")
    .replace(/^\s*(?:public\s+)?(?:var|let)\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*\([^)]*\)\s*->\s*Void\??[^\n]*\n/gm, "")
    .replace(/^\s*(?:public\s+)?(?:var|let)\s+[A-Za-z_][A-Za-z0-9_]*\s*:\s*\(\([^)]*\)\s*->\s*Void\)\?[^\n]*\n/gm, "");

  // Substitute closure invocations inside Button actions with harmless no-op so SwiftUI parses cleanly
  if (viewDef) {
    for (const ev of viewDef.events) {
      runnable = runnable.replace(new RegExp(`${ev.name}\\??\\([^)]*\\)`, "g"), "_ = ()");
    }
  }

  const argList: string[] = [];
  if (viewDef) {
    for (const p of viewDef.props) {
      if (p.name in props && props[p.name] !== undefined) {
        argList.push(`${p.name}: ${formatSwiftLiteral(props[p.name])}`);
      } else if (!p.optional) {
        const fallback = p.tsType === "number" ? 0 : p.tsType === "boolean" ? false : "";
        argList.push(`${p.name}: ${formatSwiftLiteral(fallback)}`);
      }
    }
  }

  return `${runnable}

struct ContentView: View {
    var body: some View {
        ${typeName}(${argList.join(", ")})
    }
}
`;
}

/**
 * Connects a `.swift` SwiftUI view to our simulator's WASM engine (`sim_create` + `sim_load_files`)
 * so `import Card from "./Card.swift"` executes through the exact same SwiftUI engine without Xcode.
 */
export async function createWasmSwiftEngine(wasmBytes: Uint8Array): Promise<SimulatorSwiftEngine> {
  const copy = new Uint8Array(wasmBytes.byteLength);
  copy.set(wasmBytes);
  const { instance } = await WebAssembly.instantiate(copy, {});
  const ex = instance.exports as unknown as SwiftSimWasmExports;

  const withJson = <T>(val: unknown, fn: (ptr: number, len: number) => T): T => {
    const bytes = swiftTextEncoder.encode(JSON.stringify(val));
    const ptr = ex.sim_alloc(bytes.byteLength) >>> 0;
    try {
      new Uint8Array(ex.memory.buffer, ptr, bytes.byteLength).set(bytes);
      return fn(ptr, bytes.byteLength);
    } finally {
      ex.sim_free(ptr, bytes.byteLength);
    }
  };

  const readJson = <T>(packed: bigint): T => {
    const u = BigInt.asUintN(64, packed);
    const ptr = Number((u >> 32n) & 0xffff_ffffn);
    const len = Number(u & 0xffff_ffffn);
    if (ptr === 0 || len === 0) throw new Error("Simulator WASM returned empty SwiftUI render tree");
    try {
      const slice = new Uint8Array(ex.memory.buffer, ptr, len).slice();
      return JSON.parse(swiftTextDecoder.decode(slice)) as T;
    } finally {
      ex.sim_free(ptr, len);
    }
  };

  return {
    evaluateSwiftView({ swiftSource, typeName, props, frame, appearance }) {
      const combined = buildRunnableSwiftHarness(swiftSource, typeName, props);
      const callbacks = extractButtonCallbacks(swiftSource, props);

      const handle = withJson(
        {
          deviceId: "iphone-16",
          hardware: { appearance },
        },
        (p, l) => ex.sim_create(p, l),
      ) >>> 0;

      if (handle === 0) {
        return { renderNodes: [], elements: [] };
      }

      try {
        const tree = readJson<SimulatorRenderTree>(
          withJson([{ path: "App.swift", content: combined }], (p, l) => ex.sim_load_files(handle, p, l)),
        );

        const elements: Array<{
          readonly label: string;
          readonly role: string;
          readonly kind: string;
          readonly interactive: boolean;
          readonly actionEvent?: { readonly name: string; readonly args: readonly unknown[] };
          readonly frame: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
        }> = [];

        const translateNode = (node: SimulatorRenderNode): SimulatorRenderNode => {
          const translatedFrame = {
            x: frame.x + node.frame.x,
            y: frame.y + node.frame.y,
            width: Math.min(frame.width, node.frame.width),
            height: Math.min(frame.height, node.frame.height),
          };
          const k = String(node.kind?.["kind"] ?? "");
          if (k === "text" && typeof node.kind?.["content"] === "string") {
            const content = node.kind["content"];
            if (content.length > 0) {
              elements.push({
                label: content,
                role: "text",
                kind: "SwiftText",
                interactive: false,
                frame: translatedFrame,
              });
            }
          } else if (k === "button") {
            const lbl = String(node.kind?.["label"] ?? "");
            elements.push({
              label: lbl,
              role: "button",
              kind: "SwiftButton",
              interactive: true,
              actionEvent: callbacks.get(lbl),
              frame: translatedFrame,
            });
          }
          return {
            ...node,
            frame: translatedFrame,
            children: Array.isArray(node.children) ? node.children.map(translateNode) : [],
          };
        };

        const translatedRoot = translateNode(tree.root);
        return {
          renderNodes: translatedRoot.children.length > 0 ? translatedRoot.children : [translatedRoot],
          elements,
        };
      } finally {
        ex.sim_destroy(handle);
      }
    },
  };
}
