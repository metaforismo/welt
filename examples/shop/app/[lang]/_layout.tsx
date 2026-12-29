import { useState } from "react";
import {
  Link,
  Slot,
  useLoaderData,
  useNavigation,
  useParams,
  usePathname,
  type MetaExport,
} from "welt";
import { notFound, type LoaderContext } from "welt/server";
import { readExistingCartId, staffSession } from "../_lib/auth.server";
import { getCartCount } from "../_lib/db.server";
import { getCopy, isLang, type Lang } from "../_lib/i18n";

export interface LangLayoutData {
  readonly lang: Lang;
  readonly cartCount: number;
  readonly staffEmail: string | null;
}

export async function loader(ctx: LoaderContext) {
  const rawLang = ctx.params.lang;
  if (!isLang(rawLang)) {
    return notFound();
  }
  const cartId = readExistingCartId(ctx.cookies);
  const cartCount = cartId ? getCartCount(cartId) : 0;
  const session = await staffSession.get(ctx.cookies);
  return {
    lang: rawLang,
    cartCount,
    staffEmail: session?.email ?? null,
  } satisfies LangLayoutData;
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  return [{ tagName: "html", lang }];
};

export default function LangLayout() {
  const data = useLoaderData<LangLayoutData>();
  const params = useParams<{ lang?: string }>();
  const pathname = usePathname();
  const navigation = useNavigation();
  const lang: Lang = data?.lang ?? (isLang(params.lang) ? params.lang : "en");
  const copy = getCopy(lang);
  const otherLang: Lang = lang === "en" ? "it" : "en";
  const switchedPath = pathname.startsWith(`/${lang}`)
    ? `/${otherLang}${pathname.slice(lang.length + 1)}`
    : `/${otherLang}`;

  // Optimistically bump header cart count while an add/inc form submission is in flight.
  let optimisticDelta = 0;
  if (navigation.state === "submitting" && navigation.formData) {
    const intent = navigation.formData.get("intent");
    if (intent === "add" || intent === "inc") optimisticDelta = 1;
    else if (intent === "dec") optimisticDelta = -1;
  }
  const displayCartCount = Math.max(0, (data?.cartCount ?? 0) + optimisticDelta);

  const [themeLabel, setThemeLabel] = useState<string>("");

  const toggleTheme = (): void => {
    const root = document.documentElement;
    const isDark =
      root.getAttribute("data-theme") === "dark" ||
      (!root.getAttribute("data-theme") &&
        window.matchMedia?.("(prefers-color-scheme: dark)").matches);
    const next = isDark ? "light" : "dark";
    root.setAttribute("data-theme", next);
    root.setAttribute("data-welt-theme-locked", "1");
    try {
      localStorage.setItem("welt_theme", next);
    } catch {
      // Ignore private-mode storage errors.
    }
    document.cookie = `welt_theme=${next}; Path=/; Max-Age=31536000; SameSite=Lax`;
    setThemeLabel(next);
  };

  return (
    <div data-testid="lang-layout" data-lang={lang}>
      <header
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          paddingBottom: 14,
          marginBottom: 20,
          borderBottom: "1px solid var(--border)",
        }}
      >
        <nav aria-label="Primary" style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          <Link href={`/${lang}`} style={{ fontWeight: 700, textDecoration: "none", color: "var(--text)" }}>
            {copy.shopName}
          </Link>
          <Link href={`/${lang}`}>{copy.navCatalog}</Link>
          <Link href={`/${lang}/search`}>{copy.navSearch}</Link>
          <Link href={`/${lang}/cart`}>
            {copy.navCart} (<span data-testid="cart-count">{displayCartCount}</span>)
          </Link>
          <Link href={`/${lang}/manifesto`}>{copy.navManifesto}</Link>
          <Link href={`/${lang}/admin`}>{copy.navAdmin}</Link>
          {data?.staffEmail ? (
            <Link href={`/${lang}/sign-in`} data-testid="staff-indicator">
              {data.staffEmail}
            </Link>
          ) : (
            <Link href={`/${lang}/sign-in`}>{copy.navSignIn}</Link>
          )}
        </nav>

        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Link href={switchedPath} data-testid="lang-switch">
            {otherLang.toUpperCase()}
          </Link>
          <button
            type="button"
            data-testid="theme-toggle"
            aria-label={copy.toggleTheme}
            onClick={toggleTheme}
          >
            {themeLabel ? `${copy.toggleTheme} (${themeLabel})` : copy.toggleTheme}
          </button>
        </div>
      </header>

      <main>
        <Slot />
      </main>
    </div>
  );
}
