import React, { useMemo, useState } from "react";
import { Link, useLoaderData } from "welt";
import { getOfflineSearchIndex, type SearchEntry } from "./_lib/content.server.js";

interface SearchData {
  readonly entries: readonly SearchEntry[];
}

export function loader(): SearchData {
  return { entries: getOfflineSearchIndex() };
}

export const meta = () => [
  { title: "Search — Welt" },
  { name: "description", content: "Offline documentation and error code search for Welt." },
];

type KindFilter = "all" | "guide" | "error";

export default function SearchPage() {
  const { entries } = useLoaderData<SearchData>();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<KindFilter>("all");

  const results = useMemo(() => {
    const tokens = query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return entries.filter((entry) => {
      if (kind !== "all" && entry.kind !== kind) return false;
      if (tokens.length === 0) return true;
      const haystack = `${entry.title} ${entry.badge} ${entry.summary} ${entry.keywords}`.toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });
  }, [entries, query, kind]);

  return (
    <article>
      <h1>Offline search</h1>
      <p className="lead">
        All {entries.length} documentation pages and error codes are indexed into this static page at
        build time. Filtering runs locally in your browser with zero network requests.
      </p>

      <div className="search-controls">
        <label htmlFor="site-search" className="search-label">
          Search guides and error codes
        </label>
        <input
          id="site-search"
          type="search"
          className="search-input"
          placeholder="Try: WELT_ERR_CSRF, migrations, verify, zero-js, phone"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="filter-row" role="group" aria-label="Filter results by type">
          <button
            type="button"
            className="filter-btn"
            aria-pressed={kind === "all"}
            onClick={() => setKind("all")}
          >
            All ({entries.length})
          </button>
          <button
            type="button"
            className="filter-btn"
            aria-pressed={kind === "guide"}
            onClick={() => setKind("guide")}
          >
            Guides
          </button>
          <button
            type="button"
            className="filter-btn"
            aria-pressed={kind === "error"}
            onClick={() => setKind("error")}
          >
            Error codes
          </button>
        </div>
      </div>

      <p className="muted" role="status">
        Showing {results.length} of {entries.length} entries.
      </p>

      {results.length === 0 ? (
        <p>No matching documentation page or error code.</p>
      ) : (
        <ul className="result-list">
          {results.map((entry) => (
            <li key={entry.id} className="result-item">
              <div className="result-head">
                <Link href={entry.href}>
                  {entry.kind === "error" ? <code>{entry.title}</code> : entry.title}
                </Link>
                <span className="badge">{entry.badge}</span>
              </div>
              <p className="card-desc">{entry.summary}</p>
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}
