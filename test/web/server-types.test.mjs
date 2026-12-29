import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { Cookies, SafeHeaders } from "welt/server";

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const TSC_BIN = join(REPO_ROOT, "node_modules/.bin/tsc");

test("server types enforce typed ctx.body, cookies.delete options, and throwing notFound()", () => {
  const dir = mkdtempSync(join(tmpdir(), "welt-server-types-"));
  try {
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          skipLibCheck: true,
          paths: {
            welt: [join(REPO_ROOT, "packages/welt/dist/index.d.ts")],
            "welt/*": [join(REPO_ROOT, "packages/welt/dist/*/index.d.ts")],
          },
        },
        include: ["check.ts"],
      }),
      "utf8",
    );
    writeFileSync(
      join(dir, "check.ts"),
      `
import type { StandardSchemaV1 } from "welt";
import {
  notFound,
  type ActionFunction,
  type ApiContext,
  type LoaderContext,
  type LoaderFunction,
  type MiddlewareFunction,
} from "welt/server";

const explicitSchema: StandardSchemaV1<unknown, { name: string; count: number }> = {
  "~standard": {
    version: 1,
    vendor: "test",
    validate: (raw) => ({ value: { name: String(raw), count: 1 } }),
  },
};

const inlineSchema = {
  "~standard": {
    version: 1 as const,
    vendor: "test",
    validate: (raw: unknown) => {
      if (!raw) return { issues: [{ message: "missing" }] };
      return { value: { slug: "welt" } };
    },
  },
};

export function postExplicit(ctx: ApiContext<typeof explicitSchema>) {
  const n: string = ctx.body.name;
  const c: number = ctx.body.count;
  // @ts-expect-error nope is not on inferred body
  const bad = ctx.body.nope;
  ctx.cookies.delete("session", { path: "/", sameSite: "Strict" });
  // @ts-expect-error invalid option key
  ctx.cookies.delete("session", { unknownKey: true });
  // @ts-expect-error number is not a valid delete arg
  ctx.cookies.delete("session", 123);
  return { n, c, bad };
}

export function postInline(ctx: ApiContext<typeof inlineSchema>) {
  const s: string = ctx.body.slug;
  // @ts-expect-error missing field
  const bad = ctx.body.other;
  return { s, bad };
}

export async function typedLoader(ctx: LoaderContext): Promise<{ readonly id: string }> {
  const id = ctx.params.id;
  if (!id) throw notFound();
  return { id };
}

export async function wrongReturnLoader(ctx: LoaderContext): Promise<{ readonly id: string }> {
  const id = ctx.params.id;
  // @ts-expect-error notFound() must be thrown, not returned
  if (!id) return notFound();
  return { id };
}

// @ts-expect-error notFound() must be thrown, not returned from LoaderFunction
export const badLoaderFn: LoaderFunction = async () => notFound();

// @ts-expect-error notFound() must be thrown, not returned from ActionFunction
export const badActionFn: ActionFunction = async () => notFound();

// @ts-expect-error notFound() must be thrown, not returned from MiddlewareFunction
export const badMiddlewareFn: MiddlewareFunction = async () => notFound();
`,
      "utf8",
    );

    const res = spawnSync(TSC_BIN, ["-p", join(dir, "tsconfig.json")], {
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `Type check failed:\n${res.stdout}\n${res.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cookies.delete supports options object and warns once for legacy string path", () => {
  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const headers = new SafeHeaders();
    const cookies = new Cookies("a=1; b=2", headers);

    cookies.delete("a", { path: "/app", sameSite: "Strict", secure: true });
    assert.equal(warnings.length, 0, "object form must not warn");

    cookies.delete("b", "/legacy");
    cookies.delete("c", "/legacy");
    assert.equal(warnings.length, 1, "legacy string form must emit a single notice");
    assert.match(warnings[0], /\{ path \}/);

    const setCookies = headers.toHeaders().getSetCookie();
    assert.match(setCookies[0], /^a=; Path=\/app; Max-Age=0; HttpOnly; Secure; SameSite=Strict$/);
    assert.match(setCookies[1], /^b=; Path=\/legacy; Max-Age=0; HttpOnly; SameSite=Lax$/);
  } finally {
    console.warn = origWarn;
  }
});
