import { useOptimistic } from "react";
import {
  Await,
  Form,
  Image,
  Link,
  defer,
  useLoaderData,
  useNavigation,
  type MetaExport,
} from "welt";
import { notFound, type LoaderContext } from "welt/server";
import { getSlowRecommendations, listProducts, type Product } from "../_lib/db.server";
import { formatPrice, getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../_lib/i18n";

export function generateStaticParams() {
  return SUPPORTED_LANGS.map((lang) => ({ lang }));
}

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const products = listProducts();
  const recommendations = getSlowRecommendations();
  return defer({
    lang,
    products,
    recommendations,
  });
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [
    { title: `${copy.catalogHeading} — ${copy.shopName}` },
    { name: "description", content: copy.catalogHeading },
  ];
};

interface CatalogLoaderData {
  readonly lang: Lang;
  readonly products: readonly Product[];
  readonly recommendations: Promise<readonly Product[]>;
}

export default function CatalogPage() {
  const data = useLoaderData<CatalogLoaderData>();
  const navigation = useNavigation();
  const lang: Lang = data?.lang ?? "en";
  const copy = getCopy(lang);
  const [optimisticAdded, addOptimistic] = useOptimistic<string | null, string>(
    null,
    (_prev, slug) => slug,
  );

  const submittingSlug =
    navigation.state === "submitting" && navigation.formData?.get("intent") === "add"
      ? String(navigation.formData.get("slug") ?? "")
      : optimisticAdded;

  return (
    <section>
      <h1>{copy.catalogHeading}</h1>
      <div
        data-testid="product-grid"
        style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 16 }}
      >
        {(data?.products ?? []).map((product) => {
          const text = product[lang];
          const isAdding = submittingSlug === product.slug;
          return (
            <article key={product.slug} className="card" data-testid={`product-${product.slug}`}>
              <Image
                src={product.image}
                alt={text.name}
                width={400}
                height={210}
                style={{ borderRadius: 6, marginBottom: 10 }}
              />
              <h2 style={{ margin: "0 0 6px" }}>
                <Link href={`/${lang}/products/${product.slug}`}>{text.name}</Link>
              </h2>
              <p style={{ margin: "0 0 8px", color: "var(--muted)" }}>{text.summary}</p>
              <p style={{ margin: "0 0 12px", fontWeight: 700 }} data-testid={`price-${product.slug}`}>
                {formatPrice(product.priceCents, lang)} · {product.stock} {copy.inStock}
              </p>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <Form
                  method="post"
                  action={`/${lang}/cart`}
                  onSubmit={() => addOptimistic(product.slug)}
                >
                  <input type="hidden" name="slug" value={product.slug} />
                  <input type="hidden" name="returnTo" value={`/${lang}`} />
                  <button
                    type="submit"
                    name="intent"
                    value="add"
                    className="btn-primary"
                    data-testid={`add-${product.slug}`}
                  >
                    {isAdding ? copy.adding : copy.addToCart}
                  </button>
                </Form>
                <Link href={`/${lang}/products/${product.slug}`}>{copy.viewProduct}</Link>
              </div>
            </article>
          );
        })}
      </div>

      <aside className="card" style={{ marginTop: 24 }} data-testid="recommendations-block">
        <h2>{copy.recommendationsTitle}</h2>
        <Await
          resolve={data?.recommendations ?? []}
          fallback={<p data-testid="recs-loading">{copy.recommendationsLoading}</p>}
          errorElement={<p role="alert">Recommendations unavailable.</p>}
        >
          {(recs) => (
            <ul data-testid="recs-list">
              {recs.map((item) => (
                <li key={item.slug}>
                  <Link href={`/${lang}/products/${item.slug}`}>{item[lang].name}</Link> —{" "}
                  {formatPrice(item.priceCents, lang)}
                </li>
              ))}
            </ul>
          )}
        </Await>
      </aside>
    </section>
  );
}
