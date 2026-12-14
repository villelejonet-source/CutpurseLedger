# Cutpurse Ledger (LootLedger)

## 1. Overview

Cutpurse Ledger is a WoW: Forever addon that records every change in the player's gold and labels where it came from: mob loot, vendor, AH sale, mail, repair, flight and so on. It tracks pickpocketing, skinning, mining, herbalism and fishing. For each activity it counts loot windows, what dropped and what it is worth. It keeps an inventory of all characters (bags, bank, mail) and gives each item an advice: Sell now / List / Hold / Crashed / No AH price / Vendor / Keep. The advice comes with a suggested post price and a chance to sell. The addon never posts, cancels or buys anything. The only exception is a "Buy back" popup the player must click. Prices come from a separate generated data addon, `LootLedger_Prices`, which a GitHub Action in this repo rebuilds every hour from Blizzard's API. They can also come from an in-game AH scan, or from TSM as a fallback.

The in-game name is "Cutpurse Ledger". The folder, saved variables, frame names and slash table still use the old name "LootLedger".

## 2. Target

- **Game:** WoW: Forever (`World of Warcraft\_forever_\Interface\AddOns`), EU region, ruleset "Normal". The Blizzard API namespace is `dynamic-forever-eu`.
- **Interface:** `## Interface: 16001` in [addon/LootLedger/LootLedger.toc](addon/LootLedger/LootLedger.toc). The generated `LootLedger_Prices.toc` uses the same number.
- **Addon version:** `## Version: 3.16.0`, plain text on purpose: `prices.yml` and `addon.yml` read it with `sed`, so it must not become `@project-version@`. Bumping it triggers the CurseForge upload (see §6).
- Code comments say Forever "runs the modern client": `C_Item`, `C_Container`, `C_AuctionHouse`, `TooltipDataProcessor`, and no global `GetItemInfo`. Almost every API call still has a classic fallback branch. **Unsure:** I cannot confirm which retail/classic build Interface 16001 matches. Treat the "unverified on WoW: Forever" notes in the code (§7) as open.

## 3. Architecture

### Repo layout

| Path | What |
|---|---|
| `addon/LootLedger/` | The addon (the only thing that ships to players) |
| `poller/` | Node feed that builds `LootLedger_Prices` (Blizzard AH API, Saddlebag sales, history, trending, fill chances, time of week) and uploads to CurseForge. No npm packages needed at runtime. |
| `tests/` | `node --test` tests that run the real addon Lua in a fengari VM (`tests/harness.mjs`), plus workflow YAML checks |
| `.github/workflows/` | `test.yml` (CI), `prices.yml` (hourly feed + GitHub release), `addon.yml` (CurseForge upload on version bump), `release.yml` (addon-only GitHub release on a `vX.Y.Z` tag, BigWigs packager) |
| `.pkgmeta` | BigWigs packager settings: lifts `addon/LootLedger` to the zip root and ignores every dev file |
| `CHANGELOG.md` | Keep a Changelog; also the release notes for `release.yml` |
| `scripts/update.ps1` | Windows updater for players: downloads the latest release into the AddOns folder |
| `docs/curseforge-description.md`, `media/` | Store page text and logo |

There is no `/Libs` folder, no XML, and no embedded libraries.

### Namespace

Every file starts with `local ADDON, ns = ...` and adds one module table to the shared `ns`. Nothing is global except what WoW needs (see Globals below).

### Load order (.toc) and responsibility

| # | File | Module | Responsibility |
|---|---|---|---|
| 1 | `Core.lua` | `ns.*` helpers | Constants (`ns.GRACE_SECONDS`, `ns.RECENT_MAX`, ...), money and text formatting, item info wrappers (`ns.ItemInfo`, `ns.ItemDetails`, `ns.SellPrice`), day keys and periods, `ns.MakeMovable`/`RestorePosition`, the **event bus** (`ns.On`), init steps (`ns.OnInit`), refreshers (`ns.OnRefresh`/`ns.Refresh`), the saved session (`ns.OnSession`/`ns.ResetSession`/`ns.SessionSeconds`), and `PLAYER_LOGIN` startup and saved-variable setup |
| 2 | `Gathering.lua` | `ns.Gathering` | Gathering and pickpocket activities. Works out which loot belongs to a cast: UNIT_SPELLCAST_SUCCEEDED → loot window → grace period, with fishing's 32 s wait, group shared-coin exclusion and loot-slot filtering. Stores per-activity buckets and values loot. Also imports from PickpocketTracker. |
| 3 | `Trade.lua` | `ns.Trade` | Per-item trade record shared by characters on one realm+faction: sales, posts, returns, vendor sales, purchases. Works out your realized net price (`Realized`, `UnitValue`, `LossRate`), `Results` for the Market tab, `Credit` (splits sales over gatherers), `SameAH` |
| 4 | `Ledger.lua` | `ns.Ledger` | The gold log. Classifies each `PLAYER_MONEY` delta from (a) queued action **flags** set by hooks, (b) which window is open or just closed, (c) vendor sell/buy queues. Records into day totals and the `recent` list. Feeds `ns.Trade` from AH/mail/vendor actions. Handles returned-auction mail. |
| 5 | `Prices.lua` | `ns.Prices` | One lookup for item prices. Reads the `LootLedgerPrices` global (feed), else `TSM_API`, then overlays a newer own scan. Picks the house (`House`, `HouseFor`, `SetHouse`) and parses history, sales, queue, fill, trending and week-hours strings. 5-minute cache, cleared with `ClearCache`. |
| 6 | `Scan.lua` | `ns.Scan` | Full AH scan via `C_AuctionHouse.ReplicateItems`. Reads 2000 listings per frame and allows one scan per 15 min. Saves `scans`/`scanDays` and adds the "Cutpurse scan" button on `AuctionHouseFrame`. |
| 7 | `Inventory.lua` | `ns.Inventory` | Counts items per character and place (bags/bank/mail) and remembers item name/quality/bound in `ns.acc.items`. Also aggregates characters on the same AH. |
| 8 | `Advisor.lua` | `ns.Advisor` | `Decide(id, qty)` returns the action plus a reason. Also: `PostPlan` (suggested price, queue, chance to sell, deposit, vendor floor), `Timing` (weekly patterns), holds with deadlines, the track record (`Score`/`ScoreText`), `InventoryPlan`, `NetWorth`/`UnitWorth` |
| 9 | `Auctions.lua` | `ns.Auctions` | Reads this character's own auctions at the AH (modern or classic API), saves them in `ns.db.auctions`, and `Live()` gives chance and expected-back per auction |
| 10 | `VendorGuard.lua` | (none) | Diffs the vendor buyback list. Selling an item below its AH value prints a warning and shows the `LOOTLEDGER_BUYBACK` popup. |
| 11 | `HouseDetect.lua` | `ns.DetectHouse` | On AH open, sends up to 5 commodity searches and matches quantity and price against the houses in the feed that the character can use (its faction's and the neutral ones). A clear winner becomes `SetHouse(id, "detected")`. It decides nothing with fewer than 4 answers (all of them when fewer were asked), with a feed older than 6 h, or during a full scan; a scan that starts stops it. Runs at most once a day per character, and again after an unclear result. |
| 12 | `Quests.lua` | `ns.Quests` | Builds an itemID → quests index from Questie's `QuestDB` global, 250 quests per frame, 8 s after `PLAYER_ENTERING_WORLD`. Off without Questie. |
| 13 | `Tooltip.lua` | (none) | Adds the advice, prices, trend, timing, sales, trending state, quest use and owned count to item tooltips |
| 14 | `UI/Theme.lua` | `ns.Theme` | Colors (`T.C`), icons, flat-texture drawing helpers, `T.Button` (tab/pill/chip) |
| 15 | `UI/Box.lua` | `ns.box`, `ns.ToggleBox` | Small draggable "TODAY" box: today's profit plus each activity's value today |
| 16 | `UI/Window.lua` | `ns.window`, `ns.RegisterTab`, `ns.OpenTab`, `ns.Views` | Main window (520×600, `LootLedgerWindow`): header, reload button, tabs/subtabs/dropdown, pooled row renderer, line chart, bars |
| 17 | `UI/TabOverview.lua` | `ns.Views.overview` | View, not a tab: earned/spent by source plus "right now" |
| 18 | `UI/TabLog.lua` | `ns.Views.log` | View: the gold log grouped by day |
| 19 | `UI/TabGathering.lua` | `ns.Views.gathering` | View: gathering summary and per-activity pages |
| 20 | `UI/TabTrending.lua` | `ns.Views.trending`, `trendingFilters`, `VsNormal`, `DaysText` | View: Tightening / Busy / Flooding lists with filters |
| 21 | `UI/TabHome.lua` | tab `home` (order 1) | "Do this next" cards, net worth, profit for the period |
| 22 | `UI/TabEarnings.lua` | tab `earnings` (order 2) | Subtabs Summary (overview plus gathering summary), one per activity, and Gold log |
| 23 | `UI/TabInventory.lua` | tab `sell` (order 3) | Sell tab: advice list by filter, this character's auctions, track record line |
| 24 | `UI/TabMarket.lua` | tab `market` (order 4), `ns.OpenMarket` | Item subtab (chart, movement, day-by-day, weekly pattern, time of week, posting, results, supply & demand) plus the trending lists. Weekly pattern and time of week show a grey "early look" (what the feed has measured, and when a pattern is first judged) until the feed marks them reliable; the advice never uses it. Alt+click hook. |
| 25 | `Slash.lua` | `SlashCmdList.LOOTLEDGER` | Slash commands |

Files read other modules either at load time or at runtime. **Load-time dependencies that fix the order:**

- `Ledger` reads `ns.Gathering.ACTIVITIES` while loading.
- `VendorGuard` captures `ns.Advisor`, `HouseDetect` captures `ns.Prices`, and `Slash` captures `ns.Gathering`.
- UI files capture `ns.Theme`. `Window.lua` creates `ns.Views`.
- `TabEarnings` captures `ns.Views`, but reads `V.overview`/`V.gathering`/`V.log` only when it renders.

### How modules communicate

- **Event bus:** `ns.On(event, fn)` adds a handler on one shared frame. It registers the event once, inside a `pcall`, so events the client lacks are skipped. Handlers run in registration order, which is .toc order. Each runs through `xpcall(fn, ns.ReportError, ...)`: an error goes to the game's error handler (`geterrorhandler()`, so the Lua error window or BugSack) and the later handlers still run. The item tooltip post-call is protected the same way.
- **Init:** `ns.OnInit(fn)` steps run in .toc order inside `PLAYER_LOGIN`, after `ns.acc`/`ns.db`/`ns.ui` exist.
- **Refresh:** refreshers registered with `ns.OnRefresh` are the window (only while shown) and the box (only while shown).
  - `ns.Refresh()` means "data changed". It raises `ns.dataVersion` and schedules one redraw `ns.REFRESH_DELAY` (0.1 s) later, so a burst of events costs one redraw.
  - `ns.RefreshNow()` redraws at once. It's used for window `OnShow`, tab/subtab/dropdown clicks and the first draw at login. `ns.OpenTab` draws once (through `OnShow`, or `RefreshNow` if the window is already open).
  - `ns.Redraw()` schedules a redraw without a data change. The 10 s `C_Timer.NewTicker` uses it.
  - `ns.DataChanged()` only raises `ns.dataVersion`. `Prices.ClearCache` calls it.
  - `Advisor.InventoryPlan()` and `NetWorth()` reuse their last result (a shared table: read it, don't change it) until `ns.dataVersion` moves or it is 60 s old (`REUSE_SECONDS`). Code that changes saved data those two read must call `ns.Refresh()` or `ns.DataChanged()`.
- **Session:** "since you logged in", saved in `ns.db.session` so a `/reload` (or the Reload button) keeps it. `PLAYER_LOGIN` loads the saved one, and the first `PLAYER_ENTERING_WORLD` after login starts a new one unless `isReloadingUi` is true. Later ones (zoning) change nothing. `ns.OnSession(fn)` steps (Ledger, Gathering) get the session table, both a new one and a loaded one, fill in what is missing and point their module at it. Durations use `time()` (`ns.SessionSeconds()`), not `GetTime()`.
- **Item info:** `GET_ITEM_INFO_RECEIVED` for items asked for through `ns.ItemDetails` schedules one refresh 0.5 s later. Each item is requested at most 3 times per session, and never again once the server answers `success == false`, so an item that never loads can't cause a redraw loop.
- **Direct calls** between modules through `ns.<Module>`. Optional modules are guarded, e.g. `ns.Quests and ns.Quests.Level(id)`.
- **Tabs** register themselves with `ns.RegisterTab({ key, label, order, subtabs?, periods?, choices?, render })`. `render` returns a list of row specs (`title`, `tiles`, `section`, `row`, `note`, `cards`, `chart`, `bars`, `space`). See the header comment in `UI/Window.lua`. Rows with `itemID` show the item tooltip on hover and open the Market tab on click.

### Globals the addon defines or reads

- Defines: `LootLedgerAccountDB`, `LootLedgerDB` (saved variables), frames `LootLedgerWindow`, `LootLedgerBox`, `CutpurseLedgerScanButton`, `StaticPopupDialogs.LOOTLEDGER_BUYBACK`, `SLASH_LOOTLEDGER1..5`, `SlashCmdList.LOOTLEDGER`. It also inserts into `UISpecialFrames`.
- Reads: `LootLedgerPrices` (from `LootLedger_Prices`), `PickpocketTrackerDB`, `TSM_API`, `QuestDB` (Questie).

## 4. Events and frames

Every event goes through `ns.On` (one hidden frame in Core.lua).

| Event | File: what it does |
|---|---|
| `PLAYER_LOGIN` | Core: set up saved variables, run init steps, first refresh, start the 10 s ticker |
| `PLAYER_ENTERING_WORLD` | Core (first one after login only): keep the saved session on a `/reload`, else start a new one. Quests: build the Questie index after 8 s |
| `GET_ITEM_INFO_RECEIVED` | Core: debounced refresh for items requested by `ns.ItemDetails`; `success == false` stops further requests for that item |
| `PLAYER_MONEY` | Ledger: classify and record the delta, feed Trade/Gathering |
| `CHAT_MSG_MONEY` | Gathering (first): shared-loot coins are taken back or kept out. Ledger (second): relabel "other" as loot, or set a `loot` flag. |
| `CHAT_MSG_LOOT` | Gathering: credit items looted during an activity |
| `UNIT_SPELLCAST_SUCCEEDED` | Gathering: start crediting a tracked activity |
| `UNIT_SPELLCAST_CHANNEL_STOP` | Gathering: fishing channel ended without a catch |
| `LOOT_READY`, `LOOT_OPENED`, `LOOT_CLOSED` | Gathering: loot window state. Ledger: `loot` context. |
| `MERCHANT_SHOW/CLOSED`, `MAIL_SHOW/CLOSED`, `AUCTION_HOUSE_SHOW/CLOSED`, `TRAINER_SHOW/CLOSED`, `TAXIMAP_OPENED/CLOSED`, `TRADE_SHOW/CLOSED`, `BANKFRAME_OPENED/CLOSED` | Ledger: open/closed context, registered in a loop from `CONTEXT_EVENTS`. `MERCHANT_SHOW` also clears the vendor queues. |
| `QUEST_TURNED_IN` | Ledger: `quest` flag |
| `MAIL_INBOX_UPDATE` | Ledger: settle returned-auction clicks. Inventory: rescan mail, only while the mailbox is open, at most once per `I.MAIL_SCAN_GAP` (0.5 s; updates within the gap queue one scan at its end). |
| `MAIL_CLOSED` | Ledger: forget pending returns. Inventory: run a queued mail scan at once. |
| `BAG_UPDATE_DELAYED` | Inventory: rescan bags (and the bank if it is open) |
| `BANKFRAME_OPENED/CLOSED`, `PLAYERBANKSLOTS_CHANGED` | Inventory: bank scan |
| `MERCHANT_SHOW`, `MERCHANT_UPDATE` | VendorGuard: buyback list snapshot and diff |
| `MERCHANT_CLOSED` | VendorGuard: hide the buy-back popup and drop waiting offers |
| `AUCTION_HOUSE_SHOW` | Scan: add the button. HouseDetect: detect the house. Auctions: query owned auctions. |
| `AUCTION_HOUSE_CLOSED` | Scan: stop a running scan. HouseDetect: stop detection. |
| `ADDON_LOADED` (`Blizzard_AuctionHouseUI`) | Scan: add the button |
| `REPLICATE_ITEM_LIST_UPDATE` | Scan: start reading results |
| `COMMODITY_SEARCH_RESULTS_UPDATED` | HouseDetect: collect probe results |
| `OWNED_AUCTIONS_UPDATED` (modern) / `AUCTION_OWNED_LIST_UPDATE` (classic) | Auctions: read own auctions |
| `AUCTION_HOUSE_AUCTION_CREATED` | Auctions: query again after a post |

**Secure hooks.** All are `hooksecurefunc` post-hooks, through `ns.Hook`, which skips names the client lacks:

- Ledger:
  - `C_Container.UseContainerItem`, or global `UseContainerItem`: repair mode, or queue a vendor sale.
  - `PickupInventoryItem`, `RepairAllItems`: repair.
  - `BuyMerchantItem`, `BuybackItem`: vendor purchases.
  - `TakeTaxiNode`, `BuyTrainerService`, `PurchaseSlot`: flight, training, bank slot.
  - Classic AH: `PostAuction`, `StartAuction`, `PlaceAuctionBid`.
  - `C_AuctionHouse.PostItem`, `PostCommodity`, `StartCommoditiesPurchase`, `ConfirmCommoditiesPurchase`, `PlaceBid`.
  - Mail: `TakeInboxMoney`, `AutoLootMailItem`, `TakeInboxItem`.
- TabMarket: `HandleModifiedItemClick` (Alt+click opens Market).
- Tooltip: `TooltipDataProcessor.AddTooltipPostCall(Enum.TooltipDataType.Item)` on `GameTooltip`/`ItemRefTooltip`. Fallback: `HookScript("OnTooltipSetItem")`.

**Timers and OnUpdate:**

- OnUpdate:
  - Scan button: throttled to 0.25 s, updates text and progress.
  - Window scrollbar thumb: does work only while dragging.
- `C_Timer.After` / `NewTimer`:
  - Gathering: loot grace and timeouts, with a token.
  - Ledger: post-flag expiry.
  - Scan: chunked reading and a 60 s timeout.
  - HouseDetect: query pacing.
  - Quests: chunked index build.
  - Inventory: the queued mail scan (end of the 0.5 s gap).
  - Core: the batched redraw (`ns.Redraw`, 0.1 s) and the item-info redraw (0.5 s).
  - VendorGuard: the next queued buy-back offer, shown one frame after the popup hides.
- `C_Timer.NewTicker(10)`: `ns.Redraw` (no data change).

**Slash commands** (`/cutpurse`, `/cl`, `/ll`, `/lootledger`, `/pp`):

| Command | Does |
|---|---|
| (none) | toggle the window |
| `home`, `overview` | Home tab |
| `earnings`, `log` | Earnings > Summary / Gold log |
| `inventory`, `inv`, `sell` | Sell tab (All / Sell now) |
| `gathering`, `<activity key>` | Earnings > Summary / that activity |
| `trending` | Market > Tightening |
| `market [link\|name]` | Market tab, optionally an item |
| `house`, `house <id>`, `house auto` | list houses / set manually / back to auto-detect |
| `scan` | start a full AH scan |
| `worth`, `networth` | print net worth |
| `box` | toggle the box |
| `session` | reset the session |
| `reset` | wipe this character's `acts` and `ledger` (no confirmation) |
| `debug mail`, `debug trade` | diagnostics |

## 5. Saved variables

`## SavedVariables: LootLedgerAccountDB` and `## SavedVariablesPerCharacter: LootLedgerDB`.

### `LootLedgerAccountDB` (account-wide)

At runtime `ns.acc` = this table, `ns.ui` = `ns.acc.ui`, and `ns.db` = `ns.acc.chars[key]` for the logged-in character.

```
chars[realm .. "-" .. name] = {        -- realm is "" on Forever, so keys look like "-Vanish"
  name, realm, class, faction, realmLabel, gold, lastSeen,
  acts[activityKey] = {                 -- pickpocket | skinning | mining | herbalism | fishing
    copper, value (vendor value), count, empty, best,
    items[id] = n, names[id] = name, lootV[id] = copper, lootN[id] = n,
    days["YYYY-MM-DD"] = { copper, value, count, empty, items, lootV, lootN } },
  ledger = { days["YYYY-MM-DD"][source] = { inc, exp },
             recent = { { t, a (signed copper), s (source), n?, id?, q? }, ... } },  -- newest first, max 300
  inv = { bags[id]=n, bank[id]=n, mail[id]=n, scanned = { bags, bank, mail } },
  auctions = { t, list = { { id, n, unit, lo, hi } } },
  house, houseSource ("detected"|"manual"), houseCheck = { at, clear },
  lastScanAt, importedPickpocket, lootPricesFrom,
  session = { start (time()), inc, exp, bySrc[source] = { inc, exp },     -- this session (see §3 Session)
              acts[activityKey] = { copper, value, count, empty, items, lootV, lootN } },
}
ui = { period, boxShown, boxPos, winPos, marketItem, marketRecent, house (legacy, pre-3.9; removed once migrated) }
items[id] = { name, quality, bound }
trade[realm .. "|" .. faction] = {
  items[id] = { sales = { { t, n, net, vendor? } }, lost = { { t, n, dep } }, posts = { { t, n, dep } },
                tot = { soldN, soldNet, lostDep, boughtN, boughtCost, vendN, vendNet, ahN, unknownNet? } },
  unmatched = { { t, name, n, net } },  -- max 50
  since }
holds[id]  = { start, kind ("dip"|"rising"), seen }
advice[house][id]["YYYY-MM-DD" UTC] = "S" | "L" | "H,<target>,<ends>"
scans[house]          = { t, listings, n, items[id] = "market,min,qty" }
scanDays[house][day]  = { [id] = market }
```

`house` is the feed's house ID, or `0` when there is no feed.

### `LootLedgerDB` (per character)

Legacy only. It is read once at login for the v2 migration and then set to `nil`, so it is always saved as nil.

### Defaults (set in Core's `PLAYER_LOGIN` and in `OnInit` steps)

- `ui.boxShown = true`, `ui.period = "today"`, `ledger = { days = {}, recent = {} }`, `acts = {}`.
- `inv = { scanned = {} }`, `acc.items = {}`.
- `session = { start = time() }` when the character has none; Ledger and Gathering fill in their parts.
- Other tables are created on first write.

### Retention and trimming

| Data | Kept |
|---|---|
| `ledger.recent` | 300 entries |
| `trade` sales and lost | 120 days |
| `trade` posts | 40 days |
| `trade` unmatched | 50 entries |
| `scanDays` | 14 days |
| `advice` | 30 days (pruned at login) |
| `holds` | forgotten 24 h after the later of last-advised and the hold's end |

`ledger.days` and `acts.days` are never trimmed.

### Migrations

| Where | What |
|---|---|
| Core | v2.x per-character `LootLedgerDB.acts`, `boxPos`, `winPos`, `boxShown`, `importedPickpocket` move into the account store. `LootLedgerDB` is then cleared. |
| Gathering | One-time import of `PickpocketTrackerDB` into the `pickpocket` bucket (flag `importedPickpocket`) |
| Gathering | Days from before 3.3 get `items`, and buckets/days from before 3.12 get `lootV`/`lootN`, lazily in `G.Bucket` / `G.Day` |
| Gathering | `G.LockOldLoot` (3.12): gives loot without a saved price today's AH price after the cut, once. It runs only when the house is detected or manual, never a guess. Flag: `lootPricesFrom`. It is called again from `Prices.SetHouse`. |
| Prices | Pre-3.9 account-wide `ui.house`: once per account, copied as manual to every saved character of that house's faction (any faction for a neutral house) that has no house yet, then `ui.house` is set to nil. Other-faction characters that earlier versions gave it (same house, manual) go back to detection. Waits for a later login if the house isn't in the feed. Loot already locked at a wrong house's prices (`lootPricesFrom`) is left as is. |
| Prices | Feeds from before 3.16 have other trending keys. They read as empty lists. |

## 6. Dependencies

- **No embedded libraries.** There is no `/Libs` folder and no Ace, LibStub, LibDataBroker or similar.
- `## OptionalDeps: LootLedger_Prices, QuestieDB, Questie, TradeSkillMaster, PickpocketTracker`:
  - `LootLedger_Prices`: the generated data addon (`Prices.lua` sets `LootLedgerPrices`). Format is documented in the header that `poller/ah.mjs` writes: `houses[id] = { name, faction, updated, listings, days, dayLabels/weekLabels/monthLabels, week, items, hist, queue, steady, sales, fill?, trending }`, and `spd`. The house block is checked as plain data (`isHouseBlock` in `poller/feed.mjs`) because players' clients run it as code.
  - Questie / QuestieDB: optional quest-item index through `QuestDB.GetAllIds` / `QuestDB.Get`
  - TradeSkillMaster: price fallback through `TSM_API.GetCustomPriceValue` when there is no feed
  - PickpocketTracker: old addon, one-time data import
- Dev only (`package.json`): `fengari` (Lua VM for tests), `luaparse` (Lua 5.1 syntax check in CI), `yaml` (workflow tests). Feed tests need no packages.
- **Release:**
  - `prices.yml` runs hourly. It tests, builds the feed, and publishes a GitHub release zip with both folders and the current `addon/LootLedger` from main. It also uploads the prices to CurseForge.
  - `addon.yml` uploads the addon to CurseForge when `## Version` changes on main.
  - `release.yml` runs on a plain version tag (`v3.17.0`, not the hourly `v3.16.0-202612010635`). It checks that the tag matches `## Version`, runs the tests, builds the zip with the BigWigs packager (`.pkgmeta`), publishes a GitHub release with `CHANGELOG.md` as notes, then hands "latest" back to the newest hourly release so `scripts/update.ps1` keeps getting the prices. CurseForge/Wago upload in it is commented out; turning it on means turning `addon.yml` off.
  - The hourly prune in `prices.yml` deletes only hourly releases, so version releases stay.

## 7. WoW constraints

- **Combat lockdown:** nothing checks `InCombatLockdown` or `PLAYER_REGEN_*`. The addon creates no secure or protected frames and calls no protected functions itself, so combat has not needed handling. The window, box and tooltips are plain frames.
- **Protected / hardware-event calls:**
  - `BuybackItem` runs from the StaticPopup's Accept click, and `ReloadUI()` from the header button. The popup offers the stack with the same link and size; it is hidden when the merchant closes, and offers queue one at a time.
  - `C_AuctionHouse.ReplicateItems` runs from the Scan button or `/cl scan`.
  - `C_AuctionHouse.SendSearchQuery` (HouseDetect) runs from `C_Timer` callbacks, not a hardware event. It is `pcall`'d and detection just stops if it fails. **Unsure** whether Forever requires a hardware event for it. Starting a full scan (`ReplicateItems`) while these searches run leaves some unanswered (seen in game), which is why detection needs 4 answers and stops for a scan.
  - `QueryOwnedAuctions` / `GetOwnerAuctionItems` are `pcall`'d.
- **Taint:** only `hooksecurefunc` post-hooks and `TooltipDataProcessor` post-calls are used, with no replaced globals. Hooks must stay side-effect-only, must not error, and must not call protected APIs. The one global table written is `StaticPopupDialogs.LOOTLEDGER_BUYBACK` plus `tinsert(UISpecialFrames, ...)`.
- **API differences handled in code (modern first, classic fallback):**
  - `C_Item.GetItemInfo` vs `GetItemInfo` (`ns.ItemInfo`)
  - `C_Spell.GetSpellInfo`
  - `C_Container.*` vs global container API
  - `GetProfessions` vs `GetSkillLineInfo`
  - Modern `C_AuctionHouse` vs classic AH API (posts, bids, owned auctions)
  - `TooltipDataProcessor` vs `OnTooltipSetItem`
  - `CreateLine` (charts fall back to dots)
  - `SetColorTexture` vs `WHITE8X8` + vertex color
  - `BackdropTemplateMixin`
  - Reagent bag and `Enum.BagIndex.CharacterBankTab_*` (bank list deduplicated against bags)
- **Forever specifics in code:**
  - `GetRealmName()` returns `""`, so character keys use `""` and `realmLabel` comes from `GetNormalizedRealmName`.
  - The game does not say which AH you are at, hence HouseDetect.
  - New feed prices load only at login or `/reload`, hence the Reload button once the feed is 60+ min old.
- **Marked unverified on WoW: Forever in comments:**
  - `ReplicateItems` exists and what it includes; `GetReplicateItemInfo` buyout is per stack (Scan.lua).
  - Which owned-auctions API exists; modern `buyoutAmount` is per unit; whether `GetOwnedAuctionInfo` counts from 1; time-left bands assume 24 h max (Auctions.lua).
  - `C_Item.GetItemID` may throw on an empty location (Ledger.lua).
  - `GetInboxInvoiceInfo`: the code reads the 11th return as the count; modern docs put it 10th with a boolean 11th. A non-number reads as "count unknown" (Ledger.lua `L.Invoice`).
  - `PLAYER_ENTERING_WORLD` passes `isInitialLogin, isReloadingUi` (Core.lua). If it doesn't, every `/reload` starts a new session.
  - `CalculateCommodityDeposit(id, 2, 1)` with `2` = 24 h (Advisor.lua). The fallback deposit estimate is 15 % of vendor price per 12 h.
- **Locale:**
  - Chat and mail parsing turns GlobalStrings into patterns (`ns.ToPattern`), so it follows the client language.
  - **Exception:** AH outbid-refund mail is spotted by sender name containing "Auction", which works on English clients only. Other locales log it as "Mail received".
  - Activities match by spell ID first, then by localized spell name.
- **Money attribution is time-based:** flags expire after `ns.FLAG_TTL` (3 s) or 10 s for AH actions. Window contexts stay active for `ns.CONTEXT_GRACE` (2.5 s) after closing. Gathering waits `ns.OPEN_TIMEOUT` (2 s) + `ns.GRACE_SECONDS` (1.5 s), or 32 s for fishing. Changing any of these changes attribution.
- **Performance:**
  - Long work is split across frames: scan 2000 listings per frame, Questie 250 quests per frame.
  - Price lookups are cached for 5 min. History, trending and week-hours are cached by source string.
  - `Trade.LossRate` is cached per store and day.
  - Redraws are batched: many `ns.Refresh()` calls in 0.1 s cost one redraw.
  - The box only computes while shown. It's shown by default and recomputes on every redraw.
  - `InventoryPlan`/`NetWorth` are reused between redraws until data changes or 60 s pass, so the 10 s ticker doesn't recompute every owned item's advice.
  - `NetWorth` adds up owned counts once (`Inventory.AllItems`) and values each item once per house (`UnitWorth(id, house, qty)`), instead of calling `Inventory.Total` for every item of every character.
  - Mail is rescanned only while the mailbox is open, at most every 0.5 s.
  - The sorted house list and the guessed house (per faction) are remembered per feed table in `Prices.lua`, and cleared by `ClearCache`.

## 8. Conventions

- **File header:** `-- Cutpurse Ledger: <topic>` and a plain-language explanation of what the file does and why, then `local ADDON, ns = ...`, then `local X = {}; ns.X = X`.
- **Naming:** module tables are short single letters or abbreviations locally (`G`, `L`, `P`, `A`, `I`, `S`, `Q`, `Tr`, `Au`, `T`, `C`). Public functions are PascalCase on the module (`P.Get`, `A.Decide`). Locals are PascalCase functions and camelCase variables. Tunables live in an UPPER_CASE constant or a `SETTINGS` table at the top of the file (`A.SETTINGS`, `Tr.SETTINGS`, `S.THROTTLE`). Saved-data keys are short (`t`, `a`, `s`, `n`, `q`).
- **Style:** 2-space indent, Lua 5.1 (CI parses with `luaVersion: "5.1"`). Comments explain intent and edge cases in plain English. Each data structure is documented in a comment next to its code. Money is integer copper. Days are local `YYYY-MM-DD` from `ns.DayKey`, except the advice track record and feed series, which are UTC.
- **Defensive API use:** check that a function exists before calling it (`if C_X and C_X.Fn then`), `pcall` anything that may throw or that reads third-party data (Questie, TSM), and treat malformed feed strings as "no data", never as an error (check `type(s) == "string"` before `s:match`). WoW's `xpcall` passes extra arguments (`xpcall(fn, handler, ...)`); plain Lua 5.1's doesn't, but the addon only runs in WoW and the tests run Lua 5.3.
- **User-facing text:** plain, short, no jargon. Use `ns.Print` for chat, `ns.Money`/`ns.Signed` for amounts, and `ns.Theme` colors.
- **Adding a feature:**
  1. Data or logic goes in its own file (or the matching module), exposed as `ns.<Module>`. Listen with `ns.On`, initialize saved data in `ns.OnInit` with `x = x or {}`, and call `ns.Refresh()` after changing data.
  2. Add the file to `LootLedger.toc` after anything it captures at load time. Add it to `tests/harness.mjs` callers if tests need it. `window.test.mjs` reads the .toc order.
  3. UI: a new tab is `ns.RegisterTab({...})` in `UI/Tab<Name>.lua` and returns row specs, so `Window.lua` needs no change. A page shown inside another tab is registered as `ns.Views.<name>`.
  4. New saved fields: lazy default, and a migration in an `OnInit` step if old data needs converting. Document the shape in §5.
  5. Add tests in `tests/<area>.test.mjs` using `luaVM({ files: [...] })` and the stubs (`GAIN`, `FIRE`, `ADVANCE`, `INBOX`, `BAGS`, ...). Errors the addon catches and reports land in `ERRORS`, and `run()` rethrows them, so they still fail the test.
- **Checks today:** `npm test` (runs `node --test poller/*.test.mjs tests/*.test.mjs`, 334 tests passing at the time of writing) plus the luaparse syntax step in `.github/workflows/test.yml`. There is no `make check` yet.

## 9. Known issues / open questions

- **README is out of date.** It lists window tabs "Overview, Gold log, Inventory, Gathering, Market". The real tabs are Home, Earnings (Summary / activities / Gold log), Sell and Market (Item / Tightening / Busy / Flooding).
- **File names don't match tabs.** `TabOverview`, `TabLog`, `TabGathering` and `TabTrending` are views inside other tabs. `TabInventory.lua` is the Sell tab.
- **Stale comment.** The `Prices.lua` header says the feed is "copied in by scripts/sync.ps1". That script is not in this repo (only `scripts/update.ps1`).
- **Trade store key vs `Trade.SameAH`.** The store is keyed by `realm|faction`, and realm is `""` on Forever. So characters of one faction share one trade record even if they use different auction houses. `SameAH`, `Inventory.RealmChars` and `Credit` instead compare `ch.house` when both characters have one. Unclear whether that is intended.
- **`/cl reset` has no confirmation.** It only clears `acts` and `ledger` for this character. Trade record, holds, advice, inventory and scans stay, and `importedPickpocket` / `lootPricesFrom` stay set.
- **Unused saved field.** `acts[*].value` and `days[*].value` (vendor value of loot) are accumulated and summed in `G.Sum`, but nothing reads them. Displayed value comes from `G.Value` (copper + `ItemsValue`).
- **Side effects in "read" functions.** `Advisor.Decide` writes `ns.acc.holds` (via `Hold`), and `Advisor.InventoryPlan` writes `ns.acc.advice`. Both run from tooltips and renders, including every 10 s while the window is open.
- **Old slash aliases may collide.** `/pp` and `/ll` are kept for old habits. `/pp` may collide with the old PickpocketTracker addon if both are installed (unverified).
- **AH refunds on non-English clients** are logged as "Mail received" (see §7).
- **Unused parameter.** `G.ClaimMoney(delta)` ignores `delta`.
- **`LootLedgerDB`** is still declared as a per-character SavedVariable but only exists for migration.
- **Interface 16001 and all "unverified on WoW: Forever" API notes** in §7 are open questions. Confirm in game before relying on them.

## Workflow rules (follow in every session)
1. For anything beyond a trivial fix, describe the planned changes and wait for approval before coding.
2. Keep changes focused on the current task; no unrelated refactors. Never modify /Libs.
3. Once `make check` exists, run it before finishing; it must pass.
4. Keep this file current: if a task changes architecture, file structure, events, saved variables, dependencies, or reveals a new WoW API gotcha, update the relevant section of CLAUDE.md in the same task. This file describes how the addon works now. It is not a history log.
5. Add an entry to CHANGELOG.md for every user-facing change (once it exists).
6. End every task with an in-game test checklist: exact steps to verify in WoW.
7. Never commit; I commit after testing in-game.
