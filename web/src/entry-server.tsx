import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { App } from "./App";

/**
 * The home page as HTML, written into index.html at build time by
 * scripts/prerender.mjs. Crawlers that do not run JavaScript (most AI
 * crawlers, and Bing some of the time) then read the real page instead of an
 * empty <div>, and visitors see it before the script has loaded. main.tsx
 * hydrates it, so it must render exactly what the browser's first render does.
 */
export function render(): string {
  return renderToString(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
