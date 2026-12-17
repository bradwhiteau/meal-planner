# Meal Planner data and the Drive mailbox

How Claude (or anything else) reads Meal Planner's data and sends changes back. The phone is the source of truth;
Drive is a mailbox between the phone and Claude.

```
meal-planner-data/            (Google Drive, next to the meal-planner repo folder, never inside it)
  inbox/    Claude writes patch files here  → the app shows them, Brad taps Apply
  outbox/   the app writes latest.json here → Claude reads it
```

The two folder IDs are in `meal-planner-data/README.md` in Drive, not in this repo.

Planning a week of meals (what to weigh up, and agreeing the plan before writing it) is in `PLANNING.md` in the
`meal-planner-data` folder on Drive, next to the inbox and outbox.

Naming: the **Larder** on screen is the `pantryItems` store in the data. The data name predates the rename and is kept
so older exports, the tablet and patches keep working.

## Reading: the outbox

- `outbox/latest.json` is a full export of everything on the phone, overwritten about a minute after any change
  (and when the app goes to the background). It's only as fresh as the last time the app was open and signed in to Google:
  check `exportedAt`.
- `outbox/meal-planner-YYYY-MM-DD.json` holds one snapshot per day; the last 14 days are kept.
- `outbox/Meal Planner Now` is a **Google Doc** the app rewrites with every save: the next 8 days of meals by date (what's been
  eaten, swapped or skipped), protein so far, prep reminders, the shopping list by store and aisle (unbought items; a week's
  list only while anything on it is unbought, and a newer list takes in the older ones), and the Larder (prepared meals, stock by location, run out). It's plain English for
  quick questions in chat and voice, where the Drive connector can't read JSON. For changes, still read latest.json and write a patch.
- Only the phone (the app's "Main phone" device) writes the outbox. View-only devices (kitchen tablet, PC) just read latest.json.

A full export looks like this:

```json
{
  "app": "meal-planner",
  "schemaVersion": 1,
  "appVersion": "1.1.0",
  "exportedAt": "2026-10-08T07:12:01.000Z",
  "stores": {
    "ingredients": [], "recipes": [], "weekPlans": [], "shoppingItems": [],
    "pantryItems": [], "mealLogs": [], "settings": []
  }
}
```

Every record has `id` (UUID), `createdAt` and `updatedAt` (ISO 8601, UTC).

| Store | Fields | Notes |
|---|---|---|
| ingredients | `name`, `defaultUnit`, `store`, `aisle`, `isLocal`, `lastPrice`, optional `packQty`, `packUnit`, `packPrice`, `location`, `keepQty`, `keepUnit`, `unitPrice` | Shared by recipes. `store` is one of `settings.stores`. With a pack size (`packQty` + `packUnit`, e.g. `1` + `kg`) the shopping list buys whole packs, priced at `packPrice` (AUD per pack); without one, `lastPrice` is the line price. `unitPrice` (since 2.22.0, set by the app when a price is typed while shopping) = `{unit, per}`, the last price per base unit (`g`, `ml`, or a count unit), shown as per 100 g / 100 ml to compare buys. `location` is where it's kept in the Larder (one of `settings.locations`). `keepQty` + `keepUnit` = "Keep at least" (e.g. `2` + `bag`): the shopping list tops the Larder up so that much is left after the week's meals. Optional `cookFromFrozen: true` (frozen peas, chips): no night-before reminder to thaw it. Optional `useWhole` (since 2.27.0): `"whole"` or `"half"` = "Cooking uses whole ones / halves": each cook's amount rounds up to whole (or half) units for counted units (tin, each), or whole (or half) packs for weighed ones with a pack size, for the Larder, the list and the recipe sheet; missing = any amount. Optional `aisles` (since 2.17.0): the aisle at each branch other than the store's first, e.g. `{"Kalamunda": "7"}`; `aisle` is the first branch's (see `settings.branches`). Optional `flavours` (since 2.18.0): e.g. `["Chocolate", "Vanilla"]`; the Larder then keeps each flavour as its own row (`pantryItems.flavour`), recipes use the ingredient as usual, and `lastFlavour` is the one last bought. Optional protein (since 2.25.0): `proteinPer100g` (g per 100 g, or per 100 ml) when `defaultUnit` is weighed or measured, else `proteinEach` (g per one, e.g. an egg). |
| recipes | `name`, `servings`, `proteinPerServingG` (`null` = add it up from the ingredients' protein, since 2.25.0), `lactose` (`none` / `low` / `contains`), `tags[]`, `method`, `ingredients[{ingredientId, qty, unit}]`, optional `isShake`, `nightBefore`, `eatFrozen` | `qty` is for the whole recipe (all servings). Tags in use: `batch`, `quick`, `cook once eat twice`, `rice cooker`, `Costco ready-meal`. `isShake: true` marks the one-tap post-workout shake. `nightBefore` (text, e.g. "Cook the rice") shows in the evening prep the day before the recipe is cooked. `eatFrozen: true` (CREAMi ice cream): portions stay in the freezer, with no move-to-fridge reminder. |
| weekPlans | `weekStart` (Monday, `YYYY-MM-DD`), `days[7]` of `{date, training, slots}` | A template has `templateName` set and `weekStart: null` (and `date: null` on each day). |
| shoppingItems | `weekStart` (since 2.6.0 a list generated for this week or later covers every meal from this week up to its end, and earlier weeks' unbought lines move onto it), `ingredientId` or `text`, `qty`, `unit`, `store`, `aisle`, `checked`, `price`, `isLocal`, `manual`, `forRecipes`, optional `packs`, `buyQty`, `buyUnit`, `boughtQty`, `boughtUnit`, `needGross`, `larderQty`, `keepShort`, `pantryAdded`, `removed`, `runOut` | Regenerated by the app from the plan; don't write these. `qty` is what's still needed after the Larder (`needGross` before it, `larderQty` covered by it). `packs` × pack size = `buyQty`/`buyUnit`; `boughtQty`/`boughtUnit` only when a different amount was bought. `keepShort` = the part added to top up a "Keep at least". `pantryAdded` = what ticking put in the Larder. `price` = what the line cost. `removed: true` = taken off the list by hand (since 2.22.0): hidden, and Regenerate leaves it off. `runOut: true` (since 2.24.0) = there only because the Larder has run out of it. |
| pantryItems | Ingredient stock: `ingredientId`, `qty`, `unit`, optional `location`, optional `flavour` (one of the ingredient's `flavours`; absent = not set), optional `useBy` and `bestBefore` (`YYYY-MM-DD`, since 2.19.0, entered by hand on the phone; within 3 days of either, or past best before, the row shows amber; past use by, red. Moved or merged stock keeps the earlier date). Prepared meals: `recipeId`, `qty` (portions), `unit: "portion"`, `location`, `cookedOn` | **The Larder** (named pantryItems in the data; "Larder" on screen). One ingredient row per location (the same ingredient can be in the Fridge and on a shelf); using stock takes from the fridge first. Ingredient rows go up when a bought line is ticked (into the ingredient's usual `location`) and down when a meal using them is cooked; `qty` 0 = run out. Prepared-meal rows are cooked portions (one row per recipe, location and cook date), added when a cook is confirmed and taken when that recipe is eaten (fridge first, oldest first); a row eaten down to 0 is removed. |
| mealLogs | `date`, `slot`, `item`, `recipeId`, `ingredientId` + `qty` + `unit` (an ingredient eaten as it is, since 2.25.0) or `text`, `servings`, `proteinG`, `planned`, `extra` | What was actually eaten. `item` (not on extras) = the `id` of the planned item it ticks off (since 2.5.0; a log without one means the first unticked item in that meal). `planned: true` = eaten as planned; `false` with `extra: false` = swapped; `extra: true` = eaten in addition. Optional `skipped: true` (with `text: "Skipped"`, `proteinG: 0`) = the planned meal wasn't eaten. Optional `pantryUsed: [{ingredientId, qty, unit}]` = what cooking took from the Larder (put back if the log is removed). Optional `portionsUsed: [{recipeId, qty, location, cookedOn}]` = portions eaten from the Larder; `cookedSlot: true` = this log came with cooking the batch (Undo also undoes the cook). |
| settings | one record, `id: "settings"`: `bodyweightKg`, `proteinTargetGPerKg`, `reminderTimes {evening, batchCook}`, `stores[]`, `locations[]`, optional `branches`, `shopAt`, `buyRunOut` | Daily protein target = bodyweightKg × proteinTargetGPerKg. `locations` are the Larder's places, in display order. `branches` (since 2.17.0): stores shopped at in more than one place, e.g. `{"Supermarket": ["Mundaring", "Kalamunda"]}` (two or more each; the first keeps the plain `aisle`). `shopAt`: the branch the list is set to per store, e.g. `{"Supermarket": "Kalamunda"}`. `buyRunOut: true` (since 2.24.0): lists include everything the Larder has run out of. |

**Days and slots.** `day.training` uses Lift Log's session types: `lift`, `walk`, `hiit` or `rest`, so it joins Lift Log's data by date.
`day.slots` has up to four keys (`breakfast`, `lunch`, `dinner`, `snack`); a missing key is an empty meal. **Since 2.5.0 each
meal is a list of items** (a shake *and* eggs for breakfast), in the order they show:

```json
"breakfast": [
  { "id": "k3f9a1", "recipeId": "…shake…", "servings": 1, "cook": null },
  { "id": "p2x7d0", "recipeId": "…eggs…", "servings": 1, "cook": null }
]
```

Every item has an `id`, unique within its meal (any short string). Meal logs and leftovers point at it, so **keep each
item's `id` when rewriting a week**. (An item sent without an `id` keeps the id of the matching item already in that meal,
or gets a new one; an old-style single object instead of a list is read as a list of one.) An item is one of:

| Item | Meaning |
|---|---|
| `{"id": "…", "recipeId": "…", "servings": 1, "cook": 4}` | Eat `servings` of a recipe; cook `cook` servings. `null` = cook what the plan eats: this item, the leftover items pointing at it, and (for lunches and dinners, since 2.13.0) the same recipe's lunches and dinners in the next 3 days, across weeks, unless the Larder already covers them (batch recipes look as far as the plan goes and cook at least the whole recipe; breakfasts, snacks, shakes and *rice cooker* recipes cook each time). A typed `cook` is never pulled into an earlier cook. The shopping list buys for the servings cooked, less what Larder portions cover. |
| `{"id": "…", "leftoverOf": {"day": 0, "slot": "dinner", "item": "…"}, "servings": 1, "freezer": false}` | Leftovers of an earlier item in the same week. `day` 0 = Monday … 6 = Sunday; `item` is that item's `id` (left out = the first item of that meal). `freezer: true` adds a night-before "move it to the fridge" reminder. |
| `{"id": "…", "ingredientId": "…", "qty": 170, "unit": "g"}` | An ingredient eaten as it is (since 2.25.0): a banana, a tub of yoghurt. The shopping list buys it until it's eaten; Eaten takes it from the Larder. Protein from the ingredient's `proteinPer100g` / `proteinEach`. |
| `{"id": "…", "text": "Eating out", "proteinG": 40}` | Free text with an optional protein estimate. |

A recipe item that has been cooked carries `cooked: {on, made, pantryUsed, portionsAdded}`: the date, portions made, the
ingredients taken from the Larder and the portions put away. Keep it unchanged when rewriting a week; it's what stops the
list buying that cook's ingredients again. Copies of a week and templates never carry it.

**Portions cover meals first.** For each recipe, portions in the Larder, plus the spare portions earlier weeks plan to cook
but haven't yet (less what those weeks eat), cover that week's meals of it before anything is cooked. A typed `cook`, or a `batch` recipe whose whole recipe is more than the plan eats, then cooks in full if anything is uncovered
(the spare goes in the freezer); otherwise only what isn't covered is cooked. Recipes are written as single servings
(`servings: 1`, amounts for one meal), so the plan decides how much is cooked. Prepared meals in latest.json are worth planning around.

Units are metric: `g`, `kg`, `ml`, `L`, or a count (`each`, `tin`, `pack`, `bunch`, `loaf`). g/kg and ml/L are summed together on the shopping list.

## Sharing between two phones (since 2.20.0)

A household shares a Drive folder (`Meal Planner shared`). Each phone writes only its own `household-<deviceId>.json`
(the drive.file scope can't change a file another person's copy of the app made) and reads the others'. That file is a
full export plus a `household` object: `{deviceId, who, deleted: {store: {id: when}}}`. Merging: a record is taken when
its `updatedAt` is later than this phone's copy and later than any deletion of it on either phone; a deletion removes a
record whose `updatedAt` is no later than the deletion. Deletions are kept for 60 days. New week plans have the id
`week-<weekStart>`, new generated shopping lines `gen-<weekStart>-<ingredientId>-<unit>`, and new larder rows
`larder-<ingredientId>-<location>-<flavour>-<unit>` or `portion-<recipeId>-<location>-<cookedOn>`, so both phones make
the same record. Patches written for Brad's phone should still give new records random UUIDs.

## Writing: patch files in the inbox

Write **only the records you changed**, as a patch. Anything logged on the phone in the meantime is kept.

```json
{
  "app": "meal-planner",
  "schemaVersion": 1,
  "kind": "patch",
  "patchId": "6f1c2a9e-3b7d-4c55-9a51-0d2e8f4b7c10",
  "createdAt": "2026-10-08T09:30:00Z",
  "author": "claude",
  "note": "Plan for week of Mon 12 Oct; protein for Costco meals",
  "upserts": {
    "recipes": [ { "id": "…", "createdAt": "…", "updatedAt": "2026-10-08T09:30:00Z", "name": "…", "...": "every field" } ],
    "weekPlans": [ { "id": "…", "weekStart": "2026-10-12", "days": [ "…7 days…" ], "createdAt": "…", "updatedAt": "2026-10-08T09:30:00Z" } ]
  },
  "deletes": { "ingredients": ["id-to-delete"] }
}
```

Rules:

1. **Start from the latest `outbox/latest.json`.** Copy the record you're changing and edit the copy.
2. **An upsert replaces the whole record.** Always send every field, not just the changed ones.
3. **Set `updatedAt` to the current time** on every record you send. The app takes a record only if it's new,
   or if its `updatedAt` is later than the phone's copy. A record with an old timestamp is silently ignored.
4. **New records need a new UUID** in `id`, plus `createdAt` and `updatedAt`. New ingredients go in `upserts.ingredients`,
   and recipes refer to them by that id. Reuse an existing ingredient (match by name) rather than creating a duplicate.
5. **A new week** is a `weekPlans` record with a new id, `weekStart` set to the Monday, and exactly 7 days,
   each with `date` set. If that week already has a plan in latest.json, update that record (same id) instead,
   keeping each item's `id`. Each meal is a list of items (see "Days and slots" above): a shake and eggs are two items.
6. **`patchId` must be unique** (a new UUID per file). The app applies each patchId once; re-sending the same patchId does nothing.
7. **Deletes** list ids per store and remove only those records. You can't delete settings.
8. Don't write `shoppingItems` (the app regenerates them) or `mealLogs` (that's Brad's record of what he ate),
   unless he asks you to correct one, or to log something he ate (see "Logging food" below).
   **Larder amounts** (`pantryItems.qty`, including prepared-meal portions) change constantly on the phone as things are bought,
   cooked and eaten; only change them when Brad asks. Pack sizes, pack prices, locations and "Keep at least" (`keepQty` + `keepUnit`) on ingredients are fine to set or correct at any time, e.g. when Brad says "always keep 2 tins of tuna".
9. Name the file `patch-YYYY-MM-DD-short-description.json`; one change set per file. Keep it under 5 MB.
   The app never deletes inbox files; old ones can be tidied by hand.

The app checks every file before showing it: `app` must be `meal-planner`, `schemaVersion` must be `1`, store names must be
the seven above, every record needs an `id` (and `updatedAt` in a patch), and required fields must be present
(for example a recipe needs `name` and `ingredients`, and a week plan needs exactly 7 days). A file that fails is shown
with the reason and can only be skipped, so fix it and write a new file with a new `patchId`.

A full export (no `kind`) in the inbox is also accepted. It's treated as upserts under the same rule and never deletes anything.

**Quick adds apply on their own.** A patch whose only change is `upserts.shoppingItems` with hand-added items
(`manual: true`, `text` set, no `ingredientId`) and no deletes is applied automatically at the next inbox check,
with a toast ("Added to shopping list: Kitty litter"). Use `weekStart` = this week's Monday (if Brad has already generated a
later week's list, the app moves it onto that one) and give the item every field:
`weekStart`, `ingredientId: null`, `text`, `qty`, `unit`, `store`, `aisle`, `checked: false`, `price`, `isLocal`, `manual: true`, `forRecipes: ""`.
This is the one exception to rule 8.

**Recipe and plan patches apply on their own too (since 1.6.0).** Any patch with no `deletes` that doesn't touch `mealLogs`
is applied automatically at the next inbox check, and the app shows its `note` in a toast ("Updated from Claude: …").
So write a short, clear `note`: it's what Brad sees. Rule 3 still decides what actually changes.

**Logging food Brad tells you about (since 2.2.0).** When Brad sends a photo of a nutrition label, or says he ate something
that isn't in the plan, write a patch whose only change is `upserts.mealLogs` with one new entry (up to 5 if he had several things):

```json
{ "id": "<new UUID>", "createdAt": "<now>", "updatedAt": "<now>", "date": "<his date in Australia/Perth, YYYY-MM-DD>",
  "slot": "snack", "recipeId": null, "text": "Chobani protein yoghurt (170 g tub)", "servings": 1, "proteinG": 15,
  "planned": false, "extra": true }
```

- **Protein is for what he actually had:** per serve × serves eaten, or per 100 g (or 100 mL) × amount ÷ 100, rounded to whole grams.
  Australian labels show both columns; check which one you're using. If the amount isn't clear, ask before writing.
- **slot:** the meal he names; otherwise by the time he ate it (before 10 am breakfast, before 3 pm lunch, before 7 pm dinner, else snack).
- **text:** the product and amount, as he'd recognise it. `note`: e.g. "Logged from a photo: Chobani protein yoghurt, 15 g protein".
- It applies automatically at the next inbox check (he sees "Logged from Claude: …"). It doesn't touch the Larder.
- Only **new** entries with `extra: true` and 0–200 g protein apply on their own. Replacing a planned meal (`extra: false`),
  editing or deleting an existing entry still waits for Brad's Apply.
- If he'd like it as a recipe for next time, that's a separate recipe patch (new recipe with `proteinPerServingG`), which also applies on its own.

**Still Brad's choice:** patches with deletes, patches that change existing `mealLogs` or swap a planned meal, and full exports. The app shows each file's `note`
and a summary ("1 recipe updated, 1 week plan new") with Apply and Skip.
