import { deflateSync } from "node:zlib";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { escapeHtml } from "../runtime/meta.js";

export interface OgImageCard {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly footer?: string;
  readonly background?: string;
  readonly foreground?: string;
  readonly accent?: string;
}

export interface OgImageOptions {
  readonly width?: number;
  readonly height?: number;
  readonly format?: "png" | "svg";
  readonly cacheControl?: string;
}

// Compact 5x7 uppercase + digits + punctuation pixel font for zero-dependency PNG share cards.
const GLYPHS: Readonly<Record<string, readonly number[]>> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  A: [0x0e, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  B: [0x1e, 0x11, 0x11, 0x1e, 0x11, 0x11, 0x1e],
  C: [0x0e, 0x11, 0x10, 0x10, 0x10, 0x11, 0x0e],
  D: [0x1c, 0x12, 0x11, 0x11, 0x11, 0x12, 0x1c],
  E: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x1f],
  F: [0x1f, 0x10, 0x10, 0x1e, 0x10, 0x10, 0x10],
  G: [0x0e, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0f],
  H: [0x11, 0x11, 0x11, 0x1f, 0x11, 0x11, 0x11],
  I: [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  J: [0x07, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  K: [0x11, 0x12, 0x14, 0x18, 0x14, 0x12, 0x11],
  L: [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1f],
  M: [0x11, 0x1b, 0x15, 0x15, 0x11, 0x11, 0x11],
  N: [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  O: [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  P: [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  Q: [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  R: [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  S: [0x0f, 0x10, 0x10, 0x0e, 0x01, 0x01, 0x1e],
  T: [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  U: [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  V: [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  W: [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  X: [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  Y: [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  Z: [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  "0": [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  "1": [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  "2": [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  "3": [0x1e, 0x01, 0x01, 0x0e, 0x01, 0x01, 0x1e],
  "4": [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  "5": [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  "6": [0x0e, 0x10, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  "7": [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  "8": [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  "9": [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x01, 0x0e],
  ".": [0, 0, 0, 0, 0, 0x0c, 0x0c],
  ",": [0, 0, 0, 0, 0, 0x04, 0x08],
  "-": [0, 0, 0, 0x1f, 0, 0, 0],
  "/": [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
  ":": [0, 0x04, 0x04, 0, 0x04, 0x04, 0],
  "$": [0x04, 0x0f, 0x14, 0x0e, 0x05, 0x1e, 0x04],
  "&": [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  "+": [0, 0x04, 0x04, 0x1f, 0x04, 0x04, 0],
};

function parseHexColor(hex: string, fallback: readonly [number, number, number]): readonly [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return fallback;
  const v = parseInt(m[1]!, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const stride = width * 3 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * stride + 1);
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = deflateSync(raw, { level: 6 });

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", idat);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const full = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  for (const part of [sig, c1, c2, c3]) {
    full.set(part, off);
    off += part.length;
  }
  return full;
}

function drawTextRgb(
  rgb: Uint8Array,
  width: number,
  height: number,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: readonly [number, number, number],
  maxChars: number,
): void {
  const clean = text.toUpperCase().slice(0, maxChars);
  let cx = startX;
  for (const ch of clean) {
    const glyph = GLYPHS[ch] ?? GLYPHS[" "]!;
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row]!;
      for (let col = 0; col < 5; col++) {
        if ((bits & (1 << (4 - col))) === 0) continue;
        for (let dy = 0; dy < scale; dy++) {
          const py = startY + row * scale + dy;
          if (py < 0 || py >= height) continue;
          for (let dx = 0; dx < scale; dx++) {
            const px = cx + col * scale + dx;
            if (px < 0 || px >= width) continue;
            const idx = (py * width + px) * 3;
            rgb[idx] = color[0];
            rgb[idx + 1] = color[1];
            rgb[idx + 2] = color[2];
          }
        }
      }
    }
    cx += 6 * scale;
  }
}

function renderCardToPng(card: OgImageCard, width: number, height: number): Uint8Array {
  const bg = parseHexColor(card.background ?? "#0f172a", [15, 23, 42]);
  const fg = parseHexColor(card.foreground ?? "#f8fafc", [248, 250, 252]);
  const accent = parseHexColor(card.accent ?? "#38bdf8", [56, 189, 248]);
  const muted: readonly [number, number, number] = [
    Math.round(fg[0] * 0.72 + bg[0] * 0.28),
    Math.round(fg[1] * 0.72 + bg[1] * 0.28),
    Math.round(fg[2] * 0.72 + bg[2] * 0.28),
  ];

  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const shade = Math.round((y / height) * 18);
    const r = Math.min(255, bg[0] + shade);
    const g = Math.min(255, bg[1] + shade);
    const b = Math.min(255, bg[2] + shade);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 3;
      rgb[idx] = r;
      rgb[idx + 1] = g;
      rgb[idx + 2] = b;
    }
  }

  // Left accent bar
  for (let y = 48; y < height - 48; y++) {
    for (let x = 48; x < 60; x++) {
      const idx = (y * width + x) * 3;
      rgb[idx] = accent[0];
      rgb[idx + 1] = accent[1];
      rgb[idx + 2] = accent[2];
    }
  }

  const left = 96;
  if (card.badge) {
    drawTextRgb(rgb, width, height, card.badge, left, 88, 4, accent, 32);
  }
  drawTextRgb(rgb, width, height, card.title, left, 180, 9, fg, 18);
  if (card.title.length > 18) {
    drawTextRgb(rgb, width, height, card.title.slice(18).trim(), left, 270, 9, fg, 18);
  }
  if (card.subtitle) {
    drawTextRgb(rgb, width, height, card.subtitle, left, 385, 5, muted, 34);
  }
  if (card.footer) {
    drawTextRgb(rgb, width, height, card.footer, left, height - 96, 4, accent, 38);
  }

  return encodeRgbPng(width, height, rgb);
}

function renderCardToSvg(card: OgImageCard, width: number, height: number): string {
  const bg = card.background ?? "#0f172a";
  const fg = card.foreground ?? "#f8fafc";
  const accent = card.accent ?? "#38bdf8";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="100%" height="100%" fill="${escapeHtml(bg)}" />
  <rect x="48" y="48" width="12" height="${height - 96}" rx="6" fill="${escapeHtml(accent)}" />
  ${card.badge ? `<text x="96" y="128" fill="${escapeHtml(accent)}" font-family="system-ui, sans-serif" font-size="28" font-weight="700">${escapeHtml(card.badge)}</text>` : ""}
  <text x="96" y="250" fill="${escapeHtml(fg)}" font-family="system-ui, sans-serif" font-size="64" font-weight="800">${escapeHtml(card.title)}</text>
  ${card.subtitle ? `<text x="96" y="340" fill="${escapeHtml(fg)}" opacity="0.8" font-family="system-ui, sans-serif" font-size="34">${escapeHtml(card.subtitle)}</text>` : ""}
  ${card.footer ? `<text x="96" y="${height - 72}" fill="${escapeHtml(accent)}" font-family="system-ui, sans-serif" font-size="28" font-weight="600">${escapeHtml(card.footer)}</text>` : ""}
</svg>`;
}

function isReactElement(input: unknown): input is ReactElement {
  return typeof input === "object" && input !== null && "$$typeof" in input;
}

/**
 * Generates an Open Graph share image Response from structured card data or a React SVG element.
 * Supports both valid `image/png` (default, universally supported by social scrapers) and `image/svg+xml`.
 */
export function renderOgImage(
  input: OgImageCard | ReactElement,
  options: OgImageOptions = {},
): Response {
  const width = Math.max(200, Math.min(2400, Math.floor(options.width ?? 1200)));
  const height = Math.max(100, Math.min(1600, Math.floor(options.height ?? 630)));
  const cacheControl = options.cacheControl ?? "public, max-age=3600";

  if (isReactElement(input)) {
    const markup = renderToStaticMarkup(input);
    const svg = markup.trim().startsWith("<svg")
      ? markup
      : `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
    return new Response(svg, {
      status: 200,
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": cacheControl,
        "x-content-type-options": "nosniff",
      },
    });
  }

  const format = options.format ?? "png";
  if (format === "svg") {
    return new Response(renderCardToSvg(input, width, height), {
      status: 200,
      headers: {
        "content-type": "image/svg+xml; charset=utf-8",
        "cache-control": cacheControl,
        "x-content-type-options": "nosniff",
      },
    });
  }

  const png = renderCardToPng(input, width, height);
  return new Response(png as BodyInit, {
    status: 200,
    headers: {
      "content-type": "image/png",
      "content-length": String(png.byteLength),
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
    },
  });
}
