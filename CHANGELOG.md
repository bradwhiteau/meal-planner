# Changelog

Earlier versions are described in the git log (each release commit starts with its version).

## 2.27.0
- **Whole tins, no leftover bits:** an ingredient can say **Cooking uses**: whole ones or halves (whole or half packs for
  weighed things with a pack size). Cooking then rounds it up (two thirds of a tin of Mexi beans uses the tin, 1.5 onions
  use 2), and the Larder, the shopping list and the recipe sheet all go by the rounded amount. Any amount (the default)
  works as before.
- **Asks when it matters:** planning a recipe where rounding up adds more than a quarter (one pot chicken for 2 takes ⅔ of
  a tin) asks once: cook more serves to use the whole tin ("Cook 3 serves"), or put the whole tin in the serves planned.

## 2.26.0
- **Same as yesterday:** on Today, **+ Add food** has a **Same as yesterday** button that puts what you ate in that meal
  yesterday (or what was planned, if nothing was logged) into today's plan, every item at once; then tap Eaten on each.
  In the Week tab, adding to a meal offers the day before's plan the same way ("Same as Tue").

## 2.25.0
- **Eat an ingredient as it is:** a meal item, **+ Add food** and **Swap** have an **Ingredient** choice: search for it, say
  how much, and Eaten takes it out of the larder (asking the flavour if there's a choice). The shopping list buys what's
  planned.
- **Protein on ingredients:** per 100 g (or 100 ml), or each for counted things like eggs. Set it on the ingredient sheet,
  or when you first eat it. A recipe with its protein left blank adds it up from its ingredients; the recipe sheet shows
  the sum, and a figure typed there still wins.
- **Searching ingredients** matches any words in any order ("coles yog").

## 2.24.0
- **Include run out items:** a tick box on the Shop tab. With it on, the list also buys everything the Larder has run out
  of, with no "Keep at least" needed: one pack, or what was bought last time. Off by default; shared phones share the choice.

## 2.23.0
- **Eaten asks which flavour:** when a meal uses an ingredient with more than one flavour in stock (WPI: Chocolate and
  Vanilla), tapping Eaten asks which one you had, with the one with least left picked. Cancel keeps that. With only one
  flavour in stock it doesn't ask.

## 2.22.0
- **Undo after ticking:** ticking an item shows "Undo" for a few seconds, so a stray touch can be put right even with
  ticked items hidden.
- **Remove any item from the list:** "Remove from list" is now on every item's sheet, not only hand-added ones. Items
  from the meal plan stay off when the list is regenerated. Undo puts it back. The row's button is now ⋯ instead of $.
- **Unit prices:** the item sheet shows the price per 100 g / 100 ml (or each) as you type the amount and price, and
  the last one paid for that ingredient to compare. Priced rows show it too.
- **Branches easier to find:** the Aisle box has a "Branches…" link to Settings, where a store with more than one
  branch gets per-branch aisles and a "Shopping at" choice on the list.

## 2.21.3
- The sign-in helper actually works now: the page's security rule (connect-src) didn't list meals.feralservers.au, so
  the phone's browser blocked every request to it ("Couldn't reach the sign-in helper" after coming back from Google).
  A test now checks the rule against the address in config.js.

## 2.21.2
- Coming back from Google through the sign-in helper, the app tries a few times to collect the sign-in instead of
  giving up on the first dropped connection ("Couldn't reach the sign-in helper" straight after ticking the boxes).

## Sign-in helper fix (server only, after 2.21.1)
- The helper on Ecto-Server refuses to start if another copy is already listening. On Windows two copies could share the
  port, and the one that never saw a phone sign in told it "unknown device", so the phone was sent back to Google after an hour.
- A phone it doesn't know is looked up in the saved file again before it's turned away.
- It writes `mp-auth.log`, since Task Scheduler throws the console away.

## 2.21.1

- **Sign-in helper switched on** (`meals.feralservers.au`). On each phone, tap the chip once: the app goes to Google,
  asks for Drive access (tick both boxes) and comes back. From then on it stays signed in by itself.

## 2.21.0

- **Sign-in helper (ready, not switched on yet):** a small service for Ecto-Server (`server/`) that keeps each phone
  signed in to Google for good, so there's no sign-in popup and no "sign in" tap. Each phone signs in through it once:
  the app goes to Google in the same window and comes straight back. After that it gets fresh access from the helper
  whenever it needs it. The helper never sees meal planner data; it holds each phone's Google sign-in, encrypted.
  If it can't be reached, the app says so and uses Google's popup as before. Setup steps: `server/SETUP.md`. It switches
  on once `authServer` is set in `config.js`.
- Settings → Data shows whether the helper is in use.

## 2.20.1

- **Stays signed in when you reopen it:** iPhones close a home-screen app soon after you switch away, and Google can't
  sign in again without a tap, so reopening the app showed **sign in** every time. The sign-in is now kept on the phone
  until it runs out (Google gives an hour), so reopening within the hour just syncs. After that it's still one tap on
  the chip.

## 2.20.0

- **Share with someone:** two phones can now share one plan. Meals, the shopping list, the larder and recipes stay in
  step through a shared Drive folder. On one phone go to Settings → **Share with someone**, add your name, tap **Start a
  shared folder**, then **Invite** the other person by email. On the other phone, add your name and tap **Find our shared
  folder**. Each phone checks for the other's changes every 20 seconds while it's open, and shares its own a few seconds
  after any change. The chip shows **Shared ✓**, or **Shared •** while changes are waiting.
- How it works: each phone writes only its own file (`household-<device>.json`) and reads the other's. For each record
  the newest change wins, and deletions are remembered for 60 days so the other phone's older copy can't bring them back.
  If you both change the same thing within a few seconds, the later change wins.
- New week plans, generated shopping-list lines and larder rows get ids from what they are (the week; the week,
  ingredient and unit; the ingredient and its spot), so both phones make the same record instead of two copies.
  Regenerating the list no longer re-saves lines that didn't change, so it can't undo a tick from the other phone.
- The Claude mailbox (inbox and outbox) works as before, and can run alongside sharing.

## 2.19.0

- **Use by and best before:** tap a larder item to give it either date. Within 3 days of either, or past best before,
  it shows in bold amber; past its use-by date, bold red. The location's heading shows a ⚠ (red if anything is past
  use by), and the Meal Planner Now doc lists them under "Use soon or check". Moving stock keeps its dates.
- **Tidier sheets:** every sheet now has one big button (Save), with Remove or Delete as red text at the bottom left and
  Cancel at the bottom right. Edit ingredient and Edit recipe are a ✎ beside the title; Move… sits beside Location. Help
  text is down to one short line. The rules are written up in STYLE.md.

## 2.18.0

- **Flavours:** give an ingredient flavours (Edit ingredient → **Flavours**, one per line, e.g. WPI: Chocolate, Vanilla)
  and the Larder keeps each one separately, while recipes still use the one ingredient. Eating takes from the flavour
  with the least left (finish the open bag first); the eaten meal shows which flavour it took, and picking another swaps
  the stock over. On the shopping list the **$** sheet says which flavour you bought; a new flavour joins the list, and
  the last one bought is expected next time. Totals (shopping, Keep at least) count every flavour. Existing stock shows as
  "flavour not set" until you set it on the larder sheet.

## 2.17.0

- **Aisles per branch:** for a store you shop at in more than one place, add its branches under Settings → Stores
  (e.g. `Supermarket: Mundaring, Kalamunda`). That store's section of the shopping list gets a **Shopping at** choice,
  and the aisles follow it. Your existing aisles belong to the first branch. At another branch, items not mapped yet sit
  under **Not mapped at … yet**, showing the first branch's aisle as a hint; set an aisle there (the **$** button) and it
  saves for that branch only. Stores without branches are unchanged. The shopping CSV gains a `branch` column.

## 2.16.0

- **Scale a recipe to any number of serves:** the recipe sheet has a third column beside **1 serve** with a box in its
  heading. Type how many serves you're cooking and the amounts update as you type. It starts at the planned cook when
  opened from Today, or the recipe's own serves when opened from Recipes.
- **Recipes tab opens the recipe sheet** (ingredients and method) rather than the editor. Tap **Edit** on the sheet to change it.

## 2.15.0

- **Today's protein, clearer:** the big number is what you've **eaten** so far, next to what the day's **planned** total
  comes to (every meal card added up, including extras you've logged). The target shows once, top right. The bar fills
  with what's eaten, shows the rest of the plan paler behind it, and has a mark at the target, so you can see at a glance
  whether today's plan gets you there.

## 2.14.0

- **Cooked something off the plan?** Larder → **+ Prepared meal** now has a **Just cooked it** tick (on by default). With
  it ticked, the ingredients for those portions come out of the larder, just as cooking a planned meal does (2 tubs of
  CREAMi ice cream take their oat milk). Untick it when you're only recording portions that are already in the fridge or freezer.

## 2.13.0

- **Cook once, eat twice:** a lunch or dinner that needs cooking now also cooks for the same recipe's lunches and dinners
  in the next few days, even when they fall in next week's plan. Tuna mornay for Sunday dinner and Monday lunch cooks 2 on
  Sunday ("cook 2 · 1 for leftovers (Mon lunch)"), and Monday's lunch reads "leftovers from Sun dinner". No need to set
  up Leftovers by hand. Ordinary recipes look 3 days ahead (as long as cooked food keeps in the fridge); batch recipes
  freeze, so they look as far as the plan goes. Breakfasts, snacks, shakes and rice-cooker recipes still cook each time.
  A typed **Servings to cook** cooks exactly that, and is never pulled into an earlier cook.
- **Cook what you actually made:** on the cook sheet, change **Portions made** and the fridge/freezer split follows. Made
  fewer than suggested? The next meal of that recipe becomes a cook of its own, so it's never left short.
- **Spread the cooking:** each day on the Week tab shows what gets cooked (🍳 Tuna mornay ×2), and turns orange with
  "2 cooks this day" when there's more than one, so you can move a meal to a quieter day. Shakes, quick and rice-cooker
  recipes and Costco ready-meals don't count.
- **No more Sunday batch cook:** the Sunday reminder is now just "plan next week and generate the shopping list";
  Settings calls it **Sunday planning**.

## 2.12.0

- **Edit ingredient from the Larder:** tap an item, then **Edit ingredient** to rename it (or change its store, aisle or
  pack size) without going via Recipes → Ingredients. It's the same ingredient, so recipes, the shopping list and the
  Larder all show the new name. (Typing a new name into a recipe's ingredient row still swaps in a different ingredient.)

## 2.11.0

- **Move in the Larder:** tap an item or prepared meal, then **Move**: choose how many (− / +, or All) and tap the
  location it's going to. It's taken from where it was and added to the row already at the new spot (or a new row).
  Moving all of it removes the old row. Prepared meals keep their cook date, so the eat-or-freeze warning still counts
  from the cook.

## 2.10.0

- **Eaten from frozen:** tick it on a recipe (CREAMi ice cream) and its portions stay put: the cook sheet sends them
  all to the freezer, and there's no night-before "move to the fridge" reminder.
- **Where Cook from frozen lives:** Recipes → **Ingredients** → tap an ingredient. It's for ingredients; recipes now have
  their own tick (above).

## 2.9.0

- **Take it out of the freezer:** the evening before a meal is cooked, Today's prep checks its ingredients. If the
  fridge and pantry don't hold enough but a freezer does, it says "Take 300 g Costco beef bulgogi out of the Chest
  Freezer to thaw in the fridge", with **Move to fridge** to move it in the Larder. Packs, tins and pieces come out
  whole. Meals eaten from cooked portions keep their own "Move N × … to the fridge" reminder.
- **Cook from frozen:** tick it on an ingredient (frozen peas, chips) and it never gets a thaw reminder.
- **Night before:** a recipe can carry a note, e.g. "Cook the rice" on Bulgogi. It shows in the evening prep (and the
  calendar file) the day before that recipe is cooked.

## 2.8.0

- **Stores fold:** on the Shopping list, tap a store's heading to fold it shut or open it again. The heading still shows
  how many are in the trolley and the store's total. Each phone remembers which stores you left shut; a store it hasn't
  seen starts open.
- **Done stores fold away:** ticking the last item in a store shuts it and marks it ✓, so the store you're in is easy
  to find. Open it again any time.
- **Expand all / Collapse all stores:** one button next to "Hide ticked items".

## 2.7.0

- **Leftovers say where, not when:** a leftovers meal on Today shows where its portions are ("1 in the Fridge, 4 in the
  Freezer") in place of "Leftovers from Mon dinner". If there are none (the cook was skipped, or they've been eaten), it
  says **none in the larder** in orange. Before the cook happens later in the week it says "from the larder once cooked".
  The Week tab says "from the larder". The cooked date stays on Larder portions for the eat-or-freeze warning.
- **1 serve and the whole cook:** a recipe opened from Today lists each ingredient for 1 serve, and when that meal is
  cooking, a second column for the whole cook ("Cooking 6"), headed with what the serves are for. Opened anywhere else
  it shows the single serve only.

## 2.6.0

- **One shopping list:** generate any time and the list covers everything still needed up to the end of the week you're
  looking at: this week's remaining meals as well as that week's, plus "Keep at least" top-ups, less what's in the Larder
  (counted once). Earlier weeks' unbought lines fold in: generated ones are worked out again on the new list, and
  hand-added ones move across ("carried over"), once. Ticked lines stay where they were bought. Before, each week had its
  own list, so a top-up (cat biscuits) could sit on this week's list while you shopped from next week's.
- The Shop tab opens on the list to shop from, and a later week's header says "covers now to Sun 8 Nov".
- Quick adds from Claude go onto that list too.
- "Meal Planner Now" only shows a week's list while something on it is unbought.

## 2.5.0

- **Several items in one meal:** a meal can hold any number of planned items (a shake and eggs for breakfast). On the
  Week tab each item has its own line; tap it to change or remove it, and **+** beside the meal adds another. On Today each
  item has its own **Eaten** and **⋯** (had something else, didn't eat it, cooked ahead), so the shake and the eggs tick
  separately. Cooking, leftovers, the shopping list, the Larder, reminders and the Now doc count every item.
- Data: each meal (`day.slots.breakfast` etc.) is now a list of items with ids; planned meal logs name their `item`, and
  leftovers name the item they come from. Plans, templates and logs from earlier versions are converted when the app opens,
  and patches written the old way are still read. See DATA.md.

## 2.4.3

- Searching the Larder hides the heading and the four buttons while the search box is in use, so results show above the
  phone's keyboard. They come back when the search is cleared and you leave the box.

## 2.4.2

- Fix: name and aisle suggestions are now the app's own list under the box. Android Chrome's built-in suggestion pop-up
  could be left floating on screen (even after Save) when a sheet redrew under it; the built-in list is no longer used.

## 2.4.1

- **Search the larder:** a search box under the Larder buttons. Typing shows only matching items (and prepared meals), hides
  locations with none, and opens the rest, without changing which locations stay open normally.
- **Min:** items with a "Keep at least" show "Min: 2 pack" under the amount, orange when below it (replaces "below 2 pack"
  beside the name).

## 2.4.0

- **Keep at least:** set on any Larder item (tap it). The shopping list tops the item up so at least that much is left after
  the week's meals, counted across every location: kitty litter "keep at least 2 bags" adds a bag when one's finished, and
  rice tops up on top of what the week's meals use. The Larder marks items below their minimum, the line says why it's
  there, and a top-up already on another week's unbought list isn't added twice. A week with nothing planned can still
  generate a list for top-ups. "Meal Planner Now" shows each item's minimum. Claude can set it through a patch.
- Test fix: the Bolognese "+ Add food" check counts fridge portions instead of assuming there's one row (also day-of-week).

## 2.3.0

- A meal now cooks what the plan eats: this meal plus its Leftovers in later slots, not the whole recipe. Type
  "Servings to cook" to make extra for the larder. Batch recipes still cook at least the whole recipe.
- The meal card and the week say where the rest goes, e.g. "cook 3 · 2 for leftovers (Tue lunch, Wed dinner)" or
  "· 1 spare for the larder". The old "cook 4" with no reason is gone.
- Recipes are now written for one serving; the plan scales them.
- Test fix: the Bolognese scenario's "Freeze" check no longer depends on the day of the week.

## 2.2.1

- Fix: the shopping list now counts spare portions an earlier week plans to cook but hasn't yet. A Sunday tuna mornay
  cooking 2 (eating 1) now covers Monday's mornay lunch, and a batch bolognese cooked on the weekend covers the next
  week's bolognese, so their ingredients aren't bought twice. Once those meals are marked cooked, the portions are
  counted from the Larder instead, never both.
