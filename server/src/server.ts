import { app } from "./app.js";
import { config } from "./config.js";
import { db } from "./db.js";
import { warmImageSearchIndex } from "./image-search.js";

async function start(): Promise<void> {
  await db.query("SELECT 1");

  const server = app.listen(config.port, config.host, () => {
    console.log(`ShoesApp API listening on http://${config.host}:${config.port}`);
    void warmImageSearchIndex().catch((error) => {
      console.warn("Image search index is not ready:", error);
    });
  });

  async function shutdown(signal: string): Promise<void> {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await db.end();
      process.exit(0);
    });
  }

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("Unable to start API", error);
  process.exit(1);
});
