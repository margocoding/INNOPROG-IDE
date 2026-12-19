import { startEditorTheme } from "./utils/editorTheme";
import { EditorSkeleton } from "./components/shared/Room/Loader/Loader";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ToastContainer } from "react-toastify";
import App from "./App";
import { entry } from "./startDirectTask";
import "./index.css";
import reportWebVitals from "./reportWebVitals";
import ErrorBoundary from "./components/shared/ErrorBoundary/ErrorBoundary";

declare global {
  interface Window {
    __ideStartupDiagnostics?: {
      mark: (event: "app_entry" | "render_scheduled") => void;
    };
    Telegram: {
      WebApp: {
        requestFullscreen: () => void;
        initData?: string;
        initDataUnsafe: any;
        close: () => void;
        expand: () => void;
        disableVerticalSwipes: () => void;
      };
    };
  }
}

startEditorTheme();

const root = ReactDOM.createRoot(
  document.getElementById("root") as HTMLElement
);

export { isDesktop } from "./utils/platform";

document.addEventListener("touchstart", function (event) {
  const activeElement = document.activeElement as HTMLElement;
  const target = event.target as Node;

  if (
    activeElement &&
    (activeElement.tagName === "INPUT" || activeElement.tagName === "TEXTAREA")
  ) {
    if (!activeElement.contains(target)) {
      activeElement.blur();
    }
  }
});
window.__ideStartupDiagnostics?.mark("app_entry");

const renderApp = () => root.render(
  <React.StrictMode>
    <ToastContainer theme="dark" />
    <BrowserRouter>
      <ErrorBoundary>
        <Routes>
          <Route path="/" element={<App />} />
        </Routes>
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>
);

if (!entry) {
  renderApp();
} else {
  root.render(<EditorSkeleton message="Проверяем вход" />);
  void entry.then(result => {
    if (result === "ready") renderApp();
    else if (result !== "redirect") root.render(
      <div role="alert" className="ide-start-error">
        {result}
        <p><a style={{ color: "inherit" }} href="/">Открыть свободную IDE</a></p>
      </div>
    );
  });
}

if (typeof window.requestAnimationFrame === "function") {
  window.requestAnimationFrame(() => window.__ideStartupDiagnostics?.mark("render_scheduled"));
} else {
  window.__ideStartupDiagnostics?.mark("render_scheduled");
}

reportWebVitals();
