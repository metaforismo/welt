import React from "react";
import { Link, useLoaderData } from "welt";
import { notFound } from "welt/server";
import {
  getAllErrorDocs,
  getErrorDocByCode,
  type ErrorDocPage,
} from "../_lib/content.server.js";

export const client = false;

interface ErrorDetailData {
  readonly error: ErrorDocPage;
}

export function generateStaticParams(): { code: string }[] {
  return getAllErrorDocs().map((e) => ({ code: e.code }));
}

export function loader({ params }: { params: Record<string, string | undefined> }): ErrorDetailData {
  const code = params.code ?? "";
  const error = getErrorDocByCode(code);
  if (!error) {
    throw notFound();
  }
  return { error };
}

export const meta = ({ data }: { data?: unknown }) => {
  const page = data as ErrorDetailData | undefined;
  return [
    { title: page ? `${page.error.code} — Welt` : "Error code — Welt" },
    ...(page ? [{ name: "description", content: page.error.summary }] : []),
  ];
};

export default function ErrorDetailPage() {
  const { error } = useLoaderData<ErrorDetailData>();

  return (
    <article className="doc-article">
      <p className="muted">
        <Link href="/errors">All error codes</Link>
      </p>
      <h1>{error.code}</h1>
      <div dangerouslySetInnerHTML={{ __html: error.html }} />
    </article>
  );
}
