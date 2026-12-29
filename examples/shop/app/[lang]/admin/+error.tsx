import { Link, useParams } from "welt";
import { isLang, type Lang } from "../../_lib/i18n";

export default function AdminErrorBoundary({
  error,
  reset,
}: {
  readonly error?: { readonly status?: number; readonly message?: string };
  readonly reset?: () => void;
}) {
  const params = useParams<{ lang?: string }>();
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  return (
    <section
      role="alert"
      className="card"
      data-testid="admin-error-boundary"
      style={{ borderColor: "var(--danger)" }}
    >
      <h1>Admin action failed ({error?.status ?? 500})</h1>
      <p data-testid="admin-error-message">{error?.message ?? "Internal server error."}</p>
      <div style={{ display: "flex", gap: 10 }}>
        {reset ? (
          <button type="button" onClick={reset} data-testid="admin-error-reset">
            Try again
          </button>
        ) : null}
        <Link href={`/${lang}`}>Back to catalog</Link>
      </div>
    </section>
  );
}
