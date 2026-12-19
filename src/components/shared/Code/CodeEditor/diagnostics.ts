export type Issue = { line: number; column: number; message: string };
export function runtimeIssue(text?: string, offset = 0): Issue | undefined {
  if (!text) return;
  const lines = text
    .slice(-32000)
    .replace(/\x1b\[[0-9;]*m/g, "")
    .split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const py = lines[i].match(/File ["'][^"']+["'], line (\d+)/);
    const other = lines[i].match(
      /(?:^|[\s(/])[^\s():]+\.(?:cpp|cc|c|java|js|dart|py|sh|rs|go|php):(\d+)(?::(\d+))?/,
    );
    const match = py || other || lines[i].match(/\.php on line (\d+)/);
    if (!match || !Number(match[1])) continue;
    const msg = py
      ? lines.slice(i + 1).find((s) => /^\w*(Error|Exception):/.test(s.trim()))
      : lines[i];
    if (Number(match[1]) + offset < 1) return;
    return {
      line: Number(match[1]) + offset,
      column: Number(match[2]) || 1,
      message: msg?.includes("expected ':'")
        ? "Добавьте двоеточие в конце строки."
        : msg?.trim().slice(0, 600) ||
          "Ошибка выполнения. Подробности в консоли.",
    };
  }
}
