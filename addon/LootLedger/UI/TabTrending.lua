-- Cutpurse Ledger: Trending tab. Supply & demand on your auction house right now,
-- from the hourly price feed: what's tightening (price likely to rise), busy (lots
-- of trade) or flooding (price likely to drop). The rules and guardrails are the
-- feed's (poller/trending.mjs); here we filter by item type.

local ADDON, ns = ...
local T = ns.Theme
local C = T.C
local P = ns.Prices

local LISTS = {
  { key = "tightening", label = "Tightening", color = C.green, advice = "Price likely to rise: hold, or price higher",
    desc = "Bought much faster than usual, or fewer listed while the price rises: the price is likely to rise. Hold, or price higher." },
  { key = "busy",       label = "Busy",       color = C.blue, advice = "Lots of trade: sell at the going price",
    desc = "Bought much faster than usual, and more listed too: lots of trade. Sell at the going price." },
  { key = "flooding",   label = "Flooding",   color = C.red, advice = "Price likely to drop: sell early, or skip",
    desc = "Bought much slower than usual, or more listed while the price falls: the price is likely to drop. Sell early, or skip." },
}
local FILTERS = {
  { key = "all",   label = "All" },
  { key = "quest", label = "Quest items" },
  { key = "trade", label = "Trade goods" },
  { key = "consumable", label = "Consumables" },
  { key = "gear",  label = "Gear" },
  { key = "mine",  label = "I own" },
}
local QUEST_LEVEL = 50  -- "Quest items" means items needed for level 50+ quests
local CONF = { [0] = { "listings", C.muted }, [1] = { "early", C.muted }, [2] = { "moderate", C.blue }, [3] = { "strong", C.green } }

local function Pct(x) return string.format("%+d%%", math.floor(x * 100 + 0.5)) end
-- " (+40%)" against normal, " (3x)" once percentages get silly, "" without a normal.
local function Vs(now, normal)
  if not (now and normal and normal > 0) then return "" end
  local r = now / normal
  return " (" .. (r >= 3 and (math.floor(r + 0.5) .. "x") or Pct(r - 1)) .. ")"
end
-- "7 hours", "1.3 days", "12 days": busy commodities often have under a day listed.
local function Days(d)
  if d < 1 then local h = math.max(1, math.floor(d * 24 + 0.5)) return h .. (h == 1 and " hour" or " hours") end
  return (d < 10 and string.format("%.1f", d) or math.floor(d + 0.5)) .. " days"
end

-- "1200 listed (-30%) · 600 bought/day (+40%) · 2 days of supply": the numbers
-- behind a state. e = { listed, normalListed, bought24, normalBought, daysOfSupply }.
local function SupplyDemandText(e)
  local parts = { e.listed .. " listed" .. Vs(e.listed, e.normalListed) }
  if e.bought24 then parts[#parts + 1] = e.bought24 .. " bought/day" .. Vs(e.bought24, e.normalBought) end
  local d = e.daysOfSupply
  if d then parts[#parts + 1] = Days(d) .. " of supply" end
  return table.concat(parts, " · ")
end

local function Owned(id)
  local total = 0
  for _, ch in ipairs(ns.Inventory.RealmChars()) do total = total + ns.Inventory.Count(ch, id) end
  return total
end

-- Does this item pass the filter? nil = item data not loaded yet (kept, re-checked on refresh).
local function Passes(id, filter, info)
  if info then
    if info.quality == 0 then return false end      -- grey junk: never
    if info.bindType == 1 then return false end     -- binds on pickup: can't be traded
  end
  if filter == "all" then return true end
  if filter == "mine" then return Owned(id) > 0 end
  if filter == "quest" then
    local lvl = ns.Quests.Level(id)
    return lvl ~= nil and lvl >= QUEST_LEVEL
  end
  if not info then return nil end
  if filter == "trade" then return info.classID == 7 end
  if filter == "consumable" then return info.classID == 0 end
  if filter == "gear" then return info.classID == 2 or info.classID == 4 end
  return true
end

-- Only a brand-new house has nothing to compare with yet.
local function NotReady(t)
  local rows = { { kind = "note", text = "Supply & demand compares what's listed and bought on your auction house with each item's usual amounts, so the feed needs a full day of listings first." } }
  if t and t.readyAt and t.readyAt > time() then
    rows[#rows + 1] = { kind = "note", text = "The lists should appear with the first price update after "
      .. T.Color(date("%a %d %b, %H:%M", t.readyAt), C.text) .. " (your time), if the feed keeps running every hour." }
  else
    rows[#rows + 1] = { kind = "note", text = "This fills in by itself: keep Cutpurse Ledger Prices updated." }
  end
  return rows
end

local function Render(listKey, _, filter)
  local t = P.Trending()
  local list = LISTS[1]
  for _, l in ipairs(LISTS) do if l.key == listKey then list = l end end
  local status = P.Status()
  local rows = { { kind = "title", icon = T.GOLD_ICON, text = "Trending", sub = (status.houseName or "your auction house") .. (status.house and (" " .. status.house) or "") .. ", last 24 hours" } }

  if not t or not t.ready then
    for _, r in ipairs(NotReady(t)) do rows[#rows + 1] = r end
    return rows
  end

  rows[#rows + 1] = { kind = "note", text = list.desc }
  if t.baselineDays == 0 then
    rows[#rows + 1] = { kind = "note", text = T.Color("From listings and prices; purchase data is rebuilding.", C.gold)
      .. " What's bought counts from its first full day" .. (list.key == "busy" and ", and Busy needs it." or ".") }
  elseif t.baselineDays == 1 then
    rows[#rows + 1] = { kind = "note", text = T.Color("Early:", C.gold) .. " one full day of purchase data so far, so only big changes in what's bought count." }
  end
  if filter == "quest" and ns.Quests.State() ~= "ready" then
    rows[#rows + 1] = { kind = "note", text = ns.Quests.Available()
      and "Reading Questie's quest database, one moment..."
      or "Quest items needs the Questie addon: it knows which items quests ask for. Install Questie to use this filter." }
    if not ns.Quests.Available() then return rows end
  end

  local shown, waiting = 0, 0
  for _, e in ipairs(t.lists[list.key] or {}) do
    local info = ns.ItemDetails(e.id)
    local ok = Passes(e.id, filter, info)
    if ok == nil then waiting = waiting + 1 end
    if ok then
      shown = shown + 1
      local p = P.Get(e.id)
      local name = info and info.name or (ns.acc.items[e.id] and ns.acc.items[e.id].name) or ("item " .. e.id)
      local owned = Owned(e.id)
      local quests = ns.Quests.For(e.id)
      local conf = CONF[e.conf] or CONF[0]
      local note = SupplyDemandText(e)
      if e.conf == 0 and e.priceChange then note = note .. " · price " .. Pct(e.priceChange) end
      if quests then note = note .. " · " .. conf[1] .. " signal" end
      if owned > 0 then note = note .. " · you own " .. owned end
      rows[#rows + 1] = {
        kind = "row", icon = T.ItemIcon(e.id), itemID = e.id,
        badge = quests and { text = "Quest " .. quests[1].level, color = C.gold } or { text = conf[1], color = conf[2] },
        label = T.QualityText(name, info and info.quality), note = note,
        value = p.hasAH and ns.Money(P.AHPrice(p)) or "",
      }
    end
  end
  if shown == 0 then
    rows[#rows + 1] = { kind = "note", text = waiting > 0 and "Loading item details..." or "Nothing here right now." }
  end
  rows[#rows + 1] = { kind = "space", h = 6 }
  rows[#rows + 1] = { kind = "note", text = ("Listed now and bought in the last 24 hours, each against the item's usual (%d full days of purchase data). Days of supply: listed now / bought per day. Greys and items that can't be traded are hidden. Badge: how sure the signal is (listings = from listings and prices only), or Quest N = needed for a level N quest (via Questie)."):format(t.baselineDays) }
  return rows
end

ns.Views.trending = Render  -- shown as Market > Tightening / Busy / Flooding
ns.Views.trendingLists = LISTS
ns.Views.trendingFilters = FILTERS
ns.Views.VsNormal, ns.Views.DaysText = Vs, Days  -- for Market > Item's Supply & demand
