import { defineConfig } from "welt/config";

export default defineConfig({
  routesDir: "app",
  web: {
    defaultRenderMode: "server",
    adapter: "node",
    siteUrl: "http://localhost:3000",
    skewProtection: true,
  },
  security: {
    maxBodyBytes: 2 * 1024 * 1024,
    bodyTimeoutMs: 10_000,
    csrfProtection: true,
  },
});
