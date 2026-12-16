import { gzipSync } from "node:zlib";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

const assets = new URL("../dist/assets/", import.meta.url);
for (const name of readdirSync(assets)) {
  if (!/\.(?:js|css)$/.test(name)) continue;
  const source = readFileSync(new URL(name, assets));
  if (source.length < 1024) continue;
  writeFileSync(new URL(name + ".gz", assets), gzipSync(source, { level: 9 }));
}
