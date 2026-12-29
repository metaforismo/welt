# Benchmarks

Every number on this page was measured directly by a script in `bench/` on the machine, date, and system load shown beside it. Shared-machine runs with load above `6.0` are labeled explicitly as conservative upper bounds.

## Machine

- Hardware: Apple M3 (`Darwin arm64`)
- Node.js: `v25.8.2`
- Date: `2026-12-29`

## Web runtime and tooling

| Metric | Command | Measured value | Notes and load average (`1m / 5m / 15m`) |
| --- | --- | --- | --- |
| Three-route hydrated client JS | `npm run bench:web:size` | `76.99 KB` gzip | Bare `react@19.3.1` + `react-dom/client` is `65.83 KB` gzip; Welt adds `11.16 KB` gzip. A size does not depend on load. |
| Zero-JS static page (`client = false`) | `npm run bench:web:zero-js` | `0 B` JS (`0` `<script>` tags) | `397 B` HTML response. Load `10.62 / 14.72 / 20.52`. |
| Production build (3 routes) | `npm run bench:web:build` | `0.278 s` median of 5 (`233–300 ms`) | Cold build `0.295 s`. Load `10.62 / 14.72 / 20.52`. |
| Save-to-screen HMR in Chrome | `npm run bench:web:hmr` | `33.71 ms` median of 10 (`27.95–38.57 ms`) | Preserves `useState` across edits. Load `10.62 / 14.72 / 20.52`. |
| Eight-step browser test (`welt test`) | `npm run bench:web:test-speed` | `143.58 ms` median total (`59.22 ms` steps only) | Full fresh `BrowserContext` + 8 CDP steps + close (`[145, 146.33, 143.58, 141.68, 140.46] ms`). Load `11.88 / 12.58 / 23.44`. |
| Full shop (9 routes, 3 APIs) TTFB | `npm run bench:web:shop` | `0.67 ms` cached, `3.81–7.63 ms` dynamic | Zero-JS `/en/manifesto`: `0 B` JS; HMR median `31.63 ms`. Load `18.54 / 13.75 / 13.73`. |

## Phone runtime (`bench/phone/`)

| Metric | Command | Measured value | Notes and load average (`1m / 5m / 15m`) |
| --- | --- | --- | --- |
| Release `arm64` `.app` zipped size | `node bench/phone/size.mjs` | `0.435 MB` (`456,242 B`) | Stripped `Release-iphoneos` binary `928,832 B`, 7-screen JS `187,629 B`. Load `12.17 / 36.01 / 34.86`. |
| First frame after launch | `node bench/phone/first-frame.mjs` | `79.64 ms` median of 3 (`[92.78, 79.64, 76.07] ms`) | Apple iOS Simulator launch to first painted frame. Load `145.63 / 61.47 / 43.96`. |
| Memory at first frame | `node bench/phone/memory.mjs` | `30.80 MB` `phys_footprint` | `32,295,552 B` footprint (`150.75 MB` RSS). Load `143.09 / 62.34 / 44.37`. |
| Commit of 1,000 rows (2,001 nodes) | `node bench/phone/commit-1k.mjs` | `10.46 ms` encode, `15.12 ms` decode, `15.25 ms` WASM layout, `200.27 ms` iOS Simulator | `260,927 B` single commit buffer. Load `76.27 / 56.48 / 43.86`. |
| Scroll of 5,000 rows | `node bench/phone/scroll-5k.mjs` | `59.67 fps` (`p50 16.67 ms`, `p95 16.68 ms`) | Recycled `UICollectionView`, `42.06 MB` `phys_footprint`. Load `100.22 / 62.23 / 46.05`. |

## Reproducing benchmarks

```ts welt-example:bench-scripts
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const scripts = [
  "bench/web/size.mjs",
  "bench/web/zero-js.mjs",
  "bench/web/build.mjs",
  "bench/web/hmr.mjs",
  "bench/web/shop.mjs",
  "bench/web/test-speed.mjs",
  "bench/phone/size.mjs",
  "bench/phone/first-frame.mjs",
  "bench/phone/memory.mjs",
  "bench/phone/commit-1k.mjs",
  "bench/phone/scroll-5k.mjs",
];

for (const script of scripts) {
  if (!existsSync(resolve(script))) {
    throw new Error(`Missing benchmark script: ${script}`);
  }
}
```
