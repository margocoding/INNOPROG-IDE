export { Buffer } from "buffer";
import process from "process/browser";
process.execArgv = [];
export { process };
export const isMainThread = true;
export const setImmediate = self.setTimeout.bind(self);
export const clearImmediate = self.clearTimeout.bind(self);

// PyrightServer receives the in-memory filesystem explicitly. It never needs
// disk watches, temporary files, filesystem cancellation or child processes.
export class WorkspaceFileWatcherProvider {
  onFileChange() {}
}
export class RealTempFile {
  isCaseSensitive() {
    return true;
  }
}
export const { MessageChannel, Worker } = self;
export const parentPort = null,
  threadId = 0,
  workerData = undefined;
export function createFromRealFileSystem() {
  throw new Error("No disk access in browser");
}
export {
  createFromRealFileSystem as statSync,
  createFromRealFileSystem as writeFileSync,
  createFromRealFileSystem as unlinkSync,
  createFromRealFileSystem as execSync,
  createFromRealFileSystem as execFileSync,
  createFromRealFileSystem as spawn,
};
