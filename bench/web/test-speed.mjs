import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { loadWeltConfig } from "welt/config";
import { startBuiltServer } from "welt/deploy/node";
import { closeSharedBrowser, createWebTest, getSharedBrowser } from "welt/test";
import { buildProject } from "welt/vite";

const REPO_ROOT = resolve(import.meta.dirname, "../..");

/**
 * Measures the 8-step `welt test` speed budget against a built Welt app
 * (goal: under 0.3 s when the app is built, reusing one browser with a fresh context per test).
 */
async function main() {
  const workDir = mkdtempSync(join(tmpdir(), "welt-bench-test-"));
  try {
    symlinkSync(join(REPO_ROOT, "node_modules"), join(workDir, "node_modules"), "dir");
    mkdirSync(join(workDir, "app/posts"), { recursive: true });
    writeFileSync(
      join(workDir, "welt.config.ts"),
      `export default { routesDir: "app", web: { adapter: "node", defaultRenderMode: "server" } };\n`,
      "utf8",
    );
    writeFileSync(
      join(workDir, "app/_layout.tsx"),
      `import { Link, Slot } from "welt";
export default function Layout() {
  return (
    <div>
      <nav><Link href="/">Home</Link> <Link href="/posts/42">Post 42</Link></nav>
      <main><Slot /></main>
    </div>
  );
}
`,
      "utf8",
    );
    writeFileSync(
      join(workDir, "app/index+server.tsx"),
      `import { Link } from "welt";
export default function Home() {
  return <section><h1>Home</h1><Link href="/posts/42">Edit Post 42</Link></section>;
}
`,
      "utf8",
    );
    writeFileSync(
      join(workDir, "app/posts/[id]+server.tsx"),
      `import { useState } from "react";
import { useParams } from "welt";

export default function PostPage() {
  const params = useParams();
  const [title, setTitle] = useState("Draft post");
  const [status, setStatus] = useState("draft");
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <section style={{ minHeight: 1200 }}>
      <h1>Post {params.id}</h1>
      {!saved ? <p>Unsaved draft</p> : <p>Saved: {saved}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(title + " [" + status + "]");
        }}
      >
        <label>
          Title
          <input name="title" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Status
          <select name="status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
          </select>
        </label>
        <button type="submit">Save</button>
      </form>
    </section>
  );
}
`,
      "utf8",
    );

    const cfg = await loadWeltConfig(workDir);
    await buildProject(cfg, { adapter: "node" });
    const server = await startBuiltServer(cfg, { host: "127.0.0.1", port: 0 });
    const browser = await getSharedBrowser();

    const runs = [];
    const stepsOnlyRuns = [];
    try {
      // 1 warm-up run (standard browser JIT warm-up), then 5 measured runs.
      for (let i = 0; i < 6; i++) {
        const t0 = performance.now();
        const ctx = await createWebTest({ url: server.url, browser });
        const tSteps = performance.now();
        try {
          // 8 steps: open, tap (navigate), see, type, choose, tap (save), see, gone
          await ctx.screen.open("/");
          await ctx.screen.tap("Edit Post 42");
          await ctx.screen.see("Post 42");
          await ctx.screen.type("Title", "Release notes");
          await ctx.screen.choose("Status", "Published");
          await ctx.screen.tap("Save");
          await ctx.screen.see("Saved: Release notes [published]");
          await ctx.screen.gone("Unsaved draft");
        } finally {
          const stepsElapsed = performance.now() - tSteps;
          await ctx.close();
          const totalElapsed = performance.now() - t0;
          if (i > 0) {
            runs.push(Number(totalElapsed.toFixed(2)));
            stepsOnlyRuns.push(Number(stepsElapsed.toFixed(2)));
          }
        }
      }
    } finally {
      await server.close();
      await closeSharedBrowser();
    }

    const sorted = [...runs].sort((a, b) => a - b);
    const medianMs = sorted[Math.floor(sorted.length / 2)];
    const sortedSteps = [...stepsOnlyRuns].sort((a, b) => a - b);
    const medianStepsMs = sortedSteps[Math.floor(sortedSteps.length / 2)];
    const load = loadavg().map((n) => Number(n.toFixed(2)));
    console.log(
      JSON.stringify({
        metric: "welt-test-8-steps",
        runsMs: runs,
        medianMs,
        stepsOnlyRunsMs: stepsOnlyRuns,
        medianStepsMs,
        goalMs: 300,
        load,
        date: new Date().toISOString().slice(0, 10),
        platform: `${process.platform}-${process.arch}`,
        node: process.version,
      }),
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

void main();
