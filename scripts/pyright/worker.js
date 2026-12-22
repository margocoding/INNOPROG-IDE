import {
  BrowserMessageReader,
  BrowserMessageWriter,
  createConnection,
} from "vscode-languageserver/browser";
import { PyrightServer } from "pyright-src/server";
import { TestFileSystem } from "pyright-src/tests/harness/vfs/filesystem";
import { NoAccessHost } from "pyright-src/common/host";
import { pythonVersion3_11 } from "pyright-src/common/pythonVersion";

class BrowserHost extends NoAccessHost {
  getPythonVersion() {
    return pythonVersion3_11;
  }
}

class BrowserServer extends PyrightServer {
  createHost() {
    return new BrowserHost();
  }
  createBackgroundAnalysis() {
    return undefined;
  }
}

self.addEventListener(
  "message",
  ({ data }) => {
    if (data.type !== "browser/boot")
      throw new Error("Missing Pyright boot message");
    const fs = new TestFileSystem(false, {
      cwd: "/project",
      files: data.files,
    });
    const connection = createConnection(
      new BrowserMessageReader(self),
      new BrowserMessageWriter(self),
    );
    new BrowserServer(connection, 0, fs);
  },
  { once: true },
);
