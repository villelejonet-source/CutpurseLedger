// Tests for Core.lua: the event bus and item info requests. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { luaVM } from "./harness.mjs";

// Counts item requests to the server and redraws.
const COUNTING = `
  REQUESTS = 0
  C_Item.RequestLoadItemDataByID = function() REQUESTS = REQUESTS + 1 end
  REFRESHES = 0
`;
const vm = () => {
  const v = luaVM({ files: ["Core.lua"], before: COUNTING });
  v.run(`ns.OnRefresh(function() REFRESHES = REFRESHES + 1 end)`);
  return v;
};

test("item info: an item the server can't load is asked for once, with no redraw", () => {
  const { run, get } = vm();
  run(`ns.ItemDetails(99999)`);
  assert.equal(get("REQUESTS"), 1);
  run(`FIRE("GET_ITEM_INFO_RECEIVED", 99999, false); ADVANCE(1)`);
  assert.equal(get("REFRESHES"), 0);
  run(`for i = 1, 5 do ns.ItemDetails(99999); FIRE("GET_ITEM_INFO_RECEIVED", 99999, false); ADVANCE(1) end`);
  assert.equal(get("REQUESTS"), 1);
  assert.equal(get("REFRESHES"), 0);
});

test("item info: an item that arrives but still reads as unknown is asked for at most 3 times", () => {
  const { run, get } = vm();
  run(`for i = 1, 10 do ns.ItemDetails(99999); FIRE("GET_ITEM_INFO_RECEIVED", 99999, true); ADVANCE(1) end`);
  assert.equal(get("REQUESTS"), 3);
  assert.equal(get("REFRESHES"), 3);
});

test("item info: an item that loads is returned, after one redraw", () => {
  const { run, get } = vm();
  assert.equal(get("ns.ItemDetails(2589)"), null);
  run(`ITEMS[2589] = { name = "Linen Cloth", sell = 13 }; FIRE("GET_ITEM_INFO_RECEIVED", 2589, true); ADVANCE(1)`);
  assert.equal(get("REFRESHES"), 1);
  assert.equal(get("ns.ItemDetails(2589).name"), "Linen Cloth");
});

test("event bus: an error in one handler is reported, and the next handler still runs", () => {
  const { run, get } = vm();
  run(`RAN = false
       ns.On("TEST_EVENT", function() error("boom") end)
       ns.On("TEST_EVENT", function(x) RAN = x end)
       FIRE("TEST_EVENT", "second")
       CAUGHT = ERRORS[1]; ERRORS = {}`);
  assert.equal(get("RAN"), "second");
  assert.match(get("CAUGHT"), /boom/);
});

// Refresh batching: data changes redraw once, a moment later; clicks redraw at once.
test("refresh: a burst of data changes redraws once, after REFRESH_DELAY", () => {
  const { run, get } = vm();
  run(`V0 = ns.dataVersion; for i = 1, 20 do ns.Refresh() end`);
  assert.equal(get("REFRESHES"), 0);
  assert.equal(get("ns.dataVersion - V0"), 20);
  run(`ADVANCE(ns.REFRESH_DELAY)`);
  assert.equal(get("REFRESHES"), 1);
  run(`ADVANCE(5)`);
  assert.equal(get("REFRESHES"), 1);
});

test("refresh: RefreshNow draws at once, and the queued redraw doesn't draw again", () => {
  const { run, get } = vm();
  run(`ns.Refresh(); ns.RefreshNow()`);
  assert.equal(get("REFRESHES"), 1);
  run(`ADVANCE(1)`);
  assert.equal(get("REFRESHES"), 1);
});

test("refresh: the ticker's redraw doesn't count as a data change", () => {
  const { run, get } = vm();
  run(`V0 = ns.dataVersion; ns.Redraw(); ADVANCE(1)`);
  assert.equal(get("REFRESHES"), 1);
  assert.equal(get("ns.dataVersion - V0"), 0);
});
