import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { Worker } from "node:worker_threads";

// Run the actual browser bundle without CodeMirror or any diagnostic filters.
const worker = new Worker(
  `
  const {parentPort} = require("node:worker_threads");
  globalThis.self = globalThis;
  self.postMessage = data => parentPort.postMessage(data);
  self.addEventListener = (name, fn) => {
    if (name === "message") parentPort.once("message", data => {
      fn({data});
      parentPort.on("message", data => self.onmessage({data}));
    });
  };
  require("./.pyright-build/pyright.worker.js");
`,
  { eval: true },
);
const uri = "file:///project/main.py";
const root = "node_modules/pyright/dist/typeshed-fallback/stdlib/";
const files = Object.fromEntries(
  readdirSync(root, { recursive: true })
    .filter((name) => name.endsWith(".pyi") || name === "VERSIONS")
    .map((name) => [
      "/typeshed-fallback/stdlib/" + name.replaceAll("\\", "/"),
      readFileSync(root + name, "utf8"),
    ]),
);
const send = (data) => worker.postMessage({ jsonrpc: "2.0", ...data });
let id = 0;
function receive(match) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Pyright response timeout")),
      15000,
    );
    function listen(msg) {
      if (!match(msg)) return;
      clearTimeout(timeout);
      worker.off("message", listen);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg);
    }
    worker.on("message", listen);
  });
}
async function request(method, params) {
  const requestId = ++id;
  const reply = receive((msg) => !msg.method && msg.id === requestId);
  send({ method, id: requestId, params });
  return (await reply).result;
}
worker.on("message", (msg) => {
  if (msg.method && msg.id != null) send({ id: msg.id, result: null });
  if (msg.method === "window/logMessage" && msg.params.type === 1)
    throw Error(msg.params.message);
});
let version = 0;
async function analyze(text) {
  const textDocument = { uri, version: ++version };
  const reply = receive(
    (msg) =>
      msg.method === "textDocument/publishDiagnostics" &&
      msg.params.uri === uri &&
      msg.params.version === version,
  );
  if (version === 1) {
    send({
      method: "textDocument/didOpen",
      params: { textDocument: { ...textDocument, languageId: "python", text } },
    });
  } else {
    send({
      method: "textDocument/didChange",
      params: { textDocument, contentChanges: [{ text }] },
    });
  }
  return (await reply).params.diagnostics;
}
try {
  worker.postMessage({ type: "browser/boot", files });
  await request("initialize", {
    processId: null,
    capabilities: {},
    workspaceFolders: [{ uri: "file:///project", name: "project" }],
  });
  send({ method: "initialized", params: {} });
  const sample = `n = int(input())
frequency = {}
for i in range(n):
    team = input().strip()
    frequency[team] = frequency.get(team, 0) + 1
answer = max(frequency, key=frequency.get)
print(answer)`;
  assert.deepEqual(await analyze(sample), []);
  const controls = await analyze(`d: dict[str, int] = {}
other: dict[str, int] = {}
bad: dict[str, complex] = {}
maybe: dict[str, int | None] = {}
max(other, key=d.get)
min(bad, key=bad.get)
sorted(maybe, key=maybe.get)
num: int = d.get("missing")
print(unknown_name)
max(d, key=d.get)
min(d, key=d.get)
sorted(d, key=d.get, reverse=True)`);
  assert.deepEqual(
    [...new Set(controls.map((d) => d.range.start.line))].sort(),
    [4, 5, 6, 7, 8],
    JSON.stringify(controls),
  );
  assert.deepEqual(
    await analyze("import math\nvalue = math.sqrt(4)\nprint(value)"),
    [],
  );
  const at = (method, line, character, extra = {}) =>
    request("textDocument/" + method, {
      textDocument: { uri },
      position: { line, character },
      ...extra,
    });
  assert.ok((await at("hover", 1, 15)).contents);
  assert.ok(
    (await at("completion", 1, 13)).items.some((item) => item.label === "sqrt"),
  );
  assert.ok(await at("definition", 2, 7));
  assert.equal(
    (await at("references", 2, 7, { context: { includeDeclaration: true } }))
      .length,
    2,
  );
  const rename = await at("rename", 2, 7, { newName: "result" });
  assert.equal(
    (rename.changes?.[uri] ?? rename.documentChanges[0].edits).length,
    2,
  );
  console.log("Pyright browser diagnostics and language services OK");
} finally {
  await worker.terminate();
}
