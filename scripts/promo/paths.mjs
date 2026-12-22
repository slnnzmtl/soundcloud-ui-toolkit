// Where the promo scripts keep their work. Everything is under dist/, which is
// git-ignored and never packed.
import fs from "node:fs";
import path from "node:path";
import { ROOT, chromium } from "../fixtures/harness.mjs";

export { ROOT };
export const HERE = path.join(ROOT, "scripts", "promo");
export const WORK = path.join(ROOT, "dist", "promo");

export const work = (...parts) => path.join(WORK, ...parts);
export const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

export function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
}

export function launch() {
  const server = process.env.HTTPS_PROXY;
  return chromium.launch(server ? { proxy: { server, bypass: "127.0.0.1,localhost" } } : {});
}
