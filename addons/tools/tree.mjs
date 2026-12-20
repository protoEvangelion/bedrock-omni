import fs from "node:fs";
import path from "node:path";

const skip = new Set(["node_modules", ".git"]);
function tree(dir, prefix = "", depth = 0) {
  const items = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => !skip.has(e.name))
    .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1));
  items.forEach((e, i) => {
    const last = i === items.length - 1;
    console.log(`${prefix}${last ? "+-- " : "|-- "}${e.name}${e.isDirectory() ? "/" : ""}`);
    if (e.isDirectory() && depth < 2) tree(path.join(dir, e.name), `${prefix}${last ? "    " : "|   "}`, depth + 1);
  });
}
tree(".");
