import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const loaded = loadEnv(mode, process.cwd(), '');
  const localPreview = mode === 'development' && process.env.IDE_LOCAL_API === '1';
  const previewApiPort = Number(process.env.IDE_LOCAL_API_PORT ?? 8765);
  const previewRoomPort = Number(process.env.IDE_LOCAL_ROOM_PORT ?? 0);
  const previewCatalogPort = Number(process.env.IDE_LOCAL_CATALOG_PORT ?? 0);
  const environmentNames = [
    'REACT_APP_INNOPROG_ID',
    'REACT_APP_BOT_API_URL',
    'REACT_APP_WS_URL',
    'REACT_APP_PARENT_APP_ORIGIN',
    'REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS',
  ];
  const define = Object.fromEntries(
    environmentNames.map((name) => [
      `process.env.${name}`,
      JSON.stringify(process.env[name] ?? loaded[name] ?? ''),
    ]),
  );

  return {
    plugins: [react(), {
      name: "python-stdlib",
      resolveId(id) { return id === "virtual:python-stdlib" ? "\0" + id : null; },
      load(id) {
        if (id !== "\0virtual:python-stdlib") return;
        const root = new URL("./node_modules/pyright/dist/typeshed-fallback/", import.meta.url);
        const names = readdirSync(new URL("stdlib/", root), {recursive:true, encoding:"utf8"})
          .filter(name => name.endsWith(".pyi") || name === "VERSIONS")
          .map(name => "stdlib/" + name.replaceAll("\\", "/"));
        const files = Object.fromEntries([...names, "LICENSE"].map(name =>
          ["/typeshed-fallback/" + name, readFileSync(new URL(name, root), "utf8")]));
        return "export default " + JSON.stringify(files);
      }
    }, {
      name: "inline-editor-shell",
      apply: "build",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const css = readFileSync(new URL("./src/boot.css", import.meta.url), "utf8");
          return html.replace('<link rel="stylesheet" href="/src/boot.css" />', `<style>${css}</style>`);
        },
      },
    }, {
      name: "early-embedded-task",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler(html, context) {
          // Paint the static skeleton before the editor theme finishes loading.
          // Keep the blocking link ahead of the deferred React entry execution.
          const links = html.match(/<link rel="stylesheet"[^>]+>/g) ?? [];
          for (const link of links) html = html.replace(link, "");
          html = html.replace("</body>", links.join("\n") + "</body>");
          const entry = Object.values(context.bundle ?? {}).find(
            item => item.type === "chunk" && item.isEntry && item.name === "embedded-task",
          );
          if (!entry) throw new Error("The embedded task startup entry was not emitted");
          const direct = Object.values(context.bundle ?? {}).find(
            item => item.type === "chunk" && item.isEntry && item.name === "direct-task",
          );
          if (!direct) throw new Error("Missing direct task startup entry");
          return { html, tags: [{
            tag: "script",
            injectTo: "head-prepend",
            children: `(() => {
              if (self === top) {
                if (location.search === "?id-return=1" || new URLSearchParams(location.search).has("task_id")) {
                  import(${JSON.stringify("/" + direct.fileName)}).catch(() => {});
                }
                return;
              }
              const params = new URLSearchParams(location.search);
              const fragment = new URLSearchParams(location.hash.slice(1));
              if (params.has("task_id") && !params.has("roomId") && fragment.has("launch_code") &&
                  fragment.get("target_service") === "ide") {
                import(${JSON.stringify("/" + entry.fileName)}).catch(() => {});
              }
            })();`,
          }] };
        },
      },
    }],
    define: {
      ...define,
      'process.env.NODE_ENV': JSON.stringify(mode),
      'process.env.IDE_LOCAL_ROOM_PREVIEW': JSON.stringify(localPreview && previewRoomPort ? '1' : ''),
      'process.env.IDE_LOCAL_PREVIEW': JSON.stringify(localPreview ? '1' : ''),
    },
    server: {
      port: Number(process.env.PORT ?? loaded.PORT ?? 3000),
      strictPort: true,
      proxy: {
        "/analysis/": { target: "http://127.0.0.1:8766", ws: true },
        ...(localPreview ? { '/bot-api': { target: `http://127.0.0.1:${previewApiPort}`, ws: true, changeOrigin: false } } : {}),
        ...(localPreview && previewRoomPort ? {
          '/api/room': { target: `http://127.0.0.1:${previewRoomPort}` },
          '/socket.io': { target: `http://127.0.0.1:${previewRoomPort}`, ws: true },
        } : {}),
        ...(localPreview && previewCatalogPort ? {
          '/lesson-demo': { target: `http://127.0.0.1:${previewCatalogPort}` },
        } : {}),
        '/bot-api/code/console': {
          target: 'http://127.0.0.1:8765',
          ws: true,
          changeOrigin: false,
        },
        '/bot-api/check': {
          target: 'https://ide.innoprog.ru',
          changeOrigin: true,
        },
        '/bot-api/code/run': {
          target: 'https://ide.innoprog.ru',
          changeOrigin: true,
        },
      },
    },
    build: {
      target: 'es2018',
      rollupOptions: {
        input: {
          index: fileURLToPath(new URL("./index.html", import.meta.url)),
          "direct-task": fileURLToPath(new URL("./src/startDirectTask.ts", import.meta.url)),
          "embedded-task": fileURLToPath(new URL("./src/startEmbeddedTask.ts", import.meta.url)),
        },
        output: {
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|use-sync-external-store)[\\/]/.test(id)) {
              return 'react-vendor';
            }
            if (/[/\\]node_modules[/\\](@codemirror[/\\](lang-(?!python[/\\])|(?:legacy-modes|merge|lsp-client)[/\\])|@lezer[/\\](?!common[/\\]|highlight[/\\]|lr[/\\]|python[/\\]))/.test(id)) {
              return undefined;
            }
            if (/[\\/]node_modules[\\/](@codemirror|codemirror|@lezer|@marijn|crelt|style-mod|w3c-keyname)[\\/]/.test(id)) {
              return 'editor-vendor';
            }
            if (/[\\/]node_modules[\\/](yjs|y-websocket|lib0)[\\/]/.test(id)) {
              return 'collaboration-vendor';
            }
            return undefined;
          },
        },
      },
    },
  };
});
