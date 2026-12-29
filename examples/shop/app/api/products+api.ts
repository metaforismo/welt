import type { StandardSchemaV1 } from "welt";
import { json, revalidateTag, type ApiContext } from "welt/server";
import { listProducts, searchProducts, upsertProduct, type Product } from "../_lib/db.server";

interface ProductQuery {
  readonly q?: string;
  readonly category?: string;
}

interface CreateProductInput {
  readonly slug: string;
  readonly name: string;
  readonly nameIt?: string;
  readonly summary: string;
  readonly priceCents: number;
  readonly category: string;
  readonly stock: number;
}

export const searchSchema: StandardSchemaV1<unknown, ProductQuery> = {
  "~standard": {
    version: 1,
    vendor: "welt-shop",
    validate(raw) {
      const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const q = typeof obj.q === "string" ? obj.q.slice(0, 80) : undefined;
      const category = typeof obj.category === "string" ? obj.category.slice(0, 32) : undefined;
      return { value: { q, category } };
    },
  },
};

export const bodySchema: StandardSchemaV1<unknown, CreateProductInput> = {
  "~standard": {
    version: 1,
    vendor: "welt-shop",
    validate(raw) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        return { issues: [{ message: "Request body must be a JSON object." }] };
      }
      const rec = raw as Record<string, unknown>;
      const issues: Array<{ readonly message: string; readonly path?: readonly string[] }> = [];
      const slug = typeof rec.slug === "string" ? rec.slug.trim() : "";
      if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug)) {
        issues.push({ path: ["slug"], message: "slug must be 2-49 lowercase letters, digits, or hyphens." });
      }
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (name.length < 2 || name.length > 80) {
        issues.push({ path: ["name"], message: "name must be 2-80 characters." });
      }
      const summary = typeof rec.summary === "string" ? rec.summary.trim() : "";
      if (summary.length < 4 || summary.length > 200) {
        issues.push({ path: ["summary"], message: "summary must be 4-200 characters." });
      }
      const priceCents = Number(rec.priceCents);
      if (!Number.isInteger(priceCents) || priceCents < 100 || priceCents > 10_000_000) {
        issues.push({ path: ["priceCents"], message: "priceCents must be an integer >= 100." });
      }
      const category = typeof rec.category === "string" ? rec.category.trim() : "boots";
      const stock = rec.stock === undefined ? 10 : Number(rec.stock);
      if (!Number.isInteger(stock) || stock < 0 || stock > 10_000) {
        issues.push({ path: ["stock"], message: "stock must be an integer between 0 and 10000." });
      }
      if (issues.length > 0) return { issues };
      const nameIt = typeof rec.nameIt === "string" && rec.nameIt.trim() ? rec.nameIt.trim() : name;
      return { value: { slug, name, nameIt, summary, priceCents, category, stock } };
    },
  },
};

export function GET(ctx: ApiContext) {
  const query = ctx.search as ProductQuery;
  const products = query.q || query.category
    ? searchProducts(query.q ?? "", query.category)
    : listProducts();
  return json({ products });
}

export function POST(ctx: ApiContext) {
  const input = ctx.body as CreateProductInput;
  const created: Product = {
    slug: input.slug,
    category: input.category,
    priceCents: input.priceCents,
    stock: input.stock,
    image: `/api/og/${input.slug}`,
    en: { name: input.name, summary: input.summary, description: input.summary },
    it: { name: input.nameIt ?? input.name, summary: input.summary, description: input.summary },
  };
  upsertProduct(created);
  revalidateTag("products");
  return json({ product: created }, { status: 201 });
}
