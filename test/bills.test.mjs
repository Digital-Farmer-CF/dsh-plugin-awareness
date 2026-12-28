import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { store } from "../index.js";

const subscriptions = [
  { id: "music", day: 31, name: "Music", amount: "10", currency: "$" },
  { id: "mail", day: 31, name: "Mail" },
];

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "awareness-bills-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "bills.json");
  await writeFile(file, JSON.stringify(subscriptions));
  const db = store("", dir);
  const mark = (id, month, paid = true) => db.saveBills(undefined, { id, month, paid });
  return { db, dir, file, mark };
}

test("existing subscriptions on the same day have independent monthly marks, including across years", async t => {
  const { dir, mark } = await fixture(t);
  await Promise.all([mark("music", "2026-12"), mark("mail", "2026-12"), mark("music", "2027-01")]);
  await mark("music", "2027-01");
  await mark("music", "2026-12", false);
  const { bills } = await store("", dir).state();
  assert.deepEqual(bills.map(b => b.paidMonths), [["2027-01"], ["2026-12"]]);
  assert.equal(bills[0].amount, "10");
  assert.equal(bills[0].day, 31);
});

test("edits preserve marks, deleting and re-adding a subscription starts fresh", async t => {
  const { db, mark } = await fixture(t);
  await mark("mail", "2028-02");
  const edited = await db.saveBills([{ ...subscriptions[1], name: "Inbox", day: 15, paidMonths: [] }]);
  assert.deepEqual(edited[0].paidMonths, ["2028-02"]);
  await db.saveBills([]);
  await assert.rejects(mark("mail", "2028-02"), /账单/);
  const fresh = await db.saveBills(subscriptions);
  assert.deepEqual(fresh[1].paidMonths, []);
});

test("reject invalid payments and ambiguous IDs without modifying bills", async t => {
  const { db, file, mark } = await fixture(t);
  const before = await readFile(file, "utf8");
  for (const month of ["2027-13", "2027-00", "2027-1", null, ["2027-01"]])
    await assert.rejects(mark("music", month), /账单/);
  await assert.rejects(mark("mail", "2027-01", "false"), /账单/);
  await assert.rejects(db.saveBills([subscriptions[0], subscriptions[0]]), /账单/);
  assert.equal(await readFile(file, "utf8"), before);
});

test("first payment migrates browser-only bills and later payments ignore stale list snapshots", async t => {
  const { db, file } = await fixture(t);
  await rm(file);
  const first = await db.saveBills(subscriptions, { id: "mail", month: "2026-12", paid: true });
  assert.deepEqual(first[1].paidMonths, ["2026-12"]);
  const next = await db.saveBills([], { id: "music", month: "2026-12", paid: true });
  assert.deepEqual(next.map(b => b.paidMonths), [["2026-12"], ["2026-12"]]);
});
