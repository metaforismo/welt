import { Form, Image, Link, useLoaderData, useNavigation, type MetaExport } from "welt";
import { notFound, type LoaderContext } from "welt/server";
import { getProductBySlug, listProducts, type Product } from "../../_lib/db.server";
import { formatPrice, getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../../_lib/i18n";

export const revalidate = 60;
export const tags = ["products"];

export function generateStaticParams() {
  const products = listProducts();
  const out: Array<{ lang: string; slug: string }> = [];
  for (const lang of SUPPORTED_LANGS) {
    for (const p of products) {
      out.push({ lang, slug: p.slug });
    }
  }
  return out;
}

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  const slug = ctx.params.slug;
  if (!isLang(lang) || !slug) return notFound();
  const product = getProductBySlug(slug);
  if (!product) return notFound();
  ctx.tags("products", `product:${slug}`);
  return {
    lang,
    product,
    renderedAt: Date.now(),
  };
}

export const meta: MetaExport = ({ data, params }) => {
  const d = data as { lang: Lang; product: Product } | undefined;
  const lang: Lang = d?.lang ?? (isLang(params.lang) ? params.lang : "en");
  const copy = getCopy(lang);
  if (!d?.product) return [{ title: copy.shopName }];
  const text = d.product[lang];
  const ogImage = `/api/og/${encodeURIComponent(d.product.slug)}`;
  return [
    { title: `${text.name} — ${copy.shopName}` },
    { name: "description", content: text.summary },
    { property: "og:title", content: text.name },
    { property: "og:description", content: text.summary },
    { property: "og:type", content: "product" },
    { property: "og:image", content: ogImage },
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:image", content: ogImage },
  ];
};

export default function ProductDetailPage() {
  const data = useLoaderData<{ lang: Lang; product: Product; renderedAt: number }>();
  const navigation = useNavigation();
  if (!data?.product) return null;
  const { lang, product } = data;
  const copy = getCopy(lang);
  const text = product[lang];
  const isAdding =
    navigation.state === "submitting" &&
    navigation.formData?.get("intent") === "add" &&
    navigation.formData?.get("slug") === product.slug;

  return (
    <article className="card" data-testid="product-detail">
      <p>
        <Link href={`/${lang}`}>← {copy.backToShop}</Link>
      </p>
      <Image
        src={product.image}
        alt={text.name}
        width={800}
        height={420}
        priority
        style={{ borderRadius: 8, marginBottom: 16 }}
      />
      <h1>{text.name}</h1>
      <p style={{ fontSize: 20, fontWeight: 700 }} data-testid="detail-price">
        {formatPrice(product.priceCents, lang)}
      </p>
      <p>{text.description}</p>
      <Form method="post" action={`/${lang}/cart`}>
        <input type="hidden" name="slug" value={product.slug} />
        <input type="hidden" name="returnTo" value={`/${lang}/products/${product.slug}`} />
        <button type="submit" name="intent" value="add" className="btn-primary">
          {isAdding ? copy.adding : copy.addToCart}
        </button>
      </Form>
    </article>
  );
}
