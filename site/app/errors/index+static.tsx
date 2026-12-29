import React from "react";
import { Link, useLoaderData } from "welt";
import { getAllErrorDocs, type ErrorDocPage } from "../_lib/content.server.js";

export const client = false;

interface ErrorsIndexData {
  readonly errors: readonly Pick<ErrorDocPage, "code" | "severity" | "phase" | "summary">[];
}

export function loader(): ErrorsIndexData {
  return {
    errors: getAllErrorDocs().map((e) => ({
      code: e.code,
      severity: e.severity,
      phase: e.phase,
      summary: e.summary,
    })),
  };
}

export const meta = () => [
  { title: "Error reference — Welt" },
  { name: "description", content: "Stable WELT_ERR and WELT_WARN codes with causes and fixes." },
];

export default function ErrorsIndexPage() {
  const { errors } = useLoaderData<ErrorsIndexData>();

  return (
    <article>
      <h1>Error reference</h1>
      <p className="lead">
        Every Welt CLI, build, static check, test, verify, drive, data, and runtime security error
        emits a stable code with a documented cause and fix ({errors.length} codes).
      </p>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th>
              <th>Severity</th>
              <th>Phase</th>
              <th>Summary</th>
            </tr>
          </thead>
          <tbody>
            {errors.map((err) => (
              <tr key={err.code}>
                <td>
                  <Link href={`/errors/${err.code}`}>
                    <code>{err.code}</code>
                  </Link>
                </td>
                <td>{err.severity}</td>
                <td>{err.phase}</td>
                <td>{err.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}
