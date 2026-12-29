import React from "react";
import { Link } from "welt";

export const client = false;

export const meta = () => [{ title: "Page not found — Welt" }];

export default function NotFoundPage() {
  return (
    <article>
      <h1>Page not found</h1>
      <p className="lead">The requested documentation page does not exist.</p>
      <p>
        Return to the <Link href="/">documentation home</Link> or browse{" "}
        <Link href="/search">offline search</Link>.
      </p>
    </article>
  );
}
