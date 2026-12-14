// Tests for finding the character's auction house (HouseDetect.lua). A wrong answer
// moves every price and advice to another house, so it must only decide when it
// can: own faction's and neutral houses only, enough answers, fresh price data,
// and not during a full scan. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { luaVM } from "./harness.mjs";

const FILES = ["Core.lua", "Gathering.lua", "Trade.lua", "Ledger.lua", "Prices.lua", "HouseDetect.lua"];

// Units listed of six items in four houses. Item 1006 is the same everywhere, so
// the five others are the ones asked about. The logged-in character is Horde.
const QTY = {
  113: { faction: "Horde", listings: 900, qty: [400, 50, 800, 60, 300, 100] },
  114: { faction: "Horde", listings: 100, qty: [60, 900, 70, 700, 45, 100] },
  111: { faction: "Alliance", listings: 950, qty: [150, 200, 250, 3000, 5000, 100] },
  116: { faction: "Blackwater", listings: 50, qty: [2000, 3000, 41, 42, 1500, 100] },
};
const IDS = [1001, 1002, 1003, 1004, 1005, 1006];
const house = (id, updated) => `[${id}] = { name = "House ${id}", faction = "${QTY[id].faction}", updated = ${updated}, listings = ${QTY[id].listings},
  items = { ${IDS.map((item, i) => `[${item}] = "100,90,${QTY[id].qty[i]},0,0"`).join(", ")} } }`;

// The AH search API: SendSearchQuery is counted in QUERIES and answered a moment
// later from LIVE[itemID] = units listed (no answer for items missing from LIVE).
function detectVM({ updated = "NOW", houses = [113, 114, 111, 116] } = {}) {
  const v = luaVM({ files: FILES, before: `
    LootLedgerPrices = { updated = ${updated}, houses = { ${houses.map((id) => house(id, updated)).join(",\n")} } }
    Enum = { AuctionHouseSortOrder = { Price = 0 } }
    QUERIES, LIVE = 0, {}
    C_AuctionHouse.MakeItemKey = function(id) return { itemID = id } end
    C_AuctionHouse.SendSearchQuery = function(key)
      QUERIES = QUERIES + 1
      if LIVE[key.itemID] then C_Timer.After(0.1, function() FIRE("COMMODITY_SEARCH_RESULTS_UPDATED", key.itemID) end) end
    end
    C_AuctionHouse.GetCommoditySearchResultsQuantity = function(id) return LIVE[id] end
    C_AuctionHouse.GetCommoditySearchResultInfo = function() return { unitPrice = 90 } end` });
  // The AH holds what the feed says house `id` holds, for the first `answered` items asked about.
  v.live = (id, answered = 5) => `LIVE = { ${IDS.slice(0, answered).map((item, i) => `[${item}] = ${QTY[id].qty[i]}`).join(", ")} }`;
  v.visit = (seconds = 30) => v.run(`FIRE("AUCTION_HOUSE_SHOW"); ADVANCE(${seconds}); FIRE("AUCTION_HOUSE_CLOSED")`);
  return v;
}

test("house detection: the AH matches one of the character's houses", () => {
  const v = detectVM();
  v.run(v.live(114));
  v.visit();
  assert.equal(v.get("QUERIES"), 5);
  assert.equal(v.get("ns.db.house"), 114);
  assert.equal(v.get("ns.db.houseSource"), "detected");
  assert.equal(v.get("ns.db.houseCheck.clear"), true);
});

test("house detection: a neutral house can be the one", () => {
  const v = detectVM();
  v.run(v.live(116));
  v.visit();
  assert.equal(v.get("ns.db.house"), 116);
});

test("house detection: the other faction's house is never picked, however well it matches", () => {
  const v = detectVM();
  v.run(v.live(111)); // the AH looks exactly like the Alliance house in the data
  v.visit();
  assert.equal(v.get("ns.db.house"), null);
  assert.equal(v.get("ns.db.houseCheck.clear"), false);
  v.run(`H, CONFIRMED, HOW = ns.Prices.House()`);
  assert.equal(v.get("HOW"), "guess");
  assert.equal(v.get("H"), 113, "still the biggest Horde house");
});

test("house detection: too few answers decide nothing, and the next AH visit tries again", () => {
  const v = detectVM();
  v.run(`${v.live(114, 3)}; ns.Prices.SetHouse(113, "detected")`); // 3 of the 5 searches answered, all matching house 114
  v.visit(60);
  assert.equal(v.get("QUERIES"), 5);
  assert.equal(v.get("ns.db.house"), 113, "the house it had stays");
  assert.equal(v.get("ns.db.houseCheck.clear"), false);
  v.run(v.live(114));
  v.visit();
  assert.equal(v.get("QUERIES"), 10);
  assert.equal(v.get("ns.db.house"), 114);
});

test("house detection: 4 of 5 answers are enough", () => {
  const v = detectVM();
  v.run(v.live(114, 4));
  v.visit(60);
  assert.equal(v.get("ns.db.house"), 114);
});

test("house detection: price data older than 6 hours isn't compared with the AH", () => {
  const old = detectVM({ updated: "NOW - 7 * 3600" });
  old.run(old.live(114));
  old.visit();
  assert.equal(old.get("QUERIES"), 0);
  assert.equal(old.get("ns.db.house"), null);
  assert.equal(old.get("ns.db.houseCheck"), null, "not counted as a check: it runs once the data is fresh");
  const fresh = detectVM({ updated: "NOW - 5 * 3600" });
  fresh.run(fresh.live(114));
  fresh.visit();
  assert.equal(fresh.get("ns.db.house"), 114);
});

test("house detection: not during a full scan, and a scan that starts stops it without deciding", () => {
  const v = detectVM();
  v.run(`${v.live(114)}; SCANNING = true; ns.Scan = { Running = function() return SCANNING end, Latest = function() end }`);
  v.visit();
  assert.equal(v.get("QUERIES"), 0, "a scan is running when the AH opens");
  v.run(`SCANNING = false; FIRE("AUCTION_HOUSE_SHOW"); ADVANCE(3); SCANNING = true; ADVANCE(30); FIRE("AUCTION_HOUSE_CLOSED")`);
  assert.ok(v.get("QUERIES") >= 1 && v.get("QUERIES") < 5, "the scan started after the first searches");
  assert.equal(v.get("ns.db.house"), null);
  assert.equal(v.get("ns.db.houseCheck"), null);
  v.run(`SCANNING = false`);
  v.visit();
  assert.equal(v.get("ns.db.house"), 114, "the next visit detects it");
});

test("house detection: a house set by hand is only pointed out, not changed", () => {
  const v = detectVM();
  v.run(`${v.live(114)}; ns.Prices.SetHouse(113, "manual"); SAID = nil; ns.Print = function(msg) SAID = msg end`);
  v.visit();
  assert.equal(v.get("ns.db.house"), 113);
  assert.match(v.get("SAID"), /looks like house 114, but you set house 113/);
});

test("house detection: broken lines in the price data are skipped, not an error", () => {
  const v = detectVM();
  v.run(`${v.live(114, 6)}
    local h = LootLedgerPrices.houses
    h[113].items[1001] = 12                 -- not a string
    h[116].items[1002] = "what,is,this"     -- not numbers
    h[999] = "not a house"
    h[998] = { faction = "Horde" }          -- no items`);
  v.visit();
  assert.equal(v.get("QUERIES"), 4, "the two items with a broken line are not asked about");
  assert.equal(v.get("ns.db.house"), 114);
});
