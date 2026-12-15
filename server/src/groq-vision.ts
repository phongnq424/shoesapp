import { createHash } from "node:crypto";
import { config } from "./config.js";

export type ShoeAnalysis = {
  shoe: boolean;
  color: string;
  shape: string;
  model: string;
  summary: string;
};

const cache = new Map<string, ShoeAnalysis | null>();
const allowedColors = new Set(["black", "white", "blue", "red", "green", "grey", "navy", "ivory", "other", "unknown"]);
const allowedShapes = new Set(["high-top", "low-top", "platform", "other", "unknown"]);

function parseAnalysis(value: unknown): ShoeAnalysis | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result = value as Record<string, unknown>;
  if (typeof result.shoe !== "boolean") return null;
  const color = typeof result.color === "string" ? result.color.toLowerCase().trim() : "unknown";
  const shape = typeof result.shape === "string" ? result.shape.toLowerCase().trim() : "unknown";
  return {
    shoe: result.shoe,
    color: allowedColors.has(color) ? color : "unknown",
    shape: allowedShapes.has(shape) ? shape : "unknown",
    model: typeof result.model === "string" ? result.model.slice(0, 80).trim() : "",
    summary: typeof result.summary === "string" ? result.summary.slice(0, 140).trim() : "",
  };
}

export async function analyzeShoePhoto(image: Buffer): Promise<ShoeAnalysis | null> {
  if (!config.groqApiKey) return null;
  const hash = createHash("sha256").update(image).digest("hex");
  if (cache.has(hash)) return cache.get(hash) ?? null;

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.groqApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.groqVisionModel,
        temperature: 0,
        max_completion_tokens: 180,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "Analyze the most prominent shoe in the image. Return only JSON with keys: shoe (boolean), color (one of black, white, blue, red, green, grey, navy, ivory, other, unknown), shape (one of high-top, low-top, platform, other, unknown), model (visible model name or empty string), summary (short plain-English description). Do not invent a brand or model that is not visible." },
          { role: "user", content: [
            { type: "text", text: "Describe this shoe for matching a footwear catalog." },
            { type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.toString("base64")}` } },
          ] },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.warn(`Groq image analysis unavailable (HTTP ${response.status})`);
      return null;
    }
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = payload.choices?.[0]?.message?.content;
    const analysis = content ? parseAnalysis(JSON.parse(content)) : null;
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(hash, analysis);
    return analysis;
  } catch (error) {
    console.warn("Groq image analysis unavailable:", error instanceof Error ? error.message : "unknown error");
    return null;
  }
}
