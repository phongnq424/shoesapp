import path from "node:path";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import { config, serverDirectory } from "./config.js";
import { errorHandler, notFound } from "./errors.js";
import compatRoutes from "./routes/compat.js";
import avatarRoutes from "./routes/avatar.js";
import adminRoutes from "./routes/admin.js";
import socialRoutes from "./routes/social.js";
import imageSearchRoutes from "./routes/image-search.js";

export const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  // The local API is HTTP; upgrading in-page admin requests would target an HTTPS server that does not exist.
  contentSecurityPolicy: {
    directives: { "upgrade-insecure-requests": config.env === "production" ? [] : null }
  }
}));
app.use(cors({ origin: config.corsOrigins }));
app.use(["/avatar", "/API/avatar"], express.json({ limit: "7mb" }));
app.use("/admin/api/products", express.json({ limit: "7mb" }));
app.use(["/search-by-image.php", "/API/search-by-image.php"], rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-8",
  legacyHeaders: false
}), express.json({ limit: "6mb" }));
app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));

app.use(rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 500,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));

app.use(["/admin/api/login", "/admin/mobile-handoff"], rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));

app.use("/admin/api/bootstrap", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));

app.use([
  "/login.php",
  "/register.php",
  "/refresh_token.php",
  "/API/login.php",
  "/API/register.php",
  "/API/refresh_token.php",
  "/social-login.php",
  "/API/social-login.php"
], rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false
}));

app.get("/health", (_request, response) => {
  response.json({ status: "ok" });
});

const imageMiddleware = express.static(config.imageDirectory, {
  fallthrough: false,
  maxAge: config.env === "production" ? "7d" : 0,
  immutable: config.env === "production"
});

const productUploadMiddleware = express.static(config.productUploadDirectory, {
  fallthrough: false,
  maxAge: config.env === "production" ? "7d" : 0,
  immutable: config.env === "production"
});

app.use("/images/admin", productUploadMiddleware);
app.use("/API/images/admin", productUploadMiddleware);
app.use("/images", imageMiddleware);
app.use("/API/images", imageMiddleware);

app.use("/admin/assets", express.static(path.resolve(serverDirectory, "public"), {
  index: false,
  fallthrough: false,
  maxAge: config.env === "production" ? "1d" : 0
}));
app.get(["/admin", "/admin/"], (_request, response) => {
  response.setHeader("Cache-Control", "no-store");
  response.sendFile(path.resolve(serverDirectory, "public/admin.html"));
});
app.use("/admin", adminRoutes);

app.use(avatarRoutes);
app.use("/API", avatarRoutes);
app.use(socialRoutes);
app.use("/API", socialRoutes);
app.use(imageSearchRoutes);
app.use("/API", imageSearchRoutes);
app.use(compatRoutes);
app.use("/API", compatRoutes);
app.use(notFound);
app.use(errorHandler);
