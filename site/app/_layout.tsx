import React from "react";
import { Link, Slot } from "welt";

const SITE_CSS = `
:root {
  color-scheme: light dark;
  --bg: #faf9f6;
  --surface: #ffffff;
  --ink: #18181b;
  --muted: #52525b;
  --border: #d4d4d8;
  --code-bg: #f1f0ec;
  --accent: #1d4ed8;
  --accent-ink: #ffffff;
  --badge-bg: #eceae4;
  --badge-ink: #27272a;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #121214;
    --surface: #1a1a1e;
    --ink: #f4f4f5;
    --muted: #a1a1aa;
    --border: #2e2e36;
    --code-bg: #222228;
    --accent: #93c5fd;
    --accent-ink: #0f172a;
    --badge-bg: #26262e;
    --badge-ink: #e4e4e7;
  }
}

*, *::before, *::after {
  box-sizing: border-box;
}

html {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  line-height: 1.6;
  background: var(--bg);
  color: var(--ink);
}

body {
  margin: 0;
  padding: 0;
  background: var(--bg);
  color: var(--ink);
}

a {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 0.16em;
  overflow-wrap: anywhere;
}

a:focus-visible,
button:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
  border-radius: 2px;
}

.site-shell {
  max-width: 68rem;
  margin-inline: auto;
  padding-inline: 1.25rem;
}

.site-header {
  border-bottom: 1px solid var(--border);
  background: var(--surface);
}

.site-header-inner {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem 1.5rem;
  padding-block: 1rem;
}

.site-brand {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--ink);
  text-decoration: none;
  letter-spacing: -0.01em;
}

.site-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1.25rem;
  align-items: center;
}

.site-nav a {
  color: var(--ink);
  text-decoration: none;
  font-size: 0.95rem;
  padding-block: 0.2rem;
}

.site-nav a:hover {
  color: var(--accent);
  text-decoration: underline;
}

.site-main {
  padding-block: 2rem 3.5rem;
  min-height: calc(100vh - 9rem);
}

.site-footer {
  border-top: 1px solid var(--border);
  padding-block: 1.5rem 2.5rem;
  color: var(--muted);
  font-size: 0.9rem;
}

.site-footer-inner {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.75rem 1.5rem;
}

.site-footer-links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem 1rem;
}

h1, h2, h3, h4 {
  color: var(--ink);
  line-height: 1.25;
  letter-spacing: -0.015em;
  overflow-wrap: anywhere;
}

h1 {
  font-size: clamp(1.75rem, 3vw, 2.35rem);
  margin: 0 0 0.75rem;
}

h2 {
  font-size: 1.35rem;
  margin: 2rem 0 0.65rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--border);
}

h3 {
  font-size: 1.1rem;
  margin: 1.4rem 0 0.5rem;
}

p, li {
  max-width: 68ch;
  overflow-wrap: anywhere;
}

.lead {
  font-size: 1.1rem;
  color: var(--muted);
  margin: 0 0 1.5rem;
  max-width: 60ch;
}

code {
  font-family: "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 0.1em 0.35em;
  border-radius: 3px;
  overflow-wrap: anywhere;
}

pre {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1rem;
  overflow-x: auto;
  max-width: 100%;
  margin: 1rem 0 1.25rem;
}

pre code {
  background: transparent;
  padding: 0;
  font-size: 0.86rem;
  overflow-wrap: normal;
  white-space: pre;
}

.table-wrap {
  overflow-x: auto;
  max-width: 100%;
  margin: 1rem 0 1.5rem;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.92rem;
}

th, td {
  text-align: start;
  padding: 0.6rem 0.75rem;
  border-bottom: 1px solid var(--border);
  vertical-align: top;
  overflow-wrap: anywhere;
}

tr:last-child td {
  border-bottom: none;
}

th {
  font-weight: 600;
  background: var(--code-bg);
}

.card-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(16rem, 100%), 1fr));
  gap: 1rem;
  margin: 1rem 0 1.5rem;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1rem 1.1rem;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.card-title {
  font-weight: 600;
  font-size: 1rem;
  margin: 0;
}

.card-desc {
  color: var(--muted);
  font-size: 0.9rem;
  margin: 0;
}

.badge {
  display: inline-block;
  font-size: 0.78rem;
  font-weight: 600;
  background: var(--badge-bg);
  color: var(--badge-ink);
  padding: 0.12rem 0.45rem;
  border-radius: 4px;
  width: fit-content;
}

.doc-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2rem;
}

@media (min-width: 56rem) {
  .doc-layout {
    grid-template-columns: 14.5rem minmax(0, 1fr);
    align-items: start;
  }
}

.doc-sidebar {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1rem;
  background: var(--surface);
}

.doc-sidebar h2 {
  border-top: none;
  padding-top: 0;
  margin: 0 0 0.5rem;
  font-size: 0.85rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--muted);
}

.doc-sidebar ul {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.doc-sidebar ul:last-child {
  margin-bottom: 0;
}

.doc-sidebar a {
  text-decoration: none;
  font-size: 0.92rem;
}

.doc-sidebar a[aria-current="page"] {
  font-weight: 700;
  color: var(--ink);
  text-decoration: underline;
}

.doc-article {
  min-width: 0;
}

.doc-article h2:first-of-type {
  margin-top: 1.5rem;
}

.pager {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 1rem;
  margin-top: 2.5rem;
  padding-top: 1.25rem;
  border-top: 1px solid var(--border);
}

.search-controls {
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
  margin: 1rem 0 1.5rem;
  max-width: 42rem;
}

.search-label {
  font-weight: 600;
  font-size: 0.95rem;
}

.search-input {
  width: 100%;
  padding: 0.65rem 0.85rem;
  font-size: 1rem;
  font-family: inherit;
  color: var(--ink);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.filter-btn {
  font-family: inherit;
  font-size: 0.9rem;
  font-weight: 600;
  padding: 0.45rem 0.85rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink);
  cursor: pointer;
}

.filter-btn[aria-pressed="true"] {
  background: var(--accent);
  color: var(--accent-ink);
  border-color: var(--accent);
}

.result-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.result-item {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.9rem 1rem;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
}

.result-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
}

.muted {
  color: var(--muted);
  font-size: 0.92rem;
}

hr {
  border: 0;
  border-top: 1px solid var(--border);
  margin: 1.5rem 0;
}
`;

export const meta = () => [
  { title: "Welt Documentation" },
  {
    name: "description",
    content: "Documentation for Welt: one React 19 and Vite 8 project for web and phone.",
  },
  { tagName: "style" as const, content: SITE_CSS },
];

export default function RootLayout() {
  return (
    <div>
      <header className="site-header">
        <div className="site-shell site-header-inner">
          <Link href="/" className="site-brand">
            Welt 0.1
          </Link>
          <nav className="site-nav" aria-label="Primary">
            <Link href="/docs/start">Guides</Link>
            <Link href="/docs/cli">CLI</Link>
            <Link href="/docs/benchmarks">Benchmarks</Link>
            <Link href="/errors">Errors</Link>
            <Link href="/search">Search</Link>
          </nav>
        </div>
      </header>
      <main id="main-content" className="site-shell site-main">
        <Slot />
      </main>
      <footer className="site-footer">
        <div className="site-shell site-footer-inner">
          <span>Welt documentation, statically generated with Welt.</span>
          <div className="site-footer-links">
            <Link href="/docs/start">Start</Link>
            <Link href="/docs/benchmarks">Benchmarks</Link>
            <Link href="/errors">Error reference</Link>
            <Link href="/search">Offline search</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
