// Preview harness HTTP server. Serves the component-test page and the JSON
// bridge to the Node mock runtime.
//
//   node tests/preview/server.mjs   ->  http://127.0.0.1:8790/
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "node:module";

register("./preview-loader.mjs", import.meta.url);
const harness = await import("./harness.mjs");

const here = path.dirname(fileURLToPath(import.meta.url));
const rpDir = path.resolve(here, "../../utils/rp");
const port = Number(process.env.PREVIEW_PORT || 8790);

function send(res, code, body, type = "application/json") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      try {
        resolve(JSON.parse(data || "{}"));
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      return send(res, 200, fs.readFileSync(path.join(here, "public/index.html")), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname.startsWith("/rp/")) {
      const rel = decodeURIComponent(url.pathname.slice(4));
      const file = path.resolve(rpDir, rel);
      if (!file.startsWith(rpDir) || !fs.existsSync(file)) return send(res, 404, "not found", "text/plain");
      const ext = path.extname(file).toLowerCase();
      const type = ext === ".png" ? "image/png" : ext === ".json" ? "application/json" : "application/octet-stream";
      return send(res, 200, fs.readFileSync(file), type);
    }
    if (req.method === "GET" && url.pathname === "/api/state") {
      return send(res, 200, JSON.stringify(harness.previewState()));
    }
    if (req.method === "POST" && url.pathname === "/api/action") {
      const body = await readBody(req);
      const result = harness.previewAction(body);
      // allow promise microtasks / next form show() to settle before replying
      await new Promise((r) => setTimeout(r, 30));
      return send(res, 200, JSON.stringify({ result, state: harness.previewState() }));
    }
    return send(res, 404, "not found", "text/plain");
  } catch (err) {
    return send(res, 500, JSON.stringify({ error: String(err) }));
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`preview harness: http://127.0.0.1:${port}/`);
});
