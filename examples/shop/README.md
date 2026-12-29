# Welt Workshop (Shop Example)

Start it from this directory with `npm run dev` (or run `npm run check && npm run build && npm run start` for production, and `npm test` for the suite).
Open `/en` for the storefront with streamed recommendations and optimistic cart `<Form>` actions, and `/it` for the localized route tree.
Open `/en/products/goodyear-boot` for a cached static page, `/en/search?q=boot` for schema-validated search, and `/en/manifesto` for a zero-JavaScript page (`client = false`).
Open `/en/sign-in` (`admin@welt.shop` / `welt-shop-pass`) and `/en/admin` to see signed cookie sessions, middleware guards, uploads, and a scoped `+error.tsx` boundary.
Inspect `/api/products`, `/api/og/goodyear-boot`, `/sitemap.xml`, and `/robots.txt` for validated APIs, Open Graph PNG output, and crawl metadata.
