import { redirect } from "welt/server";

export const sitemap = false;

export function loader() {
  return redirect("/en", 301);
}

export default function ShopLegacyRedirect() {
  return null;
}
