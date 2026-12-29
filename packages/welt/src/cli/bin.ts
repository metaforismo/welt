#!/usr/bin/env node
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadWeltConfig, type AdapterName } from "../config.js";
import { startBuiltServer } from "../deploy/node.js";
import {
  describeRoute,
  readDriveMetadata,
  removeDevDoor,
  sendDriveCommand,
  shotRoute,
  startDriveDaemon,
  stopDriveDaemon,
  writeDevDoor,
  type DriveCommandRequest,
} from "../drive/index.js";
import { RouteTreeError } from "../router/core/types.js";
import { discoverRouteTree } from "../router/scan.js";
import { generateRouteTypes } from "../router/typegen.js";
import { formatJunitXml, runWeltTests, type WeltTestRunResult } from "../test/runner.js";
import type { TestTarget } from "../test/types.js";
import { runMcpStdioServer } from "../mcp/server.js";
import { verifyProject, type VerifyProfileName } from "../verify/index.js";
import { buildProject } from "../vite/build.js";
import { startDevServer } from "../vite/dev.js";
import { runCheck } from "./check.js";
import { CLI_CODES, EXIT_ERROR, EXIT_OK, EXIT_USAGE, type CliCode } from "./codes.js";
import { scaffoldProject, type TemplateName } from "./scaffold.js";

interface ParsedArgs {
  readonly command: string | undefined;
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, string | boolean>>;
}

const VALUE_FLAGS = new Set([
  "root",
  "port",
  "host",
  "adapter",
  "template",
  "welt-version",
  "cordwain-version",
  "target",
  "url",
  "workers",
  "filter",
  "junit",
  "profiles",
  "routes",
  "out",
  "socket",
  "viewport",
  "color-scheme",
]);

function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let command: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--")) {
      const eq = arg.indexOf("=");
      if (eq > 0) {
        flags[arg.slice(2, eq)] = arg.slice(eq + 1);
      } else {
        const key = arg.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-") && VALUE_FLAGS.has(key)) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else if (arg === "-h") {
      flags.help = true;
    } else if (arg === "-v") {
      flags.version = true;
    } else if (!command) {
      command = arg;
    } else {
      positionals.push(arg);
    }
  }
  return { command, positionals, flags };
}

function parseViewportFlag(
  raw: string | boolean | undefined,
): { readonly width: number; readonly height: number } | undefined {
  if (typeof raw !== "string") return undefined;
  const m = /^(\d+)x(\d+)$/i.exec(raw.trim());
  if (!m) return undefined;
  const width = Number(m[1]);
  const height = Number(m[2]);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 100 || height < 100) {
    return undefined;
  }
  return { width, height };
}

function parseColorSchemeFlag(raw: string | boolean | undefined): "light" | "dark" | undefined {
  if (raw === "dark") return "dark";
  if (raw === "light") return "light";
  return undefined;
}

function emit(
  asJson: boolean,
  payload: { readonly ok: boolean; readonly code: CliCode; readonly [k: string]: unknown },
  humanText: string,
): void {
  if (asJson) {
    process.stdout.write(JSON.stringify(payload) + "\n");
  } else if (humanText) {
    const stream = payload.ok ? process.stdout : process.stderr;
    stream.write(humanText + "\n");
  }
}

const HELP_TEXT = `Welt CLI

Usage:
  welt create <dir> [--template blank|tabs|full] [--json]
  welt dev [--root dir] [--port 3000] [--host 127.0.0.1] [--json]
  welt build [--root dir] [--adapter static|node|bun|deno|vercel|cloudflare|docker] [--json]
  welt start [--root dir] [--port 3000] [--host 127.0.0.1] [--json]
  welt types [--root dir] [--json]
  welt check [--root dir] [--no-types] [--json]
  welt test [files...] [--target web|phone|all] [--url url] [--workers n] [--watch] [--junit [file]] [--filter text] [--root dir] [--json]
  welt verify [--url url] [--routes /,/about] [--profiles ...] [--root dir] [--json]
  welt describe <route-or-url> [--url url] [--viewport WxH] [--color-scheme light|dark] [--root dir] [--json]
  welt shot <route-or-url> [--out file.png] [--full-page] [--url url] [--viewport WxH] [--color-scheme light|dark] [--root dir] [--json]
  welt drive <start|open|tap|type|choose|scroll|back|describe|shot|state|styles|stop> [args...] [--socket path] [--url url] [--root dir] [--json]
  welt mcp [--url url] [--viewport WxH] [--root dir]`;

const VALID_ADAPTERS: ReadonlySet<string> = new Set([
  "static",
  "node",
  "bun",
  "deno",
  "vercel",
  "cloudflare",
  "docker",
]);

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  const asJson = Boolean(parsed.flags.json);

  if (parsed.flags.version) {
    emit(asJson, { ok: true, code: CLI_CODES.OK, version: "0.1.0" }, "0.1.0");
    process.exit(EXIT_OK);
  }

  if (parsed.flags.help || !parsed.command) {
    const exit = parsed.flags.help ? EXIT_OK : EXIT_USAGE;
    emit(
      asJson,
      {
        ok: exit === EXIT_OK,
        code: exit === EXIT_OK ? CLI_CODES.OK : CLI_CODES.ERR_USAGE,
        usage: HELP_TEXT,
      },
      HELP_TEXT,
    );
    process.exit(exit);
  }

  const root = resolve(typeof parsed.flags.root === "string" ? parsed.flags.root : process.cwd());

  try {
    switch (parsed.command) {
      case "create": {
        const target = parsed.positionals[0];
        if (!target) {
          emit(
            asJson,
            { ok: false, code: CLI_CODES.ERR_USAGE, message: "Missing target directory." },
            "Usage: welt create <dir> [--template blank|tabs|full]",
          );
          process.exit(EXIT_USAGE);
        }
        const template = (
          typeof parsed.flags.template === "string" ? parsed.flags.template : "blank"
        ) as TemplateName;
        const weltVersion =
          typeof parsed.flags["welt-version"] === "string"
            ? parsed.flags["welt-version"]
            : undefined;
        const cordwainVersion =
          typeof parsed.flags["cordwain-version"] === "string"
            ? parsed.flags["cordwain-version"]
            : undefined;
        const res = scaffoldProject({ dir: target, template, weltVersion, cordwainVersion });
        emit(
          asJson,
          { ok: true, code: CLI_CODES.OK, dir: res.dir, template: res.template, files: res.files },
          `Created ${res.template} project in ${res.dir} (${res.files.length} files).`,
        );
        process.exit(EXIT_OK);
      }

      case "types": {
        const config = await loadWeltConfig(root);
        const tree = await discoverRouteTree(config);
        const out = generateRouteTypes(config.root, tree);
        emit(
          asJson,
          {
            ok: true,
            code: CLI_CODES.OK,
            file: out.file,
            routeCount: out.routeCount,
            apiRouteCount: out.apiRouteCount,
          },
          `Wrote ${out.file} (${out.routeCount} page routes, ${out.apiRouteCount} API routes).`,
        );
        process.exit(EXIT_OK);
      }

      case "check": {
        const config = await loadWeltConfig(root);
        const res = await runCheck(config, { types: !parsed.flags["no-types"] });
        const summary = res.ok
          ? `Check passed (${res.routeCount} routes, ${res.diagnostics.length} warnings).`
          : res.diagnostics
              .map(
                (d) =>
                  `${d.severity} [${d.code}] ${d.file}:${d.line}:${d.column} ${d.message}${d.fix ? `\n  Fix: ${d.fix}` : ""}`,
              )
              .join("\n");
        emit(
          asJson,
          {
            ok: res.ok,
            code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_CHECK,
            root: res.root,
            routeCount: res.routeCount,
            apiRouteCount: res.apiRouteCount,
            diagnostics: res.diagnostics,
            webOnly: res.webOnly,
          },
          [summary, ...res.webOnly.map((path) => "Web only: " + path)].join("\n"),
        );
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "build": {
        const config = await loadWeltConfig(root);
        const adapterFlag = typeof parsed.flags.adapter === "string" ? parsed.flags.adapter : undefined;
        if (adapterFlag && !VALID_ADAPTERS.has(adapterFlag)) {
          emit(
            asJson,
            {
              ok: false,
              code: CLI_CODES.ERR_USAGE,
              message: `Unknown adapter "${adapterFlag}". Expected static, node, bun, deno, vercel, cloudflare, or docker.`,
            },
            `Unknown adapter "${adapterFlag}".`,
          );
          process.exit(EXIT_USAGE);
        }
        const res = await buildProject(config, {
          adapter: adapterFlag as AdapterName | undefined,
        });
        emit(
          asJson,
          {
            ok: true,
            code: CLI_CODES.OK,
            outDir: res.outDir,
            buildId: res.manifest.buildId,
            adapter: res.manifest.adapter,
            durationMs: res.durationMs,
            manifest: res.manifest,
          },
          `Built ${res.manifest.routeCount} routes (${res.manifest.adapter}) in ${res.durationMs} ms.`,
        );
        process.exit(EXIT_OK);
      }

      case "dev": {
        const config = await loadWeltConfig(root);
        const port = typeof parsed.flags.port === "string" ? Number(parsed.flags.port) : 3000;
        const host = typeof parsed.flags.host === "string" ? parsed.flags.host : "127.0.0.1";
        const running = await startDevServer(config, { port, host });
        writeDevDoor(root, { url: running.url, host: running.host, port: running.port });
        emit(
          asJson,
          { ok: true, code: CLI_CODES.OK, url: running.url, host: running.host, port: running.port },
          `Welt dev server listening on ${running.url}`,
        );
        const shutdown = async (): Promise<void> => {
          removeDevDoor(root);
          await running.close();
          process.exit(EXIT_OK);
        };
        process.on("SIGINT", () => void shutdown());
        process.on("SIGTERM", () => void shutdown());
        return;
      }

      case "start": {
        const config = await loadWeltConfig(root);
        const port = typeof parsed.flags.port === "string" ? Number(parsed.flags.port) : 3000;
        const host = typeof parsed.flags.host === "string" ? parsed.flags.host : "127.0.0.1";
        const running = await startBuiltServer(config, { port, host });
        emit(
          asJson,
          {
            ok: true,
            code: CLI_CODES.OK,
            url: running.url,
            host: running.host,
            port: running.port,
            buildId: running.buildId,
          },
          `Welt server listening on ${running.url}`,
        );
        const shutdown = async (): Promise<void> => {
          await running.close();
          process.exit(EXIT_OK);
        };
        process.on("SIGINT", () => void shutdown());
        process.on("SIGTERM", () => void shutdown());
        return;
      }

      case "test": {
        const targetRaw =
          typeof parsed.flags.target === "string" ? parsed.flags.target : "web";
        if (targetRaw !== "web" && targetRaw !== "phone" && targetRaw !== "all") {
          emit(
            asJson,
            {
              ok: false,
              code: CLI_CODES.ERR_USAGE,
              message: `Unknown target "${targetRaw}". Expected web, phone, or all.`,
            },
            `Unknown target "${targetRaw}".`,
          );
          process.exit(EXIT_USAGE);
        }
        const workersRaw =
          typeof parsed.flags.workers === "string" ? Number(parsed.flags.workers) : undefined;
        const junitFlag = parsed.flags.junit;
        const isWatch = Boolean(parsed.flags.watch);

        const printResult = (res: WeltTestRunResult): void => {
          if (typeof junitFlag === "string") {
            writeFileSync(resolve(root, junitFlag), formatJunitXml(res), "utf8");
          } else if (junitFlag === true && !asJson) {
            process.stdout.write(formatJunitXml(res));
            return;
          }

          const lines: string[] = [];
          for (const t of res.tests) {
            const mark = t.status === "passed" ? "PASS" : t.status === "skipped" ? "SKIP" : "FAIL";
            lines.push(`${mark} [${t.target}] ${t.name} (${t.durationMs} ms)`);
            if (t.error) {
              lines.push(
                t.error.message
                  .split("\n")
                  .map((l) => `  ${l}`)
                  .join("\n"),
              );
            }
          }
          lines.push(
            `${res.passed} passed, ${res.failed} failed, ${res.skipped} skipped in ${res.durationMs} ms.`,
          );

          emit(
            asJson,
            {
              ok: res.ok,
              code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_TEST,
              passed: res.passed,
              failed: res.failed,
              skipped: res.skipped,
              durationMs: res.durationMs,
              tests: res.tests,
              ...(typeof junitFlag === "string" ? { junitFile: resolve(root, junitFlag) } : {}),
            },
            lines.join("\n"),
          );
        };

        const res = await runWeltTests({
          root,
          files: parsed.positionals,
          target: targetRaw as TestTarget | "all",
          url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
          workers: workersRaw && Number.isFinite(workersRaw) ? workersRaw : undefined,
          filter: typeof parsed.flags.filter === "string" ? parsed.flags.filter : undefined,
          watch: isWatch,
          json: asJson,
          junit: junitFlag,
          onWatchRun: printResult,
        });
        if (!isWatch) {
          printResult(res);
        }
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "verify": {
        const routesArg =
          typeof parsed.flags.routes === "string"
            ? parsed.flags.routes
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean)
            : parsed.positionals.length > 0
              ? [...parsed.positionals]
              : undefined;
        const profilesArg =
          typeof parsed.flags.profiles === "string"
            ? (parsed.flags.profiles
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean) as VerifyProfileName[])
            : undefined;
        const res = await verifyProject({
          root,
          url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
          routes: routesArg,
          profiles: profilesArg,
        });
        const summary = res.ok
          ? `Verify passed (${res.routes.length} routes, 0 findings, ${res.durationMs} ms).`
          : res.findings
              .map(
                (f) =>
                  `${f.severity} [${f.code}] ${f.route} (${f.profiles.join(",")}) ${f.file}:${f.line} ${f.element} — ${f.message}\n  Fix: ${f.fix}`,
              )
              .join("\n");
        emit(
          asJson,
          {
            ok: res.ok,
            code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_VERIFY,
            root: res.root,
            url: res.url,
            routes: res.routes,
            findings: res.findings,
            durationMs: res.durationMs,
          },
          summary,
        );
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "describe": {
        const target = parsed.positionals[0] ?? "/";
        const vp = parseViewportFlag(parsed.flags.viewport);
        const cs = parseColorSchemeFlag(parsed.flags["color-scheme"]);
        const res = await describeRoute({
          root,
          routeOrUrl: target,
          url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
          width: vp?.width,
          height: vp?.height,
          colorScheme: cs,
        });
        emit(
          asJson,
          {
            ok: res.ok,
            code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_DRIVE,
            text: res.description?.text ?? "",
            approxTokens: res.description?.approxTokens ?? 0,
            description: res.description,
            delta: res.delta,
          },
          res.description?.text ?? res.message ?? "",
        );
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "shot": {
        const target = parsed.positionals[0] ?? "/";
        const outFile =
          typeof parsed.flags.out === "string"
            ? resolve(root, parsed.flags.out)
            : resolve(root, ".welt", "shot.png");
        const vp = parseViewportFlag(parsed.flags.viewport);
        const cs = parseColorSchemeFlag(parsed.flags["color-scheme"]);
        const res = await shotRoute({
          root,
          routeOrUrl: target,
          outFile,
          fullPage: Boolean(parsed.flags["full-page"]),
          url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
          width: vp?.width,
          height: vp?.height,
          colorScheme: cs,
        });
        emit(
          asJson,
          {
            ok: res.ok,
            code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_DRIVE,
            outFile: res.outFile,
            bytes: res.bytes,
            delta: res.delta,
          },
          res.ok
            ? `Saved screenshot to ${res.outFile} (${res.bytes} bytes).`
            : (res.message ?? "Screenshot failed."),
        );
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "drive": {
        const sub = parsed.positionals[0];
        const rest = parsed.positionals.slice(1);
        const explicitSocket =
          typeof parsed.flags.socket === "string" ? resolve(parsed.flags.socket) : undefined;
        const vp = parseViewportFlag(parsed.flags.viewport);
        const cs = parseColorSchemeFlag(parsed.flags["color-scheme"]);

        if (!sub) {
          emit(
            asJson,
            { ok: false, code: CLI_CODES.ERR_USAGE, message: "Missing drive subcommand." },
            "Usage: welt drive <start|open|tap|type|choose|scroll|back|describe|shot|state|styles|stop> [args...]",
          );
          process.exit(EXIT_USAGE);
        }

        if (sub === "start") {
          const meta = await startDriveDaemon({
            root,
            url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
            socketPath: explicitSocket,
            width: vp?.width,
            height: vp?.height,
            colorScheme: cs,
          });
          emit(
            asJson,
            { ok: true, code: CLI_CODES.OK, session: meta },
            `Drive session started on ${meta.socketPath} (${meta.url}, pid ${meta.pid}).`,
          );
          process.exit(EXIT_OK);
        }

        if (sub === "stop") {
          const stopped = await stopDriveDaemon(root, explicitSocket);
          emit(
            asJson,
            { ok: true, code: CLI_CODES.OK, stopped },
            stopped ? "Drive session stopped." : "No active drive session.",
          );
          process.exit(EXIT_OK);
        }

        const meta = readDriveMetadata(root);
        const socketPath = explicitSocket ?? meta?.socketPath;
        if (!socketPath) {
          emit(
            asJson,
            {
              ok: false,
              code: CLI_CODES.ERR_DRIVE,
              message: 'No active drive session. Start one with "welt drive start".',
            },
            'No active drive session. Start one with "welt drive start".',
          );
          process.exit(EXIT_ERROR);
        }

        let req: DriveCommandRequest;
        switch (sub) {
          case "open":
            req = { cmd: "open", path: rest[0] ?? "/" };
            break;
          case "tap":
            req = { cmd: "tap", target: rest.join(" ") };
            break;
          case "type":
            req = { cmd: "type", field: rest[0], value: rest.slice(1).join(" ") };
            break;
          case "choose":
            req = {
              cmd: "choose",
              field: rest[0],
              option: rest.length > 1 ? rest.slice(1).join(" ") : undefined,
            };
            break;
          case "scroll": {
            const raw = rest[0] ?? "down";
            const y = raw === "down" ? 400 : raw === "up" ? -400 : Number(raw);
            req = { cmd: "scroll", y: Number.isFinite(y) ? y : 400, target: rest[1] };
            break;
          }
          case "back":
            req = { cmd: "back" };
            break;
          case "describe":
            req = { cmd: "describe" };
            break;
          case "state":
            req = { cmd: "state" };
            break;
          case "styles":
            req = { cmd: "styles", target: rest.join(" ") };
            break;
          case "shot":
            req = {
              cmd: "shot",
              outFile: rest[0]
                ? resolve(root, rest[0])
                : typeof parsed.flags.out === "string"
                  ? resolve(root, parsed.flags.out)
                  : resolve(root, ".welt", "shot.png"),
              fullPage: Boolean(parsed.flags["full-page"]),
            };
            break;
          default:
            emit(
              asJson,
              { ok: false, code: CLI_CODES.ERR_USAGE, message: `Unknown drive command "${sub}".` },
              `Unknown drive command "${sub}".`,
            );
            process.exit(EXIT_USAGE);
        }

        const res = await sendDriveCommand(socketPath, req);
        const human =
          res.description?.text ??
          (res.outFile ? `Saved screenshot to ${res.outFile} (${res.bytes} bytes).` : undefined) ??
          res.message ??
          JSON.stringify(res.delta ?? res);
        emit(
          asJson,
          {
            ...res,
            ok: res.ok,
            code: res.ok ? CLI_CODES.OK : CLI_CODES.ERR_DRIVE,
          },
          res.ok ? human : (res.message ?? `Drive error [${res.code}]`),
        );
        process.exit(res.ok ? EXIT_OK : EXIT_ERROR);
      }

      case "mcp": {
        const vp = parseViewportFlag(parsed.flags.viewport);
        await runMcpStdioServer({
          root,
          url: typeof parsed.flags.url === "string" ? parsed.flags.url : undefined,
          width: vp?.width,
          height: vp?.height,
        });
        process.exit(EXIT_OK);
      }

      case "run": {
        if (parsed.positionals[0] === "ios") {
          const nativeCliPath = "../native/cli-ios.js";
          try {
            const config = await loadWeltConfig(root);
            const mod = (await import(nativeCliPath)) as {
              parseRunIosArgs?: (argv: readonly string[]) => Record<string, unknown>;
              runIosCommand?: (
                argsOrOpts: readonly string[] | Record<string, unknown>,
              ) => Promise<void>;
            };
            if (typeof mod.runIosCommand === "function") {
              const iosArgs = process.argv.slice(4);
              const parsedIos =
                typeof mod.parseRunIosArgs === "function" ? mod.parseRunIosArgs(iosArgs) : {};
              await mod.runIosCommand({ ...parsedIos, iosConfig: config.ios });
              process.exit(EXIT_OK);
            }
          } catch (err) {
            if (err instanceof Error && !/Cannot find module|ERR_MODULE_NOT_FOUND/.test(err.message)) {
              throw err;
            }
            emit(
              asJson,
              {
                ok: false,
                code: CLI_CODES.ERR_USAGE,
                message: "iOS runner is not installed in this build.",
              },
              "iOS runner is not installed in this build.",
            );
            process.exit(EXIT_ERROR);
          }
        }
        emit(
          asJson,
          {
            ok: false,
            code: CLI_CODES.ERR_USAGE,
            message: `Unknown run target "${parsed.positionals[0] ?? ""}".`,
          },
          `Unknown run target "${parsed.positionals[0] ?? ""}".`,
        );
        process.exit(EXIT_USAGE);
      }

      default: {
        emit(
          asJson,
          { ok: false, code: CLI_CODES.ERR_USAGE, message: `Unknown command "${parsed.command}".` },
          `Unknown command "${parsed.command}". Run "welt --help" for usage.`,
        );
        process.exit(EXIT_USAGE);
      }
    }
  } catch (err) {
    const code: CliCode =
      err instanceof RouteTreeError
        ? CLI_CODES.ERR_ROUTES
        : parsed.command === "build"
          ? CLI_CODES.ERR_BUILD
          : parsed.command === "start"
            ? CLI_CODES.ERR_START
            : parsed.command === "create"
              ? CLI_CODES.ERR_CREATE
              : parsed.command === "verify"
                ? CLI_CODES.ERR_VERIFY
                : parsed.command === "drive" || parsed.command === "shot" || parsed.command === "describe"
                  ? CLI_CODES.ERR_DRIVE
                  : CLI_CODES.ERR_UNKNOWN;
    const message = err instanceof Error ? err.message : String(err);
    const detailCode = err instanceof RouteTreeError ? err.code : code;
    emit(asJson, { ok: false, code, detailCode, message }, `Error [${detailCode}]: ${message}`);
    process.exit(EXIT_ERROR);
  }
}

void main();
