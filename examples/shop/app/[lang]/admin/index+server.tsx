import { Form, Image, useActionData, useLoaderData, type MetaExport } from "welt";
import { notFound, revalidateTag, type ActionContext, type LoaderContext } from "welt/server";
import type { StaffSession } from "../../_lib/auth.server";
import {
  listProducts,
  listUploads,
  saveUploadedImage,
  updateProductPrice,
  type Product,
  type UploadedImage,
} from "../../_lib/db.server";
import { formatPrice, getCopy, isLang, type Lang } from "../../_lib/i18n";

export const sitemap = false;

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const staff = ctx.context.staff as StaffSession | undefined;
  return {
    lang,
    staffEmail: staff?.email ?? "admin@welt.shop",
    products: listProducts(),
    uploads: listUploads(),
  };
}

export async function action(ctx: ActionContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const intent = String(ctx.fields.intent ?? "");

  if (intent === "fail") {
    throw new Error("Simulated inventory sync failure: DB_SECRET_KEY=top-secret-999");
  }

  if (intent === "reprice") {
    const slug = String(ctx.fields.slug ?? "");
    const priceCents = Math.round(Number(ctx.fields.priceCents ?? 0));
    if (!slug || !Number.isFinite(priceCents) || priceCents < 100) {
      return { error: "Provide a valid slug and price in cents (>= 100)." };
    }
    const updated = updateProductPrice(slug, priceCents);
    if (!updated) return { error: `Unknown product "${slug}".` };
    ctx.tags("products", `product:${slug}`);
    revalidateTag("products");
    revalidateTag(`product:${slug}`);
    return { message: `Updated ${slug} to ${priceCents} cents and revalidated cache.` };
  }

  if (intent === "upload") {
    const file = ctx.formData?.get("photo");
    if (!(file instanceof File) || file.size === 0) {
      return { error: "Choose an image file to upload." };
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    try {
      const saved = saveUploadedImage(bytes, file.type || "application/octet-stream", file.name);
      return { message: `Uploaded ${saved.filename}`, uploaded: saved };
    } catch (err) {
      return { error: err instanceof Error ? err.message : "Upload failed." };
    }
  }

  return { error: "Unknown admin action." };
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [{ title: `${copy.adminHeading} — ${copy.shopName}` }];
};

export default function AdminPage() {
  const data = useLoaderData<{
    lang: Lang;
    staffEmail: string;
    products: readonly Product[];
    uploads: readonly UploadedImage[];
  }>();
  const actionData = useActionData<{
    message?: string;
    error?: string;
    uploaded?: UploadedImage;
  }>();
  const lang = data?.lang ?? "en";
  const copy = getCopy(lang);

  return (
    <section data-testid="admin-page" style={{ display: "grid", gap: 20 }}>
      <div>
        <h1>{copy.adminHeading}</h1>
        <p>Signed in as <strong>{data?.staffEmail}</strong>.</p>
      </div>

      {actionData?.message ? (
        <p role="status" data-testid="admin-status" className="card">
          {actionData.message}
        </p>
      ) : null}
      {actionData?.error ? (
        <p role="alert" data-testid="admin-action-error" className="card" style={{ color: "var(--danger)" }}>
          {actionData.error}
        </p>
      ) : null}

      <div className="card">
        <h2>Update product price (revalidates static product cache)</h2>
        <Form method="post" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <select name="slug" aria-label="Product">
            {(data?.products ?? []).map((p) => (
              <option key={p.slug} value={p.slug}>
                {p[lang].name} ({formatPrice(p.priceCents, lang)})
              </option>
            ))}
          </select>
          <input name="priceCents" type="number" min={100} defaultValue={31000} aria-label="Price in cents" />
          <button type="submit" name="intent" value="reprice" className="btn-primary">
            Update price
          </button>
        </Form>
      </div>

      <div className="card">
        <h2>Upload product photo</h2>
        <Form method="post" encType="multipart/form-data" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <input name="photo" type="file" accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Product photo" />
          <button type="submit" name="intent" value="upload" className="btn-primary">
            Upload image
          </button>
        </Form>
        {(data?.uploads ?? []).length > 0 ? (
          <ul data-testid="uploads-list" style={{ listStyle: "none", padding: 0, marginTop: 12, display: "flex", gap: 12, flexWrap: "wrap" }}>
            {(data?.uploads ?? []).map((u) => (
              <li key={u.filename}>
                <Image src={`/api/uploads/${u.filename}`} alt={u.filename} width={120} height={80} />
                <div style={{ fontSize: 12 }}>{u.filename}</div>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="card">
        <h2>Intentional failure test</h2>
        <p>Triggers a thrown error inside the admin action to verify the scoped error boundary.</p>
        <Form method="post">
          <button type="submit" name="intent" value="fail" data-testid="trigger-fail">
            Trigger inventory fault
          </button>
        </Form>
      </div>
    </section>
  );
}
