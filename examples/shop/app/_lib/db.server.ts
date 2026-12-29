import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface LocalizedText {
  readonly name: string;
  readonly summary: string;
  readonly description: string;
}

export interface Product {
  readonly slug: string;
  readonly category: string;
  readonly priceCents: number;
  readonly stock: number;
  readonly image: string;
  readonly en: LocalizedText;
  readonly it: LocalizedText;
}

export interface UploadedImage {
  readonly filename: string;
  readonly mimeType: string;
  readonly size: number;
  readonly uploadedAt: string;
}

interface ShopDb {
  products: Product[];
  carts: Record<string, Record<string, number>>;
  uploads: UploadedImage[];
}

const DEFAULT_DATA_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../data",
);

function resolveDataDir(): string {
  const envDir = process.env.SHOP_DATA_DIR;
  if (envDir) {
    mkdirSync(envDir, { recursive: true });
    const targetDb = join(envDir, "shop-db.json");
    if (!existsSync(targetDb)) {
      const seed = join(DEFAULT_DATA_DIR, "shop-db.json");
      if (existsSync(seed)) {
        copyFileSync(seed, targetDb);
      }
    }
    return envDir;
  }
  return DEFAULT_DATA_DIR;
}

function getDbFile(): string {
  return join(resolveDataDir(), "shop-db.json");
}

export function getUploadsDir(): string {
  const dir = join(resolveDataDir(), "uploads");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function readDb(): ShopDb {
  const file = getDbFile();
  const raw = readFileSync(file, "utf8");
  return JSON.parse(raw) as ShopDb;
}

function writeDb(db: ShopDb): void {
  const file = getDbFile();
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2) + "\n", "utf8");
  renameSync(tmp, file);
}

export function listProducts(): readonly Product[] {
  return readDb().products;
}

export function getProductBySlug(slug: string): Product | undefined {
  return readDb().products.find((p) => p.slug === slug);
}

export function searchProducts(query: string, category?: string): readonly Product[] {
  const q = query.trim().toLowerCase();
  const cat = category?.trim().toLowerCase();
  return readDb().products.filter((p) => {
    if (cat && cat !== "all" && p.category.toLowerCase() !== cat) return false;
    if (!q) return true;
    const hay = `${p.slug} ${p.category} ${p.en.name} ${p.en.summary} ${p.it.name} ${p.it.summary}`.toLowerCase();
    return hay.includes(q);
  });
}

export function upsertProduct(product: Product): Product {
  const db = readDb();
  const idx = db.products.findIndex((p) => p.slug === product.slug);
  if (idx >= 0) db.products[idx] = product;
  else db.products.push(product);
  writeDb(db);
  return product;
}

export function updateProductPrice(slug: string, priceCents: number): Product | null {
  const db = readDb();
  const idx = db.products.findIndex((p) => p.slug === slug);
  if (idx < 0) return null;
  const updated: Product = { ...db.products[idx]!, priceCents };
  db.products[idx] = updated;
  writeDb(db);
  return updated;
}

export function getCart(cartId: string): Readonly<Record<string, number>> {
  if (!cartId) return {};
  const db = readDb();
  return { ...(db.carts[cartId] ?? {}) };
}

export function getCartCount(cartId: string): number {
  const cart = getCart(cartId);
  return Object.values(cart).reduce((sum, n) => sum + n, 0);
}

export function mutateCart(
  cartId: string,
  intent: "add" | "inc" | "dec" | "remove" | "clear",
  slug?: string,
  qty = 1,
): Readonly<Record<string, number>> {
  const db = readDb();
  const current = { ...(db.carts[cartId] ?? {}) };
  if (intent === "clear") {
    db.carts[cartId] = {};
    writeDb(db);
    return {};
  }
  if (slug && db.products.some((p) => p.slug === slug)) {
    const prev = current[slug] ?? 0;
    if (intent === "add" || intent === "inc") {
      current[slug] = Math.min(99, prev + Math.max(1, qty));
    } else if (intent === "dec") {
      if (prev <= 1) delete current[slug];
      else current[slug] = prev - 1;
    } else if (intent === "remove") {
      delete current[slug];
    }
  }
  db.carts[cartId] = current;
  writeDb(db);
  return current;
}

const ALLOWED_IMAGE_MIMES: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
};

function matchesImageMagic(bytes: Uint8Array, mime: string): boolean {
  if (bytes.byteLength < 8) return false;
  if (mime === "image/png") {
    return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  }
  if (mime === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === "image/gif") {
    return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
  }
  if (mime === "image/webp") {
    return (
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45
    );
  }
  return false;
}

export function saveUploadedImage(
  bytes: Uint8Array,
  mimeType: string,
  originalName: string,
): UploadedImage {
  const ext = ALLOWED_IMAGE_MIMES[mimeType.toLowerCase()];
  if (!ext) {
    throw new Error("Unsupported image format. Upload PNG, JPEG, GIF, or WebP.");
  }
  if (bytes.byteLength === 0 || bytes.byteLength > 1024 * 1024) {
    throw new Error("Image must be between 1 byte and 1 MiB.");
  }
  if (!matchesImageMagic(bytes, mimeType.toLowerCase())) {
    throw new Error("Uploaded file contents do not match declared image type.");
  }
  const stem = originalName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "upload";
  const filename = `${stem}-${Date.now().toString(36)}${ext}`;
  const fullPath = join(getUploadsDir(), filename);
  writeFileSync(fullPath, bytes);

  const db = readDb();
  const record: UploadedImage = {
    filename,
    mimeType: mimeType.toLowerCase(),
    size: bytes.byteLength,
    uploadedAt: new Date().toISOString(),
  };
  db.uploads.unshift(record);
  db.uploads = db.uploads.slice(0, 20);
  writeDb(db);
  return record;
}

export function listUploads(): readonly UploadedImage[] {
  return readDb().uploads;
}

export function readUploadedImage(
  filename: string,
): { readonly bytes: Uint8Array; readonly mimeType: string } | null {
  if (!/^[a-z0-9][a-z0-9-]*\.(png|jpg|webp|gif)$/.test(filename)) {
    return null;
  }
  const fullPath = join(getUploadsDir(), filename);
  if (!existsSync(fullPath)) return null;
  const ext = filename.slice(filename.lastIndexOf("."));
  const mimeType =
    ext === ".png"
      ? "image/png"
      : ext === ".jpg"
        ? "image/jpeg"
        : ext === ".webp"
          ? "image/webp"
          : "image/gif";
  return { bytes: readFileSync(fullPath), mimeType };
}

export async function getSlowRecommendations(delayMs?: number): Promise<readonly Product[]> {
  const wait = delayMs ?? Number(process.env.SHOP_RECOMMEND_DELAY_MS ?? 80);
  await new Promise((r) => setTimeout(r, wait));
  const all = listProducts();
  return all.slice(0, 2);
}
