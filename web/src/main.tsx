import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { inject } from "@vercel/analytics";
// The fonts are served from goodtoload.com with the rest of the site, so a
// visit is not reported to a font service.
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono/500.css";
import "./index.css";
import { App } from "./App";

const root = document.getElementById("root")!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);

// The built site arrives with the home page already in the HTML (see
// scripts/prerender.mjs), so React takes it over rather than drawing it again.
// The dev server's page holds only the short summary and is drawn as before.
if (root.hasAttribute("data-prerendered")) {
  hydrateRoot(root, app, {
    // A mismatch makes React redraw the page, which a visitor sees as a
    // flicker. Say so plainly; the end-to-end tests fail on it.
    onRecoverableError: (error) => console.error("Hydration mismatch:", error),
  });
} else {
  createRoot(root).render(app);
}

// Anonymous visit counts from Vercel Web Analytics: no cookies, and it never
// sees files or results, which stay in the browser. Described on the privacy
// page. Off on local runs, where the counting script does not exist.
if (!["localhost", "127.0.0.1"].includes(location.hostname)) inject();
