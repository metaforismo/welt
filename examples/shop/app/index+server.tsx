import { redirect } from "welt/server";

export const sitemap = false;

export function loader() {
  return redirect("/en", 302);
}

export default function RootRedirect() {
  return null;
}
