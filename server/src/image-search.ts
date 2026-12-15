import fs from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { pipeline, RawImage, env } from "@huggingface/transformers";
import type { RowDataPacket } from "mysql2";
import sharp from "sharp";
import { config, serverDirectory } from "./config.js";
import { db } from "./db.js";
import { HttpError } from "./errors.js";
import { adminSchemaStatus } from "./admin-schema.js";
import { analyzeShoePhoto, type ShoeAnalysis } from "./groq-vision.js";

const modelId = "Xenova/clip-vit-base-patch32";
const modelRoot = path.join(serverDirectory, ".model-cache");
const modelFile = path.join(modelRoot, "models", modelId, "onnx", "vision_model_quantized.onnx");
const indexFile = path.join(modelRoot, "image-index.json");
const vectorSize = 512;
const maxImageBytes = 4 * 1024 * 1024;

type ProductRow = RowDataPacket & {
  id: number;
  name: string;
  images: string | null;
  stockTotal: number;
};

type IndexedImage = { size: number; mtimeMs: number; vector: number[] };
type Product = Omit<ProductRow, "images"> & { images: string[]; soldOut: boolean };

env.localModelPath = path.join(modelRoot, "models") + path.sep;
env.cacheDir = path.join(modelRoot, "cache");
env.allowRemoteModels = false;

async function loadModel() {
  if (!existsSync(modelFile)) {
    throw new HttpError(503, "Image search model is missing. Run npm run image:model.", "IMAGE_MODEL_MISSING");
  }
  return pipeline("image-feature-extraction", modelId, { dtype: "q8" });
}

let modelPromise: ReturnType<typeof loadModel> | null = null;
function model() {
  if (!modelPromise) modelPromise = loadModel().catch((error) => {
    modelPromise = null;
    throw error;
  });
  return modelPromise;
}

let inferenceTail: Promise<void> = Promise.resolve();
function normalize(values: ArrayLike<number>): number[] {
  if (values.length !== vectorSize) throw new Error("Unexpected image embedding size");
  let magnitude = 0;
  for (let index = 0; index < values.length; index += 1) {
    magnitude += (values[index] ?? 0) ** 2;
  }
  magnitude = Math.sqrt(magnitude);
  if (!Number.isFinite(magnitude) || magnitude === 0) throw new Error("Invalid image embedding");
  return Array.from(values, (value) => value / magnitude);
}

function encode(image: string | RawImage): Promise<number[]> {
  const operation = inferenceTail.then(async () => {
    const extractor = await model();
    const features = await extractor(image);
    if (!(features.data instanceof Float32Array)) throw new Error("Unexpected image embedding type");
    return normalize(features.data);
  });
  inferenceTail = operation.then(() => undefined, () => undefined);
  return operation;
}

function productImages(row: ProductRow): string[] {
  return row.images?.split("|").map((link) => link.trim()).filter(Boolean) ?? [];
}

function localImagePath(link: string): string | null {
  if (!link || link.includes("\\") || link.includes(":") || link.startsWith("/") ||
      link.split("/").some((part) => !part || part === "." || part === "..")) return null;
  const admin = link.startsWith("admin/");
  const root = admin ? config.productUploadDirectory : config.imageDirectory;
  const relative = admin ? link.slice("admin/".length) : link;
  const file = path.resolve(root, relative);
  return file.startsWith(root + path.sep) ? file : null;
}

async function products(): Promise<ProductRow[]> {
  const schema = await adminSchemaStatus();
  if (!schema.archive || !schema.stock) {
    throw new HttpError(503, "Inventory database is not initialized", "MIGRATION_REQUIRED");
  }
  const [rows] = await db.query<ProductRow[]>(`
    SELECT p.id, p.name, p.id_type, t.name AS nameType, p.price, p.color, p.material,
      p.description, p.new, p.new AS isNew, p.inCollection,
      COALESCE((SELECT SUM(ps.quantity) FROM product_stock ps WHERE ps.product_id = p.id), 0) AS stockTotal,
      GROUP_CONCAT(i.link ORDER BY i.id SEPARATOR '|') AS images
    FROM product p
    INNER JOIN product_type t ON t.id = p.id_type
    LEFT JOIN images i ON i.id_product = p.id
    WHERE NOT EXISTS (SELECT 1 FROM product_archive pa WHERE pa.product_id = p.id)
    GROUP BY p.id, p.name, p.id_type, t.name, p.price, p.color, p.material,
      p.description, p.new, p.inCollection
  `);
  return rows;
}

let cachedIndex: Map<string, IndexedImage> | null = null;
async function readIndex(): Promise<Map<string, IndexedImage>> {
  if (cachedIndex) return cachedIndex;
  try {
    const parsed = JSON.parse(await fs.readFile(indexFile, "utf8")) as Record<string, IndexedImage>;
    cachedIndex = new Map(Object.entries(parsed).filter(([, entry]) =>
      entry && Number.isFinite(entry.size) && Number.isFinite(entry.mtimeMs) &&
      Array.isArray(entry.vector) && entry.vector.length === vectorSize &&
      entry.vector.every(Number.isFinite)));
  } catch {
    cachedIndex = new Map();
  }
  return cachedIndex;
}

async function syncIndex(rows: ProductRow[]): Promise<Map<string, IndexedImage>> {
  const current = await readIndex();
  const next = new Map<string, IndexedImage>();
  const links = new Set(rows.flatMap(productImages));
  let changed = links.size !== current.size;
  for (const link of links) {
    const file = localImagePath(link);
    if (!file) continue;
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      const saved = current.get(link);
      if (saved && saved.size === stat.size && saved.mtimeMs === stat.mtimeMs) {
        next.set(link, saved);
      } else {
        next.set(link, { size: stat.size, mtimeMs: stat.mtimeMs, vector: await encode(file) });
        changed = true;
      }
    } catch (error) {
      console.warn(`Image search skipped catalog image: ${link}`, error);
    }
  }
  if (changed) {
    await fs.mkdir(modelRoot, { recursive: true });
    const temporary = `${indexFile}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(Object.fromEntries(next)));
    await fs.rename(temporary, indexFile);
  }
  cachedIndex = next;
  return next;
}

let indexTail: Promise<void> = Promise.resolve();
function indexImages(rows: ProductRow[]): Promise<Map<string, IndexedImage>> {
  const operation = indexTail.then(() => syncIndex(rows));
  indexTail = operation.then(() => undefined, () => undefined);
  return operation;
}

function similarity(first: number[], second: number[]): number {
  let score = 0;
  for (let index = 0; index < vectorSize; index += 1) {
    score += (first[index] ?? 0) * (second[index] ?? 0);
  }
  return score;
}

function metadataBoost(product: Product, analysis: ShoeAnalysis): number {
  if (!analysis.shoe) return 0;
  const description = `${product.name} ${String(product.color ?? "")} ${String(product.material ?? "")}`.toLowerCase();
  let boost = 0;
  if (analysis.color !== "unknown" && analysis.color !== "other" &&
      (description.includes(analysis.color) ||
        (analysis.color === "grey" && description.includes("gray")))) boost += 0.025;
  if (analysis.shape === "platform" && description.includes("platform")) boost += 0.02;
  if (analysis.shape === "high-top" && /high[ -]?top/.test(description)) boost += 0.015;
  if (analysis.shape === "low-top" && /low[ -]?top/.test(description)) boost += 0.015;
  const modelWords = [...new Set(analysis.model.toLowerCase().match(/[a-z0-9]+/g) ?? [])]
    .filter((word) => word.length > 2 && !["converse", "shoe", "shoes", "sneaker", "sneakers", "chuck", "taylor", "all", "star"].includes(word));
  if (modelWords.length && modelWords.every((word) => description.includes(word))) boost += 0.025;
  return boost;
}

async function cleanImage(base64: string): Promise<Buffer> {
  if (base64.length < 100 || base64.length > Math.ceil(maxImageBytes * 4 / 3) + 4 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    throw new HttpError(400, "Choose a photo smaller than 4 MB", "INVALID_SEARCH_IMAGE");
  }
  const bytes = Buffer.from(base64, "base64");
  if (bytes.length > maxImageBytes || bytes.toString("base64") !== base64) {
    throw new HttpError(400, "Choose a valid photo smaller than 4 MB", "INVALID_SEARCH_IMAGE");
  }
  try {
    const source = sharp(bytes, { limitInputPixels: 16_000_000 });
    const metadata = await source.metadata();
    if (!["jpeg", "png", "webp", "heif", "avif"].includes(metadata.format || "")) {
      throw new Error("Unsupported format");
    }
    return await source.rotate().resize(512, 512, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 }).toBuffer();
  } catch {
    throw new HttpError(400, "Choose a valid shoe photo", "INVALID_SEARCH_IMAGE");
  }
}

export async function searchByImage(base64: string): Promise<{ results: Product[]; analysis: ShoeAnalysis | null }> {
  const image = await cleanImage(base64);
  const rows = await products();
  const analysisPromise = rows.length ? analyzeShoePhoto(image) : Promise.resolve(null);
  const index = await indexImages(rows);
  if (!index.size) return { results: [], analysis: await analysisPromise };
  const raw = await RawImage.fromBlob(new Blob([new Uint8Array(image)], { type: "image/jpeg" }));
  const [queryVector, analysis] = await Promise.all([encode(raw), analysisPromise]);
  const ranked = rows.map((row) => {
    const { images: _images, ...fields } = row;
    const images = productImages(row);
    const score = Math.max(...images.map((link) => {
      const candidate = index.get(link);
      return candidate ? similarity(queryVector, candidate.vector) : -1;
    }));
    const product = { ...fields, images, soldOut: Number(row.stockTotal) <= 0 };
    return { product, score, adjusted: score };
  }).filter((entry) => entry.score >= 0).sort((a, b) => b.score - a.score);
  const bestScore = ranked[0]?.score ?? -1;
  if (analysis) {
    for (const entry of ranked) {
      if (entry.score >= bestScore - 0.08) {
        entry.adjusted += metadataBoost(entry.product, analysis);
      }
    }
  }
  const results = ranked.sort((a, b) => b.adjusted - a.adjusted)
    .slice(0, 10)
    .map((entry) => entry.product);
  return { results, analysis };
}

export async function warmImageSearchIndex(): Promise<void> {
  await indexImages(await products());
}
