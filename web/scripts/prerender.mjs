/**
 * Writes the home page's HTML into dist/index.html, after `vite build`.
 *
 * Builds src/entry-server.tsx for Node into a scratch folder, renders it, and
 * puts the result inside <div id="root">. The scratch folder is deleted
 * afterwards, so dist holds only what Vercel serves. Fails the build rather
 * than shipping an empty page if anything does not line up.
 */
import { readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { build } from "vite";

const web = fileURLToPath(new URL("..", import.meta.url));
const out = path.join(web, "dist-prerender");
const page = path.join(web, "dist", "index.html");
// index.html's root holds a short hand-written summary for the dev server and
// anything that reads the source. The build swaps it for the real page.
const ROOT = /<div id="root">[\s\S]*?<\/main>\s*<\/div>/g;

await build({
  root: web,
  logLevel: "warn",
  build: { ssr: "src/entry-server.tsx", outDir: out, emptyOutDir: true },
});

try {
  const { render } = await import(pathToFileURL(path.join(out, "entry-server.js")).href);
  const body = render();
  if (!body.includes("Catch bad data before it costs you.")) {
    throw new Error("The rendered page is missing the home page headline.");
  }
  const html = await readFile(page, "utf8");
  if ((html.match(ROOT) ?? []).length !== 1) {
    throw new Error('dist/index.html should contain one <div id="root"> holding the summary <main>.');
  }
  // data-prerendered tells main.tsx to take this page over rather than redraw it.
  await writeFile(page, html.replace(ROOT, () => `<div id="root" data-prerendered>${body}</div>`));
  console.log(`prerendered the home page into dist/index.html (${Math.round(body.length / 1024)} kB of HTML)`);
} finally {
  await rm(out, { recursive: true, force: true });
}
