// Tests for the inventory scan (Inventory.lua). Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { luaVM } from "./harness.mjs";

const FILES = ["Core.lua", "Gathering.lua", "Trade.lua", "Ledger.lua", "Prices.lua", "Inventory.lua"];

// A current client: 4 bags + a reagent bag (5), the bank (-1), old bank bag slots
// 5..11, and character bank tabs that reuse IDs 6..11.
const CLIENT = `
  NUM_BAG_SLOTS, NUM_REAGENTBAG_SLOTS, NUM_BANKBAGSLOTS, BANK_CONTAINER = 4, 1, 7, -1
  Enum = { BagIndex = {} }
  for i = 1, 6 do Enum.BagIndex["CharacterBankTab_" .. i] = 5 + i end
  C_Container.GetContainerNumSlots = function(b) return BAGS[b] and 4 or 0 end
  ITEMS[2589] = { name = "Linen Cloth", sell = 13 }
  ITEMS[2318] = { name = "Light Leather", sell = 15 }
  ITEMS[2319] = { name = "Medium Leather", sell = 25 }
  BAGS[0]  = { [1] = { id = 2589, count = 10 } }   -- backpack
  BAGS[5]  = { [1] = { id = 2318, count = 20 } }   -- reagent bag
  BAGS[-1] = { [1] = { id = 2589, count = 3 } }    -- bank
  BAGS[6]  = { [2] = { id = 2319, count = 7 } }    -- first bank tab / bank bag
`;

test("bank scan counts every container once, and not the reagent bag", () => {
  const { run, get } = luaVM({ files: FILES, before: CLIENT });
  run(`FIRE("BANKFRAME_OPENED")`);
  assert.equal(get("ns.db.inv.bags[2589]"), 10);
  assert.equal(get("ns.db.inv.bags[2318]"), 20);
  assert.equal(get("ns.db.inv.bank[2589]"), 3);
  assert.equal(get("ns.db.inv.bank[2318]"), null, "reagent bag items are in bags, not also in the bank");
  assert.equal(get("ns.db.inv.bank[2319]"), 7, "a bank tab is counted once");
  assert.equal(get("ns.Inventory.Count(ns.db, 2318)"), 20);
});

test("alts on another auction house (realm names are empty on Forever) aren't counted as this AH's stock", () => {
  const { run, get } = luaVM({ files: FILES, before: CLIENT + `
    LootLedgerAccountDB = { chars = {
      ["-Vanish"] = { house = 114 },
      ["-Alt"]    = { name = "Alt", realm = "", faction = "Horde", house = 114, inv = { bags = { [2589] = 5 } } },
      ["-Other"]  = { name = "Other", realm = "", faction = "Horde", house = 117, inv = { bags = { [2589] = 50 } } },
      ["-Old"]    = { name = "Old", realm = "", faction = "Horde", inv = { bags = { [2589] = 2 } } },
    } }` });
  run(`FIRE("BAG_UPDATE_DELAYED")`);
  // Vanish 10 + Alt 5 (same house) + Old 2 (no house known yet: same realm and faction) ; not Other's 50
  assert.equal(get("ns.Inventory.AllItems()[2589].total"), 17);
});

// Mail: one stack of Linen Cloth in the inbox. SCANS counts mail scans.
const MAIL = CLIENT + `
  INBOX = { { sender = "Alt", items = { [1] = { id = 2589, count = 5 } } } }
  GetInboxItemLink = function(i, a)
    local it = INBOX[i] and INBOX[i].items and INBOX[i].items[a]
    return it and LINK(it.id)
  end
`;
const mailVM = () => {
  const v = luaVM({ files: FILES, before: MAIL });
  v.run(`SCANS = 0
         local scan = ns.Inventory.ScanMail
         ns.Inventory.ScanMail = function() SCANS = SCANS + 1; scan() end`);
  return v;
};

test("mail: an inbox update with the mailbox shut doesn't touch the saved counts", () => {
  const { run, get } = mailVM();
  run(`ns.db.inv.mail = { [2589] = 5 }; INBOX = {}; FIRE("MAIL_INBOX_UPDATE"); ADVANCE(1)`);
  assert.equal(get("SCANS"), 0);
  assert.equal(get("ns.db.inv.mail[2589]"), 5);
});

test("mail: a burst of inbox updates costs one scan now and one at the end of the gap", () => {
  const { run, get } = mailVM();
  run(`FIRE("MAIL_SHOW")
       for i = 1, 5 do FIRE("MAIL_INBOX_UPDATE") end`);
  assert.equal(get("SCANS"), 1);
  assert.equal(get("ns.db.inv.mail[2589]"), 5);
  run(`ADVANCE(ns.Inventory.MAIL_SCAN_GAP)`);
  assert.equal(get("SCANS"), 2);
  run(`ADVANCE(5)`);
  assert.equal(get("SCANS"), 2);
  run(`FIRE("MAIL_INBOX_UPDATE")`);  // after the gap: at once again
  assert.equal(get("SCANS"), 3);
});

test("mail: closing the mailbox runs a waiting scan, so taken mail isn't counted twice", () => {
  const { run, get } = mailVM();
  run(`FIRE("MAIL_SHOW"); FIRE("MAIL_INBOX_UPDATE")
       INBOX = {}; FIRE("MAIL_INBOX_UPDATE")      -- taken within the gap: waits
       FIRE("MAIL_CLOSED")`);
  assert.equal(get("SCANS"), 2);
  assert.equal(get("ns.db.inv.mail[2589]"), null);
  run(`ADVANCE(1)`);
  assert.equal(get("SCANS"), 2, "the timer doesn't scan again");
});
