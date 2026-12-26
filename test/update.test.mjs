import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyUpdate, checkUpdate, name } from "../index.js";

const branch = name === "awareness" ? "main" : name.slice("awareness-".length);
const commit = "a".repeat(40);
const revision = "b".repeat(40);
const version = "1.4.10";
const payload = {
  "index.js": "new backend",
  "client.js": "new client",
  "package.json": JSON.stringify({ name: "dsh-plugin-" + name, version }),
};
const files = Object.fromEntries(Object.entries(payload).map(([key, data]) =>
  [key, createHash("sha256").update(data).digest("hex")]));

async function fixture(t, { api = true, stale = false, manifest = {} } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "awareness-update-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "release.json"), JSON.stringify({ version: "1.4.9", branch }));
  await writeFile(join(dir, "client.js"), "preview client");
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const { hostname, pathname } = new URL(url);
    urls.push(pathname);
    if (hostname === "api.github.com") return new Response(commit, { status: api ? 200 : 403 });
    const file = pathname.split("/").pop();
    if (file === "release.json")
      return Response.json({ version, branch, revision, files, ...manifest });
    if (file === "client.js" && (stale || hostname === "raw.githubusercontent.com"))
      return new Response("stale client");
    return new Response(payload[file]);
  });
  return { dir, urls };
}

test("a local preview with the same version does not trigger an install", async (t) => {
  const { dir } = await fixture(t, { manifest: { version: "1.4.9" } });
  assert.equal((await checkUpdate(dir)).hasUpdate, false);
  assert.equal((await applyUpdate(dir)).alreadyLatest, true);
  assert.equal(await readFile(join(dir, "client.js"), "utf8"), "preview client");
});

for (const api of [true, false]) {
  test("retry stale files using a fixed commit, API available: " + api, async (t) => {
    const { dir, urls } = await fixture(t, { api });
    assert.equal((await applyUpdate(dir)).version, version);
    const downloads = urls.filter((p) => /\/(index.js|client.js|package.json)$/.test(p));
    assert.equal(downloads.length, 4);
    assert(downloads.every((p) => p.includes(api ? commit : revision)));
    assert.equal(await readFile(join(dir, "client.js"), "utf8"), payload["client.js"]);
    assert.equal((await checkUpdate(dir)).hasUpdate, false);
  });
}

for (const [label, options, error] of [
  ["downgrade", { manifest: { version: "1.4.8" } }, /降级/],
  ["wrong branch", { manifest: { branch: "wrong" } }, /分支/],
  ["missing revision", { api: false, manifest: { revision: null } }, /确认更新版本/],
  ["both sources stale", { stale: true }, /校验/],
]) {
  test("leave installed files intact on " + label, async (t) => {
    const { dir } = await fixture(t, options);
    await assert.rejects(applyUpdate(dir), error);
    assert.deepEqual((await readdir(dir)).sort(), ["client.js", "release.json"]);
    assert.equal(await readFile(join(dir, "client.js"), "utf8"), "preview client");
    assert.equal(JSON.parse(await readFile(join(dir, "release.json"), "utf8")).version, "1.4.9");
  });
}

test("show the five newest distinct notes before and after updating", async (t) => {
  const history = [7, 9, 8, 6, 5].map(n => ({ version: "1.4." + n, notes: "note " + n }));
  const { dir } = await fixture(t, {
    manifest: { notes: "latest", history: [null, ...history, history[0]] },
  });
  const expected = ["1.4.10", "1.4.9", "1.4.8", "1.4.7", "1.4.6"];
  for (const info of [await checkUpdate(dir), await applyUpdate(dir), await checkUpdate(dir)]) {
    assert.deepEqual(info.releases.map(item => item.version), expected);
    assert.equal(info.releases[0].notes, "latest");
  }
});

test("fill missing history from the installed manifest without repeating versions", async (t) => {
  const { dir } = await fixture(t, { manifest: { notes: "new" } });
  await writeFile(join(dir, "release.json"), JSON.stringify({
    version: "1.4.9", branch, notes: "installed", history: [
      { version: "1.4.8", notes: "older", buildTime: "2026-12-26T01:00:00Z" },
      { version: "1.4.7", notes: " " },
    ],
  }));
  const { releases } = await checkUpdate(dir);
  assert.deepEqual(releases.map(item => item.notes), ["new", "installed", "older"]);
  assert.equal(releases[2].updatedAt, "2026-12-26T01:00:00Z");
});
