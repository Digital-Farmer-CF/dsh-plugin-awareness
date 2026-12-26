// After committing the version bump and payload, run node scripts/release.mjs "release notes".
// Commit the resulting manifest separately so it can reference an immutable payload commit.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
const read = (rev, filename) => JSON.parse(git("show", rev + ":" + filename));
const notes = process.argv[2]?.trim();
if (!notes) throw new Error("请提供本次更新日志");
const revision = git("rev-parse", "HEAD").toString().trim();
const { version, name } = read(revision, "package.json");
const previous = read(revision, "release.json");
const { branch } = previous;
if (name !== "dsh-plugin-awareness" + (branch === "main" ? "" : "-" + branch))
  throw new Error("插件名称与分支不匹配");
if (!/^\d+\.\d+\.\d+$/.test(version) || version.localeCompare(previous.version, "en", { numeric: true }) <= 0)
  throw new Error("请先提交新版本号");

const seen = new Set([version]);
const history = [];
for (const commit of git("log", "--format=%H", "--", "release.json").toString().trim().split("\n")) {
  if (!commit) break;
  const old = read(commit, "release.json");
  if (old.branch !== branch || seen.has(old.version) || !old.notes?.trim()) continue;
  history.push({ version: old.version, updatedAt: old.updatedAt || old.buildTime, notes: old.notes });
  seen.add(old.version);
}
if (history.length < 4 || previous.history?.some(entry => !seen.has(entry.version)))
  throw new Error("缺少历史更新日志，请使用完整的 Git 发布记录");
const files = {};
const paths = git("ls-tree", "-r", "--name-only", revision, "--", "sanctuary").toString().trim().split("\n");
for (const file of ["README.md", "client.js", "cordis.patch.yml", "index.js", "package.json", ...paths]) {
  files[file] = createHash("sha256").update(git("show", revision + ":" + file)).digest("hex");
}
const updatedAt = new Date().toISOString();
const manifest = { version, branch, revision, updatedAt, buildTime: updatedAt, notes, history, files };
writeFileSync(new URL("../release.json", import.meta.url), JSON.stringify(manifest, null, 2) + "\n");
