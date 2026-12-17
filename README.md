# Meal Planner

An offline-first phone app (PWA) for planning the week's meals, turning the plan into a shopping list, tracking the pantry and logging what was eaten, with a running protein total.
Built to sit next to Lift Log: same stack (plain HTML/CSS/JS, no build step), same hosting (GitHub Pages), same look.

Everything is stored on the phone (IndexedDB). The public site serves only code: anyone else who opens it gets an empty app.
Optional Google Drive sync gives Claude a mailbox to send changes in and read data out (see [DATA.md](DATA.md)).

## One-time setup

### 1. Host the app on GitHub Pages

Done: the app is at `https://bradwhiteau.github.io/meal-planner/`. Pushing to `main` updates it within a minute.

### 2. Google Drive sync (optional)

This needs a Google OAuth **client ID** (public by design, not a secret) in `config.js`.

1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a project, e.g. **Meal Planner**. Check the project picker (top left) shows it for the steps below.
2. **APIs & Services → Library**: search for **Google Drive API** and click **Enable**.
3. Search the console for **Google Auth Platform** (or **☰ → APIs & Services → OAuth consent screen**) and click **Get started**: app name **Meal Planner**, your email for support and contact, Audience **External**, then **Create**.
4. **Audience**: leave **Publishing status: Testing**, and under **Test users → Add users** add your own Google account. Nobody else can sign in.
5. **Data access → Add or remove scopes**: tick `.../auth/drive.readonly` and `.../auth/drive.file`.
6. **Clients → Create client**: type **Web application**. Under **Authorized JavaScript origins → Add URI** enter `https://bradwhiteau.github.io` (no path, no trailing slash). Leave redirect URIs empty. **Create**, then copy the **Client ID** (ends in `.apps.googleusercontent.com`).
7. Put the client ID in `config.js`, bump `CACHE` in `sw.js`, commit and push. (Done: the client ID is in `config.js`.)

Then on the phone: **⋮ → Settings → Google Drive**, tap **Find my folders in Drive** (or paste the **inbox** and **outbox** folder IDs or links), then **Test connection**.
Google will warn that the app isn't verified (it's your own, in Testing mode): tap **Continue**, and tick both Drive boxes.

### 3. Install it on the phone

1. Open the GitHub Pages URL in **Chrome** on Android.
2. **⋮ menu → Add to Home screen** (or **Install app**).
3. Set your bodyweight under **⋮ → Settings** (the protein target is 2 g × kg by default).

## Using it

- **Sunday (Week tab):** **Use template** or **Copy last week**, tap any meal to change it, then **Generate list**.
  - A meal can hold **several items** (a shake and eggs). Tap an item to change or **Remove** it; the **+** beside a meal adds another,
    or copies the whole meal from the day before (**Same as Tue**). On Today, **+ Add food** has **Same as yesterday** too.
  - Each item is a **recipe** (servings eaten, plus servings to cook; the list buys for the servings cooked), an **ingredient** eaten as it is (a banana, 170 g of yoghurt), **leftovers** of an earlier item that week, or **free text** with an optional protein estimate.
  - **Protein from ingredients:** give an ingredient its protein (per 100 g, or each for counted things like eggs) and a recipe with its protein left blank adds it up. A figure typed on the recipe wins.
  - Tap a day's training tag (Weights / Treadmill / HIIT / Rest) to change it. New weeks start from Lift Log's schedule.
  - **Save as template** keeps a week you like for later.
- **Shop tab:** grouped by store, then aisle. Tap a row, or swipe it right, to tick it. The **$** button sets price, quantity, store, aisle and "local".
  Store, aisle and local are saved to the ingredient, so you fix an item once. A store you shop at in more than one
  place can have **branches** (Settings → Stores, e.g. `Supermarket: Mundaring, Kalamunda`): its section on the list gets a
  **Shopping at** choice, aisles are kept per branch, and items not yet mapped at that branch sit at the bottom with the
  first branch's aisle as a hint. **Regenerate** after changing the plan or pantry; ticks, prices and hand-added items are kept.
  **One list for the next shop:** generating a list for this week or a later one covers every meal still to come up to the
  end of that week, plus "Keep at least" top-ups. Anything unbought on earlier weeks' lists moves onto it (hand-added items
  show "carried over"), so generate whenever you're about to shop and use the one list. The Shop tab opens on it.
- **Include run out items** (tick box on the Shop tab): the list also buys one of everything the Larder has run out of, with
  no "Keep at least" needed. Something still in stock in another location or flavour doesn't count as run out.
- **Moving things in the Larder:** tap an item (or a 🍲 prepared meal), then **Move**. Pick how many with − / + (or **All**),
  then tap where it's going. It joins what's already there; prepared meals keep their cook date.
- **Flavours:** an ingredient can list flavours (Edit ingredient → **Flavours**, one per line), e.g. WPI: Chocolate, Vanilla.
  The Larder keeps each flavour separately, and any of them makes the recipe. With more than one in stock, Eaten asks
  which you had (the one with least left is picked); the eaten meal can still change it. On the shopping list, the **$**
  sheet says which flavour you bought (a new one joins the list) and it's remembered for next time.
- **Use by / best before:** optional dates on a larder row (tap it to set them). Within 3 days of either, or past best
  before, the row shows in bold amber; past use by, bold red. The location heading shows a ⚠, and the Meal Planner Now
  doc lists them under "Use soon or check".
- **Larder tab:** **+ Add to larder**, **🍲 + Prepared meal**, **Baked sourdough** and **Collected eggs** sit at the top. Below, each location (Fridge, Freezer, Pantry Shelf 1…; edit the list in Settings) folds open and closed, showing its 🍲 meals and item count, with ⚠ if something inside needs eating or freezing. **Search the larder** (under the buttons) shows only
  the items whose name matches, and only the locations that have one. It works by itself:
  ticking a bought item on the Shop tab adds it, and tapping **Eaten** on a meal you cooked takes that recipe's ingredients out
  (the whole batch; leftovers take nothing). Undo puts it back. Anything at zero moves to **Run out**; tap it to restock or
  remove it. **Baked sourdough** adds a loaf; **Collected eggs** adds eggs.
- **Pack sizes:** on the Shop tab's **$** sheet (or in Ingredients), set how the shop sells it, e.g. 1 kg. The list then buys whole
  packs ("Rice · 1 × 1 kg", with "need 500 g · 200 g in larder" underneath), and the price you enter becomes the price per pack,
  so next week's estimate scales. Bought a different amount? Change **Bought** and the larder follows.
- **Cooking a batch:** a meal that makes more than you eat shows **Cooked & eaten**. Tap it and say where the other portions
  went (it suggests the fridge for the next 3 days' meals, the rest to the freezer); the ingredients come out of the larder and
  the portions go in, marked 🍲 in their fridge or freezer. Leftovers and later meals of that recipe then just say **Eaten** and take a portion,
  fridge first. Under them it says where the portions are ("1 in the Fridge, 4 in the Freezer"), or **none in the larder** in orange
  if the cook was skipped or they've been eaten. Cooked ahead? Use **⋯ → Cooked, eating later**. Undo puts everything back.
- **Cook once, eat twice:** a lunch or dinner that cooks also cooks for the same recipe's lunches and dinners in the next
  3 days (batch recipes: as far as the plan goes), across weeks too, so Sunday's tuna mornay cooks 2 when Monday lunch is
  tuna mornay as well. Those later meals read "leftovers from Sun dinner". Change **Portions made** on the cook sheet if you
  made fewer, and the next one cooks its own. Breakfasts, snacks, shakes and rice-cooker recipes cook each time.
- **Spread the cooking:** the Week tab shows each day's cooks (🍳) and flags a day with more than one in orange.
- **Whole tins, onions, avocados:** edit an ingredient and set **Cooking uses** to **Whole ones** or **Halves** (for weighed
  things with a pack size, whole or half packs). Cooking rounds it up so nothing's left over: ⅔ of a tin uses the tin. When
  planning a meal would round up by more than a quarter, it asks: cook more serves to use it all, or use it all in these
  serves. The recipe sheet shows the rounded amount, with the exact one small beside it.
- **How much to put in:** tap a meal's name on Today to open its recipe. Each ingredient shows for **1 serve**; a meal you're
  cooking adds a **Cooking 6** column with the amounts for the whole cook, and says what they're for (this meal, leftovers,
  spare for the larder).
- **Keep at least:** for things you never want to run out of (kitty litter, dog biscuits, rice), tap the item in the Larder
  and set **Keep at least**, e.g. 2 bags. It counts across every location. When what's left after the week's meals would
  drop below it, the list tops it up ("keep at least 2 bag" under the line). In the Larder, "Min: 2 bag" sits under the amount
  and turns orange when it's below. Finish a
  bag, tap −, and the next list adds one. A top-up already on another week's unbought list isn't added twice.
- **Portions count before shopping:** spare portions in the larder cover the week's meals of that recipe first. Week shows it,
  e.g. "larder covers 2 · cooking 6 leaves 3 spare" or "from the larder". Batch recipes still cook a full batch when anything is
  short; the spare goes in the freezer.
- **Freezer and fridge:** the evening before a meal that needs a frozen portion, Today's prep shows **Move to fridge**. Cooked
  portions in the fridge for 3 days or more get an **eat or freeze** note with a **Freeze** button. Already have cooked meals
  put away? Larder → **🍲 + Prepared meal**.
- **Today tab:** today's protein and the training tag sit at the top. Every meal shows, even unplanned ones; tap **Eaten**
  (or **Cooked & eaten**) on a planned meal, **⋯** to swap or skip it, and a meal's **+** to add anything else to it, including the shake (Snack).
- **Picking a recipe** (Swap, Add food, or a Week slot): type to search names and tags, or tap from the list. **Usual** at the top is what you've logged most in the last six weeks, favouring the meal you're adding to.
  Recipe names lead with the food you'd look for, with brand and details in brackets at the end: *Bulgogi with rice (Costco)*, *Shake, post-workout (WPI, Oatly)*.
- **Recipes tab:** search, filter by tag, add or edit. Typing a new ingredient name creates it; set its store and aisle under **Ingredients**.
  Recipes flagged "contains lactose" show a red ⚠ badge everywhere.

### Drive sync

The chip next to the menu shows the state:

| Chip | Meaning |
|---|---|
| **Drive: sign in** | Tap to sign in to Google (one tap; a Google window flashes up). The sign-in is kept in memory only and lasts about an hour. Since 1.6.0 the app tries to renew it quietly when you open it, and remembers your account so the tap skips the account chooser. If the phone blocks the quiet attempt, tap the chip as before. |
| **Inbox 2** | Files from Claude are waiting. Tap to review: each shows Claude's note and a summary, with **Apply** or **Skip**. |
| **Drive •** | Changes are waiting to be saved to the outbox (about a minute after any change, or when you leave the app). |
| **Drive ✓** | Up to date. |
| **Drive ⚠** | Something failed; Settings shows the error. |

**Asking Claude by chat or voice:** with every save the app also writes a Google Doc, **Meal Planner Now**, to the outbox:
the next 8 days of meals, the shopping list by store, and the Larder, in plain English. Claude's Drive connector can read it
(it can't read the JSON). Add a line to your Claude profile preferences pointing to it, e.g. *"For my meal plan, shopping list
or larder, read the Google Doc 'Meal Planner Now'."*

Applying a file never overwrites anything changed more recently on the phone, and the same file is never applied twice.
Logging works offline as usual; the outbox catches up the next time the app is open, online and signed in.
**Sign out** in Settings revokes the app's access.

### Other devices (kitchen tablet, PC)

Install the app on another device the same way (Chrome or Edge: **Add to Home screen** or the install icon), then **⋮ → Settings → Google Drive**:
set **This device** to **View-only** and tap **Find my folders in Drive** (it signs in and finds `meal-planner-data` for you;
pasting the outbox folder ID or link works too).

A view-only device shows the phone's Today, Week, shopping list, pantry and recipes, with a **Recipe** button for ingredients and method.
It replaces its own copy with `latest.json` on open, when you come back to it, every 5 minutes while showing, and when you tap the chip
(**View · 8:10 am** is when the phone last saved). It never writes to Drive and never reads the inbox, and editing is hidden.
Changes are made on the phone only. Only one device, the phone, should be the **Main phone**: a second main device would overwrite `latest.json`.

### Sharing with someone (two phones, one plan)

Two people can share the plan, shopping list, larder and recipes, each on their own phone and Google account.
Drive sync needs to be set up in this copy of the app (step 2 above); the Claude mailbox folders are not needed.

1. On the first phone: **⋮ → Settings → Share with someone**, type your name, tap **Start a shared folder**
   (it makes `Meal Planner shared` in your Drive), then put the other person's Google email under **Invite** and tap it.
2. On the second phone: type your name and tap **Find our shared folder**.

Each phone writes its own file in that folder and reads the other's: every 20 seconds while the app is open, a few
seconds after any change, and when you tap the chip (**Shared ✓**, or **Shared •** with changes waiting). The newest change
to each thing wins, and deleted things stay deleted. If you both change the same thing within a few seconds, only the
later change is kept. **Stop sharing** leaves everything on both phones; changes just stop going between them.

### Staying signed in (optional sign-in helper)

Google's sign-in in a web app lasts an hour, and on an iPhone renewing it needs a tap. The optional helper in
`server/` (run on an always-on machine such as Ecto-Server, reached through a Cloudflare Tunnel) keeps each phone
signed in for good. See `server/SETUP.md`. Without it, everything still works; you just tap the chip to sign in.

### Reminders

| Reminder | When |
|---|---|
| Load the rice cooker | Evening before a breakfast recipe tagged *rice cooker* |
| Move the freezer portion to the fridge | Evening before a leftovers slot marked *from the freezer* (set automatically for batch recipes 3+ days later). Not for recipes ticked *Eaten from frozen* (ice cream) |
| Take a frozen ingredient out to thaw | Evening before a meal that cooks with it, when the fridge and pantry don't hold enough but a freezer does (**Move to fridge** moves it in the Larder). Not for ingredients ticked *Cook from frozen* |
| The recipe's *Night before* note (e.g. "Cook the rice") | Evening before that recipe is cooked |
| Sunday planning | Sunday morning: plan next week and generate the shopping list |

Times are set in Settings. Android can't wake a closed web app at a set time, so notifications only fire while the app is open or in the background.
The reminders always show on the **Today** screen. For alerts you can rely on, tap **Settings → Add the next 7 days to my calendar** each Sunday and open the file with Google Calendar.

## Exporting

With Drive sync on, `latest.json` in the outbox is always the current full export. **⋮ → Export data** still downloads three files by hand:

| File | Contents |
|---|---|
| `meal-planner-YYYY-MM-DD.json` | Every store, with `schemaVersion` (same format as the outbox; see [DATA.md](DATA.md)) |
| `meal-planner-YYYY-MM-DD-meal-log.csv` | One row per meal eaten: date, slot, training tag, planned vs swapped vs extra, recipe or text, servings, protein (g), lactose flag |
| `meal-planner-YYYY-MM-DD-shopping.csv` | One row per shopping item: week, store, aisle, qty, ticked, price (AUD), local, plan or manual |

The `training` column uses Lift Log's session types (`lift`, `walk`, `hiit`, `rest`), so it joins Lift Log's export on `date`.

**Import** (⋮ → Import data) accepts a full export or a patch file, under the same merge rule as the inbox. Use it to move to a new phone.

## Changing things

- **App changes:** edit the files, bump `CACHE` in `sw.js` (e.g. `meal-planner-v3`), commit and push. The phone picks up the new version the second time the app is opened.
- **Data never goes in this repo.** It syncs to Drive, so `.gitignore` excludes `*.json` and `meal-planner-data/`. The data folders sit next to this one, not inside it.
- **Testing on the PC:** run `python -m http.server 8766` in this folder and open `http://localhost:8766`. Drive sign-in only works from the GitHub Pages address.
- **Automated tests:** with the same server running, open `http://localhost:8766/tests.html` and press **Run all tests** (or add `?auto`).
  Each scenario runs the real app against its own test database with Google Drive faked, so real data is never touched.
  Run it before every release; when a bug turns up, add a scenario for it in `tests/suite.js`.
