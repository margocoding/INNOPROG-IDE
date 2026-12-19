import React from "react";
import { LazyLessonMarkdown } from "../TaskDescription/LazyLessonMarkdown";

export function DocumentResult({
  language,
  source,
}: {
  language: string;
  source?: string;
}) {
  if (source == null)
    return (
      <p className="p-4 text-sm text-ide-text-secondary">Нет результата</p>
    );
  if (language === "md")
    return (
      <div className="p-4 overflow-auto">
        <LazyLessonMarkdown source={source} />
      </div>
    );
  if (language === "css") {
    const css = source.replace(/<\/style/gi, "<\\/style");
    return (
      <iframe
        title="Предпросмотр CSS"
        className="flex-1 w-full bg-white"
        sandbox=""
        srcDoc={`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
      <style>body{font:16px system-ui;padding:20px}button{padding:10px 18px}</style>
      <style>${css}</style><main class="container"><div class="card"><h1 id="title" class="title">Заголовок</h1><p class="text">Пример текста на странице</p><button class="btn">Кнопка</button></div></main>`}
      />
    );
  }
  try {
    let result = source;
    if (language === "json")
      result = JSON.stringify(JSON.parse(source), null, 2);
    else {
      const xml = new DOMParser().parseFromString(source, "application/xml");
      const error = xml.querySelector("parsererror");
      if (error) throw new Error(error.textContent || "Ошибка XML");
    }
    return (
      <div className="p-4 overflow-auto">
        <p className="text-sm text-ide-text-secondary mb-3">
          Ошибок синтаксиса нет
        </p>
        <pre className="whitespace-pre-wrap break-words">{result}</pre>
      </div>
    );
  } catch (error) {
    return (
      <pre
        role="alert"
        className="p-4 whitespace-pre-wrap break-words text-red-500"
      >
        {String(error)}
      </pre>
    );
  }
}
