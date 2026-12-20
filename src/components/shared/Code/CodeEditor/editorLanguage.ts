import { sqlIndent } from "./sqlIndent";
import { blockIndent, goOpeningBrace } from "./blockIndent";
import { python } from "@codemirror/lang-python";
import { StreamLanguage } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { Language } from "../../../../types/task";

export const formats: Record<string, string> = {
  json: "JSON",
  css: "CSS",
  md: "Markdown",
  xml: "XML",
};
export const runtimes: Record<string, string> = {
  rust: "Rust",
  php: "PHP",
  go: "Go",
};
export const isDocument = (language: string) =>
  Object.prototype.hasOwnProperty.call(formats, language);
const optionalLanguages: Record<string, () => Promise<Extension>> = {
  json: () => import("@codemirror/lang-json").then((m) => m.json()),
  css: () => import("@codemirror/lang-css").then((m) => m.css()),
  md: () => import("@codemirror/lang-markdown").then((m) => m.markdown()),
  xml: () => import("@codemirror/lang-xml").then((m) => m.xml()),
  rust: () => import("@codemirror/lang-rust").then((m) => m.rust()),
  php: () => import("@codemirror/lang-php").then((m) => m.php()),
  go: () => import("@codemirror/lang-go").then((m) => [m.go(), goOpeningBrace]),
  [Language.JS]: () =>
    import("@codemirror/lang-javascript").then((m) => m.javascript()),
  [Language.BASH]: () =>
    import("@codemirror/legacy-modes/mode/shell").then((m) =>
      StreamLanguage.define(m.shell),
    ),
  [Language.CPP]: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  [Language.JAVA]: () => import("@codemirror/lang-java").then((m) => m.java()),
  [Language.SQL]: () =>
    import("@codemirror/lang-sql").then((m) => [m.sql({ dialect: m.SQLite, upperCaseKeywords: true }), sqlIndent]),
  [Language.DART]: () =>
    import("@codemirror/legacy-modes/mode/clike").then((m) =>
      StreamLanguage.define(m.dart),
    ),
  [Language.HTML]: () =>
    import("@codemirror/lang-html").then((m) =>
      m.html({
        autoCloseTags: true,
        selfClosingTags: true,
      }),
    ),
  [Language.DOCKERFILE]: () =>
    import("@codemirror/legacy-modes/mode/dockerfile").then((m) =>
      StreamLanguage.define(m.dockerFile),
    ),
  [Language.YAML]: () => import("@codemirror/lang-yaml").then((m) => m.yaml()),
};

const loaded = new Map<string, Extension>([[Language.PY, python()]]);

export function editorLanguage(
  language: string,
): Extension | Promise<Extension> {
  const current = loaded.get(language);
  if (current) return current;
  if (!Object.prototype.hasOwnProperty.call(optionalLanguages, language))
    return python();

  return optionalLanguages[language]().then((extension) => {
    if (["cpp", "java", "js", "php", "rust", "go"].includes(language)) {
      extension = [extension, blockIndent];
    }
    loaded.set(language, extension);
    return extension;
  });
}
