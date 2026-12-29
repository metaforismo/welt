import { Form, Link, useLoaderData, type MetaExport } from "welt";
import { notFound, redirect, type ActionContext, type LoaderContext } from "welt/server";
import { ensureCartId, readExistingCartId } from "../_lib/auth.server";
import { getCart, listProducts, mutateCart, type Product } from "../_lib/db.server";
import { formatPrice, getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../_lib/i18n";

export function generateStaticParams() {
  return SUPPORTED_LANGS.map((lang) => ({ lang }));
}

interface CartLine {
  readonly product: Product;
  readonly qty: number;
  readonly subtotalCents: number;
}

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const cartId = readExistingCartId(ctx.cookies);
  const rawCart = cartId ? getCart(cartId) : {};
  const products = listProducts();
  const lines: CartLine[] = [];
  let totalCents = 0;

  for (const [slug, qty] of Object.entries(rawCart)) {
    const product = products.find((p) => p.slug === slug);
    if (!product || qty <= 0) continue;
    const subtotalCents = product.priceCents * qty;
    totalCents += subtotalCents;
    lines.push({ product, qty, subtotalCents });
  }

  return { lang, lines, totalCents };
}

export async function action(ctx: ActionContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const cartId = ensureCartId(ctx.cookies);
  const rawIntent = String(ctx.fields.intent ?? "add");
  const slug = String(ctx.fields.slug ?? "");
  const returnTo = String(ctx.fields.returnTo ?? "");

  if (
    rawIntent === "add" ||
    rawIntent === "inc" ||
    rawIntent === "dec" ||
    rawIntent === "remove" ||
    rawIntent === "clear"
  ) {
    mutateCart(cartId, rawIntent, slug);
  }

  // PRG redirect works cleanly both without JavaScript (303) and with JavaScript.
  if (returnTo && returnTo.startsWith("/") && !returnTo.startsWith("//")) {
    return redirect(returnTo, 303);
  }
  return redirect(`/${lang}/cart`, 303);
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [{ title: `${copy.cartHeading} — ${copy.shopName}` }];
};

export default function CartPage() {
  const data = useLoaderData<{ lang: Lang; lines: readonly CartLine[]; totalCents: number }>();
  const lang = data?.lang ?? "en";
  const copy = getCopy(lang);
  const lines = data?.lines ?? [];

  return (
    <section data-testid="cart-page">
      <h1>{copy.cartHeading}</h1>
      {lines.length === 0 ? (
        <div className="card">
          <p data-testid="cart-empty">{copy.cartEmpty}</p>
          <p>
            <Link href={`/${lang}`}>{copy.backToShop}</Link>
          </p>
        </div>
      ) : (
        <div className="card">
          <ul data-testid="cart-lines" style={{ listStyle: "none", padding: 0, display: "grid", gap: 12 }}>
            {lines.map((line) => (
              <li
                key={line.product.slug}
                data-testid={`cart-line-${line.product.slug}`}
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}
              >
                <div>
                  <Link href={`/${lang}/products/${line.product.slug}`} style={{ fontWeight: 600 }}>
                    {line.product[lang].name}
                  </Link>{" "}
                  × <strong data-testid={`qty-${line.product.slug}`}>{line.qty}</strong> —{" "}
                  {formatPrice(line.subtotalCents, lang)}
                </div>
                <Form method="post" style={{ display: "flex", gap: 6 }}>
                  <input type="hidden" name="slug" value={line.product.slug} />
                  <button type="submit" name="intent" value="dec" aria-label={`Decrease ${line.product.slug}`}>
                    -
                  </button>
                  <button type="submit" name="intent" value="inc" aria-label={`Increase ${line.product.slug}`}>
                    +
                  </button>
                  <button type="submit" name="intent" value="remove">
                    {copy.remove}
                  </button>
                </Form>
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 18, fontWeight: 700 }} data-testid="cart-total">
            {copy.cartTotal}: {formatPrice(data?.totalCents ?? 0, lang)}
          </p>
          <Form method="post">
            <button type="submit" name="intent" value="clear">
              {copy.cartClear}
            </button>
          </Form>
        </div>
      )}
    </section>
  );
}
