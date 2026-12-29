import type { ApiContext } from "welt/server";
import { readUploadedImage } from "../../_lib/db.server";

export function GET(ctx: ApiContext) {
  const name = ctx.params.name ?? "";
  const file = readUploadedImage(name);
  if (!file) {
    return new Response("Not found", { status: 404 });
  }
  return new Response(file.bytes as BodyInit, {
    status: 200,
    headers: {
      "content-type": file.mimeType,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
    },
  });
}
