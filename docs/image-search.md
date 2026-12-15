# Search shoes by photo

The Search screen accepts a photo from the device and returns visually similar catalog products. It accepts photos taken in real life and images saved from the web. The user can crop the shoe before searching. Text search remains available on the same screen.

## Setup

1. From the repository root, run `npm ci` if dependencies are not installed.
2. Run `npm run image:model` once. This downloads a pinned, checksum-verified CLIP vision model (about 89 MB) into `server/.model-cache/`. That directory is ignored by Git. Python 3 is required for this download command.
3. Start or restart the API with `npm run server:dev`. On startup it builds an index of the current catalog photos. Later searches update only changed photos. The first build takes longer than normal requests.
4. Start the app with `npm start` or use the existing development build. The app already uses `expo-image-picker`, so the feature needs no new native module. Rebuild a native app to pick up the updated iOS photo permission text.

Photo search works without an external API key. Its local CLIP model encodes both the submitted photo and each catalog image, then ranks products by visual similarity. Catalog vectors are cached on disk; the submitted image and its vector are not saved. Images uploaded through the admin portal are added to the index automatically on the next search.

## Optional Groq enhancement

Add `GROQ_API_KEY=your_key` to the root `.env`, then restart the API. Keep the key only on the server: do not use `EXPO_PUBLIC_` or put the key in app code. The server asks Groq to identify broad shoe attributes from the submitted image and uses them to adjust close visual matches. If Groq is unavailable or its free quota is exhausted, local visual search continues to work. `GROQ_VISION_MODEL` defaults to `qwen/qwen3.8-27b` and can be changed in `.env`.

With Groq enabled, the submitted photo is sent to Groq for analysis. Without a key, it stays on the ShoesApp API server. ShoesApp does not persist search photos. Groq free-plan limits are set by Groq and may change.

## Check the feature

With the API running, run `npm run image:smoke`. It searches using one catalog photo and prints the closest products and response time. Run `npm run image:evaluate` to query one different catalog view per product and compare it against the other views. On the current 23-product seed catalog, local-only retrieval found the exact product first for 9/23 held-out views and within the top five for 14/23. This small catalog test measures retrieval behavior; it does not measure accuracy on real-life photos or the optional Groq enhancement. Real-world photos should show one shoe clearly, ideally cropped so the shoe fills most of the image. Similar colors and shoe variants can be confused, so the result list is presented as suggestions rather than an exact product identification.

The API endpoint is `POST /search-by-image.php` (also `/API/search-by-image.php`) with JSON `{ "image": "<base64 JPEG/PNG/WebP/HEIF/AVIF>" }`. It returns `{ "results": [...], "analysis": null | { ... } }`. Inputs are limited to 4 MB decoded and resized server-side before analysis. A missing model returns HTTP 503 with code `IMAGE_MODEL_MISSING`.
