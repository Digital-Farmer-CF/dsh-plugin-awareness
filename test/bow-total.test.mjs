import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { store } from "../index.js";

test("local mode: set total on fresh store, water afterward, reduce below today, and reset to 0", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "aw-bow-local-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = store("", dir);
  const initial = await db.state();
  const date = initial.date;
  assert.equal(initial.total, 0);
  assert.equal(initial.current, 0);

  // Set custom starting total to 30000
  await db.water({ kind: "setBowTotal", amount: 30000, expected: 0, date });
  const afterSet = await db.state();
  assert.equal(afterSet.total, 30000);
  assert.equal(afterSet.current, 0);
  assert.deepEqual(afterSet.dailyCounts, {});
  assert.deepEqual(afterSet.history, [[date, 30000]]);

  // Water +108 on top of custom total
  await db.water({ kind: "bow", amount: 108, expected: 0, date });
  const afterWater = await db.state();
  assert.equal(afterWater.total, 30108);
  assert.equal(afterWater.current, 108);
  assert.deepEqual(afterWater.dailyCounts, { [date]: 108 });
  assert.deepEqual(afterWater.history, [[date, 30108]]);

  // Reduce total below today's count (e.g. fixing a typo)
  await db.water({ kind: "setBowTotal", amount: 50, expected: 30108, date });
  const afterReduce = await db.state();
  assert.equal(afterReduce.total, 50);
  assert.equal(afterReduce.current, 50);
  assert.deepEqual(afterReduce.history, [[date, 50]]);

  // Stale expected total is rejected
  await assert.rejects(
    db.water({ kind: "setBowTotal", amount: 80, expected: 999, date }),
    /累计次数已变化/,
  );

  // Invalid amounts are rejected
  for (const bad of [-1, 1.5, 1000000000, "100"]) {
    await assert.rejects(
      db.water({ kind: "setBowTotal", amount: bad, expected: 50, date }),
      /整数/,
    );
  }

  // Reset to 0 clears total, current, and history cleanly
  await db.water({ kind: "setBowTotal", amount: 0, expected: 50, date });
  const afterReset = await db.state();
  assert.equal(afterReset.total, 0);
  assert.equal(afterReset.current, 0);
  assert.deepEqual(afterReset.history, []);
});

test("obsidian mode: set total adjusts offset without modifying markdown notes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "aw-bow-obs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const vault = join(root, "vault");
  const dir = join(root, "data");
  const folder = join(vault, "Wiki/buddhism/大礼拜/每日记录");
  await mkdir(folder, { recursive: true });

  const db = store(vault, dir);
  const { date } = await db.state();
  const notePath = join(folder, "2026-12-20.md");
  const noteContent = "---\n记录日期: 2026-12-20\n完成次数: 1000\n---\n";
  await writeFile(notePath, noteContent);

  assert.equal((await db.state()).total, 1000);

  // Adjust total to 2500
  await db.water({ kind: "setBowTotal", amount: 2500, expected: 1000, date });
  const afterUp = await db.state();
  assert.equal(afterUp.total, 2500);
  assert.equal(afterUp.history.at(-1)[1], 2500);
  assert.equal(await readFile(notePath, "utf8"), noteContent);

  // Water +108 today
  await db.water({ kind: "bow", amount: 108, expected: 0, date });
  const afterWater = await db.state();
  assert.equal(afterWater.total, 2608);
  assert.equal(afterWater.current, 108);
  assert.equal(afterWater.history.at(-1)[1], 2608);

  // Reset to 0 without touching markdown notes
  await db.water({ kind: "setBowTotal", amount: 0, expected: 2608, date });
  const afterZero = await db.state();
  assert.equal(afterZero.total, 0);
  assert.deepEqual(afterZero.history, []);
  assert.equal(await readFile(notePath, "utf8"), noteContent);
});
