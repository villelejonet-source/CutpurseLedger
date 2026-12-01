// Supply & demand on one auction house: which items are tightening (price likely
// to rise), busy (lots of trade) or flooding (price likely to drop) right now.
//
// Supply = units listed now, against the item's usual amount listed (the same
// "usual quantity" the hist t= field ships). Demand = units bought in the last 24
// hours (poller/sales.mjs), against a normal day. Each is up, steady or down:
//   demand up:   supply up -> busy (lots of trade), else -> tightening (price likely to rise)
//   demand down: supply down -> quiet (not listed), else -> flooding (price likely to drop)
//   no clear demand move, or none to judge (no complete day of purchase data yet,
//   too few hours of it, an item rarely bought): supply down with the price rising
//   -> tightening, supply up with the price falling -> flooding.
// So busy needs demand, and before any purchase data the lists come from listings
// and prices alone. Guardrails keep odd cases out (one buyer sweeping a page, tiny
// markets, small money, one weird hour; the game hides grey junk).
//
// Input: history.hours (last ~30 hourly records), history.sales (daily totals),
// history.salesHours / salesRulesByDay (hours of data and sales rules per day),
// history.days (listings per day) and the current items { id: { market, qty } }.

import { baseline, dayKey } from "./analysis.mjs";
import { allDays, int, recentMedians } from "./history.mjs";
import { toId } from "./feed.mjs";
import { salesRulesOf, SALES_RULES } from "./sales.mjs";

const HOUR = 3600e3;
const GOLD = 10000; // copper

export const TREND = {
  minHoursOfData: 12,        // purchases count with 12+ hours covered in the last 24 hours
  completeDayHours: 18,      // a day of purchases counts as complete with 18+ hours of data
  baselineDays: 7,           // "normal" = recent-weighted average of the last 7 complete days
  strongDays: 5,             // 5+ complete days: full confidence

  // Up / down against the item's normal, as a ratio both ways (2 = twice or half).
  // One item's purchases swing a lot from day to day (on house 114, 45% of items bought
  // 20+ a day moved 50%+ either way from one day to the next), so demand needs a big move.
  demandRatio: 2,            // bought 2x normal or more = up, half or less = down
  earlyDemandRatio: 3,       // with only 1 complete day of purchases: 3x / a third
  supplyRatio: 1.5,          // listed 1.5x usual or more = up, two thirds or less = down
  priceMove: 0.05,           // a supply move without a demand move counts with the price 5%+ the same way...
  buyersStay: 0.8,           // ...and, where a normal day is known, fewer listed still bought at 0.8x normal+
  buyersNoMore: 1.25,        // ...or more listed bought at no more than 1.25x normal (else it's just quiet)

  minNormalAuctions: 8,      // demand is judged only for items normally bought in 8+ separate
                             // auctions a day (a "normal" from one or two big buys is no normal)
  minGold24: 20 * GOLD,      // demand up: 20g+ changed hands in the last 24 hours...
  minAuctions24: 8,          // ...across 8+ separate auctions (not one buyer, one page)
  minHoursActive: 4,         // ...in 4+ different hours of the day
  maxHourShare: 0.6,         // ...no single hour holding 60%+ of it (bulk buyout)
  persistHours: 2,           // ...and still going in 2 of the last 3 hours
  minNormalGold: 40 * GOLD,  // demand down: only items that normally move 40g+ a day
  minListed: 20,             // supply is judged with 20+ units usually listed or listed now
  minStake: 20 * GOLD,       // the move (units off normal, times the price) is worth 20g+

  topN: 50,                  // entries per list
};

// Per-item numbers the lists are built from.
export function itemStats(history, items, now, S = TREND) {
  const hours = (history.hours ?? []).filter((h) => h.t > now - 24 * HOUR - 5 * 60e3);
  const diffHours = hours.filter((h) => h.diff);
  // Hours of trading the diffs cover (a diff after an outage spans several hours).
  const coverage = Math.round(diffHours.reduce((a, h) => a + (h.h ?? 1), 0) * 100) / 100;
  // Price now and 24 hours ago: the median of the 3 newest and of the 3 oldest hours
  // (none without all 3), so one odd hour (a few cheap listings bought out) doesn't make a move.
  const priceNow = recentMedians(hours), priceThen = recentMedians(hours.slice(0, 3));

  // Complete days of purchases before the 24h window, counted under today's sales
  // rules (days counted under older rules are kept, just not mixed in), newest last.
  const windowStart = dayKey(now - 24 * HOUR);
  const days = Object.keys(history.sales ?? {})
    .filter((d) => d < windowStart && (history.salesHours?.[d] ?? 0) >= S.completeDayHours && salesRulesOf(history, d) === SALES_RULES)
    .sort()
    .slice(-S.baselineDays);
  // Days of listings before today, for the usual amount listed.
  const listDays = history.days ? allDays(history, now).filter((d) => d < dayKey(now)) : [];

  const ids = new Set(Object.keys(items));
  // Only whole-number IDs: they go into Prices.lua as table keys. Listed in the last
  // 24 hours counts too: an item sold out now is the tightest of all.
  for (const h of hours) for (const id of [...Object.keys(h.s), ...Object.keys(h.q ?? {})]) if (toId(id)) ids.add(id);

  const stats = new Map();
  for (const id of ids) {
    let units = 0, auctions = 0, gold = 0, active = 0, maxHour = 0;
    for (const h of diffHours) {
      const v = h.s[id];
      if (!v) continue;
      units += v[0]; auctions += v[1]; gold += v[2];
      active += 1;
      maxHour = Math.max(maxHour, v[0]);
    }
    // Scale to a full day by the hours the diffs cover
    const scale = coverage > 0 ? 24 / coverage : 0;
    // Units (k 0) or separate auctions (k 1) bought on a normal day: each baseline day
    // scaled to 24 hours by the hours its diffs cover, like sold24.
    const perDay = (k) => (days.length ? baseline(days.map((d) => ((history.sales[d]?.[id]?.[k] ?? 0) * 24) / history.salesHours[d]), 3) : null);
    const normal = perDay(0), normalAuctions = perDay(1);
    // Usual units listed: each earlier day's average per hour listed, as hist's t= has it.
    const normalListed = baseline(listDays.map((d) => {
      const e = history.days[d]?.[id];
      return e?.[1] > 0 && e[3] != null ? e[3] / e[1] : null;
    }));

    const it = items[id];
    const market = it?.market ?? hours.findLast((h) => h.q?.[id])?.q[id][1] ?? null; // sold out: its last price
    const recent = diffHours.slice(-3).filter((h) => (h.s[id]?.[0] ?? 0) >= Math.max(1, ((normal ?? 0) / 24) * 1.5)).length;
    stats.set(id, {
      id: Number(id),
      sold24: Math.round(units * scale),
      auctions24: auctions,
      gold24: Math.round(gold * scale),
      hoursActive: active,
      maxHourShare: units > 0 ? maxHour / units : 0,
      recentActive: recent,
      normal,
      normalAuctions,
      market,
      price: priceNow[id] ?? (it ? null : market), // sold out now: its last known price
      priceThen: priceThen[id] ?? null,
      qty: it?.qty ?? 0,
      recentQty: hours.slice(-3).map((h) => h.q?.[id]?.[0] ?? 0), // units listed in the last 3 hours
      normalListed,
    });
  }
  return { stats, coverage, baselineDays: days.length, listingDays: listDays.length };
}

// -1 down, 0 steady, 1 up: x against normal, r times either way.
const dir = (x, normal, r) => (x >= r * normal ? 1 : x <= normal / r ? -1 : 0);

// The three lists. Each entry: the item's stats plus `score` (gold at stake: units
// off normal, listed and bought, times the lower of the price now and 24 hours ago),
// `priceChange`, `conf` (0 listings and prices only, 1 early, 2 moderate, 3 strong)
// and `bought24` (null if unknown).
export function trendingLists(history, items, now, S = TREND) {
  const { stats, coverage, baselineDays, listingDays } = itemStats(history, items, now, S);
  const lists = { tightening: [], busy: [], flooding: [] };
  // Nothing at all to compare with yet (a brand-new house): from midnight UTC on, yesterday is.
  if (!listingDays) {
    return { lists, stats, coverage, baselineDays, ready: false, readyAt: Date.parse(dayKey(now) + "T00:00:00Z") + 24 * HOUR };
  }
  const hoursOk = coverage >= S.minHoursOfData;
  const demandRatio = baselineDays === 1 ? S.earlyDemandRatio : S.demandRatio;

  for (const s of stats.values()) {
    const now = s.price ?? s.market;
    if (!now) continue;
    const priceChange = s.price && s.priceThen ? s.price / s.priceThen - 1 : null;
    const p = Math.min(now, s.priceThen ?? now); // a price spike doesn't inflate what's at stake

    // Supply: off its usual amount now and in 2 of the last 3 hours (not one weird hour).
    let supply = 0;
    if (s.normalListed > 0 && Math.max(s.qty, s.normalListed) >= S.minListed) {
      supply = dir(s.qty, s.normalListed, S.supplyRatio);
      if (s.recentQty.filter((q) => dir(q, s.normalListed, S.supplyRatio) === supply).length < 2) supply = 0;
    }
    // Demand: judged with enough hours of data, for items normally bought in many
    // separate auctions. Up only with real money, many separate buys spread over the
    // day and still going; down only for an item with a real market. Else: no clear move.
    const judged = hoursOk && s.normalAuctions >= S.minNormalAuctions;
    let demand = judged ? dir(s.sold24, s.normal, demandRatio) : 0;
    const spreadOk = s.auctions24 >= S.minAuctions24 && s.hoursActive >= S.minHoursActive && s.maxHourShare < S.maxHourShare;
    if (demand === 1 && !(s.gold24 >= S.minGold24 && spreadOk && s.recentActive >= S.persistHours)) demand = 0;
    if (demand === -1 && s.normal * p < S.minNormalGold) demand = 0;
    const normalKnown = hoursOk && s.normal > 0;

    let state = null;
    if (demand === 1) state = supply === 1 ? "busy" : "tightening";
    else if (demand === -1) state = supply === -1 ? null : "flooding"; // both down: quiet
    // No clear demand move (or none to judge): a supply move counts when the price
    // agrees and buyers, where known, haven't gone the other way.
    else if (supply === -1 && priceChange >= S.priceMove && !(normalKnown && s.sold24 < S.buyersStay * s.normal)) state = "tightening";
    else if (supply === 1 && priceChange <= -S.priceMove && !(normalKnown && s.sold24 > S.buyersNoMore * s.normal)) state = "flooding";
    if (!state) continue;

    const score = p * (Math.abs(s.qty - (s.normalListed ?? s.qty)) + (judged ? Math.abs(s.sold24 - s.normal) : 0));
    if (score < S.minStake) continue;
    const conf = !judged ? 0 : baselineDays === 1 ? 1 : baselineDays >= S.strongDays ? 3 : 2;
    lists[state].push({ ...s, bought24: hoursOk ? s.sold24 : null, score, priceChange, conf });
  }
  for (const k of Object.keys(lists)) lists[k] = lists[k].sort((a, b) => b.score - a.score).slice(0, S.topN);
  return { lists, stats, coverage, baselineDays, ready: true };
}

// Compact form for the game: "id,listed,normalListed,bought24,normalBought,pricePermille,conf"
// (empty where not known). Every field is made a whole number here: the entry is
// written into Prices.lua.
export function encodeEntry(e) {
  const pm = (x) => (x == null || !Number.isFinite(x) ? "" : String(Math.round(x * 1000)));
  return [int(e.id), int(e.qty), int(e.normalListed), int(e.bought24), int(e.normal), pm(e.priceChange), int(e.conf)].join(",");
}
