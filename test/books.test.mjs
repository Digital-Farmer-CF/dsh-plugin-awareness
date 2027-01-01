import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHandler } from "../index.js";

test("reading notes refresh numbered chapters only, in numeric order", async t => {
  const root = await mkdtemp(join(tmpdir(), "awareness-books-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const handle = createHandler({ obsidianVault: root });
  async function read() {
    let data;
    await handle({ method: "GET", url: "/api/awareness-jiuba/book-chapters" },
      { setHeader() {}, end(value) { data = JSON.parse(value); } });
    return data;
  }
  assert.deepEqual(await read(), []);
  const folder = join(root, "Wiki/buddhism/禅修的美好时光");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "逐章索引.md"), "index");
  await symlink(join(folder, "逐章索引.md"), join(folder, "第01章.md"));
  await writeFile(join(folder, "第10章.md"), "十");
  assert.deepEqual(await read(), [{ title: "第10章", body: "十" }]);
  await writeFile(join(folder, "第02章.md"), "---\r\ntags: a\r\n---\r\n# 第 2 章 呼吸\r\n二\r\n返回：[[索引]]");
  assert.deepEqual(await read(), [
    { title: "第 2 章 呼吸", body: "二" },
    { title: "第10章", body: "十" },
  ]);
});

test("cover is served without a vault", async () => {
  const headers = {};
  let bytes;
  await createHandler()({ method: "GET", url: "/api/awareness-jiuba/sanctuary/meditation.jpg" }, {
    setHeader(key, value) { headers[key] = value; },
    end(value) { bytes = value; },
  });
  assert.equal(headers["Content-Type"], "image/jpeg");
  assert.equal(bytes.readUInt16BE(), 0xffd8);
});
