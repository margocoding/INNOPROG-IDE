import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const html = fs.readFileSync("dist/index.html", "utf8");
assert.doesNotMatch(html, /(?:LessonMarkdown|LessonPicker)[^"']*\.(?:js|css)/,
  "the initial editor must defer the room lesson and Markdown bundles");

const assetsDirectory = path.resolve("dist/assets");
const css = fs.readdirSync(assetsDirectory)
  .filter((name) => name.endsWith(".css"))
  .map((name) => fs.readFileSync(path.join(assetsDirectory, name), "utf8"))
  .join("\n");

assert.doesNotMatch(css, /@tailwind\s+(base|components|utilities)/);
for (const expectedUtility of [
  ".flex{",
  ".h-full{",
  ".bg-ide-secondary{",
]) {
  assert.ok(css.includes(expectedUtility), `built CSS is missing ${expectedUtility}`);
}
assert.ok(css.length > 100_000, "built CSS is unexpectedly small; Tailwind may not have run");
console.log(`innoprog-ide built CSS contract ok (${css.length} bytes)`);
assert.ok(html.indexOf(".ide-skeleton") < html.indexOf('<div id="root">') && html.includes(".ide-skeleton"),
  "the first paint needs inline skeleton styles");
assert.ok(html.indexOf('<link rel="stylesheet"') > html.indexOf('<div id="root">'),
  "the editor stylesheet must not hold back the initial skeleton");
