import { defineConfig } from "welt/config";

export default defineConfig({
  routesDir: "app",
  web: {
    defaultRenderMode: "static",
    adapter: "static",
    siteUrl: "https://welt.local",
  },
});
