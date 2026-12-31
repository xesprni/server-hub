import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { Suspense } from "react";
import { ChunkBoundary, Loading } from "./ui/Boundary";
import App from "./App";
import "./ui/base.css";
import "./ui/controls.css";
import "./ui/ambient.css";
import "./ui/shell.css";
import "./ui/breakpoints.css";
const root = document.documentElement;
root.dataset.theme =
  localStorage.getItem("portal-theme") ||
  (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <ChunkBoundary
      fallback={
        <button className="notice" onClick={() => location.reload()}>
          ↻ Reload
        </button>
      }
    >
      <Suspense fallback={<Loading />}>
        <App />
      </Suspense>
    </ChunkBoundary>
  </BrowserRouter>,
);
