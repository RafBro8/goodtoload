// Copies the Python engine, its rules and the sample data into public/engine/
// so the browser can load them into Pyodide. The repo's own src/, rules/ and
// data/ stay the single source of truth: the CLI, CI and this website all run
// the same validation code. Runs before `dev` and `build`.
import { cpSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const repo = join(web, "..");
const out = join(web, "public", "engine");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const files = [];
function copy(fromDir, toDir, keep) {
  for (const name of readdirSync(fromDir)) {
    const from = join(fromDir, name);
    const to = join(toDir, name);
    if (statSync(from).isDirectory()) {
      if (name === "__pycache__") continue;
      copy(from, to, keep);
    } else if (keep(name)) {
      mkdirSync(toDir, { recursive: true });
      cpSync(from, to);
      files.push(relative(out, to).split(sep).join("/"));
    }
  }
}

// cli.py and connect.py are the command line only (connect opens live
// databases, which a browser can't). databases.py stays: the rules checker
// uses its pure-Python checks of what a connection may say.
const COMMAND_LINE_ONLY = new Set(["cli.py", "connect.py"]);
copy(join(repo, "src", "goodtoload"), join(out, "goodtoload"), (n) => n.endsWith(".py") && !COMMAND_LINE_ONLY.has(n));
copy(join(repo, "rules"), join(out, "rules"), (n) => n.endsWith(".yml"));
copy(join(repo, "data"), join(out, "data"), (n) => n.endsWith(".csv"));

writeFileSync(join(out, "manifest.json"), JSON.stringify({ files: files.sort() }, null, 2) + "\n");
console.log(`engine synced: ${files.length} files`);
