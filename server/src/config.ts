import path from "node:path";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

export const serverDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.resolve(serverDirectory, "../.env"), quiet: true });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  HOST: z.string().default("0.0.0.0"),
  DB_HOST: z.string().default("127.0.0.1"),
  DB_PORT: z.coerce.number().int().min(1).max(65_535).default(3306),
  DB_NAME: z.string().default("db_app"),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(""),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(100).default(10),
  DB_ALLOW_PUBLIC_KEY_RETRIEVAL: z.enum(["true", "false"]).default("false"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must contain at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("2d"),
  CORS_ORIGINS: z.string().default("*"),
  IMAGE_DIRECTORY: z.string().default("catalog-images"),
  AVATAR_DIRECTORY: z.string().default("uploads/avatars"),
  PRODUCT_UPLOAD_DIRECTORY: z.string().default("uploads/products"),
  GOOGLE_CLIENT_IDS: z.string().optional(),
  GOOGLE_OAUTH_WEB_CLIENT_ID: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_VISION_MODEL: z.string().default("qwen/qwen3.8-27b"),
  FACEBOOK_APP_ID: z.string().optional(),
  FACEBOOK_APP_SECRET: z.string().optional()
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("\n");
  throw new Error(`Invalid server environment:\n${details}`);
}

const env = parsed.data;
const localDatabase = ["127.0.0.1", "localhost", "::1"].includes(env.DB_HOST);
if (env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === "true" && (env.NODE_ENV === "production" || !localDatabase)) {
  throw new Error("DB_ALLOW_PUBLIC_KEY_RETRIEVAL is allowed only for a local development database");
}

export const config = {
  env: env.NODE_ENV,
  port: env.PORT,
  host: env.HOST,
  db: {
    host: env.DB_HOST,
    port: env.DB_PORT,
    database: env.DB_NAME,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    connectionLimit: env.DB_CONNECTION_LIMIT,
    allowPublicKeyRetrieval: env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === "true"
  },
  jwtSecret: env.JWT_SECRET,
  jwtExpiresIn: env.JWT_EXPIRES_IN,
  corsOrigins: env.CORS_ORIGINS === "*"
    ? "*"
    : env.CORS_ORIGINS.split(",").map((origin) => origin.trim()),
  imageDirectory: path.resolve(serverDirectory, env.IMAGE_DIRECTORY),
  avatarDirectory: path.resolve(serverDirectory, env.AVATAR_DIRECTORY),
  productUploadDirectory: path.resolve(serverDirectory, env.PRODUCT_UPLOAD_DIRECTORY),
  googleClientIds: [...new Set([
    ...(env.GOOGLE_CLIENT_IDS?.split(",") ?? []),
    env.GOOGLE_OAUTH_WEB_CLIENT_ID ?? ""
  ].map((id) => id.trim()).filter(Boolean))],
  groqApiKey: env.GROQ_API_KEY?.trim() ?? "",
  groqVisionModel: env.GROQ_VISION_MODEL,
  facebookAppId: env.FACEBOOK_APP_ID?.trim() ?? "",
  facebookAppSecret: env.FACEBOOK_APP_SECRET?.trim() ?? "",
  adminJwtSecret: createHmac("sha256", env.JWT_SECRET)
    .update("shoesapp/admin-session/v1").digest("hex")
} as const;
