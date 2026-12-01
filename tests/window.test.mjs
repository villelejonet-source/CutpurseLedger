// The window header (UI/Window.lua): a "Reload for newer prices" button once the
// loaded prices are an hour old, since WoW reads new price files only on /reload.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { luaVM, ADDON } from "./harness.mjs";

// Every file in .toc order, so the window has its real tabs.
const FILES = fs.readFileSync(path.join(ADDON, "LootLedger.toc"), "utf8")
  .split(/\r?\n/).filter((l) => l.endsWith(".lua")).map((l) => l.replace(/\\/g, "/"));

const feedAged = (mins) => `
  LootLedgerPrices = { updated = NOW - ${mins} * 60, spd = {}, houses = {
    [113] = { name = "Horde", faction = "Horde", updated = NOW - ${mins} * 60, listings = 10, items = {} },
  } }
  RELOADS = 0
  ReloadUI = function() RELOADS = RELOADS + 1 end
  SlashCmdList = {}
  StaticPopupDialogs = {}
  StaticPopup_Show = function() end
  -- WoW's Lua extras the UI files use
  tinsert, tremove = table.insert, table.remove
  wipe = function(t) for k in pairs(t) do t[k] = nil end return t end
  strsplit = function(sep, s) local out = {} for p in (s .. sep):gmatch("(.-)" .. sep) do out[#out + 1] = p end return unpack(out) end
  UISpecialFrames = {}
  IsShiftKeyDown, IsControlKeyDown, IsAltKeyDown = function() return false end, function() return false end, function() return false end
`;

test("prices under an hour old: no reload button", () => {
  const { run, get } = luaVM({ files: FILES, before: feedAged(20) });
  run(`ns.OpenTab("home")`);
  assert.equal(get("ns.reloadButton:IsShown()"), false);
});

test("prices an hour old or more: the button shows, and a click reloads the UI", () => {
  const { run, get } = luaVM({ files: FILES, before: feedAged(75) });
  run(`ns.OpenTab("home")`);
  assert.equal(get("ns.reloadButton:IsShown()"), true);
  run(`ns.reloadButton:GetScript("OnClick")(ns.reloadButton)`);
  assert.equal(get("RELOADS"), 1);
});

// Find the text of rows a tab renders (labels, notes, section titles).
const rowsText = `(function(rows) local out = {} for _, r in ipairs(rows) do
  out[#out + 1] = (r.kind or "") .. ":" .. tostring(r.text or r.label or "") .. "|" .. tostring(r.note or "") end
  return table.concat(out, string.char(10)) end)`;

test("trending wait screen, only for a house with nothing to compare yet: says when the lists come", () => {
  const { run, get } = luaVM({ files: FILES, before: feedAged(20).replace("items = {} },",
    `items = {}, trending = { ready = false, hoursOfData = 3, baselineDays = 0, readyAt = NOW + 86400 } },`) });
  const text = get(`${rowsText}(ns.Views.trending("tightening", nil, "all"))`);
  assert.match(text, /needs a full day of listings first/);
  assert.match(text, /The lists should appear with the first price update after/);
  assert.equal(get(`ns.GetTab("market").choices("tightening")`), null, "no filter dropdown while there's nothing to filter");
  run(`ns.OpenTab("market", "tightening")`); // draws without errors
});

// Light Leather: 400 listed (usually 1200), 300 bought in 24h, price +25%, on Tightening from
// listings and prices (no full day of purchase data yet). Linen: 900 listed, 600 bought (normally
// 200), on no list.
const SUPPLY_FEED = (trending) => feedAged(20).replace("items = {} },", `items = { [2318] = "1000,1000,400,1000,1000", [2589] = "50,50,900,50,50" },
    hist = { [2318] = "d=rs,rs;t=0,rs,,${(1200).toString(36)}" },
    sales = { [2318] = "300,-1,40", [2589] = "600,200,50" },
    trending = ${trending} },`) + `
  ITEMS[2318] = { name = "Light Leather", sell = 5 }
  ITEMS[2589] = { name = "Linen Cloth", sell = 1 }`;
const READY = `{ ready = true, hoursOfData = 24, baselineDays = 0, tightening = { "2318,400,1200,300,,250,0" }, busy = {}, flooding = {} }`;
const rowsFull = `(function(rows) local out = {} for _, r in ipairs(rows) do
  out[#out + 1] = (r.kind or "") .. ":" .. (r.badge and (r.badge.text .. " ") or "") .. tostring(r.text or r.label or "") .. "|" .. tostring(r.note or "") .. "|" .. tostring(r.value or "") end
  return (table.concat(out, string.char(10)):gsub("|c%x%x%x%x%x%x%x%x", ""):gsub("|r", "")) end)`;

test("Market lists: Tightening, Busy and Flooding, each row with listed, bought a day and days of supply", () => {
  const { run, get } = luaVM({ files: FILES, before: SUPPLY_FEED(READY) });
  assert.equal(get(`(function() local s = {} for _, x in ipairs(ns.GetTab("market").subtabs) do s[#s + 1] = x.key end return table.concat(s, ",") end)()`),
    "item,tightening,busy,flooding");
  const text = get(`${rowsFull}(ns.Views.trending("tightening", nil, "all"))`);
  assert.match(text, /From listings and prices; purchase data is rebuilding\./);
  assert.match(text, /row:listings Light Leather\|400 listed \(-67%\) · 300 bought\/day · 1\.3 days of supply · price \+25%\|/);
  // Usually: usual listed / normal bought; in hours under a day; no "(+0%)" under 1%.
  run(`local e = ns.Prices.Trending().lists.tightening[1]; e.listed, e.normalBought, e.normalListed = 100, 302, 3600`);
  assert.match(get(`${rowsFull}(ns.Views.trending("tightening", nil, "all"))`), /\|100 listed \(-97%\) · 300 bought\/day · 8 hours of supply \(usually 12 days\) · price/);
  // The usual in its own unit; nothing listed is "sold out".
  run(`local e = ns.Prices.Trending().lists.tightening[1]; e.listed, e.normalBought, e.normalListed = 10, 100, 280`);
  assert.match(get(`${rowsFull}(ns.Views.trending("tightening", nil, "all"))`), /· 1 hour of supply \(usually 2\.8 days\) ·/);
  run(`ns.Prices.Trending().lists.tightening[1].listed = 0`);
  assert.match(get(`${rowsFull}(ns.Views.trending("tightening", nil, "all"))`), /\|0 listed \(-100%\) · 300 bought\/day \(3x\) · sold out \(usually 2\.8 days\) · price/);
  const busy = get(`${rowsFull}(ns.Views.trending("busy", nil, "all"))`);
  assert.match(busy, /Busy needs it/);
  assert.match(busy, /Nothing here right now/);
  run(`ns.OpenTab("market", "flooding")`); // draws without errors
});

test("a feed from before 3.16 (old list keys) shows empty lists, no errors", () => {
  const { run, get } = luaVM({ files: FILES, before: SUPPLY_FEED(`{ ready = true, hoursOfData = 25, baselineDays = 2, hot = { "2318,12,12,5,-8,-333,6,0" }, cooling = {} }`) });
  assert.equal(get(`#ns.Prices.Trending().lists.tightening`), 0);
  assert.equal(get(`ns.Prices.Trending().byItem[2318]`), null);
  assert.match(get(`${rowsFull}(ns.Views.trending("tightening", nil, "all"))`), /Nothing here right now/);
  run(`ns.OpenTab("market", "tightening")`);
});

test("Market > Item: Supply & demand shows listed vs usual, bought vs normal, days of supply and the item's state", () => {
  const { run, get } = luaVM({ files: FILES, before: SUPPLY_FEED(READY) });
  run(`ns.OpenMarket(2318)`);
  const leather = get(`${rowsFull}(ns.GetTab("market").render("item", nil, "day"))`);
  assert.match(leather, /section:Supply & demand/);
  assert.match(leather, /row:Listed now\|usually ~1200 \(-67%\)\|400/);
  assert.match(leather, /row:Bought on your AH, last 24h\|normal not known yet, 40 separate auctions\|300/);
  assert.match(leather, /row:Days of supply\|listed now \/ bought in the last 24h\|1\.3 days/);
  assert.match(leather, /row:Tightening Price likely to rise: hold, or price higher\|from listings and prices, see the Tightening list/);
  assert.doesNotMatch(leather, /section:Supply\n/);
  run(`ns.OpenMarket(2589)`);
  const linen = get(`${rowsFull}(ns.GetTab("market").render("item", nil, "day"))`);
  assert.match(linen, /row:Bought on your AH, last 24h\|normal ~200\/day \(3x\), 50 separate auctions\|600/);
  assert.match(linen, /row:Days of supply\|[^|]*\|1\.5 days/);
  assert.doesNotMatch(linen, /Tightening|Busy|Flooding|signal/, "on no list: no state row");
});

test("Home: 'Trending, you own' counts owned items on the new lists and opens that list", () => {
  const { run, get } = luaVM({ files: FILES, before: SUPPLY_FEED(READY) });
  run(`ns.Inventory.AllItems = function() return { [2318] = { total = 5, chars = {} } } end
    for _, r in ipairs(ns.GetTab("home").render(nil, "all")) do
      if r.kind == "cards" then for _, c in ipairs(r.cards) do if c.label:find("Trending") then CARD = c end end end
    end
    ns.OpenTab = function(tab, sub) OPENED = tab .. "/" .. tostring(sub) end
    CARD.onClick()`);
  assert.equal(get("CARD.label"), "Trending, you own · 1");
  assert.equal(get("CARD.value"), "Light Leather");
  assert.equal(get("OPENED"), "market/tightening");
});

test("Sell tab has a Crashed list with its own description", () => {
  const { get } = luaVM({ files: FILES, before: feedAged(20) });
  const text = get(`${rowsText}(ns.GetTab("sell").render("CRASH"))`);
  assert.match(text, /section:Crashed  \(0\)/);
  assert.match(text, /dropped hard since yesterday/);
  assert.match(get(`${rowsText}(ns.GetTab("sell").render("ALL"))`), /Net worth on Home also counts/);
});

test("header: a fresh scan shows as the prices' time and hides Reload; an old scan doesn't", () => {
  const { run, get } = luaVM({ files: FILES, before: feedAged(75) });
  assert.match(get("ns.HeaderText()"), /prices 75 min old/);
  assert.equal(get("select(2, ns.HeaderText())"), true);
  run(`ns.acc.scans = { [113] = { t = NOW - 120, items = {} } }; ns.db.house = 113`);
  assert.match(get("ns.HeaderText()"), /prices scanned 2 min ago/);
  assert.equal(get("select(2, ns.HeaderText())"), false, "no Reload while the scan is fresh");
  run(`ns.acc.scans[113].t = NOW - 70 * 60`);
  assert.equal(get("select(2, ns.HeaderText())"), true);
});

test("readable times", () => {
  const { get } = luaVM({ files: FILES, before: feedAged(20) });
  assert.equal(get("ns.Ago(20)"), "just now");
  assert.equal(get("ns.Ago(5 * 60)"), "5 min ago");
  assert.equal(get("ns.Ago(3 * 3600)"), "3 h ago");
  assert.equal(get("ns.Ago(3 * 86400)"), "3 days ago");
});
