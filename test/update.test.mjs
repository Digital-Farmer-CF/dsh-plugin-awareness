import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyUpdate, checkUpdate, createHandler, name, syncPnpmLockfile } from "../index.js";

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

test("syncPnpmLockfile updates only the target plugin entry and .modules.yaml", async (t) => {
  const profileDir = await mkdtemp(join(tmpdir(), "awareness-lock-"));
  t.after(() => rm(profileDir, { recursive: true, force: true }));
  const nmDir = join(profileDir, "node_modules");
  const pkgName = "dsh-plugin-" + name;
  const siblingName = pkgName === "dsh-plugin-awareness" ? "dsh-plugin-awareness-dudu" : "dsh-plugin-awareness";
  const pluginPath = join(nmDir, pkgName);
  await mkdir(pluginPath, { recursive: true });

  const oldSha = "1".repeat(40);
  const siblingSha = "2".repeat(40);
  const newSha = "3".repeat(40);
  const baseUrl = "https://codeload.github.com/Digital-Farmer-CF/dsh-plugin-awareness/tar.gz/";
  const fakeTarball = Buffer.from("tarball-bytes-v1.4.8");
  const expectedIntegrity = "sha512-" + createHash("sha512").update(fakeTarball).digest("base64");

  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(String(url), baseUrl + newSha);
    return new Response(fakeTarball);
  });

  const lockfile = `lockfileVersion: '9.0'

importers:
  .:
    dependencies:
      ${pkgName}:
        specifier: github:Digital-Farmer-CF/dsh-plugin-awareness
        version: ${baseUrl}${oldSha}
      ${siblingName}:
        specifier: github:Digital-Farmer-CF/dsh-plugin-awareness#dudu
        version: ${baseUrl}${siblingSha}

packages:
  ${pkgName}@${baseUrl}${oldSha}:
    resolution: {gitHosted: true, integrity: sha512-OLDHASH==, tarball: ${baseUrl}${oldSha}}
    version: 1.4.0

  ${siblingName}@${baseUrl}${siblingSha}:
    resolution: {gitHosted: true, integrity: sha512-SIBLINGHASH==, tarball: ${baseUrl}${siblingSha}}
    version: 1.4.7

snapshots:
  ${pkgName}@${baseUrl}${oldSha}: {}
  ${siblingName}@${baseUrl}${siblingSha}: {}
`;
  await writeFile(join(profileDir, "pnpm-lock.yaml"), lockfile);
  await writeFile(
    join(nmDir, ".modules.yaml"),
    `hoistedLocations:\n  "${pkgName}@${baseUrl}${oldSha}":\n    - node_modules/${pkgName}\n  "${siblingName}@${baseUrl}${siblingSha}":\n    - node_modules/${siblingName}\n`,
  );

  assert.equal(await syncPnpmLockfile(pluginPath, pkgName, newSha, "1.4.8"), true);
  const updatedLock = await readFile(join(profileDir, "pnpm-lock.yaml"), "utf8");
  assert.ok(!updatedLock.includes(oldSha));
  assert.ok(updatedLock.includes(newSha));
  assert.ok(updatedLock.includes(expectedIntegrity));
  assert.ok(updatedLock.includes("version: 1.4.8"));
  assert.ok(updatedLock.includes(siblingSha));
  assert.ok(updatedLock.includes("sha512-SIBLINGHASH=="));

  const updatedMod = await readFile(join(nmDir, ".modules.yaml"), "utf8");
  assert.ok(updatedMod.includes(`${pkgName}@${baseUrl}${newSha}`));
  assert.ok(updatedMod.includes(`${siblingName}@${baseUrl}${siblingSha}`));
});

test("cross-version installs retain all notes, while the regular list stays at five", async (t) => {
  const history = [2, 5, 7, 4, 3, 6, 8, 9].map(n => ({ version: "1.4." + n, notes: "note " + n }));
  const { dir } = await fixture(t, { manifest: { notes: "latest", history } });
  await writeFile(join(dir, "release.json"), JSON.stringify({ branch, version: "1.4.3" }));
  const result = await applyUpdate(dir);
  assert.equal(result.previousVersion, "1.4.3");
  assert.equal(result.releases.length, 5);
  assert.deepEqual(result.history.map(entry => entry.version),
    [10, 9, 8, 7, 6, 5, 4, 3, 2].map(n => "1.4." + n));
  assert.deepEqual(JSON.parse(await readFile(join(dir, "release.json"))).history, history);
});

test("progress counts only verified files, including retries, and clears on success and failure", async (t) => {
  const { dir } = await fixture(t);
  const handle = createHandler();
  async function progress() {
    let result;
    await handle({ method: "GET", url: "/api/" + name + "/update-progress" },
      { setHeader() {}, end(data) { result = JSON.parse(data); } });
    return result;
  }
  const originalFetch = globalThis.fetch;
  const observations = [];
  let fail = true;
  t.mock.method(globalThis, "fetch", async url => {
    observations.push(await progress());
    if (fail && url.endsWith("/client.js")) return new Response("invalid");
    return originalFetch(url);
  });
  await assert.rejects(applyUpdate(dir), /校验/);
  assert.equal((await progress()).stage, "idle");
  observations.length = 0;
  fail = false;
  await applyUpdate(dir);
  assert.equal(observations[0].stage, "prepare");
  assert.deepEqual(observations.filter(p => p.stage === "download"),
    [0, 1, 1, 2].map(completed => ({ stage: "download", completed, total: 3 })));
  assert.equal((await progress()).stage, "idle");
});

test("restart is opt-in and a cross-site request cannot trigger it", async () => {
  let calls = 0;
  const handler = createHandler({}, () => { calls++; return true; });
  for (const [method, action, site] of [
    ["GET", "restart", "same-origin"], ["POST", "update", "same-origin"],
    ["POST", "restart", "cross-site"], ["POST", "restart", "same-site"],
  ]) {
    const res = { setHeader() {}, end() {} };
    await handler({ method, url: "/api/" + name + "/restart",
      headers: { "content-type": "application/json", "x-cf-action": action, "sec-fetch-site": site } }, res);
    assert.equal(res.statusCode, 404);
  }
  assert.equal(calls, 0);
});

test("a requested plugin restart clears the reminder across handler replacements", async t => {
  // Use a disposable plugin root and the old host's zero-argument reload callback.
  assert.equal(process.release.name, "node");
  const { copyFile, utimes } = await import("node:fs/promises");
  const { pathToFileURL } = await import("node:url");
  const dir = await mkdtemp(join(import.meta.dirname, "restart-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await copyFile(new URL("../index.js", import.meta.url), join(dir, "index.js"));
  const manifest = join(dir, "release.json");
  await writeFile(manifest, "{}");
  await utimes(manifest, 1, 1);
  let handle, calls = 0;
  async function reload() {
    const mod = await import(pathToFileURL(join(dir, "index.js")).href + "?id=" + calls++);
    handle = mod.createHandler({}, reload);
    return true;
  }
  await reload();
  const restart = async () => {
    const res = { statusCode: 200, setHeader() {}, end() {} };
    await handle({ method: "POST", url: "/api/" + name + "/restart",
      headers: { "content-type": "application/json", "x-cf-action": "restart", "sec-fetch-site": "same-origin" } }, res);
    return res.statusCode;
  };
  assert.equal(await restart(), 409);
  await writeFile(manifest, '{"version":"1.4.12"}');
  assert.equal(await restart(), 200);
  assert.equal(await restart(), 409);
  assert.equal(calls, 2);
});
