import { resolve } from "node:path";
import type { Readable, Writable } from "node:stream";
import { runCheck } from "../cli/check.js";
import { loadWeltConfig } from "../config.js";
import {
  createDriveSession,
  type DriveCommandResponse,
  type DriveDelta,
  type DriveSession,
} from "../drive/session.js";
import { verifyProject } from "../verify/index.js";
import { frameUntrustedPageData, WELT_MCP_TOOLS } from "./tools.js";

export interface McpServerOptions {
  readonly root: string;
  readonly url?: string;
  readonly input?: Readable;
  readonly output?: Writable;
  readonly width?: number;
  readonly height?: number;
}

interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

interface McpContentBlock {
  readonly type: "text" | "image";
  readonly text?: string;
  readonly data?: string;
  readonly mimeType?: string;
}

interface McpToolCallResult {
  readonly content: readonly McpContentBlock[];
  readonly isError?: boolean;
}

const MAX_RPC_BYTES = 1024 * 1024;

function summarizeDelta(delta: DriveDelta | undefined): string {
  if (!delta) return "";
  const lines: string[] = [];
  const r = delta.router;
  lines.push(
    `ROUTER: ${r.pathname}${r.search}${r.hash} (routeId=${r.routeId ?? "none"}, hydrated=${r.hydrated}${r.openSheet ? `, sheet="${r.openSheet}"` : ""})`,
  );
  if (delta.errorsSinceLast.length > 0) {
    lines.push(
      "ERRORS_SINCE_LAST:\n" +
        delta.errorsSinceLast
          .slice(0, 10)
          .map((e) => `  - ${e.message.slice(0, 160)}`)
          .join("\n"),
    );
  }
  if (delta.consoleSinceLast.length > 0) {
    lines.push(
      "CONSOLE_SINCE_LAST:\n" +
        delta.consoleSinceLast
          .slice(0, 15)
          .map((c) => `  [${c.type}] ${c.text.slice(0, 140)}`)
          .join("\n"),
    );
  }
  if (delta.requestsSinceLast.length > 0) {
    lines.push(
      "REQUESTS_SINCE_LAST:\n" +
        delta.requestsSinceLast
          .slice(0, 20)
          .map(
            (q) =>
              `  ${q.method} ${q.url.slice(0, 140)} -> ${q.failed ? `FAILED(${q.errorText ?? "err"})` : (q.status ?? "pending")}`,
          )
          .join("\n"),
    );
  }
  return lines.join("\n");
}

function formatDriveAnswer(
  res: DriveCommandResponse,
  sessionInfo: { readonly url: string; readonly source: string },
): McpToolCallResult {
  const metaHeader = `APP: ${sessionInfo.url} (source: ${sessionInfo.source}) | STATUS: ${res.ok ? "OK" : res.code}`;
  if (!res.ok) {
    const errBody = [
      res.message ?? `Command ${res.cmd} failed.`,
      summarizeDelta(res.delta),
    ]
      .filter(Boolean)
      .join("\n");
    return {
      isError: true,
      content: [{ type: "text", text: `${metaHeader}\n${frameUntrustedPageData(errBody)}` }],
    };
  }

  const pageBodyParts: string[] = [];
  if (res.description?.text) pageBodyParts.push(res.description.text);
  if (res.styles) pageBodyParts.push(`STYLES:\n${JSON.stringify(res.styles, null, 2)}`);
  const deltaText = summarizeDelta(res.delta);
  if (deltaText) pageBodyParts.push(deltaText);

  const blocks: McpContentBlock[] = [
    {
      type: "text",
      text: `${metaHeader}\n${frameUntrustedPageData(pageBodyParts.join("\n\n"))}`,
    },
  ];

  if (res.pngBase64) {
    blocks.push({
      type: "image",
      data: res.pngBase64,
      mimeType: "image/png",
    });
  }

  return { content: blocks };
}

export interface WeltMcpController {
  handleMessage(req: JsonRpcRequest): Promise<Record<string, unknown> | null>;
  close(): Promise<void>;
}

/**
 * Core MCP JSON-RPC handler (can be driven over stdio or directly in unit tests).
 */
export function createWeltMcpController(options: {
  readonly root: string;
  readonly url?: string;
  readonly width?: number;
  readonly height?: number;
}): WeltMcpController {
  const absRoot = resolve(options.root);
  let sessionPromise: Promise<DriveSession> | null = null;

  const getSession = (): Promise<DriveSession> => {
    if (!sessionPromise) {
      sessionPromise = createDriveSession({
        root: absRoot,
        url: options.url,
        width: options.width,
        height: options.height,
      });
    }
    return sessionPromise;
  };

  const callTool = async (
    name: string,
    args: Record<string, unknown>,
  ): Promise<McpToolCallResult> => {
    switch (name) {
      case "welt_open": {
        const session = await getSession();
        if (typeof args.width === "number" && typeof args.height === "number") {
          await session.execute({ cmd: "viewport", width: args.width, height: args.height });
        }
        const path = typeof args.path === "string" && args.path ? args.path : "/";
        const res = await session.execute({ cmd: "open", path });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_describe": {
        const session = await getSession();
        const res = await session.execute({ cmd: "describe" });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_shot": {
        const session = await getSession();
        const res = await session.execute({ cmd: "shot", fullPage: Boolean(args.fullPage) });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_tap": {
        const session = await getSession();
        const res = await session.execute({
          cmd: "tap",
          target: typeof args.target === "string" ? args.target : undefined,
          x: typeof args.x === "number" ? args.x : undefined,
          y: typeof args.y === "number" ? args.y : undefined,
        });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_type": {
        const session = await getSession();
        const res = await session.execute({
          cmd: "type",
          field: typeof args.field === "string" ? args.field : undefined,
          value: typeof args.value === "string" ? args.value : "",
        });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_choose": {
        const session = await getSession();
        const res = await session.execute({
          cmd: "choose",
          field: typeof args.field === "string" ? args.field : undefined,
          option: typeof args.option === "string" ? args.option : undefined,
        });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_navigate": {
        const session = await getSession();
        const action = args.action === "back" ? "back" : "scroll";
        const res =
          action === "back"
            ? await session.execute({ cmd: "back" })
            : await session.execute({
                cmd: "scroll",
                y: typeof args.y === "number" ? args.y : 400,
                target: typeof args.target === "string" ? args.target : undefined,
              });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_inspect": {
        const session = await getSession();
        const res =
          typeof args.target === "string" && args.target.trim()
            ? await session.execute({ cmd: "styles", target: args.target })
            : await session.execute({ cmd: "state" });
        return formatDriveAnswer(res, { url: session.url, source: session.source });
      }

      case "welt_check": {
        const mode = args.mode === "verify" ? "verify" : "check";
        if (mode === "verify") {
          const routes = Array.isArray(args.routes)
            ? args.routes.filter((r): r is string => typeof r === "string")
            : undefined;
          const res = await verifyProject({
            root: absRoot,
            url: options.url,
            routes,
          });
          const summary = res.ok
            ? `Verify passed (${res.routes.length} routes, 0 findings, ${res.durationMs} ms).`
            : JSON.stringify(res.findings.slice(0, 30), null, 2);
          return {
            isError: !res.ok,
            content: [{ type: "text", text: frameUntrustedPageData(summary) }],
          };
        }
        const cfg = await loadWeltConfig(absRoot);
        const res = await runCheck(cfg, { types: true });
        const summary = res.ok
          ? `Check passed (${res.routeCount} routes, ${res.diagnostics.length} warnings).`
          : JSON.stringify(res.diagnostics.slice(0, 40), null, 2);
        return {
          isError: !res.ok,
          content: [{ type: "text", text: summary.slice(0, 3200) }],
        };
      }

      default:
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown tool "${name}".` }],
        };
    }
  };

  const handleMessage = async (req: JsonRpcRequest): Promise<Record<string, unknown> | null> => {
    const id = req.id;
    const isNotification = id === undefined;

    if (req.method === "notifications/initialized" || req.method === "notifications/cancelled") {
      return null;
    }

    try {
      switch (req.method) {
        case "initialize":
          return {
            jsonrpc: "2.0",
            id,
            result: {
              protocolVersion: "2024-11-05",
              capabilities: { tools: {} },
              serverInfo: { name: "welt-mcp", version: "0.1.0" },
            },
          };

        case "ping":
          return { jsonrpc: "2.0", id, result: {} };

        case "tools/list":
          return {
            jsonrpc: "2.0",
            id,
            result: { tools: WELT_MCP_TOOLS },
          };

        case "tools/call": {
          const name = typeof req.params?.name === "string" ? req.params.name : "";
          const rawArgs = req.params?.arguments;
          const args =
            rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs)
              ? (rawArgs as Record<string, unknown>)
              : {};
          const result = await callTool(name, args);
          if (isNotification) return null;
          return { jsonrpc: "2.0", id, result };
        }

        default:
          if (isNotification) return null;
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32601, message: `Method not found: ${req.method}` },
          };
      }
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err),
        },
      };
    }
  };

  return {
    handleMessage,
    async close() {
      const p = sessionPromise;
      sessionPromise = null;
      if (p) {
        try {
          const s = await p;
          await s.close();
        } catch {
          // ignore
        }
      }
    },
  };
}

/**
 * Runs the Welt MCP server over stdio (supporting newline-delimited JSON-RPC 2.0
 * and optional Content-Length framed messages).
 */
export async function runMcpStdioServer(options: McpServerOptions): Promise<void> {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const controller = createWeltMcpController({
    root: options.root,
    url: options.url,
    width: options.width,
    height: options.height,
  });

  let buffer: Buffer = Buffer.alloc(0);
  let useContentLength = false;
  let queue: Promise<void> = Promise.resolve();

  const writeResponse = (obj: Record<string, unknown>): void => {
    const json = JSON.stringify(obj);
    if (useContentLength) {
      const bytes = Buffer.byteLength(json, "utf8");
      output.write(`Content-Length: ${bytes}\r\n\r\n${json}`);
    } else {
      output.write(json + "\n");
    }
  };

  const dispatchRaw = (rawJson: string): void => {
    queue = queue.then(async () => {
      let parsed: JsonRpcRequest;
      try {
        parsed = JSON.parse(rawJson) as JsonRpcRequest;
      } catch {
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        });
        return;
      }
      const reply = await controller.handleMessage(parsed);
      if (reply) writeResponse(reply);
    });
  };

  const processBuffer = (): void => {
    while (buffer.byteLength > 0) {
      if (buffer.byteLength > MAX_RPC_BYTES) {
        buffer = Buffer.alloc(0);
        writeResponse({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32600, message: "Request exceeded 1 MiB limit" },
        });
        return;
      }

      const strStart = buffer.subarray(0, Math.min(32, buffer.byteLength)).toString("utf8");
      if (/^Content-Length:\s*\d+/i.test(strStart)) {
        useContentLength = true;
        const headerEnd = buffer.indexOf("\r\n\r\n");
        if (headerEnd < 0) return;
        const header = buffer.subarray(0, headerEnd).toString("utf8");
        const m = /Content-Length:\s*(\d+)/i.exec(header);
        if (!m) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const len = Number(m[1]);
        const total = headerEnd + 4 + len;
        if (buffer.byteLength < total) return;
        const body = buffer.subarray(headerEnd + 4, total).toString("utf8");
        buffer = buffer.subarray(total);
        dispatchRaw(body);
        continue;
      }

      const nl = buffer.indexOf(10);
      if (nl < 0) return;
      const line = buffer.subarray(0, nl).toString("utf8").trim();
      buffer = buffer.subarray(nl + 1);
      if (line) dispatchRaw(line);
    }
  };

  await new Promise<void>((resolveDone) => {
    const finish = (): void => {
      void queue.finally(() => controller.close().finally(resolveDone));
    };
    input.on("data", (chunk: Buffer | string) => {
      const b = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      buffer = buffer.byteLength === 0 ? b : Buffer.concat([buffer, b]);
      processBuffer();
    });
    input.once("end", finish);
    input.once("close", finish);
    process.once("SIGINT", finish);
    process.once("SIGTERM", finish);
  });
}
