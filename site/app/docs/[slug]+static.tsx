import React from "react";
import { Link, useLoaderData } from "welt";
import { notFound } from "welt/server";
import { getAllDocs, getDocBySlug, type DocPage } from "../_lib/content.server.js";

export const client = false;

interface DocPageData {
  readonly doc: DocPage;
  readonly navGroups: readonly {
    readonly name: string;
    readonly items: readonly { readonly slug: string; readonly title: string }[];
  }[];
  readonly prev: { readonly slug: string; readonly title: string } | null;
  readonly next: { readonly slug: string; readonly title: string } | null;
}

export function generateStaticParams(): { slug: string }[] {
  return getAllDocs().map((d) => ({ slug: d.slug }));
}

export function loader({ params }: { params: Record<string, string | undefined> }): DocPageData {
  const slug = params.slug ?? "";
  const doc = getDocBySlug(slug);
  if (!doc) {
    throw notFound();
  }
  const all = getAllDocs();
  const idx = all.findIndex((d) => d.slug === doc.slug);
  const groupOrder: string[] = [];
  const byGroup = new Map<string, { slug: string; title: string }[]>();
  for (const item of all) {
    if (!byGroup.has(item.group)) {
      groupOrder.push(item.group);
      byGroup.set(item.group, []);
    }
    byGroup.get(item.group)!.push({ slug: item.slug, title: item.title });
  }
  const prevDoc = idx > 0 ? all[idx - 1] : undefined;
  const nextDoc = idx >= 0 && idx + 1 < all.length ? all[idx + 1] : undefined;

  return {
    doc,
    navGroups: groupOrder.map((name) => ({ name, items: byGroup.get(name)! })),
    prev: prevDoc ? { slug: prevDoc.slug, title: prevDoc.title } : null,
    next: nextDoc ? { slug: nextDoc.slug, title: nextDoc.title } : null,
  };
}

export const meta = ({ data }: { data?: unknown }) => {
  const page = data as DocPageData | undefined;
  return [
    { title: page ? `${page.doc.title} — Welt` : "Guide — Welt" },
    ...(page ? [{ name: "description", content: page.doc.summary }] : []),
  ];
};

export default function GuidePage() {
  const { doc, navGroups, prev, next } = useLoaderData<DocPageData>();

  return (
    <div className="doc-layout">
      <aside className="doc-sidebar" aria-label="Documentation guides">
        {navGroups.map((group) => (
          <div key={group.name}>
            <h2>{group.name}</h2>
            <ul>
              {group.items.map((item) => (
                <li key={item.slug}>
                  <Link
                    href={`/docs/${item.slug}`}
                    aria-current={item.slug === doc.slug ? "page" : undefined}
                  >
                    {item.title}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </aside>
      <article className="doc-article">
        <span className="badge">{doc.group}</span>
        <h1>{doc.title}</h1>
        <div dangerouslySetInnerHTML={{ __html: doc.html }} />
        <nav className="pager" aria-label="Guide pagination">
          <div>
            {prev ? <Link href={`/docs/${prev.slug}`}>Previous: {prev.title}</Link> : <span />}
          </div>
          <div>
            {next ? <Link href={`/docs/${next.slug}`}>Next: {next.title}</Link> : <span />}
          </div>
        </nav>
      </article>
    </div>
  );
}
