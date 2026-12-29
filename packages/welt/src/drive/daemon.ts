import { resolve } from "node:path";
import { startDriveSocketServer } from "./session.js";

function parseFlag(argv: readonly string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === `--${name}` && argv[i + 1]) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const root = resolve(parseFlag(argv, "root") ?? process.cwd());
  const url = parseFlag(argv, "url");
  const socketPath = parseFlag(argv, "socket");
  const width = Number(parseFlag(argv, "width") ?? 1280);
  const height = Number(parseFlag(argv, "height") ?? 800);
  const colorSchemeRaw = parseFlag(argv, "color-scheme");
  const colorScheme = colorSchemeRaw === "dark" ? "dark" : colorSchemeRaw === "light" ? "light" : undefined;

  try {
    const running = await startDriveSocketServer({
      root,
      url,
      socketPath,
      width: Number.isFinite(width) ? width : 1280,
      height: Number.isFinite(height) ? height : 800,
      colorScheme,
    });
    process.stdout.write(JSON.stringify({ ok: true, metadata: running.metadata }) + "\n");

    const shutdown = async (): Promise<void> => {
      await running.close();
      process.exit(0);
    };
    process.once("SIGINT", () => void shutdown());
    process.once("SIGTERM", () => void shutdown());
  } catch (err) {
    process.stderr.write(
      JSON.stringify({
        ok: false,
        message: err instanceof Error ? err.message : String(err),
      }) + "\n",
    );
    process.exit(1);
  }
}

void main();
