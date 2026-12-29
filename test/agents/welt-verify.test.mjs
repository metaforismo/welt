import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { verifyProject } from "welt/verify";
import { chromeSkipReason } from "../env.mjs";

const verifySkip = chromeSkipReason("node --test test/agents/welt-verify.test.mjs");

const REPO_ROOT = resolve(import.meta.dirname, "../..");
const WELT_BIN = join(REPO_ROOT, "packages/welt/dist/cli/bin.js");

const TINY_SVG_DATA =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="#1d4ed8"/></svg>',
  );

const BASE_CSS = `
  *, *::before, *::after { box-sizing: border-box; }
  :root {
    color-scheme: light dark;
    --bg: #ffffff;
    --fg: #111827;
    --muted: #4b5563;
    --surface: #f3f4f6;
    --border: #d1d5db;
    --accent: #1d4ed8;
    --accent-fg: #ffffff;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #111318;
      --fg: #f3f4f6;
      --muted: #cbd5e1;
      --surface: #1f2430;
      --border: #374151;
      --accent: #93c5fd;
      --accent-fg: #0f172a;
    }
  }
  body {
    margin: 0;
    font-family: system-ui, -apple-system, sans-serif;
    background: var(--bg);
    color: var(--fg);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  main { max-width: 960px; margin: 0 auto; padding: 1.5rem; }
  a { color: var(--accent); }
  button, input, select {
    font: inherit;
    color: var(--fg);
    background: var(--surface);
    border: 1px solid var(--border);
    padding: 0.4rem 0.75rem;
    border-radius: 4px;
    max-width: 100%;
  }
  .btn-primary { background: var(--accent); color: var(--accent-fg); border-color: transparent; }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }
`;

function htmlPage(title, body, extraCss = "", extraScript = "") {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <style>${BASE_CSS}\n${extraCss}</style>
</head>
<body>
${body}
${extraScript ? `<script>${extraScript}</script>` : ""}
</body>
</html>`;
}

// 10 GOOD PAGES (must produce 0 findings across all 9 profiles!)
const GOOD_PAGES = {
  "/good/article": htmlPage(
    "Editorial article",
    `<header style="padding:1rem 1.5rem;border-bottom:1px solid var(--border)">
      <nav style="display:flex;flex-wrap:wrap;gap:1rem">
        <a href="/good/article">Article</a>
        <a href="/good/cards">Cards</a>
      </nav>
    </header>
    <main>
      <h1>Goodyear welt construction</h1>
      <p>A leather strip joins the upper to the insole and outsole so worn soles can be replaced cleanly.</p>
      <p style="color:var(--muted)">Updated for modern footwear craft with responsive line lengths.</p>
    </main>`,
  ),

  "/good/cards": htmlPage(
    "Responsive cards",
    `<main>
      <h1>Catalog</h1>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:1rem">
        <article style="background:var(--surface);border:1px solid var(--border);padding:1rem;border-radius:6px">
          <img src="${TINY_SVG_DATA}" alt="Work boot" width="80" height="40" />
          <h2>Work boot</h2>
          <p>Durable stitched sole.</p>
        </article>
        <article style="background:var(--surface);border:1px solid var(--border);padding:1rem;border-radius:6px">
          <img src="${TINY_SVG_DATA}" alt="Derby shoe" width="80" height="40" />
          <h2>Derby shoe</h2>
          <p>Everyday leather upper.</p>
        </article>
      </div>
    </main>`,
  ),

  "/good/form": htmlPage(
    "Accessible form",
    `<main>
      <h1>Account settings</h1>
      <form style="display:flex;flex-direction:column;gap:0.75rem;max-width:420px">
        <label for="display-name">Display name</label>
        <input id="display-name" name="name" type="text" value="Alex" />
        <label>Role
          <select name="role">
            <option value="eng">Engineer</option>
            <option value="des">Designer</option>
          </select>
        </label>
        <label style="display:flex;align-items:center;gap:0.5rem">
          <input type="checkbox" name="digest" checked /> Weekly digest
        </label>
        <div style="display:flex;flex-wrap:wrap;gap:0.5rem">
          <button type="submit" class="btn-primary">Save changes</button>
          <button type="button" disabled style="opacity:0.5">Archive</button>
        </div>
      </form>
    </main>`,
  ),

  "/good/table": htmlPage(
    "Scrollable table",
    `<main>
      <h1>Build metrics</h1>
      <div style="overflow-x:auto;border:1px solid var(--border)">
        <table style="width:700px;border-collapse:collapse">
          <thead><tr><th style="text-align:start;padding:0.5rem">Route</th><th style="text-align:start;padding:0.5rem">Mode</th><th style="text-align:start;padding:0.5rem">JS</th><th style="text-align:start;padding:0.5rem">TTFB</th></tr></thead>
          <tbody><tr><td style="padding:0.5rem">/</td><td style="padding:0.5rem">static</td><td style="padding:0.5rem">0 B</td><td style="padding:0.5rem">1 ms</td></tr></tbody>
        </table>
      </div>
    </main>`,
  ),

  "/good/sticky-header": htmlPage(
    "Sticky header",
    `<header style="position:sticky;top:0;background:var(--surface);border-bottom:1px solid var(--border);padding:0.75rem 1.5rem">
      <nav style="display:flex;flex-wrap:wrap;gap:1rem"><strong>Welt</strong><a href="/good/article">Docs</a></nav>
    </header>
    <main>
      <h1>Overview</h1>
      <p>Sticky header stays in document flow and never covers the heading below it.</p>
    </main>`,
  ),

  "/good/decorative-img": htmlPage(
    "Decorative media",
    `<main>
      <h1>Studio</h1>
      <img src="${TINY_SVG_DATA}" alt="" width="80" height="40" />
      <p>Decorative divider image uses empty alt.</p>
      <button type="button" class="btn-primary">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" fill="currentColor" /></svg>
        <span>Publish</span>
      </button>
    </main>`,
  ),

  "/good/sr-only": htmlPage(
    "Screen reader utilities",
    `<a href="#content" class="sr-only">Skip to main content</a>
    <main id="content">
      <h1>Inbox</h1>
      <button type="button">Messages <span class="sr-only">3 unread</span></button>
    </main>`,
  ),

  "/good/ellipsis": htmlPage(
    "Intentional ellipsis",
    `<main>
      <h1>Files</h1>
      <p title="packages/welt/src/verify/source-locator.ts" style="max-width:220px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
        packages/welt/src/verify/source-locator.ts
      </p>
    </main>`,
  ),

  "/good/dialog": htmlPage(
    "Modal dialog",
    `<main>
      <h1>Underlying page</h1>
      <p>Content behind an active modal dialog.</p>
      <button type="button">Open</button>
    </main>
    <dialog open aria-modal="true" style="position:fixed;inset:2rem auto auto 2rem;max-width:calc(100vw - 4rem);background:var(--bg);color:var(--fg);border:1px solid var(--border);padding:1rem">
      <h2>Confirm action</h2>
      <p>Are you sure you want to continue?</p>
      <button type="button" class="btn-primary">Confirm</button>
    </dialog>`,
  ),

  "/good/rtl-tabs": htmlPage(
    "Roving tabindex tabs",
    `<main>
      <h1>Workspace</h1>
      <div role="tablist" style="display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:1rem">
        <button type="button" role="tab" aria-selected="true" tabindex="0">Overview</button>
        <button type="button" role="tab" aria-selected="false" tabindex="-1">Logs</button>
        <button type="button" role="tab" aria-selected="false" tabindex="-1">Settings</button>
      </div>
      <section role="tabpanel"><p>Tab panel body adapts cleanly in RTL and 200% text.</p></section>
    </main>`,
  ),
};

// 10 SINGLE-FAULT PAGES (each introduces exactly ONE real fault!)
const FAULT_PAGES = {
  "/fault/cutoff-viewport": {
    expectedRule: "cutoff",
    html: htmlPage(
      "Viewport overflow fault",
      `<main>
        <h1>Wide banner</h1>
        <div data-testid="wide-box" style="width:900px;background:var(--surface);padding:1rem">
          This fixed 900px banner overflows phone and tablet screens.
        </div>
      </main>`,
    ),
  },

  "/fault/cutoff-clip": {
    expectedRule: "cutoff",
    html: htmlPage(
      "Clipped box fault",
      `<main>
        <h1>Clipped box</h1>
        <p data-testid="clipped-note" style="width:180px;height:22px;overflow:hidden;border:1px solid var(--border)">
          This paragraph is much taller than 22 pixels and gets cut off silently.
        </p>
      </main>`,
    ),
  },

  "/fault/overlap": {
    expectedRule: "overlap",
    html: htmlPage(
      "Overlap fault",
      `<main style="position:relative">
        <h1>Actions</h1>
        <div style="position:relative;height:80px">
          <button type="button" data-testid="btn-a" style="position:absolute;top:0;left:0;width:140px;height:44px">Save draft</button>
          <button type="button" data-testid="btn-b" style="position:absolute;top:10px;left:20px;width:140px;height:44px">Publish now</button>
        </div>
      </main>`,
    ),
  },

  "/fault/unnamed-button": {
    expectedRule: "unnamed",
    html: htmlPage(
      "Unnamed button fault",
      `<main>
        <h1>Toolbar</h1>
        <button type="button" data-testid="icon-btn" style="width:40px;height:40px">
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16"><rect width="16" height="16" fill="currentColor" /></svg>
        </button>
      </main>`,
    ),
  },

  "/fault/unnamed-input": {
    expectedRule: "unnamed",
    html: htmlPage(
      "Unnamed input fault",
      `<main>
        <h1>Subscribe</h1>
        <form>
          <input data-testid="bare-email" type="email" name="email" placeholder="you@example.com" />
          <button type="submit" class="btn-primary">Join</button>
        </form>
      </main>`,
    ),
  },

  "/fault/keyboard": {
    expectedRule: "keyboard",
    html: htmlPage(
      "Keyboard unreachable fault",
      `<main>
        <h1>Item</h1>
        <div data-testid="div-action" role="button" onclick="this.dataset.clicked='1'" style="display:inline-block;padding:0.5rem 1rem;background:var(--surface);border:1px solid var(--border)">
          Delete item
        </div>
      </main>`,
    ),
  },

  "/fault/contrast-light": {
    expectedRule: "contrast",
    html: htmlPage(
      "Low contrast light fault",
      `<main style="background:#ffffff">
        <h1 style="color:#111111">Pricing</h1>
        <p data-testid="faint-text" style="color:#b8b8b8;background:#ffffff">This light gray caption fails WCAG contrast.</p>
      </main>`,
    ),
  },

  "/fault/contrast-dark": {
    expectedRule: "contrast",
    html: htmlPage(
      "Low contrast dark fault",
      `<main>
        <h1>Dark mode</h1>
        <p data-testid="dark-fault" class="dark-only-bug">Readable in light mode, unreadable in dark mode.</p>
      </main>`,
      `.dark-only-bug { color: #1f2937; }`,
    ),
  },

  "/fault/shift": {
    expectedRule: "shift",
    html: htmlPage(
      "Layout shift fault",
      `<main>
        <div id="late-slot"></div>
        <h1 data-testid="shifted-heading">Headline that jumps</h1>
        <p>Main article body pushed downward after initial paint.</p>
      </main>`,
      "",
      `setTimeout(() => {
        const slot = document.getElementById("late-slot");
        if (slot) {
          const banner = document.createElement("div");
          banner.style.height = "260px";
          banner.style.background = "var(--surface)";
          banner.textContent = "Late promo banner";
          slot.appendChild(banner);
        }
      }, 30);`,
    ),
  },

  "/fault/broken-img": {
    expectedRule: "broken",
    html: htmlPage(
      "Broken image fault",
      `<main>
        <h1>Gallery</h1>
        <img data-testid="missing-img" src="/missing-photo.png" alt="Product photograph" width="120" height="80" />
      </main>`,
    ),
  },
};

function createVerificationHandler() {
  return async (req) => {
    const u = new URL(req.url);
    if (u.pathname in GOOD_PAGES) {
      return new Response(GOOD_PAGES[u.pathname], {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (u.pathname in FAULT_PAGES) {
      return new Response(FAULT_PAGES[u.pathname].html, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (u.pathname === "/fault/runtime-error") {
      return new Response(
        htmlPage(
          "Runtime error fault",
          `<main><h1>Dashboard</h1><p>Loaded</p></main>`,
          "",
          `throw new Error("Unexpected dashboard crash");`,
        ),
        { headers: { "content-type": "text/html; charset=utf-8" } },
      );
    }
    return new Response("Not found", { status: 404 });
  };
}

test("welt verify reports 0 findings across 10 well-built pages under all 9 profiles", { skip: verifySkip }, async () => {
  const result = await verifyProject({
    handler: createVerificationHandler(),
    routes: Object.keys(GOOD_PAGES),
  });

  assert.equal(result.routes.length, 10);
  assert.deepEqual(
    result.findings,
    [],
    `Expected 0 false positives on 10 good pages, got:\n${JSON.stringify(result.findings, null, 2)}`,
  );
  assert.equal(result.ok, true);
});

test("welt verify detects the exact fault on each of 10 single-fault pages plus runtime errors", { skip: verifySkip }, async () => {
  const faultRoutes = [...Object.keys(FAULT_PAGES), "/fault/runtime-error"];
  const result = await verifyProject({
    handler: createVerificationHandler(),
    routes: faultRoutes,
  });

  assert.equal(result.ok, false);

  for (const [route, spec] of Object.entries(FAULT_PAGES)) {
    const routeFindings = result.findings.filter((f) => f.route === route);
    assert.ok(
      routeFindings.length >= 1,
      `Expected at least 1 finding on ${route} (${spec.expectedRule}), got 0`,
    );
    const rulesFound = [...new Set(routeFindings.map((f) => f.rule))];
    assert.deepEqual(
      rulesFound,
      [spec.expectedRule],
      `Expected ONLY rule "${spec.expectedRule}" on ${route}, got ${JSON.stringify(routeFindings)}`,
    );
    for (const f of routeFindings) {
      assert.ok(f.code.startsWith("WELT_ERR_VERIFY_"));
      assert.ok(f.element.length > 0);
      assert.ok(f.fix.length > 10);
      assert.ok(f.profiles.length >= 1);
    }
  }

  const errFindings = result.findings.filter((f) => f.route === "/fault/runtime-error");
  assert.ok(errFindings.some((f) => f.rule === "error"));
});

test("welt verify CLI attributes findings to exact source file and line in a Welt project", { skip: verifySkip }, async () => {
  const workDir = mkdtempSync(join(tmpdir(), "welt-verify-cli-"));
  try {
    mkdirSync(join(workDir, "app"), { recursive: true });
    writeFileSync(
      join(workDir, "app/index+static.tsx"),
      `export const client = false;
export default function Home() {
  return (
    <main>
      <h1>Faulty page</h1>
      <button type="button" data-testid="empty-btn"></button>
    </main>
  );
}
`,
      "utf8",
    );

    const html = htmlPage(
      "Faulty page",
      `<main><h1>Faulty page</h1><button type="button" data-testid="empty-btn"></button></main>`,
    );
    const result = await verifyProject({
      root: workDir,
      handler: async () => new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }),
      routes: ["/"],
      routeFiles: { "/": "app/index+static.tsx" },
      profiles: ["desktop-light"],
    });

    assert.equal(result.ok, false);
    assert.equal(result.findings.length, 1);
    assert.equal(result.findings[0].rule, "unnamed");
    assert.equal(result.findings[0].file, "app/index+static.tsx");
    assert.equal(result.findings[0].line, 6);

    // Also invoke CLI `welt verify --url ... --json`
    const { createServer } = await import("node:http");
    const srv = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(GOOD_PAGES["/good/article"]);
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const port = srv.address().port;
    try {
      const cli = await new Promise((resolveCli, rejectCli) => {
        const child = spawn(
          process.execPath,
          [WELT_BIN, "verify", "--url", `http://127.0.0.1:${port}`, "--routes", "/good/article", "--profiles", "desktop-light,phone-light,js-off", "--json"],
          { stdio: ["ignore", "pipe", "pipe"] },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
        child.stderr.on("data", (c) => (stderr += c.toString("utf8")));
        child.once("error", rejectCli);
        child.once("exit", (status) => resolveCli({ status, stdout, stderr }));
      });
      assert.equal(cli.status, 0, `welt verify CLI failed: ${cli.stderr}\n${cli.stdout}`);
      const json = JSON.parse(cli.stdout.trim());
      assert.equal(json.ok, true);
      assert.equal(json.code, "WELT_OK");
      assert.equal(json.findings.length, 0);
    } finally {
      srv.closeAllConnections?.();
      await new Promise((r) => srv.close(r));
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
