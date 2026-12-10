import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// The fonts are served from goodtoload.com with the rest of the site, so a
// visit is not reported to a font service.
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/500.css";
import "./index.css";
import { App } from "./App";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
