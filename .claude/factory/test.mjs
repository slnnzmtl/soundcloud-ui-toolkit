#!/usr/bin/env node
// Run this worktree's tests. One browser run at a time on this machine.
//   node .claude/factory/test.mjs                 full run; records the commit for land.sh
//   node .claude/factory/test.mjs --only "queue"  matching browser tests only; records nothing
// The browser file runs as one process for several minutes: its rendering already
// fills the CPU, and splitting it (tried in 3) saved a minute and broke timing tests.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const BROWSER_FILE = "scripts/player.browser.test.mjs";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const top = git("rev-parse", "--show-toplevel");
process.chdir(top);
const common = path.resolve(git("rev-parse", "--git-common-dir"));
const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;
if (args.length && !(args.length === 2 && only && args[0] === "--only")) throw new Error('usage: test.mjs [--only "<pattern>"]');

const children = new Set();
function node(label, argv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--test", "--test-reporter=tap", ...argv], { stdio: ["ignore", "pipe", "pipe"] });
    children.add(child);
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      children.delete(child);
      const count = (key) => Number(out.match(new RegExp(`^# ${key} (\\d+)`, "m"))?.[1] ?? 0);
      resolve({ label, code, out, tests: count("tests"), pass: count("pass"), skipped: count("skipped") + count("todo") });
    });
  });
}

// shlock (macOS) takes the lock atomically and replaces one left by a dead run.
const lock = path.join(common, "factory-browser.lock");
const lockHolder = () => { try { return Number(fs.readFileSync(lock, "utf8")); } catch { return 0; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
// The same where shlock is missing (Linux): a hard link makes the lock appear
// complete with its pid, and one run at a time may clear a dead run's lock.
function linkLock() {
  const mine = `${lock}.${process.pid}`;
  const clearing = `${lock}.clearing`;
  fs.writeFileSync(mine, `${process.pid}\n`);
  const link = () => { try { fs.linkSync(mine, lock); return true; } catch (e) { if (e.code === "EEXIST") return false; throw e; } };
  try {
    if (link()) return true;
    const holder = lockHolder();
    if (!holder || alive(holder)) return false;
    try { fs.mkdirSync(clearing); } catch (e) {
      if (e.code !== "EEXIST") throw e;
      // It takes a moment; one this old was left by a run killed in the middle.
      try { if (Date.now() - fs.statSync(clearing).mtimeMs > 10000) fs.rmdirSync(clearing); } catch { /* gone */ }
      return false;
    }
    try {
      const now = lockHolder(); // read again: the lock may be gone, or another run's by now
      if (now && !alive(now)) fs.rmSync(lock, { force: true });
    } finally { fs.rmdirSync(clearing); }
    return link();
  } finally { fs.rmSync(mine, { force: true }); }
}
function tryLock() {
  const got = spawnSync("shlock", ["-f", lock, "-p", String(process.pid)]);
  if (got.error?.code === "ENOENT") return linkLock();
  if (got.error) throw got.error;
  return got.status === 0;
}
async function takeLock() {
  for (let told = false; ; await new Promise((r) => setTimeout(r, 1000))) {
    if (tryLock()) return;
    if (!told) { console.log(`Waiting for another browser run (pid ${lockHolder()})…`); told = true; }
  }
}
const dropLock = () => { if (lockHolder() === process.pid) fs.rmSync(lock, { force: true }); };
process.on("exit", dropLock);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { for (const c of children) c.kill(); process.exit(130); });

// Commit and cleanliness are read before and after, so an edit made during
// the run can't be recorded as tested.
const state = () => `${git("rev-parse", "HEAD")}${git("status", "--porcelain") ? " dirty" : ""}`;
const before = state();
const started = Date.now();
await takeLock();

const declared = (fs.readFileSync(BROWSER_FILE, "utf8").match(/^test\(/gm) || []).length;
const jobs = [];
if (only) {
  jobs.push(node("browser", [`--test-name-pattern=${only}`, BROWSER_FILE]));
} else {
  // Same files as `npm test`, read from package.json so the two can't differ.
  const unit = JSON.parse(fs.readFileSync("package.json", "utf8")).scripts.test.replace(/^node --test\s+/, "").split(/\s+/);
  jobs.push(node("unit", unit));
  jobs.push(node("browser", [BROWSER_FILE]));
}
const results = await Promise.all(jobs);
dropLock();

let ok = true;
for (const r of results) {
  if (r.code !== 0) { ok = false; console.log(`\n--- ${r.label} failed ---\n${r.out.split("\n").filter((l, i, all) => /^\s*not ok/.test(l) || all.slice(Math.max(0, i - 25), i).some((x) => /^\s*not ok/.test(x))).join("\n") || r.out.slice(-3000)}`); }
  console.log(`${r.label}: ${r.pass}/${r.tests} passed${r.skipped ? `, ${r.skipped} skipped` : ""}`);
}
// A skipped or "todo" test exits 0, so it has to be caught here.
if (!only && results.some((r) => r.pass !== r.tests || r.tests === 0)) { ok = false; if (results.some((r) => r.skipped)) console.log("Every test has to run: remove the skip or todo."); }
// When nothing in a file ran, Node reports the file itself as one passing test.
for (const r of results) if (/^\s*# Subtest: .*\.test\.mjs$/m.test(r.out)) { ok = false; console.log(`${r.label}: no test ran${only ? ` for "${only}"` : " in one of the files"}.`); }
const ran = results.filter((r) => r.label.startsWith("browser")).reduce((n, r) => n + r.tests, 0);
if (only ? ran === 0 : ran !== declared) { ok = false; console.log(`Browser tests run: ${ran}, expected ${only ? "at least 1" : declared}.`); }
console.log(`${ok ? "PASS" : "FAIL"} in ${Math.round((Date.now() - started) / 1000)} s`);

if (ok && !only) {
  const after = state();
  if (before === after && !after.endsWith("dirty")) {
    fs.mkdirSync(path.join(common, "factory-tests"), { recursive: true });
    fs.writeFileSync(path.join(common, "factory-tests", after), new Date().toISOString());
    console.log(`Recorded a full pass for ${after.slice(0, 7)}.`);
  } else console.log("Not recorded: commit first, then run again before landing.");
}
process.exit(ok ? 0 : 1);
