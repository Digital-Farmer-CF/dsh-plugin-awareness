import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cycleCalendar, store } from "../index.js";

const input = { length: 28, duration: 5, predict: true,
  records: [{ start: "2024-02-25", end: "2024-02-29" }] };

test("recorded dates and four phases across leap day", () => {
  const result = cycleCalendar(input, "2024-03-17");
  assert.equal(result.next, "2024-03-24");
  assert.deepEqual(result.spans.map(s => [s.phase,s.from,s.to]), [
    ["period","2024-02-25","2024-02-29"],
    ["follicular","2024-03-01","2024-03-07"],
    ["ovulation","2024-03-08","2024-03-14"],
    ["luteal","2024-03-15","2024-03-23"],
    ["expected","2024-03-24","2024-03-28"],
  ]);
});

test("no repeated or assumed periods when a record is missing", () => {
  const r = cycleCalendar({ ...input, records: [{ start: "2024-12-30" }] }, "2025-02-01");
  assert.equal(r.next, "2025-01-27");
  assert.equal(r.spans[0].to,"2024-12-30");
  assert.equal(r.spans[1].phase,"expected");
  assert.equal(r.spans[1].to,"2025-01-03");
  assert.equal(r.spans.at(-1).to,"2025-01-26");
  assert.equal(cycleCalendar({ ...input, predict:false }).spans.length, 1);
});

test("new records override estimates and gaps do not invent cycles", () => {
  const result = cycleCalendar({ ...input, records: [
    {start:"2024-06-21"}, {start:"2024-05-25"}, ...input.records,
  ] }, "2024-06-22");
  assert.equal(result.spans[1].from,"2024-05-25");
  assert.equal(result.spans.find(s => s.phase === "luteal").to,"2024-06-20");
  assert.equal(result.next,"2024-07-19");
  for (let i=1; i<result.spans.length; i++) assert(result.spans[i-1].to < result.spans[i].from);
});

test("reject invalid dates, overlaps, impossible lengths, future and inverted periods", () => {
  for (const patch of [
    {length:0}, {duration:29}, {duration:0}, {length:28.5},
    {records:[{start:"2024-02-30"}]}, {records:[{start:"2024-03-01"}]},
    {records:[{start:"2024-02-26",end:"2024-02-25"}]},
    {records:[...input.records, {start:"2024-02-29"}]},
  ]) assert.throws(() => cycleCalendar({...input,...patch}, "2024-02-29"));
});

test("private storage, stale edits, reload, delete and isolation from regular counts", async t => {
  const dir = await mkdtemp(join(tmpdir(), "aw-cycle-"));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const db = store("", dir);
  assert.equal((await db.readCycle()).records.length, 0);
  const saved = await db.saveCycle({...input, revision:null});
  assert.deepEqual(await store("",dir).readCycle(), saved);
  assert.equal((await stat(join(dir,"cycle.json"))).mode & 0o777,0o600);
  assert(!JSON.stringify(await db.state()).includes(input.records[0].start));
  await assert.rejects(db.saveCycle({...input,revision:null}),/变化/);
  await db.saveCycle({...saved,records:[]});
  assert(!(await readFile(join(dir,"cycle.json"),"utf8")).includes(input.records[0].start));
});
