# Changelog

All notable changes to Cutpurse Ledger are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

How to release: move the `[Unreleased]` entries under a new version heading, bump
`## Version:` in `addon/LootLedger/LootLedger.toc` to the same number, push, then
push a tag `vX.Y.Z`. The Release workflow builds the zip from that tag.

## [Unreleased]

### Added

- **Early look at weekly patterns:** in the Market tab, Weekly pattern and Time
  of week no longer stay empty until a pattern is proven. They show what has
  been measured so far in grey, how far along the data is, and around which day
  a pattern is first judged. The sell advice still uses proven patterns only.

### Fixed

- **Wrong auction house detected:** the addon could switch a character to
  another auction house, even the other faction's, when you started a scan
  right after opening the AH or when the price data was old. Prices and advice
  then came from that house, and a fresh scan looked a day old. Detection now
  only considers auction houses your character can use, needs 4 of its 5
  searches answered, skips price data older than 6 hours, and doesn't run
  during a scan. If your house is wrong now, type `/cl house` to see the list
  and `/cl house <number>` to set it.
- **Auction house setting from before 3.9:** it is now moved once, only to
  characters of that house's faction, and then removed. New characters and
  characters on the other faction no longer get it, and `/cl house auto` now
  stays on automatic detection after a relog. Characters on the other faction
  that got it by mistake go back to automatic detection.
- **Window redrawing twice a second** while a Market list showed an item the
  game can't load. Such items are now asked for a few times at most.
- **Gold labelled as mob loot by mistake:** after pickpocketing or gathering
  coins, a quest reward or mail money in the next few seconds could be logged
  as mob loot.
- **One error no longer breaks other features:** an error in one part of the
  addon is reported once and the rest keeps working, and a bad line in the
  price data no longer breaks item tooltips.
- **AH sale mails** with an unexpected item count no longer cause an error;
  the sale still counts towards your income.
- **"Buy it back?" popup:** it now closes when you leave the vendor. Selling
  several items quickly shows one popup per item, one after the other, instead
  of only the last. "Buy back" now picks the stack you sold, not another stack
  of the same item.
- **Less work while looting or taking mail:** the window and the TODAY box now
  redraw once after a burst of changes instead of after every single one. Home
  and Sell no longer work out every item's advice again every 10 seconds when
  nothing changed.
- **Session survives `/reload`:** "This session" and the per-hour numbers no
  longer start over when you reload the interface, including with the
  "Reload for newer prices" button. Logging in still starts a new session.
- **Mail counts:** items in the mailbox are only recounted while the mailbox is
  open, so the saved mail counts (used in net worth and the Sell tab) can no
  longer be wiped away from a mailbox. Taking a lot of mail also causes less
  work.
- **Net worth is quicker** to work out with many characters and items. The
  numbers are the same.

## [3.16.0] - 2026-12-01

First version recorded in this changelog. It sums up what the addon does at
this point; earlier versions are only in the git history.

### Added

- **Gold log:** every change in your gold, labelled by where it came from: mob
  loot, pickpocketing, vendor, quests, repairs, AH sales, deposits and
  purchases, mail, flights, training and more. Shown for this session, today,
  7 days, 30 days or all time.
- **Gathering:** pickpocketing, skinning, mining, herbalism and fishing. Counts
  loot windows, what dropped, empty attempts and gold per hour, and values the
  loot at the price you really sell for once you have sales. Imports old
  PickpocketTracker data once.
- **Inventory and net worth:** bags, bank and mail on all characters, each
  priced at its own auction house (`/cl worth`).
- **Sell advice:** every item is marked Sell now, List, Hold, Crashed, Vendor,
  Keep or No AH price, with the reason, a suggested post price, the chance to
  sell in a day and the deposit. Holds come with a target and a deadline. The
  addon never posts, cancels or buys anything for you.
- **Your auctions and track record:** your active auctions with their chances,
  what you really got per item, and how often the advice was right.
- **Market tab:** Alt+click any item for its price chart (30 days, 12 weeks,
  12 months), day-by-day changes, weekly pattern, time of week, posting
  advice, your results and supply & demand.
- **Supply & demand lists:** Tightening, Busy and Flooding, from units listed
  (vs the item's usual amount) and units bought (vs a normal day), with days of
  supply on every row.
- **Auction house prices:** read from the separate `LootLedger_Prices` addon
  (rebuilt every hour from Blizzard's API), from your own AH scan
  (`/cl scan`), or from TradeSkillMaster as a fallback.
- **Auction house detection:** the first AH visit on each character works out
  which auction house you are at; `/cl house` shows or sets it.
- **Tooltips:** advice, prices, trend, weekly timing, sales, supply & demand,
  quest use (with Questie) and how many you own.
- **Vendor guard:** selling an item to a vendor below its AH value prints a
  warning and offers to buy it back.
- **Window and "today" box:** Home, Earnings, Sell and Market tabs, plus a
  small draggable box with today's profit (`/cl box`).
- **Slash commands:** `/cutpurse`, `/cl`, `/ll`, `/lootledger` and `/pp`.

[Unreleased]: https://github.com/villelejonet-source/CutpurseLedger/compare/v3.16.0...HEAD
[3.16.0]: https://github.com/villelejonet-source/CutpurseLedger/releases/tag/v3.16.0
