import { createCookieSession, type Cookies } from "welt/server";

export interface StaffSession {
  readonly email: string;
  readonly role: "admin";
}

const SESSION_SECRET =
  process.env.SHOP_SESSION_SECRET ?? "welt-shop-demo-secret-key-change-in-prod-32c";

export const staffSession = createCookieSession<StaffSession>({
  name: "welt_shop_session",
  secret: SESSION_SECRET,
  maxAge: 60 * 60 * 24,
  httpOnly: true,
  sameSite: "Lax",
});

export function ensureCartId(cookies: Cookies): string {
  const existing = cookies.get("welt_shop_cart");
  if (existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing)) {
    return existing;
  }
  const fresh = `c_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  cookies.set("welt_shop_cart", fresh, {
    httpOnly: true,
    sameSite: "Lax",
    maxAge: 60 * 60 * 24 * 30,
  });
  return fresh;
}

export function readExistingCartId(cookies: Cookies): string {
  const existing = cookies.get("welt_shop_cart");
  return existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing) ? existing : "";
}

export function verifyStaffCredentials(email: string, password: string): StaffSession | null {
  if (email.trim().toLowerCase() === "admin@welt.shop" && password === "welt-shop-pass") {
    return { email: "admin@welt.shop", role: "admin" };
  }
  return null;
}
