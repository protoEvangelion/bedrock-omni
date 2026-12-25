// Headless GameTest runner for the AAA Utils pack.
//
// Boots a throwaway Bedrock Dedicated Server in C:\Users\jaycg\bds-test on port
// 19200 with a test world, deploys the real AAA Utils BP plus tests/gametest,
// runs every registered GameTest over stdin, parses the console for results and
// shuts the instance down again. The live server on 19133 is never touched.
//
//   node tests/gametest-run.mjs [--keep]
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ADDONS = path.resolve(import.meta.dirname, "..");
const SRC = path.join(ADDONS, "utils");
const GAMETEST_PACK = path.join(ADDONS, "tests", "gametest");
const LIVE_BDS = "C:\\Users\\jaycg\\bds";
const TEST_DIR = "C:\\Users\\jaycg\\bds-test";
const WORLD = "mytest";
const PORT = 19200;

const TESTS = [
  "utils:jetpack_hover_holds",
  "utils:jetpack_no_sprint_no_boost",
  "utils:jetpack_sprint_boosts",
  "utils:jetpack_grounded_walk_stays_grounded",
  "utils:omnitool_instant_mines_5x5",
  "utils:builder_preview_and_build",
];

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function copyTree(from, to) {
  fs.rmSync(to, { recursive: true, force: true });
  fs.mkdirSync(to, { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

function ensureInstance() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const exe = path.join(TEST_DIR, "bedrock_server.exe");
  if (!fs.existsSync(exe)) {
    console.log("copying bedrock_server.exe into the test dir (one time)...");
    fs.copyFileSync(path.join(LIVE_BDS, "bedrock_server.exe"), exe);
  }
  // Vanilla content the server refuses to boot without. BDS creates these dirs
  // empty when it fails, so an empty dir must be treated as missing.
  const isPopulated = (dir) => fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
  for (const dir of ["resource_packs", "behavior_packs", "definitions", "data", "world_templates", "config"]) {
    const dst = path.join(TEST_DIR, dir);
    if (!isPopulated(dst)) {
      fs.cpSync(path.join(LIVE_BDS, dir), dst, { recursive: true });
    }
  }

  // BDS cannot create a brand new world here (no vanilla resource pack in this
  // distribution), so every run starts from a fresh clone of the live world:
  // GameTest edits the world as it goes, and a reused test world eventually
  // fails to place its structure.
  const worldDir = path.join(TEST_DIR, "worlds", WORLD);
  console.log("cloning a throwaway test world from the live world...");
  const source = path.join(LIVE_BDS, "worlds", "myworld");
  if (!fs.existsSync(source)) throw new Error(`no live world to clone: ${source}`);
  fs.rmSync(worldDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(TEST_DIR, "worlds"), { recursive: true });
  fs.cpSync(source, worldDir, { recursive: true });

  // GameTest needs the Beta APIs experiment flag in the world's level.dat.
  execFileSync(process.execPath, [path.join(ADDONS, "tests", "patch-level.mjs"), path.join(worldDir, "level.dat")], {
    stdio: "pipe",
  });

  const props = {
    "server-name": "Utils GameTests",
    "gamemode": "creative",
    "difficulty": "peaceful",
    "allow-cheats": "true",
    "max-players": "4",
    "online-mode": "false",
    "allow-list": "false",
    "server-port": String(PORT),
    "enable-lan-visibility": "false",
    "level-name": WORLD,
    "view-distance": "6",
    "tick-distance": "4",
    "max-threads": "2",
    "default-player-permission-level": "operator",
    "content-log-console-output-enabled": "true",
    "content-log-level": "info",
  };
  const propsText = Object.entries(props)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  fs.writeFileSync(path.join(TEST_DIR, "server.properties"), propsText + "\n");
  fs.writeFileSync(path.join(TEST_DIR, "allowlist.json"), "[]\n");
  fs.writeFileSync(path.join(TEST_DIR, "permissions.json"), "[]\n");
}

function deployPacks() {
  const worldDir = path.join(TEST_DIR, "worlds", WORLD);
  if (!fs.existsSync(worldDir)) return false;

  const bp = readJson(path.join(SRC, "bp", "manifest.json")).header;
  const rp = readJson(path.join(SRC, "rp", "manifest.json")).header;
  const gt = readJson(path.join(GAMETEST_PACK, "manifest.json")).header;

  copyTree(path.join(SRC, "bp"), path.join(worldDir, "behavior_packs", "AAAUtils"));
  copyTree(path.join(SRC, "rp"), path.join(worldDir, "resource_packs", "AAAUtils"));
  copyTree(GAMETEST_PACK, path.join(worldDir, "behavior_packs", "UtilsGameTests"));

  fs.writeFileSync(
    path.join(worldDir, "world_behavior_packs.json"),
    JSON.stringify([
      { pack_id: bp.uuid, version: bp.version },
      { pack_id: gt.uuid, version: gt.version },
    ]),
  );
  fs.writeFileSync(
    path.join(worldDir, "world_resource_packs.json"),
    JSON.stringify([{ pack_id: rp.uuid, version: rp.version }]),
  );
  return true;
}

function runBds(script) {
  return new Promise((resolve) => {
    const child = spawn(path.join(TEST_DIR, "bedrock_server.exe"), [], {
      cwd: TEST_DIR,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const lines = [];
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk.toString("utf8");
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop();
      for (const line of parts) {
        lines.push(line);
        if (process.env.GT_VERBOSE) console.log("    | " + line);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);

    let started = false;
    const timer = setInterval(() => {
      if (!started && lines.some((l) => l.includes("Server started"))) {
        started = true;
        clearInterval(timer);
        script(child, lines, () => {
          try {
            child.stdin.write("stop\n");
          } catch {}
          setTimeout(() => {
            try {
              child.kill();
            } catch {}
            resolve(lines);
          }, 4000);
        });
      }
    }, 200);

    setTimeout(() => {
      clearInterval(timer);
      try {
        child.kill();
      } catch {}
      resolve(lines);
    }, 180000);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  ensureInstance();

  if (!deployPacks()) {
    console.error("test world missing after first boot");
    process.exit(1);
  }

  console.log(`running ${TESTS.length} GameTest(s) on port ${PORT}...`);
  const results = { pass: 0, fail: 0, failures: [] };

  const lines = await runBds(async (child, out) => {
    for (const test of TESTS) {
      const before = out.length;
      child.stdin.write(`gametest run ${test}\n`);
      const deadline = Date.now() + 25000;
      let verdict = null;
      while (Date.now() < deadline && !verdict) {
        await wait(300);
        for (const line of out.slice(before)) {
          if (/passed|failed/i.test(line) && line.includes(test)) {
            verdict = line;
          } else if (line.includes(test) && /failed/i.test(line)) {
            verdict = line;
          }
        }
      }
      if (!verdict) {
        // game test lines may omit the full id; fall back to any GameTest line
        const fallback = out.slice(before).filter((l) => /GameTest|gametest/i.test(l) && /pass|fail/i.test(l));
        verdict = fallback[fallback.length - 1];
      }
      const ok = !!verdict && /passed/i.test(verdict) && !/failed/i.test(verdict);
      if (ok) {
        results.pass++;
        console.log(`  PASS  ${test}`);
      } else {
        results.fail++;
        const detail = out
          .slice(before)
          .filter((l) => /GameTest|assert|fail|error/i.test(l))
          .slice(-3)
          .join(" | ");
        results.failures.push(`${test}: ${detail || "no verdict"}`);
        console.log(`  FAIL  ${test}`);
        if (detail) console.log(`        ${detail}`);
      }
    }
  });

  if (results.failures.length) {
    console.log("\nraw GameTest lines:");
    for (const line of lines.filter((l) => /GameTest|gametest/i.test(l)).slice(-40)) {
      console.log("  " + line);
    }
  }

  console.log(`\n${results.pass} passed, ${results.fail} failed`);
  process.exit(results.fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
