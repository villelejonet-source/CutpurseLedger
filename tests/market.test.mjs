// Tests for the Market tab's early look (UI/TabMarket.lua): before a weekly pattern
// or a time of week can be judged, the tab shows what the feed has measured so far
// in grey, how far along it is, and around which day it is first judged. The advice
// doesn't use any of it. The feed strings come from the real poller code, so the
// dates shown are checked against the day the poller first judges a pattern.
// Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { luaVM, ADDON } from "./harness.mjs";
import { encodeHistory } from "../poller/history.mjs";
import { weekdayProfile, dayKey } from "../poller/analysis.mjs";
import { hourProfile, encodeWeekHours } from "../poller/weekhours.mjs";

const ID = 2318;
const HOUR = 3600e3, DAY = 24 * HOUR;
const TOC = fs.readFileSync(path.join(ADDON, "LootLedger.toc"), "utf8")
  .split(/\r?\n/).filter((l) => l.endsWith(".lua")).map((l) => l.replace(/\\/g, "/"));
const plain = (s) => s.replace(/\|c\w{8}|\|r|\|T[^|]*\|t/g, "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "3 Dec": a day label, or a time on this computer's clock, as ns.ShortDate writes it.
const shortKey = (key) => `${Number(key.slice(8))} ${MONTHS[Number(key.slice(5, 7)) - 1]}`;
const shortTime = (ms) => { const d = new Date(ms); return `${d.getDate()} ${MONTHS[d.getMonth()]}`; };

// The whole addon with one item on house 113, the clock at `now` (ms).
// SECTION(name) gives one Market section as text: "[right label] || bars || notes and rows".
function marketVM(now) {
  const v = luaVM({ files: TOC, before: `
    tinsert, tremove = table.insert, table.remove
    wipe = function(t) for k in pairs(t) do t[k] = nil end return t end
    SlashCmdList = {}; StaticPopupDialogs = {}; UISpecialFrames = {}
    IsShiftKeyDown, IsControlKeyDown, IsAltKeyDown = function() return false end, function() return false end, function() return false end
    NOW = ${Math.floor(now / 1000)}
    ITEMS[${ID}] = { name = "Light Leather", sell = 5 }
    LootLedgerPrices = { updated = NOW, spd = {}, houses = {
      [113] = { name = "Horde", faction = "Horde", updated = NOW, listings = 900, dayLabels = {},
                items = { [${ID}] = "1000,1000,300,0,0" }, hist = {}, sales = {} } } }` });
  v.run(`function SECTION(name)
    ns.Prices.ClearCache()
    ns.ui.marketItem = ${ID}
    local out, on = {}, false
    for _, r in ipairs(ns.GetTab("market").render("item")) do
      if r.kind == "section" then
        on = r.text:find(name, 1, true) == 1
        if on then out[#out + 1] = "[" .. r.right .. "]" end
      elseif on and r.kind == "bars" then
        local b = {}
        for _, x in ipairs(r.bars) do b[#b + 1] = x.label .. " " .. (x.text or "-") end
        out[#out + 1] = table.concat(b, ", ")
      elseif on and r.kind == "note" then out[#out + 1] = r.text
      elseif on and r.kind == "row" then out[#out + 1] = r.label
      end
    end
    return table.concat(out, " || ")
  end`);
  v.section = (name) => plain(v.get(`SECTION("${name}")`));
  return v;
}

// n day labels from `first` on, and a price for each (null on the days in `gaps`).
function prices(first, n, gaps = []) {
  const keys = Array.from({ length: n }, (_, i) => dayKey(Date.parse(first + "T12:00:00Z") + i * DAY));
  return { keys, vals: keys.map((k, i) => (gaps.includes(k) ? null : 1000 + ((i * 37) % 11) * 10)) };
}
const series = ({ keys, vals }) => keys.map((key, i) => ({ key, market: vals[i], qty: vals[i] ? 100 : null }));
// The feed's history line for these prices, from the poller's own encoder.
const setHist = (p) => `local h = LootLedgerPrices.houses[113]
  h.dayLabels = { ${p.keys.map((d) => `"${d}"`).join(", ")} }
  h.hist[${ID}] = "${encodeHistory(series(p))}"`;
const endOf = (p) => Date.parse(p.keys[p.keys.length - 1] + "T20:00:00Z");
// The day the poller first reports 2 weeks of every weekday, with a price every day from now on.
function firstJudged(p) {
  const s = series(p);
  assert.ok(weekdayProfile(s).weeks < 2, "the case must start before the pattern is judged");
  for (let t = Date.parse(p.keys[p.keys.length - 1] + "T12:00:00Z") + DAY, i = 0; i < 60; t += DAY, i++) {
    s.push({ key: dayKey(t), market: 1000, qty: 100 });
    if (weekdayProfile(s).weeks >= 2) return dayKey(t);
  }
  throw new Error("never judged");
}

test("early look: the weekdays measured so far show in grey, and the advice doesn't use them", () => {
  const p = prices("2026-11-22", 12); // 22 Nov .. 3 Dec: the 6 days 25 .. 30 Nov have 3 days either side
  const v = marketVM(endOf(p));
  v.run(setHist(p));
  const out = v.section("Weekly pattern");
  assert.match(out, /^\[6 of 7 weekdays measured\] \|\| Mon [+-]\d+\.\d%, Tue -, Wed [+-]\d+\.\d%, Thu [+-]\d+\.\d%, Fri [+-]\d+\.\d%, Sat [+-]\d+\.\d%, Sun [+-]\d+\.\d% \|\| Early look: 6 of 7 weekdays measured, each against the other days measured so far\./);
  assert.match(out, /so the advice doesn't use it yet\. First judged around 11 Dec, when every weekday has been measured in 2 different weeks\./);
  assert.equal(v.get(`ns.Prices.WeekdayAdvice(ns.Prices.History(${ID}))`), null);
  assert.equal(v.get(`ns.Advisor.Decide(${ID}, 10).timing`), null, "no time-of-week or weekday timing in the advice");
  assert.equal(v.get(`ns.Advisor.Decide(${ID}, 10).bestDays`), null);
});

test("early look: one or two measured weekdays show no bars (one is always 0, two mirror each other)", () => {
  for (const [n, measured] of [[6, 0], [7, 1], [8, 2], [9, 3]]) {
    const p = prices("2026-11-22", n);
    const v = marketVM(endOf(p));
    v.run(setHist(p));
    const out = v.section("Weekly pattern");
    assert.match(out, new RegExp(`^\\[${measured} of 7 weekdays measured\\] \\|\\| `), `${n} days of prices`);
    if (measured < 3) assert.match(out, /\] \|\| No weekly pattern yet\. A day is measured once it and the 3 days before and after it all have a price\. Bars show from 3 measured weekdays\. First judged around 11 Dec, /);
    else assert.match(out, /\] \|\| Mon .* \|\| Early look: 3 of 7 weekdays measured/);
  }
});

test("early look: the day shown is the day the feed first judges the weekly pattern, also after days without listings", () => {
  const cases = [
    ["no day missing", prices("2026-11-22", 12)],
    ["starts on a Wednesday", prices("2026-11-25", 9)],
    ["one day missing", prices("2026-11-22", 12, ["2026-11-30"])],
    ["a long run, a day missing, three days more", prices("2026-11-10", 23, ["2026-11-29"])],
    ["two days missing", prices("2026-11-22", 16, ["2026-11-24", "2026-12-04"])],
    ["no listings today", prices("2026-11-22", 12, ["2026-12-03"])],
  ];
  for (const [name, p] of cases) {
    const v = marketVM(endOf(p));
    v.run(setHist(p));
    const shown = v.section("Weekly pattern").match(/First judged around (\d+ \w+),/);
    assert.equal(shown && shown[1], shortKey(firstJudged(p)), name);
  }
});

test("early look: no date once it has passed (an old feed)", () => {
  const p = prices("2026-11-22", 12);
  const v = marketVM(endOf(p) + 30 * DAY);
  v.run(setHist(p));
  const out = v.section("Weekly pattern");
  assert.match(out, /Early look: 6 of 7 weekdays measured/);
  assert.doesNotMatch(out, /First judged/);
});

// Hourly index points from `since` for `hours` hours, small made-up values.
const indexFor = (since, hours) => Array.from({ length: hours }, (_, i) => ({ t: since + i * HOUR, v: (((i * 53) % 17) - 8) / 1000 }));
const SINCE = Date.UTC(2026, 10, 26, 10); // Thu 26 Nov 2026 10:00 UTC

test("early look: the feed first judges the time of week within 19.5 days of its first hour", () => {
  let hours = 300;
  while (hourProfile(indexFor(SINCE, hours)).weeks < 2) hours++;
  assert.ok(hours / 24 > 18.5 && hours / 24 <= 19.5, `2 weeks of data after ${hours} hours (${(hours / 24).toFixed(1)} days): TabMarket's WEEKHOUR_JUDGED_AFTER is 19.5`);
});

test("early look: time of week shows its progress, bars from 2 half-measured days, and when it is first judged", () => {
  const at = (days) => SINCE + days * DAY;
  // (The section shows for items with a price history: 12 days of prices up to now.)
  const week = (now) => `${setHist(prices(dayKey(now - 11 * DAY), 12))}
    h.week = "${encodeWeekHours(hourProfile(indexFor(SINCE, Math.floor((now - SINCE) / HOUR))))}"`;
  const judged = new RegExp(`doesn't use it yet\\. First judged around ${shortTime(SINCE + 19.5 * DAY)}, when most hours have been measured in 2 different weeks\\.`);

  // 7.5 days of hourly prices: a few hours measured, no day half measured.
  let v = marketVM(at(7.5));
  v.run(week(at(7.5)));
  let out = v.section("Time of week");
  assert.match(out, new RegExp(`^\\[\\d+ of 168 hours measured\\] \\|\\| Collecting since ${shortTime(SINCE)}: \\d+ of the week's 168 hours measured so far \\(each needs 3\\.5 days of prices before and after it\\)\\. One week can't show`));
  assert.match(out, judged);
  assert.equal(v.get(`ns.Advisor.Decide(${ID}, 10).timing`), null);

  // 10 days: several days half measured, so bars.
  v = marketVM(at(10));
  v.run(week(at(10)));
  out = v.section("Time of week");
  assert.match(out, /^\[\d+ of 168 hours measured\] \|\| Mon .*, Sun .* \|\| Early look, collecting since .*so far \(each needs 3\.5 days of prices before and after it\)\. The bars compare the days measured so far with each other\. One week can't show/);
  assert.ok((out.match(/[+-]\d+\.\d%/g) ?? []).length >= 2, "at least two day bars");
  assert.match(out, judged);
  assert.equal(v.get(`ns.Advisor.Decide(${ID}, 10).timing`), null);

  // 16 days: every hour measured, not yet twice.
  v = marketVM(at(16));
  v.run(week(at(16)));
  out = v.section("Time of week");
  assert.match(out, /^\[1 week of data\] \|\| Mon [+-].* \|\| Early look, collecting since .*: every hour of the week measured, but not enough of them twice yet\. The bars/);
  assert.match(out, judged);

  // 24 days of noise: judged, and no pattern.
  v = marketVM(at(24));
  v.run(week(at(24)));
  assert.match(v.section("Time of week"), /^\[\d weeks of data\] \|\| No clear time-of-week pattern: /);
});

test("time of week, proven: a bar for every day, and the best and worst hours", () => {
  const v = marketVM(SINCE + 30 * DAY);
  // Friday 18:00-20:59 UTC +6%, Tuesday 03:00-05:59 -4%, 3 weeks, reliable.
  const vals = Array.from({ length: 168 }, (_, b) => (b >= 4 * 24 + 18 && b <= 4 * 24 + 20 ? 60 : b >= 24 + 3 && b <= 24 + 5 ? -40 : 0));
  v.run(`${setHist(prices(dayKey(SINCE + 19 * DAY), 12))}
    h.week = "${vals.join(",")};3;1;${SINCE / 1000}"`);
  assert.match(v.section("Time of week"), /^\[3 weeks of data\] \|\| Mon \+0\.0%, Tue -0\.5%, Wed \+0\.0%, Thu \+0\.0%, Fri \+0\.8%, Sat \+0\.0%, Sun \+0\.0% \|\| Highest: .* \|\| Lowest: .* \|\| Your clock\./);
});
