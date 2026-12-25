# INNOPROG IDE frontend

React/TypeScript frontend built with Vite.

## Development

```bash
npm ci
npm start
```

The development server listens on <http://localhost:3000>. Set `PORT` to use
another port. Requests to `/bot-api/check` and `/bot-api/code/run` are proxied
to the production-compatible IDE endpoint with the upstream Host header.

## Tests

```bash
npm test -- --runInBand
npm run test:contracts
```

After deployment, verify the saved-code proxy as well as the static page:

```bash
node scripts/smoke-task-proxy.mjs https://ide.innoprog.ru
```

The probe sends no credentials and expects the application's 401 response,
not a proxy 502. HTTPS upstreams must receive TLS SNI.

## Production build

```bash
npm run build
```

Vite writes the static application to `dist/`. The production Docker image
builds that directory and serves it with nginx.

The public bundle reads `REACT_APP_BOT_API_URL`, `REACT_APP_WS_URL`,
`REACT_APP_PARENT_APP_ORIGIN`, and
`REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS` at build
time. `deploy/docker-compose.edge.yml` passes both values as Docker build
arguments; changing them requires rebuilding the frontend image.

When the code-execution timeout budget changes, update the outer TLS nginx
after pulling the release:

```bash
./deploy/install-host-nginx-timeouts.sh
```

The installer edits only the timeout directives in the existing
`ide.innoprog.ru` `/bot-api/` block, validates nginx before reload, and restores
the previous file automatically if validation or reload fails.

## Static compression verification

Immutable `/assets/` JS/CSS responses negotiate gzip; API and task-progress
responses keep their existing streaming configuration. After `npm run build`,
run `node scripts/test-static-compression.mjs` with local Docker available.
It serves the built files through the real nginx template in an ephemeral
container and checks decoded identity, cache negotiation, API/progress responses
and cleanup. It makes no requests to production.

## Local interactive console preview

In the free editor choose **Консоль** beside the execution button. Input follows
the last output character, including prompts without a newline. Enter sends a
line, Ctrl+C interrupts, **Завершить ввод** sends EOF and **Остановить** retires
the entire attempt. Mobile **Код / Консоль** navigation appears beside the logo.

Run the backend's explicit `scripts/console_preview.py` harness and a dedicated
local Redis first (see `innoprog_bot/docs/interactive-console.md`), then:

```
IDE_LOCAL_API=1 npm start
```

This routes all preview API traffic to 127.0.0.1:8765 and never to production.
The local preview is anonymous-only, with a 30-second session limit, and uses
Docker runc; it does not validate production gVisor. Batch run/check endpoints use the same anonymous local sandbox in this preview;
other platform APIs remain unavailable. For a visual fallback
preview visit `/scripts/error-screen-preview.html` on the dev server.

Runtime diagnostics are rendered separately from normal output and confirmed
input prompts. Mobile navigation icons have identical16px geometry. A full
execution pool reports a retryable busy state rather than rerunning code.

## INNOPROG ID pilot

Build with `REACT_APP_INNOPROG_ID=1` only after the ID frontend supports
`/login?to=ide` with the fixed return address `https://ide.innoprog.ru/?id-return=1`.
The default is off. Only standalone task links with numeric `task_id` and
`client_id` use the pilot. The IDE restores the API session before opening the
editor, and redirects once on a missing session. Rooms, public execution,
Telegram and cabinet launches keep their existing entry points. Rebuild with
the flag off for rollback.

### Доска комнаты

Переключатель появляется после `joined` с `boardEnabled`. Для настройки
серверов см. раздел «Доска комнаты IDE» в README проекта innoprog-board.
Для локальной проверки запустите доску с ORIGIN=http://127.0.0.1:18768 и
PORT=18768, а IDE с IDE_LOCAL_API=1, IDE_LOCAL_ROOM_PORT равным порту
локального сервиса комнат и PORT=3018 через `npm start -- --host 127.0.0.1`.
Откройте одну комнату в двух профилях, нарисуйте на доске в первом и проверьте
во втором, что код остался открыт, а при переходе на доску рисунок виден.

В свободном редакторе без roomId и task_id код и доска восстанавливаются
при перезагрузке в этой вкладке. Доска загружается при первом открытии.
Код хранит IDE, рисунки — страница доски в своём sessionStorage.
Гость может рисовать в комнате. Чтобы получить постоянный доступ к доске
в профиле, участнику нужна подтверждённая сессия INNOPROG ID.

## C++ and Java editor analysis

The browser connects to same-origin WebSockets at `/analysis/cpp` and
`/analysis/java`. Vite proxies these paths to the loopback bridge. The
editor keeps the existing local templates and help cards while disconnected.
Python continues to use its browser worker.

Use Docker with BuildKit, Python 3.11+ and a virtual environment. From this
directory run the bridge and Vite in separate terminals.

```bash
docker build -t innoprog-ide-analysis:local language-server
python3 -m pip install -r language-server/requirements.txt
python3 language-server/bridge.py
```

```bash
IDE_LOCAL_API=1 npm start
```

Run the integration check with Playwright for Python and Chromium installed.
Use `IDE_BROWSER=chrome` for installed Chrome.

```bash
python3 scripts/test-compiled-analysis.py
```

Each connection sends the current editor document, including task wrappers,
to a dedicated disposable worker running clangd (GNU C++17) or Eclipse JDT LS
(Java 21). Workers have no host mounts or network, a read-only root and a
private tmpfs. The bridge never runs student programs. Idle connections
expire after 10 minutes. A worker lasts at most one hour. The editor retries
on subsequent interaction. The default `IDE_ANALYSIS_LIMIT=4` is for local
testing. Each worker can consume 768 MiB and 1.5 CPUs.

### Edge release

The static frontend requires the matching bridge. Provision a locked
ide-analysis user without Docker access and install python3-venv. Run
`deploy/install-analysis.sh "$(git rev-parse HEAD)"` as deploy from the verified
clean IDE checkout. The unprivileged bridge connects to two private systemd
sockets. Each accepts only a fixed Docker command with an immutable release
image. Edge allows three simultaneous workers, each limited to 0.85 CPU.

For changes confined to the session supervisor on an already provisioned host,
run `deploy/install-analysis.sh "$(git rev-parse HEAD)" --worker-only`.
This updates the supervisor for new sessions without restarting the bridge or
rebuilding the language-server image.

Install deploy/analysis-limits.conf in the nginx http context and include
deploy/analysis-nginx.conf in the TLS server for ide.innoprog.ru. Test nginx
before a graceful reload. The anonymous standalone editor and embedded views
request a single-use ticket at /analysis/session valid for 20 seconds. The
WebSocket handshake consumes it and checks Origin. No account credentials
are forwarded. This grants an anonymous browser session, not account identity.
Rollback the frontend through the IDE guard before disabling the new routes.

### Frontend release on Edge

After checking out the exact pushed commit on Edge, run
`./deploy/update-frontend.sh "$SHA"` as deploy. The wrapper passes the active
frontend image to the zero-downtime deployment guard. Its public Vite assets
stay available to open tabs for one more release. The current build takes
precedence. Standalone builds start without a previous release.

### Python language server

`npm start` and `npm run build` build a dedicated browser worker from the
Microsoft Pyright release pinned in `scripts/pyright/build.mjs`. The first
build downloads the source archive from GitHub and verifies its SHA-256.
The ignored `.pyright-build/` directory caches the archive and generated files.
Keep the npm `pyright` version (used for typeshed), source tag and digest in
sync when upgrading. The worker uses Pyright's in-memory filesystem and a
Python 3.11 host with no interpreter or disk access.

`scripts/pyright/dict-key.patch` adjusts argument inference for built-in
`max`, `min` and `sorted` when the same dictionary supplies both the keys and
the bound `get` method. Recheck the upstream behavior before carrying this
patch forward. Run `npm run pyright && node scripts/pyright/check-worker.mjs` to test
raw LSP diagnostics, edits, completion, hover, navigation and rename.
