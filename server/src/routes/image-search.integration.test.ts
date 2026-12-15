import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { query } = vi.hoisted(() => ({ query: vi.fn(() => { throw new Error("Invalid images must not reach the database"); }) }));
vi.mock("../db.js", () => ({ db: { query } }));

describe("photo search input", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    vi.stubEnv("DB_USER", "image-search-test");
    vi.stubEnv("JWT_SECRET", "image-search-test-secret-at-least-32-characters");
    const { app } = await import("../app.js");
    server = app.listen(0);
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Test server did not start");
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    vi.unstubAllEnvs();
  });

  it("rejects malformed and non-image payloads before reading catalog data", async () => {
    for (const [endpoint, image, code] of [
      ["/search-by-image.php", "not-base64", "VALIDATION_ERROR"],
      ["/API/search-by-image.php", "a".repeat(120), "INVALID_SEARCH_IMAGE"],
      ["/search-by-image.php", Buffer.alloc(100).toString("base64"), "INVALID_SEARCH_IMAGE"],
    ]) {
      const response = await fetch(`${baseUrl}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image }),
      });
      expect(response.status).toBe(400);
      expect((await response.json()).code).toBe(code);
    }
    expect(query).not.toHaveBeenCalled();
  });
});
