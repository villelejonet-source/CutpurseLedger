// node --test poller/trending.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { diffSnapshots, recordHour, TIME_LEFT, SALES_RULES } from "./sales.mjs";
import { trendingLists, encodeEntry, itemStats } from "./trending.mjs";

const HOUR = 3600e3, DAY = 24 * HOUR;
const NOW = Date.parse("2026-11-30T12:00:00Z");
const { SHORT, MEDIUM, LONG } = TIME_LEFT;

// ---------------------------------------------------------------------------
// Snapshot diffs
// ---------------------------------------------------------------------------
test("a listing that's gone was bought; a smaller stack was partly bought", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, LONG], [2, 100, 10, 60, LONG]] };
  const cur = { t: HOUR, l: [[2, 100, 4, 60, LONG]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 26);
  assert.equal(d.auctions, 2);
  assert.equal(d.gold, 20 * 50 + 6 * 60);
});

test("listings about to run out count as expired, not bought", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, SHORT], [2, 100, 5, 50, MEDIUM]] };
  const cur = { t: 3 * HOUR, l: [] }; // gap over 2h: MEDIUM may have expired too
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 0);
  assert.equal(d.expired, 25);
});

test("cancel + relist of the same stack size is not a sale", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, LONG]] };
  const cur = { t: HOUR, l: [[9, 100, 20, 45, LONG]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 0);
  assert.equal(d.relisted, 20);
});

test("snapshots too far apart are not compared", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, LONG]] };
  assert.equal(diffSnapshots(prev, { t: 13 * HOUR, l: [] }).size, 0);
});

test("recordHour keeps 30 hours and daily totals", () => {
  const h = {};
  for (let i = 0; i < 40; i++) {
    recordHour(h, NOW + i * HOUR, new Map([[5, { units: 2, auctions: 1, gold: 100 }]]), { 5: { qty: 10, market: 50 } });
  }
  assert.equal(h.hours.length, 30);
  const total = Object.values(h.sales).reduce((s, d) => s + (d[5]?.[0] ?? 0), 0);
  assert.equal(total, 80);
});

test("commodities: a pricier stack that vanished while a cheaper one stayed was cancelled, not bought", () => {
  // [auctionId, itemId, qty, unitPrice, timeLeft, commodity]
  const prev = { t: 0, l: [[1, 100, 50, 10, LONG, 1], [2, 100, 50, 12, LONG, 1], [3, 100, 5000, 20, LONG, 1]] };
  const cur = { t: HOUR, l: [[2, 100, 50, 12, LONG, 1]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 50, "only the cheapest stack (below the one still there) counts as bought");
  assert.equal(d.cancelled, 5000, "the big pricier stack was pulled by its seller");
});

test("commodities: buying from the bottom up counts in full", () => {
  const prev = { t: 0, l: [[1, 100, 50, 10, LONG, 1], [2, 100, 50, 11, LONG, 1], [3, 100, 50, 12, LONG, 1]] };
  const cur = { t: HOUR, l: [[3, 100, 20, 12, LONG, 1]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 130);
  assert.equal(d.cancelled, 0);
});

test("commodities: a partly bought cheap stack also caps the price: pricier stacks that vanished were cancelled", () => {
  // Busy house: the cheapest stack was partly bought (so nothing is untouched), the pricey one was pulled.
  const prev = { t: 0, l: [[1, 100, 50, 10, LONG, 1], [2, 100, 5000, 30, LONG, 1]] };
  const cur = { t: HOUR, l: [[1, 100, 20, 10, LONG, 1]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 30);
  assert.equal(d.cancelled, 5000);
});

test("commodities: at one price the oldest go first, so a newer stack gone while an older one stayed was cancelled", () => {
  // Everything at 1c (ammo): stack 5 (newer) vanished, stack 3 (older) is still there.
  const prev = { t: 0, l: [[3, 100, 200, 1, LONG, 1], [5, 100, 4000, 1, LONG, 1], [1, 100, 300, 1, LONG, 1]] };
  const cur = { t: HOUR, l: [[3, 100, 200, 1, LONG, 1], [9, 100, 3800, 1, LONG, 1]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 300, "stack 1 is older than stack 3: bought");
  assert.equal(d.cancelled, 4000, "stack 5 is newer than stack 3: cancelled (and reposted as 3800)");
});

test("commodities: a whole book gone in one hour is capped by the cheapest new listing", () => {
  const prev = { t: 0, l: [[1, 100, 200, 39, LONG, 1], [2, 100, 300, 40, LONG, 1], [3, 100, 100, 4800, LONG, 1]] };
  const cur = { t: HOUR, l: [[9, 100, 450, 45, LONG, 1]] };
  const d = diffSnapshots(prev, cur).get(100);
  assert.equal(d.units, 500, "39c and 40c are under the new 45c: bought (a buyout and relist)");
  assert.equal(d.cancelled, 100, "48s each, over the new listing: pulled");
});

test("single listings: one priced over 10% above a copy that's still there was cancelled", () => {
  const prev = { t: 0, l: [[1, 200, 1, 1000, LONG], [2, 200, 1, 1050, LONG], [3, 200, 1, 1300, LONG]] };
  const cur = { t: HOUR, l: [[1, 200, 1, 1000, LONG]] };
  const d = diffSnapshots(prev, cur).get(200);
  assert.equal(d.units, 1, "5% above the cheapest copy: may differ in stats, counted as bought");
  assert.equal(d.cancelled, 1, "30% above: cancelled");
});

test("MEDIUM listings that vanish within the hour count as expired", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, MEDIUM, 1]] };
  const d = diffSnapshots(prev, { t: HOUR, l: [] }).get(100);
  assert.equal(d.units, 0);
  assert.equal(d.expired, 20);
});

// A steady 24/day item: baseline days of 24, then a 12-hour outage, then 12 normal hours.
function afterOutage({ withSpan }) {
  const h = { hours: [], sales: {}, salesHours: {}, salesRules: 2 };
  for (let d = 7; d >= 2; d--) {
    const key = new Date(NOW - d * DAY).toISOString().slice(0, 10);
    h.sales[key] = { 2589: [24, 12, 24 * 500] };
    h.salesHours[key] = 24;
  }
  const rec = (t, units, span) => ({ t, s: { 2589: [units, units, units * 500] }, q: { 2589: [100, 500] }, diff: true, ...(withSpan ? { h: span } : {}) });
  h.hours.push(rec(NOW - 12 * HOUR, 12, 12)); // one diff over the 12 hours of outage
  for (let i = 11; i >= 0; i--) h.hours.push(rec(NOW - i * HOUR, 1, 1));
  return h;
}

test("A4: after an outage, sales are scaled by the hours the diffs cover, not by how many diffs there are", () => {
  const { stats, coverage } = itemStats(afterOutage({ withSpan: true }), { 2589: { market: 500, qty: 100 } }, NOW);
  assert.equal(coverage, 24);
  const s = stats.get("2589");
  assert.equal(s.sold24, 24);
  assert.ok(s.sold24 / s.normal < 1.1, `ratio ${s.sold24 / s.normal}`);
});

test("A4: hour records without a span (written before spans were kept) count as 1 hour", () => {
  const { coverage } = itemStats(afterOutage({ withSpan: false }), { 2589: { market: 500, qty: 100 } }, NOW);
  assert.equal(coverage, 13);
});

test("A4: recordHour keeps the span of each diff and adds it to the day's hours covered", () => {
  const h = {};
  const sold = new Map([[5, { units: 12, auctions: 3, gold: 600 }]]);
  recordHour(h, NOW, sold, { 5: { qty: 10, market: 50 } }, { span: 12 });
  recordHour(h, NOW + HOUR, sold, { 5: { qty: 10, market: 50 } }, { span: 1 });
  recordHour(h, NOW + 2 * HOUR, null, { 5: { qty: 10, market: 50 } });
  assert.deepEqual(h.hours.map((x) => x.h), [12, 1, undefined]);
  assert.equal(h.salesHours[new Date(NOW).toISOString().slice(0, 10)], 13);
});

test("A5: a LONG listing gone after a gap over 2 hours counts as expired, not bought", () => {
  const prev = { t: 0, l: [[1, 100, 20, 50, LONG]] };
  const d = diffSnapshots(prev, { t: 5 * HOUR, l: [] }).get(100);
  assert.equal(d.units, 0);
  assert.equal(d.expired, 20);
  // ...but within a normal hour a vanished LONG listing was bought
  assert.equal(diffSnapshots(prev, { t: HOUR, l: [] }).get(100).units, 20);
});

test("A6: baseline days with missing hours are scaled to 24 hours, like the last 24 hours are", () => {
  const h = { hours: [], sales: {}, salesHours: {}, salesRules: 2 };
  for (let d = 7; d >= 2; d--) {
    const key = new Date(NOW - d * DAY).toISOString().slice(0, 10);
    h.sales[key] = { 2589: [18, 9, 18 * 500] }; // steady 1/hour, but only 18 hours of data that day
    h.salesHours[key] = 18;
  }
  for (let i = 23; i >= 0; i--) h.hours.push({ t: NOW - i * HOUR, s: { 2589: [1, 1, 500] }, q: { 2589: [100, 500] }, diff: true, h: 1 });
  const s = itemStats(h, { 2589: { market: 500, qty: 100 } }, NOW).stats.get("2589");
  assert.equal(s.sold24, 24);
  assert.ok(Math.abs(s.normal - 24) < 1e-9, `normal ${s.normal}`);
});

// ---------------------------------------------------------------------------
// Supply & demand lists, from synthetic history
// ---------------------------------------------------------------------------
const dayKeyOf = (t) => new Date(t).toISOString().slice(0, 10);
// spec: id -> { market, qty (listed now), usual (listed on earlier days, default qty), normal (bought a
// day on earlier days), today(i) -> [units, auctions] bought in hour i (0 = 23 hours ago),
// marketThen (the first 3 hours), marketAt(i) (price in hour i), qtyAt(i) (listed in hour i, default qty;
// 0 = not on the house, as the hourly records have it) }.
// 7 earlier days of listings; salesDays complete days of purchases before the last 24 hours.
function history(spec, { salesDays = 6 } = {}) {
  const h = { hours: [], sales: {}, salesHours: {}, salesRules: 2, days: {} };
  for (let d = 7; d >= 1; d--) {
    const key = dayKeyOf(NOW - d * DAY);
    h.days[key] = {};
    for (const [id, x] of Object.entries(spec)) h.days[key][id] = [x.market * 24, 24, x.market, (x.usual ?? x.qty) * 24];
  }
  for (let d = salesDays + 1; d >= 2; d--) {
    const key = dayKeyOf(NOW - d * DAY);
    h.sales[key] = {};
    h.salesHours[key] = 24;
    for (const [id, x] of Object.entries(spec)) h.sales[key][id] = [x.normal, Math.max(1, Math.round(x.normal / 3)), x.normal * x.market];
  }
  for (let i = 0; i < 24; i++) {
    const s = {}, q = {};
    for (const [id, x] of Object.entries(spec)) {
      const [units, auctions] = x.today(i);
      if (units > 0) s[id] = [units, auctions, units * x.market];
      const qty = x.qtyAt?.(i) ?? x.qty;
      if (qty > 0) q[id] = [qty, x.marketAt?.(i) ?? (i < 3 ? x.marketThen ?? x.market : x.market)];
    }
    h.hours.push({ t: NOW - (23 - i) * HOUR, s, q, diff: true, h: 1 });
  }
  return h;
}
const itemsOf = (spec) => Object.fromEntries(Object.entries(spec).filter(([, x]) => x.qty > 0).map(([id, x]) => [id, { market: x.marketAt?.(23) ?? x.market, qty: x.qty }]));
const ids = (list) => list.map((e) => e.id);
const perHour = (units, auctions) => () => [units, auctions];
const lists = (spec, opts) => trendingLists(history(spec, opts), itemsOf(spec), NOW);

const SPEC = {
  // Bought 3x normal all day by many buyers, listed as usual: tightening.
  14047: { normal: 200, market: 1000, qty: 3000, today: perHour(25, 6) },
  // The same amount bought by one buyer in one hour: no demand signal.
  9187: { normal: 200, market: 1000, qty: 3000, today: (i) => (i === 20 ? [560, 3] : [2, 1]) },
  // A tiny market: 2 bought a day normally, 10 today.
  4583: { normal: 2, market: 30, qty: 40, today: (i) => (i < 10 ? [1, 1] : [0, 0]) },
  // Normal trade.
  4304: { normal: 300, market: 700, qty: 5000, today: perHour(12.5, 4) },
  // Bought 3x normal with twice the usual listed: busy.
  2589: { normal: 200, market: 1000, qty: 900, usual: 400, today: perHour(25, 6) },
  // Bought far below normal, listed as usual: flooding...
  8171: { normal: 300, market: 2000, qty: 900, today: (i) => (i % 8 === 0 ? [23, 5] : [0, 0]) },
  // ...and with a third of the usual listed too: quiet, on no list.
  8172: { normal: 300, market: 2000, qty: 300, usual: 900, today: (i) => (i % 8 === 0 ? [23, 5] : [0, 0]) },
};
const SUPPLY = {
  // Bought as usual, a third of the usual listed, price up 25%: tightening.
  2318: { normal: 300, market: 1000, marketThen: 800, qty: 400, usual: 1200, today: perHour(12.5, 4) },
  // The same drop in listings with the price flat: no list.
  2319: { normal: 300, market: 1000, qty: 400, usual: 1200, today: perHour(12.5, 4) },
  // 3x the usual listed and the price falling: flooding.
  2320: { normal: 300, market: 900, marketThen: 1000, qty: 3000, usual: 1000, today: perHour(12.5, 4) },
  // Listings down in the latest hour only (one weird hour): no list.
  2321: { normal: 300, market: 1000, marketThen: 800, qty: 400, usual: 1200, qtyAt: (i) => (i === 23 ? 400 : 1200), today: perHour(12.5, 4) },
  // Only a handful listed, price doubled: too small to judge.
  8170: { normal: 0, market: 40000, marketThen: 19000, qty: 2, usual: 15, today: () => [0, 0] },
  // A third of the usual listed and the price up, but buyers fell to 0.7x normal: quiet, not tightening.
  2322: { normal: 300, market: 1000, marketThen: 800, qty: 400, usual: 1200, today: perHour(8.75, 3) },
  // Twice the usual listed and the price down, but bought 1.5x normal: not flooding.
  2323: { normal: 300, market: 900, marketThen: 1000, qty: 3000, usual: 1000, today: perHour(18.75, 6) },
};

test("demand up: tightening, or busy with more listed too; a bulk buyout, a tiny market and normal trade aren't listed", () => {
  const { lists: l, ready } = lists(SPEC);
  assert.ok(ready);
  assert.deepEqual(ids(l.tightening), [14047]);
  assert.deepEqual(ids(l.busy), [2589]);
  for (const id of [9187, 4583, 4304]) assert.ok(![...l.tightening, ...l.busy, ...l.flooding].some((e) => e.id === id), `${id} is on no list`);
});

test("demand down: flooding, unless listings are down too (quiet, on no list)", () => {
  const { lists: l } = lists(SPEC);
  assert.deepEqual(ids(l.flooding), [8171]);
});

test("a supply move without a demand move counts only when the price agrees, holds for hours, and the market isn't tiny", () => {
  const { lists: l } = lists(SUPPLY);
  assert.deepEqual(ids(l.tightening), [2318]);
  assert.deepEqual(ids(l.flooding), [2320]);
  assert.deepEqual(l.busy, []);
});

test("lists are ranked by gold at stake: units off normal (listed and bought) times the lower price of now and 24h ago", () => {
  const { lists: l } = lists({ ...SPEC, ...SUPPLY });
  assert.deepEqual(ids(l.tightening), [2318, 14047]); // 800 fewer listed at 8s, against 400 more bought at 10s
  assert.equal(l.tightening[0].score, 800 * 800);
});

test("confidence: early with 1 complete day of purchases (demand needs 3x), moderate with 2-4, strong with 5+", () => {
  const spec = { 14047: SPEC[14047], 14048: { ...SPEC[14047], today: perHour(500 / 24, 6) } }; // 3x and 2.5x normal
  const one = lists(spec, { salesDays: 1 });
  assert.equal(one.baselineDays, 1);
  assert.deepEqual(ids(one.lists.tightening), [14047], "2.5x isn't enough on 1 day");
  assert.equal(one.lists.tightening[0].conf, 1);
  const three = lists(spec, { salesDays: 3 });
  assert.deepEqual(ids(three.lists.tightening).sort(), [14047, 14048]);
  assert.ok(three.lists.tightening.every((e) => e.conf === 2));
  assert.ok(lists(spec, { salesDays: 6 }).lists.tightening.every((e) => e.conf === 3));
});

test("before a complete day of purchase data: tightening and flooding from listings and prices (conf 0), no busy", () => {
  const r = lists({ ...SPEC, ...SUPPLY }, { salesDays: 0 });
  assert.ok(r.ready, "listings are there from the start: never an empty screen");
  assert.equal(r.baselineDays, 0);
  // Without a normal day, buyers can't be checked: 2322 and 2323 count on listings and price.
  assert.deepEqual(ids(r.lists.tightening), [2318, 2322]);
  assert.deepEqual(ids(r.lists.flooding), [2320, 2323]);
  assert.deepEqual(r.lists.busy, []);
  assert.ok([...r.lists.tightening, ...r.lists.flooding].every((e) => e.conf === 0));
  // Bought in the last 24 hours is known, a normal day isn't yet.
  assert.equal(encodeEntry(r.lists.tightening[0]), "2318,400,1200,300,,250,0");
});

test("days counted under older sales rules are kept but not used for normal", () => {
  const h = history(SPEC);
  h.salesRulesByDay = Object.fromEntries(Object.keys(h.sales).map((d) => [d, SALES_RULES - 1]));
  const r = trendingLists(h, itemsOf(SPEC), NOW);
  assert.equal(r.baselineDays, 0);
  assert.equal(Object.keys(h.sales).length, 6);
  h.salesRulesByDay[Object.keys(h.sales).sort().at(-1)] = SALES_RULES;
  assert.equal(trendingLists(h, itemsOf(SPEC), NOW).baselineDays, 1);
});

test("a brand-new house (no earlier day of listings) isn't ready until midnight UTC", () => {
  const h = history(SPEC);
  h.days = { [dayKeyOf(NOW)]: h.days[dayKeyOf(NOW - DAY)] };
  const r = trendingLists(h, itemsOf(SPEC), NOW);
  assert.equal(r.ready, false);
  assert.equal(new Date(r.readyAt).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.deepEqual(r.lists, { tightening: [], busy: [], flooding: [] });
  assert.equal(trendingLists({ hours: h.hours }, itemsOf(SPEC), NOW).ready, false);
});

test("purchase history is never wiped: each day keeps the sales rules it began under", async () => {
  const { salesRulesOf } = await import("./sales.mjs");
  // An older history: a day counted before salesRules was kept (rules 1), nothing per day yet.
  const h = { sales: { "2026-11-29": { 5: [10, 2, 100] } }, salesHours: { "2026-11-29": 23 } };
  const sold = new Map([[5, { units: 1, auctions: 1, gold: 10 }]]);
  recordHour(h, Date.parse("2026-11-29T23:30:00Z"), sold, { 5: { qty: 10, market: 10 } });
  recordHour(h, Date.parse("2026-11-30T00:30:00Z"), sold, { 5: { qty: 10, market: 10 } });
  assert.deepEqual(h.sales["2026-11-29"][5], [11, 3, 110], "kept and added to");
  assert.deepEqual(h.salesRulesByDay, { "2026-11-29": 1, "2026-11-30": SALES_RULES });
  h.salesHours["2026-11-30"] = 24;
  assert.equal(itemStats(h, {}, Date.parse("2026-12-02T12:00:00Z")).baselineDays, 1, "only the day under today's rules is normal");
  // Today's history files say salesRules 2 for all their days.
  assert.equal(salesRulesOf({ salesRules: 2 }, "2026-11-28"), 2);
});

test("encodeEntry: id,listed,normalListed,bought24,normalBought,price permille,conf, whole numbers only", () => {
  assert.equal(encodeEntry({ id: 14047, qty: 1200, normalListed: 1714.3, bought24: 600, normal: 428.6, priceChange: 0.142, conf: 3 }), "14047,1200,1714,600,429,142,3");
  assert.equal(encodeEntry({ id: 5, qty: '1" PWNED() x="', normalListed: null, bought24: null, normal: undefined, priceChange: NaN, conf: 0 }), "5,,,,,,0");
  // Only whole-number item IDs from the hourly records become stats.
  const hours = [{ t: NOW - HOUR, diff: true, h: 1, s: { 5: [1, 1, 100], "x PWNED": [1, 1, 100] }, q: {} }];
  assert.deepEqual([...itemStats({ hours }, {}, NOW).stats.keys()], ["5"]);
});

test("one odd hour of price isn't a move: prices are the median of the 3 newest and the 3 oldest hours", () => {
  // A third of the usual listed; the price jumped 10x in the latest hour only, then in 2 of 3.
  const spike = (n) => ({ 2318: { ...SUPPLY[2318], marketThen: undefined, market: 1000, marketAt: (i) => (i >= 24 - n ? 10000 : 1000) } });
  assert.deepEqual(lists(spike(1), { salesDays: 0 }).lists.tightening, []);
  const two = lists(spike(2), { salesDays: 0 }).lists.tightening;
  assert.deepEqual(ids(two), [2318]);
  assert.equal(two[0].priceChange, 9);
  assert.equal(two[0].score, 800 * 1000, "gold at stake at the lower price, not the spike");
});

test("an item sold out now counts: 0 listed against its usual, at its last known price", () => {
  const spec = { 7080: { normal: 200, market: 1000, qty: 0, usual: 100, qtyAt: (i) => (i < 20 ? 100 : 0), today: perHour(25, 6) } };
  const t = lists(spec).lists.tightening;
  assert.deepEqual(ids(t), [7080]);
  assert.equal(encodeEntry(t[0]), "7080,0,100,600,200,,3"); // no price change without 3 hours of prices
});
