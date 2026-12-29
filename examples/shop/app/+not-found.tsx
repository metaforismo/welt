import { Link } from "welt";

export const meta = [{ title: "Not found — Welt Workshop" }];

export default function NotFoundPage() {
  return (
    <main data-testid="shop-not-found" className="card" style={{ marginTop: 32 }}>
      <h1>Page not found</h1>
      <p>The item or page you requested is not in the workshop.</p>
      <p>
        <Link href="/en">Back to catalog</Link>
      </p>
    </main>
  );
}
