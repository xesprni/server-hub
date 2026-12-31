import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Suspense } from "react";
import { ChunkBoundary, Loading } from "./ui/Boundary";
import { initialTheme } from "./ui/preferences";
import App from "./App";
import "./ui/base.css";
import "./ui/controls.css";
import "./ui/ambient.css";
import "./ui/shell.css";
import "./ui/breakpoints.css";
document.documentElement.dataset.theme = initialTheme();
createRoot(document.getElementById("root")!, {
  // ChunkBoundary owns redacted error reporting. Avoid React logging raw errors.
  onCaughtError: () => {},
}).render(
  <BrowserRouter>
    <ChunkBoundary
      fallback={(retry) => (
        <div className="notice" role="alert">
          <button className="primary" onClick={retry}>
            Retry
          </button>
          <button className="secondary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      )}
    >
      <Suspense fallback={<Loading />}>
        <App />
      </Suspense>
    </ChunkBoundary>
  </BrowserRouter>,
);
