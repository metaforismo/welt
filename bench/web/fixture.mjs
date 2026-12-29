import { execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../..");

export function machineInfo() {
  const uptime = execSync("uptime", { encoding: "utf8" }).trim();
  const cpu = cpus()[0]?.model ?? "unknown";
  return {
    date: new Date().toISOString(),
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    cpu,
    uptime,
  };
}

export function createThreeRouteBenchApp() {
  const dir = mkdtempSync(join(tmpdir(), "welt-bench-"));
  symlinkSync(join(REPO_ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "welt-bench-3route", type: "module", private: true }),
  );
  mkdirSync(join(dir, "app"), { recursive: true });

  writeFileSync(
    join(dir, "app/_layout.tsx"),
    `import { Link, Slot } from "welt";
export const meta = [{ title: "Welt Bench" }];
export default function Layout() {
  return (
    <div>
      <nav>
        <Link href="/">Home</Link>
        <Link href="/posts">Posts</Link>
        <Link href="/about">About</Link>
      </nav>
      <main><Slot /></main>
    </div>
  );
}
`,
  );

  writeFileSync(
    join(dir, "app/index+server.tsx"),
    `import { useState } from "react";
import { useLoaderData } from "welt";

export async function loader() {
  return { title: "Bench Home", items: ["One", "Two", "Three"] };
}

export default function Home() {
  const data = useLoaderData<{ title: string; items: string[] }>();
  const [count, setCount] = useState(0);
  return (
    <section>
      <h1 data-testid="heading">{data?.title ?? "Bench Home"} v0</h1>
      <p>State: <strong data-testid="count">{count}</strong></p>
      <button type="button" onClick={() => setCount((c) => c + 1)}>Increment</button>
      <ul>{(data?.items ?? []).map((x) => <li key={x}>{x}</li>)}</ul>
    </section>
  );
}
`,
  );

  writeFileSync(
    join(dir, "app/posts+server.tsx"),
    `import { useLoaderData } from "welt";

export async function loader() {
  return { posts: [{ id: 1, title: "First" }, { id: 2, title: "Second" }] };
}

export default function Posts() {
  const data = useLoaderData<{ posts: { id: number; title: string }[] }>();
  return (
    <section>
      <h1>Posts</h1>
      <ul>{(data?.posts ?? []).map((p) => <li key={p.id}>{p.title}</li>)}</ul>
    </section>
  );
}
`,
  );

  writeFileSync(
    join(dir, "app/about+static.tsx"),
    `export const client = false;
export const meta = [{ title: "About" }];
export default function About() {
  return (
    <article>
      <h1>About</h1>
      <p>Static page built with zero JavaScript.</p>
    </article>
  );
}
`,
  );

  return dir;
}
