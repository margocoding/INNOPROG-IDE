import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extract } from "tar";
import { applyPatch } from "diff";

const version = "1.1.414";
const checksum =
  "7a57e948445b2d61a3aa16872b2a8026951df3186f11b8d6d7357e94924569ac";
const cache = resolve(".pyright-build");
const file = resolve(cache, "pyright-" + version + ".tgz");
await mkdir(cache, { recursive: true });
let bytes;
try {
  bytes = await readFile(file);
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  const response = await fetch(
    "https://codeload.github.com/microsoft/pyright/tar.gz/refs/tags/" + version,
  );
  if (!response.ok)
    throw new Error("Pyright download failed " + response.status);
  bytes = Buffer.from(await response.arrayBuffer());
}
if (createHash("sha256").update(bytes).digest("hex") !== checksum)
  throw new Error("Invalid Pyright source archive");
await writeFile(file, bytes);
const stage = await mkdtemp(resolve(cache, "sources-"));
try {
  const root = resolve(stage, "pyright-" + version);
  const src = resolve(root, "packages/pyright-internal/src");
  await extract(
    {
      file,
      cwd: stage,
      filter: (path) =>
        !path.includes("/src/tests/") || path.includes("/src/tests/harness/"),
    },
    [
      "pyright-" + version + "/packages/pyright-internal",
      "pyright-" + version + "/LICENSE.txt",
    ],
  );
  const evaluator = resolve(src, "analyzer/typeEvaluator.ts");
  const patched = applyPatch(
    await readFile(evaluator, "utf8"),
    await readFile("scripts/pyright/dict-key.patch", "utf8"),
  );
  if (!patched) throw new Error("Cannot apply Pyright dict key patch");
  await writeFile(evaluator, patched);
  const shim = resolve("scripts/pyright/browser.js");
  await build({
    entryPoints: ["scripts/pyright/worker.js"],
    outfile: resolve(cache, "pyright.worker.js"),
    bundle: true,
    minify: true,
    target: "es2020",
    tsconfigRaw: {
      compilerOptions: {
        experimentalDecorators: true,
        useDefineForClassFields: false,
      },
    },
    banner: {
      js:
        "/*! Microsoft Pyright " +
        version +
        "\n" +
        (await readFile(resolve(root, "LICENSE.txt"), "utf8")) +
        "\n*/",
    },
    define: { global: "globalThis", __dirname: '"/"' },
    inject: [shim],
    alias: {
      "pyright-src": src,
      path: "path-browserify",
      os: "os-browserify/browser",
      worker_threads: shim,
      fs: shim,
      child_process: shim,
    },
    plugins: [
      {
        name: "browser-host",
        setup(builder) {
          builder.onResolve({ filter: /\/realFileSystem$/ }, () => ({
            path: shim,
          }));
        },
      },
    ],
  });
} finally {
  await rm(stage, { recursive: true, force: true });
}
