import {
  access,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import lunar from "lunar-javascript";

export const name = "awareness-jiuba";
export const inject = ["webServer"];

const pluginDir = resolve(fileURLToPath(new URL(".", import.meta.url)));
const sanctuaryDir = resolve(pluginDir, "sanctuary");
const UPDATE_REPO = "Digital-Farmer-CF/dsh-plugin-awareness";
const UPDATE_BRANCH = "jiuba";
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
};

const defaultHome = () =>
  join(process.env.DSH_HOME || join(homedir(), ".dsh"), "awareness-jiuba");
const today = () => new Date(Date.now() + 28800000).toISOString().slice(0, 10);

class Conflict extends Error {}

export function parse(text) {
  const yaml =
    text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1] || "";
  const date = yaml.match(
    /^记录日期:[ \t]*["']?(\d{4}-\d\d-\d\d)["']?[ \t]*$/m,
  )?.[1];
  const count = Number(yaml.match(/^完成次数:[ \t]*(\d+)[ \t]*$/m)?.[1]);
  if (
    date &&
    Number.isSafeInteger(count) &&
    !isNaN(Date.parse(date)) &&
    new Date(date).toISOString().startsWith(date)
  )
    return { date, count };
}

let cachedCalendar;
export function calendar(date) {
  if (cachedCalendar?.date === date) return cachedCalendar;
  const solar = { "1-1": "元旦", "5-1": "劳动节", "10-1": "国庆节" };
  const lunarDays = {
    "1-1": "春节",
    "1-15": "元宵节",
    "5-5": "端午节",
    "7-7": "七夕",
    "8-15": "中秋节",
    "9-9": "重阳节",
    "12-8": "腊八节",
  };
  const events = [];
  let lunarDate;
  for (let i = 0; i < 370 && events.length < 5; i++) {
    const d = new Date(Date.parse(date) + i * 86400000);
    const m = d.getUTCMonth() + 1;
    const day = d.getUTCDate();
    const l = lunar.Solar.fromYmd(d.getUTCFullYear(), m, day).getLunar();
    if (!i) lunarDate = l.getMonthInChinese() + "月" + l.getDayInChinese();
    const evName =
      solar[m + "-" + day] || lunarDays[l.getMonth() + "-" + l.getDay()];
    if (evName) events.push({ name: evName, n: i, date: d.toISOString().slice(0, 10) });
  }
  return (cachedCalendar = { date, lunarDate, events });
}

async function optional(path) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return null;
  }
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function save(path, before, after) {
  if (before === null)
    return writeFile(path, after, { flag: "wx", mode: 0o600 });
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    const meta = await lstat(path);
    if (!meta.isFile()) throw new Conflict("记录不是普通文件");
    await writeFile(tmp, after, { flag: "wx", mode: meta.mode & 0o777 });
    if ((await optional(path)) !== before)
      throw new Conflict("记录已变化，请刷新后重试");
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

const defaults = {
  tower: [2, 91],
  toys: [18, 98],
  pot: [50, 46],
  lamp: [82, 78],
  books: [100, 68],
  bed: [99, 100],
};

function readLayout(raw) {
  if (raw === null) return { ...defaults };
  const { layout } = JSON.parse(raw);
  if (!layout || typeof layout !== "object" || Array.isArray(layout))
    throw new Conflict("请核对小屋布局");
  return layout;
}

function readLocalBows(raw) {
  if (raw === null) return {};
  const obj = JSON.parse(raw);
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  return obj;
}

function readLocalConfig(raw) {
  if (raw === null) return {};
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

const billMonth = /^\d{4}-(0[1-9]|1[0-2])$/;
function normalizeServerBills(rawList) {
  if (!Array.isArray(rawList)) return null;
  const out = [];
  for (let i = 0; i < Math.min(rawList.length, 100); i++) {
    const x = rawList[i];
    if (!x || typeof x !== "object" || typeof x.name !== "string") continue;
    const name = x.name.trim().slice(0, 40);
    if (!name) continue;
    out.push({
      id: typeof x.id === "string" && x.id.trim() ? x.id.trim().slice(0, 64) : "b-" + i,
      name,
      paidMonths: Array.isArray(x.paidMonths)
        ? x.paidMonths.filter(m => typeof m === "string" && billMonth.test(m)) : [],
      day: Math.min(31, Math.max(1, Math.floor(Number(x.day) || 1))),
      amount:
        x.amount === "" || x.amount === null || x.amount === undefined
          ? ""
          : String(x.amount).slice(0, 24),
      currency: x.currency === "$" ? "$" : "¥",
      icon: typeof x.icon === "string" && x.icon.trim() ? x.icon.trim().slice(0, 24) : "other",
    });
  }
  return out;
}

function readLocalBills(raw) {
  if (raw === null) return null;
  try {
    return normalizeServerBills(JSON.parse(raw));
  } catch {
    return null;
  }
}

const dayMs = 86400000;
function cycleDate(value) {
  const ms = Date.parse(value + "T00:00:00Z");
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value)
    throw new Conflict("请填写有效日期");
  return ms / dayMs;
}
const isoDay = day => new Date(day * dayMs).toISOString().slice(0, 10);

export function cycleCalendar(input, date = today()) {
  const { records, length, duration, predict } = input || {};
  if (!Array.isArray(records) || records.length > 1000 || typeof predict !== "boolean")
    throw new Conflict("经期记录格式有误");
  if (!Number.isInteger(length) || length < 17 || length > 90 ||
      !Number.isInteger(duration) || duration < 1 || duration >= length)
    throw new Conflict("周期请填 17–90 天，经期天数应小于周期。也可以选择只记录。");
  const now = cycleDate(date);
  const periods = records.map(row => {
    const start = cycleDate(row?.start);
    const end = row.end == null ? start : cycleDate(row.end);
    if (end < start || end > now) throw new Conflict("请检查起止顺序，只能记录今天或更早的日期");
    return { start, end, closed: row.end != null };
  }).sort((a, b) => a.start - b.start);
  const spans = [];
  function span(phase, from, to) {
    if (from <= to) spans.push({ phase, from: isoDay(from), to: isoDay(to) });
  }
  let next = null;
  periods.forEach(({ start, end, closed }, i) => {
    const following = periods[i + 1]?.start;
    if (following != null && following <= end) throw new Conflict("经期日期重叠，请修改已有记录");
    span("period", start, end);
    if (!predict) return;
    // Anchor on recorded starts. Never invent intervening cycles across a gap.
    const due = following ?? start + length;
    const last = closed ? end : Math.min(start + duration - 1, due - 1);
    span("expected", end + 1, last);
    if (following != null && Math.abs(due - start - length) > 7) return;
    // NHS: ovulation often falls 10–16 days before the next period.
    // Bleeding takes visual precedence over the overlapping follicular phase.
    span("follicular", last + 1, due - 17);
    span("ovulation", Math.max(last + 1, due - 16), due - 10);
    span("luteal", Math.max(last + 1, due - 9), due - 1);
    if (following == null && due > last) {
      next = isoDay(due);
      if (due >= now) span("expected", due, due + duration - 1);
    }
  });
  return {
    length, duration, predict, spans, next,
    records: periods.map(p => ({ start: isoDay(p.start), end: p.closed ? isoDay(p.end) : null })),
  };
}

/**
 * Storage engine:
 * - Zero external requirements by default: stores bowing counts in `<dir>/bows.json`.
 * - Optional Obsidian mode: if `vault` is set (via `PRACTICE_GARDEN_VAULT` env var, plugin config,
 *   or local `<dir>/config.json` -> `obsidianVault`) AND `<vault>/Wiki/buddhism/大礼拜/每日记录` exists,
 *   reads & writes Obsidian markdown records seamlessly.
 */
export function store(vault, dir) {
  const cache = new Map();
  const room = join(dir, "cottage.json");
  const reading = join(dir, "reading.json");
  const bowsFile = join(dir, "bows.json");
  const billsFile = join(dir, "bills.json");
  const configFile = join(dir, "config.json");

  async function vaultRoot() {
    let activeVault = typeof vault === "string" ? vault.trim() : "";
    if (!activeVault) {
      const cfg = readLocalConfig(await optional(configFile));
      if (typeof cfg.obsidianVault === "string" && cfg.obsidianVault.trim()) {
        activeVault = cfg.obsidianVault.trim();
      }
    }
    return activeVault;
  }

  async function bookChapters() {
    const root = await vaultRoot();
    if (!root) return [];
    const folder = join(root, "Wiki/buddhism/禅修的美好时光");
    const entries = await readdir(folder, { withFileTypes: true }).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const chapters = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name, "zh", { numeric: true }))) {
      if (!entry.isFile() || !/^第\s*\d+\s*章.*\.md$/i.test(entry.name)) continue;
      const text = (await readFile(join(folder, entry.name), "utf8"))
        .replace(/^\uFEFF?---\r?\n[\s\S]*?\n---\s*/, "")
        .replace(/^返回[：:]\s*\[\[.*/gm, "").trim();
      const heading = text.match(/^# +(.+)/);
      chapters.push({
        title: heading ? heading[1].trim() : entry.name.slice(0, -3),
        body: text.slice(heading?.[0].length ?? 0).trim(),
      });
    }
    return chapters;
  }

  async function resolveObsidian() {
    const activeVault = await vaultRoot();
    if (!activeVault) return null;
    const base = join(activeVault, "Wiki/buddhism/大礼拜");
    const folder = join(base, "每日记录");
    return (await exists(folder)) ? { base, folder } : null;
  }

  async function scanLocal(date) {
    const map = readLocalBows(await optional(bowsFile));
    let total = 0;
    const daily = new Map();
    for (const [k, v] of Object.entries(map)) {
      const n = Number(v);
      if (Number.isSafeInteger(n) && n > 0) {
        total += n;
        daily.set(k, n);
      }
    }
    return { total, invalid: 0, current: daily.get(date) || 0, matches: [], daily };
  }

  async function scanObsidian(folder, date) {
    let total = 0;
    let invalid = 0;
    let current = 0;
    const matches = [];
    const daily = new Map();
    for (const f of await readdir(folder, { withFileTypes: true })) {
      if (!f.isFile() || !f.name.endsWith(".md")) continue;
      const path = join(folder, f.name);
      const info = await lstat(path);
      const key = [info.ino, info.size, info.ctimeMs].join("/");
      if (cache.get(path)?.key !== key)
        cache.set(path, { key, row: parse(await readFile(path, "utf8")) });
      const row = cache.get(path).row;
      if (!row) {
        invalid++;
        continue;
      }
      total += row.count;
      if (row.count) daily.set(row.date, (daily.get(row.date) || 0) + row.count);
      if (row.date === date) {
        matches.push(path);
        current += row.count;
      }
    }
    return { total, invalid, current, matches, daily };
  }

  async function state() {
    const date = today();
    const obs = await resolveObsidian();
    const { total: rawTotal, invalid, current, daily } = obs
      ? await scanObsidian(obs.folder, date)
      : await scanLocal(date);
    const cfg = readLocalConfig(await optional(configFile));
    const bowOffset = Number.isSafeInteger(cfg.bowOffset) ? cfg.bowOffset : 0;
    const total = Math.max(0, rawTotal + bowOffset);
    let sum = 0;
    const rawHistory = [...daily.keys()]
      .sort()
      .map((day) => [day, (sum += daily.get(day))]);
    let history;
    if (bowOffset === 0) {
      history = rawHistory;
    } else if (total === 0) {
      history = [];
    } else if (rawHistory.length === 0) {
      history = [[date, total]];
    } else {
      history = rawHistory
        .map(([day, val]) => [day, Math.max(0, val + bowOffset)])
        .filter(([, val]) => val > 0);
      if (!history.length) history = [[date, total]];
    }
    const days = new Set(JSON.parse((await optional(reading)) ?? "[]"));
    const readDays = [...days].sort();
    let layout;
    try {
      layout = readLayout(await optional(room));
    } catch {
      layout = null;
    }
    const bills = readLocalBills(await optional(billsFile));
    return {
      ...calendar(date),
      layout,
      defaults,
      history,
      dailyCounts: Object.fromEntries(daily),
      readDays,
      total,
      current,
      invalid,
      read: days.has(date),
      reading: days.size,
      bills,
      storageMode: obs ? "obsidian" : "local",
    };
  }

  let pending = Promise.resolve();
  // Keep intimate records out of counts, Obsidian and shared pet settings.
  const cycleFile = join(dir, "cycle.json");
  async function readCycle() {
    const raw = await optional(cycleFile);
    const data = raw ? JSON.parse(raw) : { records: [], length: 28, duration: 5, predict: true };
    return { ...cycleCalendar(data), revision: data.revision || null };
  }
  function saveCycle(body) {
    const task = pending.then(async () => {
      const before = await optional(cycleFile);
      if (body?.revision !== (before ? JSON.parse(before).revision : null))
        throw new Conflict("记录已变化，请重新打开经期日历");
      const calendar = cycleCalendar(body);
      const { length, duration, predict, records } = calendar;
      const revision = randomUUID();
      await mkdir(dir, { recursive: true });
      await save(cycleFile, before, JSON.stringify({ length, duration, predict, records, revision }));
      return { ...calendar, revision };
    });
    pending = task.catch(() => {});
    return task;
  }

  function saveBills(rawList, payment) {
    const task = pending.then(async () => {
      const before = await optional(billsFile);
      const saved = readLocalBills(before);
      if (before !== null && !saved) throw new Conflict("账单格式有误");
      // A payment changes just one occurrence. Never replace other months from a stale client.
      const marking = payment !== undefined;
      let list = saved;
      if (!marking || !list) {
        list = normalizeServerBills(rawList);
        if (!list || list.length !== rawList.length) throw new Conflict("账单格式有误");
      }
      if (new Set(list.map(b => b.id)).size !== list.length) throw new Conflict("账单格式有误");
      if (marking) {
        const bill = list.find(b => b.id === payment?.id);
        if (!bill || typeof payment.paid !== "boolean" ||
            typeof payment.month !== "string" || !billMonth.test(payment.month))
          throw new Conflict("账单格式有误");
        const months = new Set(bill.paidMonths);
        if (payment.paid) months.add(payment.month);
        else months.delete(payment.month);
        bill.paidMonths = [...months].sort();
      } else if (saved) {
        const history = new Map(saved.map(b => [b.id, b.paidMonths]));
        for (const bill of list) bill.paidMonths = history.get(bill.id) || [];
      }
      await mkdir(dir, { recursive: true });
      await save(billsFile, before, JSON.stringify(list, null, 2));
      return list;
    });
    pending = task.catch(() => {});
    return task;
  }

  function water(body) {
    const task = pending.then(async () => {
      const date = today();
      if (body.date !== date) throw new Conflict("日期已变，请刷新");
      if (body.kind === "place") {
        const { id, position } = body;
        if (typeof id !== "string" || !Object.hasOwn(defaults, id))
          throw new Conflict("找不到这件家具");
        const before = await optional(room);
        const layout = readLayout(before);
        if (position === null) delete layout[id];
        else {
          if (
            !Array.isArray(position) ||
            position.length !== 2 ||
            !position.every((n) => Number.isFinite(n) && n >= 0 && n <= 100)
          )
            throw new Conflict("请把家具放在屋内");
          layout[id] = position;
        }
        await mkdir(dir, { recursive: true });
        await save(room, before, JSON.stringify({ layout }));
        return;
      }
      if (body.kind === "read") {
        await mkdir(dir, { recursive: true });
        const before = await optional(reading);
        const days = new Set(JSON.parse(before ?? "[]"));
        if (!days.has(date))
          await save(reading, before, JSON.stringify([...days, date]));
        return;
      }
      if (body.kind === "setBowTotal") {
        const target = body.amount;
        if (!Number.isSafeInteger(target) || target < 0 || target > 999999999)
          throw new Conflict("请输入 0 到 999,999,999 之间的整数");
        await mkdir(dir, { recursive: true });
        const obs = await resolveObsidian();
        const cfgBefore = await optional(configFile);
        const cfg = readLocalConfig(cfgBefore);
        const oldOffset = Number.isSafeInteger(cfg.bowOffset) ? cfg.bowOffset : 0;
        const scan = obs
          ? await scanObsidian(obs.folder, date)
          : await scanLocal(date);
        const currentTotal = Math.max(0, scan.total + oldOffset);
        if (body.expected !== undefined && body.expected !== currentTotal)
          throw new Conflict("累计次数已变化，请刷新核对");

        let rawTotal = scan.total;
        if (!obs) {
          const bowsBefore = await optional(bowsFile);
          const map = readLocalBows(bowsBefore);
          const todayCount = Number(map[date]) || 0;
          if (target === 0 && Object.keys(map).length > 0) {
            await save(bowsFile, bowsBefore, "{}");
            rawTotal = 0;
          } else if (target < todayCount) {
            map[date] = target;
            await save(bowsFile, bowsBefore, JSON.stringify(map, null, 2));
            rawTotal = rawTotal - todayCount + target;
          }
        }

        const nextOffset = target - rawTotal;
        if (nextOffset === 0) {
          if (Object.hasOwn(cfg, "bowOffset")) {
            delete cfg.bowOffset;
            await save(configFile, cfgBefore, JSON.stringify(cfg, null, 2));
          }
        } else {
          cfg.bowOffset = nextOffset;
          await save(configFile, cfgBefore, JSON.stringify(cfg, null, 2));
        }
        return;
      }
      const amount = body.amount;
      if (body.kind !== "bow" || !Number.isSafeInteger(amount) || amount <= 0)
        throw new Conflict("请输入正整数");

      const obs = await resolveObsidian();
      if (!obs) {
        await mkdir(dir, { recursive: true });
        const before = await optional(bowsFile);
        const map = readLocalBows(before);
        const current = Number(map[date]) || 0;
        if (body.expected !== current || !Number.isSafeInteger(current + amount))
          throw new Conflict("次数已变化或过大，请刷新核对");
        map[date] = current + amount;
        await save(bowsFile, before, JSON.stringify(map, null, 2));
        return;
      }

      const { current, matches } = await scanObsidian(obs.folder, date);
      if (matches.length > 1)
        throw new Conflict("今天有多份记录，请先在 Obsidian 核对");
      if (body.expected !== current || !Number.isSafeInteger(current + amount))
        throw new Conflict("次数已变化或过大，请刷新核对");
      const path = matches[0] || join(obs.folder, date + ".md");
      const before = await optional(path);
      if ((before === null) !== !matches.length)
        throw new Conflict("当天文件已变化，请核对原笔记");
      const templatePath = join(obs.base, "每日记录模板.md");
      const fallbackTemplate = `---\n记录日期: ${date}\n完成次数: 0\n---\n`;
      const rawTemplate = (await optional(templatePath)) ?? fallbackTemplate;
      const text = before ?? rawTemplate.replaceAll("{{日期}}", date);
      const row = parse(text);
      if (
        row?.date !== date ||
        row.count !== current ||
        text.match(/^完成次数:/gm)?.length !== 1
      )
        throw new Conflict("请核对当日记录或模板格式");
      await save(
        path,
        before,
        text.replace(
          /^(完成次数:[ \t]*)\d+/m,
          (_, prefix) => prefix + (current + amount),
        ),
      );
    });
    pending = task.catch(() => {});
    return task;
  }

  return { bookChapters, state, water, saveBills, readCycle, saveCycle };
}

function sha256(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function isAllowedUpdateFile(rel) {
  if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.includes(".."))
    return false;
  if (
    rel === "index.js" ||
    rel === "client.js" ||
    rel === "package.json" ||
    rel === "cordis.patch.yml" ||
    rel === "README.md" ||
    rel === "LICENSE"
  ) {
    return true;
  }
  return rel.startsWith("sanctuary/") && /^[a-zA-Z0-9._/-]+$/.test(rel);
}

async function fetchWithTimeout(url, ms = 12000, headers = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: "no-store", headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

// Pin the manifest and payload to one commit, even if the branch moves mid-update.
async function resolveUpdateRef() {
  try {
    const url = `https://api.github.com/repos/${UPDATE_REPO}/commits/${UPDATE_BRANCH}`;
    const sha = (await fetchWithTimeout(url, 4000, { Accept: "application/vnd.github.sha" }))
      .toString("utf8").trim();
    if (/^[a-f0-9]{40}$/.test(sha)) return sha;
  } catch {
    // A rate-limited or unreachable API should not block the branch fallback.
  }
  return UPDATE_BRANCH;
}

async function fetchRepoFile(ref, rel, expectedHash) {
  const q = ref === UPDATE_BRANCH ? `?t=${Date.now()}` : "";
  const urls = [
    `https://raw.githubusercontent.com/${UPDATE_REPO}/${ref}/${rel}${q}`,
    `https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@${ref}/${rel}${q}`,
  ];
  let mismatch = false;
  for (const url of urls) {
    try {
      const buf = await fetchWithTimeout(url);
      if (expectedHash && sha256(buf) !== expectedHash) {
        mismatch = true;
        continue;
      }
      return { buf, source: url.includes("jsdelivr") ? "jsdelivr" : "github" };
    } catch {
      continue;
    }
  }
  if (mismatch) throw new Conflict("文件校验未通过：" + rel + "，未安装更新，请稍后重试。");
  throw new Conflict("无法连接更新源，请检查网络后重试");
}

function versionParts(version) {
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version))
    throw new Conflict("更新版本号格式异常");
  return version.split(".").map(Number);
}

async function readLocalRelease(dir = pluginDir) {
  const raw = await optional(join(dir, "release.json"));
  if (!raw) {
    const pkgRaw = await optional(join(dir, "package.json"));
    const version = pkgRaw ? JSON.parse(pkgRaw).version || "0.0.0" : "0.0.0";
    return {
      repo: UPDATE_REPO,
      branch: UPDATE_BRANCH,
      version,
      buildTime: "",
      notes: "",
      files: {},
    };
  }
  return JSON.parse(raw);
}

function releaseHistory(...manifests) {
  const byVersion = new Map();
  for (const release of manifests) {
    const history = Array.isArray(release.history) ? release.history : [];
    for (const entry of [release, ...history]) {
      if (typeof entry?.version !== "string" || !/^\d+\.\d+\.\d+$/.test(entry.version) ||
          typeof entry.notes !== "string" || !entry.notes.trim() || byVersion.has(entry.version))
        continue;
      const date = entry.updatedAt || entry.buildTime;
      byVersion.set(entry.version, {
        version: entry.version,
        updatedAt: typeof date === "string" && Number.isFinite(Date.parse(date)) ? date : null,
        notes: entry.notes.trim(),
      });
    }
  }
  return [...byVersion.values()]
    .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
}

export async function checkUpdate(dir = pluginDir) {
  const local = await readLocalRelease(dir);
  if (local.branch !== UPDATE_BRANCH) throw new Conflict("本机更新分支不匹配");
  const manifestRef = await resolveUpdateRef();
  const { buf, source } = await fetchRepoFile(manifestRef, "release.json");
  const remote = JSON.parse(buf.toString("utf8"));
  if (!remote || remote.branch !== UPDATE_BRANCH)
    throw new Conflict("更新分支不匹配，已自动拦截");
  if (!remote.files || typeof remote.files !== "object" ||
      !remote.files["client.js"] || !remote.files["index.js"] || !remote.files["package.json"])
    throw new Conflict("远端更新清单格式异常");
  const current = versionParts(local.version);
  const latest = versionParts(remote.version);
  const diff = latest.findIndex((n, i) => n !== current[i]);
  if (diff !== -1 && latest[diff] < current[diff])
    throw new Conflict("更新源版本落后于本机，已阻止降级，请稍后重新检查。");
  const hasUpdate = diff !== -1;
  // During an API outage, use the immutable payload commit recorded by the publisher.
  const ref = manifestRef === UPDATE_BRANCH ? remote.revision : manifestRef;
  if (hasUpdate && !/^[a-f0-9]{40}$/.test(ref || ""))
    throw new Conflict("暂时无法确认更新版本，请稍后重试。");
  let changed = 0;
  for (const [rel, expectedHash] of Object.entries(remote.files)) {
    if (!isAllowedUpdateFile(rel) || !/^[a-f0-9]{64}$/.test(expectedHash))
      throw new Conflict("远端更新清单格式异常");
    if (!hasUpdate) continue;
    const full = resolve(dir, rel);
    if (!full.startsWith(dir + sep)) continue;
    try {
      const cur = await readFile(full);
      if (sha256(cur) !== expectedHash) changed++;
    } catch {
      changed++;
    }
  }
  return {
    hasUpdate,
    changedFiles: changed,
    releases: releaseHistory(remote, local).slice(0, 5),
    currentVersion: local.version || "1.0.0",
    latestVersion: remote.version || local.version || "1.0.0",
    currentBuildTime: local.buildTime || "",
    latestBuildTime: remote.buildTime || "",
    currentNotes: typeof local.notes === "string" ? local.notes : "",
    latestNotes: typeof remote.notes === "string" ? remote.notes : "",
    source,
    ref,
    lockRef: /^[a-f0-9]{40}$/.test(manifestRef) ? manifestRef : null,
    remote,
  };
}

export async function syncPnpmLockfile(dir, pkgName, commitSha, newVersion) {
  if (!/^[a-f0-9]{40}$/.test(commitSha || "") || !/^\d+\.\d+\.\d+$/.test(newVersion || ""))
    return false;
  const nmDir = resolve(dir, "..");
  if (basename(nmDir) !== "node_modules") return false;
  const profileDir = resolve(nmDir, "..");
  const lockPath = join(profileDir, "pnpm-lock.yaml");
  const lockRaw = await optional(lockPath);
  if (!lockRaw) return false;

  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const baseUrl = `https://codeload.github.com/${UPDATE_REPO}/tar.gz/`;
  const pkgPrefix = `${pkgName}@${baseUrl}`;
  const pkgMatch = lockRaw.match(new RegExp(`${esc(pkgPrefix)}([a-f0-9]{40}):`));
  if (!pkgMatch) return false;
  const oldSha = pkgMatch[1];
  if (oldSha === commitSha) return true;

  const tarballBuf = await fetchWithTimeout(`${baseUrl}${commitSha}`, 15000);
  const integrity = "sha512-" + createHash("sha512").update(tarballBuf).digest("base64");
  const oldUrl = baseUrl + oldSha;
  const newUrl = baseUrl + commitSha;

  let nextLock = lockRaw;
  nextLock = nextLock.replace(
    new RegExp(`(^\\s+${esc(pkgName)}:\\r?\\n\\s+specifier:[^\\r\\n]+\\r?\\n\\s+version:\\s*)${esc(oldUrl)}`, "m"),
    `$1${newUrl}`,
  );
  nextLock = nextLock.replace(
    new RegExp(
      `(^[ \\t]+${esc(pkgPrefix)})${esc(oldSha)}(:\\r?\\n[ \\t]+resolution:\\s*\\{[^\\r\\n]*?integrity:\\s*)sha512-[A-Za-z0-9+/=]+([^\\r\\n]*?tarball:\\s*)${esc(oldUrl)}(\\}[^\\r\\n]*\\r?\\n[ \\t]+version:\\s*)\\d+\\.\\d+\\.\\d+`,
      "m",
    ),
    `$1${commitSha}$2${integrity}$3${newUrl}$4${newVersion}`,
  );
  nextLock = nextLock.replace(
    new RegExp(`(^[ \\t]+${esc(pkgPrefix)})${esc(oldSha)}(:)`, "m"),
    `$1${commitSha}$2`,
  );

  if (nextLock === lockRaw) return false;
  const lockTmp = lockPath + "." + randomUUID() + ".tmp";
  await writeFile(lockTmp, nextLock, { mode: 0o600 });
  await rename(lockTmp, lockPath);

  const modulesPath = join(nmDir, ".modules.yaml");
  const modulesRaw = await optional(modulesPath);
  if (modulesRaw && modulesRaw.includes(pkgPrefix + oldSha)) {
    const nextModules = modulesRaw.replaceAll(pkgPrefix + oldSha, pkgPrefix + commitSha);
    const modTmp = modulesPath + "." + randomUUID() + ".tmp";
    await writeFile(modTmp, nextModules, { mode: 0o644 });
    await rename(modTmp, modulesPath);
  }
  return true;
}

let updateProgress = null;
export async function applyUpdate(dir = pluginDir) {
  if (updateProgress) throw new Conflict("正在更新中，请稍候");
  updateProgress = { stage: "prepare" };
  const staged = [];
  try {
    const info = await checkUpdate(dir);
    if (!info.hasUpdate) {
      return {
        ok: true,
        alreadyLatest: true,
        releases: info.releases,
        updatedCount: 0,
        version: info.currentVersion,
        needsRestart: false,
      };
    }
    const remote = info.remote;
    updateProgress = { stage: "download", completed: 0, total: info.changedFiles };
    // Download & verify SHA-256 for every changed file into temp files first
    for (const [rel, expectedHash] of Object.entries(remote.files)) {
      if (!isAllowedUpdateFile(rel)) {
        throw new Conflict("更新清单包含非法路径：" + rel);
      }
      const dest = resolve(dir, rel);
      if (!dest.startsWith(dir + sep)) {
        throw new Conflict("更新路径越界");
      }
      try {
        const cur = await readFile(dest);
        if (sha256(cur) === expectedHash) continue;
      } catch {}

      const { buf } = await fetchRepoFile(info.ref, rel, expectedHash);
      if (rel === "package.json") {
        const pkg = JSON.parse(buf.toString("utf8"));
        if (pkg.name !== "dsh-plugin-" + name || pkg.version !== remote.version)
          throw new Conflict("插件名称或版本与更新清单不符，已取消更新。");
      }
      await mkdir(dirname(dest), { recursive: true });
      const tmp = dest + "." + randomUUID() + ".tmp";
      await writeFile(tmp, buf, { mode: 0o644 });
      staged.push({ tmp, dest });
      updateProgress.completed = staged.length;
    }

    updateProgress = { stage: "install" };
    // Also stage updated release.json
    const relDest = join(dir, "release.json");
    const relTmp = relDest + "." + randomUUID() + ".tmp";
    await writeFile(relTmp, JSON.stringify(remote, null, 2) + "\n", { mode: 0o644 });
    staged.push({ tmp: relTmp, dest: relDest });

    // Atomically rename every staged file (safely breaks pnpm hardlinks!)
    for (const item of staged) {
      await rename(item.tmp, item.dest);
    }

    // Best-effort sync DSH pnpm-lock.yaml so installing other plugins won't revert this update
    updateProgress = { stage: "finish" };
    await syncPnpmLockfile(
      dir,
      "dsh-plugin-" + name,
      info.lockRef,
      remote.version || info.latestVersion,
    ).catch(() => {});

    return {
      ok: true,
      alreadyLatest: false,
      previousVersion: info.currentVersion,
      history: releaseHistory(remote),
      releases: info.releases,
      updatedCount: staged.length - 1,
      version: remote.version || info.latestVersion,
      notes: typeof remote.notes === "string" ? remote.notes : "",
      needsRestart: true,
    };
  } catch (e) {
    for (const item of staged) {
      await unlink(item.tmp).catch(() => {});
    }
    throw e;
  } finally {
    updateProgress = null;
  }
}

// A renderer reload can't restart the desktop host. The release file is
// installed last, and its timestamp survives both navigation and hot reload.
const hostStartedAt = Date.now() - process.uptime() * 1000;
const desktopMac = process.platform === "darwin" &&
  process.execPath.endsWith("/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness");
async function restartStatus(onReload) {
  try {
    const { mtimeMs } = await lstat(join(pluginDir, "release.json"));
    // Even older hosts pass the same reload callback to each replacement handler.
    if (Math.floor(mtimeMs) <= Math.max(hostStartedAt, onReload?.restartedAt || 0)) return null;
    return desktopMac ? "desktop" : "plugin";
  } catch {
    return null;
  }
}

// Ask only the current DSH parent to quit normally. Cancellation and timeouts
// leave it running. Reopen the same bundle only after that instance exits.
const restartScript = `
ObjC.import("AppKit");
function run(args) {
  const target = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(args[0]));
  if (!target || ObjC.unwrap(target.bundleIdentifier) !== "com.deepseek.dsh") return;
  const bundle = target.bundleURL;
  const ui = Application.currentApplication();
  ui.includeStandardAdditions = true;
  ui.activate();
  const en = args[1] === "en";
  const cancel = en ? "Cancel" : "取消";
  const restart = en ? "Restart" : "重启";
  ui.displayDialog(en ? "Save your work before restarting to apply the Awareness update." : "请先保存正在进行的工作。重启后，Awareness 的更新将生效。", {
    withTitle: en ? "Restart DeepSeek Harness?" : "重启 DeepSeek Harness？", buttons: [cancel, restart], cancelButton: cancel, defaultButton: restart
  });
  const wait = () => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.25));
  if (target.terminated || !target.terminate) return;
  for (let i = 0; i < 240 && !target.terminated; i++) wait();
  if (!target.terminated) return;

  // Launch Services may accept the request even if Electron immediately exits.
  const running = () => $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.deepseek.dsh")
    .js.find(app => app.processIdentifier !== target.processIdentifier && !app.terminated);
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!running()) $.NSWorkspace.sharedWorkspace.openURL(bundle);
    for (let i = 0; i < 24; i++) {
      wait();
      const app = running();
      if (!app || !app.finishedLaunching) continue;
      for (let j = 0; j < 4 && !app.terminated; j++) wait();
      if (!app.terminated) return;
    }
  }
  if (!running()) ui.displayDialog(en ? "Open DeepSeek Harness from Applications to finish restarting." : "未能重新打开 DeepSeek Harness，请从应用程序中打开。", {
    buttons: [en ? "OK" : "知道了"], defaultButton: 1
  });
}`;

let restartTask;
function requestDesktopRestart(english) {
  if (restartTask) throw new Conflict("请先处理已打开的重启确认框");
  return new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/osascript",
      ["-l", "JavaScript", "-e", restartScript, String(process.ppid), english ? "en" : "zh"],
      // NSWorkspace forwards the launcher's environment. DSH's backend sets
      // ELECTRON_RUN_AS_NODE=1, which would start the GUI executable as Node.
      { detached: true, stdio: "ignore", env: { HOME: homedir(), PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
    restartTask = child;
    child.once("error", () => {
      restartTask = null;
      reject(new Conflict("请完全退出 DeepSeek Harness 后重新打开"));
    });
    child.once("exit", () => { restartTask = null; });
    child.once("spawn", () => { child.unref(); resolve(); });
  });
}

const gangkarOrigin = "https://www.gangkar.org";
const feedInterval = 3600000;

function articleTitle(html) {
  const entities = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\b[^>]*>|<\/(?:p|li|div|h[1-6]|blockquote|tr)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[\da-f]+);/gi, (raw, code) => {
      if (code[0] !== "#") return entities[code.toLowerCase()];
      const n = Number(code.slice(1).replace(/^x/i, "0x"));
      return n <= 0x10ffff ? String.fromCodePoint(n) : raw;
    }).split("\n").map(line => line.trim()).filter(Boolean).join("\n");
}

async function gangkarPage(path) {
  const res = await fetch(gangkarOrigin + path, { signal: AbortSignal.timeout(12000), redirect: "error" });
  if (!res.ok) throw new Error("Gangkar HTTP " + res.status);
  return res.text();
}

function listedArticles(html, section) {
  const items = [];
  for (const [block] of html.matchAll(/<article\b[^>]*>[\s\S]*?<\/article>/gi)) {
    const path = block.match(/href="https:\/\/www\.gangkar\.org(\/(?:blog|news)\/[\w-]+)"/)?.[1];
    const title = block.match(/<h[234]\b[^>]*>([\s\S]*?)<\/h[234]>/i)?.[1];
    const date = block.match(/class="(?:gk-article-date|gk-news__date)[^"]*">\s*(\d{4})年(\d+)月(\d+)日/);
    if (!path?.startsWith("/" + section + "/") || !title || !date) continue;
    items.push({ path, title: articleTitle(title), date: date.slice(1).map(n => n.padStart(2, "0")).join("-") });
  }
  if (!items.length) throw new Error("Empty article list");
  return items;
}

// Use the site map for revisions. A featured card moving up the page is not a new post.
export function gangkarFeed(home) {
  const file = join(home, "gangkar-feed.json");
  let cache, pending, failed = false, retryAt = 0;
  async function sync(force) {
    const before = await optional(file);
    if (!cache && before) {
      try { cache = JSON.parse(before); } catch {}
    }
    const now = Date.now();
    if (!force && (now < retryAt || now - cache?.checked < feedInterval)) return;
    const xml = await gangkarPage("/sitemap.xml");
    const versions = {};
    for (const [, path, stamp] of xml.matchAll(/<loc>https:\/\/www\.gangkar\.org(\/(?:news|blog)\/[\w-]+)<\/loc>\s*<lastmod>([^<]+)<\/lastmod>/g)) {
      if (Number.isFinite(Date.parse(stamp))) versions[path] = stamp;
    }
    if (!Object.keys(versions).some(p => p.startsWith("/blog/")) ||
        !Object.keys(versions).some(p => p.startsWith("/news/"))) throw new Error("Empty sitemap");
    const previous = cache?.versions || {};
    const changes = Object.keys(versions).filter(p => versions[p] !== previous[p]);
    const items = new Map((cache?.items || []).map(item => [item.path, item]));
    if (!cache || changes.length || force) {
      const lists = await Promise.all(["blog", "news"].map(async key => listedArticles(await gangkarPage("/" + key), key)));
      const listed = new Map(lists.flat().map(item => [item.path, item]));
      // Off-list revisions get a link only. Never request individual article pages.
      if (cache) {
        for (const path of changes) {
          if (listed.has(path)) continue;
          const old = items.get(path);
          listed.set(path, { path, title: old?.title || "", date: old?.title ? old.date : versions[path].slice(0, 10) });
        }
      }
      for (const [path, item] of listed) {
        const old = items.get(path);
        const stamp = versions[path] || old?.stamp || item.date;
        const updated = !!cache && (old ? old.stamp !== stamp : !previous[path] || previous[path] !== stamp);
        items.set(path, { ...item, stamp, changed: updated ? now : old?.changed || 0 });
      }
    }
    const sorted = [...items.values()].sort((a, b) => b.changed - a.changed || b.date.localeCompare(a.date));
    const next = { checked: now, versions, items: sorted.slice(0, 120) };
    await mkdir(home, { recursive: true });
    await save(file, before, JSON.stringify(next));
    cache = next;
    retryAt = 0;
    failed = false;
  }
  async function check(force = false) {
    if (!pending) pending = sync(force).catch(() => {
      failed = true;
      retryAt = Date.now() + 300000;
    }).finally(() => { pending = null; });
    await pending;
    return { items: cache?.items || [], checked: cache?.checked || 0, failed };
  }
  return { check };
}

export function createHandler(config = {}, onReload = null, feed = gangkarFeed(defaultHome())) {
  const vault =
    (typeof config?.obsidianVault === "string" && config.obsidianVault.trim()) ||
    process.env.PRACTICE_GARDEN_VAULT ||
    "";
  const db = store(vault, defaultHome());
  const prefix = "/api/awareness-jiuba";
  return async function handler(req, res) {
          const route = req.url.split("?")[0].slice(prefix.length);
          if (
            req.method === "GET" &&
            (route === "/sanctuary" ||
              route === "/sanctuary/" ||
              route.startsWith("/sanctuary/"))
          ) {
            try {
              const rel =
                route === "/sanctuary" || route === "/sanctuary/"
                  ? "index.html"
                  : decodeURIComponent(route.slice("/sanctuary/".length));
              const full = resolve(sanctuaryDir, rel);
              if (
                full !== sanctuaryDir &&
                !full.startsWith(sanctuaryDir + sep)
              ) {
                res.statusCode = 403;
                res.end("Forbidden");
                return;
              }
              const buf = await readFile(full);
              res.setHeader(
                "Cache-Control",
                rel.startsWith("assets/")
                  ? "public, max-age=31536000, immutable"
                  : "no-cache",
              );
              res.setHeader(
                "Content-Type",
                mimeTypes[extname(full).toLowerCase()] ||
                  "application/octet-stream",
              );
              res.end(buf);
            } catch (e) {
              res.statusCode = e?.code === "ENOENT" ? 404 : 500;
              res.setHeader("Content-Type", "text/plain; charset=utf-8");
              res.end(e?.code === "ENOENT" ? "Not found" : "Internal error");
            }
            return;
          }
          res.setHeader("Cache-Control", "no-store");
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          try {
            let result;
            if (req.method === "GET" && route === "/articles") {
              result = await feed.check(new URLSearchParams(req.url.split("?")[1]).get("refresh") === "1");
            } else if (req.method === "GET" && route === "/book-chapters") {
              result = await db.bookChapters();
            } else if (req.method === "GET" && route === "/counts") {
              const local = await readLocalRelease();
              result = {
                ...(await db.state()),
                restartMode: await restartStatus(onReload),
                pluginReleases: releaseHistory(local),
                pluginVersion: local.version || "1.4.13",
                pluginNotes: typeof local.notes === "string" ? local.notes : "",
              };
            } else if (req.method === "GET" && route === "/update-progress") {
              result = updateProgress || { stage: "idle" };
            } else if (req.method === "GET" && route === "/update-check") {
              const info = await checkUpdate();
              const { remote: _omit, ...safe } = info;
              result = safe;
            } else if (
              req.method === "POST" &&
              route === "/update-apply" &&
              req.headers["x-cf-action"] === "update" &&
              (!req.headers["sec-fetch-site"] ||
                req.headers["sec-fetch-site"] === "same-origin")
            ) {
              result = await applyUpdate();
              if (result.needsRestart) result.restartMode = await restartStatus(onReload);
              if (result?.ok && !result.alreadyLatest && typeof onReload === "function") {
                result = { ...result, hotReloaded: Boolean(await onReload()) };
              }
            } else if (
              req.method === "POST" && route === "/restart" &&
              req.headers["x-cf-action"] === "restart" &&
              req.headers["content-type"] === "application/json" &&
              (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin")
            ) {
              const mode = await restartStatus(onReload);
              if (!mode || updateProgress) throw new Conflict("当前无法重启，请稍后刷新");
              if (mode === "desktop") {
                await requestDesktopRestart(req.headers["accept-language"] === "en");
              } else {
                if (!onReload || !await onReload())
                  throw new Conflict("请完全退出 DeepSeek Harness 后重新打开");
                onReload.restartedAt = Date.now();
              }
              result = { ok: true, mode };
            } else if (
              route === "/cycle" && req.method === "POST" &&
              req.headers["x-cf-action"] === "cycle" &&
              req.headers["content-type"] === "application/json" &&
              (!req.headers["sec-fetch-site"] || req.headers["sec-fetch-site"] === "same-origin")
            ) {
              let body = "";
              for await (const chunk of req) {
                body += chunk;
                if (body.length > 65536) throw new Conflict("经期记录过长");
              }
              const input = JSON.parse(body);
              result = input?.read === true ? await db.readCycle() : await db.saveCycle(input);
            } else if (
              req.method === "POST" &&
              route === "/bills" &&
              req.headers["x-cf-action"] === "bills" &&
              req.headers["content-type"] === "application/json" &&
              (!req.headers["sec-fetch-site"] ||
                req.headers["sec-fetch-site"] === "same-origin")
            ) {
              let body = "";
              for await (const chunk of req) {
                body += chunk;
                if (body.length > 32768) throw new Conflict("账单数据过长");
              }
              const parsed = JSON.parse(body);
              const bills = await db.saveBills(parsed?.bills, parsed?.payment);
              result = { ok: true, bills };
            } else if (
              req.method === "POST" &&
              route === "/water" &&
              req.headers["x-cf-action"] === "water" &&
              req.headers["content-type"] === "application/json" &&
              (!req.headers["sec-fetch-site"] ||
                req.headers["sec-fetch-site"] === "same-origin")
            ) {
              let body = "";
              for await (const chunk of req) {
                body += chunk;
                if (body.length > 512) throw new Conflict("请求过长");
              }
              await db.water(JSON.parse(body));
              result = { ok: true };
            } else {
              res.statusCode = 404;
              result = { error: "无效请求" };
            }
            res.end(JSON.stringify(result));
          } catch (e) {
            res.statusCode = e instanceof Conflict ? 409 : 500;
            res.end(
              JSON.stringify({
                error:
                  e instanceof Conflict
                    ? e.message
                    : "操作未确认，请刷新后核对记录",
              }),
            );
          }
        };
}

export function apply(ctx, config = {}) {
  const prefix = "/api/awareness-jiuba";
  const feed = gangkarFeed(defaultHome());
  ctx.effect(() => {
    const tick = () => feed.check().catch(() => {});
    tick();
    const timer = setInterval(tick, 5 * 60000);
    return () => clearInterval(timer);
  });
  let activeHandler;
  async function reloadBackend() {
    try {
      const mod = await import(
        pathToFileURL(join(pluginDir, "index.js")).href + "?v=" + Date.now()
      );
      if (typeof mod.createHandler === "function") {
        activeHandler = mod.createHandler(config, reloadBackend, feed);
        return true;
      }
    } catch {}
    return false;
  }
  activeHandler = createHandler(config, reloadBackend, feed);
  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: "prefix",
        path: prefix,
        async handler(req, res) {
          return activeHandler(req, res);
        },
      }),
    "awareness-jiuba",
  );
}
