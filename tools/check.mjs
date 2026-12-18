#!/usr/bin/env node
/* Checks that catch the mistakes most likely to break the add-on, for pull
 * requests (.github/workflows/check.yml) and before you release:
 *
 *   node tools/check.mjs                      Check the source
 *   bash build.sh release && node tools/check.mjs --package
 *                                             ...and the built package
 *   node tools/check.mjs --base origin/main   ...and that the version went up
 *
 * It looks for:
 *   - JavaScript that doesn't parse, and JSON files that don't parse
 *   - files the manifest or a page refers to that don't exist
 *   - functions and events in experiment/schema.json that parent.js doesn't
 *     provide, and the other way round (either stops the add-on starting)
 *   - with --package: files missing from the package (usually a new file not
 *     added to FILES in build.sh), and a local-only build-info.json in it
 *   - with --base: add-on files changed without raising the version, which
 *     means Firefox won't offer the change as an update (a warning)
 *
 * Needs only Node.js (and unzip for --package). On GitHub, problems show as
 * notes on the pull request's files.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const wantPackage = args.includes("--package");
const baseIndex = args.indexOf("--base");
const baseRef = baseIndex >= 0 ? args[baseIndex + 1] : null;
const onGitHub = !!process.env.GITHUB_ACTIONS;

let errors = 0;
let warnings = 0;
function report(kind, message, file) {
  if (kind === "error") {
    errors++;
  } else {
    warnings++;
  }
  if (onGitHub) {
    console.log(`::${kind}${file ? ` file=${file}` : ""}::${message.replace(/\n/g, "%0A")}`);
  } else {
    console.log(`${kind === "error" ? "✗" : "!"} ${file ? `${file}: ` : ""}${message}`);
  }
}
const error = (message, file) => report("error", message, file);
const warning = (message, file) => report("warning", message, file);
const read = file => readFileSync(join(root, file), "utf8");

// The add-on's own files: everything except docs, tools, builds and git.
const SKIP = new Set([".git", ".github", "dist", "docs", "tools", "node_modules"]);
function listFiles(dir = "", skip = SKIP) {
  const out = [];
  for (const name of readdirSync(join(root, dir))) {
    if (skip.has(name) || name.startsWith(".")) {
      continue;
    }
    const path = dir ? `${dir}/${name}` : name;
    if (statSync(join(root, path)).isDirectory()) {
      out.push(...listFiles(path, skip));
    } else {
      out.push(path);
    }
  }
  return out;
}
const files = listFiles();

/* ---- 1. Everything parses ------------------------------------------------- */

// The tools' scripts too, this one included.
const scripts = listFiles("", new Set([".git", "dist", "node_modules"])).filter(f => /\.m?js$/.test(f));
for (const file of scripts) {
  try {
    execFileSync(process.execPath, ["--check", join(root, file)], { stdio: "pipe" });
  } catch (e) {
    const text = String(e.stderr || e.message).replaceAll(root + "/", "").trim().split("\n").slice(0, 5).join("\n");
    error(`doesn't parse:\n${text}`, file);
  }
}
const json = {};
for (const file of files.filter(f => f.endsWith(".json"))) {
  try {
    json[file] = JSON.parse(read(file));
  } catch (e) {
    error(`isn't valid JSON: ${e.message}`, file);
  }
}

/* ---- 2. Files the manifest and pages refer to exist ----------------------- */

const manifest = json["manifest.json"];
const referenced = new Set(); // every file the add-on loads, as paths from the root
function needFile(path, from) {
  const clean = normalize(path.replace(/^\//, "").split(/[?#]/)[0]);
  referenced.add(clean);
  if (!existsSync(join(root, clean))) {
    error(`refers to ${path}, which doesn't exist`, from);
  }
}
if (manifest) {
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version || "")) {
    error(`version "${manifest.version}" should look like 1.2.3 (build.sh relies on it)`, "manifest.json");
  }
  for (const s of manifest.background?.scripts || []) {
    needFile(s, "manifest.json");
  }
  for (const cs of manifest.content_scripts || []) {
    for (const s of [...(cs.js || []), ...(cs.css || [])]) {
      needFile(s, "manifest.json");
    }
  }
  for (const page of [manifest.options_ui?.page, manifest.browser_action?.default_popup]) {
    if (page) {
      needFile(page, "manifest.json");
    }
  }
  for (const icon of Object.values(manifest.icons || {})) {
    needFile(icon, "manifest.json");
  }
  for (const api of Object.values(manifest.experiment_apis || {})) {
    needFile(api.schema, "manifest.json");
    if (api.parent?.script) {
      needFile(api.parent.script, "manifest.json");
    }
    if (api.child?.script) {
      needFile(api.child.script, "manifest.json");
    }
  }
}
for (const page of files.filter(f => f.endsWith(".html"))) {
  const html = read(page);
  for (const [, ref] of html.matchAll(/<(?:script|link|img)\b[^>]*?\b(?:src|href)="([^"]+)"/g)) {
    if (!/^(https?:|data:|moz-extension:|#)/.test(ref)) {
      needFile(join(dirname(page), ref), page);
    }
  }
}
// Files the scripts load by name, such as content scripts and placeholder
// pages: any quoted file name like "folder.html" (addresses have a ":").
for (const file of files.filter(f => f.endsWith(".js"))) {
  for (const [, ref] of read(file).matchAll(/["'`]\/?([\w.-]+(?:\/[\w.-]+)*\.(?:js|html|css))["'`]/g)) {
    needFile(ref, file);
  }
}

/* ---- 3. The experiment's schema matches parent.js ------------------------- */

for (const [name, api] of Object.entries(manifest?.experiment_apis || {})) {
  const schema = json[normalize(api.schema)];
  const script = api.parent?.script && normalize(api.parent.script);
  if (!schema || !script || !existsSync(join(root, script))) {
    continue;
  }
  const ns = schema.find(n => n.namespace === name);
  if (!ns) {
    error(`has no "${name}" namespace, which manifest.json declares`, api.schema);
    continue;
  }
  const declared = new Set([...(ns.functions || []), ...(ns.events || [])].map(f => f.name));
  // Members of the object getAPI returns for this namespace.
  const source = read(script);
  const start = source.search(new RegExp(`\\b${name}\\s*:\\s*\\{`, "g"));
  const apiBlock = start >= 0 ? source.slice(start) : "";
  const indent = (apiBlock.slice(apiBlock.indexOf("{") + 1).match(/\n( +)\S/) || [])[1] || "";
  const provided = new Set();
  for (const [, a, b] of apiBlock.matchAll(new RegExp(`\\n${indent}(?:async\\s+)?(\\w+)\\s*\\(|\\n${indent}(\\w+)\\s*:`, "g"))) {
    provided.add(a || b);
  }
  if (!provided.size) {
    error(`couldn't find what getAPI returns for "${name}"`, script);
    continue;
  }
  for (const n of declared) {
    if (!provided.has(n)) {
      error(`schema.json declares ${name}.${n}, but parent.js doesn't provide it`, script);
    }
  }
  for (const n of provided) {
    if (!declared.has(n)) {
      error(`parent.js provides ${name}.${n}, but schema.json doesn't declare it`, api.schema);
    }
  }
}

/* ---- 4. The built package has everything ---------------------------------- */

if (wantPackage && manifest) {
  const xpi = join(root, "dist/release", `nested-folders-${manifest.version}.xpi`);
  if (!existsSync(xpi)) {
    error(`${relative(root, xpi)} doesn't exist: run "bash build.sh release" first`);
  } else {
    const listing = execFileSync("unzip", ["-Z1", xpi], { encoding: "utf8" });
    const packed = new Set(listing.split("\n").filter(Boolean));
    const needed = new Set([...referenced]);
    // Every file at the top and in experiment/ ships, apart from these.
    for (const f of files) {
      if (!/^(README|LICENSE|build\.sh)/.test(f) && !f.endsWith(".md")) {
        needed.add(f);
      }
    }
    for (const f of needed) {
      if (!packed.has(f)) {
        error(`${f} isn't in the package: add it to FILES in build.sh`, "build.sh");
      }
    }
    if (packed.has("build-info.json")) {
      error("the release package contains build-info.json, which is only for local builds", "build.sh");
    }
    const packedManifest = JSON.parse(execFileSync("unzip", ["-p", xpi, "manifest.json"], { encoding: "utf8" }));
    if (packedManifest.version !== manifest.version) {
      error(`the package's version is ${packedManifest.version}, not ${manifest.version}`, "build.sh");
    }
  }
}

/* ---- 5. The version went up ----------------------------------------------- */

if (baseRef && manifest) {
  const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();
  try {
    const changed = git("diff", "--name-only", `${baseRef}...HEAD`)
      .split("\n")
      .filter(f => f && files.includes(f) && !/\.md$|^README|^LICENSE/.test(f));
    const before = JSON.parse(git("show", `${baseRef}:manifest.json`)).version;
    const newer = (a, b) => {
      const pa = a.split(".").map(Number);
      const pb = b.split(".").map(Number);
      for (let i = 0; i < 3; i++) {
        if (pa[i] !== pb[i]) {
          return pa[i] > pb[i];
        }
      }
      return false;
    };
    if (changed.length && !newer(manifest.version, before)) {
      warning(
        `add-on files changed (${changed.slice(0, 5).join(", ")}${changed.length > 5 ? ", …" : ""}) but the version is still ${manifest.version}. Raise it in manifest.json before releasing, or Firefox won't offer the change as an update.`,
        "manifest.json"
      );
    }
  } catch (e) {
    warning(`couldn't compare with ${baseRef}: ${String(e.message).split("\n")[0]}`);
  }
}

console.log(
  errors
    ? `\n${errors} problem${errors === 1 ? "" : "s"}${warnings ? `, ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.`
    : `\nAll checks passed${warnings ? `, with ${warnings} warning${warnings === 1 ? "" : "s"}` : ""}.`
);
process.exit(errors ? 1 : 0);
