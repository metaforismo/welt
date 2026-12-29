import { useLoaderData, type MetaExport } from "welt";
import { notFound, type LoaderContext } from "welt/server";
import { getCopy, isLang, SUPPORTED_LANGS, type Lang } from "../_lib/i18n";

export const client = false;

export function generateStaticParams() {
  return SUPPORTED_LANGS.map((lang) => ({ lang }));
}

export function loader(ctx: LoaderContext) {
  const lang = ctx.params.lang;
  if (!isLang(lang)) return notFound();
  return { lang };
}

export const meta: MetaExport = ({ params }) => {
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  const copy = getCopy(lang);
  return [
    { title: `${copy.manifestoHeading} — ${copy.shopName}` },
    { name: "description", content: "Zero-JavaScript workshop manifesto." },
  ];
};

export default function ManifestoPage() {
  const data = useLoaderData<{ lang: Lang }>();
  const lang: Lang = data?.lang ?? "en";
  const copy = getCopy(lang);
  return (
    <article className="card" data-testid="manifesto-page">
      <h1>{copy.manifestoHeading}</h1>
      <p>
        {lang === "it"
          ? "Questa pagina statica viene servita con zero byte di JavaScript nel browser."
          : "This static manifesto page ships zero bytes of JavaScript to the browser."}
      </p>
      <p>
        <a href={`/${lang}`}>{copy.backToShop}</a>
      </p>
    </article>
  );
}
