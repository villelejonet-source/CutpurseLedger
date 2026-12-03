// Tests for reading the price feed (Prices.lua). Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { luaVM } from "./harness.mjs";

const FILES = ["Core.lua", "Gathering.lua", "Trade.lua", "Ledger.lua", "Prices.lua"];
const feed = (houses) => `LootLedgerPrices = { updated = 1800000000, region = "eu", ruleset = 2, ${houses} spd = {} }`;

test("C2: a feed line in an unexpected format is ignored, not an error", () => {
  const { get } = luaVM({
    files: FILES,
    before: feed(`houses = { [113] = { name = "Horde", faction = "Horde", updated = 1800000000, listings = 10, days = 3,
                     items = { [2589] = "120,100,40", [2318] = "300,250,20,280,290" } } },`),
  });
  assert.equal(get("ns.Prices.Get(2589).hasAH"), false);
  assert.equal(get("ns.Prices.Get(2318).market"), 300);
});

test("C2: a feed without houses doesn't break House, Status or StatusText", () => {
  const { get } = luaVM({ files: FILES, before: feed("") });
  assert.equal(get("ns.Prices.House()"), null);
  assert.equal(get("ns.Prices.Status().source"), "blizzard");
  assert.match(get("ns.Prices.StatusText()"), /no auction house/);
  assert.equal(get("ns.Prices.Get(2589).hasAH"), false);
});

// Two houses; this Horde character has 10 Light Leather skinned before 3.12 (no saved price).
const TWO_HOUSES = feed(`houses = {
  [113] = { name = "Horde A", faction = "Horde", updated = 1800000000, listings = 900, days = 3, items = { [2318] = "1000,900,50,0,0" } },
  [114] = { name = "Horde B", faction = "Horde", updated = 1800000000, listings = 100, days = 3, items = { [2318] = "2000,1900,50,0,0" } },
},`) + `
  LootLedgerAccountDB = { chars = { ["-Vanish"] = { name = "Vanish", realm = "", acts = { skinning = { items = { [2318] = 10 }, days = {} } } } } }
`;

test("C3: old loot isn't priced from a guessed house; it is once the house is detected", () => {
  const { run, get } = luaVM({ files: FILES, before: TWO_HOUSES });
  assert.equal(get("select(2, ns.Prices.House())"), false); // a guess (house 113)
  assert.equal(get("ns.db.lootPricesFrom"), null);
  assert.equal(get("(ns.db.acts.skinning.lootV or {})[2318]"), null);
  run(`ns.Prices.SetHouse(114, "detected")`);                // detected at the AH: house 114
  assert.equal(get("ns.db.lootPricesFrom"), 1800000000);
  assert.equal(get("ns.db.acts.skinning.lootV[2318]"), 10 * Math.floor(2000 * 0.95));
});

test("C3: with a house already set, old loot is priced at login", () => {
  const { get } = luaVM({ files: FILES, before: TWO_HOUSES + `LootLedgerAccountDB.chars["-Vanish"].house = 113` });
  assert.equal(get("ns.db.acts.skinning.lootV[2318]"), 10 * Math.floor(1000 * 0.95));
});

// Two houses that differ in what's listed, and the AH search API stubbed: every
// SendSearchQuery is counted in QUERIES.
const DETECT = feed(`houses = {
  [113] = { name = "Horde A", faction = "Horde", listings = 900, items = { [2589] = "100,90,400,0,0", [2318] = "100,90,50,0,0" } },
  [114] = { name = "Horde B", faction = "Horde", listings = 100, items = { [2589] = "100,90,60,0,0", [2318] = "100,90,900,0,0" } },
},`) + `
  Enum = { AuctionHouseSortOrder = { Price = 0 } }
  QUERIES = 0
  C_AuctionHouse.MakeItemKey = function(id) return { itemID = id } end
  C_AuctionHouse.SendSearchQuery = function() QUERIES = QUERIES + 1 end
  C_AuctionHouse.GetCommoditySearchResultsQuantity = function() return 0 end
  C_AuctionHouse.GetCommoditySearchResultInfo = function() return nil end
`;

test("C4: closing and reopening the AH quickly runs one probe chain, not two", () => {
  const { run, get } = luaVM({ files: [...FILES, "HouseDetect.lua"], before: DETECT });
  run(`FIRE("AUCTION_HOUSE_SHOW"); ADVANCE(0.5)
       FIRE("AUCTION_HOUSE_CLOSED"); ADVANCE(0.2)
       FIRE("AUCTION_HOUSE_SHOW"); ADVANCE(1.6)`);
  assert.equal(get("QUERIES"), 1);
});

test("C4: closing the AH before the first probe stops detection", () => {
  const { run, get } = luaVM({ files: [...FILES, "HouseDetect.lua"], before: DETECT });
  run(`FIRE("AUCTION_HOUSE_SHOW"); ADVANCE(0.5)
       FIRE("AUCTION_HOUSE_CLOSED"); ADVANCE(30)`);
  assert.equal(get("QUERIES"), 0);
});

// The character's detected house (113) is missing from this hour's feed; only house 114 is there.
const MISSING = `LOOT_ITEM_SELF_MULTIPLE = "You receive loot: %sx%d."; LootLedgerPrices = { updated = NOW, houses = {
  [114] = { name = "Horde Other", faction = "Horde", updated = NOW, listings = 9000, days = 5, items = { [2318] = "99999,90000,500,0,0" } },
} }`;
function missingHouse() {
  const vm = luaVM({ files: FILES, login: false, before: MISSING });
  vm.run(`ITEMS[2318] = { name = "Light Leather", sell = 15 }; LootLedgerAccountDB = { chars = { ["-Vanish"] = { house = 113, houseSource = "detected", lootPricesFrom = 1 } } }; FIRE("PLAYER_LOGIN")`);
  return vm;
}

test("C5: a house missing from this hour's feed is kept, with no prices, not swapped for another house", () => {
  const vm = missingHouse();
  vm.run(`h, conf, how = ns.Prices.House()`);
  assert.equal(vm.get("h"), 113);
  assert.equal(vm.get("how"), "detected");
  assert.equal(vm.get("ns.Prices.Get(2318).hasAH"), false);
});

test("C5: loot gathered meanwhile isn't locked to another house's price", () => {
  const vm = missingHouse();
  vm.run(`FIRE("UNIT_SPELLCAST_SUCCEEDED", "player", "g", 8613); FIRE("LOOT_READY"); FIRE("CHAT_MSG_LOOT", "You receive loot: " .. LINK(2318) .. "x2.")`);
  assert.equal(vm.get("ns.db.acts.skinning.items[2318]"), 2);
  assert.equal(vm.get("ns.db.acts.skinning.lootV[2318]"), null);
});

test("C5: loot is not locked to a guessed house's price either", () => {
  const vm = luaVM({ files: FILES, login: false, before: MISSING });
  vm.run(`ITEMS[2318] = { name = "Light Leather", sell = 15 }; LootLedgerAccountDB = { chars = { ["-Vanish"] = {} } }; FIRE("PLAYER_LOGIN")`);
  vm.run(`h, conf, how = ns.Prices.House()`);
  assert.equal(vm.get("how"), "guess");
  vm.run(`FIRE("UNIT_SPELLCAST_SUCCEEDED", "player", "g", 8613); FIRE("LOOT_READY"); FIRE("CHAT_MSG_LOOT", "You receive loot: " .. LINK(2318) .. "x2.")`);
  assert.equal(vm.get("ns.db.acts.skinning.items[2318]"), 2);
  assert.equal(vm.get("ns.db.acts.skinning.lootV[2318]"), null);
});

test("supply & demand entries: parsed field by field; malformed ones dropped; days of supply now and usually", () => {
  const { get } = luaVM({
    files: FILES,
    before: feed(`houses = { [113] = { name = "Horde", faction = "Horde", updated = 1800000000, listings = 10, days = 3, items = {},
      trending = { ready = true, hoursOfData = 24, baselineDays = 1,
        tightening = { "2318,400,1200,300,100,250,1", "x,1,2", "9,abc", 5, "7,10,,,,,0" }, busy = "not a table",
        flooding = { "2589,900,300,40,,-80,0" } } } },`),
  });
  const T = "ns.Prices.Trending()";
  assert.equal(get(`#${T}.lists.tightening`), 2);
  assert.equal(get(`${T}.lists.tightening[1].normalListed`), 1200);
  assert.equal(get(`${T}.lists.tightening[1].priceChange`), 0.25);
  const dos = (e) => `(function() local d, u = ns.Prices.DaysOfSupply(${e}) return tostring(d) .. "/" .. tostring(u) end)()`;
  assert.equal(get(dos(`${T}.lists.tightening[1]`)), "1.3333333333333/12.0", "400 listed / 300 bought in 24h; usually 1200 / 100");
  assert.equal(get(dos(`${T}.lists.flooding[1]`)), "22.5/nil", "no normal yet: no usual");
  assert.equal(get(dos(`${T}.lists.tightening[2]`)), "nil/nil", "nothing bought: no days of supply");
  assert.equal(get(`${T}.lists.tightening[2].bought24`), null);
  assert.equal(get(`${T}.byItem[2318].def.label`), "Tightening");
  assert.equal(get(`ns.Prices.TREND_LISTS[3].key`), "flooding");
  assert.equal(get(`#${T}.lists.busy`), 0);
  assert.equal(get(`${T}.byItem[2589].list`), "flooding");
});

// Before 3.9 the house was one account-wide setting (ui.house = 113, a Horde house).
const LEGACY = feed(`houses = {
  [113] = { name = "Horde", faction = "Horde", updated = 1800000000, listings = 900, days = 3, items = {} },
  [200] = { name = "Alliance", faction = "Alliance", updated = 1800000000, listings = 500, days = 3, items = {} },
},`) + `
  LootLedgerAccountDB = { ui = { house = 113 }, chars = {
    ["-Vanish"] = { name = "Vanish", realm = "", faction = "Horde" },
    ["-Alty"]   = { name = "Alty", realm = "", faction = "Horde" },
    ["-Paly"]   = { name = "Paly", realm = "", faction = "Alliance", house = 113, houseSource = "manual" },
    ["-Priest"] = { name = "Priest", realm = "", faction = "Alliance", house = 200, houseSource = "detected" },
  } }
`;
const select2 = (get) => get("select(2, ns.Prices.House())");  // confirmed (true) or a guess (false)

test("legacy house: moved once to the characters of its faction, then the old key is gone", () => {
  const { get } = luaVM({ files: FILES, before: LEGACY });
  assert.equal(get("ns.db.house"), 113);
  assert.equal(get("ns.db.houseSource"), "manual");
  assert.equal(get(`ns.acc.chars["-Alty"].house`), 113, "same-faction alt not logged in gets it too");
  assert.equal(get("ns.ui.house"), null);
});

test("legacy house: an other-faction alt that got it by mistake goes back to detection; others are left alone", () => {
  const { get } = luaVM({ files: FILES, before: LEGACY });
  assert.equal(get(`ns.acc.chars["-Paly"].house`), null);
  assert.equal(get(`ns.acc.chars["-Paly"].houseSource`), null);
  assert.equal(get(`ns.acc.chars["-Priest"].house`), 200);
  assert.equal(get(`ns.acc.chars["-Priest"].houseSource`), "detected");
});

test("legacy house: a new character on the other faction doesn't get it", () => {
  const { get } = luaVM({ files: FILES, before: LEGACY + `FACTION = "Alliance"; LootLedgerAccountDB.chars = {}` });
  assert.equal(get("ns.db.house"), null);
  assert.equal(select2(get), false);
});

test("legacy house: '/cl house auto' survives a relog", () => {
  const { run, get } = luaVM({ files: FILES, before: LEGACY });
  run(`ns.db.house, ns.db.houseSource, ns.db.houseCheck = nil, nil, nil`);  // what /cl house auto does
  run(`FIRE("PLAYER_LOGIN")`);
  assert.equal(get("ns.db.house"), null);
  assert.equal(select2(get), false);
});

test("legacy house: without a feed nothing moves yet, and the old key is kept for later", () => {
  const { get } = luaVM({ files: FILES, before: LEGACY + `LootLedgerPrices = nil` });
  assert.equal(get("ns.db.house"), null);
  assert.equal(get("ns.ui.house"), 113);
});

test("sales and history entries that aren't strings read as no data, not an error", () => {
  const { get } = luaVM({
    files: FILES,
    before: feed(`houses = { [113] = { name = "Horde", faction = "Horde", updated = 1800000000, listings = 10, days = 3, items = {},
      sales = { [2589] = 12, [2318] = "5,4,2" }, hist = { [2589] = { "d=1" }, [2318] = "t=10" } } },`),
  });
  assert.equal(get("ns.Prices.Sales(2589)"), null);
  assert.equal(get("ns.Prices.Sales(2318).sold24"), 5);
  assert.equal(get("ns.Prices.History(2589)"), null);
  assert.equal(get("ns.Prices.History(2318).trend"), 0.01);
});

test("sales and history tables that aren't tables read as no data", () => {
  const { get } = luaVM({
    files: FILES,
    before: feed(`houses = { [113] = { name = "Horde", faction = "Horde", updated = 1800000000, listings = 10, days = 3, items = {},
      sales = "broken", hist = 7 } },`),
  });
  assert.equal(get("ns.Prices.Sales(2589)"), null);
  assert.equal(get("ns.Prices.History(2589)"), null);
});

test("the guessed house is remembered for the feed, and worked out again after ClearCache or a new feed", () => {
  const { run, get } = luaVM({ files: FILES, before: TWO_HOUSES });
  assert.equal(get("ns.Prices.House()"), 113);               // the biggest Horde house
  run(`LootLedgerPrices.houses[114].listings = 5000`);
  assert.equal(get("ns.Prices.House()"), 113);               // same feed: remembered
  run(`ns.Prices.ClearCache()`);                             // e.g. "/cl house auto"
  assert.equal(get("ns.Prices.House()"), 114);
  run(`local f = {}; for k, v in pairs(LootLedgerPrices) do f[k] = v end
       f.houses = { [113] = LootLedgerPrices.houses[113] }; LootLedgerPrices = f`);
  assert.equal(get("ns.Prices.House()"), 113);               // a new feed table
  assert.equal(get("ns.Prices.HouseFor({ faction = 'Horde' })"), 113);
});
