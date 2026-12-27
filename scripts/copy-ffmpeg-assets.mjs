// Copies the ffmpeg.wasm engine and worker into public/vendor so the site
// serves every byte itself. No CDN is used at runtime.
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, "public/vendor/ffmpeg");

const files = [
  ["node_modules/@ffmpeg/ffmpeg/dist/esm/worker.js", "worker.js"],
  ["node_modules/@ffmpeg/ffmpeg/dist/esm/const.js", "const.js"],
  ["node_modules/@ffmpeg/ffmpeg/dist/esm/errors.js", "errors.js"],
  ["node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.js", "ffmpeg-core.js"],
  ["node_modules/@ffmpeg/core/dist/esm/ffmpeg-core.wasm", "ffmpeg-core.wasm"],
];

await mkdir(outDir, { recursive: true });
for (const [from, to] of files) {
  await copyFile(resolve(root, from), resolve(outDir, to));
}
console.log(`Copied ${files.length} ffmpeg.wasm files to public/vendor/ffmpeg`);
