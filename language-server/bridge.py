"""Loopback-only WebSocket to isolated, single-document LSP workers."""
import asyncio
import json
import os
import uuid
import secrets
import time
from contextlib import suppress, asynccontextmanager

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

FILES = {"/analysis/cpp": "main.cpp", "/analysis/java": "Main.java"}
ROOT = "file:///tmp/project"
IMAGE = os.getenv("IDE_ANALYSIS_IMAGE", "innoprog-ide-analysis:local")
SLOTS = asyncio.Semaphore(int(os.getenv("IDE_ANALYSIS_LIMIT", "4")))
METHODS = {"didOpen", "didChange", "didClose", "hover", "completion",
           "signatureHelp", "definition", "references", "rename"}
DOCUMENT_METHODS = {"textDocument/" + name for name in METHODS}


def validate(message, path, first):
    method = message["method"]
    params = message.get("params", {})
    if first:
        if method != "initialize":
            raise ValueError()
        message["params"] = {
            "processId": None, "rootUri": ROOT,
            "capabilities": params["capabilities"],
            "initializationOptions": {
                "settings": {"java": {"signatureHelp": {"enabled": True},
                                      "autobuild": {"enabled": False},
                                      "import": {"maven": {"enabled": False},
                                                 "gradle": {"enabled": False}}}}
            } if path.endswith("java") else {},
        }
    elif method not in ("initialized", "$/cancelRequest"):
        if (method not in DOCUMENT_METHODS
                or params["textDocument"]["uri"] != ROOT + "/" + FILES[path]):
            raise ValueError()
    return message


async def write(stream, message):
    data = json.dumps(message, ensure_ascii=False).encode()
    stream.write(f"Content-Length: {len(data)}\r\n\r\n".encode() + data)
    await stream.drain()


async def receive(ws, writer, path):
    while True:
        raw = await asyncio.wait_for(ws.recv(), 600)
        await write(writer, validate(json.loads(raw), path, False))


async def read_frame(reader):
    headers = await reader.readuntil(b"\r\n\r\n")
    size = int(next(line.split(b":", 1)[1] for line in headers.splitlines()
                    if line.lower().startswith(b"content-length:")))
    if not 0 < size <= 4 * 1024 * 1024:
        raise ValueError()
    data = await reader.readexactly(size)
    return data


async def forward(ws, reader, writer):
    while True:
        data = await read_frame(reader)
        msg = json.loads(data)
        if "id" in msg and "method" in msg:
            # No client-side commands, remote filesystem access or configuration.
            result = None
            if msg["method"] == "workspace/configuration":
                result = [{} for _ in msg["params"]["items"]]
            await write(writer, {"jsonrpc": "2.0", "id": msg["id"], "result": result})
        elif "method" not in msg or msg["method"] == "textDocument/publishDiagnostics":
            await ws.send(data.decode())


async def session(ws):
    path = ws.request.path
    if path not in FILES or SLOTS.locked():
        await ws.close(1013)
        return
    async with SLOTS:
        first = validate(json.loads(await asyncio.wait_for(ws.recv(), 5)), path, True)
        async with worker_streams(path) as (reader, writer):
            tasks = []
            try:
                await write(writer, first)
                tasks = [asyncio.create_task(receive(ws, writer, path)),
                         asyncio.create_task(forward(ws, reader, writer))]
                done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    task.result()
            finally:
                for task in tasks:
                    task.cancel()
                await asyncio.gather(*tasks, return_exceptions=True)


@asynccontextmanager
async def worker_streams(path):
    sockets = os.getenv("IDE_ANALYSIS_SOCKETS")
    if sockets:
        # Edge exposes only two fixed systemd services. Never give the web
        # process the Docker socket or accept an image/command from a browser.
        lang = path.split("/")[-1]
        reader, writer = await asyncio.open_unix_connection(f"{sockets}/ide-{lang}.sock")
        try:
            yield reader, writer
        finally:
            # Keep the socket open until Docker finishes forwarding stdout.
            # Eclipse may retain the process after EOF without an explicit exit.
            with suppress(ConnectionError, TimeoutError, asyncio.IncompleteReadError, ValueError):
                async with asyncio.timeout(6):
                    await write(writer, {"jsonrpc": "2.0", "id": "end", "method": "shutdown"})
                    while json.loads(await read_frame(reader)).get("id") != "end":
                        pass
            with suppress(ConnectionError, TimeoutError):
                async with asyncio.timeout(5):
                    await write(writer, {"jsonrpc": "2.0", "method": "exit"})
                    while await reader.read(16384):
                        pass
            writer.close()
        return

    # Local development only.
    name = "ide-analysis-" + uuid.uuid4().hex
    worker = await asyncio.create_subprocess_exec(
        "docker", "run", "--rm", "-i", "--name", name, "--pull=never",
        "--network=none", "--read-only", "--cap-drop=ALL",
        "--security-opt=no-new-privileges", "--pids-limit=100",
        "--memory=768m", "--memory-swap=768m", "--cpus=" + os.getenv("IDE_ANALYSIS_CPUS", "1.5"),
        "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=96m,mode=1777",
        IMAGE, path.split("/")[-1], stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    try:
        yield worker.stdout, worker.stdin
    finally:
        worker.stdin.close()
        if worker.returncode is None:
            cleanup = await asyncio.create_subprocess_exec(
                "docker", "rm", "-f", name, stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL)
            await cleanup.wait()
        await worker.communicate()


async def handle(ws):
    with suppress(ConnectionClosed, asyncio.IncompleteReadError, ConnectionError,
                  TimeoutError, ValueError, KeyError, TypeError, AttributeError):
        await session(ws)


# Standalone IDE sessions can be anonymous. Require a short-lived single-use
# browser ticket, even when the editor is embedded in the cabinet.
tickets = {}


def handshake(ws, request):
    now = time.monotonic()
    if request.path == "/analysis/session":
        if (request.headers.get("X-IDE-Analysis") != "1" or
                request.headers.get("Sec-Fetch-Site") != "same-origin"):
            return ws.respond(403, "Forbidden")
        for key in list(tickets):
            if tickets[key] <= now:
                del tickets[key]
        if len(tickets) >= 128:
            return ws.respond(429, "Busy")
        value = secrets.token_urlsafe(24)
        tickets[value] = now + 20
        response = ws.respond(200, value)
        response.headers["Cache-Control"] = "no-store"
        return response
    if request.path not in FILES or tickets.pop(request.headers.get("Sec-WebSocket-Protocol"), 0) <= now:
        return ws.respond(403, "Forbidden")


async def main():
    origins = os.getenv("IDE_ANALYSIS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000")
    async with serve(handle, "127.0.0.1", 8766, origins=origins.split(","),
                     process_request=handshake, select_subprotocol=lambda ws, protocols: protocols[0],
                     max_size=1024 * 1024, compression=None) as server:
        await server.serve_forever()


if __name__ == "__main__":
    asyncio.run(main())
