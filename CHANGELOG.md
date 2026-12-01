# Changelog

All notable changes to Cutpurse Ledger are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

How to release: move the `[Unreleased]` entries under a new version heading, bump
`## Version:` in `addon/LootLedger/LootLedger.toc` to the same number, push, then
push a tag `vX.Y.Z`. The Release workflow builds the zip from that tag.

## [Unreleased]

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
