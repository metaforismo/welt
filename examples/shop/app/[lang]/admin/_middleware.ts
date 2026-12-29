import { redirect, type MiddlewareFunction } from "welt/server";
import { staffSession } from "../../_lib/auth.server";
import { isLang } from "../../_lib/i18n";

export const middleware: MiddlewareFunction = async (ctx, next) => {
  const lang = isLang(ctx.params.lang) ? ctx.params.lang : "en";
  const session = await staffSession.get(ctx.cookies);
  if (!session) {
    const nextPath = encodeURIComponent(ctx.url.pathname);
    return redirect(`/${lang}/sign-in?next=${nextPath}`);
  }
  ctx.context.staff = session;
  return next();
};
