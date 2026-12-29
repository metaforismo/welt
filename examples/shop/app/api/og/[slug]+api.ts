import { renderOgImage, type ApiContext } from "welt/server";
import { getProductBySlug } from "../../_lib/db.server";

export function GET(ctx: ApiContext) {
  const slug = ctx.params.slug ?? "";
  const product = getProductBySlug(slug);
  if (!product) {
    return new Response("Not found", { status: 404 });
  }
  const price = `$${(product.priceCents / 100).toFixed(2)}`;
  return renderOgImage(
    {
      badge: "WELT WORKSHOP",
      title: product.en.name,
      subtitle: product.en.summary,
      footer: `${price} · ${product.category.toUpperCase()}`,
      background: "#1c1917",
      foreground: "#f5f5f4",
      accent: "#60a5fa",
    },
    { width: 800, height: 420, format: "png" },
  );
}
