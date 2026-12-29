import React from "react";
import { Link, useLoaderData } from "welt";
import { getAllDocs, getAllErrorDocs, type DocPage } from "./_lib/content.server.js";

export const client = false;

interface HomeData {
  readonly groups: readonly {
    readonly name: string;
    readonly docs: readonly Pick<DocPage, "slug" | "title" | "summary">[];
  }[];
  readonly docCount: number;
  readonly errorCount: number;
}

export function loader(): HomeData {
  const docs = getAllDocs();
  const groupOrder: string[] = [];
  const byGroup = new Map<string, Pick<DocPage, "slug" | "title" | "summary">[]>();
  for (const d of docs) {
    if (!byGroup.has(d.group)) {
      groupOrder.push(d.group);
      byGroup.set(d.group, []);
    }
    byGroup.get(d.group)!.push({ slug: d.slug, title: d.title, summary: d.summary });
  }
  return {
    groups: groupOrder.map((name) => ({ name, docs: byGroup.get(name)! })),
    docCount: docs.length,
    errorCount: getAllErrorDocs().length,
  };
}

export const meta = () => [
  { title: "Welt — React 19 and Vite 8 for web and phone" },
  {
    name: "description",
    content: "One React 19 and Vite 8 project that builds a website and a native phone app.",
  },
];

export default function HomePage() {
  const data = useLoaderData<HomeData>();

  return (
    <article>
      <h1>Welt</h1>
      <p className="lead">
        One React 19 and Vite 8 project that builds a website and a native phone app. Zero extra
        runtime dependencies, zero JavaScript on static pages where none is needed, and a built-in
        verification loop designed for humans and coding agents.
      </p>

      <pre>
        <code>{`npx create-welt my-app --template full
cd my-app && npm install
npx welt check && npx welt test && npx welt verify`}</code>
      </pre>

      <h2>Measured numbers from bench/</h2>
      <p className="muted">
        Measured on Apple M3 (Darwin arm64), Node.js v25.8.2, 2026-12-29. Shared-machine runs with
        system load above 6.0 are listed with their load averages beside each figure. See{" "}
        <Link href="/docs/benchmarks">full benchmark tables</Link> for phone and shop figures.
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Metric</th>
              <th>Command</th>
              <th>Measured value</th>
              <th>Load (1m / 5m / 15m)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Zero-JS static page</td>
              <td><code>npm run bench:web:zero-js</code></td>
              <td>0 B JS (0 script tags, 397 B HTML)</td>
              <td>10.62 / 14.72 / 20.52</td>
            </tr>
            <tr>
              <td>Three-route hydrated JS</td>
              <td><code>npm run bench:web:size</code></td>
              <td>76.99 KB gzip (React 19 alone 65.83 KB, Welt adds 11.16 KB)</td>
              <td>10.62 / 14.72 / 20.52</td>
            </tr>
            <tr>
              <td>Production build (3 routes)</td>
              <td><code>npm run bench:web:build</code></td>
              <td>0.278 s median of 5 (233–300 ms)</td>
              <td>10.62 / 14.72 / 20.52</td>
            </tr>
            <tr>
              <td>Save-to-screen HMR</td>
              <td><code>npm run bench:web:hmr</code></td>
              <td>33.71 ms median of 10 (state preserved)</td>
              <td>10.62 / 14.72 / 20.52</td>
            </tr>
            <tr>
              <td>Eight-step browser test</td>
              <td><code>npm run bench:web:test-speed</code></td>
              <td>143.58 ms median total (59.22 ms steps only)</td>
              <td>11.88 / 12.58 / 23.44</td>
            </tr>
            <tr>
              <td>Phone release arm64 .app</td>
              <td><code>node bench/phone/size.mjs</code></td>
              <td>0.435 MB zipped (456,242 B)</td>
              <td>12.17 / 36.01 / 34.86</td>
            </tr>
            <tr>
              <td>Phone first frame</td>
              <td><code>node bench/phone/first-frame.mjs</code></td>
              <td>79.64 ms median of 3</td>
              <td>145.63 / 61.47 / 43.96</td>
            </tr>
            <tr>
              <td>Phone 5,000-row scroll</td>
              <td><code>node bench/phone/scroll-5k.mjs</code></td>
              <td>59.67 fps (p95 16.68 ms)</td>
              <td>100.22 / 62.23 / 46.05</td>
            </tr>
          </tbody>
        </table>
      </div>

      <h2>Documentation ({data.docCount} guides)</h2>
      {data.groups.map((group) => (
        <section key={group.name}>
          <h3>{group.name}</h3>
          <div className="card-grid">
            {group.docs.map((doc) => (
              <div key={doc.slug} className="card">
                <p className="card-title">
                  <Link href={`/docs/${doc.slug}`}>{doc.title}</Link>
                </p>
                <p className="card-desc">{doc.summary}</p>
              </div>
            ))}
          </div>
        </section>
      ))}

      <h2>Error reference and offline search</h2>
      <div className="card-grid">
        <div className="card">
          <p className="card-title">
            <Link href="/errors">Error reference ({data.errorCount} codes)</Link>
          </p>
          <p className="card-desc">
            Every stable WELT_ERR and WELT_WARN code with severity, cause, and fix.
          </p>
        </div>
        <div className="card">
          <p className="card-title">
            <Link href="/search">Offline search</Link>
          </p>
          <p className="card-desc">
            Search all guides and error codes locally in the browser with zero network requests.
          </p>
        </div>
      </div>
    </article>
  );
}
