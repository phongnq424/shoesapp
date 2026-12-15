import fs from "node:fs/promises";

const vectors = JSON.parse(await fs.readFile("server/.model-cache/image-index.json", "utf8"));
const catalog = (await (await fetch("http://127.0.0.1:3000/")).json()).product;
const products = catalog.map((product) => ({
  id: product.id,
  images: (product.images ?? []).flatMap((value) => value.split("|")).map((value) => value.trim()).filter(Boolean),
})).filter((product) => product.images.length >= 2);

function dot(first, second) {
  let score = 0;
  for (let index = 0; index < first.length; index += 1) score += first[index] * second[index];
  return score;
}

let top1 = 0;
let top5 = 0;
const misses = [];
for (const product of products) {
  const queryLink = product.images.at(-1);
  const query = vectors[queryLink]?.vector;
  if (!query) continue;
  const ranked = products.map((candidate) => ({
    id: candidate.id,
    score: Math.max(...candidate.images.filter((link) => link !== queryLink)
      .map((link) => vectors[link]?.vector ? dot(query, vectors[link].vector) : -1)),
  })).sort((a, b) => b.score - a.score);
  if (ranked[0]?.id === product.id) top1 += 1;
  if (ranked.slice(0, 5).some((item) => item.id === product.id)) top5 += 1;
  if (ranked[0]?.id !== product.id) misses.push({ expected: product.id, first: ranked[0]?.id });
}
console.log(JSON.stringify({ evaluated: products.length, top1, top5, misses }, null, 2));
