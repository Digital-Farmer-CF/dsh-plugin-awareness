import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gangkarFeed } from "../index.js";

test("Gangkar checks revisions, handles pinned posts, persists cache and limits article URLs", async t => {
  const dir = await mkdtemp(join(tmpdir(), "gangkar-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = "https://www.gangkar.org";
  const revisions = { "/blog/a": 1, "/news/b": 2 };
  let offline = false;
  const request = t.mock.method(globalThis, "fetch", async url => {
    if (offline) throw Error("offline");
    const route = url.slice(origin.length);
    if (route === "/sitemap.xml") return new Response(Object.entries(revisions).map(([path, day]) =>
      `<url><loc>${origin}${path}</loc><lastmod>2026-12-0${day}</lastmod></url>`).join(""));
    if (route === "/blog" || route === "/news") {
      const path = route === "/blog" ? "/blog/a" : "/news/b";
      const card = `<article><h3><a href="${origin}${path}">題 &amp; 文</a></h3><span class="gk-news__date">2026年12月${revisions[path]}日</span></article>`;
      return new Response(card + card);
    }
    assert.ok(revisions[route]);
    return new Response('<h1>更新</h1>"datePublished":"2026-12-03T00:00:00+08:00"<div class="gk-blog-article-body"><p>&#25991;<br>字</p><script>never()</script></div><aside>other</aside>');
  });
  const feed = gangkarFeed(dir);
  const [initial] = await Promise.all([feed.check(), feed.check()]);
  assert.equal(initial.items.length, 2);
  assert.equal(initial.items[0].title, "題 & 文");
  assert.ok(initial.items.every(i => !i.changed));
  await feed.check();
  assert.equal(request.mock.callCount(), 3);
  await assert.rejects(feed.read("/blog/../../private"));
  await assert.rejects(feed.read("/blog/unknown"));
  assert.equal(request.mock.callCount(), 3);
  revisions["/blog/a"] = 3;
  revisions["/blog/c"] = 4;
  const next = await feed.check(true);
  assert.deepEqual(next.items.filter(i => i.changed).map(i => i.path).sort(), ["/blog/a", "/blog/c"]);
  assert.equal((await feed.read("/blog/c")).text, "文\n字");
  assert.deepEqual((await feed.check(true)).items, next.items);
  offline = true;
  const cached = await gangkarFeed(dir).check(true);
  assert.equal(cached.failed, true);
  assert.deepEqual(cached.items, next.items);
  offline = false;
  assert.equal((await feed.check(true)).failed, false);
});
