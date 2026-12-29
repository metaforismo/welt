import { Form, Link, useLoaderData, type MetaExport, type StandardSchemaV1 } from "welt";
import { notFound, type LoaderContext } from "welt/server";
import { searchProducts, type Product } from "../_lib/db.server";
import { formatPrice, getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../_lib/i18n";

export interface SearchQuery {
  readonly q: string;
  readonly category: string;
}

export const searchSchema: StandardSchemaV1<unknown, SearchQuery> = {
  "~standard": {
    version: 1,
    vendor: "welt-shop",
    validate(raw) {
      const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const qRaw = Array.isArray(obj.q) ? obj.q[0] : obj.q;
      const catRaw = Array.isArray(obj.category) ? obj.category[0] : obj.category;
      const q = typeof qRaw === "string" ? qRaw.slice(0, 80) : "";
      const category = typeof catRaw === "string" && catRaw ? catRaw.slice(0, 32) : "all";
      return { value: { q, category } };
    },
  },
};

export function generateStaticParams() {
  return SUPPORTED_LANGS.map((lang) => ({ lang }));
}

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const query = ctx.search as unknown as SearchQuery;
  const results = searchProducts(query.q ?? "", query.category ?? "all");
  return {
    lang,
    q: query.q ?? "",
    category: query.category ?? "all",
    results,
  };
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [{ title: `${copy.searchHeading} — ${copy.shopName}` }];
};

export default function SearchPage() {
  const data = useLoaderData<{
    lang: Lang;
    q: string;
    category: string;
    results: readonly Product[];
  }>();
  const lang = data?.lang ?? "en";
  const copy = getCopy(lang);

  return (
    <section>
      <h1>{copy.searchHeading}</h1>
      <Form method="get" action={`/${lang}/search`} style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }}>
        <input
          name="q"
          type="search"
          aria-label={copy.searchHeading}
          defaultValue={data?.q ?? ""}
          placeholder={copy.searchPlaceholder}
        />
        <select name="category" aria-label="Category" defaultValue={data?.category ?? "all"}>
          <option value="all">All</option>
          <option value="boots">Boots</option>
          <option value="leather">Leather</option>
          <option value="bags">Bags</option>
          <option value="care">Care</option>
        </select>
        <button type="submit" className="btn-primary">
          {copy.searchSubmit}
        </button>
      </Form>

      {(data?.results ?? []).length === 0 ? (
        <p data-testid="search-empty">{copy.searchNoResults}</p>
      ) : (
        <ul data-testid="search-results" style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
          {(data?.results ?? []).map((p) => (
            <li key={p.slug} className="card">
              <Link href={`/${lang}/products/${p.slug}`} style={{ fontWeight: 700 }}>
                {p[lang].name}
              </Link>{" "}
              — {formatPrice(p.priceCents, lang)}
              <p style={{ margin: "4px 0 0", color: "var(--muted)" }}>{p[lang].summary}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
