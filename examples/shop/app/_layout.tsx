import { Slot, type MetaExport } from "welt";
import type { LoaderContext } from "welt/server";

const THEME_CSS = `:root{--bg:#fafaf9;--surface:#ffffff;--text:#1c1917;--muted:#57534e;--border:#e7e5e4;--accent:#1d4ed8;--accent-fg:#ffffff;--danger:#b91c1c}
:root[data-theme="dark"]{--bg:#0c0a09;--surface:#1c1917;--text:#f5f5f4;--muted:#a8a29e;--border:#292524;--accent:#60a5fa;--accent-fg:#0c0a09;--danger:#f87171}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0c0a09;--surface:#1c1917;--text:#f5f5f4;--muted:#a8a29e;--border:#292524;--accent:#60a5fa;--accent-fg:#0c0a09;--danger:#f87171}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,-apple-system,sans-serif;line-height:1.5}
a{color:var(--accent)}
button,input,select{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:6px 12px}
button{cursor:pointer}
.card{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:16px}
.btn-primary{background:var(--accent);color:var(--accent-fg);border-color:transparent;font-weight:600}
`;

// Runs before first paint with the per-request CSP nonce so dark mode never flashes.
const THEME_INIT_SCRIPT = `(function(){try{var d=document.documentElement;var cur=d.getAttribute("data-theme");if(cur==="dark"||cur==="light")return;var s=localStorage.getItem("welt_theme");if(s==="dark"||s==="light"){d.setAttribute("data-theme",s);return;}if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches){d.setAttribute("data-theme","dark");}}catch(e){}})();`;

export async function loader(ctx: LoaderContext) {
  const cookieTheme = ctx.cookies.get("welt_theme");
  const theme = cookieTheme === "dark" || cookieTheme === "light" ? cookieTheme : undefined;
  return { theme };
}

export const meta: MetaExport = ({ data }) => {
  const d = data as { theme?: "dark" | "light" } | undefined;
  return [
    {
      tagName: "html",
      ...(d?.theme ? { "data-theme": d.theme } : {}),
    },
    { tagName: "style", content: THEME_CSS },
    { tagName: "script", content: THEME_INIT_SCRIPT },
    { title: "Welt Workshop" },
    { name: "description", content: "Handcrafted goods built on Welt." },
  ];
};

export default function RootLayout() {
  return (
    <div data-testid="root-shell" style={{ minHeight: "100vh", padding: "16px 24px", maxWidth: 960, margin: "0 auto" }}>
      <Slot />
    </div>
  );
}
