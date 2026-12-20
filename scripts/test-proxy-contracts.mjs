import fs from "node:fs";
import assert from "node:assert/strict";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const nginx = read("nginx.conf.template");
assert.match(
  nginx.slice(nginx.indexOf("server {"), nginx.indexOf("location")),
  /proxy_ssl_server_name\s+on;/,
  "all HTTPS upstreams must receive TLS SNI before routing requests",
);
assert.match(
  nginx,
  /large_client_header_buffers\s+8\s+32k;/,
  "nginx must accept legacy accumulated room cookies during migration",
);
const dockerfile = read("Dockerfile");
const edgeCompose = read("deploy/docker-compose.edge.yml");
const vite = read("vite.config.ts");
const api = read("src/services/api.ts");
const hostInstaller = read("deploy/install-host-nginx-timeouts.sh");
const hostPatcher = read("deploy/patch_nginx_proxy_timeout.py");

const checkLocation = nginx.indexOf("location /bot-api/check/");
const runLocation = nginx.indexOf("location /bot-api/code/run/");
const genericLocation = nginx.indexOf("location /bot-api/ {");
const liveHealthLocation = nginx.indexOf("location = /health/live {");
const readyHealthLocation = nginx.indexOf("location = /health/ready {");
const diagnosticsLocation = nginx.indexOf("location = /startup-diagnostics {");

assert.ok(checkLocation >= 0, "nginx must route /bot-api/check/ explicitly");
assert.ok(runLocation >= 0, "nginx must route /bot-api/code/run/ explicitly");
assert.ok(genericLocation >= 0, "nginx must keep generic /bot-api/ route");
assert.ok(liveHealthLocation >= 0, "nginx must expose backend liveness");
assert.ok(readyHealthLocation >= 0, "nginx must expose backend readiness");
assert.ok(diagnosticsLocation >= 0, "nginx must expose the exact startup diagnostics endpoint");
assert.ok(checkLocation < genericLocation, "check route must be before generic /bot-api/");
assert.ok(runLocation < genericLocation, "code-run route must be before generic /bot-api/");

const diagnosticsBlock = nginx.slice(diagnosticsLocation, nginx.indexOf("}", diagnosticsLocation) + 1);
assert.match(diagnosticsBlock, /proxy_pass http:\/\/backend:3000\/api\/diagnostics\/ide-startup;/);
assert.match(diagnosticsBlock, /proxy_pass_request_headers off;/, "diagnostics must not forward browser credentials");
assert.match(diagnosticsBlock, /proxy_set_header Origin \$http_origin;/, "diagnostics must preserve origin validation");
assert.match(diagnosticsBlock, /client_max_body_size 4k;/, "diagnostics request bodies must be capped at the endpoint");
assert.doesNotMatch(diagnosticsBlock, /Authorization|Cookie|X-Telegram-Init-Data/);

for (const [name, start, end] of [
  ["check", checkLocation, runLocation],
  ["code-run", runLocation, genericLocation],
]) {
  const block = nginx.slice(start, end);
  assert.match(block, /proxy_pass \$\{CODE_RUNNER_API_PROXY_URL\};/, `${name} must proxy to code runner API`);
  assert.match(
    block,
    /proxy_set_header Authorization "Bearer \$\{CODE_RUNNER_AUTH_TOKEN\}";/,
    `${name} must send server-side code runner token`,
  );
  assert.match(
    block,
    /proxy_set_header X-Request-ID \$ide_request_id;/,
    `${name} must forward the edge request ID`,
  );
  assert.match(block, /proxy_set_header X-Code-Execution-Source browser;/,
    `${name} must overwrite caller origin and enforce browser execution policy`);
  assert.match(block, /proxy_request_buffering off;/,
    `${name} must allow API rejection before buffering an anonymous request body`);
  assert.match(block, /proxy_read_timeout 250s;/, `${name} must outlive the 240s API deadline`);
  assert.match(block, /proxy_send_timeout 250s;/, `${name} must outlive the 240s API deadline`);
}

assert.match(
  nginx,
  /map \$http_x_request_id \$ide_request_id \{[\s\S]*?"" \$request_id;[\s\S]*?\}/,
  "nginx must preserve an outer request ID or generate one at the IDE edge",
);

const taskLocation = nginx.indexOf("location ~ ^/bot-api/task/[0-9]+/check-answer/?$ {");
assert.ok(taskLocation >= 0 && taskLocation < genericLocation, "full task checks need a dedicated Bot API timeout");
const projectLocation = nginx.indexOf("location ~ ^/bot-api/task/(300273|300282|300315|300357)/check-answer/?$ {");
assert.ok(projectLocation >= 0 && projectLocation < taskLocation);
const projectBlock = nginx.slice(projectLocation, taskLocation);
assert.match(projectBlock, /proxy_read_timeout 440s;/);
assert.match(projectBlock, /proxy_send_timeout 440s;/);
assert.match(projectBlock, /proxy_pass \$\{BOT_API_PROXY_URL\};/);
assert.match(projectBlock, /proxy_buffering off;/);
assert.match(hostInstaller, /--timeout 450s --fastapi-checks/);
const taskBlock = nginx.slice(taskLocation, genericLocation);
assert.match(taskBlock, /proxy_pass \$\{BOT_API_PROXY_URL\};/);
assert.match(taskBlock, /proxy_set_header Host \$\{BOT_API_PROXY_HOST\};/);
assert.match(taskBlock, /proxy_set_header X-Request-ID \$ide_request_id;/);
assert.match(taskBlock, /proxy_read_timeout 250s;/);
assert.match(taskBlock, /proxy_buffering off;/);
assert.match(taskBlock, /add_header X-Accel-Buffering "no" always;/);
assert.match(taskBlock, /proxy_send_timeout 250s;/);
assert.doesNotMatch(taskBlock, /CODE_RUNNER_AUTH_TOKEN|CODE_RUNNER_API_PROXY_URL/);
assert.match(api, /const TASK_CHECK_TIMEOUT_MS = CODE_EXECUTION_TIMEOUT_MS;/,
  "browser task checks must outlive the entire proxy chain");

const genericBlock = nginx.slice(genericLocation);
assert.match(genericBlock, /proxy_pass \$\{BOT_API_PROXY_URL\};/, "generic bot routes must proxy to BOT_API_PROXY_URL");
assert.doesNotMatch(
  genericBlock,
  /proxy_set_header Authorization "Bearer \$\{CODE_RUNNER_AUTH_TOKEN\}";/,
  "generic bot routes must not leak code runner token",
);
assert.match(
  dockerfile,
  /BOT_API_PROXY_URL=https:\/\/webhook\.bot\.innoprog\.ru/,
  "Dockerfile must default generic bot route upstream to webhook.bot.innoprog.ru",
);
assert.match(
  dockerfile,
  /CODE_RUNNER_API_PROXY_URL=https:\/\/api\.innoprog\.ru/,
  "Dockerfile must default code-runner upstream to api.innoprog.ru",
);
assert.match(
  api,
  /const API_URL = \(LOCAL_PREVIEW \? "\/bot-api" : \(process\.env\.REACT_APP_BOT_API_URL \|\| "\/bot-api"\)\)/,
  "preview must force relative /bot-api and production must preserve its configured/default API route",
);
assert.match(api, /const CODE_EXECUTION_TIMEOUT_MS = 260000;/, "browser must outlive both nginx proxies");
assert.match(hostInstaller, /--server-name ide\.innoprog\.ru --location \/bot-api\/ --timeout 250s --websocket;/);
assert.match(hostInstaller, /sudo nginx -t/);
assert.match(hostInstaller, /restore/);
assert.match(hostPatcher, /proxy_read_timeout/);
assert.match(hostPatcher, /proxy_send_timeout/);
for (const path of ["/bot-api/check", "/bot-api/code/run"]) {
  const start = vite.indexOf(`'${path}': {`);
  assert.ok(start >= 0, `${path} development proxy must exist`);
  const block = vite.slice(start, vite.indexOf("},", start) + 2);
  assert.ok(
    block.includes("target: 'https://ide.innoprog.ru'") &&
      block.includes("changeOrigin: true"),
    `${path} development proxy must preserve the production Host contract`,
  );
}
for (const name of [
  "REACT_APP_BOT_API_URL",
  "REACT_APP_WS_URL",
  "REACT_APP_PARENT_APP_ORIGIN",
  "REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS",
]) {
  assert.ok(
    dockerfile.includes(`ARG ${name}=`),
    `Dockerfile must accept ${name} at build time`,
  );
  assert.ok(
    edgeCompose.includes(`${name}: \${${name}:-`),
    `edge compose must pass ${name} into the frontend build`,
  );
}
assert.doesNotMatch(
  read("src/components/shared/Code/IDE/IDE.tsx"),
  /postMessage\([\s\S]*?"\*"/,
  "IDE must never send parent-window messages with a wildcard target",
);
assert.doesNotMatch(
  read("src/hooks/useCodeExecution.ts"),
  /postMessage\([\s\S]*?"\*"/,
  "code execution must never send parent-window messages with a wildcard target",
);

for (const [name, start] of [
  ["liveness", liveHealthLocation],
  ["readiness", readyHealthLocation],
]) {
  const block = nginx.slice(start, nginx.indexOf("}", start) + 1);
  assert.match(block, /proxy_pass http:\/\/backend:3000\/health\//, `${name} must proxy to the IDE backend`);
}

console.log("innoprog-ide proxy contracts ok");

for (const path of ["/assets/", "/static/"]) {
  const block = nginx.split("location " + path + " {")[1].split("}")[0];
  assert.ok(block.includes(path === "/assets/" ? "try_files $uri @previous_asset;" : "try_files $uri @missing_asset;"));
  assert.match(block, /immutable/);
}
assert.match(nginx, /location @missing_asset \{[^}]*Cache-Control "no-store" always;[^}]*return 404;/);
assert.match(nginx, /location @previous_asset \{[^}]*root \/opt\/previous;[^}]*try_files \$uri @missing_asset;/);
assert.match(dockerfile, /from=previous,source=\/usr\/share\/nginx\/html,target=\/previous/);
assert.match(edgeCompose, /PREVIOUS_FRONTEND: /);
