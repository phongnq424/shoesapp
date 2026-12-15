import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";

const imagePath = process.argv[2] ??
  "server/catalog-images/Converse/run star hike platform/Converse.7.Run_Star.White_1.jpg";
const image = (await fs.readFile(imagePath)).toString("base64");
const started = performance.now();
const response = await fetch(process.env.IMAGE_SEARCH_URL ?? "http://127.0.0.1:3000/search-by-image.php", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ image }),
});
const body = await response.json();
console.log(JSON.stringify({
  status: response.status,
  milliseconds: Math.round(performance.now() - started),
  results: body.results?.slice(0, 5).map(({ id, name }) => ({ id, name })),
  analysis: body.analysis,
  error: body.code,
}, null, 2));
