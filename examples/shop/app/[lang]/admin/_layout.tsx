import { Link, Slot, useParams } from "welt";
import { isLang, type Lang } from "../../_lib/i18n";

export default function AdminLayout() {
  const params = useParams<{ lang?: string }>();
  const lang: Lang = isLang(params.lang) ? params.lang : "en";
  return (
    <div data-testid="admin-layout" style={{ borderLeft: "4px solid var(--accent)", paddingLeft: 16 }}>
      <p style={{ margin: "0 0 12px", fontSize: 13, color: "var(--muted)" }}>
        Admin area · <Link href={`/${lang}/admin`}>Overview</Link> ·{" "}
        <Link href={`/${lang}`}>Exit admin</Link>
      </p>
      <Slot />
    </div>
  );
}
