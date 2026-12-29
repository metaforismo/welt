export function buildFullTemplateFiles(
  projectName: string,
  weltSpec: string,
  cordwainSpec?: string,
): Record<string, string> {
  const useCordwain = Boolean(cordwainSpec);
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
        test: "welt test",
        verify: "welt verify",
      },
      dependencies: {
        ...(cordwainSpec ? { cordwain: cordwainSpec } : {}),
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
      include: ["app/**/*", "test/**/*", ".welt/routes.d.ts", "welt.config.ts"],
    },
    null,
    2,
  );

  const configTs = `import { defineConfig } from "welt/config";

export default defineConfig({
  routesDir: "app",
  web: {
    defaultRenderMode: "server",
    adapter: "node",
    siteUrl: "http://localhost:3000",
  },
});
`;

  const themeImports = useCordwain
    ? `import { defaultConfig, setTheme as setCordwainTheme, themeCss, themeScript } from "cordwain/theme";`
    : "";

  const baseTokensExpr = useCordwain
    ? `themeCss(defaultConfig)`
    : `\`
*,::before,::after{box-sizing:border-box}
:root,[data-theme="light"]{
  color-scheme:light;
  --ui-base:#F2EFF0;--ui-raised:#FBF9FA;--ui-well:#E6E1E3;--ui-control:#EBE6E8;
  --ui-ink:#271A1E;--ui-ink-secondary:#5C4E52;--ui-line:rgba(39,26,30,0.14);
  --ui-line-strong:rgba(39,26,30,0.24);--ui-accent:#531C26;--ui-on-accent:#FEF4F4;
  --ui-accent-ink:#732031;--ui-focus:#B56A17;--ui-success:#296A3B;--ui-danger:#BD1D1B;--ui-danger-fill:#BD1D1B;
  --ui-radius-sm:7px;--ui-radius-md:10px;--ui-font-ui:system-ui,-apple-system,sans-serif;
  --ui-font-code:ui-monospace,Menlo,Consolas,monospace;
}
[data-theme="dark"]{
  color-scheme:dark;
  --ui-base:#171113;--ui-raised:#21181B;--ui-well:#0F090B;--ui-control:#392D32;
  --ui-ink:#F2EDED;--ui-ink-secondary:#C2B7B9;--ui-line:rgba(242,237,237,0.14);
  --ui-line-strong:rgba(242,237,237,0.24);--ui-accent:#7A2C35;--ui-on-accent:#FFF6F6;
  --ui-accent-ink:#F1B1B5;--ui-focus:#F1AF57;--ui-success:#76CF8A;--ui-danger:#FB8274;--ui-danger-fill:#BF2516;
  --ui-radius-sm:7px;--ui-radius-md:10px;--ui-font-ui:system-ui,-apple-system,sans-serif;
  --ui-font-code:ui-monospace,Menlo,Consolas,monospace;
}
@media (prefers-color-scheme:dark){
  :root:not([data-theme]){
    color-scheme:dark;
    --ui-base:#171113;--ui-raised:#21181B;--ui-well:#0F090B;--ui-control:#392D32;
    --ui-ink:#F2EDED;--ui-ink-secondary:#C2B7B9;--ui-line:rgba(242,237,237,0.14);
    --ui-line-strong:rgba(242,237,237,0.24);--ui-accent:#7A2C35;--ui-on-accent:#FFF6F6;
    --ui-accent-ink:#F1B1B5;--ui-focus:#F1AF57;--ui-success:#76CF8A;--ui-danger:#FB8274;--ui-danger-fill:#BF2516;
  }
}
\``;

  const themeScriptExpr = useCordwain
    ? `themeScript()`
    : `\`try{var t=localStorage.getItem("ui-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;}catch(e){}\``;

  const setThemeCall = useCordwain
    ? `setCordwainTheme(next);`
    : `document.documentElement.setAttribute("data-theme", next); try { localStorage.setItem("ui-theme", next); } catch {}`;

  return {
    "package.json": pkgJson + "\n",
    "tsconfig.json": tsconfig + "\n",
    "welt.config.ts": configTs,
    ".gitignore": "node_modules/\ndist/\n.welt/\n",

    "app/_lib/auth.server.ts": `import { createCookieSession } from "welt/server";

export interface UserSession {
  readonly email: string;
  readonly name: string;
}

const SESSION_SECRET =
  process.env.SESSION_SECRET ?? "dev-only-welt-full-template-secret-change-me";

export const userSession = createCookieSession<UserSession>({
  name: "welt_session",
  secret: SESSION_SECRET,
  maxAge: 60 * 60 * 24 * 7,
  httpOnly: true,
  sameSite: "Lax",
});

export const DEMO_EMAIL = "alex@welt.dev";
export const DEMO_PASSWORD = "welt-demo";
`,

    "app/_lib/db.server.ts": `import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  column,
  defineSchema,
  defineTable,
  openDatabase,
  type InferRow,
  type WeltDatabase,
} from "welt/data";

export const ItemsTable = defineTable(
  "items",
  {
    id: column.text().primaryKey(),
    title: column.text().notNull(),
    category: column.text().default("Workshop"),
    status: column.text().default("open"),
    notes: column.text().default(""),
    updatedAt: column.timestamp().default(() => Date.now()),
  },
  {
    indexes: [{ name: "idx_items_status", columns: ["status"] }],
  },
);

export const SettingsTable = defineTable("settings", {
  key: column.text().primaryKey(),
  value: column.text().notNull(),
});

export const AppSchema = defineSchema({
  items: ItemsTable,
  settings: SettingsTable,
});

export type ItemRow = InferRow<typeof ItemsTable>;

const MIGRATIONS = [
  {
    version: 1,
    name: "init-items-and-settings",
    up: async (ctx: {
      createTable: (t: typeof ItemsTable | typeof SettingsTable) => Promise<void>;
    }) => {
      await ctx.createTable(ItemsTable);
      await ctx.createTable(SettingsTable);
    },
  },
];

let dbPromise: Promise<WeltDatabase<typeof AppSchema.tables>> | null = null;

export function getDb(): Promise<WeltDatabase<typeof AppSchema.tables>> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const dbPath = resolve(process.cwd(), ".welt", "app.sqlite");
      mkdirSync(dirname(dbPath), { recursive: true });
      const db = await openDatabase({
        schema: AppSchema,
        filename: dbPath,
        migrations: MIGRATIONS,
      });

      const existing = await db.table("items").query().count();
      if (existing === 0) {
        const now = Date.now();
        await db.table("items").insert({
          id: "1",
          title: "Goodyear welt outsole",
          category: "Footwear",
          status: "open",
          notes: "Inspect stitching tension and cork fill along the midsole seam.",
          updatedAt: now - 3_600_000,
        });
        await db.table("items").insert({
          id: "2",
          title: "Vegetable-tanned upper pattern",
          category: "Materials",
          status: "in_progress",
          notes: "Verify heel counter skiving tolerance at 1.4 mm.",
          updatedAt: now - 7_200_000,
        });
        await db.table("items").insert({
          id: "3",
          title: "Waxed linen thread batch",
          category: "Supplies",
          status: "done",
          notes: "Passed moisture and tensile checks for winter production.",
          updatedAt: now - 10_800_000,
        });
      }

      const existingName = await db.table("settings").get("workspaceName");
      if (!existingName) {
        await db.table("settings").insert({ key: "workspaceName", value: "${projectName}" });
      }
      return db;
    })();
  }
  return dbPromise;
}
`,

    "app/_layout.tsx": `import { useState } from "react";
import { Link, Slot, useLoaderData, usePathname, type MetaExport } from "welt";
import type { LoaderContext } from "welt/server";
${themeImports}
import { userSession } from "./_lib/auth.server";
import { getDb } from "./_lib/db.server";

const LAYOUT_CSS = \`
body {
  margin: 0;
  background: var(--ui-base);
  color: var(--ui-ink);
  font-family: var(--ui-font-ui, system-ui, sans-serif);
  line-height: 1.55;
  overflow-wrap: anywhere;
}
a {
  color: var(--ui-accent-ink);
  text-underline-offset: 2px;
}
a:focus-visible, button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 2px solid var(--ui-focus);
  outline-offset: 2px;
}
.app-shell {
  min-height: 100vh;
  max-width: 960px;
  margin-inline: auto;
  padding: 1.25rem 1.25rem 3rem;
}
.app-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  padding-bottom: 1rem;
  margin-bottom: 1.75rem;
  border-bottom: 1px solid var(--ui-line-strong);
}
.app-nav {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem 1.125rem;
}
.app-brand {
  font-weight: 700;
  text-decoration: none;
  color: var(--ui-ink);
  letter-spacing: -0.01em;
}
.nav-link {
  text-decoration: none;
  color: var(--ui-ink-secondary);
  font-weight: 500;
}
.nav-link[aria-current="page"] {
  color: var(--ui-ink);
  text-decoration: underline;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.panel {
  background: var(--ui-raised);
  border: 1px solid var(--ui-line);
  border-radius: var(--ui-radius-md, 10px);
  padding: 1.25rem;
}
.stack {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
  gap: 1rem;
}
.muted {
  color: var(--ui-ink-secondary);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  flex: 1 1 200px;
}
.field label {
  font-size: 0.875rem;
  font-weight: 600;
}
input, select, textarea {
  font: inherit;
  color: var(--ui-ink);
  background: var(--ui-raised);
  border: 1px solid var(--ui-line-strong);
  border-radius: var(--ui-radius-sm, 7px);
  padding: 0.5rem 0.7rem;
  max-width: 100%;
  width: 100%;
}
button, .btn {
  font: inherit;
  font-weight: 600;
  color: var(--ui-ink);
  background: var(--ui-control);
  border: 1px solid var(--ui-line-strong);
  border-radius: var(--ui-radius-sm, 7px);
  padding: 0.45rem 0.85rem;
  cursor: pointer;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.4rem;
}
.btn-primary {
  background: var(--ui-accent);
  color: var(--ui-on-accent);
  border-color: transparent;
}
.btn-danger {
  background: var(--ui-danger-fill, #BF2516);
  color: #FFF8F7;
  border-color: transparent;
}
.badge {
  display: inline-block;
  font-size: 0.8125rem;
  font-weight: 600;
  padding: 0.15rem 0.55rem;
  border-radius: 999px;
  background: var(--ui-well);
  color: var(--ui-ink);
  border: 1px solid var(--ui-line);
}
.alert {
  padding: 0.75rem 1rem;
  border-radius: var(--ui-radius-sm, 7px);
  border: 1px solid var(--ui-line-strong);
  background: var(--ui-well);
}
h1 { margin: 0 0 0.5rem; font-size: 1.75rem; line-height: 1.2; letter-spacing: -0.02em; }
h2 { margin: 0 0 0.5rem; font-size: 1.2rem; line-height: 1.3; }
p { margin: 0; }
\`;

const FULL_CSS = ${baseTokensExpr} + "\\n" + LAYOUT_CSS;
const INIT_THEME_JS = ${themeScriptExpr};

interface RootLayoutData {
  readonly workspaceName: string;
  readonly userEmail: string | null;
  readonly theme: "light" | "dark" | null;
}

export async function loader(ctx: LoaderContext): Promise<RootLayoutData> {
  const db = await getDb();
  const ws = await db.table("settings").get("workspaceName");
  const session = await userSession.get(ctx.cookies);
  const rawTheme = ctx.cookies.get("welt_theme");
  const theme = rawTheme === "dark" || rawTheme === "light" ? rawTheme : null;
  return {
    workspaceName: ws?.value ?? "${projectName}",
    userEmail: session?.email ?? null,
    theme,
  };
}

export const meta: MetaExport = ({ data }) => {
  const d = data as RootLayoutData | undefined;
  return [
    {
      tagName: "html",
      lang: "en",
      ...(d?.theme ? { "data-theme": d.theme } : {}),
    },
    { tagName: "style", content: FULL_CSS },
    { tagName: "script", content: INIT_THEME_JS },
    { title: d?.workspaceName ?? "${projectName}" },
    { name: "description", content: "Full-stack Welt application with SQLite, sessions, API, and dark/light themes." },
  ];
};

export default function RootLayout() {
  const data = useLoaderData<RootLayoutData>();
  const pathname = usePathname();
  const [overrideTheme, setOverrideTheme] = useState<"light" | "dark" | null>(null);
  const activeTheme = overrideTheme ?? data?.theme ?? null;

  const toggleTheme = (): void => {
    const current =
      document.documentElement.getAttribute("data-theme") ??
      (window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    const next: "light" | "dark" = current === "dark" ? "light" : "dark";
    ${setThemeCall}
    document.cookie = \`welt_theme=\${next}; Path=/; Max-Age=31536000; SameSite=Lax\`;
    setOverrideTheme(next);
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <nav className="app-nav" aria-label="Primary">
          <Link href="/" className="app-brand">
            {data?.workspaceName ?? "${projectName}"}
          </Link>
          <Link href="/" className="nav-link" aria-current={pathname === "/" ? "page" : undefined}>
            Items
          </Link>
          <Link
            href="/settings"
            className="nav-link"
            aria-current={pathname === "/settings" ? "page" : undefined}
          >
            Settings
          </Link>
          <Link
            href="/sign-in"
            className="nav-link"
            aria-current={pathname === "/sign-in" ? "page" : undefined}
            data-testid="nav-auth"
          >
            {data?.userEmail ?? "Sign in"}
          </Link>
        </nav>

        <div className="toolbar">
          <button
            type="button"
            data-testid="theme-toggle"
            onClick={toggleTheme}
          >
            {activeTheme === "dark" ? "Switch to light" : "Switch to dark"}
          </button>
        </div>
      </header>

      <main className="stack">
        <Slot />
      </main>
    </div>
  );
}
`,

    "app/index+server.tsx": `import { Form, Link, useActionData, useLoaderData } from "welt";
import { redirect, type ActionContext, type LoaderContext } from "welt/server";
import { getDb, type ItemRow } from "./_lib/db.server";

interface ListPageData {
  readonly items: readonly ItemRow[];
  readonly q: string;
  readonly status: string;
}

export async function loader(ctx: LoaderContext): Promise<ListPageData> {
  const db = await getDb();
  const q = String(ctx.search.q ?? "").trim();
  const status = String(ctx.search.status ?? "all").trim();
  const where: Record<string, unknown> = {};
  if (status && status !== "all") where.status = status;
  if (q) where.title = { $contains: q };

  const items = await db
    .table("items")
    .query({
      where: Object.keys(where).length > 0 ? where : undefined,
      orderBy: { column: "updatedAt", direction: "desc" },
    })
    .all();

  return { items, q, status };
}

export async function action(ctx: ActionContext) {
  const title = String(ctx.fields.title ?? "").trim();
  const category = String(ctx.fields.category ?? "Workshop").trim() || "Workshop";
  const notes = String(ctx.fields.notes ?? "").trim();
  if (title.length < 2) {
    return { error: "Enter a title with at least 2 characters." };
  }
  const db = await getDb();
  const id = \`item-\${Date.now().toString(36)}\`;
  await db.table("items").insert({
    id,
    title,
    category,
    status: "open",
    notes,
    updatedAt: Date.now(),
  });
  return redirect(\`/items/\${id}\`, 303);
}

export default function ItemsListPage() {
  const data = useLoaderData<ListPageData>();
  const actionResult = useActionData<{ error?: string }>();
  const items = data?.items ?? [];

  return (
    <div className="stack">
      <section className="stack">
        <h1>Workshop ledger</h1>
        <p className="muted">
          Records stored in SQLite via <code>welt/data</code>, accessible with or without JavaScript.
        </p>
      </section>

      <section className="panel">
        <Form method="get" action="/" className="row">
          <div className="field">
            <label htmlFor="filter-q">Search items</label>
            <input
              id="filter-q"
              name="q"
              type="search"
              defaultValue={data?.q ?? ""}
              placeholder="Filter by title"
            />
          </div>
          <div className="field" style={{ maxWidth: 200 }}>
            <label htmlFor="filter-status">Status</label>
            <select id="filter-status" name="status" defaultValue={data?.status ?? "all"}>
              <option value="all">All statuses</option>
              <option value="open">Open</option>
              <option value="in_progress">In progress</option>
              <option value="done">Done</option>
            </select>
          </div>
          <div style={{ alignSelf: "flex-end" }}>
            <button type="submit">Filter</button>
          </div>
        </Form>
      </section>

      <section className="grid" aria-label="Items list">
        {items.length === 0 ? (
          <div className="panel">
            <p className="muted">No items match the current filter.</p>
          </div>
        ) : (
          items.map((item) => (
            <article key={item.id} className="panel stack" data-testid={\`item-card-\${item.id}\`}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="badge">{item.status.replace("_", " ")}</span>
                <span className="muted">{item.category}</span>
              </div>
              <h2>
                <Link href={\`/items/\${item.id}\`}>{item.title}</Link>
              </h2>
              <p className="muted">{item.notes || "No notes yet."}</p>
            </article>
          ))
        )}
      </section>

      <section className="panel stack">
        <h2>Add item</h2>
        {actionResult?.error ? (
          <p className="alert" role="alert">
            {actionResult.error}
          </p>
        ) : null}
        <Form method="post" className="stack">
          <div className="row">
            <div className="field">
              <label htmlFor="new-title">Title</label>
              <input id="new-title" name="title" type="text" required placeholder="New item title" />
            </div>
            <div className="field">
              <label htmlFor="new-category">Category</label>
              <input id="new-category" name="category" type="text" defaultValue="Workshop" />
            </div>
          </div>
          <div className="field">
            <label htmlFor="new-notes">Notes</label>
            <textarea id="new-notes" name="notes" rows={2} placeholder="Inspection or build notes" />
          </div>
          <div>
            <button type="submit" className="btn-primary">
              Create item
            </button>
          </div>
        </Form>
      </section>
    </div>
  );
}
`,

    "app/items/[id]+server.tsx": `import { Form, Link, useActionData, useLoaderData } from "welt";
import { notFound, redirect, type ActionContext, type LoaderContext } from "welt/server";
import { getDb, type ItemRow } from "../_lib/db.server";

export async function loader(ctx: LoaderContext): Promise<{ readonly item: ItemRow }> {
  const db = await getDb();
  const id = ctx.params.id ?? "";
  const item = await db.table("items").get(id);
  if (!item) throw notFound();
  return { item };
}

export async function action(ctx: ActionContext) {
  const db = await getDb();
  const id = ctx.params.id ?? "";
  const intent = String(ctx.fields.intent ?? "save");

  if (intent === "delete") {
    await db.table("items").delete(id);
    return redirect("/", 303);
  }

  const title = String(ctx.fields.title ?? "").trim();
  const category = String(ctx.fields.category ?? "").trim() || "Workshop";
  const status = String(ctx.fields.status ?? "open").trim();
  const notes = String(ctx.fields.notes ?? "").trim();

  if (title.length < 2) {
    return { error: "Title must be at least 2 characters." };
  }

  const updated = await db.table("items").update(id, {
    title,
    category,
    status,
    notes,
    updatedAt: Date.now(),
  });
  if (!updated) throw notFound();
  return { saved: true, title: updated.title };
}

export default function ItemDetailPage() {
  const data = useLoaderData<{ readonly item: ItemRow }>();
  const result = useActionData<{ saved?: boolean; title?: string; error?: string }>();
  const item = data?.item;

  if (!item) {
    return (
      <section className="panel stack">
        <h1>Item not found</h1>
        <p><Link href="/">Back to items</Link></p>
      </section>
    );
  }

  return (
    <div className="stack">
      <p>
        <Link href="/">Back to items</Link>
      </p>

      <section className="panel stack">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h1>{item.title}</h1>
          <span className="badge" data-testid="item-status">{item.status.replace("_", " ")}</span>
        </div>

        {result?.error ? (
          <p className="alert" role="alert">
            {result.error}
          </p>
        ) : null}
        {result?.saved ? (
          <p className="alert" role="status" data-testid="saved-banner">
            Saved changes to {result.title}.
          </p>
        ) : null}

        <Form method="post" className="stack">
          <div className="row">
            <div className="field">
              <label htmlFor="detail-title">Title</label>
              <input id="detail-title" name="title" type="text" defaultValue={item.title} required />
            </div>
            <div className="field">
              <label htmlFor="detail-category">Category</label>
              <input id="detail-category" name="category" type="text" defaultValue={item.category} />
            </div>
            <div className="field" style={{ maxWidth: 200 }}>
              <label htmlFor="detail-status">Status</label>
              <select id="detail-status" name="status" defaultValue={item.status}>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="done">Done</option>
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="detail-notes">Notes</label>
            <textarea id="detail-notes" name="notes" rows={4} defaultValue={item.notes} />
          </div>

          <div className="row">
            <button type="submit" name="intent" value="save" className="btn-primary">
              Save changes
            </button>
            <button type="submit" name="intent" value="delete" className="btn-danger">
              Delete item
            </button>
          </div>
        </Form>
      </section>
    </div>
  );
}
`,

    "app/sign-in+server.tsx": `import { Form, Link, useActionData, useLoaderData } from "welt";
import { redirect, type ActionContext, type LoaderContext } from "welt/server";
import { DEMO_EMAIL, DEMO_PASSWORD, userSession, type UserSession } from "./_lib/auth.server";

export async function loader(ctx: LoaderContext): Promise<{ readonly user: UserSession | null }> {
  const user = await userSession.get(ctx.cookies);
  return { user };
}

export async function action(ctx: ActionContext) {
  const intent = String(ctx.fields.intent ?? "sign-in");
  if (intent === "sign-out") {
    userSession.clear(ctx.cookies);
    return redirect("/sign-in", 303);
  }

  const email = String(ctx.fields.email ?? "").trim().toLowerCase();
  const password = String(ctx.fields.password ?? "");

  if (email !== DEMO_EMAIL || password !== DEMO_PASSWORD) {
    return { error: "Invalid email or password." };
  }

  await userSession.set(ctx.cookies, { email, name: "Alex" });
  return redirect("/settings", 303);
}

export default function SignInPage() {
  const data = useLoaderData<{ readonly user: UserSession | null }>();
  const result = useActionData<{ error?: string }>();

  if (data?.user) {
    return (
      <section className="panel stack">
        <h1>Signed in</h1>
        <p>
          Active account: <strong data-testid="signed-in-email">{data.user.email}</strong>
        </p>
        <div className="row">
          <Link href="/settings" className="btn btn-primary">
            Open settings
          </Link>
          <Form method="post">
            <button type="submit" name="intent" value="sign-out">
              Sign out
            </button>
          </Form>
        </div>
      </section>
    );
  }

  return (
    <section className="panel stack" style={{ maxWidth: 460 }}>
      <h1>Sign in</h1>
      <p className="muted">
        Demo credentials: <code>alex@welt.dev</code> / <code>welt-demo</code>
      </p>
      {result?.error ? (
        <p className="alert" role="alert">
          {result.error}
        </p>
      ) : null}
      <Form method="post" className="stack">
        <div className="field">
          <label htmlFor="signin-email">Email</label>
          <input
            id="signin-email"
            name="email"
            type="email"
            autoComplete="username"
            defaultValue="alex@welt.dev"
            required
          />
        </div>
        <div className="field">
          <label htmlFor="signin-password">Password</label>
          <input
            id="signin-password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        <div>
          <button type="submit" name="intent" value="sign-in" className="btn-primary">
            Sign in
          </button>
        </div>
      </Form>
    </section>
  );
}
`,

    "app/settings+server.tsx": `import { Form, Link, useActionData, useLoaderData } from "welt";
import type { ActionContext, LoaderContext } from "welt/server";
import { userSession, type UserSession } from "./_lib/auth.server";
import { getDb } from "./_lib/db.server";

interface SettingsData {
  readonly workspaceName: string;
  readonly theme: "system" | "light" | "dark";
  readonly user: UserSession | null;
}

export async function loader(ctx: LoaderContext): Promise<SettingsData> {
  const db = await getDb();
  const ws = await db.table("settings").get("workspaceName");
  const user = await userSession.get(ctx.cookies);
  const rawTheme = ctx.cookies.get("welt_theme");
  const theme = rawTheme === "dark" || rawTheme === "light" ? rawTheme : "system";
  return {
    workspaceName: ws?.value ?? "${projectName}",
    theme,
    user,
  };
}

export async function action(ctx: ActionContext) {
  const workspaceName = String(ctx.fields.workspaceName ?? "").trim();
  const theme = String(ctx.fields.theme ?? "system");

  if (workspaceName.length < 2) {
    return { error: "Workspace name must be at least 2 characters." };
  }

  const db = await getDb();
  await db.table("settings").upsert({ key: "workspaceName", value: workspaceName });

  if (theme === "dark" || theme === "light") {
    ctx.cookies.set("welt_theme", theme, {
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
      sameSite: "Lax",
    });
  } else {
    ctx.cookies.delete("welt_theme", { path: "/" });
  }

  return { saved: true, workspaceName, theme };
}

export default function SettingsPage() {
  const data = useLoaderData<SettingsData>();
  const result = useActionData<{ saved?: boolean; workspaceName?: string; theme?: string; error?: string }>();

  return (
    <div className="stack">
      <section className="panel stack" style={{ maxWidth: 540 }}>
        <h1>Settings</h1>
        <p className="muted">
          {data?.user ? (
            <>Signed in as <strong data-testid="settings-user">{data.user.email}</strong>.</>
          ) : (
            <>Viewing as guest. <Link href="/sign-in">Sign in</Link> to manage your session.</>
          )}
        </p>

        {result?.error ? (
          <p className="alert" role="alert">
            {result.error}
          </p>
        ) : null}
        {result?.saved ? (
          <p className="alert" role="status" data-testid="settings-saved">
            Settings saved ({result.workspaceName}, theme: {result.theme}).
          </p>
        ) : null}

        <Form method="post" className="stack">
          <div className="field">
            <label htmlFor="ws-name">Workspace name</label>
            <input
              id="ws-name"
              name="workspaceName"
              type="text"
              defaultValue={data?.workspaceName ?? "${projectName}"}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="theme-select">Appearance</label>
            <select id="theme-select" name="theme" defaultValue={data?.theme ?? "system"}>
              <option value="system">System default</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </div>

          <div>
            <button type="submit" className="btn-primary">
              Save settings
            </button>
          </div>
        </Form>
      </section>
    </div>
  );
}
`,

    "app/api/health+api.ts": `import { json } from "welt/server";
import { getDb } from "../_lib/db.server";

export async function GET() {
  const db = await getDb();
  const count = await db.table("items").query().count();
  return json({ ok: true, items: count, backend: db.kind });
}
`,

    "app/api/items+api.ts": `import { json, type ApiContext } from "welt/server";
import { getDb } from "../_lib/db.server";

export const bodySchema = {
  "~standard": {
    version: 1 as const,
    vendor: "welt",
    validate(raw: unknown) {
      const rec = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const title = typeof rec.title === "string" ? rec.title.trim() : "";
      if (title.length < 2) {
        return { issues: [{ message: "title must be at least 2 characters" }] };
      }
      const category = typeof rec.category === "string" && rec.category.trim() ? rec.category.trim() : "Workshop";
      const notes = typeof rec.notes === "string" ? rec.notes.trim() : "";
      return { value: { title, category, notes } };
    },
  },
};

export async function GET(ctx: ApiContext) {
  const db = await getDb();
  const status = String(ctx.search.status ?? "").trim();
  const q = String(ctx.search.q ?? "").trim();
  const where: Record<string, unknown> = {};
  if (status && status !== "all") where.status = status;
  if (q) where.title = { $contains: q };
  const items = await db
    .table("items")
    .query({
      where: Object.keys(where).length > 0 ? where : undefined,
      orderBy: { column: "updatedAt", direction: "desc" },
    })
    .all();
  return json({ items });
}

export async function POST(ctx: ApiContext) {
  const body = ctx.body as { title: string; category: string; notes: string };
  const db = await getDb();
  const id = \`api-\${Date.now().toString(36)}\`;
  const created = await db.table("items").insert({
    id,
    title: body.title,
    category: body.category,
    status: "open",
    notes: body.notes,
    updatedAt: Date.now(),
  });
  return json({ item: created }, { status: 201 });
}
`,

    "test/app.test.mjs": `import { test } from "welt/test";

test("list, detail edit, sign in, settings, and dark/light theme work end to end", async ({ screen }) => {
  await screen.open("/");
  await screen.see("Workshop ledger");
  await screen.see("Goodyear welt outsole");

  // Open detail route, update status and save
  await screen.tap("Goodyear welt outsole");
  await screen.see("Save changes");
  await screen.choose("Status", "Done");
  await screen.tap("Save changes");
  await screen.see("Saved changes");

  // Sign in flow
  await screen.open("/sign-in");
  await screen.type("Password", "welt-demo");
  await screen.tap("Sign in");
  await screen.see("Signed in as alex@welt.dev");

  // Update settings & toggle theme
  await screen.choose("Appearance", "Dark");
  await screen.tap("Save settings");
  await screen.see("theme: dark");

  await screen.tap("Switch to light");
  await screen.see("Switch to dark");
});

test("JSON API health and items endpoints work", async ({ screen }) => {
  await screen.open("/api/health");
  await screen.see('"ok":true');

  await screen.open("/api/items");
  await screen.see("Goodyear welt outsole");
});
`,
  };
}
