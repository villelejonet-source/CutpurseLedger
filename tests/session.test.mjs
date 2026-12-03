// Tests for the session (Core.lua, Ledger.lua, Gathering.lua): saved per character,
// kept through a /reload, started over on a real login. Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { luaVM } from "./harness.mjs";

// A session saved two hours ago: 500c income, 7200c of pickpocket coins in 3 tries.
const SAVED = `
  LootLedgerAccountDB = { chars = { ["-Vanish"] = { name = "Vanish", realm = "",
    session = { start = NOW - 7200, inc = 500, exp = 0, bySrc = { other = { inc = 500, exp = 0 } },
                acts = { pickpocket = { copper = 7200, count = 3 } } } } } }
`;
const vm = () => luaVM({ before: SAVED });
const inc = () => "(ns.Ledger.Sum('session'))";
const ppCopper = "ns.Gathering.Sum('pickpocket', 'session').copper";

test("session: a /reload keeps the saved session, and new money adds to it", () => {
  const { run, get } = vm();
  run(`FIRE("PLAYER_ENTERING_WORLD", false, true)`);
  assert.equal(get(inc()), 500);
  assert.equal(get(ppCopper), 7200);
  assert.equal(get("ns.Gathering.Sum('pickpocket', 'session').count"), 3);
  assert.equal(get("ns.Gathering.PerHour('pickpocket')"), 3600, "per hour counts from the original start");
  assert.equal(get("ns.PeriodStart('session')"), get("NOW") - 7200);
  run(`GAIN(100)`);
  assert.equal(get(inc()), 600);
  assert.equal(get("ns.db.session.inc"), 600, "saved, so the next reload has it");
});

test("session: a real login starts a new one", () => {
  const { run, get } = vm();
  run(`FIRE("PLAYER_ENTERING_WORLD", true, false)`);
  assert.equal(get(inc()), 0);
  assert.equal(get(ppCopper), 0);
  assert.equal(get("ns.db.session.start"), get("NOW"));
});

test("session: a client that doesn't say it is a reload starts a new one", () => {
  const { run, get } = vm();
  run(`FIRE("PLAYER_ENTERING_WORLD")`);
  assert.equal(get(inc()), 0);
});

test("session: zoning after a reload doesn't start a new one", () => {
  const { run, get } = vm();
  run(`FIRE("PLAYER_ENTERING_WORLD", false, true)
       FIRE("PLAYER_ENTERING_WORLD", false, false)`);
  assert.equal(get(inc()), 500);
  assert.equal(get(ppCopper), 7200);
});

test("session: /cl session starts a new one, which is saved", () => {
  const { run, get } = vm();
  run(`FIRE("PLAYER_ENTERING_WORLD", false, true); NOW = NOW + 60; ns.ResetSession(); GAIN(40)`);
  assert.equal(get(inc()), 40);
  assert.equal(get(ppCopper), 0);
  assert.equal(get("ns.db.session.start"), get("NOW"));
  assert.equal(get("ns.db.session.inc"), 40);
});

test("session: a character without a saved session gets one at login", () => {
  const { get } = luaVM();
  assert.equal(get("ns.db.session.start"), get("NOW"));
  assert.equal(get("ns.db.session.acts.pickpocket.copper"), 0);
});
