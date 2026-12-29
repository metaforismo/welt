import { Form, useActionData, useLoaderData, type MetaExport } from "welt";
import { notFound, redirect, type ActionContext, type LoaderContext } from "welt/server";
import { staffSession, verifyStaffCredentials } from "../_lib/auth.server";
import { getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../_lib/i18n";

export const sitemap = false;

export function generateStaticParams() {
  return SUPPORTED_LANGS.map((lang) => ({ lang }));
}

export async function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const session = await staffSession.get(ctx.cookies);
  const next = typeof ctx.search.next === "string" ? ctx.search.next : `/${lang}/admin`;
  return { lang, email: session?.email ?? null, next };
}

export async function action(ctx: ActionContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  const intent = String(ctx.fields.intent ?? "sign-in");
  if (intent === "sign-out") {
    staffSession.clear(ctx.cookies);
    return redirect(`/${lang}`, 303);
  }
  const email = String(ctx.fields.email ?? "");
  const password = String(ctx.fields.password ?? "");
  const next = String(ctx.fields.next ?? `/${lang}/admin`);
  const verified = verifyStaffCredentials(email, password);
  if (!verified) {
    return { error: "Invalid email or password." };
  }
  await staffSession.set(ctx.cookies, verified);
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : `/${lang}/admin`;
  return redirect(safeNext, 303);
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [{ title: `${copy.signInHeading} — ${copy.shopName}` }];
};

export default function SignInPage() {
  const data = useLoaderData<{ lang: Lang; email: string | null; next: string }>();
  const actionData = useActionData<{ error?: string }>();
  const lang = data?.lang ?? "en";
  const copy = getCopy(lang);

  return (
    <section className="card" style={{ maxWidth: 420 }}>
      <h1>{copy.signInHeading}</h1>
      {data?.email ? (
        <div>
          <p data-testid="signed-in-as">Signed in as {data.email}.</p>
          <Form method="post">
            <button type="submit" name="intent" value="sign-out">
              {copy.navSignOut}
            </button>
          </Form>
        </div>
      ) : (
        <Form method="post" style={{ display: "grid", gap: 12 }}>
          <input type="hidden" name="next" value={data?.next ?? `/${lang}/admin`} />
          <label style={{ display: "grid", gap: 4 }}>
            {copy.emailLabel}
            <input name="email" type="email" required defaultValue="admin@welt.shop" />
          </label>
          <label style={{ display: "grid", gap: 4 }}>
            {copy.passwordLabel}
            <input name="password" type="password" required defaultValue="" />
          </label>
          {actionData?.error ? (
            <p role="alert" data-testid="sign-in-error" style={{ color: "var(--danger)", margin: 0 }}>
              {actionData.error}
            </p>
          ) : null}
          <button type="submit" name="intent" value="sign-in" className="btn-primary">
            {copy.signInButton}
          </button>
        </Form>
      )}
    </section>
  );
}
