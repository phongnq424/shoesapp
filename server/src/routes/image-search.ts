import { Router } from "express";
import { z } from "zod";
import { searchByImage } from "../image-search.js";

const router = Router();
const body = z.object({ image: z.string().min(100).max(5_600_000) });

router.post("/search-by-image.php", async (request, response) => {
  const { image } = body.parse(request.body);
  response.setHeader("Cache-Control", "no-store");
  response.json(await searchByImage(image));
});

export default router;
