import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { buildFullTemplateFiles } from "./full-template.js";

export type TemplateName = "blank" | "tabs" | "full";

export interface ScaffoldOptions {
  readonly dir: string;
  readonly template?: TemplateName;
  readonly weltVersion?: string;
  readonly cordwainVersion?: string;
}

export interface ScaffoldResult {
  readonly dir: string;
  readonly template: TemplateName;
  readonly files: readonly string[];
}

function buildFiles(projectName: string, template: TemplateName, weltSpec: string): Record<string, string> {
  const pkgJson = JSON.stringify(
    {
      name: projectName,
      version: "0.1.0",
      private: true,
      type: "module",
      scripts: {
        dev: "welt dev",
        build: "welt build",
        start: "welt start",
        types: "welt types",
        check: "welt check",
      },
      dependencies: {
        react: "^19.0.0",
        "react-dom": "^19.0.0",
        welt: weltSpec,
      },
      devDependencies: {
        "@types/node": "^26.0.0",
        "@types/react": "^19.0.0",
        "@types/react-dom": "^19.0.0",
        typescript: "^7.0.0",
        vite: "^8.0.0",
      },
    },
    null,
    2,
  );

  const tsconfig = JSON.stringify(
    {
      compilerOptions: {
        target: "ES2023",
        module: "ESNext",
        moduleResolution: "Bundler",
        lib: ["ES2023", "DOM", "DOM.Iterable"],
        types: ["node"],
        jsx: "react-jsx",
        strict: true,
        noEmit: true,
        skipLibCheck: true,
      },
      include: ["app/**/*", ".welt/routes.d.ts", "welt.config.ts"],
    },
    null,
    2,
  );

  const configTs = `import { defineConfig } from "welt/config";

export default defineConfig({
  routesDir: "app",
  web: {
    defaultRenderMode: "static",
    adapter: "node",
    siteUrl: "http://localhost:3000",
  },
});
`;

  const common: Record<string, string> = {
    "package.json": pkgJson + "\n",
    "tsconfig.json": tsconfig + "\n",
    "welt.config.ts": configTs,
    ".gitignore": "node_modules/\ndist/\n.welt/\n",
  };

  if (template === "blank") {
    return {
      ...common,
      "app/_layout.tsx": `import { Link, Slot } from "welt";

export const meta = [{ title: "${projectName}" }];

export default function RootLayout() {
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "0 auto", padding: 24 }}>
      <header style={{ display: "flex", gap: 16, marginBottom: 24, borderBottom: "1px solid #e5e7eb", paddingBottom: 12 }}>
        <Link href="/">Home</Link>
        <Link href="/about">About</Link>
        <Link href="/notes">Notes</Link>
      </header>
      <main>
        <Slot />
      </main>
    </div>
  );
}
`,
      "app/index+server.tsx": `import { useState } from "react";
import { useLoaderData } from "welt";

export const meta = [{ title: "Home — ${projectName}" }];

export async function loader() {
  return { greeting: "Welcome to Welt" };
}

export default function HomePage() {
  const data = useLoaderData<{ greeting: string }>();
  const [count, setCount] = useState(0);
  return (
    <section>
      <h1>{data?.greeting ?? "Welcome to Welt"}</h1>
      <p>Counter value: <strong data-testid="count">{count}</strong></p>
      <button type="button" onClick={() => setCount((n) => n + 1)}>
        Increment
      </button>
    </section>
  );
}
`,
      "app/about+static.tsx": `export const client = false;

export const meta = [
  { title: "About — ${projectName}" },
  { name: "description", content: "Static page shipped with zero JavaScript." },
];

export default function AboutPage() {
  return (
    <section>
      <h1>About</h1>
      <p>This static page ships zero JavaScript to the browser.</p>
      <p><a href="/">Back home</a></p>
    </section>
  );
}
`,
      "app/notes+server.tsx": `import { Form, useActionData, useLoaderData } from "welt";
import type { ActionContext } from "welt/server";

const notes: string[] = ["First note"];

export const meta = [{ title: "Notes — ${projectName}" }];

export async function loader() {
  return { notes: [...notes] };
}

export async function action(ctx: ActionContext) {
  const text = String(ctx.fields.note ?? "").trim();
  if (!text) return { error: "Enter a note." };
  notes.push(text);
  return { saved: text };
}

export default function NotesPage() {
  const data = useLoaderData<{ notes: string[] }>();
  const result = useActionData<{ saved?: string; error?: string }>();
  return (
    <section>
      <h1>Notes</h1>
      <Form method="post">
        <label>
          New note
          <input name="note" type="text" placeholder="Write a note" />
        </label>
        <button type="submit">Save note</button>
      </Form>
      {result?.error ? <p role="alert">{result.error}</p> : null}
      {result?.saved ? <p data-testid="saved">Saved: {result.saved}</p> : null}
      <ul data-testid="notes-list">
        {(data?.notes ?? []).map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </section>
  );
}
`,
      "app/api/health+api.ts": `import { json } from "welt/server";

export function GET() {
  return json({ ok: true });
}
`,
    };
  }

  // "tabs" template: Tabs layout keeping tab state, detail route, sheet modal route, and API.
  return {
    ...common,
    "app/_layout.tsx": `import { Link, Tabs } from "welt";

export const meta = [{ title: "${projectName}" }];

const TAB_ITEMS = [
  { id: "home", label: "Home", href: "/" },
  { id: "items", label: "Items", href: "/items" },
  { id: "profile", label: "Profile", href: "/profile" },
] as const;

export default function TabsLayout() {
  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 760, margin: "0 auto", padding: 24 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <strong>${projectName}</strong>
        <Link href="/settings" sheet>Settings</Link>
      </header>
      <Tabs items={TAB_ITEMS} />
    </div>
  );
}
`,
    "app/index+server.tsx": `import { useState } from "react";
import { useLoaderData } from "welt";

export const meta = [{ title: "Home — ${projectName}" }];

export async function loader() {
  return { headline: "Home tab" };
}

export default function HomeTab() {
  const data = useLoaderData<{ headline: string }>();
  const [clicks, setClicks] = useState(0);
  return (
    <section>
      <h1>{data?.headline ?? "Home tab"}</h1>
      <p>Tab state count: <strong data-testid="home-count">{clicks}</strong></p>
      <button type="button" onClick={() => setClicks((c) => c + 1)}>
        Bump home count
      </button>
    </section>
  );
}
`,
    "app/items/index+server.tsx": `import { Link, useLoaderData } from "welt";

const ITEMS = [
  { id: "1", title: "Canvas shoe" },
  { id: "2", title: "Leather welt" },
  { id: "3", title: "Cork footbed" },
];

export const meta = [{ title: "Items — ${projectName}" }];

export async function loader() {
  return { items: ITEMS };
}

export default function ItemsTab() {
  const data = useLoaderData<{ items: typeof ITEMS }>();
  return (
    <section>
      <h1>Items</h1>
      <ul>
        {(data?.items ?? []).map((item) => (
          <li key={item.id}>
            <Link href={"/items/" + item.id}>{item.title}</Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
`,
    "app/items/[id]+server.tsx": `import { Link, useLoaderData, useParams } from "welt";
import { notFound, type LoaderContext } from "welt/server";

const ITEMS: Record<string, { title: string; summary: string }> = {
  "1": { title: "Canvas shoe", summary: "Lightweight stitched upper." },
  "2": { title: "Leather welt", summary: "Joins the upper to the sole." },
  "3": { title: "Cork footbed", summary: "Shapes to the wearer over time." },
};

export async function loader(ctx: LoaderContext) {
  const id = ctx.params.id ?? "";
  const item = ITEMS[id];
  if (!item) return notFound();
  return { id, ...item };
}

export default function ItemDetail() {
  const params = useParams();
  const data = useLoaderData<{ id: string; title: string; summary: string }>();
  return (
    <section>
      <h1>{data?.title ?? "Item " + (params.id ?? "")}</h1>
      <p>{data?.summary}</p>
      <p><Link href="/items">Back to items</Link></p>
    </section>
  );
}
`,
    "app/profile+server.tsx": `import { Form, useActionData, useLoaderData } from "welt";
import type { ActionContext } from "welt/server";

let displayName = "Alex";

export const meta = [{ title: "Profile — ${projectName}" }];

export async function loader() {
  return { displayName };
}

export async function action(ctx: ActionContext) {
  const next = String(ctx.fields.name ?? "").trim();
  if (!next) return { error: "Name is required." };
  displayName = next;
  return { updated: displayName };
}

export default function ProfileTab() {
  const data = useLoaderData<{ displayName: string }>();
  const actionResult = useActionData<{ updated?: string; error?: string }>();
  return (
    <section>
      <h1>Profile</h1>
      <p>Signed in as <strong data-testid="profile-name">{data?.displayName ?? displayName}</strong></p>
      <Form method="post">
        <label>
          Display name
          <input name="name" type="text" defaultValue={data?.displayName ?? displayName} />
        </label>
        <button type="submit">Update name</button>
      </Form>
      {actionResult?.updated ? <p data-testid="profile-saved">Updated to {actionResult.updated}</p> : null}
    </section>
  );
}
`,
    "app/settings.sheet+server.tsx": `export const meta = [{ title: "Settings — ${projectName}" }];

export default function SettingsSheet() {
  return (
    <section>
      <h2>Settings</h2>
      <p>Opened as a sheet with its own URL.</p>
    </section>
  );
}
`,
  };
}

export function scaffoldProject(options: ScaffoldOptions): ScaffoldResult {
  const template: TemplateName = options.template ?? "blank";
  if (template !== "blank" && template !== "tabs" && template !== "full") {
    throw new Error(`Unknown template "${String(template)}". Use "blank", "tabs", or "full".`);
  }

  const targetDir = resolve(options.dir);
  if (existsSync(targetDir) && readdirSync(targetDir).length > 0) {
    throw new Error(`Target directory "${targetDir}" is not empty.`);
  }

  const rawName = basename(targetDir)
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, "-")
    .replace(/^-+|-+$/g, "");
  const projectName = rawName || "welt-app";
  const weltSpec = options.weltVersion ?? "^0.1.0";
  const filesMap =
    template === "full"
      ? buildFullTemplateFiles(projectName, weltSpec, options.cordwainVersion)
      : buildFiles(projectName, template, weltSpec);
  const written: string[] = [];

  mkdirSync(targetDir, { recursive: true });
  for (const [rel, content] of Object.entries(filesMap)) {
    const abs = join(targetDir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
    written.push(rel);
  }

  return { dir: targetDir, template, files: written };
}
