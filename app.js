(() => {
  'use strict';

  const APP_VERSION = '2.27.0';
  const SCHEMA_VERSION = 1;
  const $ = (sel, el = document) => el.querySelector(sel);

  // ---------- constants ----------
  // Test mode (tests.html, on localhost only): its own database and storage keys and no service worker,
  // so the test suite can never touch real data. It also exposes a few internals for the tests to read.
  const TEST = /[?&]test=1(&|$)/.test(location.search) && /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
  const DB_NAME = TEST ? 'meal-planner-test' : 'meal-planner', LS = TEST ? 'mpt.' : 'mp.';
  const STORES = ['ingredients', 'recipes', 'weekPlans', 'shoppingItems', 'pantryItems', 'mealLogs', 'settings'];
  const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'];
  const SLOT_LABEL = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' };
  // Same values as Lift Log's session_type, so the two exports join on date.
  const TRAINING = { lift: 'Weights', walk: 'Treadmill', hiit: 'HIIT', rest: 'Rest' };
  const TRAINING_ORDER = ['lift', 'walk', 'hiit', 'rest'];
  const LIFT_LOG_SCHEDULE = { 1: 'lift', 2: 'walk', 3: 'lift', 4: 'hiit', 5: 'lift' };   // from Lift Log's program.js
  const LIFT_LOG_HIIT_FROM = '2026-10-08';
  const TAGS = ['batch', 'quick', 'cook once eat twice', 'rice cooker', 'Costco ready-meal'];
  const LACTOSE = { none: 'Lactose-free', low: 'Low lactose', contains: 'Contains lactose' };
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const WEEKDAY = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];   // index within a week plan
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DEFAULT_SETTINGS = {
    bodyweightKg: null, proteinTargetGPerKg: 2.0,
    reminderTimes: { evening: '20:00', batchCook: '10:00' },
    stores: ['Costco', 'Butcher', 'Market', 'Supermarket'],
    locations: ['Fridge', 'Freezer', 'Chest Freezer', 'Pantry Shelf 1', 'Pantry Shelf 2', 'Pantry Shelf 3', 'Pantry Shelf 4', 'Pantry Ground'],
  };

  // ---------- dates & formatting ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function parseYmd(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function addDays(s, n) { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); }
  function todayStr() { return ymd(new Date()); }
  function mondayOf(s) { return addDays(s, -((parseYmd(s).getDay() + 6) % 7)); }
  function nowIso() { return new Date().toISOString(); }
  const fmtDate = s => { const d = parseYmd(s); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };   // ddd d MMM
  const dowOf = s => DOW[parseYmd(s).getDay()];
  function localStamp(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const round = (n, dp = 1) => Math.round(n * 10 ** dp) / 10 ** dp;
  const money = n => '$' + (Math.round(n * 100) / 100).toFixed(2);
  const gram = n => (n == null ? '? g' : `${Math.round(n)} g`);
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const clone = o => JSON.parse(JSON.stringify(o));

  // ---------- units ----------
  // g/kg and ml/L are summed together; any other unit (each, tin, pack, loaf…) is summed as-is.
  const BASE = { g: ['g', 1], kg: ['g', 1000], ml: ['ml', 1], l: ['ml', 1000] };
  function norm(qty, unit) {
    const u = (unit || '').trim() || 'each', b = BASE[u.toLowerCase()];
    return b ? { qty: qty * b[1], unit: b[0], measured: true } : { qty, unit: u, measured: false };
  }
  // "Round up to" on an ingredient (`useWhole`: 'whole' or 'half'; missing = any amount, as before): cooking uses whole
  // (or half) tins, onions, avocados, so nothing's left over. Counted units round to whole or half of that unit;
  // weighed or measured ones to whole or half packs, when the ingredient has a pack size. Rounds up, ignoring a hair over.
  const WHOLE_STEP = { whole: 1, half: 0.5 };
  function roundUse(ing, qty, unit) {
    const s = WHOLE_STEP[ing && ing.useWhole];
    if (!s || !(qty > 0)) return qty;
    const n = norm(qty, unit);
    let step = s;
    if (n.measured) {
      const p = Number(ing.packQty) > 0 && ing.packUnit ? norm(Number(ing.packQty), ing.packUnit) : null;
      if (!p || p.unit !== n.unit) return qty;
      step = s * p.qty;
    }
    return round(Math.max(1, Math.ceil(n.qty / step - 0.01)) * step / norm(1, unit).qty, 3);
  }
  // One recipe line for `factor` × the recipe, rounded as above.
  function cookUse(x, factor) {
    const qty = (Number(x.qty) || 0) * factor;
    return { qty: roundUse(byId('ingredients', x.ingredientId), qty, x.unit), raw: qty, unit: x.unit };
  }
  function fmtQty(qty, unit) {
    if (qty == null) return '';
    if (unit === 'g' && qty >= 1000) return `${round(qty / 1000, 2)} kg`;
    if (unit === 'ml' && qty >= 1000) return `${round(qty / 1000, 2)} L`;
    return `${round(qty, 2)} ${unit || ''}`.trim();
  }

  // ---------- IndexedDB ----------
  // Everything is loaded into memory at start (it's one person's data) and written through on change.
  let db;
  const S = {};
  let settings;

  function openDb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => {
        for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  function getAll(store) {
    return new Promise((res, rej) => {
      const q = db.transaction(store).objectStore(store).getAll();
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  }
  function write(store, puts = [], dels = []) {
    return new Promise((res, rej) => {
      const tx = db.transaction(store, 'readwrite'), os = tx.objectStore(store);
      puts.forEach(p => os.put(p)); dels.forEach(id => os.delete(id));
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    }).catch(e => toast('Could not save on this device: ' + e.message));
  }
  // Stamps and saves records (new ones get an id), keeping the in-memory copy in step.
  function put(store, recs) {
    recs = Array.isArray(recs) ? recs : [recs];
    const t = nowIso();
    for (const r of recs) {
      if (!r.id) r.id = store === 'pantryItems' ? larderId(r) : uuid();
      if (!r.createdAt) r.createdAt = t;
      r.updatedAt = t;
      const i = S[store].findIndex(x => x.id === r.id);
      if (i < 0) S[store].push(r); else S[store][i] = r;
    }
    unTomb(store, recs.map(r => r.id));
    markDirty();
    return write(store, recs);
  }
  function remove(store, ids) {
    ids = (Array.isArray(ids) ? ids : [ids]).filter(Boolean);
    if (!ids.length) return Promise.resolve();
    S[store] = S[store].filter(x => !ids.includes(x.id));
    addTombs(store, ids, nowIso());
    markDirty();
    return write(store, [], ids);
  }
  // A new Larder row's id comes from what it is and where, so two shared phones adding to the same spot make one row.
  function larderId(r) {
    const id = (isPortion(r) ? `portion-${r.recipeId}-${r.location || ''}-${r.cookedOn || ''}`
      : `larder-${r.ingredientId}-${r.location || ''}-${r.flavour || ''}-${norm(1, r.unit).unit}`).replace(/\s+/g, '_').slice(0, 100);
    return byId('pantryItems', id) ? uuid() : id;
  }
  // Deletions are remembered for 60 days ({store: {id: when}}), on this device, so a shared phone's older copy of a
  // deleted record doesn't bring it back. Shared with the other phone in this phone's household file.
  const TOMB_DAYS = 60;
  let tombCache = null;
  function tombs() {
    if (!tombCache) { try { tombCache = JSON.parse(localStorage.getItem(LS + 'tombs') || '{}'); } catch (e) { tombCache = {}; } }
    return tombCache;
  }
  function saveTombs() {
    const cut = Date.now() - TOMB_DAYS * 86400000, t = tombs();
    for (const s of Object.keys(t)) { for (const id of Object.keys(t[s])) if (!(Date.parse(t[s][id]) > cut)) delete t[s][id]; if (!Object.keys(t[s]).length) delete t[s]; }
    try { localStorage.setItem(LS + 'tombs', JSON.stringify(t)); } catch (e) { /* ignore */ }
  }
  const tombAt = (store, id) => { const v = (tombs()[store] || {})[id]; return v ? Date.parse(v) || 0 : 0; };
  function addTombs(store, ids, at) {
    if (store === 'settings' || !ids.length) return;
    const t = tombs(), m = t[store] || (t[store] = {}), ms = Date.parse(at);
    ids.forEach(id => { if (!(tombAt(store, id) >= ms)) m[id] = at; });
    saveTombs();
  }
  function unTomb(store, ids) {
    const m = tombs()[store];
    if (!m || !ids.some(id => m[id])) return;
    ids.forEach(id => delete m[id]);
    saveTombs();
  }
  const byId = (store, id) => S[store].find(x => x.id === id);
  const ingByName = name => S.ingredients.find(i => i.name.trim().toLowerCase() === String(name).trim().toLowerCase());
  const ingName = id => { const i = byId('ingredients', id); return i ? i.name : '(deleted ingredient)'; };
  const sortByName = arr => [...arr].sort((a, b) => a.name.localeCompare(b.name));

  // A fresh install starts empty: the public site carries no personal data.
  // Recipes and plans arrive from the Drive inbox or an imported file.
  async function firstRun() {
    const t = nowIso();
    await write('settings', [{ id: 'settings', createdAt: t, updatedAt: t, ...clone(DEFAULT_SETTINGS) }]);
  }

  async function loadAll() {
    for (const s of STORES) S[s] = await getAll(s);
    settings = S.settings.find(x => x.id === 'settings');
    settings.reminderTimes = { ...DEFAULT_SETTINGS.reminderTimes, ...(settings.reminderTimes || {}) };
    if (!Array.isArray(settings.locations)) settings.locations = [...DEFAULT_SETTINGS.locations];
    // 2.5.0: meals hold lists of items. Older plans and logs are brought up to date once, here.
    const plans = S.weekPlans.filter(p => Array.isArray(p.days) && normPlan(p));
    if (plans.length) await write('weekPlans', plans);
    await normLogs();
  }
  const saveSettings = () => put('settings', settings);

  // ---------- UI state ----------
  const ui = {
    view: 'today', date: todayStr(), today: todayStr(), week: mondayOf(todayStr()), shopWeek: mondayOf(todayStr()),
    modal: null, recipeQuery: '', larderQuery: '', recipeTag: '', hideTicked: false,
  };

  // ---------- week plans ----------
  function defaultTraining(date) {
    const t = LIFT_LOG_SCHEDULE[parseYmd(date).getDay()] || 'rest';
    return t === 'hiit' && date < LIFT_LOG_HIIT_FROM ? 'walk' : t;
  }
  const planFor = weekStart => S.weekPlans.find(p => p.weekStart === weekStart) || null;
  const templates = () => S.weekPlans.filter(p => p.templateName).sort((a, b) => a.templateName.localeCompare(b.templateName));
  function blankPlan(weekStart) {
    return {
      // A fixed id per week, so two shared phones that each start the same week make one plan, not two.
      id: 'week-' + weekStart, weekStart, days: Array.from({ length: 7 }, (_, i) => {
        const date = addDays(weekStart, i);
        return { date, training: defaultTraining(date), slots: {} };
      }),
    };
  }
  const viewPlan = weekStart => planFor(weekStart) || blankPlan(weekStart);
  const planIsEmpty = p => p.days.every(d => SLOTS.every(k => !itemsOf(d, k).length));
  function locateDay(date) {
    const plan = viewPlan(mondayOf(date));
    return { plan, i: plan.days.findIndex(d => d.date === date) };
  }
  // A meal holds a list of items (a shake and eggs), each with an `id` that meal logs and leftovers point at.
  // Before 2.5.0 a meal held one item; normPlan turns that (and any patch still written that way) into a list of one.
  function itemsOf(day, k) { const v = day && day.slots[k]; return Array.isArray(v) ? v : []; }
  const findItem = (day, k, id) => itemsOf(day, k).find(x => x.id === id) || null;
  const itemKey = (date, k, id) => `${date}|${k}|${id}`;
  const newItemId = () => Math.random().toString(36).slice(2, 8);
  // Every item in a plan, by day and meal: { d: the day, i: its index, k: the meal, x: the item }.
  function planItems(plan) {
    const out = [];
    if (plan) plan.days.forEach((d, i) => SLOTS.forEach(k => itemsOf(d, k).forEach(x => out.push({ d, i, k, x }))));
    return out;
  }
  const sameItem = (a, b) => (a.ingredientId ? a.ingredientId === b.ingredientId : a.recipeId ? a.recipeId === b.recipeId : a.text != null ? a.text === b.text
    : !!(a.leftoverOf && b.leftoverOf && a.leftoverOf.day === b.leftoverOf.day && a.leftoverOf.slot === b.leftoverOf.slot));
  // Makes every meal a list of items with ids; returns true if anything changed. An item arriving without an id (a
  // patch rewriting the week) keeps the id of the matching item already in that meal, so ticks stay attached.
  // Leftovers without an item mean the first item of that meal.
  function normPlan(p, old) {
    let changed = false;
    p.days.forEach((d, di) => {
      if (!d.slots || typeof d.slots !== 'object' || Array.isArray(d.slots)) { d.slots = {}; changed = true; }
      for (const k of Object.keys(d.slots)) {
        const was = d.slots[k], list = (Array.isArray(was) ? was : [was]).filter(x => x && typeof x === 'object' && !Array.isArray(x));
        if (!Array.isArray(was) || list.length !== was.length) changed = true;
        const seen = new Set(), prev = old && old.days && old.days[di] ? itemsOf(old.days[di], k) : [];
        list.forEach(x => {
          if (typeof x.id !== 'string' || !x.id || seen.has(x.id)) {
            const match = prev.find(o => !seen.has(o.id) && !list.some(y => y.id === o.id) && sameItem(x, o));
            x.id = match ? match.id : newItemId(); changed = true;
          }
          seen.add(x.id);
        });
        if (list.length) d.slots[k] = list; else delete d.slots[k];
      }
    });
    p.days.forEach(d => Object.values(d.slots).forEach(list => list.forEach(x => {
      const o = x.leftoverOf;
      if (o && typeof o === 'object' && !o.item) { const src = itemsOf(p.days[o.day], o.slot)[0]; if (src) { o.item = src.id; changed = true; } }
    })));
    return changed;
  }
  // Planned meal logs name the item they ticked off. Older ones (and patched ones without it) mean the first item in
  // that meal not already ticked.
  function normLogs() {
    const fixed = [];
    for (const l of S.mealLogs) {
      if (l.extra || l.item || !SLOTS.includes(l.slot)) continue;
      const { plan, i } = locateDay(l.date);
      const x = i >= 0 && itemsOf(plan.days[i], l.slot).find(x => !S.mealLogs.some(o => o !== l && !o.extra && o.date === l.date && o.slot === l.slot && o.item === x.id));
      if (x) { l.item = x.id; fixed.push(l); }
    }
    return fixed.length ? write('mealLogs', fixed) : Promise.resolve();
  }
  // Copies days (training + slots) from a week or template onto a week's dates.
  // An item's `cooked` record belongs to that day's cook; copies of a week (or templates) start uncooked.
  function freshSlots(slots) {
    const out = clone(slots);
    Object.values(out).forEach(list => (Array.isArray(list) ? list : []).forEach(x => { if (x) delete x.cooked; }));
    return out;
  }
  function applyDays(weekStart, days) {
    const plan = viewPlan(weekStart);
    plan.days = days.map((d, i) => ({ date: addDays(weekStart, i), training: d.training, slots: freshSlots(d.slots) }));
    put('weekPlans', plan);
  }

  // "Same as yesterday": what a meal held the day before, as new plan items. From Today (`eaten`) it's what was eaten
  // there (planned, swapped or extra; not skipped), else what was planned; from the week, the plan. Leftovers stay
  // leftovers within a week; across weeks they become the recipe itself.
  function itemsBefore(date, k, eaten) {
    const prev = addDays(date, -1), fresh = x => (x.recipeId ? (byId('recipes', x.recipeId) ? { recipeId: x.recipeId, servings: x.servings || 1, cook: null } : null)
      : x.ingredientId ? (byId('ingredients', x.ingredientId) ? { ingredientId: x.ingredientId, qty: x.qty, unit: x.unit } : null)
      : x.text ? { text: x.text, proteinG: x.proteinG == null ? null : x.proteinG } : null);
    if (eaten) {
      const got = logsFor(prev).filter(l => l.slot === k && !l.skipped).map(fresh).filter(Boolean);
      if (got.length) return got;
    }
    const { plan, i } = locateDay(prev);
    if (i < 0) return [];
    return itemsOf(plan.days[i], k).map(x => {
      if (!x.leftoverOf) return fresh(x);
      if (mondayOf(prev) === mondayOf(date)) return { leftoverOf: { ...x.leftoverOf }, servings: x.servings || 1, freezer: !!x.freezer };
      const r = resolveItem(plan, i, k, x);
      return r && r.recipe ? { recipeId: r.recipe.id, servings: x.servings || 1, cook: null } : null;
    }).filter(Boolean);
  }
  // Adds items to a meal's plan; returns their names.
  function addItems(date, k, items) {
    const { plan, i } = locateDay(date), list = itemsOf(plan.days[i], k);
    items.forEach(x => list.push({ ...x, id: newItemId() }));
    plan.days[i].slots[k] = list;
    put('weekPlans', plan);
    return items.map(x => itemName(resolveItem(plan, i, k, x)));
  }
  const itemName = r => (r.kind === 'ingredient' ? `${r.label} ${r.sub}` : r.label);
  // The "Same as yesterday" button and the line naming what it adds.
  function sameAsButton(date, k, eaten, action) {
    const items = date ? itemsBefore(date, k, eaten) : [];
    if (!items.length) return '';
    const { plan, i } = locateDay(date);
    const prev = addDays(date, -1);
    return `<button class="btn wide" style="margin-top:12px" data-action="${action}">Same as ${eaten && prev === addDays(ui.today, -1) ? 'yesterday' : dowOf(prev)}</button>
      ${hint(esc(items.map(x => itemName(resolveItem(plan, i, k, x))).join(', ')))}`;
  }

  // Later items in the same week eating leftovers of this one.
  function leftoverSlots(plan, dayIdx, key, id) {
    return planItems(plan).filter(({ x }) => id && x.leftoverOf && x.leftoverOf.day === dayIdx && x.leftoverOf.slot === key && x.leftoverOf.item === id)
      .map(({ i, k, x }) => ({ day: i, slot: k, id: x.id, servings: x.servings || 1 }));
  }
  // What a cook item makes when "Servings to cook" is left blank: this meal plus its leftovers in the plan.
  // Batch recipes cook at least the whole recipe (the spare goes to the freezer).
  function plannedCook(plan, dayIdx, key, id, recipe, servings) {
    const planned = servings + leftoverSlots(plan, dayIdx, key, id).reduce((t, x) => t + x.servings, 0);
    return (recipe.tags || []).includes('batch') ? Math.max(planned, recipe.servings || 1) : planned;
  }
  // The note under a meal that cooks more than it eats: where the rest goes. `lefts` = the later meals the cook covers
  // (its Leftovers and the same recipe's meals coming up, from weekAlloc's slotFor); without it, just its Leftovers.
  const mealAt = x => `${WEEKDAY[x.date ? dayIdx(x.date) : x.day]} ${x.slot}`;
  function cookNote(r, amt, lefts) {
    if (!r || r.kind !== 'recipe' || !(amt > r.servings)) return '';
    lefts = lefts || r.leftovers || [];
    const extra = round(amt - r.servings, 2);
    const want = lefts.reduce((t, x) => t + x.servings, 0), forLeft = Math.min(extra, want), spare = round(extra - forLeft, 2);
    const parts = [`cook ${amt}`];
    if (forLeft > 0) parts.push(`${forLeft} for leftovers${forLeft === want ? ' (' + lefts.map(mealAt).join(', ') + ')' : ''}`);
    if (spare > 0) parts.push(`${spare} spare for the larder`);
    return parts.join(' · ');
  }

  // Planning a recipe whose rounding to whole tins (onions, packs…) would add more than a quarter: what to ask.
  // The line that rounds up the most, and the fewest serves above this cook (up to 12) that use it nearly exactly.
  const WHOLE_ASK = 0.25;
  function wholeAsk(m, v, old) {
    const r = byId('recipes', v.recipeId);
    if (!r || (old && old.recipeId === v.recipeId && old.servings === v.servings && (Number(old.cook) || null) === (Number(v.cook) || null))) return null;
    // What it would cook once saved: the plan worked out with this meal in it (portions, earlier cooks and all).
    const plan = viewPlan(ui.week), day = plan.days[m.day], was = day.slots[m.slot], tmp = { ...v, id: old ? old.id : '~whole' };
    let amt;
    try {
      day.slots[m.slot] = old ? itemsOf(day, m.slot).map(x => (x === old ? tmp : x)) : [...itemsOf(day, m.slot), tmp];
      amt = day.date ? weekAlloc(ui.week).slotCook[itemKey(day.date, m.slot, tmp.id)] : null;
    } finally { if (was === undefined) delete day.slots[m.slot]; else day.slots[m.slot] = was; }
    if (amt == null) amt = Number(v.cook) > 0 ? Number(v.cook) : plannedCook(plan, m.day, m.slot, m.item, r, v.servings);
    if (!(amt > 0)) return null;
    const extra = (x, k) => { const u = cookUse(x, k / (r.servings || 1)); return { x, ...u, extra: u.raw > 0 ? (u.qty - u.raw) / u.raw : 0 }; };
    const worst = r.ingredients.filter(x => WHOLE_STEP[(byId('ingredients', x.ingredientId) || {}).useWhole])
      .map(x => extra(x, amt)).sort((a, b) => b.extra - a.extra)[0];
    if (!worst || worst.extra <= WHOLE_ASK + 0.001) return null;
    let n = null;
    for (const ok of [0.05, WHOLE_ASK]) {
      for (let k = Math.floor(amt) + 1; k <= 12 && n == null; k++) if (extra(worst.x, k).extra <= ok + 0.001) n = k;
      if (n != null) break;
    }
    return { amt, n, name: ingName(worst.x.ingredientId), raw: worst.raw, qty: worst.qty, unit: worst.x.unit };
  }

  // What a meal being edited would cook with "Servings to cook" left blank (0 when earlier cooks or the Larder cover it).
  function autoCook(m, r) {
    const plan = viewPlan(ui.week), day = plan.days[m.day], sl = m.item && findItem(day, m.slot, m.item);
    if (sl && sl.recipeId === r.id && !(Number(sl.cook) > 0) && day.date) {
      const amt = weekAlloc(ui.week).slotCook[itemKey(day.date, m.slot, sl.id)];
      if (amt != null) return amt;
    }
    return plannedCook(plan, m.day, m.slot, m.item, r, Number(m.servings) || 1);
  }
  // Why a cook makes this many, for the recipe sheet: "this meal + 2 leftovers (Wed dinner, Fri dinner) + 1 spare".
  function cookWhy(r, amt, lefts) {
    const note = cookNote(r, amt, lefts);
    return note ? 'this meal · ' + note.split(' · ').slice(1).join(' · ') : '';
  }

  // ---------- protein from ingredients ----------
  // An ingredient's protein: proteinPer100g (g per 100 g, or per 100 ml) for weighed or measured things, proteinEach
  // (g per one) for counted ones (eggs, tins), going by its recipe unit.
  const counted = ing => !norm(1, ing && ing.defaultUnit).measured;
  const proteinField = ing => (counted(ing) ? 'proteinEach' : 'proteinPer100g');
  const proteinLabel = ing => (counted(ing) ? (u => (u === 'each' ? 'Protein each (g)' : `Protein per ${u} (g)`))(norm(1, ing && ing.defaultUnit).unit) : `Protein per 100 ${norm(1, ing && ing.defaultUnit).unit} (g)`);
  const proteinSet = ing => !!ing && hasNum(ing[proteinField(ing)]);
  function ingProtein(ing, qty, unit) {
    if (!ing) return null;
    const n = norm(Number(qty) || 0, unit || ing.defaultUnit);
    if (n.measured) return hasNum(ing.proteinPer100g) ? n.qty / 100 * Number(ing.proteinPer100g) : null;
    return hasNum(ing.proteinEach) && n.unit === norm(1, ing.defaultUnit).unit ? n.qty * Number(ing.proteinEach) : null;
  }
  // Saves a protein figure typed on a meal sheet to the ingredient (blank leaves it alone).
  function saveIngProtein(ing, v) {
    if (!ing || !hasNum(v) || Number(v) < 0) return;
    ing[proteinField(ing)] = Number(v); put('ingredients', ing);
  }
  // A recipe's protein per serving from its ingredients: { g, missing: names without protein }. g is null when none has any.
  function recipeCalc(ingredients, servings) {
    let g = 0, any = false;
    const missing = [];
    for (const x of ingredients) {
      const ing = byId('ingredients', x.ingredientId), p = ingProtein(ing, x.qty, x.unit);
      if (p == null) { if (ing) missing.push(ing.name); } else { g += p; any = true; }
    }
    return { g: any ? round(g / (Number(servings) || 1)) : null, missing };
  }
  // Protein per serving: the recipe's own figure when set, else added up from its ingredients.
  const proteinPer = r => (!r ? null : r.proteinPerServingG != null ? r.proteinPerServingG : recipeCalc(r.ingredients || [], r.servings).g);
  // "40 g", "2 L", "× 2" (counted in each).
  const amtText = (qty, unit) => (!unit || unit === 'each' ? `× ${round(Number(qty) || 0, 2)}` : fmtQty(Number(qty) || 0, unit));

  // What a planned item means for display, logging and protein.
  function resolveItem(plan, dayIdx, key, s) {
    if (!s) return null;
    if (s.leftoverOf) {
      const src = findItem(plan.days[s.leftoverOf.day], s.leftoverOf.slot, s.leftoverOf.item);
      const r = src && src.recipeId ? byId('recipes', src.recipeId) : null;
      const n = s.servings || 1;
      return {
        kind: 'leftover', recipe: r, servings: n, label: r ? r.name : (src && src.text) || 'Leftovers',
        protein: r && proteinPer(r) != null ? proteinPer(r) * n : null,
        sub: `from the larder${s.freezer ? ' · freezer' : ''}`, freezer: !!s.freezer, src: s.leftoverOf,
      };
    }
    if (s.ingredientId) {
      const ing = byId('ingredients', s.ingredientId);
      if (!ing) return { kind: 'text', label: '(deleted ingredient)', servings: 1, protein: null, sub: '' };
      const qty = Number(s.qty) || 0, unit = s.unit || ing.defaultUnit || '';
      return { kind: 'ingredient', ing, qty, unit, servings: 1, label: ing.name, sub: amtText(qty, unit), protein: ingProtein(ing, qty, unit) };
    }
    if (s.recipeId) {
      const r = byId('recipes', s.recipeId), n = s.servings || 1;
      if (!r) return { kind: 'text', label: '(deleted recipe)', servings: n, protein: null, sub: '' };
      const leftovers = leftoverSlots(plan, dayIdx, key, s.id), planned = n + leftovers.reduce((t, x) => t + x.servings, 0);
      const fixed = Number(s.cook) > 0, cook = fixed ? Number(s.cook) : plannedCook(plan, dayIdx, key, s.id, r, n);
      // A typed cook amount, or a batch recipe cooking past the plan, cooks in full whenever anything is uncovered.
      return { kind: 'recipe', recipe: r, servings: n, label: r.name, sub: n !== 1 ? `${n} servings` : '', cook,
        cookFixed: fixed || cook > planned, leftovers,
        protein: proteinPer(r) != null ? proteinPer(r) * n : null };
    }
    return { kind: 'text', label: s.text || '', servings: 1, protein: s.proteinG != null ? s.proteinG : null, sub: '' };
  }
  function plannedProtein(plan, i) {
    let total = 0, unknown = false;
    for (const k of SLOTS) for (const x of itemsOf(plan.days[i], k)) { const r = resolveItem(plan, i, k, x); if (r.protein == null) unknown = true; else total += r.protein; }
    return { total, unknown };
  }

  // ---------- meal log & protein ----------
  const logsFor = date => S.mealLogs.filter(l => l.date === date).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const proteinOn = date => logsFor(date).reduce((t, l) => t + (Number(l.proteinG) || 0), 0);
  const proteinTarget = () => (settings.bodyweightKg ? Math.round(settings.bodyweightKg * settings.proteinTargetGPerKg) : null);
  // `draw` (optional) is the share of the recipe that was cooked: the whole batch for a planned cook slot,
  // servings / recipe servings for anything else. Those ingredients leave the larder, and the log keeps
  // `pantryUsed` so un-logging puts exactly that back.
  function addLog(fields) {
    const { draw, ...rest } = fields;
    const log = { date: ui.date, slot: null, recipeId: null, text: null, servings: 1, proteinG: null, planned: false, extra: false, ...rest };
    if (draw > 0 && log.recipeId) {
      const used = drawRecipe(log.recipeId, draw);
      if (used.length) log.pantryUsed = used;
    }
    put('mealLogs', log);
    return log;
  }
  // Eating an ingredient as it is (a banana, a tub of yoghurt): it comes out of the larder, and the flavour question
  // follows if there's a choice.
  function logIngredient(fields, ing, qty, unit) {
    const used = pantryTake(ing.id, qty, unit), p = ingProtein(ing, qty, unit);
    const log = addLog({ ...fields, ingredientId: ing.id, qty, unit, servings: 1, proteinG: p == null ? null : round(p), ...(used.length ? { pantryUsed: used } : {}) });
    if (!askFlavours({ log: log.id })) render();
  }

  // ---------- shopping list ----------
  // What still has to be bought for a week: ingredients of meals not yet cooked (scaled by servings cooked),
  // minus what's in the larder now. Meals already logged are skipped: their ingredients have left the larder
  // (or, if swapped or skipped, they were never cooked).
  const loggedItems = () => new Set(S.mealLogs.filter(l => !l.extra && l.item).map(l => itemKey(l.date, l.slot, l.item)));
  // ---------- who cooks what ----------
  // Cooked food keeps this many days in the fridge (the same age the Larder flags "eat or freeze").
  const FRIDGE_DAYS = 3;
  // Cook once, eat over the next few days: a lunch or dinner that cooks also cooks for the same recipe's lunches and
  // dinners coming up, across weeks too (tuna mornay Sunday dinner and Monday lunch cooks 2 on Sunday). Ordinary recipes
  // look as far ahead as the fridge keeps them; batch recipes freeze, so they look as far as the plan goes. Breakfasts,
  // snacks, shakes and rice-cooker recipes cook each time. A typed "Servings to cook" is never pulled into another cook.
  const cookOnceOK = (k, recipe) => (k === 'lunch' || k === 'dinner') && !recipe.isShake && !(recipe.tags || []).includes('rice cooker');
  const dayIdx = date => (parseYmd(date).getDay() + 6) % 7;
  // One pass over every meal still to eat, oldest first, carrying each recipe's portions on hand (the Larder now,
  // then what each cook leaves). A meal the portions cover cooks nothing; one they don't becomes a cook for itself,
  // its Leftovers, and the same recipe's meals coming up (above). Returns, per item key: slotCook (what it cooks),
  // slotFor (the later meals that cook covers) and slotFrom (the cook a later meal eats from); and per week and
  // recipe: needed, covered (portions on hand when the week reaches it), cook and spare.
  function allocPass(weeks) {
    const done = loggedItems(), pot = new Map(), out = { weeks: new Map(), slotCook: {}, slotFor: {}, slotFrom: {}, slotHave: {} };
    S.pantryItems.filter(x => isPortion(x) && Number(x.qty) > 0).forEach(x => pot.set(x.recipeId, (pot.get(x.recipeId) || 0) + Number(x.qty)));
    const items = [];
    for (const w of weeks) {
      out.weeks.set(w, new Map());
      const plan = planFor(w);
      planItems(plan).forEach(({ d, i, k, x }) => {
        const r = resolveItem(plan, i, k, x), key = d.date && itemKey(d.date, k, x.id);
        if (r.recipe && d.date && !done.has(key)) items.push({ w, date: d.date, k, x, r, key });
      });
    }
    const fixedCook = it => Number(it.x.cook) > 0;
    items.forEach((it, n) => {
      const { r, x, key } = it, rid = r.recipe.id, byRecipe = out.weeks.get(it.w);
      const m = byRecipe.get(rid) || { recipe: r.recipe, needed: 0, start: pot.get(rid) || 0, cook: 0 };
      byRecipe.set(rid, m);
      m.needed += r.servings;
      // A cook is due when the portions on hand can't cover this meal and its Leftovers.
      const have = pot.get(rid) || 0;
      const lefts = r.kind === 'recipe' ? r.leftovers.map(l => ({ date: addDays(it.w, l.day), slot: l.slot, servings: l.servings })) : [];
      const need = r.servings + lefts.reduce((t, l) => t + l.servings, 0);
      let amt = 0;
      if (r.kind === 'recipe' && !x.cooked && have < need - 0.001) {
        const ahead = [];
        if (!fixedCook(it) && cookOnceOK(it.k, r.recipe)) {
          const batch = r.recipe.tags.includes('batch'), until = addDays(it.date, FRIDGE_DAYS);
          for (const y of items.slice(n + 1)) {
            if (y.r.kind !== 'recipe' || !y.r.recipe || y.r.recipe.id !== rid || y.x.cooked) continue;
            if (fixedCook(y) || (!batch && y.date >= until)) break;
            if (!cookOnceOK(y.k, y.r.recipe)) continue;
            ahead.push(y);
          }
        }
        if (fixedCook(it)) amt = Number(x.cook);
        else {
          amt = round(need - have + ahead.reduce((t, y) => t + y.r.servings, 0), 2);
          if (r.recipe.tags.includes('batch')) amt = Math.max(amt, r.recipe.servings || 1);
        }
        ahead.forEach(y => { out.slotFrom[y.key] = { date: it.date, slot: it.k }; });
        out.slotHave[key] = have;
        out.slotFor[key] = [...lefts, ...ahead.map(y => ({ date: y.date, slot: y.k, servings: y.r.servings }))];
      }
      pot.set(rid, round(Math.max(0, have + amt - r.servings), 2));
      if (r.kind === 'recipe' && !x.cooked) out.slotCook[key] = amt;
      m.cook += amt;
    });
    out.weeks.forEach(byRecipe => byRecipe.forEach(m => {
      m.covered = Math.min(m.start, m.needed);
      m.spare = round(Math.max(0, m.covered + m.cook - m.needed), 2);
    }));
    return out;
  }
  // How a week's meals are covered. From this week on, the pass runs from this week to the last planned week, so
  // spares and cook-once meals carry across weeks; an earlier week is worked out on its own against today's Larder.
  function weekAlloc(week) {
    const start = mondayOf(ui.today);
    const weeks = week < start ? [week]
      : [...new Set([week, ...S.weekPlans.filter(p => p.weekStart && p.weekStart >= start).map(p => p.weekStart)])].sort();
    const a = allocPass(weeks);
    return { byRecipe: a.weeks.get(week) || new Map(), slotCook: a.slotCook, slotFor: a.slotFor, slotFrom: a.slotFrom, slotHave: a.slotHave };
  }
  // What a list for `week` has to buy: the meals of every week from `from` (default: just this one) to `week`,
  // plus "Keep at least" top-ups, less what's in the Larder now (counted once across all of them).
  function needsFor(week, from = week) {
    const need = new Map();
    for (let w = from; w <= week; w = addDays(w, 7)) mealNeeds(w, need);
    for (const ing of S.ingredients) {
      const k = keepOf(ing); if (!k) continue;
      const key = ing.id + '|' + k.unit;
      const cur = need.get(key) || { ingredientId: ing.id, unit: k.unit, qty: 0, measured: k.measured, recipes: new Set() };
      cur.keep = k.qty; need.set(key, cur);
    }
    const list = [...need.values()].map(x => {
      const have = larderQty(x.ingredientId, x.unit), short = Math.max(0, x.qty - have);
      const keepShort = x.keep ? Math.max(0, x.qty + x.keep - have - short - keepPending(x.ingredientId, x.unit, week)) : 0;
      return { ...x, gross: Math.ceil(x.qty - 0.001), larder: round(Math.min(have, x.qty), 3), keepShort: round(keepShort, 3), qty: short + keepShort };
    }).filter(x => x.qty > 0.001).map(x => ({ ...x, qty: Math.ceil(x.qty - 0.001) }));
    // "Include run out items": one buy of each, unless it's already here or waiting on a later week's list.
    for (const ing of settings.buyRunOut ? runOuts() : []) {
      if (list.some(x => x.ingredientId === ing.id)) continue;
      if (S.shoppingItems.some(i => i.ingredientId === ing.id && !i.checked && !i.removed && i.weekStart > week)) continue;
      list.push({ ingredientId: ing.id, ...runOutBuy(ing), gross: 0, larder: 0, keepShort: 0, runOut: true, recipes: new Set() });
    }
    return list;
  }
  // Ingredients the Larder has run out of: listed there, with none left in any location or flavour.
  const runOuts = () => S.ingredients.filter(ing => {
    const rows = S.pantryItems.filter(x => x.ingredientId === ing.id);
    return rows.length > 0 && !rows.some(x => Number(x.qty) > 0);
  });
  // How much of a run out item to buy: a pack, else what was bought last time, else what its biggest recipe takes,
  // else 1 (or 100 g / 100 ml).
  function runOutBuy(ing) {
    const base = (qty, unit) => { const n = norm(Number(qty), unit); return { qty: Math.ceil(n.qty - 0.001), unit: n.unit }; };
    if (Number(ing.packQty) > 0 && ing.packUnit) return base(ing.packQty, ing.packUnit);
    const last = S.shoppingItems.filter(i => i.ingredientId === ing.id && i.checked && boughtOf(i))
      .sort((a, b) => b.weekStart.localeCompare(a.weekStart) || String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    if (last) { const b = boughtOf(last); return base(b.qty, b.unit); }
    const one = norm(1, S.pantryItems.find(x => x.ingredientId === ing.id).unit);
    if (!one.measured) return { qty: 1, unit: one.unit };
    const uses = S.recipes.flatMap(r => r.ingredients).filter(i => i.ingredientId === ing.id).map(i => norm(Number(i.qty) || 0, i.unit))
      .filter(n => n.unit === one.unit).map(n => Math.ceil(n.qty - 0.001));
    return { qty: Math.max(0, ...uses) || 100, unit: one.unit };
  }
  // Anything for a list to buy without a meal planned?
  const hasTopUps = () => S.ingredients.some(keepOf) || (!!settings.buyRunOut && runOuts().length > 0);
  // Adds one week's meal ingredients (meals still to cook, scaled by what each cooks) to `need`.
  function mealNeeds(week, need) {
    const plan = planFor(week), { slotCook } = weekAlloc(week), done = loggedItems();
    for (const { d: day, k, x: s } of planItems(plan)) {
      // An ingredient eaten as it is: the amount planned, until it's eaten.
      if (s.ingredientId) {
        const ing = byId('ingredients', s.ingredientId);
        if (!ing || !(Number(s.qty) > 0) || !day.date || done.has(itemKey(day.date, k, s.id))) continue;
        const n = norm(Number(s.qty), s.unit || ing.defaultUnit), key = ing.id + '|' + n.unit;
        const cur = need.get(key) || { ingredientId: ing.id, unit: n.unit, qty: 0, measured: n.measured, recipes: new Set() };
        cur.qty += n.qty; cur.recipes.add('eating as is'); need.set(key, cur);
        continue;
      }
      if (!s.recipeId) continue;
      const amt = slotCook[itemKey(day.date, k, s.id)];
      if (!(amt > 0)) continue;     // already cooked, eaten, or covered by portions in the Larder
      const r = byId('recipes', s.recipeId); if (!r) continue;
      const f = amt / (r.servings || 1);
      for (const ing of r.ingredients) {
        const n = norm(cookUse(ing, f).qty, ing.unit), key = ing.ingredientId + '|' + n.unit;
        const cur = need.get(key) || { ingredientId: ing.ingredientId, unit: n.unit, qty: 0, measured: n.measured, recipes: new Set() };
        cur.qty += n.qty; cur.recipes.add(r.name); need.set(key, cur);
      }
    }
  }
  // "Keep at least": things Brad never wants to run out of (kitty litter, rice), set on the ingredient as keepQty +
  // keepUnit and counted across every Larder location. The list buys enough for the week's meals and still leaves
  // that much afterwards. A top-up already on a later week's unbought list isn't added again (earlier weeks' unbought
  // lines move onto this list when it's generated, so they're counted here instead).
  const keepOf = ing => (ing && Number(ing.keepQty) > 0 && ing.keepUnit ? norm(Number(ing.keepQty), ing.keepUnit) : null);
  const keepPending = (ingredientId, unit, week) => S.shoppingItems
    .filter(i => i.ingredientId === ingredientId && !i.checked && !i.removed && i.weekStart > week && Number(i.keepShort) > 0 && i.unit === unit)
    .reduce((t, i) => t + Number(i.keepShort), 0);
  const keepLabel = ing => `keep at least ${fmtQty(Number(ing.keepQty), ing.keepUnit)}`;
  // Saves "Keep at least" from the Larder sheet onto the ingredient (blank or 0 clears it).
  function setKeep(ing, d) {
    if (!ing) return;
    const q = Number(d.keepQty) > 0 ? Number(d.keepQty) : null, u = String(d.keepUnit || d.unit || '').trim();
    if (q === (Number(ing.keepQty) || null) && (!q || u === ing.keepUnit)) return;
    if (q && u) Object.assign(ing, { keepQty: q, keepUnit: u }); else { delete ing.keepQty; delete ing.keepUnit; }
    put('ingredients', ing);
  }
  // Below its "Keep at least" right now (for the Larder screen)?
  function keepLow(ingredientId) {
    const k = keepOf(byId('ingredients', ingredientId));
    return k && larderQty(ingredientId, k.unit) < k.qty - 0.001 ? k : null;
  }
  // Whole packs to buy for a need (in base units), when the ingredient has a pack size in a comparable unit.
  function packInfo(ing, qty, unit) {
    const pq = Number(ing && ing.packQty);
    if (!(pq > 0) || !ing.packUnit) return null;
    const pack = norm(pq, ing.packUnit);
    if (pack.unit !== norm(1, unit).unit || !(pack.qty > 0)) return null;
    const packs = Math.max(1, Math.ceil(norm(qty, unit).qty / pack.qty - 0.001));
    return { packs, buyQty: round(packs * pq, 3), buyUnit: ing.packUnit };
  }
  const hasNum = v => v != null && v !== '' && Number.isFinite(Number(v));
  function estimatePrice(ing, pk) {
    if (pk && hasNum(ing.packPrice)) return round(pk.packs * Number(ing.packPrice), 2);
    return hasNum(ing.lastPrice) ? Number(ing.lastPrice) : null;
  }
  // Unit price, the same measure whatever the pack: per 100 g or 100 ml, else per each (or tin, pack…).
  // Kept as the price per base unit: { unit: 'g', per: 0.0125 }.
  function unitPrice(price, qty, unit) {
    if (!hasNum(price) || !(Number(qty) > 0)) return null;
    const n = norm(Number(qty), unit);
    return n.qty > 0 ? { unit: n.unit, per: Number(price) / n.qty } : null;
  }
  const unitPriceText = u => (!u ? '' : BASE[u.unit] ? `${money(u.per * 100)}/100 ${u.unit}` : u.unit === 'each' ? `${money(u.per)} each` : `${money(u.per)}/${u.unit}`);
  // A line's unit price: what it cost (or is estimated at) over the amount bought.
  function lineUnitPrice(it) {
    const b = boughtOf(it);
    return b ? unitPrice(it.price, b.qty, b.unit) : null;
  }
  // The sheet's unit-price line: this buy, and the last one of the same ingredient to compare.
  function unitPriceLine(d, ing) {
    const now = ing ? unitPrice(d.price, d.boughtQty, d.boughtUnit) : unitPrice(d.price, d.qty, d.unit);
    const was = ing && ing.unitPrice;
    const last = was && (!now || (was.unit === now.unit && unitPriceText(was) !== unitPriceText(now))) ? `last time ${unitPriceText(was)}` : '';
    return [now ? `<b>${esc(unitPriceText(now))}</b>` : '', esc(last)].filter(Boolean).join(' · ');
  }
  // One list for the next shop: generating a list for this week or a later one covers every meal still to come
  // from this week up to the end of that week, plus the top-ups. Earlier weeks' unbought lines are folded in:
  // their generated lines are recalculated here (and removed there), their hand-added lines move here. Ticked lines
  // stay where they were bought. Regenerating keeps ticked lines exactly as bought, plus prices and hand-added items.
  const shopFrom = week => (week >= mondayOf(ui.today) ? mondayOf(ui.today) : week);
  const plannedIn = week => { for (let w = shopFrom(week); w <= week; w = addDays(w, 7)) if (planFor(w) && !planIsEmpty(planFor(w))) return true; return false; };
  // The list to shop from: the earliest week from this one on with anything unbought (else this week).
  function shopListWeek() {
    const cur = mondayOf(ui.today);
    const weeks = S.shoppingItems.filter(i => !i.checked && !i.removed && i.weekStart >= cur).map(i => i.weekStart).sort();
    return weeks[0] || cur;
  }
  const sameManual = (a, b) => String(a.text || '').trim().toLowerCase() === String(b.text || '').trim().toLowerCase() && (a.unit || '') === (b.unit || '');
  function generateShopping(week) {
    const old = S.shoppingItems.filter(i => i.weekStart === week);
    // Ticked lines first, so where something was bought and then ran out again, the unticked line is the one updated.
    const oldGen = new Map(old.filter(i => !i.manual).sort((a, b) => !!b.checked - !!a.checked).map(i => [i.ingredientId + '|' + i.unit, i]));
    // Lines taken off the list by hand (removed: true) stay off this list, also when an earlier week's moves here.
    const offList = new Map(S.shoppingItems.filter(i => i.weekStart < week && !i.manual && i.removed && !i.checked).map(i => [i.ingredientId + '|' + i.unit, i]));
    // …but a run out item taken off comes back if a meal or "Keep at least" needs it.
    const isOff = (i, n) => !!(i && i.removed) && !(i.runOut && !n.runOut);
    const items = [];
    for (const n of needsFor(week, shopFrom(week))) {
      const ing = byId('ingredients', n.ingredientId) || {}, key = n.ingredientId + '|' + n.unit;
      let prev = oldGen.get(key), again = '';
      oldGen.delete(key);
      if (prev && prev.checked && n.runOut) {                 // bought from this list, and run out again since: a new line
        again = '-' + old.filter(i => i.checked && i.ingredientId === n.ingredientId && i.unit === n.unit).length;
        prev = undefined;
      }
      if (prev && (prev.checked || isOff(prev, n))) continue;   // bought, or taken off the list: leave it alone
      const pk = packInfo(ing, n.qty, n.unit), was = prev && JSON.stringify(prev);
      // A new line's id comes from its week, ingredient and unit, so two shared phones make the same line.
      const line = Object.assign(prev || { id: `gen-${week}-${n.ingredientId}-${n.unit}`.slice(0, 100) + again, checked: false }, {
        weekStart: week, ingredientId: n.ingredientId, text: null, qty: n.qty, unit: n.unit,
        needGross: n.gross, larderQty: n.larder, packs: pk ? pk.packs : null, buyQty: pk ? pk.buyQty : null, buyUnit: pk ? pk.buyUnit : null,
        price: estimatePrice(ing, pk), store: ing.store || '', aisle: ing.aisle || '', isLocal: !!ing.isLocal, manual: false,
        forRecipes: [...n.recipes, ...(n.keepShort > 0 ? [keepLabel(ing)] : []), ...(n.runOut ? ['run out'] : [])].join(', '), keepShort: n.keepShort || 0,
      }, !prev && isOff(offList.get(key), n) ? { removed: true } : {});
      if (prev) delete line.removed;
      if (n.runOut) line.runOut = true; else delete line.runOut;
      // Unchanged lines keep their timestamp: a regenerate on one phone mustn't undo a tick made on the other.
      if (JSON.stringify(line) !== was) items.push(line);
    }
    // Earlier weeks' unbought lines: generated ones are covered above, hand-added ones move here (once).
    const earlier = S.shoppingItems.filter(i => i.weekStart < week && !i.checked);
    const gone = earlier.filter(i => !i.manual).map(i => i.id);
    const here = old.filter(i => i.manual && !i.checked);
    for (const i of earlier.filter(i => i.manual)) {
      if (here.some(h => sameManual(h, i))) { gone.push(i.id); continue; }
      const moved = Object.assign(i, { weekStart: week, carried: true });
      items.push(moved); here.push(moved);
    }
    // Lines no longer needed go, except ticked ones: those were bought.
    remove('shoppingItems', [...[...oldGen.values()].filter(i => !i.checked).map(i => i.id), ...gone]);
    put('shoppingItems', items);
    return listFor(week).length;
  }
  // A week's shopping list: every line except the ones taken off it by hand.
  const listFor = week => S.shoppingItems.filter(i => i.weekStart === week && !i.removed);
  // What ticking a line puts in the larder: the amount bought if changed, else the packs suggested, else the line.
  function boughtOf(it) {
    if (Number(it.boughtQty) > 0 && it.boughtUnit) return { qty: Number(it.boughtQty), unit: it.boughtUnit };
    if (Number(it.buyQty) > 0 && it.buyUnit) return { qty: Number(it.buyQty), unit: it.buyUnit };
    if (Number(it.qty) > 0) return { qty: Number(it.qty), unit: it.unit || 'each' };
    return null;
  }
  // Hand-added lines that aren't ingredients (dog food) never touch the larder.
  function larderIn(it) {
    const b = it.ingredientId && boughtOf(it);
    if (!b) return;
    const ing = byId('ingredients', it.ingredientId) || {}, rows = larderRows(it.ingredientId, b.unit);
    const loc = ing.location || (rows[0] ? locOf(rows[0]) : ''), f = boughtFlavour(it);
    pantryAdd(it.ingredientId, b.qty, b.unit, loc, f);
    it.pantryAdded = { qty: b.qty, unit: b.unit, location: loc, ...(f ? { flavour: f } : {}) };
  }
  // The flavour a ticked line goes into the larder as: the one set on the line, else the last one bought.
  function boughtFlavour(it) {
    const ing = it.ingredientId && byId('ingredients', it.ingredientId);
    if (!ing || !flavoursOf(ing).length) return '';
    return it.flavour || ing.lastFlavour || '';
  }
  function larderOut(it) {
    if (it.pantryAdded && it.ingredientId) pantryTake(it.ingredientId, it.pantryAdded.qty, it.pantryAdded.unit, it.pantryAdded.location, it.pantryAdded.flavour || '');
    delete it.pantryAdded;
  }
  // Branches: a store with two or more (settings.branches.Woolworths = ['Mundaring', 'Kalamunda']) gets a
  // "Shopping at" choice on the list (settings.shopAt). The first branch's aisle is the plain `aisle` field, so
  // existing aisles belong to it; other branches' aisles go in `aisles: {Kalamunda: '7'}`. Stores without
  // branches work exactly as before.
  function branchesOf(store) {
    const b = settings.branches && settings.branches[store];
    return Array.isArray(b) && b.length > 1 ? b : null;
  }
  function branchAt(store) {
    const b = branchesOf(store), cur = settings.shopAt && settings.shopAt[store];
    return b ? (b.includes(cur) ? cur : b[0]) : '';
  }
  // The aisle of an ingredient or hand-added item at the branch being shopped. Not mapped there yet: no aisle,
  // and the first branch's aisle as a hint.
  function aisleAt(o, store) {
    const b = branchesOf(store), br = branchAt(store);
    if (!b || br === b[0]) return { aisle: o.aisle || '', hint: '' };
    const a = o.aisles && o.aisles[br];
    return a ? { aisle: a, hint: '' } : { aisle: '', hint: o.aisle ? `${b[0]}: ${aisleLabel(o.aisle)}` : '' };
  }
  // Saving an aisle typed while shopping at a branch: it's that branch's aisle; the others keep theirs.
  function setAisleAt(o, store, v) {
    v = String(v || '').trim();
    const b = branchesOf(store), br = branchAt(store);
    if (!b || br === b[0]) { o.aisle = v; return; }
    const all = { ...(o.aisles || {}) };
    if (v) all[br] = v; else delete all[br];
    if (Object.keys(all).length) o.aisles = all; else delete o.aisles;
  }
  const aisleField = store => (branchesOf(store) ? `Aisle at ${branchAt(store)}` : 'Aisle');
  // The aisle box in a sheet. A store without branches offers "Branches…" (to Settings), so per-branch aisles
  // can be found from where aisles are typed.
  const aisleInput = d => {
    const box = `<input type="text" data-suggest="aisle" data-m="draft.aisle" value="${esc(d.aisle)}">`;
    return branchesOf(d.store) || isViewer() ? field(esc(aisleField(d.store)), box)
      : fieldWith('Aisle', `<button class="link" type="button" data-action="branches-setup">Branches…</button>`, box);
  };
  // Store/aisle/local follow the ingredient, so fixing an ingredient fixes every list.
  function itemInfo(it) {
    const ing = it.ingredientId && byId('ingredients', it.ingredientId), src = ing || it;
    const store = src.store || 'Other', at = aisleAt(src, store);
    return {
      name: ing ? ing.name : it.text || '(item)', store, aisle: at.aisle, aisleHint: at.hint,
      branch: branchAt(store), isLocal: !!src.isLocal,
    };
  }
  function storeOrder() {
    const extra = new Set();
    S.ingredients.forEach(i => i.store && !settings.stores.includes(i.store) && extra.add(i.store));
    return [...settings.stores, ...[...extra].sort(), 'Other'];
  }
  // The shopping-list section an item sits in: its store, or Other for a store not in the list.
  function shopBucket(it) {
    const s = itemInfo(it).store, order = storeOrder();
    return order.slice(0, -1).includes(s) ? s : 'Other';
  }

  // ---------- larder ----------
  // "Larder" on screen; stored as pantryItems (the data name predates the rename, and Claude, the tablet
  // and exports all use it). One row per ingredient, base unit and location, so the same thing can be in two
  // places (5 cans in the Fridge, 30 on Pantry Ground). Using stock takes from the fridge first, then elsewhere.
  const larderRows = (ingredientId, unit) => S.pantryItems.filter(x => x.ingredientId === ingredientId && norm(1, x.unit).unit === norm(1, unit).unit)
    .sort((a, b) => isFridge(locOf(b)) - isFridge(locOf(a)));
  const larderQty = (ingredientId, baseUnit) => S.pantryItems.filter(x => x.ingredientId === ingredientId && norm(1, x.unit).unit === baseUnit)
    .reduce((t, x) => t + norm(Number(x.qty) || 0, x.unit).qty, 0);
  // Flavours: an ingredient can list them (WPI: Chocolate, Vanilla). Each Larder row then has a `flavour` ('' = not
  // set), recipes still use the one ingredient, and totals (shopping, Keep at least) count every flavour.
  const flv = p => (p && isStr(p.flavour) ? p.flavour : '');
  const flavoursOf = ing => (ing && Array.isArray(ing.flavours) ? ing.flavours : []);
  function addFlavour(ing, f) {
    f = String(f || '').trim();
    if (!ing || !f || flavoursOf(ing).some(x => x.toLowerCase() === f.toLowerCase())) return;
    ing.flavours = [...flavoursOf(ing), f]; put('ingredients', ing);
  }
  // Use by and best before: optional dates on a Larder row (entered by hand on the larder sheet). Within DATE_SOON days
  // of either, or past best before, the row shows amber; past use by, red. Stock moved or merged keeps the earlier date.
  const DATE_SOON = 3;
  const isYmd = v => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const datesOf = p => { const o = {}; if (p && isYmd(p.useBy)) o.useBy = p.useBy; if (p && isYmd(p.bestBefore)) o.bestBefore = p.bestBefore; return o; };
  function mergeDates(p, d) {
    for (const k of ['useBy', 'bestBefore']) if (d && isYmd(d[k]) && !(isYmd(p[k]) && p[k] <= d[k])) p[k] = d[k];
  }
  // { level: '' | 'warn' | 'bad', text } for a Larder row: what the dates say, today.
  function dateState(p) {
    const parts = [], lv = [], days = v => Math.round((parseYmd(v) - parseYmd(ui.today)) / 86400000);
    const when = (v, n) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : fmtDate(v));
    if (isYmd(p.useBy)) {
      const n = days(p.useBy);
      parts.push(n < 0 ? `use by ${fmtDate(p.useBy)} (passed)` : `use by ${when(p.useBy, n)}`);
      lv.push(n < 0 ? 'bad' : n <= DATE_SOON ? 'warn' : '');
    }
    if (isYmd(p.bestBefore)) {
      const n = days(p.bestBefore);
      parts.push(n < 0 ? `best before ${fmtDate(p.bestBefore)} (passed)` : `best before ${when(p.bestBefore, n)}`);
      lv.push(n <= DATE_SOON ? 'warn' : '');
    }
    return { level: lv.includes('bad') ? 'bad' : lv.includes('warn') ? 'warn' : '', text: parts.join(' · ') };
  }
  const dateFlag = p => !isPortion(p) && Number(p.qty) > 0 && dateState(p).level;
  // Adds stock to a location: the one given, else the ingredient's usual spot, else wherever it already is.
  function pantryAdd(ingredientId, qty, unit, location, flavour = '', dates) {
    const ing = byId('ingredients', ingredientId) || {}, rows = larderRows(ingredientId, unit);
    const loc = location != null ? location : (ing.location || (rows[0] ? locOf(rows[0]) : ''));
    const p = rows.find(x => locOf(x) === loc && flv(x) === (flavour || ''));
    if (p) { p.qty = round(Math.max(0, (Number(p.qty) || 0) + norm(qty, unit).qty / norm(1, p.unit).qty), 3); mergeDates(p, dates); put('pantryItems', p); }
    else if (qty > 0) put('pantryItems', { ingredientId, qty: round(qty, 3), unit, location: loc, ...(flavour ? { flavour } : {}), ...datesOf(dates) });
  }
  // Takes up to qty out (never below zero). With a flavour, that flavour first; without, the flavour with the least
  // left first (finish the open bag). Then `prefer` (a location) if given, then fridge first. Returns what was taken
  // from each place, in base units, so Undo can put it back exactly where it came from.
  function pantryTake(ingredientId, qty, unit, prefer, flavour) {
    const want = norm(Number(qty) || 0, unit), out = [];
    let left = want.qty;
    const rows = larderRows(ingredientId, unit), tot = new Map();
    rows.forEach(p => tot.set(flv(p), (tot.get(flv(p)) || 0) + Math.max(0, norm(Number(p.qty) || 0, p.unit).qty)));
    const group = p => (flavour != null ? (flv(p) === flavour ? 0 : 1) : tot.get(flv(p)));
    rows.sort((a, b) => (group(a) - group(b)) || flv(a).localeCompare(flv(b))
      || (prefer != null ? (locOf(b) === prefer) - (locOf(a) === prefer) : 0) || (isFridge(locOf(b)) - isFridge(locOf(a))));
    for (const p of rows) {
      const per = norm(1, p.unit).qty, have = (Number(p.qty) || 0) * per, t = Math.min(have, left);
      if (!(t > 0)) continue;
      p.qty = round((have - t) / per, 3); put('pantryItems', p);
      left -= t;
      out.push({ ingredientId, qty: round(t, 3), unit: want.unit, location: locOf(p), ...(flv(p) ? { flavour: flv(p) } : {}) });
    }
    return out;
  }
  function drawRecipe(recipeId, factor) {
    const r = byId('recipes', recipeId);
    if (!r || !(factor > 0)) return [];
    return r.ingredients.flatMap(x => pantryTake(x.ingredientId, cookUse(x, factor).qty, x.unit));
  }
  // Older records have no location: those go back to the ingredient's usual spot.
  const returnUsed = log => (log.pantryUsed || []).forEach(u => pantryAdd(u.ingredientId, u.qty, u.unit, isStr(u.location) ? u.location : undefined, flv(u)));
  // After eating: swap the flavour a meal took (the WPI in a shake) for another. What was taken goes back, and the
  // same amount comes out of the chosen flavour. `rec` is the log, or the cooked record of a cooked slot.
  function switchFlavour(rec, ingredientId, flavour) {
    const used = rec.pantryUsed || [], mine = used.filter(u => u.ingredientId === ingredientId);
    if (!mine.length) return;
    const unit = norm(1, mine[0].unit).unit, amt = mine.reduce((t, u) => t + norm(Number(u.qty) || 0, u.unit).qty, 0);
    mine.forEach(u => pantryAdd(u.ingredientId, u.qty, u.unit, isStr(u.location) ? u.location : undefined, flv(u)));
    rec.pantryUsed = [...used.filter(u => u.ingredientId !== ingredientId), ...pantryTake(ingredientId, amt, unit, undefined, flavour)];
  }
  // Eaten: when a meal took an ingredient that had more than one flavour in stock, ask which one it was. The guess
  // (least left) is already taken; the sheet only switches it. `target` names the record: {log} or {cook: date/slot/item}.
  function flavourRec(target) {
    if (target.log) return byId('mealLogs', target.log);
    const { plan, i } = locateDay(target.cook.date), sl = i >= 0 && findItem(plan.days[i], target.cook.slot, target.cook.item);
    return sl && sl.cooked;
  }
  function saveFlavourRec(target, rec) {
    if (target.log) put('mealLogs', rec); else put('weekPlans', locateDay(target.cook.date).plan);
  }
  function flavourChoices(rec) {
    const picks = [];
    for (const id of new Set((rec && rec.pantryUsed || []).map(u => u.ingredientId))) {
      const ing = byId('ingredients', id);
      if (!ing || !flavoursOf(ing).length) continue;
      // A flavour was in stock before eating if some is left or some was just taken from it.
      const had = new Set([...S.pantryItems.filter(p => p.ingredientId === id && Number(p.qty) > 0).map(flv),
        ...rec.pantryUsed.filter(u => u.ingredientId === id && Number(u.qty) > 0).map(flv)]);
      if (had.size < 2) continue;
      const options = [...flavoursOf(ing).filter(f => had.has(f)), ...[...had].filter(f => f && !flavoursOf(ing).includes(f)), ...(had.has('') ? [''] : [])];
      picks.push({ ingredientId: id, options, chosen: flavourTaken(rec, id) });
    }
    return picks;
  }
  // Opens the sheet if there's a choice to make; says whether it did.
  function askFlavours(target) {
    if (isViewer()) return false;
    const picks = flavourChoices(flavourRec(target));
    if (!picks.length) return false;
    openModal({ type: 'flavours', target, picks });
    return true;
  }
  // The flavour a meal mostly took of an ingredient.
  function flavourTaken(rec, ingredientId) {
    const by = new Map();
    (rec.pantryUsed || []).filter(u => u.ingredientId === ingredientId).forEach(u => by.set(flv(u), (by.get(flv(u)) || 0) + Number(u.qty)));
    return ([...by].sort((a, b) => b[1] - a[1])[0] || [''])[0];
  }

  // ---------- prepared meals (cooked portions in the Larder) ----------
  // A Larder row with recipeId (and no ingredientId) holds cooked portions: qty = portions, unit 'portion',
  // location and cookedOn. One row per recipe, location and cook date; a row that's eaten down to 0 goes.
  const isPortion = x => !!x.recipeId && !x.ingredientId;
  const portionRows = recipeId => S.pantryItems.filter(x => isPortion(x) && x.recipeId === recipeId && Number(x.qty) > 0);
  const portionsOf = recipeId => portionRows(recipeId).reduce((t, x) => t + Number(x.qty), 0);
  // Where a recipe's portions are: "1 in the Fridge, 4 in the Freezer".
  function portionsWhere(recipeId) {
    const by = new Map();
    portionRows(recipeId).filter(x => Number(x.qty) > 0).forEach(x => by.set(x.location || 'the larder', (by.get(x.location || 'the larder') || 0) + Number(x.qty)));
    return [...by].map(([loc, n]) => `${round(n, 2)} in ${loc === 'the larder' ? loc : 'the ' + loc}`).join(', ');
  }
  const isFridge = loc => /fridge/i.test(loc || '');
  const isFreezer = loc => /freez/i.test(loc || '');
  const coldLocations = () => { const l = settings.locations.filter(x => isFridge(x) || isFreezer(x)); return l.length ? l : ['Fridge', 'Freezer']; };
  const fridgeLoc = () => coldLocations().find(isFridge) || 'Fridge';
  const freezerLoc = () => coldLocations().find(isFreezer) || 'Freezer';
  const ageDays = ymdStr => Math.round((parseYmd(ui.today) - parseYmd(ymdStr)) / 86400000);
  const useByDue = x => isFridge(x.location) && x.cookedOn && ageDays(x.cookedOn) >= 3;
  function addPortions(recipeId, n, location, cookedOn) {
    if (!(n > 0)) return;
    const x = S.pantryItems.find(y => isPortion(y) && y.recipeId === recipeId && (y.location || '') === location && (y.cookedOn || '') === cookedOn);
    if (x) { x.qty = round((Number(x.qty) || 0) + n, 2); put('pantryItems', x); }
    else put('pantryItems', { recipeId, qty: round(n, 2), unit: 'portion', location, cookedOn });
  }
  function shrinkPortionRow(x, n) {
    x.qty = round(Number(x.qty) - n, 2);
    if (x.qty > 0) put('pantryItems', x); else remove('pantryItems', x.id);
  }
  // Eats n portions, fridge first, oldest first. Returns where each came from, so Undo puts it back there.
  function takePortions(recipeId, n, rows) {
    rows = (rows || portionRows(recipeId)).sort((a, b) => (isFridge(b.location) - isFridge(a.location)) || String(a.cookedOn || '').localeCompare(String(b.cookedOn || '')));
    const out = [];
    let left = n;
    for (const x of rows) {
      if (!(left > 0)) break;
      const t = Math.min(Number(x.qty), left);
      out.push({ recipeId, qty: round(t, 2), location: x.location || '', cookedOn: x.cookedOn || '' });
      shrinkPortionRow(x, t); left -= t;
    }
    return out;
  }
  const returnPortions = list => (list || []).forEach(u => addPortions(u.recipeId, u.qty, u.location, u.cookedOn));
  // Moves up to n portions from rows matching `from` to location `to`, keeping their cook dates.
  function movePortions(recipeId, n, from, to) {
    const moved = takePortions(recipeId, n, portionRows(recipeId).filter(x => from(x.location)));
    moved.forEach(u => addPortions(recipeId, u.qty, to, u.cookedOn));
    return moved.reduce((t, u) => t + u.qty, 0);
  }

  // Cooking: ingredients out, portions in. The slot keeps a `cooked` record so Undo is exact.
  function doCook(date, k, id, recipe, made, eatNow, alloc) {
    const { plan, i } = locateDay(date), sl = findItem(plan.days[i], k, id);
    const used = drawRecipe(recipe.id, made / (recipe.servings || 1)), added = [];
    for (const [loc, n] of Object.entries(alloc || {})) {
      if (n > 0) { addPortions(recipe.id, n, loc, date); added.push({ recipeId: recipe.id, qty: n, location: loc, cookedOn: date }); }
    }
    sl.cooked = { on: date, made, pantryUsed: used, portionsAdded: added };
    put('weekPlans', plan);
    if (eatNow > 0) {
      addLog({ date, slot: k, item: id, recipeId: recipe.id, servings: eatNow, planned: true, cookedSlot: true,
        proteinG: proteinPer(recipe) != null ? round(proteinPer(recipe) * eatNow) : null });
    }
  }
  function undoCook(date, k, id) {
    const { plan, i } = locateDay(date), sl = i >= 0 && findItem(plan.days[i], k, id);
    if (!sl || !sl.cooked) return;
    returnUsed(sl.cooked);
    (sl.cooked.portionsAdded || []).forEach(a => {
      const x = S.pantryItems.find(y => isPortion(y) && y.recipeId === a.recipeId && (y.location || '') === a.location && (y.cookedOn || '') === a.cookedOn);
      if (x) shrinkPortionRow(x, Math.min(Number(x.qty), a.qty));
    });
    delete sl.cooked;
    put('weekPlans', plan);
  }
  // Servings of this recipe the next 3 days' meals will want from the fridge (beyond what's already there).
  function servingsSoon(recipeId, date, k, id) {
    const done = loggedItems();
    let n = 0;
    for (let d = 0; d < 3; d++) {
      const dt = addDays(date, d), { plan, i } = locateDay(dt);
      if (i < 0) continue;
      for (const kk of SLOTS) for (const x of itemsOf(plan.days[i], kk)) {
        if ((dt === date && kk === k && x.id === id) || done.has(itemKey(dt, kk, x.id))) continue;
        const r = resolveItem(plan, i, kk, x);
        if (r.recipe && r.recipe.id === recipeId) n += r.servings;
      }
    }
    const inFridge = portionRows(recipeId).filter(x => isFridge(x.location)).reduce((t, x) => t + Number(x.qty), 0);
    return Math.max(0, n - inFridge);
  }
  function openCook(date, k, id, recipe, made, eatNow) {
    // Portions for the next few days go to the fridge, the rest to the freezer; a recipe eaten frozen all goes in the freezer.
    const rest = Math.max(0, made - eatNow), toFridge = recipe.eatFrozen ? 0 : Math.min(rest, servingsSoon(recipe.id, date, k, id)), alloc = {};
    coldLocations().forEach(l => { alloc[l] = 0; });
    alloc[fridgeLoc()] = (alloc[fridgeLoc()] || 0) + toFridge;
    alloc[freezerLoc()] = (alloc[freezerLoc()] || 0) + rest - toFridge;
    openModal({ type: 'cook', date, slot: k, item: id, recipeId: recipe.id, made, eatNow, alloc });
  }
  function homeIngredient(key, name, unit) {
    let ing = S.ingredients.find(i => i.pantryKey === key) || ingByName(name);
    if (!ing) { ing = { name, defaultUnit: unit, store: 'Supermarket', aisle: '', isLocal: false, lastPrice: null, pantryKey: key }; put('ingredients', ing); }
    return ing;
  }

  // ---------- reminders ----------
  function atTime(date, hhmm) { const [h, m] = (hhmm || '20:00').split(':').map(Number); const d = parseYmd(date); d.setHours(h, m, 0, 0); return d.getTime(); }
  // Jobs for the evening of `date`, looking at tomorrow's plan.
  function nightBeforeTasks(date) {
    const tmr = addDays(date, 1), { plan, i } = locateDay(tmr), out = [];
    if (i < 0) return out;
    const alloc = weekAlloc(mondayOf(tmr)), done = loggedItems(), want = new Map(), cookNeed = new Map(), notes = new Set();
    for (const k of SLOTS) for (const x of itemsOf(plan.days[i], k)) {
      const r = resolveItem(plan, i, k, x), key = itemKey(tmr, k, x.id);
      if (k === 'breakfast' && r.kind === 'recipe' && r.recipe.tags.includes('rice cooker'))
        out.push({ key: 'rice', text: `Load the rice cooker for ${r.label} and set the timer` });
      // Meals eaten from cooked portions: count what tomorrow needs from the fridge (not ones eaten frozen: ice cream).
      if (r.recipe && !done.has(key) && (r.kind === 'leftover' || x.cooked || !(alloc.slotCook[key] > 0))) {
        if (!r.recipe.eatFrozen) want.set(r.recipe.id, (want.get(r.recipe.id) || 0) + r.servings);
      }
      else if (r.kind === 'leftover' && r.freezer && !(r.recipe && r.recipe.eatFrozen))
        out.push({ key: `freezer-${k}-${x.id}`, text: `Move tomorrow's ${k} (${r.label}) from the freezer to the fridge` });
      else if (r.kind === 'ingredient' && !done.has(key)) {
        const n = norm(r.qty, r.unit), nk = r.ing.id + '|' + n.unit;
        const cur = cookNeed.get(nk) || { ingredientId: r.ing.id, unit: n.unit, measured: n.measured, qty: 0 };
        cur.qty += n.qty; cookNeed.set(nk, cur);
      }
      else if (r.kind === 'recipe' && !done.has(key)) {
        // A cook tomorrow: its "Night before" note, and the ingredients it takes (for the thaw check below).
        const note = (r.recipe.nightBefore || '').trim();
        if (note && !notes.has(r.recipe.id)) { notes.add(r.recipe.id); out.push({ key: 'note-' + r.recipe.id, text: `${note} (for tomorrow's ${r.label})` }); }
        const f = alloc.slotCook[key] / (r.recipe.servings || 1);
        for (const ing of r.recipe.ingredients) {
          const n = norm(cookUse(ing, f).qty, ing.unit), nk = ing.ingredientId + '|' + n.unit;
          const cur = cookNeed.get(nk) || { ingredientId: ing.ingredientId, unit: n.unit, measured: n.measured, qty: 0 };
          cur.qty += n.qty; cookNeed.set(nk, cur);
        }
      }
    }
    out.push(...thawTasks(cookNeed));
    for (const [rid, n] of want) {
      const rows = portionRows(rid), inFridge = rows.filter(x => isFridge(x.location)).reduce((t, x) => t + Number(x.qty), 0);
      const frozen = rows.filter(x => isFreezer(x.location)).reduce((t, x) => t + Number(x.qty), 0);
      const m = Math.min(Math.max(0, n - inFridge), frozen);
      if (m > 0) out.push({ key: 'move-' + rid, text: `Move ${m} × ${(byId('recipes', rid) || {}).name} from the freezer to the fridge`, move: { recipeId: rid, n: m } });
    }
    return out;
  }
  // Frozen ingredients for tomorrow's cooks: when the fridge and pantry don't hold enough but a freezer does, take
  // what's short out to thaw in the fridge. Ingredients marked "Cook from frozen" (peas, chips) are left alone.
  function thawTasks(cookNeed) {
    const out = [];
    for (const nd of cookNeed.values()) {
      const ing = byId('ingredients', nd.ingredientId);
      if (!ing || ing.cookFromFrozen || !(nd.qty > 0)) continue;
      const rows = larderRows(nd.ingredientId, nd.unit).filter(p => Number(p.qty) > 0), base = p => norm(Number(p.qty), p.unit).qty;
      const cold = rows.filter(p => isFreezer(locOf(p))), thawed = rows.filter(p => !isFreezer(locOf(p))).reduce((t, p) => t + base(p), 0);
      const frozen = cold.reduce((t, p) => t + base(p), 0);
      let m = Math.min(Math.max(0, nd.qty - thawed), frozen);
      if (!nd.measured) m = Math.min(Math.ceil(m - 0.001), frozen);   // whole packs, tins, pieces
      m = round(m, 3);
      if (!(m > 0.001)) continue;
      const where = [...new Set(cold.map(locOf))].join(' and '), amt = nd.unit === 'each' ? `${m} ×` : fmtQty(m, nd.unit);
      out.push({ key: 'thaw-' + nd.ingredientId, text: `Take ${amt} ${ing.name} out of the ${where} to thaw in the fridge`,
        thaw: { ingredientId: nd.ingredientId, qty: m, unit: nd.unit } });
    }
    return out;
  }
  // Moves up to qty (base unit) of an ingredient from the freezers to the fridge. Returns how much moved.
  function thawStock(ingredientId, qty, unit) {
    let left = norm(qty, unit).qty, moved = 0;
    for (const p of larderRows(ingredientId, unit).filter(x => isFreezer(locOf(x)))) {
      const per = norm(1, p.unit).qty, have = (Number(p.qty) || 0) * per, t = Math.min(have, left);
      if (!(t > 0)) continue;
      p.qty = round((have - t) / per, 3); put('pantryItems', p);
      left -= t; moved += t;
      pantryAdd(ingredientId, round(t, 3), norm(1, unit).unit, fridgeLoc(), flv(p), datesOf(p));
    }
    return round(moved, 3);
  }
  // Sunday morning: plan next week and generate the list. (Cooking happens on the day of each meal, cook once eat twice,
  // so there's no Sunday batch cook any more.)
  function batchCookTask(date) {
    if (parseYmd(date).getDay() !== 0) return null;
    return { key: 'batch', text: 'Sunday: plan next week and generate the shopping list' };
  }
  function remindersFor(date) {
    const list = nightBeforeTasks(date).map(t => ({ ...t, at: atTime(date, settings.reminderTimes.evening) }));
    const b = batchCookTask(date);
    if (b) list.unshift({ ...b, at: atTime(date, settings.reminderTimes.batchCook) });
    return list;
  }
  const notifyState = () => (!('Notification' in window) ? 'unsupported' : Notification.permission);
  // Fires due reminders while the app is open or in the background. Android can't schedule
  // notifications for a closed web app, so the Today screen and the calendar file are the fallbacks.
  function checkReminders() {
    if (notifyState() !== 'granted') return;
    const today = todayStr(), now = Date.now();
    let sent = {};
    try { sent = JSON.parse(localStorage.getItem(LS + 'notified') || '{}'); } catch (e) { /* ignore */ }
    for (const r of remindersFor(today)) {
      const id = today + '|' + r.key;
      if (r.at <= now && now - r.at < 3 * 3600000 && !sent[id]) { sent[id] = 1; notify(r.text, id); }
    }
    for (const k of Object.keys(sent)) if (k.slice(0, 10) < addDays(today, -3)) delete sent[k];
    try { localStorage.setItem(LS + 'notified', JSON.stringify(sent)); } catch (e) { /* ignore */ }
  }
  function notify(body, tag) {
    const opts = { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(reg => reg.showNotification('Meal and Shopping Planner', opts));
    else try { new Notification('Meal and Shopping Planner', opts); } catch (e) { /* in-app banner covers it */ }
  }
  function remindersIcs() {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Meal Planner//EN', 'CALSCALE:GREGORIAN'];
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const local = ms => { const d = new Date(ms); return `${ymd(d).replace(/-/g, '')}T${pad(d.getHours())}${pad(d.getMinutes())}00`; };
    let n = 0;
    for (let i = 0; i < 7; i++) {
      const date = addDays(ui.today, i);
      for (const r of remindersFor(date)) {
        n++;
        lines.push('BEGIN:VEVENT', `UID:${date}-${r.key}@meal-planner`, `DTSTAMP:${stamp}`, `DTSTART:${local(r.at)}`, `DTEND:${local(r.at + 15 * 60000)}`,
          `SUMMARY:${r.text.replace(/[,;]/g, m => '\\' + m)}`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Meal Planner', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT');
      }
    }
    lines.push('END:VCALENDAR');
    return { text: lines.join('\r\n'), n };
  }

  // ---------- export / import ----------
  const MEAL_COLS = ['date', 'day', 'slot', 'training', 'planned', 'extra', 'recipe', 'text', 'servings', 'protein_g', 'lactose', 'logged_at'];
  const SHOP_COLS = ['week_start', 'store', 'branch', 'aisle', 'item', 'qty', 'unit', 'packs', 'buy_qty', 'buy_unit', 'checked', 'price_aud', 'local', 'source', 'for_recipes'];
  function mealRow(l) {
    const r = l.recipeId && byId('recipes', l.recipeId), { plan, i } = locateDay(l.date);
    return {
      date: l.date, day: dowOf(l.date), slot: l.slot || '', training: plan.days[i] ? plan.days[i].training : '', planned: !!l.planned, extra: !!l.extra,
      recipe: r ? r.name : '', text: l.text || (l.ingredientId ? logLabel(l) : ''), servings: l.servings, protein_g: l.proteinG == null ? '' : l.proteinG,
      lactose: r ? r.lactose : '', logged_at: localStamp(l.createdAt),
    };
  }
  function shopRow(it) {
    const x = itemInfo(it);
    return {
      week_start: it.weekStart, store: x.store, branch: x.branch, aisle: x.aisle, item: x.name, qty: it.qty == null ? '' : it.qty, unit: it.unit || '',
      packs: it.packs || '', buy_qty: (boughtOf(it) || {}).qty || '', buy_unit: (boughtOf(it) || {}).unit || '',
      checked: !!it.checked, price_aud: it.price == null ? '' : it.price, local: x.isLocal, source: it.manual ? 'manual' : 'plan', for_recipes: it.forRecipes || '',
    };
  }
  function toCsv(rows, cols) {
    const cell = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n');
  }
  // The full export: the manual Export file and the Drive outbox's latest.json are the same document.
  function exportJson() {
    return JSON.stringify({
      app: 'meal-planner', schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, exportedAt: nowIso(),
      description: 'Meal Planner data, one array per store. mealLogs: what was eaten (date, slot, planned vs off-plan, proteinG). ' +
        'weekPlans: Monday-start weeks (templateName set = template); day.training uses Lift Log session types (lift/walk/hiit/rest) so it joins Lift Log by date. ' +
        'Each meal (day.slots.breakfast etc.) is a list of items, each with an id and one of {recipeId, servings, cook}, {ingredientId, qty, unit} (eaten as it is), {leftoverOf:{day 0=Mon, slot, item}} or {text}; ' +
        'planned mealLogs name the item they ticked (item). shoppingItems: per week, price in AUD for the line. Quantities are metric. ' +
        'pantryItems is the Larder: ingredient stock (ingredientId, qty, unit, location) and cooked portions (recipeId, qty = portions, location, cookedOn). To change data, write a patch file to the inbox; see DATA.md in the meal-planner repo.',
      stores: Object.fromEntries(STORES.map(s => [s, S[s]])),
    }, null, 2);
  }
  function exportFiles() {
    const base = `meal-planner-${todayStr()}`;
    const slotIdx = s => SLOTS.indexOf(s);
    const logs = [...S.mealLogs].sort((a, b) => a.date.localeCompare(b.date) || slotIdx(a.slot) - slotIdx(b.slot) || a.createdAt.localeCompare(b.createdAt));
    const shop = S.shoppingItems.filter(i => !i.removed).sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    return [
      { name: `${base}.json`, text: exportJson(), type: 'application/json' },
      { name: `${base}-meal-log.csv`, text: toCsv(logs.map(mealRow), MEAL_COLS), type: 'text/csv' },
      { name: `${base}-shopping.csv`, text: toCsv(shop.map(shopRow), SHOP_COLS), type: 'text/csv' },
    ];
  }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const shareFiles = () => exportFiles().map(f => new File([f.text], f.name, { type: f.type }));
  const canShare = () => { try { return !!(navigator.canShare && navigator.canShare({ files: shareFiles() })); } catch (e) { return false; } };

  // ---------- incoming files (manual import and the Drive inbox) ----------
  // A file is either a patch ({kind: 'patch', patchId, upserts, deletes}) or a full export (no kind, {stores}).
  // Nothing from a file is ever executed: it's parsed as JSON, checked, and only known stores are used.
  const MAX_FILE_BYTES = 5 * 1024 * 1024, MAX_RECORDS = 20000;
  const STORE_LABEL = { ingredients: 'ingredient', recipes: 'recipe', weekPlans: 'week plan', shoppingItems: 'shopping item',
    pantryItems: 'pantry item', mealLogs: 'meal log', settings: 'settings' };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const isStr = v => typeof v === 'string';
  const tsOf = r => { const t = Date.parse(r && r.updatedAt); return Number.isFinite(t) ? t : 0; };
  const plural = (n, store) => `${n} ${STORE_LABEL[store]}${n > 1 && store !== 'settings' ? 's' : ''}`;
  // Minimum shape per store, so a bad record can't break the screens. Fills harmless defaults.
  const SHAPES = {
    ingredients: r => {
      if (!isStr(r.name) || r.name.trim() === '') return false;
      if (!(Number(r.packQty) > 0) || !isStr(r.packUnit) || !r.packUnit.trim()) { delete r.packQty; delete r.packUnit; }
      if (r.packPrice != null && !(Number(r.packPrice) >= 0)) delete r.packPrice;
      if (r.location != null && !isStr(r.location)) delete r.location;
      if (!(Number(r.keepQty) > 0) || !isStr(r.keepUnit) || !r.keepUnit.trim()) { delete r.keepQty; delete r.keepUnit; }
      if (r.cookFromFrozen !== true) delete r.cookFromFrozen;
      if (!WHOLE_STEP[r.useWhole]) delete r.useWhole;
      cleanAisles(r);
      if (r.flavours != null) { r.flavours = Array.isArray(r.flavours) ? r.flavours.filter(x => isStr(x) && x.trim()) : []; if (!r.flavours.length) delete r.flavours; }
      if (r.lastFlavour != null && !isStr(r.lastFlavour)) delete r.lastFlavour;
      for (const k of ['proteinPer100g', 'proteinEach']) if (r[k] != null && !(hasNum(r[k]) && Number(r[k]) >= 0)) delete r[k];
      if (r.unitPrice != null && !(isObj(r.unitPrice) && isStr(r.unitPrice.unit) && r.unitPrice.unit.trim() && Number(r.unitPrice.per) >= 0)) delete r.unitPrice;
      return true;
    },
    recipes: r => {
      if (!isStr(r.name) || !Array.isArray(r.ingredients) || !r.ingredients.every(i => isObj(i) && isStr(i.ingredientId))) return false;
      r.tags = Array.isArray(r.tags) ? r.tags.filter(isStr) : [];
      r.lactose = LACTOSE[r.lactose] ? r.lactose : 'none';
      r.servings = Number(r.servings) > 0 ? Number(r.servings) : 1;
      r.method = isStr(r.method) ? r.method : '';
      if (!isStr(r.nightBefore) || !r.nightBefore.trim()) delete r.nightBefore;
      if (r.eatFrozen !== true) delete r.eatFrozen;
      return true;
    },
    weekPlans: r => {
      if (!(Array.isArray(r.days) && r.days.length === 7 && r.days.every(d => isObj(d) && isObj(d.slots))
        && (r.weekStart == null || /^\d{4}-\d{2}-\d{2}$/.test(r.weekStart)))) return false;
      normPlan(r, isStr(r.id) ? byId('weekPlans', r.id) : null);
      // An item's `cooked` record must be well-formed, or it's dropped.
      r.days.forEach(d => Object.values(d.slots).forEach(list => list.forEach(x => {
        if (x.cooked == null) return;
        const c = x.cooked;
        if (!isObj(c) || !(Number(c.made) >= 0)) { delete x.cooked; return; }
        c.pantryUsed = Array.isArray(c.pantryUsed) ? c.pantryUsed.filter(u => isObj(u) && isStr(u.ingredientId) && Number(u.qty) > 0 && isStr(u.unit)) : [];
        c.portionsAdded = Array.isArray(c.portionsAdded) ? c.portionsAdded.filter(u => isObj(u) && isStr(u.recipeId) && Number(u.qty) > 0) : [];
      })));
      return true;
    },
    shoppingItems: r => {
      if (!isStr(r.weekStart)) return false;
      for (const k of ['packs', 'buyQty', 'boughtQty', 'needGross', 'larderQty', 'keepShort']) if (r[k] != null && !(Number(r[k]) >= 0)) delete r[k];
      for (const k of ['buyUnit', 'boughtUnit']) if (r[k] != null && !isStr(r[k])) delete r[k];
      if (r.pantryAdded != null && !(isObj(r.pantryAdded) && Number(r.pantryAdded.qty) > 0 && isStr(r.pantryAdded.unit))) delete r.pantryAdded;
      else if (r.pantryAdded && r.pantryAdded.location != null && !isStr(r.pantryAdded.location)) delete r.pantryAdded.location;
      if (r.flavour != null && !isStr(r.flavour)) delete r.flavour;
      for (const k of ['removed', 'runOut']) if (r[k] !== true) delete r[k];
      cleanAisles(r);
      return true;
    },
    pantryItems: r => {
      if (!isStr(r.ingredientId) && !isStr(r.recipeId)) return false;    // an ingredient, or cooked portions of a recipe
      if (r.location != null && !isStr(r.location)) delete r.location;
      if (r.cookedOn != null && !(isStr(r.cookedOn) && /^\d{4}-\d{2}-\d{2}$/.test(r.cookedOn))) delete r.cookedOn;
      if (r.flavour != null && !(isStr(r.flavour) && r.flavour.trim())) delete r.flavour;
      for (const k of ['useBy', 'bestBefore']) if (r[k] != null && !isYmd(r[k])) delete r[k];
      return true;
    },
    mealLogs: r => {
      if (!isStr(r.date) || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)) return false;
      if (r.ingredientId != null && !isStr(r.ingredientId)) { delete r.ingredientId; delete r.qty; delete r.unit; }
      if (r.pantryUsed != null) {
        r.pantryUsed = Array.isArray(r.pantryUsed) ? r.pantryUsed.filter(u => isObj(u) && isStr(u.ingredientId) && Number(u.qty) > 0 && isStr(u.unit)) : [];
        if (!r.pantryUsed.length) delete r.pantryUsed;
      }
      if (r.portionsUsed != null) {
        r.portionsUsed = Array.isArray(r.portionsUsed) ? r.portionsUsed.filter(u => isObj(u) && isStr(u.recipeId) && Number(u.qty) > 0) : [];
        if (!r.portionsUsed.length) delete r.portionsUsed;
      }
      return true;
    },
    settings: r => {
      if (r.id !== 'settings' || !Array.isArray(r.stores)) return false;
      const b = isObj(r.branches) ? Object.entries(r.branches).map(([k, v]) => [k, Array.isArray(v) ? v.filter(isStr) : []]).filter(([, v]) => v.length > 1) : [];
      if (b.length) r.branches = Object.fromEntries(b); else delete r.branches;
      const at = isObj(r.shopAt) ? Object.entries(r.shopAt).filter(([, v]) => isStr(v)) : [];
      if (at.length) r.shopAt = Object.fromEntries(at); else delete r.shopAt;
      if (r.buyRunOut !== true) delete r.buyRunOut;
      return true;
    },
  };
  // Per-branch aisles ({Kalamunda: '7'}): strings only.
  function cleanAisles(r) {
    const a = isObj(r.aisles) ? Object.entries(r.aisles).filter(([, v]) => isStr(v) && v.trim()) : [];
    if (a.length) r.aisles = Object.fromEntries(a); else delete r.aisles;
  }
  function parseIncoming(text) {
    if (text.length > MAX_FILE_BYTES) throw new Error('File is too large');
    let d;
    try { d = JSON.parse(text); } catch (e) { throw new Error('Not valid JSON'); }
    if (!isObj(d) || d.app !== 'meal-planner') throw new Error('Not a Meal Planner file');
    if (d.schemaVersion !== SCHEMA_VERSION) throw new Error(`Schema version ${d.schemaVersion} isn't supported (this app reads ${SCHEMA_VERSION})`);
    let ups, dels = {};
    if (d.kind === 'patch') {
      if (!isStr(d.patchId) || !d.patchId) throw new Error('Patch has no patchId');
      ups = d.upserts || {}; dels = d.deletes || {};
    } else if (d.kind == null) {
      ups = d.stores;
    } else throw new Error(`Unknown kind "${d.kind}"`);
    if (!isObj(ups) || !isObj(dels)) throw new Error('upserts and deletes must be objects');
    let n = 0;
    for (const [store, list] of Object.entries(ups)) {
      if (!STORES.includes(store)) throw new Error(`Unknown store "${store}"`);
      if (!Array.isArray(list)) throw new Error(`${store} must be a list`);
      list.forEach((r, i) => {
        if (!isObj(r) || !isStr(r.id) || !r.id || r.id.length > 100) throw new Error(`${store}[${i}] has no valid id`);
        if (d.kind === 'patch' && !tsOf(r)) throw new Error(`${store}[${i}] needs an updatedAt timestamp`);
        if (!SHAPES[store](r)) throw new Error(`${store}[${i}] (${r.name || r.id}) is missing required fields`);
        if (!r.createdAt) r.createdAt = r.updatedAt || nowIso();
      });
      n += list.length;
    }
    for (const [store, ids] of Object.entries(dels)) {
      if (!STORES.includes(store) || store === 'settings') throw new Error(`Can't delete from "${store}"`);
      if (!Array.isArray(ids) || !ids.every(isStr)) throw new Error(`deletes.${store} must be a list of ids`);
      n += ids.length;
    }
    if (n > MAX_RECORDS) throw new Error('Too many records');
    return {
      kind: d.kind === 'patch' ? 'patch' : 'export', patchId: d.patchId || null,
      note: isStr(d.note) ? d.note.slice(0, 500) : '', author: isStr(d.author) ? d.author.slice(0, 50) : '', ups, dels,
      exportedAt: isStr(d.exportedAt) ? d.exportedAt : '', household: d.kind == null ? householdPart(d.household) : null,
    };
  }
  // A household file is a full export plus who wrote it and what that phone deleted: {deviceId, who, deleted}.
  function householdPart(h) {
    if (!isObj(h) || !isStr(h.deviceId) || !h.deviceId) return null;
    const deleted = {};
    for (const [store, m] of Object.entries(isObj(h.deleted) ? h.deleted : {})) {
      if (!STORES.includes(store) || store === 'settings' || !isObj(m)) continue;
      const ok = Object.entries(m).filter(([id, at]) => id.length <= 100 && isStr(at) && Date.parse(at) > 0);
      if (ok.length) deleted[store] = Object.fromEntries(ok.slice(0, MAX_RECORDS));
    }
    return { deviceId: h.deviceId.slice(0, 100), who: isStr(h.who) ? h.who.trim().slice(0, 40) : '', deleted };
  }
  // Merge rule: a record is taken when it's new, or when its updatedAt is later than the copy here.
  function planMerge(inc) {
    const out = { ups: {}, dels: {}, counts: [] };
    let older = 0;
    for (const [store, list] of Object.entries(inc.ups)) {
      const fresh = list.filter(r => { const cur = byId(store, r.id); return !cur || tsOf(r) > tsOf(cur); });
      const added = fresh.filter(r => !byId(store, r.id)).length, updated = fresh.length - added;
      older += list.length - fresh.length;
      if (fresh.length) out.ups[store] = fresh;
      if (added) out.counts.push(`${plural(added, store)} new`);
      if (updated) out.counts.push(`${plural(updated, store)} updated`);
    }
    for (const [store, ids] of Object.entries(inc.dels)) {
      const here = ids.filter(id => byId(store, id));
      if (here.length) { out.dels[store] = here; out.counts.push(`${plural(here.length, store)} deleted`); }
    }
    out.changes = Object.values(out.ups).reduce((t, l) => t + l.length, 0) + Object.values(out.dels).reduce((t, l) => t + l.length, 0);
    out.summary = (out.counts.join(', ') || 'Nothing to change') + (older ? ` (${older} already up to date here)` : '');
    return out;
  }
  // opts.shared: the changes came from the other phone in the household (so they aren't sent straight back).
  async function applyMerge(plan, opts = {}) {
    for (const [store, list] of Object.entries(plan.ups)) {
      for (const r of list) { const i = S[store].findIndex(x => x.id === r.id); if (i < 0) S[store].push(r); else S[store][i] = r; }
      unTomb(store, list.map(r => r.id));
      await write(store, list);
    }
    for (const [store, ids] of Object.entries(plan.dels)) {
      S[store] = S[store].filter(x => !ids.includes(x.id));
      if (!opts.shared) addTombs(store, ids, nowIso());
      await write(store, [], ids);
    }
    settings = S.settings.find(x => x.id === 'settings');
    settings.reminderTimes = { ...DEFAULT_SETTINGS.reminderTimes, ...(settings.reminderTimes || {}) };
    if (!Array.isArray(settings.locations)) settings.locations = [...DEFAULT_SETTINGS.locations];
    await normLogs();
    if (plan.changes) markDirty(opts);
  }

  async function importFile(file) {
    try {
      const inc = parseIncoming(await file.text()), plan = planMerge(inc);
      if (!plan.changes) return toast('Nothing new in that file');
      if (!confirm(`Import ${file.name}?\n${inc.note ? inc.note + '\n' : ''}${plan.summary}`)) return;
      await applyMerge(plan);
      if (inc.patchId) remember('applied', 'patch:' + inc.patchId);
      closeModal(); toast(`Imported: ${plan.summary}`);
    } catch (e) { toast('Import failed: ' + e.message); }
  }

  // ---------- Google Drive mailbox ----------
  // Inbox: patch files (or full exports) written by Claude, read here and applied on request.
  // Outbox: latest.json plus one dated snapshot per day (last 14 kept), written here for Claude to read.
  // The access token (good for an hour) is kept on this device, so reopening the app doesn't mean signing in again.
  // Folder IDs live on this device, never in the repo.
  const CLIENT_ID = (window.MP_CONFIG || {}).googleClientId || '';
  const SCOPES = ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/drive.file'];
  const DRIVE_API = 'https://www.googleapis.com/drive/v3', DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const KEEP_SNAPSHOTS = 14, OUTBOX_DELAY = 60000;
  const SNAPSHOT_RE = /^meal-planner-\d{4}-\d{2}-\d{2}\.json$/;
  const FOLDER_RE = /^[\w-]{10,100}$/;
  const drive = { token: null, expires: 0, pending: [], busy: false, error: '', lastCheck: 0 };
  // iPhones close a home-screen app soon after you switch away, and won't let Google sign in again without a tap,
  // so the token is kept (until it runs out) rather than living in memory only.
  function saveToken() {
    try {
      if (drive.token) localStorage.setItem(LS + 'tok', JSON.stringify({ t: drive.token, exp: drive.expires }));
      else localStorage.removeItem(LS + 'tok');
    } catch (e) { /* ignore */ }
  }
  try {
    const k = JSON.parse(localStorage.getItem(LS + 'tok') || 'null');
    if (k && k.t && k.exp > Date.now()) { drive.token = k.t; drive.expires = k.exp; }
  } catch (e) { /* ignore */ }
  let outboxTimer = null;

  // Device-only sync state: folder IDs, applied/skipped files, outbox status.
  function dget() { try { return JSON.parse(localStorage.getItem(LS + 'drive') || '{}'); } catch (e) { return {}; } }
  function dset(patch) { const v = { ...dget(), ...patch }; try { localStorage.setItem(LS + 'drive', JSON.stringify(v)); } catch (e) { /* ignore */ } return v; }
  function remember(list, key) { const d = dget(); dset({ [list]: { ...(d[list] || {}), [key]: nowIso() } }); }
  // A view-only device (kitchen tablet, PC) mirrors the phone's latest.json and never writes to Drive.
  const isViewer = () => !!dget().viewer;
  const driveReady = () => {
    const d = dget();
    return !!(CLIENT_ID && FOLDER_RE.test(d.outboxId || '') && (d.viewer || FOLDER_RE.test(d.inboxId || '')));
  };
  const signedIn = () => !!drive.token && Date.now() < drive.expires - 60000;

  // Google's sign-in library loads only once Drive is set up, so a fresh visitor makes no Google calls.
  let gisPromise = null;
  function loadGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    if (!gisPromise) gisPromise = new Promise((res, rej) => {
      const el = document.createElement('script');
      el.src = 'https://accounts.google.com/gsi/client'; el.async = true;
      el.onload = res; el.onerror = () => { gisPromise = null; rej(new Error("Couldn't reach Google")); };
      document.head.appendChild(el);
    });
    return gisPromise;
  }
  // ---------- the sign-in helper (optional, on Brad's server; see server/SETUP.md) ----------
  // With MP_CONFIG.authServer set, each phone signs in to Google through the helper once. After that the app gets
  // fresh tokens from the helper whenever it needs them: no popup, no tap. If the helper can't be reached, the usual
  // Google popup is used for the next 10 minutes.
  const authServer = () => String((window.MP_CONFIG || {}).authServer || '').replace(/\/+$/, '');
  const authKey = () => { try { return localStorage.getItem(LS + 'authKey') || ''; } catch (e) { return ''; } };
  function setAuthKey(k) { try { if (k) localStorage.setItem(LS + 'authKey', k); else localStorage.removeItem(LS + 'authKey'); } catch (e) { /* ignore */ } }
  let helperDownAt = 0, helperNav = null;
  const useHelper = () => !!authServer() && Date.now() - helperDownAt > 10 * 60000;
  function gotToken(token, expiresIn) {
    drive.token = token; drive.expires = Date.now() + (Number(expiresIn) || 3600) * 1000; drive.error = ''; saveToken();
  }
  async function helperFetch(path, key) {
    try { return await fetch(authServer() + path, { method: 'POST', headers: { Authorization: 'Bearer ' + key } }); }
    catch (e) { helperDownAt = Date.now(); throw new Error("Couldn't reach the sign-in helper: tap again to sign in with Google"); }
  }
  async function helperToken() {
    const r = await helperFetch('/token', authKey());
    if (r.status === 401) { setAuthKey(''); throw new Error('Your sign-in has lapsed: tap to sign in again'); }
    if (!r.ok) { helperDownAt = Date.now(); throw new Error('The sign-in helper had a problem: tap again to sign in with Google'); }
    const j = await r.json();
    gotToken(j.access_token, j.expires_in);
  }
  // Goes (in this window) to the helper, which sends us on to Google and then back here with a one-time code.
  function helperGo() {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
    try { localStorage.setItem(LS + 'authState', state); } catch (e) { /* ignore */ }
    const hint = dget().hint;
    const url = `${authServer()}/start?state=${state}&return=${encodeURIComponent(location.href.split('#')[0])}`
      + (hint ? '&hint=' + encodeURIComponent(hint) : '');
    flushOutbox(); flushHousehold();
    if (TEST) helperNav = url; else location.href = url;
  }
  // Back from Google: swap the one-time code for this phone's key (and a first token).
  async function helperReturn(hash) {
    const p = new URLSearchParams(String(hash || '').replace(/^#/, ''));
    if (!p.has('mp-auth-state')) return;
    if (!TEST) history.replaceState(null, '', location.href.split('#')[0]);
    let want = '';
    try { want = localStorage.getItem(LS + 'authState') || ''; } catch (e) { /* ignore */ }
    if (!want || p.get('mp-auth-state') !== want) return toast("That sign-in didn't come from this phone. Tap to sign in again.");
    try { localStorage.removeItem(LS + 'authState'); } catch (e) { /* ignore */ }
    if (p.get('mp-auth-error')) return toast(p.get('mp-auth-error'));
    try {
      // Straight after coming back from Google the phone's connection can drop for a moment: try a few times.
      let r;
      for (let i = 0; ; i++) {
        try { r = await helperFetch('/redeem', p.get('mp-auth-code') || ''); helperDownAt = 0; break; }
        catch (e) { if (i >= 3) throw e; await new Promise(ok => setTimeout(ok, (TEST ? 100 : 1500) * (i + 1))); }
      }
      if (!r.ok) throw new Error('Sign-in took too long: tap to try again');
      const j = await r.json();
      setAuthKey(j.key);
      if (j.email) dset({ hint: j.email });
      gotToken(j.access_token, j.expires_in);
      toast('Signed in. This phone stays signed in now.', 5000);
      renderDriveChip();
      if (syncReady()) syncNow();
      if (ui.view === 'settings' && !ui.modal) render();
    } catch (e) { toast(e.message); }
  }

  // Usually runs straight from a tap: Google's sign-in opens a popup (or, with the helper, goes there and back).
  // quiet: try it without a tap (on app open). If the browser blocks the popup, nothing is shown and the chip still works.
  function signIn(quiet) {
    if (useHelper()) {
      if (authKey()) return helperToken();
      if (quiet) return Promise.reject(new Error('quiet'));
      helperGo();
      return Promise.reject(new Error('Loading Google sign-in…'));   // the page is leaving; no toast
    }
    if (!(window.google && google.accounts && google.accounts.oauth2)) {
      if (quiet) return Promise.reject(new Error('quiet'));
      loadGis().then(() => toast('Ready: tap again to sign in'), e => toast(e.message));
      return Promise.reject(new Error('Loading Google sign-in…'));
    }
    return new Promise((res, rej) => {
      google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID, scope: SCOPES.join(' '), prompt: quiet ? 'none' : '',
        // The account signed in last time, so Google skips the account chooser and just flashes the window.
        ...(dget().hint ? { login_hint: dget().hint } : {}),
        callback: r => {
          if (r.error) return rej(new Error(r.error_description || r.error));
          if (!google.accounts.oauth2.hasGrantedAllScopes(r, ...SCOPES)) return rej(new Error('Drive access wasn\'t granted. Tick both boxes when Google asks.'));
          gotToken(r.access_token, r.expires_in);
          if (!dget().hint) rememberAccount();
          res();
        },
        error_callback: e => rej(new Error(e && e.type === 'popup_closed' ? 'Sign-in cancelled' : (e && (e.message || e.type)) || 'Sign-in failed')),
      }).requestAccessToken();
    });
  }
  // Remembers which Google account is signed in (on this device only) so the next sign-in can skip the chooser.
  async function rememberAccount() {
    try {
      const j = await (await api(`${DRIVE_API}/about?fields=${encodeURIComponent('user(emailAddress)')}`)).json();
      if (j.user && j.user.emailAddress) dset({ hint: j.user.emailAddress });
    } catch (e) { /* not important */ }
  }
  // On open: if the sign-in has lapsed, try to renew it without asking, then sync.
  function quietSignIn() {
    if (signedIn() || !syncReady() || !navigator.onLine || !(dget().hint || (useHelper() && authKey()))) return;
    (useHelper() && authKey() ? Promise.resolve() : loadGis()).then(() => signIn(true)).then(() => { renderDriveChip(); syncNow(); }, () => renderDriveChip());
  }
  function signOut() {
    if (drive.token) {
      const body = new URLSearchParams({ token: drive.token });
      fetch('https://accounts.google.com/o/oauth2/revoke', { method: 'POST', mode: 'no-cors', body }).catch(() => {});
    }
    if (authServer() && authKey()) helperFetch('/signout', authKey()).catch(() => {});
    setAuthKey('');
    drive.token = null; drive.expires = 0; drive.pending = []; saveToken();
    dset({ hint: '' });
  }
  async function api(url, opts = {}) {
    if (!signedIn()) throw new Error('Not signed in to Google');
    const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + drive.token } });
    if (r.status === 401) { drive.token = null; saveToken(); throw new Error('Google sign-in expired'); }
    if (!r.ok) {
      let msg = `HTTP ${r.status}`;
      try { const j = await r.json(); msg = (j.error && j.error.message) || msg; } catch (e) { /* ignore */ }
      const err = new Error(msg); err.status = r.status; throw err;
    }
    return r;
  }
  // Finds meal-planner-data/inbox and /outbox in the signed-in user's Drive, so nobody has to copy folder IDs.
  async function findFolders() {
    const FOLDER = "mimeType = 'application/vnd.google-apps.folder' and trashed = false";
    const search = async q => (await (await api(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name)')}&pageSize=20`)).json()).files || [];
    for (const parent of await search(`name = 'meal-planner-data' and ${FOLDER}`)) {
      const kids = await search(`'${parent.id}' in parents and ${FOLDER}`);
      const inbox = kids.find(f => f.name === 'inbox'), outbox = kids.find(f => f.name === 'outbox');
      if (inbox && outbox && FOLDER_RE.test(inbox.id) && FOLDER_RE.test(outbox.id)) return { inboxId: inbox.id, outboxId: outbox.id };
    }
    return null;
  }

  async function listFolder(folderId) {
    if (!FOLDER_RE.test(folderId)) throw new Error('Folder ID looks wrong');
    const q = encodeURIComponent(`'${folderId}' in parents and trashed = false`);
    const r = await api(`${DRIVE_API}/files?q=${q}&fields=${encodeURIComponent('files(id,name,size,modifiedTime,mimeType)')}&pageSize=500&orderBy=name`);
    return (await r.json()).files || [];
  }

  // Lists inbox files not yet applied or skipped, downloads and checks each one.
  async function checkInbox() {
    const d = dget(), applied = d.applied || {}, skipped = d.skipped || {}, seen = d.seen || {};
    const files = (await listFolder(d.inboxId)).filter(f => /\.json$/i.test(f.name) && f.mimeType !== 'application/vnd.google-apps.folder');
    const pending = [];
    for (const f of files) {
      const fileKey = `file:${f.id}:${f.modifiedTime}`;
      // A file is known by its patchId once read (or by id + modified time if it has none or can't be read).
      const known = seen[f.id] && seen[f.id].mod === f.modifiedTime ? seen[f.id].key : fileKey;
      if (applied[known] || skipped[known]) continue;
      const item = { file: f, key: known };
      seen[f.id] = { mod: f.modifiedTime, key: fileKey };
      if (Number(f.size) > MAX_FILE_BYTES) { item.error = 'File is too large'; pending.push(item); continue; }
      try {
        const text = await (await api(`${DRIVE_API}/files/${f.id}?alt=media`)).text();
        item.inc = parseIncoming(text);
        item.key = item.inc.patchId ? 'patch:' + item.inc.patchId : fileKey;
        seen[f.id].key = item.key;
        if (applied[item.key] || skipped[item.key]) continue;
        item.plan = planMerge(item.inc);
      } catch (e) { if (e.status === 401) throw e; item.error = e.message; }
      pending.push(item);
    }
    for (const id of Object.keys(seen)) if (!files.some(f => f.id === id)) delete seen[id];
    dset({ seen, lastCheck: nowIso() });
    drive.pending = pending; drive.lastCheck = Date.now();
    return pending;
  }
  async function applyInboxItem(item) {
    item.plan = planMerge(item.inc);    // re-plan: the phone may have changed since the check
    await applyMerge(item.plan);
    remember('applied', item.key);
    drive.pending = drive.pending.filter(x => x !== item);
  }
  // A patch that only adds or edits hand-added shopping items ("add kitty litter") applies without asking.
  // Anything else (plans, recipes, deletes) still waits for Apply.
  const isQuickAdd = item => !item.error && item.inc && item.inc.kind === 'patch' && !Object.keys(item.inc.dels).length
    && Object.keys(item.inc.ups).length === 1 && Array.isArray(item.inc.ups.shoppingItems)
    && item.inc.ups.shoppingItems.length > 0 && item.inc.ups.shoppingItems.every(r => r.manual === true && !r.ingredientId);
  // Since 1.6.0, Claude's recipe and meal-plan patches also apply without asking, as long as they delete nothing
  // and don't touch meal logs (Brad's record of what he ate). Full exports, deletes and log edits still wait for Apply.
  const isAutoPatch = item => !item.error && item.inc && item.inc.kind === 'patch' && !isQuickAdd(item)
    && !Object.keys(item.inc.dels).length && !item.inc.ups.mealLogs && item.plan && item.plan.changes > 0;
  // Since 2.2.0: food Brad tells Claude about (e.g. a photo of a nutrition label) applies without asking, as long as
  // the patch only ADDS new "also had" entries (extra, not planned) with a sensible protein figure. Changing or
  // deleting an existing entry still waits for Apply.
  const isFoodAdd = item => !item.error && item.inc && item.inc.kind === 'patch' && !Object.keys(item.inc.dels).length
    && Object.keys(item.inc.ups).length === 1 && Array.isArray(item.inc.ups.mealLogs)
    && item.inc.ups.mealLogs.length > 0 && item.inc.ups.mealLogs.length <= 5
    && item.inc.ups.mealLogs.every(r => !byId('mealLogs', r.id) && r.extra === true && !r.planned && !r.skipped
      && SLOTS.includes(r.slot) && (isStr(r.text) && r.text.trim() || isStr(r.recipeId))
      && Number.isFinite(Number(r.proteinG)) && Number(r.proteinG) >= 0 && Number(r.proteinG) <= 200
      && !r.pantryUsed && !r.portionsUsed && !r.cookedSlot);
  async function autoApplyQuickAdds() {
    const quick = drive.pending.filter(isQuickAdd), names = [], listWeek = shopListWeek();
    for (const item of quick) {
      await applyInboxItem(item);
      item.inc.ups.shoppingItems.forEach(r => r.text && names.push(r.text));
      // Onto the list Brad's shopping from, if that's a later week's (it already covers this week).
      const moved = item.inc.ups.shoppingItems.map(r => byId('shoppingItems', r.id))
        .filter(x => x && !x.checked && x.weekStart < listWeek).map(x => Object.assign(x, { weekStart: listWeek }));
      if (moved.length) put('shoppingItems', moved);
    }
    const foods = [];
    for (const item of drive.pending.filter(isFoodAdd)) {
      await applyInboxItem(item);
      item.inc.ups.mealLogs.forEach(r => foods.push(`${r.text || (byId('recipes', r.recipeId) || {}).name || 'food'} (${Math.round(Number(r.proteinG))} g protein)`));
    }
    const notes = [];
    for (const item of drive.pending.filter(isAutoPatch)) {
      await applyInboxItem(item);
      notes.push(item.inc.note || item.plan.summary);
    }
    return { names, notes, foods };
  }

  // Creates or overwrites a file in a folder; returns its id. JSON by default; { doc: true } uploads HTML that
  // Drive converts into a Google Doc (which the Drive connector in Claude's chat and voice can read).
  async function saveDriveFile(folderId, name, text, id, opts = {}) {
    const media = opts.doc ? 'text/html; charset=UTF-8' : 'application/json';
    if (id) {
      try {
        const r = await api(`${DRIVE_UPLOAD}/files/${id}?uploadType=media&fields=id`, { method: 'PATCH', headers: { 'Content-Type': media }, body: text });
        return (await r.json()).id;
      } catch (e) { if (e.status !== 403 && e.status !== 404) throw e; }   // not ours or gone: write a new one
    }
    const b = 'mp-' + uuid(), mimeType = opts.doc ? 'application/vnd.google-apps.document' : 'application/json';
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [folderId], mimeType })}\r\n`
      + `--${b}\r\nContent-Type: ${media}\r\n\r\n${text}\r\n--${b}--`;
    const r = await api(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body });
    return (await r.json()).id;
  }
  async function writeOutbox() {
    if (isViewer()) throw new Error('View-only devices never write to Drive');
    const d = dget(), text = exportJson();
    const files = await listFolder(d.outboxId);
    const byName = n => files.find(f => f.name === n);
    const latestId = await saveDriveFile(d.outboxId, 'latest.json', text, (byName('latest.json') || {}).id);
    const snap = `meal-planner-${todayStr()}.json`;
    await saveDriveFile(d.outboxId, snap, text, (byName(snap) || {}).id);
    // Keep the newest 14 daily snapshots; older ones go to Drive's bin.
    const old = files.map(f => f.name).filter(n => SNAPSHOT_RE.test(n) && n !== snap).sort().reverse().slice(KEEP_SNAPSHOTS - 1);
    for (const n of old) {
      try { await api(`${DRIVE_API}/files/${byName(n).id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' }); }
      catch (e) { /* not ours to remove */ }
    }
    dset({ dirty: false, lastWrite: nowIso(), latestId });
    // The plain-English summary. A failure here never holds up latest.json.
    try {
      await saveDriveFile(d.outboxId, NOW_DOC, nowDocHtml(), (byName(NOW_DOC) || {}).id, { doc: true });
      dset({ nowDocVersion: APP_VERSION, nowDocAt: nowIso() });
    } catch (e) { drive.error = `Saving "${NOW_DOC}": ${e.message}`; }
  }

  // "Meal Planner Now" is about today, so it's refreshed on the first open of a new day and after the app updates,
  // even when nothing else has changed.
  function nowDocDue() {
    if (!driveReady() || isViewer()) return false;
    const d = dget();
    return d.nowDocVersion !== APP_VERSION || !d.nowDocAt || ymd(new Date(d.nowDocAt)) !== todayStr();
  }

  // ---------- "Meal Planner Now": a summary Claude can read anywhere ----------
  // Claude's Drive connector (chat, phone, voice) can't read JSON, so alongside latest.json the app keeps one Google
  // Doc in plain English: the next 8 days by date, this week's and next week's shopping lists by store, and the Larder.
  const NOW_DOC = 'Meal Planner Now';
  function nowDocHtml() {
    const e = esc, today = todayStr(), at = new Date();
    const zone = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (x) { return ''; } })();
    const time = at.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
    const recipeName = id => (byId('recipes', id) || {}).name || 'a meal';
    const out = ['<h1>Meal Planner Now</h1>',
      `<p>Written by Brad's Meal and Shopping Planner app on ${e(fmtDate(today))} at ${e(time)}${zone ? ` (${e(zone)})` : ''}.
        Days are listed by date, so work out "today" and "tomorrow" from the actual date. If this wasn't written today,
        the app hasn't been opened since, so anything eaten or bought since then isn't shown.</p>`];

    // Days: today and the next 7.
    out.push('<h2>Meals by day</h2>');
    for (let n = 0; n < 8; n++) {
      const date = addDays(today, n), plan = planFor(mondayOf(date));
      const i = plan ? plan.days.findIndex(x => x.date === date) : -1;
      const logs = logsFor(date);
      if (i < 0 && !logs.length) { out.push(`<h3>${e(fmtDate(date))}${n === 0 ? ' (the day this was written)' : ''}</h3><p>Nothing planned yet.</p>`); continue; }
      const day = i >= 0 ? plan.days[i] : { training: '', slots: {} }, alloc = weekAlloc(mondayOf(date));
      out.push(`<h3>${e(fmtDate(date))}${n === 0 ? ' (the day this was written)' : ''}${day.training ? ` · training: ${e(TRAINING[day.training] || day.training)}` : ''}</h3><ul>`);
      for (const k of SLOTS) {
        const items = itemsOf(day, k), slotLogs = logs.filter(l => l.slot === k && !l.extra), extras = logs.filter(l => l.slot === k && l.extra);
        if (!items.length && !slotLogs.length && !extras.length) continue;
        // One part per planned item, with how it went; then anything logged against an item no longer planned.
        const parts = items.map(x => {
          const r = resolveItem(plan, i, k, x), l = slotLogs.find(y => y.item === x.id);
          const ik = itemKey(date, k, x.id), amt = r.kind === 'recipe' && !x.cooked ? alloc.slotCook[ik] || 0 : 0;
          const eatsCook = r.kind === 'recipe' && !x.cooked && !amt && alloc.slotFrom[ik];
          let part = e(r.label) + (r.kind === 'leftover' || eatsCook ? ' (leftovers)' : '') + (r.recipe && r.recipe.lactose === 'contains' ? ' (contains lactose)' : '');
          if (!l && amt > r.servings) part += ` (${e(cookNote(r, amt, alloc.slotFor[ik]))})`;
          if (r.protein != null) part += ` — ${Math.round(r.protein)} g protein`;
          if (l) part += l.skipped ? ' — skipped' : l.planned ? ' — eaten' : ` — had ${e(logLabel(l))} instead`;
          return part;
        });
        slotLogs.filter(l => !items.some(x => x.id === l.item)).forEach(l => parts.push(l.skipped ? 'skipped' : `had ${e(logLabel(l))}`));
        let line = `<b>${SLOT_LABEL[k]}:</b> ${parts.length ? parts.join('; ') : 'nothing planned'}`;
        if (extras.length) line += ` — also had ${extras.map(x => e(logLabel(x))).join(', ')}`;
        out.push(`<li>${line}</li>`);
      }
      out.push('</ul>');
      if (n === 0) {
        const target = proteinTarget();
        out.push(`<p>Protein logged so far that day: ${Math.round(proteinOn(date))} g${target ? ` of a ${target} g target` : ''}.</p>`);
      }
      const prep = remindersFor(date);
      if (prep.length) out.push(`<p>Prep that day: ${prep.map(t => e(t.text)).join('; ')}.</p>`);
    }

    // Shopping: last week's, this week's and next week's lists, each only while something on it is unbought
    // (once a later list is generated it takes in the earlier ones); unticked items by store and aisle.
    for (const week of [addDays(mondayOf(today), -7), mondayOf(today), addDays(mondayOf(today), 7)]) {
      const items = listFor(week);
      if (!items.length || items.every(x => x.checked)) continue;
      const left = items.filter(x => !x.checked);
      out.push(`<h2>Shopping list, week of ${e(fmtDate(week))}</h2>
        <p>${left.length} still to buy; ${items.length - left.length} already bought.</p>`);
      for (const store of storeOrder()) {
        const inStore = left.filter(x => itemInfo(x).store === store || (store === 'Other' && !storeOrder().slice(0, -1).includes(itemInfo(x).store)));
        if (!inStore.length) continue;
        out.push(`<h3>${e(store)}${branchAt(store) ? ` (at ${e(branchAt(store))})` : ''}</h3><ul>`);
        inStore.sort((a, b) => String(itemInfo(a).aisle || '~').localeCompare(String(itemInfo(b).aisle || '~'), undefined, { numeric: true }) || itemInfo(a).name.localeCompare(itemInfo(b).name))
          .forEach(x => {
            const info = itemInfo(x);
            const qty = x.packs > 0 && x.buyUnit ? `${x.packs} × ${fmtQty(round(x.buyQty / x.packs, 3), x.buyUnit)}` : fmtQty(x.qty, x.unit);
            out.push(`<li>${e(info.name)}${qty ? ` — ${e(qty)}` : ''}${info.aisle ? ` (${e(aisleLabel(info.aisle))})` : info.aisleHint ? ` (not mapped here; ${e(info.aisleHint)})` : ''}${info.isLocal ? ' (local)' : ''}</li>`);
          });
        out.push('</ul>');
      }
      if (!left.length) out.push('<p>Everything on this list has been bought.</p>');
    }

    // Larder: prepared meals first, then ingredients by location, then what's run out.
    out.push('<h2>Larder (fridge, freezer and pantry)</h2>');
    const meals = S.pantryItems.filter(x => isPortion(x) && Number(x.qty) > 0);
    out.push(meals.length ? `<h3>Prepared meals</h3><ul>${meals.map(x => `<li>${e(recipeName(x.recipeId))} — ${x.qty} portion${x.qty === 1 ? '' : 's'}, ${e(x.location || 'no location')}${x.cookedOn ? `, cooked ${e(fmtDate(x.cookedOn))}` : ''}${useByDue(x) ? ' (eat or freeze soon)' : ''}</li>`).join('')}</ul>`
      : '<p>No prepared meals.</p>');
    const stocked = S.pantryItems.filter(x => !isPortion(x) && Number(x.qty) > 0);
    for (const loc of locationOrder()) {
      const rows = stocked.filter(x => locOf(x) === loc).sort((a, b) => ingName(a.ingredientId).localeCompare(ingName(b.ingredientId)));
      const keep = x => { const ing = byId('ingredients', x.ingredientId); return keepOf(ing) ? ` (${e(keepLabel(ing))}${keepLow(x.ingredientId) ? ', below it' : ''})` : ''; };
      if (rows.length) out.push(`<h3>${e(loc || 'No location')}</h3><p>${rows.map(x => `${e(ingName(x.ingredientId))} ${e(fmtQty(Number(x.qty), x.unit))}${keep(x)}`).join('; ')}.</p>`);
    }
    const dated = stocked.filter(dateFlag).sort((a, b) => (dateFlag(a) === 'bad' ? 0 : 1) - (dateFlag(b) === 'bad' ? 0 : 1));
    if (dated.length) out.push(`<h3>Use soon or check</h3><ul>${dated.map(x => `<li>${e(ingName(x.ingredientId))}${flv(x) ? ` (${e(flv(x))})` : ''}, ${e(locOf(x) || 'no location')}: ${e(dateState(x).text)}</li>`).join('')}</ul>`);
    const out0 = S.pantryItems.filter(x => !isPortion(x) && !(Number(x.qty) > 0)).map(x => ingName(x.ingredientId)).sort();
    if (out0.length) out.push(`<h3>Run out</h3><p>${out0.map(e).join(', ')}.</p>`);
    return `<html><head><meta charset="utf-8"></head><body>${out.join('\n')}</body></html>`;
  }

  // View-only: replace everything on this device with the phone's latest.json (skipped if it hasn't changed).
  function replaceStore(store, recs) {
    return new Promise((res, rej) => {
      const tx = db.transaction(store, 'readwrite'), os = tx.objectStore(store);
      os.clear(); recs.forEach(r => os.put(r));
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  }
  async function refreshFromOutbox(force) {
    const d = dget();
    const f = (await listFolder(d.outboxId)).find(x => x.name === 'latest.json');
    if (!f) throw new Error('No latest.json in the outbox yet: open the app on your phone first');
    drive.lastCheck = Date.now(); dset({ lastCheck: nowIso() });
    if (!force && f.modifiedTime === d.viewMod) return false;
    if (Number(f.size) > MAX_FILE_BYTES) throw new Error('latest.json is too large');
    const inc = parseIncoming(await (await api(`${DRIVE_API}/files/${f.id}?alt=media`)).text());
    if (inc.kind !== 'export') throw new Error("latest.json isn't a full export");
    for (const store of STORES) {
      if (store === 'settings' && !(inc.ups.settings || []).length) continue;   // keep this device's if none sent
      const recs = inc.ups[store] || [];
      await replaceStore(store, recs);
      S[store] = recs;
    }
    settings = S.settings.find(x => x.id === 'settings');
    settings.reminderTimes = { ...DEFAULT_SETTINGS.reminderTimes, ...(settings.reminderTimes || {}) };
    if (!Array.isArray(settings.locations)) settings.locations = [...DEFAULT_SETTINGS.locations];
    dset({ viewMod: f.modifiedTime, viewExportedAt: inc.exportedAt || f.modifiedTime });
    return true;
  }

  // Data changed: write the outbox about a minute later (or sooner if the app goes to the background).
  function markDirty(opts = {}) {
    if (hhReady() && !opts.shared) {
      hh.rev++;
      if (!dget().hhDirty) dset({ hhDirty: true });
      clearTimeout(hhTimer);
      hhTimer = setTimeout(flushHousehold, HH_DELAY);
    }
    if (!driveReady() || isViewer()) { renderDriveChip(); return; }
    if (!dget().dirty) dset({ dirty: true });
    clearTimeout(outboxTimer);
    outboxTimer = setTimeout(flushOutbox, OUTBOX_DELAY);
    renderDriveChip();
  }
  async function flushOutbox() {
    clearTimeout(outboxTimer);
    if (isViewer() || !dget().dirty || !driveReady() || !signedIn() || !navigator.onLine || drive.busy) return;
    drive.busy = true; renderDriveChip();
    try { await writeOutbox(); drive.error = ''; }
    catch (e) { drive.error = 'Saving to Drive: ' + e.message; outboxTimer = setTimeout(flushOutbox, 5 * OUTBOX_DELAY); }
    finally { drive.busy = false; renderDriveChip(); }
  }
  // ---------- Household: two phones sharing one plan ----------
  // A Drive folder shared between two people. Each phone writes only its own file (household-<device>.json: everything
  // on the phone, plus what it deleted) and reads the others'. drive.file can't write a file another person's copy of
  // the app made, which is why it's one file each. For each record the newest updatedAt wins; a deletion wins over
  // any older copy. Brad's Claude mailbox (inbox/outbox) is separate and works alongside it.
  const HH_FOLDER = 'Meal Planner shared', HH_RE = /^household-[\w-]+\.json$/, HH_DELAY = 4000, HH_POLL = 20000;
  const hh = { busy: false, error: '', rev: 0, lastPull: 0 };
  let hhTimer = null;
  const hhReady = () => { const d = dget(); return !!(CLIENT_ID && !d.viewer && FOLDER_RE.test(d.hhId || '')); };
  const syncReady = () => driveReady() || hhReady();
  function deviceId() {
    let id = dget().deviceId;
    if (!id) { id = uuid().replace(/-/g, '').slice(0, 16); dset({ deviceId: id }); }
    return id;
  }
  const hhWho = () => (dget().hhWho || '').trim();
  function householdJson() {
    saveTombs();
    return JSON.stringify({
      app: 'meal-planner', schemaVersion: SCHEMA_VERSION, appVersion: APP_VERSION, exportedAt: nowIso(),
      description: "One phone's copy of a shared Meal Planner household. Each phone writes its own file and reads the others'.",
      household: { deviceId: deviceId(), who: hhWho(), deleted: tombs() },
      stores: Object.fromEntries(STORES.map(s => [s, S[s]])),
    });
  }
  async function flushHousehold() {
    clearTimeout(hhTimer);
    const d = dget();
    if (!d.hhDirty || !hhReady() || !signedIn() || !navigator.onLine) return;
    if (hh.busy) { hhTimer = setTimeout(flushHousehold, HH_DELAY); return; }
    hh.busy = true; renderDriveChip();
    const rev = hh.rev;
    try {
      const id = await saveDriveFile(d.hhId, `household-${deviceId()}.json`, householdJson(), d.hhFile);
      dset({ hhFile: id, hhWrite: nowIso(), ...(rev === hh.rev ? { hhDirty: false } : {}) });
      hh.error = '';
      if (rev !== hh.rev) hhTimer = setTimeout(flushHousehold, HH_DELAY);   // changed while saving
    } catch (e) { hh.error = 'Sharing: ' + e.message; hhTimer = setTimeout(flushHousehold, 60000); }
    finally { hh.busy = false; renderDriveChip(); }
  }
  // Takes from another phone's file whatever is newer than this phone's copy. Returns how many records changed.
  async function mergeHousehold(inc) {
    const plan = { ups: {}, dels: {}, changes: 0 }, gone = inc.household.deleted;
    for (const [store, list] of Object.entries(inc.ups)) {
      const fresh = list.filter(r => {
        const t = tsOf(r), cur = byId(store, r.id);
        if (tombAt(store, r.id) >= t || Date.parse((gone[store] || {})[r.id] || '') >= t) return false;   // deleted since
        return !cur || t > tsOf(cur);
      });
      if (fresh.length) plan.ups[store] = fresh;
    }
    for (const [store, m] of Object.entries(gone)) {
      for (const [id, at] of Object.entries(m)) {
        const t = Date.parse(at), cur = byId(store, id);
        if (cur && tsOf(cur) <= t && !(plan.ups[store] || []).some(r => r.id === id)) (plan.dels[store] || (plan.dels[store] = [])).push(id);
      }
    }
    // Remember the other phone's deletions with their own times, so a third copy can't bring them back either.
    for (const [store, m] of Object.entries(gone)) {
      const t = tombs(), here = t[store] || (t[store] = {});
      for (const [id, at] of Object.entries(m)) if (!(tombAt(store, id) >= Date.parse(at))) here[id] = at;
    }
    saveTombs();
    plan.changes = Object.values(plan.ups).reduce((n, l) => n + l.length, 0) + Object.values(plan.dels).reduce((n, l) => n + l.length, 0);
    if (plan.changes) await applyMerge(plan, { shared: true });
    return plan.changes;
  }
  // Reads the other phones' files that have changed since last time.
  async function pullHousehold(force) {
    const d = dget(), seen = d.hhSeen || {}, peers = d.hhPeers || {}, who = [];
    const files = (await listFolder(d.hhId)).filter(f => HH_RE.test(f.name) && f.id !== d.hhFile);
    for (const f of files) {
      if (!force && seen[f.id] === f.modifiedTime) continue;
      if (Number(f.size) > MAX_FILE_BYTES) { hh.error = `${f.name} is too large`; continue; }
      try {
        const inc = parseIncoming(await (await api(`${DRIVE_API}/files/${f.id}?alt=media`)).text());
        seen[f.id] = f.modifiedTime;
        if (!inc.household || inc.household.deviceId === deviceId()) continue;
        peers[f.id] = { who: inc.household.who, at: inc.exportedAt || f.modifiedTime };
        if (await mergeHousehold(inc)) who.push(inc.household.who || 'the other phone');
      } catch (e) { if (e.status === 401) throw e; hh.error = `Reading ${peers[f.id] ? peers[f.id].who || f.name : f.name}: ${e.message}`; }
    }
    for (const id of Object.keys(seen)) if (!files.some(f => f.id === id)) { delete seen[id]; delete peers[id]; }
    dset({ hhSeen: seen, hhPeers: peers, hhLast: nowIso() });
    hh.lastPull = Date.now();
    return [...new Set(who)];
  }
  // Pull the other phone's changes, then save this phone's. Re-draws the screen unless something is being typed.
  async function hhSync(opts = {}) {
    if (!hhReady() || !signedIn() || !navigator.onLine || hh.busy) return [];
    hh.busy = true; renderDriveChip();
    let who = [], failed = false;
    try { hh.error = ''; who = await pullHousehold(opts.force); }
    catch (e) { hh.error = 'Sharing: ' + e.message; failed = true; }
    finally { hh.busy = false; }
    if (!failed) await flushHousehold();
    renderDriveChip();
    const typing = document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if (who.length && !ui.modal && !typing) render();
    if (opts.report) toast(hh.error || (who.length ? `Updated from ${who.join(' and ')}` : 'Shared: up to date'));
    return who;
  }

  // Finds the shared folder, in this person's Drive or shared with them.
  async function findHousehold() {
    const q = `name = '${HH_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const files = (await (await api(`${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,modifiedTime)')}&pageSize=20`)).json()).files || [];
    const f = files.filter(x => FOLDER_RE.test(x.id)).sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)))[0];
    return f ? f.id : null;
  }
  function startSharing(folderId, owner) {
    clearTimeout(hhTimer);
    dset({ hhId: folderId, hhFile: null, hhSeen: {}, hhPeers: {}, hhDirty: true, hhOwner: owner });
    hh.error = '';
    if (!hhWho()) toast('Add your name, so the other phone knows who changed things', 5000);
    render(); renderDriveChip();
    loadGis().catch(() => {});
    if (signedIn()) hhSync({ force: true, report: true }).then(() => { if (!ui.modal) render(); });
  }
  // Runs fn once signed in to Google (signing in first if needed); errors become a toast.
  function withSignIn(fn) {
    const go = () => Promise.resolve().then(fn).catch(e => { toast(e.message); render(); });
    if (signedIn()) return go();
    signIn().then(go, e => { if (!/Loading/.test(e.message)) toast(e.message); });
  }

  // Check the inbox and catch up the outbox. Quiet unless something needs attention.
  async function syncNow(opts = {}) {
    if (!syncReady() || !signedIn() || !navigator.onLine) return;
    if (hhReady()) await hhSync({ force: opts.force, report: opts.report && !driveReady() });
    if (!driveReady() || drive.busy) return;
    if (isViewer()) {
      drive.busy = true; renderDriveChip();
      let changed = false;
      try { changed = await refreshFromOutbox(opts.force); drive.error = ''; }
      catch (e) { drive.error = 'Loading from Drive: ' + e.message; }
      finally { drive.busy = false; }
      renderDriveChip();
      if (opts.report) toast(drive.error || (changed ? "Updated with the phone's latest data" : 'Already up to date'));
      if (changed || ui.view === 'settings') { if (!ui.modal) render(); }
      return;
    }
    if (nowDocDue()) dset({ dirty: true });
    drive.busy = true; renderDriveChip();
    let added = [], updated = [], logged = [];
    try {
      await checkInbox();
      ({ names: added, notes: updated, foods: logged } = await autoApplyQuickAdds());
      drive.error = '';
    } catch (e) { drive.error = 'Checking inbox: ' + e.message; }
    finally { drive.busy = false; }
    await flushOutbox();
    renderDriveChip();
    if (added.length || updated.length || logged.length) {
      const msgs = [];
      if (logged.length) msgs.push(`Logged from Claude: ${logged.join(', ')}`);
      if (updated.length) msgs.push(updated.length === 1 ? `Updated from Claude: ${updated[0]}` : `${updated.length} updates from Claude applied: ${updated.join('; ')}`);
      if (added.length) msgs.push(`Added to shopping list: ${added.join(', ')}`);
      toast(msgs.join(' · '), 7000);
      if (!ui.modal) render();
    }
    if (opts.openInbox && drive.pending.length) openModal({ type: 'inbox' });
    else if (opts.report) toast(drive.error || (drive.pending.length ? `${drive.pending.length} file${drive.pending.length > 1 ? 's' : ''} in the inbox` : 'Drive is up to date'));
    if (ui.view === 'settings' && !ui.modal) render();
  }
  // Tapping the chip (or a Settings button): sign in if needed, then sync.
  function driveTap(opts) {
    const go = () => syncNow(opts);
    if (signedIn()) return go();
    signIn().then(go, e => { drive.error = e.message; renderDriveChip(); if (!/Loading/.test(e.message)) toast(e.message); });
  }

  function renderDriveChip() {
    const el = $('#drive-chip');
    if (!el) return;
    if (!syncReady()) { el.hidden = true; return; }
    el.hidden = false;
    const d = dget(), n = drive.pending.length;
    let text, cls = '';
    if (!driveReady()) {   // sharing only (no Claude mailbox on this phone)
      if (hh.busy) text = 'Syncing…';
      else if (!signedIn()) { text = 'Shared: sign in'; cls = 'warn'; }
      else if (hh.error) { text = 'Shared ⚠'; cls = 'warn'; }
      else text = d.hhDirty ? 'Shared •' : 'Shared ✓';
      el.textContent = text; el.className = 'drive-chip ' + cls;
      el.title = hh.error || (d.hhDirty ? 'Changes waiting to share' : 'In step with the shared folder');
      return;
    }
    if (isViewer()) {
      const at = d.viewExportedAt ? new Date(d.viewExportedAt) : null;
      const stamp = !at ? 'not loaded' : ymd(at) === todayStr()
        ? at.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : fmtDate(ymd(at));
      if (drive.busy) text = 'Updating…';
      else if (!signedIn()) { text = 'Drive: sign in'; cls = 'warn'; }
      else if (drive.error) { text = 'Drive ⚠'; cls = 'warn'; }
      else text = `View · ${stamp}`;
      el.textContent = text; el.className = 'drive-chip ' + cls;
      el.title = drive.error || "View-only: showing the phone's data. Tap to refresh.";
      return;
    }
    if (drive.busy) text = 'Syncing…';
    else if (!signedIn()) { text = 'Drive: sign in'; cls = 'warn'; }
    else if (n) { text = `Inbox ${n}`; cls = 'alert'; }
    else if (drive.error || hh.error) { text = 'Drive ⚠'; cls = 'warn'; }
    else text = d.dirty || d.hhDirty ? 'Drive •' : 'Drive ✓';
    el.textContent = text; el.className = 'drive-chip ' + cls;
    el.title = drive.error || hh.error || (d.dirty || d.hhDirty ? 'Changes waiting to save to Drive' : 'Drive up to date');
  }

  // ---------- rendering helpers ----------
  const field = (label, inner) => `<label class="field"><span>${label}</span>${inner}</label>`;
  function lactoseBadge(r) {
    if (!r || r.lactose === 'none') return '';
    return `<span class="badge ${r.lactose}">${r.lactose === 'contains' ? '⚠ ' : ''}${LACTOSE[r.lactose]}</span>`;
  }
  const trainingChip = (t, action, extra = '') =>
    `<${action ? 'button' : 'span'} class="training ${t}" ${action ? `data-action="${action}" ${extra}` : ''}>${TRAINING[t] || t}</${action ? 'button' : 'span'}>`;
  // Recipe picker: a search box over a tap list, with the recipes you actually eat at the top.
  function usualRecipes(slot) {
    const since = addDays(ui.today, -42), score = new Map();
    for (const l of S.mealLogs) {
      if (!l.recipeId || l.date < since) continue;
      score.set(l.recipeId, (score.get(l.recipeId) || 0) + (l.slot === slot ? 2 : 1));
    }
    return [...score].sort((a, b) => b[1] - a[1]).map(([id]) => byId('recipes', id)).filter(Boolean).slice(0, 6);
  }
  function pickRows(m) {
    const q = (m.q || '').trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
    const row = r => `<button type="button" class="pick-row" data-action="pick-recipe" data-id="${r.id}">
      <span class="grow">${esc(r.name)}${r.lactose === 'contains' ? ' ⚠' : ''}</span>
      <span class="muted">${proteinPer(r) != null ? gram(proteinPer(r)) : ''}</span></button>`;
    if (words.length) {
      const hits = sortByName(S.recipes).filter(r => {
        const hay = `${r.name} ${(r.tags || []).join(' ')}`.toLowerCase();
        return words.every(w => hay.includes(w));
      });
      return hits.length ? hits.map(row).join('') : `<p class="muted">Nothing matches "${esc(m.q)}".</p>`;
    }
    const usual = m.slot ? usualRecipes(m.slot) : [];
    return (usual.length ? `<div class="pick-head">Usual</div>${usual.map(row).join('')}<div class="pick-head">All</div>` : '')
      + sortByName(S.recipes).map(row).join('');
  }
  function recipePicker(m) {
    const r = m.recipeId && byId('recipes', m.recipeId);
    const inner = r
      ? `<div class="picked"><span class="grow">${esc(r.name)}</span><button type="button" class="btn small" data-action="pick-recipe" data-id="">Change</button></div>`
      : `<input type="search" id="pick-q" placeholder="Search, e.g. shake, eggs, Costco" value="${esc(m.q || '')}">
        <div id="pick-list" class="pick-list">${pickRows(m)}</div>`;
    return `<div class="field"><span>Recipe</span>${inner}</div>`;
  }
  // The recipe sheet's protein worked out from the ingredients typed so far.
  function draftCalc(d) {
    const ings = (d.ingredients || []).map(x => { const ing = x.name && ingByName(x.name); return ing ? { ingredientId: ing.id, qty: x.qty, unit: x.unit || ing.defaultUnit } : null; }).filter(Boolean);
    return recipeCalc(ings, d.servings);
  }
  function draftCalcText(d) {
    const c = draftCalc(d);
    if (c.g == null) return 'Blank adds it up from the ingredients, once they have protein set.';
    return `From the ingredients: ${c.g} g${c.missing.length ? ` (not counting ${c.missing.join(', ')})` : ''}. Blank uses that.`;
  }
  // Ingredient picker (eating something as it is): search by any words of the name, store or flavours; the ones
  // eaten lately on top.
  const ingProteinShort = i => (hasNum(i.proteinEach) && counted(i) ? `${round(Number(i.proteinEach))} g each`
    : hasNum(i.proteinPer100g) && !counted(i) ? `${round(Number(i.proteinPer100g))} g/100 ${norm(1, i.defaultUnit).unit}` : '');
  function ingRows(m) {
    const words = String(m.iq || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const row = i => `<button type="button" class="pick-row" data-action="pick-ing" data-id="${i.id}">
      <span class="grow">${esc(i.name)}</span><span class="muted">${esc(ingProteinShort(i))}</span></button>`;
    if (words.length) {
      const hits = sortByName(S.ingredients).filter(i => words.every(w => `${i.name} ${i.store || ''} ${flavoursOf(i).join(' ')}`.toLowerCase().includes(w)));
      return hits.length ? hits.map(row).join('') : `<p class="muted">Nothing matches "${esc(m.iq)}".</p>`;
    }
    const since = addDays(ui.today, -42), seen = new Map();
    S.mealLogs.filter(l => l.ingredientId && l.date >= since).forEach(l => seen.set(l.ingredientId, (seen.get(l.ingredientId) || 0) + 1));
    const usual = [...seen].sort((a, b) => b[1] - a[1]).map(([id]) => byId('ingredients', id)).filter(Boolean).slice(0, 6);
    return (usual.length ? `<div class="pick-head">Usual</div>${usual.map(row).join('')}<div class="pick-head">All</div>` : '')
      + sortByName(S.ingredients).map(row).join('');
  }
  // The ingredient, then how much (and its protein, once, if it isn't set yet).
  function ingredientFields(m) {
    const ing = m.ingredientId && byId('ingredients', m.ingredientId);
    if (!ing) {
      return `<div class="field"><span>Ingredient</span><input type="search" id="ing-q" placeholder="Search, e.g. banana, yoghurt" value="${esc(m.iq || '')}">
        <div id="ing-list" class="pick-list">${ingRows(m)}</div></div>`;
    }
    return `<div class="field"><span>Ingredient</span><div class="picked"><span class="grow">${esc(ing.name)}</span><button type="button" class="btn small" data-action="pick-ing" data-id="">Change</button></div></div>
      <div class="row">${field('Amount', `<input type="number" inputmode="decimal" min="0" step="any" data-m="qty" data-type="num" value="${esc(m.qty == null ? '' : m.qty)}">`)}
        ${field('Unit', unitSelect('unit', ing, m.unit))}</div>
      ${proteinSet(ing) ? '' : `${field(proteinLabel(ing), `<input type="number" inputmode="decimal" min="0" step="any" data-m="ingP" data-type="num" value="${esc(m.ingP == null ? '' : m.ingP)}">`)}
        ${hint('Saved to the ingredient for next time.')}`}`;
  }
  // Units that work for an ingredient: the ones its recipes, pack and usual unit use (with g/kg or ml/L both offered
  // for weighed or measured things). A new item gets a standard list. A unit already set that doesn't match is kept,
  // labelled, so it can be fixed rather than silently changed.
  const STANDARD_UNITS = ['g', 'kg', 'ml', 'L', 'each', 'tin', 'pack', 'bunch', 'loaf', 'bottle', 'tub', 'bag'];
  function unitChoices(ing) {
    if (!ing) return [...STANDARD_UNITS];
    const used = new Set([ing.defaultUnit, ing.packUnit].filter(Boolean));
    S.recipes.forEach(r => r.ingredients.forEach(x => { if (x.ingredientId === ing.id && x.unit) used.add(x.unit); }));
    if (!used.size) return [...STANDARD_UNITS];
    const bases = new Set([...used].map(u => norm(1, u).unit));
    if (bases.has('g')) { used.add('g'); used.add('kg'); }
    if (bases.has('ml')) { used.add('ml'); used.add('L'); }
    return [...used];
  }
  function unitSelect(m, ing, cur) {
    const ok = unitChoices(ing), fits = u => ok.some(x => norm(1, x).unit === norm(1, u).unit);
    const opts = cur && !ok.includes(cur) ? [...ok, cur] : ok;
    return `<select data-m="${m}">${opts.map(u => `<option value="${esc(u)}" ${u === cur ? 'selected' : ''}>${esc(u)}${fits(u) ? '' : " (doesn't match recipes)"}</option>`).join('')}</select>`;
  }
  const locationSelect = (m, cur) => `<select data-m="${m}"><option value="">—</option>${[...new Set([...settings.locations, cur].filter(Boolean))].map(l => `<option ${l === cur ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  // "Cooking uses": any amount, whole ones or halves (whole packs for weighed things).
  const wholeSelect = d => { const c = counted(d);
    return `<select data-m="draft.useWhole" data-rerender>${[['', 'Any amount'], ['whole', c ? 'Whole ones' : 'Whole packs'], ['half', c ? 'Halves' : 'Half packs']]
      .map(([v, l]) => `<option value="${v}" ${(d.useWhole || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`; };
  const storeSelect = (m, cur) => `<select data-m="${m}" data-rerender>${[...new Set([...settings.stores, cur].filter(Boolean))].map(s => `<option ${s === cur ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>`;
  // A bare number (or number + letter) reads as "Aisle 13"; named aisles show as they are.
  const aisleLabel = a => (/^\d+[a-z]?$/i.test(String(a || '').trim()) ? `Aisle ${String(a).trim()}` : a);
  // Suggestions under name and aisle fields, drawn by the app. (Not <datalist>: Android Chrome leaves its popup
  // floating on screen when the sheet redraws or closes under it.) Tapping one fills the field as if typed.
  const SUGGEST = {
    ing: () => sortByName(S.ingredients).map(i => i.name),
    aisle: () => [...new Set(S.ingredients.flatMap(i => [i.aisle, ...Object.values(i.aisles || {})]).filter(Boolean))].sort(),
    flavour: () => {
      const m = ui.modal, d = (m && m.draft) || {};
      return flavoursOf(byId('ingredients', d.ingredientId) || ingByName(d.name || d.text || ''));
    },
  };
  function showSuggest(input) {
    const next = input.nextElementSibling;
    if (next && next.classList.contains('suggest')) next.remove();
    const q = input.value.trim().toLowerCase(), list = SUGGEST[input.dataset.suggest];
    if ((!q && input.dataset.suggest !== 'flavour') || !list) return;
    const words = q.split(/\s+/).filter(Boolean);
    const hits = list().filter(n => words.every(w => n.toLowerCase().includes(w)) && n.toLowerCase() !== q)
      .sort((a, b) => b.toLowerCase().startsWith(q) - a.toLowerCase().startsWith(q)).slice(0, 6);
    if (hits.length) input.insertAdjacentHTML('afterend', `<div class="suggest">${hits.map(n => `<button type="button" data-action="suggest-pick" data-v="${esc(n)}">${esc(n)}</button>`).join('')}</div>`);
  }

  function render() {
    document.body.classList.toggle('viewer', isViewer());
    document.body.dataset.view = ui.view;
    document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.view === ui.view));
    const main = $('#app');
    const views = { today: renderToday, week: renderWeek, shop: renderShop, pantry: renderPantry, recipes: renderRecipes, ingredients: renderIngredients, settings: renderSettings };
    main.innerHTML = (views[ui.view] || renderToday)();
    renderModal();
  }

  // ---------- Today ----------
  function renderToday() {
    const date = ui.date, isToday = date === ui.today;
    const { plan, i } = locateDay(date), day = plan.days[i];
    const logs = logsFor(date), got = proteinOn(date), target = proteinTarget();
    // Each meal's protein: what's been logged in it plus what's still to eat. Their sum is the day's plan.
    const extrasFor = k => logs.filter(l => l.extra && (l.slot === k || (k === 'snack' && !SLOTS.includes(l.slot))));
    const slotInfo = {};
    let planned = 0, unknown = false;
    for (const k of SLOTS) {
      const items = itemsOf(day, k).map(x => ({ x, r: resolveItem(plan, i, k, x) }));
      const slotLogs = logs.filter(l => l.slot === k && !l.extra), extras = extrasFor(k);
      const logOf = x => slotLogs.find(l => l.item === x.id);
      const toEat = items.filter(({ x }) => !logOf(x));
      const total = toEat.reduce((t, { r }) => t + (r.protein || 0), 0) + [...slotLogs, ...extras].reduce((t, l) => t + (Number(l.proteinG) || 0), 0);
      if (toEat.some(({ r }) => r.protein == null)) unknown = true;
      slotInfo[k] = { items, slotLogs, extras, logOf, total };
      planned += total;
    }
    // Eaten fills the bar, the rest of the plan shows paler behind it, and a mark shows the target.
    const scale = Math.max(target || 0, planned, got) || 1, pc = n => Math.min(100, n / scale * 100).toFixed(1);
    const plannedTxt = planned || unknown ? ` · ${Math.round(planned)}${unknown ? '+' : ''} g planned` : '';

    let html = `<div class="day">
      <button class="nav" data-action="day" data-d="-1" aria-label="Previous day">‹</button>
      <div class="day-title"><div class="day-name">${isToday ? 'Today' : dowOf(date)}</div>
        <div class="day-sub">${fmtDate(date)}${!isToday ? ` · <button class="link" data-action="day" data-d="0">back to today</button>` : ''}</div></div>
      <button class="nav" data-action="day" data-d="1" aria-label="Next day">›</button></div>
      <div class="today-head"><div class="card protein summary compact">
        <div class="card-head"><span class="slot-label">${isToday ? "Today's protein" : 'Protein'}</span>${target ? `<span class="muted protein-target">target ${target} g</span>` : ''}</div>
        <div class="protein-num"><span class="protein-eaten">${Math.round(got)}</span><small> g eaten<span class="protein-planned">${plannedTxt}</span></small></div>
        <div class="bar"><div class="bar-plan ${target && planned >= target ? 'enough' : ''}" style="width:${pc(planned)}%"></div><div class="bar-fill ${target && got >= target ? 'over' : ''}" style="width:${pc(got)}%"></div>${target ? `<div class="bar-target" style="left:${pc(target)}%"></div>` : ''}</div>
        ${target ? '' : `<button class="link" data-action="view" data-view="settings">Set bodyweight for a target</button>`}
      </div>${trainingChip(day.training)}</div>`;

    // Reminders that are due and haven't been dealt with by a notification show up top.
    const due = isToday ? remindersFor(date).filter(r => r.at <= Date.now()) : [];
    if (due.length && notifyState() !== 'granted') {
      html += `<div class="card banner"><b>Now</b><ul>${due.map(r => `<li>${esc(r.text)}</li>`).join('')}</ul></div>`;
    }

    html += '<div class="grid">';


    // Each meal is a compact card: one line per item, protein on the right, one action per line.
    // Extra food shows in the meal it was added to; anything without a meal goes with snacks.
    const doneRow = (l, sub) => {
      const lr = l.recipeId && byId('recipes', l.recipeId), rec = usedRecord(l);
      const fl = rec ? [...new Set((rec.pantryUsed || []).map(u => u.ingredientId))].map(id => byId('ingredients', id)).filter(i => i && flavoursOf(i).length) : [];
      const flHtml = fl.map(i => { const cur = flavourTaken(rec, i.id), opts = [...new Set([...flavoursOf(i), cur].filter(Boolean))];
        return `<label class="flavour-pick">${esc(i.name)}: ${isViewer() ? esc(cur || 'flavour not set') : `<select data-flavour-log="${l.id}" data-ing="${esc(i.id)}">${cur ? '' : '<option value="" selected>not set</option>'}${opts.map(o => `<option ${o === cur ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`}</label>`; }).join('');
      if (flHtml) sub = [sub, flHtml].filter(Boolean).join(' ');
      const name = l.skipped ? 'Skipped' : esc(logLabel(l));
      const nameHtml = lr ? `<button class="item-name link-plain" data-action="show-recipe" data-id="${lr.id}">${name}</button>` : `<span class="item-name">${name}</span>`;
      return `<div class="item done ${l.skipped ? 'skipped' : ''}"><span class="item-mark">${l.skipped ? '–' : l.planned || l.extra ? '✓' : '↺'}</span>
        <div class="item-main">${nameHtml}${sub ? `<div class="item-sub">${sub}</div>` : ''}</div>
        <span class="item-g">${gram(l.proteinG)}</span>
        <button class="btn small ghost edit-only item-act" data-action="undo-log" data-id="${l.id}">Undo</button></div>`;
    };
    const alloc = weekAlloc(mondayOf(date));
    for (const k of SLOTS) {
      const { items, slotLogs, extras, logOf, total } = slotInfo[k];
      if (!items.length && !slotLogs.length && !extras.length) {
        html += `<div class="card meal empty-meal"><div class="card-head"><span class="slot-label">${SLOT_LABEL[k]}</span>
          <span class="head-right"><span class="muted">nothing planned</span>
          <button class="btn small ghost edit-only add-to" data-action="add-to" data-slot="${k}" aria-label="Add food to ${SLOT_LABEL[k].toLowerCase()}">+</button></span></div></div>`;
        continue;
      }
      // Each planned item is its own line: ticked (eaten, swapped or skipped) or still to eat.
      html += `<div class="card meal"><div class="card-head"><span class="slot-label">${SLOT_LABEL[k]}</span>
        <span class="head-right"><span class="muted">${gram(total)}</span>
        <button class="btn small ghost edit-only add-to" data-action="add-to" data-slot="${k}" aria-label="Add food to ${SLOT_LABEL[k].toLowerCase()}">+</button></span></div>`;
      for (const { x: sl, r } of items) {
        const l = logOf(sl);
        if (l) { html += doneRow(l, !l.planned ? `instead of <s>${esc(r.label)}</s>` : ''); continue; }
        // "Cooked & eaten" only when cooking leaves portions to put away; a single serve just says Eaten.
        const ik = itemKey(date, k, sl.id), cookAmt = r.kind === 'recipe' && !sl.cooked ? (alloc.slotCook[ik] || 0) : 0, from = alloc.slotFrom[ik];
        const toCook = cookAmt > 0, batchCook = toCook && cookAmt > r.servings;
        const where = r.recipe && !toCook ? portionsWhere(r.recipe.id) : '';
        let larderNote = where ? `${sl.cooked ? 'cooked · ' : ''}${where}` : (sl.cooked ? 'cooked' : ''), none = false;
        if (r.kind === 'leftover' && !where) {
          // Not cooked yet (later this week) is fine; cooked, skipped or already eaten means there's none to eat.
          const sd = plan.days[r.src.day], src = findItem(sd, r.src.slot, r.src.item);
          const waiting = src && !src.cooked && sd.date >= ui.today && !S.mealLogs.some(l => l.date === sd.date && l.slot === r.src.slot && l.item === src.id);
          larderNote = waiting ? 'from the larder once cooked' : 'none in the larder';
          none = !waiting;
        }
        // Eaten from an earlier cook (cook once, eat twice) that hasn't happened yet.
        else if (r.kind === 'recipe' && !toCook && !where && !sl.cooked && from) larderNote = `leftovers from ${mealAt(from)} once cooked`;
        const sub = [r.kind === 'leftover' ? '' : r.sub, cookNote(r, cookAmt, alloc.slotFor[ik]), larderNote].filter(Boolean).join(' · ');
        // The recipe opens with each ingredient for 1 serve and, when cooking, for the whole cook.
        const nameHtml = r.recipe
          ? `<button class="item-name link-plain" data-action="show-recipe" data-id="${r.recipe.id}" ${toCook ? `data-cook="${cookAmt}" data-why="${esc(cookWhy(r, cookAmt, alloc.slotFor[ik]))}"` : ''}>${esc(r.label)}</button>`
          : `<span class="item-name">${esc(r.label)}</span>`;
        html += `<div class="item"><span class="item-mark"></span>
          <div class="item-main">${nameHtml} ${r.recipe ? lactoseBadge(r.recipe) : ''}${sub ? `<div class="item-sub${none ? ' warn-text' : ''}">${esc(sub)}</div>` : ''}</div>
          <span class="item-g">${gram(r.protein)}</span>
          <span class="split edit-only item-act"><button class="btn small primary" data-action="eat" data-slot="${k}" data-item="${sl.id}" data-hold="meal-menu">${batchCook ? 'Cooked &amp; eaten' : 'Eaten'}</button><button class="btn small primary more" data-action="meal-menu" data-slot="${k}" data-item="${sl.id}" aria-label="More options">⋯</button></span></div>`;
      }
      html += slotLogs.filter(l => !items.some(({ x }) => x.id === l.item)).map(l => doneRow(l, '')).join('');
      html += extras.map(l => doneRow(l, '')).join('');
      html += `</div>`;
    }
    const empty = SLOTS.every(k => !itemsOf(day, k).length);
    if (empty && !S.recipes.length) html += `<div class="card empty"><p>No recipes yet.</p>
      <p class="muted">Connect Google Drive in Settings to load your recipes and plans, import a file, or add recipes yourself.</p>
      <div class="row"><button class="btn" data-action="view" data-view="settings">Settings</button><button class="btn" data-action="view" data-view="recipes">Recipes</button></div></div>`;
    else if (empty) html += `<div class="card empty"><p>Nothing planned for ${isToday ? 'today' : 'this day'}.</p>
      <button class="btn" data-action="goto-week">Plan the week</button></div>`;

    const prep = remindersFor(date);
    const old = isToday ? S.pantryItems.filter(x => isPortion(x) && Number(x.qty) > 0 && useByDue(x)) : [];
    if (prep.length || old.length) {
      const hm = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
      const recipeName = id => (byId('recipes', id) || {}).name || 'Meal';
      html += `<div class="card prep"><span class="slot-label">${isToday ? "Today's prep" : 'Prep'}</span>
        <ul class="ing-list">${prep.map(t => `<li><b>${hm(t.at)}</b> ${esc(t.text)}${t.move ? ` <button class="btn small edit-only" data-action="move-portions" data-recipe="${t.move.recipeId}" data-n="${t.move.n}">Move to fridge</button>` : ''}${t.thaw ? ` <button class="btn small edit-only" data-action="thaw-stock" data-ing="${esc(t.thaw.ingredientId)}" data-qty="${t.thaw.qty}" data-unit="${esc(t.thaw.unit)}">Move to fridge</button>` : ''}</li>`).join('')}
        ${old.map(x => `<li class="warn-text">${esc(recipeName(x.recipeId))} ×${x.qty} in the ${esc(x.location)} since ${fmtDate(x.cookedOn)}: eat or freeze
          <button class="btn small edit-only" data-action="freeze-portion" data-id="${x.id}">Freeze</button></li>`).join('')}</ul></div>`;
    }
    html += '</div>';
    return html;
  }
  function usedRecord(l) {
    if (l.pantryUsed) return l;
    if (!l.cookedSlot) return null;
    const { plan, i } = locateDay(l.date), sl = i >= 0 && findItem(plan.days[i], l.slot, l.item);
    return sl && sl.cooked && sl.cooked.pantryUsed ? sl.cooked : null;
  }
  function logLabel(l) {
    if (l.ingredientId) { const ing = byId('ingredients', l.ingredientId); return `${ing ? ing.name : 'Ingredient'} ${amtText(l.qty, l.unit)}`; }
    const r = l.recipeId && byId('recipes', l.recipeId);
    const name = r ? r.name : l.text || 'Food';
    return l.servings && l.servings !== 1 ? `${name} ×${l.servings}` : name;
  }

  // ---------- Week ----------
  function renderWeek() {
    const plan = viewPlan(ui.week), isCurrent = ui.week === mondayOf(ui.today);
    let html = `<div class="day">
      <button class="nav" data-action="week" data-d="-7" aria-label="Previous week">‹</button>
      <div class="day-title"><div class="day-name">Week of ${fmtDate(ui.week)}</div>
        <div class="day-sub">${isCurrent ? 'This week' : `<button class="link" data-action="week" data-d="0">this week</button>`}</div></div>
      <button class="nav" data-action="week" data-d="7" aria-label="Next week">›</button></div>
      <div class="row wrap edit-only">
        <button class="btn" data-action="copy-last">Copy last week</button>
        <button class="btn" data-action="use-template">Use template</button>
        <button class="btn" data-action="save-template">Save as template</button>
        <button class="btn primary" data-action="generate">Generate list</button>
      </div>`;
    if (planIsEmpty(plan)) html += `<p class="muted center">Empty week. Copy last week or start from a template, then tap any slot to change it.</p>`;
    html += '<div class="grid">';
    const alloc = weekAlloc(ui.week);
    plan.days.forEach((d, i) => {
      const p = plannedProtein(plan, i);
      html += `<div class="card"><div class="card-head"><h3>${fmtDate(d.date)}${d.date === ui.today ? ' <span class="today-dot">today</span>' : ''}</h3>
        ${trainingChip(d.training, 'cycle-training', `data-day="${i}"`)}</div>`;
      for (const k of SLOTS) {
        const items = itemsOf(d, k);
        if (!items.length) {
          html += `<button class="slot-row" data-action="edit-slot" data-day="${i}" data-slot="${k}">
            <span class="slot-label">${SLOT_LABEL[k]}</span><span class="val"><span class="empty">+ add</span></span></button>`;
          continue;
        }
        // One line per item (tap to change it), and + to add another item to the meal.
        html += `<div class="slot-row multi"><span class="slot-label">${SLOT_LABEL[k]}</span><span class="val">`;
        for (const sl of items) {
          const r = resolveItem(plan, i, k, sl);
          let sub = r.sub;
          if (r.kind === 'recipe' && d.date) {
            const ik = itemKey(d.date, k, sl.id), m = alloc.byRecipe.get(r.recipe.id), amt = alloc.slotCook[ik];
            if (sl.cooked) sub = [r.servings !== 1 ? `${r.servings} servings` : '', `cooked ${sl.cooked.made}`].filter(Boolean).join(' · ');
            else if (amt === 0 && alloc.slotFrom[ik]) sub = `leftovers from ${mealAt(alloc.slotFrom[ik])}`;
            else if (m && amt === 0 && m.covered > 0) sub = 'from the larder';
            else if (m && amt > 0 && alloc.slotHave[ik] > 0)
              sub = `larder covers ${alloc.slotHave[ik]} · cooking ${amt}${m.spare > 0 ? ` leaves ${m.spare} spare` : ''}`;
            else if (amt > r.servings) sub = [r.sub, cookNote(r, amt, alloc.slotFor[ik])].filter(Boolean).join(' · ');
          }
          html += `<button class="slot-item" data-action="edit-slot" data-day="${i}" data-slot="${k}" data-item="${sl.id}">
            ${r.kind === 'leftover' ? `<span class="leftover">${esc(r.label)}</span>` : esc(r.label)} ${lactoseBadge(r.recipe)}
            ${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</button>`;
        }
        html += `</span><button class="btn small ghost edit-only add-to" data-action="edit-slot" data-day="${i}" data-slot="${k}" aria-label="Add another item to ${WEEKDAY[i]} ${k}">+</button></div>`;
      }
      // What gets cooked this day (not shakes, rice-cooker or quick things, or heating a ready-meal), so cooking can be
      // spread across the week: two or more cooks on one day are flagged.
      const cooks = d.date ? SLOTS.flatMap(k => itemsOf(d, k).map(sl => ({ sl, r: resolveItem(plan, i, k, sl), amt: alloc.slotCook[itemKey(d.date, k, sl.id)] || 0 })))
        .filter(({ sl, r, amt }) => r.kind === 'recipe' && (amt > 0 || sl.cooked) && !r.recipe.isShake
          && !r.recipe.tags.some(t => ['quick', 'rice cooker', 'Costco ready-meal'].includes(t))) : [];
      if (cooks.length) html += `<div class="sub cook-line${cooks.length > 1 ? ' warn-text' : ''}">🍳 ${cooks.map(({ sl, r, amt }) => esc(r.label) + ` ×${sl.cooked ? sl.cooked.made : amt}`).join(', ')}${cooks.length > 1 ? ` · ${cooks.length} cooks this day` : ''}</div>`;
      if (p.total || p.unknown) html += `<div class="sub" style="text-align:right">Planned protein ${Math.round(p.total)} g${p.unknown ? ' + some not set' : ''}</div>`;
      html += `</div>`;
    });
    html += '</div>';
    return html;
  }

  // ---------- Shop ----------
  // A line: what to buy (whole packs when known), with the plan's need and the larder's share underneath.
  function shopQty(it) {
    const b = Number(it.boughtQty) > 0 && it.boughtUnit ? ` · bought ${esc(fmtQty(Number(it.boughtQty), it.boughtUnit))}` : '';
    if (it.packs > 0 && it.buyUnit) return `${it.packs} × ${esc(fmtQty(round(it.buyQty / it.packs, 3), it.buyUnit))}${b}`;
    return `${esc(fmtQty(it.qty, it.unit))}${b}`;
  }
  function shopNeed(it) {
    if (it.manual) return '';
    if (it.runOut) return '<span class="si-need">run out</span>';
    const larder = Number(it.larderQty) > 0, gross = Number(it.needGross) > 0 ? it.needGross : it.qty;
    const ing = Number(it.keepShort) > 0 && byId('ingredients', it.ingredientId), keep = ing && keepOf(ing) ? esc(keepLabel(ing)) : '';
    if (!larder && !(it.packs > 0) && !keep) return '';
    if (keep && !(Number(it.needGross) > 0)) return `<span class="si-need">${keep} · ${esc(fmtQty(larderQty(it.ingredientId, it.unit), it.unit))} in larder</span>`;
    return `<span class="si-need">need ${esc(fmtQty(gross, it.unit))}${larder ? ` · ${esc(fmtQty(it.larderQty, it.unit))} in larder` : ''}${keep ? ` · ${keep}` : ''}</span>`;
  }
  function renderShop() {
    const week = ui.shopWeek, items = listFor(week);
    let html = `<div class="day">
      <button class="nav" data-action="shop-week" data-d="-7" aria-label="Previous week">‹</button>
      <div class="day-title"><div class="day-name">Shopping</div><div class="day-sub">Week of ${fmtDate(week)}${week > mondayOf(ui.today) ? ` · covers now to ${fmtDate(addDays(week, 6))}` : ''}</div></div>
      <button class="nav" data-action="shop-week" data-d="7" aria-label="Next week">›</button></div>`;
    const priced = items.filter(i => i.price != null && i.price !== '');
    const total = priced.reduce((t, i) => t + Number(i.price), 0);
    const ticked = priced.filter(i => i.checked).reduce((t, i) => t + Number(i.price), 0);
    const local = priced.filter(i => itemInfo(i).isLocal).reduce((t, i) => t + Number(i.price), 0);
    const left = items.filter(i => !i.checked).length;
    if (items.length) {
      html += `<div class="card"><div class="totals"><span>${left ? `<b>${left}</b> to get` : '<b>All done</b>'} <span class="muted">of ${items.length}</span></span>
        ${priced.length ? `<span><b>${money(total)}</b> <span class="muted">est.</span></span>` : ''}</div>
        ${priced.length ? `<div class="sub">${money(ticked)} in the trolley · ${money(local)} local (${total ? Math.round(local / total * 100) : 0}%)</div>` : ''}
        <div class="row" style="margin-top:8px"><button class="btn small ${ui.hideTicked ? 'primary' : ''}" data-action="hide-ticked">${ui.hideTicked ? 'Show' : 'Hide'} ticked items</button>
        ${shopStoresIn(items).length > 1 ? `<button class="btn small" data-action="shop-fold-all">${shopStoresIn(items).some(st => !shopClosed().includes(st)) ? 'Collapse' : 'Expand'} all stores</button>` : ''}</div></div>`;
    }
    html += `<div class="row edit-only"><button class="btn" data-action="regenerate">${items.length ? 'Regenerate' : 'Generate from plan'}</button>
      <button class="btn" data-action="add-item">+ Add item</button></div>
      <label class="toggle edit-only"><input type="checkbox" data-run-out ${settings.buyRunOut ? 'checked' : ''}> Include run out items</label>`;
    if (!items.length) return html + `<div class="card empty"><p>No list for this week yet.</p><p class="muted">Plan the week, then tap Generate.</p></div>`;

    html += '<div class="grid stores">';
    const closed = shopClosed();
    for (const store of storeOrder()) {
      const inStore = items.filter(i => shopBucket(i) === store);
      if (!inStore.length) continue;
      const shown = inStore.filter(i => !(ui.hideTicked && i.checked));
      const storeTotal = inStore.filter(i => i.price != null && i.price !== '').reduce((t, i) => t + Number(i.price), 0);
      const got = inStore.filter(i => i.checked).length;
      // Each store folds; the fold is remembered per store on this device (new stores start open).
      html += `<details class="shop-store ${got === inStore.length ? 'done' : ''}" data-store="${esc(store)}" ${closed.includes(store) ? '' : 'open'}>
        <summary class="store-head"><h2>${esc(store)}</h2><span class="muted">${got === inStore.length ? '✓ ' : ''}${got} of ${inStore.length} in trolley${storeTotal ? ` · <b class="store-total">${money(storeTotal)}</b>` : ''}</span></summary>`;
      // A store with branches: which one you're in decides the aisles (one choice per store, kept with the data).
      const branches = branchesOf(store), here = branchAt(store);
      if (branches) {
        html += isViewer() ? `<div class="branch-pick muted">Shopping at ${esc(here)}</div>`
          : `<label class="branch-pick"><span class="muted">Shopping at</span> <select data-shop-at="${esc(store)}">${branches.map(b => `<option ${b === here ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select></label>`;
      }
      // Aisles in order (with Other, items with no aisle), then the ones not mapped at this branch yet, last.
      const UNMAPPED = '\u0001', key = i => { const x = itemInfo(i); return x.aisle || (x.aisleHint ? UNMAPPED : ''); };
      const aisles = [...new Set(shown.map(key))].sort((a, b) => (a === UNMAPPED) - (b === UNMAPPED) || (a || '~').localeCompare(b || '~', undefined, { numeric: true }));
      for (const a of aisles) {
        const rows = shown.filter(i => key(i) === a)
          .sort((x, y) => (x.checked - y.checked) || itemInfo(x).name.localeCompare(itemInfo(y).name));
        html += `<div class="aisle">${esc(a === UNMAPPED ? `Not mapped at ${here} yet` : a ? aisleLabel(a) : 'Other')}</div>` + rows.map(it => {
          const x = itemInfo(it);
          return `<div class="shop-row"><button class="shop-item ${it.checked ? 'checked' : ''}" data-action="tick" data-id="${it.id}">
            <span class="tick">${it.checked ? '✓' : ''}</span>
            <span class="si-main"><span class="si-name">${esc(x.name)}</span>
              <span class="si-qty">${shopQty(it)}${(u => (u && !(u.unit === 'each' && Number(it.price) === u.per) ? ` · <span class="si-unit">${esc(unitPriceText(u))}</span>` : ''))(lineUnitPrice(it))}${x.isLocal ? ' · <span class="badge local">local</span>' : ''}${it.carried ? ' · carried over' : ''}${boughtFlavour(it) ? ` · ${esc(boughtFlavour(it))}` : ''}${x.aisleHint ? ` · <span class="si-hint">${esc(x.aisleHint)}</span>` : ''}</span>
              ${shopNeed(it)}</span>
            ${it.price != null && it.price !== '' ? `<span class="si-price">${money(it.price)}</span>` : ''}</button>
            <button class="si-more edit-only" data-action="edit-item" data-id="${it.id}" aria-label="Edit ${esc(x.name)}">⋯</button></div>`;
        }).join('');
      }
      html += '</details>';
    }
    return html + '</div>';
  }
  // Which stores on the shopping list are folded shut, kept on this device only.
  function shopClosed() { try { return JSON.parse(localStorage.getItem(LS + 'shopClosed') || '[]'); } catch (e) { return []; } }
  function setShopClosed(list) { try { localStorage.setItem(LS + 'shopClosed', JSON.stringify([...new Set(list)])); } catch (e) { /* ignore */ } }
  function setShopOpen(store, isOpen) { setShopClosed(shopClosed().filter(s => s !== store).concat(isOpen ? [] : [store])); }
  function shopStoresIn(items) { return storeOrder().filter(st => items.some(i => shopBucket(i) === st)); }

  // ---------- Larder ----------
  function locOf(p) { return p.location || (byId('ingredients', p.ingredientId) || {}).location || ''; }
  function locationOrder() {
    const extra = new Set(S.pantryItems.map(locOf).filter(l => l && !settings.locations.includes(l)));
    return [...settings.locations, ...[...extra].sort(), ''];
  }
  function larderRow(p) {
    const step = norm(1, p.unit).measured ? (p.unit === 'kg' || p.unit.toLowerCase() === 'l' ? 0.5 : 100) : 1;
    const when = p.updatedAt ? fmtDate(ymd(new Date(p.updatedAt))) : '', ing = byId('ingredients', p.ingredientId);
    const min = keepOf(ing) ? `<small class="min ${keepLow(p.ingredientId) ? 'warn-text' : ''}">Min: ${esc(fmtQty(Number(ing.keepQty), ing.keepUnit))}</small>` : '';
    const fl = flavoursOf(ing).length ? `<span class="flavour">${flv(p) ? esc(flv(p)) : 'flavour not set'}</span>` : '';
    const ds = dateState(p), dflag = Number(p.qty) > 0 ? ds.level : '';
    return `<div class="pantry-row ${Number(p.qty) > 0 ? '' : 'out'}${dflag ? ' date-' + dflag : ''}" data-name="${esc((ingName(p.ingredientId) + ' ' + flv(p)).toLowerCase())}"><button class="grow larder-name" data-action="edit-pantry" data-id="${p.id}">
        ${esc(ingName(p.ingredientId))}${fl}${ds.text ? `<span class="sub dates">${esc(ds.text)}</span>` : ''}${when ? `<span class="sub">changed ${when}</span>` : ''}</button>
      <span class="stepper stacked"><button class="qty" data-action="edit-pantry" data-id="${p.id}">${esc(fmtQty(Number(p.qty) || 0, p.unit))}${min}</button>
      <button class="edit-only plus" data-action="pantry-step" data-id="${p.id}" data-d="${step}" aria-label="More">+</button>
      <button class="edit-only minus" data-action="pantry-step" data-id="${p.id}" data-d="${-step}" aria-label="Less">−</button></span></div>`;
  }
  // A prepared meal in its location: a 🍲 marks it as cooked food, with portions instead of a stepper.
  function mealRow(x) {
    const due = useByDue(x);
    return `<div class="pantry-row portion ${due ? 'due' : ''}" data-name="${esc(((byId('recipes', x.recipeId) || {}).name || 'meal').toLowerCase())}"><button class="grow larder-name" data-action="edit-portion" data-id="${x.id}">
      <span class="meal-icon" aria-hidden="true">🍲</span>${esc((byId('recipes', x.recipeId) || {}).name || 'Meal')}
      <span class="sub">${x.cookedOn ? `cooked ${fmtDate(x.cookedOn)}` : 'prepared meal'}${due ? ' · eat or freeze' : ''}</span></button>
      <span class="portion-count">${x.qty} <small>portion${x.qty === 1 ? '' : 's'}</small></span></div>`;
  }
  // The Larder screen: actions, a search box, then the locations. Typing only redraws the list below the box.
  function renderPantry() {
    return `<div id="larder" class="${ui.larderQuery.trim() ? 'searching' : ''}"><h1>Larder</h1>
      <div class="larder-actions edit-only">
        <button class="btn" data-action="add-pantry">+ Add to larder</button><button class="btn" data-action="add-portion">🍲 + Prepared meal</button>
        <button class="btn" data-action="baked">🍞 Baked sourdough</button><button class="btn" data-action="eggs">🥚 Collected eggs</button></div>
      <input type="search" id="larder-q" placeholder="Search the larder" value="${esc(ui.larderQuery)}">
      <div id="larder-body">${larderBody()}</div></div>`;
  }
  // Locations fold away (closed until opened, remembered on this device). While searching, only rows whose name
  // matches show, locations with none are hidden, and the rest open (without changing what's remembered).
  function larderBody() {
    const q = ui.larderQuery.trim().toLowerCase();
    const hit = x => !q || (x.recipeId ? (byId('recipes', x.recipeId) || {}).name || 'meal' : ingName(x.ingredientId) + ' ' + flv(x)).toLowerCase().includes(q);
    const byName = (a, b) => ingName(a.ingredientId).localeCompare(ingName(b.ingredientId)) || flv(a).localeCompare(flv(b));
    const ingRows = S.pantryItems.filter(p => !isPortion(p));
    const stocked = ingRows.filter(p => Number(p.qty) > 0), out = ingRows.filter(p => !(Number(p.qty) > 0)).sort(byName);
    const meals = S.pantryItems.filter(p => isPortion(p) && Number(p.qty) > 0);
    const mealName = x => (byId('recipes', x.recipeId) || {}).name || '';
    let html = `<div class="grid stores">`, found = 0;
    const open = larderOpen();
    // Each location lists its prepared meals first (oldest first), then ingredients A–Z.
    for (const loc of locationOrder()) {
      const here = meals.filter(x => (x.location || '') === loc)
        .sort((a, b) => String(a.cookedOn || '').localeCompare(String(b.cookedOn || '')) || mealName(a).localeCompare(mealName(b)));
      const rows = stocked.filter(p => locOf(p) === loc).sort(byName);
      if (!rows.length && !here.length) continue;
      const flags = rows.map(dateFlag), due = here.some(useByDue) || flags.some(Boolean), key = loc || '~none';
      const dueCls = flags.includes('bad') ? 'fail-text' : 'warn-text';
      if (q) {
        const mh = here.filter(hit), rh = rows.filter(hit);
        if (!mh.length && !rh.length) continue;
        found += mh.length + rh.length;
        html += `<details class="larder-loc" data-loc="${esc(key)}" data-search open>
          <summary><span class="loc-name">${esc(loc || 'No location')}</span><span class="muted">${mh.length + rh.length} of ${here.length + rows.length}</span></summary>
          <div class="larder-list">${mh.map(mealRow).join('')}${rh.map(larderRow).join('')}</div></details>`;
        continue;
      }
      html += `<details class="larder-loc" data-loc="${esc(key)}" ${open.includes(key) ? 'open' : ''}>
        <summary><span class="loc-name">${esc(loc || 'No location')}</span>
          <span class="muted">${due ? `<span class="${dueCls}" title="Something here needs eating, freezing or checking">⚠</span> ` : ''}${here.length ? `🍲${here.length} · ` : ''}${here.length + rows.length}</span></summary>
        <div class="larder-list">${here.map(mealRow).join('')}${rows.map(larderRow).join('')}</div></details>`;
    }
    html += '</div>';
    const outShown = out.filter(hit);
    if (q && !found && !outShown.length) html += `<p class="muted center">Nothing in the larder matches "${esc(ui.larderQuery.trim())}".</p>`;
    if (!q && !stocked.length && !meals.length) html += `<div class="card empty"><p>The larder's empty.</p><p class="muted">Tick items on the shopping list as you buy them, or add what you already have.</p></div>`;
    if (outShown.length) {
      html += `<details class="run-out" ${q ? 'open' : ''}><summary>Run out (${outShown.length})</summary>
        <p class="muted">Tap one to restock or remove it. Remove anything you won't buy again.</p>
        <div class="grid tight">${outShown.map(larderRow).join('')}</div></details>`;
    }
    return html;
  }
  // Which Larder locations are open, kept on this device only.
  function larderOpen() { try { return JSON.parse(localStorage.getItem(LS + 'larderOpen') || '[]'); } catch (e) { return []; } }
  function setLarderOpen(key, isOpen) {
    const list = larderOpen().filter(k => k !== key);
    if (isOpen) list.push(key);
    try { localStorage.setItem(LS + 'larderOpen', JSON.stringify(list)); } catch (e) { /* ignore */ }
  }

  // ---------- Recipes ----------
  function recipeList() {
    const q = ui.recipeQuery.trim().toLowerCase();
    const list = sortByName(S.recipes).filter(r => (!ui.recipeTag || r.tags.includes(ui.recipeTag) || (ui.recipeTag === 'lactose-free' && r.lactose === 'none'))
      && (!q || r.name.toLowerCase().includes(q) || r.ingredients.some(i => ingName(i.ingredientId).toLowerCase().includes(q))));
    if (!list.length) return `<p class="muted center">No recipes match.</p>`;
    return list.map(r => `<button class="list-row" data-action="show-recipe" data-id="${r.id}"><span class="grow">
      <span class="name">${esc(r.name)}</span> ${lactoseBadge(r)}
      <div class="sub">${proteinPer(r) != null ? `${proteinPer(r)} g protein` : 'protein not set'} · serves ${r.servings}${r.tags.length ? ' · ' + esc(r.tags.join(', ')) : ''}</div>
    </span><span class="muted">›</span></button>`).join('');
  }
  function renderRecipes() {
    return `<div class="card-head"><h1>Recipes</h1><button class="btn small" data-action="view" data-view="ingredients">Ingredients</button></div>
      <input type="search" id="recipe-q" placeholder="Search recipes or ingredients" value="${esc(ui.recipeQuery)}">
      <div class="chips">${['', ...TAGS, 'lactose-free'].map(t => `<button class="chip ${ui.recipeTag === t ? 'on' : ''}" data-action="recipe-tag" data-tag="${esc(t)}">${t || 'All'}</button>`).join('')}</div>
      <button class="btn primary wide edit-only" data-action="new-recipe">+ New recipe</button>
      <div id="recipe-list" class="grid tight">${recipeList()}</div>`;
  }
  function renderIngredients() {
    let html = `<div class="card-head"><h1>Ingredients</h1><button class="btn small" data-action="view" data-view="recipes">‹ Recipes</button></div>
      <p class="muted">Store and aisle decide where each item sits on the shopping list.</p><div class="grid stores">`;
    for (const store of storeOrder()) {
      const list = sortByName(S.ingredients.filter(i => (i.store || 'Other') === store || (store === 'Other' && !storeOrder().includes(i.store))));
      if (!list.length) continue;
      html += `<section><div class="store-head"><h2>${esc(store)}</h2></div>` + list.map(i => `<button class="list-row" data-action="edit-ingredient" data-id="${i.id}">
        <span class="grow"><span class="name">${esc(i.name)}</span> ${i.isLocal ? '<span class="badge local">local</span>' : ''}
        <div class="sub">${esc((at => (at.aisle ? aisleLabel(at.aisle) : at.hint ? `not mapped at ${branchAt(i.store)}` : 'no aisle'))(aisleAt(i, i.store)))} ·${esc(i.defaultUnit || '')}${i.lastPrice != null ? ' · ' + money(i.lastPrice) : ''}</div></span><span class="muted">›</span></button>`).join('') + '</section>';
    }
    return html + '</div>';
  }

  // ---------- Settings ----------
  function renderSettings() {
    const target = proteinTarget(), ns = notifyState();
    const nsText = { granted: 'On: reminders show while the app is open or in the background.', denied: 'Blocked in Chrome settings. Reminders show on the Today screen instead.',
      default: 'Off. Reminders show on the Today screen.', unsupported: 'Not supported here. Reminders show on the Today screen.' }[ns];
    return `<h1>Settings</h1><div class="cols">
      <div class="card edit-only"><h3>Protein</h3>
        <div class="row">${field('Bodyweight (kg)', `<input type="number" inputmode="decimal" step="0.1" data-setting="bodyweightKg" value="${esc(settings.bodyweightKg == null ? '' : settings.bodyweightKg)}">`)}
          ${field('Target (g per kg)', `<input type="number" inputmode="decimal" step="0.1" data-setting="proteinTargetGPerKg" value="${esc(settings.proteinTargetGPerKg)}">`)}</div>
        <p class="muted">${target ? `Daily target: <b>${target} g</b>` : 'Enter your bodyweight to set a daily target.'}</p></div>
      <div class="card"><h3>Reminders</h3>
        <div class="row edit-only">${field('Night-before tasks', `<input type="time" data-setting="reminderTimes.evening" value="${esc(settings.reminderTimes.evening)}">`)}
          ${field('Sunday planning', `<input type="time" data-setting="reminderTimes.batchCook" value="${esc(settings.reminderTimes.batchCook)}">`)}</div>
        <p class="muted">Notifications: ${nsText}</p>
        ${ns === 'default' ? `<button class="btn wide" data-action="enable-notify">Turn on notifications</button>` : ''}
        <button class="btn wide" data-action="ics">Add the next 7 days to my calendar</button>
        <p class="muted">Android can't wake a closed web app at a set time, so the calendar file is the reliable option: open it with Google Calendar once a week.</p></div>
      <div class="card edit-only"><h3>Stores</h3>
        ${field('One per line, in the order you shop', `<textarea rows="5" data-setting="stores">${esc(settings.stores.join('\n'))}</textarea>`)}
        ${field('Branches (optional)', `<textarea rows="2" data-setting="branches" placeholder="Supermarket: Mundaring, Kalamunda">${esc(Object.entries(settings.branches || {}).map(([s, b]) => `${s}: ${b.join(', ')}`).join('\n'))}</textarea>`)}
        <p class="muted">For a store you shop at in more than one place, one line each: the store, a colon, then its branches. Its aisles are kept per branch, and the list asks which one you're in. The first branch keeps the aisles you already have.</p></div>
      <div class="card edit-only"><h3>Larder locations</h3>
        ${field('One per line, in the order you want them shown', `<textarea rows="6" data-setting="locations">${esc(settings.locations.join('\n'))}</textarea>`)}</div>
      ${driveCard()}
      ${sharingCard()}
      <div class="card"><h3>Data</h3>
        <p class="muted">${isViewer() ? "This device shows a copy of the phone's data." : 'Everything lives on this phone. Export now and then as a backup, and before changing phones.'}</p>
        <button class="btn primary wide" data-action="export">Export (JSON + CSV)</button>
        ${canShare() ? `<button class="btn wide" data-action="share">Share export to Drive…</button>` : ''}
        <label class="btn wide edit-only">Import from JSON<input type="file" accept="application/json,.json" data-change="import" hidden></label>
        <p class="muted">Meal and Shopping Planner ${APP_VERSION} · schema ${SCHEMA_VERSION} · ${S.recipes.length} recipes · ${S.mealLogs.length} meals logged${authServer() ? ` · sign-in helper ${authKey() ? 'on (stays signed in)' : 'ready (sign in once to use it)'}` : ''}</p></div></div>`;
  }

  function driveCard() {
    if (!CLIENT_ID) return `<div class="card"><h3>Google Drive</h3><p class="muted">Drive sync isn't set up in this copy of the app.</p></div>`;
    const d = dget(), ready = driveReady(), viewer = isViewer();
    const when = iso => (iso ? `${fmtDate(ymd(new Date(iso)))} ${new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}` : 'never');
    const until = signedIn() ? new Date(drive.expires).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }) : '';
    const role = `<div class="field"><span>This device</span><div class="seg">
        <button class="${viewer ? '' : 'on'}" data-action="drive-role" data-value="main">Main phone</button>
        <button class="${viewer ? 'on' : ''}" data-action="drive-role" data-value="viewer">View-only</button></div></div>`;
    if (viewer) {
      return `<div class="card"><h3>Google Drive</h3>${role}
        <p class="muted">Shows your phone's meals, plans and shopping list from <b>latest.json</b> in the outbox. Changes are made on the phone; this device never writes to Drive.</p>
        <div class="row">${field('Outbox folder ID', `<input type="text" autocomplete="off" spellcheck="false" data-drive="outboxId" value="${esc(d.outboxId || '')}">`)}</div>
        ${ready ? `<p class="muted">${signedIn() ? `Signed in until ${until}.` : 'Not signed in.'} Showing the phone's data from ${when(d.viewExportedAt)} · checked ${when(d.lastCheck)}</p>
          ${drive.error ? `<p class="warn-text">${esc(drive.error)}</p>` : ''}
          <div class="row wrap"><button class="btn primary" data-action="drive-sync">${signedIn() ? 'Refresh now' : 'Sign in and refresh'}</button>
            ${signedIn() ? `<button class="btn ghost" data-action="drive-signout">Sign out</button>` : ''}</div>`
          : `<button class="btn primary wide" data-action="drive-find">Find my folders in Drive</button><p class="muted">Signs in to Google and looks for <b>meal-planner-data</b>. Or paste the outbox folder ID (or the folder's Drive link) above.</p>`}
      </div>`;
    }
    return `<div class="card"><h3>Google Drive</h3>${role}
      <p class="muted">Claude puts changes in the inbox folder; the app keeps <b>latest.json</b> in the outbox up to date. Only this phone and your Google account can see either.</p>
      <div class="row">${field('Inbox folder ID', `<input type="text" autocomplete="off" spellcheck="false" data-drive="inboxId" value="${esc(d.inboxId || '')}">`)}</div>
      <div class="row">${field('Outbox folder ID', `<input type="text" autocomplete="off" spellcheck="false" data-drive="outboxId" value="${esc(d.outboxId || '')}">`)}</div>
      ${ready ? `<p class="muted">${signedIn() ? `Signed in until ${until}.` : 'Not signed in.'} Inbox checked ${when(d.lastCheck)} · outbox saved ${when(d.lastWrite)}${d.dirty ? ' · <b>changes waiting</b>' : ''}</p>
        ${drive.error ? `<p class="warn-text">${esc(drive.error)}</p>` : ''}
        <div class="row wrap"><button class="btn primary" data-action="drive-test">${signedIn() ? 'Test connection' : 'Sign in and test'}</button>
          <button class="btn" data-action="drive-sync">Check inbox</button>
          ${signedIn() ? `<button class="btn" data-action="drive-write">Save outbox now</button><button class="btn ghost" data-action="drive-signout">Sign out</button>` : ''}</div>`
        : `<button class="btn primary wide" data-action="drive-find">Find my folders in Drive</button><p class="muted">Signs in to Google and looks for <b>meal-planner-data</b>. Or paste both folder IDs (or the folders' Drive links) above.</p>`}
    </div>`;
  }

  // Sharing with someone: two phones, one plan (see Household above).
  function sharingCard() {
    if (!CLIENT_ID || isViewer()) return '';
    const d = dget(), when = iso => (iso ? `${fmtDate(ymd(new Date(iso)))} ${new Date(iso).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' })}` : 'never');
    const name = field('Your name', `<input type="text" autocomplete="off" data-hh="hhWho" placeholder="Shown on the other phone" value="${esc(d.hhWho || '')}">`);
    if (!hhReady()) {
      return `<div class="card"><h3>Share with someone</h3>
        <p class="muted">Two phones, one plan: meals, the shopping list and the larder stay in step through a shared Drive folder.</p>
        <div class="row">${name}</div>
        <button class="btn primary wide" data-action="hh-find">Find our shared folder</button>
        <button class="btn wide" data-action="hh-create">Start a shared folder</button>
        <div class="row">${field('Or paste the folder link', `<input type="text" autocomplete="off" spellcheck="false" data-hh="hhId" value="">`)}</div>
        ${hint('One of you starts the folder and invites the other, who then taps Find.')}
        ${hh.error ? `<p class="warn-text">${esc(hh.error)}</p>` : ''}</div>`;
    }
    const peers = Object.values(d.hhPeers || {}), last = peers.map(x => x.at).sort().pop();
    return `<div class="card"><h3>Shared</h3>
      <div class="row">${name}</div>
      <p class="muted">${peers.length ? `With ${peers.map(x => esc(x.who || 'another phone')).join(' and ')} · their last change ${when(last)}` : 'Waiting for the other phone to join.'}
        · checked ${when(d.hhLast)}${d.hhDirty ? ' · <b>changes waiting</b>' : ''}</p>
      ${hh.error ? `<p class="warn-text">${esc(hh.error)}</p>` : ''}
      ${d.hhOwner ? `<div class="row">${field('Invite by email', `<input type="email" autocomplete="off" spellcheck="false" data-hh-email placeholder="Their Google account" value="${esc(ui.hhEmail || '')}">`)}</div>
        <button class="btn wide" data-action="hh-invite">Invite</button>` : ''}
      <button class="btn primary wide" data-action="hh-sync">${signedIn() ? 'Sync now' : 'Sign in and sync'}</button>
      <div class="sheet-foot"><span>${delLink('hh-stop', 'Stop sharing')}</span><span></span></div></div>`;
  }

  // ---------- modals ----------
  function renderModal() {
    const root = $('#modal'), m = ui.modal;
    // Drop focus first: Chrome leaves a field's suggestion popup on screen if the field disappears under it.
    if (root.contains(document.activeElement)) document.activeElement.blur();
    if (!m) { root.innerHTML = ''; root.hidden = true; return; }
    const scroll = root.firstChild ? root.firstChild.scrollTop : 0;
    root.hidden = false;
    const inner = (MODALS[m.type] || (() => ''))(m);
    root.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${inner}</div>`;
    root.firstChild.scrollTop = scroll;
    // Chrome's typed-history suggestions get in the way of price and quantity fields.
    root.querySelectorAll('input:not([type=checkbox]):not([type=file])').forEach(i => { i.autocomplete = 'off'; });
  }
  // A sheet opening clears any toast, so an Undo can't sit over the sheet's buttons.
  function openModal(m) { ui.modal = m; $('#toast').classList.remove('show'); renderModal(); }
  function closeModal() { ui.modal = null; render(); }
  // Sheet layout (STYLE.md): title (✎ beside it edits the thing itself), fields, at most one short hint line, then one
  // big primary button and a quiet footer: a red delete-type action on the left, Cancel (and any other text action) on the right.
  const cancelBtn = (label = 'Cancel') => `<button class="link quiet" data-action="close-modal">${label}</button>`;
  const hint = text => `<p class="hint">${text}</p>`;
  const delLink = (action, label, attrs = '') => `<button class="link danger" data-action="${action}" ${attrs}>${label}</button>`;
  const editIcon = (action, id) => `<button class="icon-btn edit-only" data-action="${action}" data-id="${esc(id)}" aria-label="Edit">✎</button>`;
  const sheetFoot = (action, label, { del = '', links = '' } = {}) => `<button class="btn primary wide sheet-save" data-action="${action}">${label}</button>
    <div class="sheet-foot"><span>${del}</span><span class="foot-end">${links}${cancelBtn()}</span></div>`;
  // A field with a small text action beside its label ("Location … Move…").
  const fieldWith = (label, action, inner) => `<div class="field"><span class="field-head">${label}${action}</span>${inner}</div>`;

  const MODALS = {
    menu() {
      return `<div class="menu"><h2>Menu</h2>
        <button class="btn wide" data-action="view" data-view="settings">⚙ Settings</button>
        <button class="btn wide" data-action="export">⬇ Export data</button>
        <label class="btn wide edit-only">⬆ Import data<input type="file" accept="application/json,.json" data-change="import" hidden></label>
        <button class="btn wide" data-action="view" data-view="ingredients">Ingredients</button>
        <div class="sheet-foot"><span></span>${cancelBtn('Close')}</div></div>`;
    },
    slot(m) {
      const plan = viewPlan(ui.week), day = plan.days[m.day];
      const sources = planItems(plan).filter(({ i, k, x }) => (i < m.day || (i === m.day && SLOTS.indexOf(k) < SLOTS.indexOf(m.slot))) && (x.recipeId || x.text))
        .map(({ i, k, x }) => ({ v: `${i}|${k}|${x.id}`, label: `${WEEKDAY[i]} ${k}: ${x.recipeId ? (byId('recipes', x.recipeId) || {}).name : x.text}` }));
      const r = m.recipeId && byId('recipes', m.recipeId);
      let body = '';
      if (m.mode === 'recipe') {
        body = recipePicker(m)
          + (r ? `<p>${lactoseBadge(r)} <span class="muted">${proteinPer(r) != null ? proteinPer(r) + ' g protein per serving' : 'Protein not set yet'} · recipe makes ${r.servings}</span></p>` : '')
          + `<div class="row">${field('Servings eaten', `<input type="number" inputmode="decimal" step="0.5" min="0.5" data-m="servings" data-type="num" value="${esc(m.servings)}">`)}
            ${field('Servings to cook', `<input type="number" inputmode="decimal" step="1" min="1" data-m="cook" data-type="num" value="${esc(m.cook == null ? '' : m.cook)}" placeholder="${r ? autoCook(m, r) : ''}">`)}</div>
            ${hint('Blank cooks what the plan needs (this meal, its leftovers, the next few days). A number cooks exactly that.')}`;
      } else if (m.mode === 'ingredient') {
        body = ingredientFields(m);
      } else if (m.mode === 'leftover') {
        body = sources.length ? field('Leftovers from', `<select data-m="src" data-rerender><option value="">Choose…</option>${sources.map(s => `<option value="${s.v}" ${s.v === m.src ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>`)
          + field('Servings eaten', `<input type="number" inputmode="decimal" step="0.5" min="0.5" data-m="servings" data-type="num" value="${esc(m.servings)}">`)
          + `<label class="toggle"><input type="checkbox" data-m="freezer" ${m.freezer ? 'checked' : ''}> Coming from the freezer (reminds you the night before)</label>`
          : hint('Nothing earlier this week to use. Plan the meal it comes from first.');
      } else if (m.mode === 'text') {
        body = field('What', `<input type="text" data-m="text" value="${esc(m.text)}" placeholder="e.g. Eating out, BBQ at Mum's">`)
          + field('Protein estimate (g, optional)', `<input type="number" inputmode="numeric" data-m="proteinG" data-type="num" value="${esc(m.proteinG == null ? '' : m.proteinG)}">`);
      }
      const adding = !m.item && itemsOf(day, m.slot).length > 0;
      return `<h2>${adding ? 'Add to ' : ''}${WEEKDAY[m.day]} ${SLOT_LABEL[m.slot].toLowerCase()} <span class="muted">${fmtDate(day.date)}</span></h2>
        ${adding ? hint(`Already planned: ${itemsOf(day, m.slot).map(x => esc(resolveItem(plan, m.day, m.slot, x).label)).join(', ')}`) : ''}
        ${m.item ? '' : sameAsButton(day.date, m.slot, false, 'same-as-day-before')}
        <div class="seg" style="margin-top:12px">${[['recipe', 'Recipe'], ['ingredient', 'Ingredient'], ['leftover', 'Leftovers'], ['text', 'Free text']].map(([k, l]) =>
          `<button class="${m.mode === k ? 'on' : ''}" data-action="modal-pick" data-key="mode" data-value="${k}">${l}</button>`).join('')}</div>
        ${body}
        ${sheetFoot('save-slot', 'Save', { del: m.item ? delLink('clear-slot', 'Remove from plan') : '' })}`;
    },
    flavours(m) {
      const name = id => (byId('ingredients', id) || {}).name || 'it';
      const one = m.picks.length === 1;
      return `<h2>Which ${one ? esc(name(m.picks[0].ingredientId)) : 'flavours'}?</h2>
        ${m.picks.map((p, n) => `${one ? '' : `<p class="field-head">${esc(name(p.ingredientId))}</p>`}<div class="seg" style="margin-top:12px">${p.options.map(o =>
          `<button class="${o === p.chosen ? 'on' : ''}" data-action="modal-pick" data-key="picks.${n}.chosen" data-value="${esc(o)}">${o ? esc(o) : 'Not set'}</button>`).join('')}</div>`).join('')}
        ${sheetFoot('save-flavours', 'Save')}`;
    },
    cook(m) {
      const r = byId('recipes', m.recipeId), rest = Math.max(0, m.made - m.eatNow);
      const placed = Object.values(m.alloc).reduce((t, n) => t + n, 0);
      const step = (key, v, loc) => `<span class="stepper"><button data-action="cook-step" data-key="${key}" ${loc ? `data-loc="${esc(loc)}"` : ''} data-d="-1" aria-label="Less">−</button>
        <b class="qty">${v}</b><button data-action="cook-step" data-key="${key}" ${loc ? `data-loc="${esc(loc)}"` : ''} data-d="1" aria-label="More">+</button></span>`;
      return `<h2>Cooked: ${esc(r.name)}</h2>
        <div class="cook-row"><span>Portions made</span>${step('made', m.made)}</div>
        <div class="cook-row"><span>Eaten now</span>${step('eatNow', m.eatNow)}</div>
        ${rest ? `<p class="muted">Where did the other ${rest} go?</p>
          ${Object.keys(m.alloc).map(loc => `<div class="cook-row"><span>${esc(loc)}</span>${step('loc', m.alloc[loc], loc)}</div>`).join('')}
          <p class="${placed === rest ? 'muted' : 'warn-text'}">${placed} of ${rest} put away</p>` : ''}
        ${hint(`Ingredients for ${m.made} come out of the larder; portions put away go in.`)}
        ${sheetFoot('save-cook', 'Save')}`;
    },
    portion(m) {
      const d = m.draft;
      return `<h2>${m.id ? 'Prepared meal' : 'Add a prepared meal'}</h2>
        ${field('Recipe', `<select data-m="draft.recipeId"><option value="">Choose…</option>${sortByName(S.recipes).map(r => `<option value="${r.id}" ${r.id === d.recipeId ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select>`)}
        <div class="row">${field('Portions', `<input type="number" inputmode="decimal" step="1" min="0" data-m="draft.qty" data-type="num" value="${esc(d.qty == null ? '' : d.qty)}">`)}
          ${field('Cooked on', `<input type="date" data-m="draft.cookedOn" value="${esc(d.cookedOn || '')}">`)}</div>
        ${m.id ? fieldWith('Location', `<button class="link edit-only" data-action="move-open" data-id="${m.id}">Move…</button>`, locationSelect('draft.location', d.location || ''))
          : field('Location', locationSelect('draft.location', d.location || ''))}
        ${m.id ? '' : `<label class="toggle"><input type="checkbox" data-m="justCooked" ${m.justCooked ? 'checked' : ''}> Just cooked it: take the ingredients out of the larder</label>`}
        ${sheetFoot('save-portion', 'Save', { del: m.id ? delLink('delete-portion', 'Remove from larder') : '' })}`;
    },
    mealMenu(m) {
      const { plan, i } = locateDay(ui.date), sl = findItem(plan.days[i], m.slot, m.item), r = resolveItem(plan, i, m.slot, sl);
      const at = `data-slot="${m.slot}" data-item="${esc(m.item)}"`;
      return `<h2>${SLOT_LABEL[m.slot]}${r ? ` <span class="muted">· ${esc(r.label)}</span>` : ''}</h2>
        <div class="menu">
          <button class="btn wide" data-action="swap" ${at}>↺ Had something else</button>
          <button class="btn wide" data-action="skip" ${at}>– Didn't eat it</button>
          ${(() => {
            if (!r || r.kind !== 'recipe') return '';
            if (sl.cooked) return `<button class="btn wide" data-action="undo-cook" ${at}>Undo cooked (${sl.cooked.made})</button>`;
            return `<button class="btn wide" data-action="cook-ahead" ${at}>🍳 Cooked, eating later</button>`;
          })()}
          ${r && r.recipe ? `<button class="btn wide" data-action="show-recipe" data-id="${r.recipe.id}">Recipe</button>` : ''}
          <div class="sheet-foot"><span></span>${cancelBtn()}</div></div>`;
    },
    log(m) {
      const r = m.mode === 'recipe' && m.recipeId && byId('recipes', m.recipeId);
      const needsProtein = m.mode === 'text' || (r && proteinPer(r) == null);
      return `<h2>${m.extra ? 'Add food' : `Swap ${SLOT_LABEL[m.slot].toLowerCase()}`}</h2>
        ${m.extra ? field('Meal', `<div class="seg">${SLOTS.map(k => `<button class="${m.slot === k ? 'on' : ''}" data-action="modal-pick" data-key="slot" data-value="${k}">${SLOT_LABEL[k]}</button>`).join('')}</div>`)
          + sameAsButton(ui.date, m.slot, true, 'same-as-yesterday') : ''}
        <div class="seg" style="margin-top:12px">${[['recipe', 'Recipe'], ['ingredient', 'Ingredient'], ['text', 'Something else']].map(([k, l]) =>
          `<button class="${m.mode === k ? 'on' : ''}" data-action="modal-pick" data-key="mode" data-value="${k}">${l}</button>`).join('')}</div>
        ${m.mode === 'recipe' ? recipePicker(m) : m.mode === 'ingredient' ? ingredientFields(m)
          : field('What', `<input type="text" data-m="text" value="${esc(m.text)}" placeholder="e.g. Sushi from the food court">`)}
        ${r ? `<p>${lactoseBadge(r)}</p>` : ''}
        ${m.mode === 'ingredient' ? '' : `<div class="row">${field('Servings', `<input type="number" inputmode="decimal" step="0.5" min="0.5" data-m="servings" data-type="num" value="${esc(m.servings)}">`)}
          ${needsProtein ? field(m.mode === 'text' ? 'Protein estimate (g)' : 'Protein per serving (g)', `<input type="number" inputmode="numeric" data-m="proteinG" data-type="num" value="${esc(m.proteinG == null ? '' : m.proteinG)}">`) : ''}</div>
        ${r && needsProtein ? hint('Saved to the recipe for next time.') : ''}`}
        ${sheetFoot('save-log', 'Log it')}`;
    },
    protein(m) {
      const r = byId('recipes', m.recipeId);
      return `<h2>Protein in ${esc(r.name)}</h2>
        ${field('Protein per serving (g)', `<input type="number" inputmode="numeric" data-m="proteinG" data-type="num" id="f-focus">`)}
        ${hint('Not set yet. Enter it once and it\'s saved to the recipe.')}
        ${sheetFoot('save-protein', 'Save and log')}`;
    },
    recipe(m) {
      const d = m.draft;
      return `<h2>${m.id ? 'Edit recipe' : 'New recipe'}</h2>
        ${field('Name', `<input type="text" data-m="draft.name" value="${esc(d.name)}">`)}
        <div class="row">${field('Serves', `<input type="number" inputmode="numeric" min="1" data-m="draft.servings" data-type="num" value="${esc(d.servings)}">`)}
          ${field('Protein per serving (g)', `<input type="number" inputmode="numeric" data-m="draft.proteinPerServingG" data-type="num" value="${esc(d.proteinPerServingG == null ? '' : d.proteinPerServingG)}" placeholder="${esc(draftCalc(d).g == null ? '' : draftCalc(d).g)}">`)}</div>
        <p class="hint protein-calc">${esc(draftCalcText(d))}</p>
        ${field('Lactose', `<div class="seg">${Object.keys(LACTOSE).map(k => `<button class="${d.lactose === k ? 'on' : ''}" data-action="modal-pick" data-key="draft.lactose" data-value="${k}">${k === 'none' ? 'None' : k === 'low' ? 'Low' : 'Contains'}</button>`).join('')}</div>`)}
        ${field('Tags', `<div class="tags">${TAGS.map(t => `<button class="chip ${d.tags.includes(t) ? 'on' : ''}" data-action="toggle-tag" data-tag="${esc(t)}">${t}</button>`).join('')}</div>`)}
        <div class="field"><span>Ingredients (for the whole recipe)</span>
          ${d.ingredients.map((x, i) => `<div class="ing-row">
            <input type="text" data-suggest="ing" data-m="draft.ingredients.${i}.name" data-rerender value="${esc(x.name)}" placeholder="Ingredient">
            <input type="number" inputmode="decimal" data-m="draft.ingredients.${i}.qty" data-type="num" value="${esc(x.qty == null ? '' : x.qty)}" placeholder="Qty">
            <input type="text" data-m="draft.ingredients.${i}.unit" value="${esc(x.unit)}" placeholder="g">
            <button class="x" data-action="del-ing" data-i="${i}" aria-label="Remove">✕</button></div>`).join('')}
          <button class="btn small" data-action="add-ing">+ Ingredient</button>
          ${hint('Units: g, kg, ml, L, or each, tin, pack. A new name makes a new ingredient.')}</div>
        ${field('Method', `<textarea rows="4" data-m="draft.method">${esc(d.method)}</textarea>`)}
        ${field('Night-before prep (optional)', `<input type="text" data-m="draft.nightBefore" value="${esc(d.nightBefore || '')}" placeholder="e.g. Cook the rice">`)}
        <label class="toggle"><input type="checkbox" data-m="draft.eatFrozen" ${d.eatFrozen ? 'checked' : ''}> Eaten from frozen (portions stay in the freezer)</label>
        ${sheetFoot('save-recipe', 'Save', { del: m.id ? delLink('delete-recipe', 'Delete recipe') : '' })}`;
    },
    ingredient(m) {
      const d = m.draft, pack = Number(d.packQty) > 0;
      return `<h2>${esc(d.name || 'Ingredient')}</h2>
        ${field('Name', `<input type="text" data-m="draft.name" value="${esc(d.name)}">`)}
        <div class="row">${field('Store', storeSelect('draft.store', d.store))}
          ${aisleInput(d)}</div>
        <div class="row">${field('Larder location', locationSelect('draft.location', d.location || ''))}
          ${field('Recipe unit', `<input type="text" data-m="draft.defaultUnit" value="${esc(d.defaultUnit)}">`)}</div>
        ${field(proteinLabel(d), `<input type="number" inputmode="decimal" min="0" step="any" data-m="draft.proteinIn" data-type="num" value="${esc(d.proteinIn == null ? '' : d.proteinIn)}" placeholder="Optional">`)}
        ${field('Cooking uses', wholeSelect(d))}
        ${d.useWhole && !counted(d) && !pack ? hint('Add a pack size so it can use whole packs.') : d.useWhole ? hint('Rounds up, so none is left over.') : ''}
        <div class="row">${field('Pack size', `<input type="number" inputmode="decimal" data-m="draft.packQty" data-type="num" data-rerender value="${esc(d.packQty == null ? '' : d.packQty)}" placeholder="e.g. 1">`)}
          ${field('Pack unit', `<input type="text" data-m="draft.packUnit" value="${esc(d.packUnit || '')}" placeholder="kg">`)}
          ${pack ? field('Price per pack ($)', `<input type="number" inputmode="decimal" step="0.01" data-m="draft.packPrice" data-type="num" value="${esc(d.packPrice == null ? '' : d.packPrice)}">`)
            : field('Last price ($)', `<input type="number" inputmode="decimal" step="0.01" data-m="draft.lastPrice" data-type="num" value="${esc(d.lastPrice == null ? '' : d.lastPrice)}">`)}</div>
        ${hint('With a pack size, the list buys whole packs.')}
        <label class="toggle"><input type="checkbox" data-m="draft.isLocal" ${d.isLocal ? 'checked' : ''}> Local (bought from a local producer)</label>
        <label class="toggle"><input type="checkbox" data-m="draft.cookFromFrozen" ${d.cookFromFrozen ? 'checked' : ''}> Cook from frozen (no reminder to thaw it)</label>
        ${field('Flavours (optional, one per line)', `<textarea rows="3" data-m="draft.flavoursText" placeholder="Chocolate&#10;Vanilla">${esc(d.flavoursText || '')}</textarea>`)}
        ${hint('The larder keeps each flavour separately; recipes use any of them.')}
        ${sheetFoot('save-ingredient', 'Save', { del: delLink('delete-ingredient', 'Delete ingredient') })}`;
    },
    item(m) {
      const d = m.draft, ing = d.ingredientId && byId('ingredients', d.ingredientId);
      if (!ing) {
        return `<h2>${m.id ? esc(d.text) : 'Add to list'}</h2>
          ${field('Item', `<input type="text" data-suggest="ing" data-m="draft.text" value="${esc(d.text)}" placeholder="e.g. Dishwashing liquid">`)}
          <div class="row">${field('Qty', `<input type="number" inputmode="decimal" data-m="draft.qty" data-type="num" value="${esc(d.qty == null ? '' : d.qty)}">`)}
            ${field('Unit', `<input type="text" data-m="draft.unit" value="${esc(d.unit)}">`)}
            ${field('Price ($)', `<input type="number" inputmode="decimal" step="0.01" data-m="draft.price" data-type="num" value="${esc(d.price == null ? '' : d.price)}">`)}</div>
          <p class="hint unit-price">${unitPriceLine(d, null)}</p>
          <div class="row">${field('Store', storeSelect('draft.store', d.store))}
            ${aisleInput(d)}</div>
          <label class="toggle"><input type="checkbox" data-m="draft.isLocal" ${d.isLocal ? 'checked' : ''}> Local</label>
          ${hint('If it matches an ingredient, ticking puts it in the larder.')}
          ${sheetFoot('save-item', 'Save', { del: m.id ? delLink('delete-item', 'Remove from list') : '' })}`;
      }
      const gross = Number(d.needGross) > 0 ? d.needGross : d.qty;
      return `<h2>${esc(ing.name)} ${editIcon('edit-ingredient', ing.id)}</h2>
        <p class="muted">${d.runOut ? 'Run out' : `Need ${esc(fmtQty(gross, d.unit))}`}${Number(d.larderQty) > 0 ? ` · ${esc(fmtQty(d.larderQty, d.unit))} already in the larder` : ''}${d.forRecipes && !d.runOut ? ` · for ${esc(d.forRecipes)}` : ''}</p>
        <div class="row">${field('Pack size', `<input type="number" inputmode="decimal" data-m="draft.packQty" data-type="num" value="${esc(d.packQty == null ? '' : d.packQty)}" placeholder="e.g. 1">`)}
          ${field('Pack unit', `<input type="text" data-m="draft.packUnit" value="${esc(d.packUnit || '')}" placeholder="kg">`)}</div>
        <div class="row">${field('Bought', `<input type="number" inputmode="decimal" data-m="draft.boughtQty" data-type="num" value="${esc(d.boughtQty == null ? '' : d.boughtQty)}">`)}
          ${field('Unit', unitSelect('draft.boughtUnit', ing, d.boughtUnit || ''))}
          ${field('Price ($)', `<input type="number" inputmode="decimal" step="0.01" data-m="draft.price" data-type="num" value="${esc(d.price == null ? '' : d.price)}">`)}</div>
        <p class="hint unit-price">${unitPriceLine(d, ing)}</p>
        <div class="row">${field('Store', storeSelect('draft.store', d.store))}
          ${aisleInput(d)}</div>
        <div class="row">${field('Larder location', locationSelect('draft.location', d.location || ''))}
          ${flavoursOf(ing).length ? field('Flavour', `<input type="text" data-suggest="flavour" data-m="draft.flavour" value="${esc(d.flavour || '')}" placeholder="e.g. Chocolate">`) : ''}</div>
        <label class="toggle"><input type="checkbox" data-m="draft.isLocal" ${d.isLocal ? 'checked' : ''}> Local</label>
        ${hint('Price is what this line cost. The rest is saved to the ingredient for future lists.')}
        ${sheetFoot('save-item', 'Save', { del: delLink('delete-item', 'Remove from list') })}`;
    },
    pantry(m) {
      const d = m.draft;
      return `<h2>${m.id ? `${esc(ingName(d.ingredientId))} ${editIcon('edit-ingredient', d.ingredientId)}` : 'Add to larder'}</h2>
        ${m.id ? '' : field('Item', `<input type="text" data-suggest="ing" data-m="draft.name" data-rerender value="${esc(d.name)}" placeholder="e.g. Rolled oats">`)}
        <div class="row">${field('Amount on hand', `<input type="number" inputmode="decimal" data-m="draft.qty" data-type="num" value="${esc(d.qty == null ? '' : d.qty)}">`)}
          ${field('Unit', unitSelect('draft.unit', m.id ? byId('ingredients', d.ingredientId) : ingByName(d.name || ''), d.unit))}</div>
        <div class="row">${m.id ? fieldWith('Location', `<button class="link edit-only" data-action="move-open" data-id="${m.id}">Move…</button>`, locationSelect('draft.location', d.location || ''))
            : field('Location', locationSelect('draft.location', d.location || ''))}
          ${flavoursOf(m.id ? byId('ingredients', d.ingredientId) : ingByName(d.name || '')).length ? field('Flavour', `<input type="text" data-suggest="flavour" data-m="draft.flavour" value="${esc(d.flavour || '')}" placeholder="e.g. Chocolate">`) : ''}</div>
        <div class="row">${field('Use by', `<input type="date" data-m="draft.useBy" value="${esc(d.useBy || '')}">`)}
          ${field('Best before', `<input type="date" data-m="draft.bestBefore" value="${esc(d.bestBefore || '')}">`)}</div>
        <div class="row">${field('Keep at least', `<input type="number" inputmode="decimal" data-m="draft.keepQty" data-type="num" value="${esc(d.keepQty == null ? '' : d.keepQty)}" placeholder="no minimum">`)}
          ${field('Unit', unitSelect('draft.keepUnit', m.id ? byId('ingredients', d.ingredientId) : ingByName(d.name || ''), d.keepUnit || d.unit))}</div>
        ${hint('Across all locations. Tops up the shopping list.')}
        ${sheetFoot('save-pantry', 'Save', { del: m.id ? delLink('delete-pantry', 'Remove from larder') : '' })}`;
    },
    // Moving some (or all) of a Larder row to another location: how many, then tap where it goes.
    move(m) {
      const x = byId('pantryItems', m.id);
      if (!x) return `<h2>Not in the larder any more</h2><div class="sheet-foot"><span></span>${cancelBtn('Close')}</div>`;
      const name = isPortion(x) ? (byId('recipes', x.recipeId) || {}).name || 'Prepared meal' : ingName(x.ingredientId);
      const unit = isPortion(x) ? (Number(x.qty) === 1 ? 'portion' : 'portions') : x.unit, from = locOf(x);
      const to = settings.locations.filter(l => l !== from);
      return `<h2>Move ${esc(name)}</h2>
        <p class="muted">${esc(fmtQty(Number(x.qty), unit))} in ${esc(from || 'no location')}</p>
        <div class="cook-row"><span>How many</span><span class="stepper">
          <button data-action="move-step" data-d="-1" aria-label="Less">−</button>
          <input class="qty" type="number" inputmode="decimal" min="0" data-m="n" data-type="num" value="${esc(m.n)}">
          <button data-action="move-step" data-d="1" aria-label="More">+</button></span></div>
        <div class="row"><button class="btn small ghost" data-action="move-all">All ${esc(fmtQty(Number(x.qty), unit))}</button></div>
        <p class="muted">Move to:</p>
        <div class="grid2">${to.map(l => `<button class="btn" data-action="move-to" data-loc="${esc(l)}">${esc(l)}</button>`).join('')}</div>
        <div class="sheet-foot"><span></span>${cancelBtn()}</div>`;
    },
    eggs() {
      return `<h2>Eggs collected</h2><div class="grid4">${[1, 2, 3, 4, 5, 6, 8, 12].map(n => `<button class="btn" data-action="add-eggs" data-n="${n}">${n}</button>`).join('')}</div><div class="sheet-foot"><span></span>${cancelBtn()}</div>`;
    },
    templates() {
      const list = templates();
      return `<h2>Use a template</h2><p class="muted">Replaces the week of ${fmtDate(ui.week)}.</p>
        ${list.length ? list.map(t => `<div class="row" style="align-items:center"><button class="btn" style="flex:3" data-action="apply-template" data-id="${t.id}">${esc(t.templateName)}</button>
          <button class="btn ghost danger" data-action="delete-template" data-id="${t.id}">Delete</button></div>`).join('') : '<p>No templates yet. Plan a week, then Save as template.</p>'}
        <div class="sheet-foot"><span></span>${cancelBtn()}</div>`;
    },
    whole(m) {
      const amt = q => esc(fmtQty(round(norm(q, m.unit).qty, 2), norm(q, m.unit).unit)), serves = n => `${round(n, 2)} serve${n === 1 ? '' : 's'}`;
      return `<div class="menu"><h2>${esc(m.name)}</h2>
        <p>${serves(m.amt)} ${m.amt === 1 ? 'takes' : 'take'} ${amt(m.raw)}.</p>
        ${m.n ? `<button class="btn wide primary" data-action="whole-cook" data-n="${m.n}">Cook ${m.n} serves <span class="muted">(${round(m.n - m.amt, 2)} spare)</span></button>` : ''}
        <button class="btn wide" data-action="whole-keep">Use ${amt(m.qty)} in ${serves(m.amt)}</button>
        <div class="sheet-foot"><span></span><button class="link quiet" data-action="whole-back">Back</button></div></div>`;
    },
    recipeView(m) {
      const r = byId('recipes', m.id);
      if (!r) return `<h2>Recipe not found</h2><div class="sheet-foot"><span></span>${cancelBtn('Close')}</div>`;
      const cook = m.cook > 1 ? m.cook : 0;
      // The right-hand column scales to however many serves you type in; it starts at the planned cook.
      if (m.scale === undefined) m.scale = cook || r.servings || 1;
      return `<h2>${esc(r.name)} ${editIcon('edit-recipe', r.id)}</h2>
        <p>${lactoseBadge(r)} <span class="muted">${proteinPer(r) != null ? `${proteinPer(r)} g protein per serve` : ''}${r.tags.length ? (proteinPer(r) != null ? ' · ' : '') + esc(r.tags.join(', ')) : ''}</span></p>
        ${cook ? `<p class="cook-head"><b>Cooking ${cook} serves</b>${m.why ? `<br><span class="muted">${esc(m.why)}</span>` : ''}</p>` : ''}
        <h3>Ingredients</h3>
        <table class="ing-table"><thead><tr><th></th><th>1 serve</th>
          <th class="scale-th"><input id="recipe-scale" class="scale-in" type="number" inputmode="decimal" min="0" step="any" value="${esc(m.scale ?? '')}" aria-label="Serves to cook"> serves</th></tr></thead>
          <tbody>${r.ingredients.map((x, i) => `<tr><td>${esc(ingName(x.ingredientId))}</td><td>${recipeAmt(r, x, 1)}</td><td class="scaled" data-i="${i}"><b>${recipeAmt(r, x, m.scale, true)}</b></td></tr>`).join('')}</tbody></table>
        ${r.nightBefore ? `<p><b>Night before:</b> ${esc(r.nightBefore)}</p>` : ''}
        ${r.method ? `<h3>Method</h3><p class="method">${esc(r.method)}</p>` : ''}
        <div class="sheet-foot"><span></span>${cancelBtn('Close')}</div>`;
    },
    inbox() {
      const items = drive.pending;
      if (!items.length) return `<h2>Inbox</h2><p>Nothing new from Claude.</p><div class="sheet-foot"><span></span>${cancelBtn('Close')}</div>`;
      return `<h2>Inbox</h2><p class="muted">Changes from Claude. Applying never overwrites anything changed more recently on this phone.</p>
        ${items.map((it, i) => `<div class="card">
          <div class="sub">${esc(it.file.name)}${it.inc && it.inc.author ? ` · from ${esc(it.inc.author)}` : ''}</div>
          ${it.error ? `<p class="warn-text">Can't use this file: ${esc(it.error)}</p>`
            : `${it.inc.note ? `<p><b>${esc(it.inc.note)}</b></p>` : `<p><b>${it.inc.kind === 'patch' ? 'Patch' : 'Full export'}</b></p>`}<p class="muted">${esc(it.plan.summary)}</p>`}
          <div class="row">${it.error ? '' : `<button class="btn primary" data-action="inbox-apply" data-i="${i}">${it.plan.changes ? 'Apply' : 'Mark as done'}</button>`}
            <button class="btn" data-action="inbox-skip" data-i="${i}">Skip</button></div></div>`).join('')}
        <div class="sheet-foot"><span></span>${cancelBtn('Close')}</div>`;
    },
    saveTemplate(m) {
      return `<h2>Save week as template</h2>
        ${field('Name', `<input type="text" data-m="name" value="${esc(m.name)}" placeholder="e.g. Standard week">`)}
        ${hint('A template with the same name is replaced.')}
        ${sheetFoot('save-template-ok', 'Save')}`;
    },
  };

  // One ingredient's amount for k serves of a recipe (blank when k isn't a usable number).
  // With `whole`, rounded up for an ingredient set to "Round up to", with the exact amount small beside it.
  function recipeAmt(r, x, k, whole) {
    if (!(Number(k) > 0)) return '';
    const u = cookUse(x, Number(k) / (r.servings || 1)), show = q => { const n = norm(q, x.unit); return esc(fmtQty(round(n.qty, 2), n.unit)); };
    return whole && Math.abs(u.qty - u.raw) > 0.001 ? `${show(u.qty)} <small class="muted">(${show(u.raw)})</small>` : show(u.raw);
  }

  // Hooks for modal fields whose change affects other fields; returns true if the sheet needs redrawing.
  function onModalChange(key) {
    const m = ui.modal;
    if (m.type === 'slot' && key === 'recipeId') { m.cook = null; return true; }
    if (m.type === 'slot' && key === 'src' && m.src) {
      const [d, k, id] = m.src.split('|'), s = findItem(viewPlan(ui.week).days[d], k, id), r = s && s.recipeId && byId('recipes', s.recipeId);
      m.freezer = !!(r && r.tags.includes('batch') && m.day - Number(d) >= 3);
      return true;
    }
    if (m.type === 'recipe' && /^draft\.ingredients\.\d+\.name$/.test(key)) {
      const row = getPath(m, key.replace(/\.name$/, '')), ing = ingByName(row.name);
      if (ing && !row.unit) { row.unit = ing.defaultUnit || ''; return true; }
    }
    if (m.type === 'pantry' && key === 'draft.name') {
      const ing = ingByName(m.draft.name), ok = unitChoices(ing);
      if (!ok.includes(m.draft.unit)) m.draft.unit = ing && ok.includes(ing.defaultUnit) ? ing.defaultUnit : ok[0];
      if (ing && !m.draft.location) m.draft.location = ing.location || '';
      if (ing && m.draft.keepQty == null && ing.keepQty) Object.assign(m.draft, { keepQty: ing.keepQty, keepUnit: ing.keepUnit });
      return true;
    }
    if (m.type === 'ingredient' && key === 'draft.packQty') return true;
    return false;
  }

  function getPath(obj, path) { return path.split('.').reduce((o, k) => o[k], obj); }
  function setPath(obj, path, v) { const ks = path.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], obj)[last] = v; }

  // ---------- actions ----------
  // Eaten on a meal:
  //  - a cook slot that still needs cooking → cook it (ingredients out, spare portions into the Larder), eat one;
  //  - anything already cooked, leftovers, or a meal the Larder covers → eat portions from the Larder;
  //  - free text → just log it.
  function startEat(slot, item) {
    const date = ui.date, { plan, i } = locateDay(date), sl = findItem(plan.days[i], slot, item), r = resolveItem(plan, i, slot, sl);
    if (!r) return;
    if (r.kind === 'ingredient') return logIngredient({ slot, item, planned: true }, r.ing, r.qty, r.unit);
    if (r.recipe && proteinPer(r.recipe) == null) return openModal({ type: 'protein', recipeId: r.recipe.id, then: { restartEat: { slot, item } }, proteinG: null });
    if (!r.recipe) { addLog({ slot, item, text: r.label, servings: r.servings, proteinG: r.protein, planned: true }); return render(); }
    const amt = r.kind === 'recipe' && !sl.cooked ? (weekAlloc(mondayOf(date)).slotCook[itemKey(date, slot, item)] || 0) : 0;
    if (amt > 0) {
      const eatNow = Math.min(r.servings, amt);
      if (amt - eatNow > 0) return openCook(date, slot, item, r.recipe, amt, eatNow);
      doCook(date, slot, item, r.recipe, amt, eatNow, {});
      if (!askFlavours({ cook: { date, slot, item } })) render();
      return;
    }
    const taken = takePortions(r.recipe.id, r.servings);
    addLog({ slot, item, recipeId: r.recipe.id, servings: r.servings, proteinG: r.protein, planned: true, ...(taken.length ? { portionsUsed: taken } : {}) });
    render();
  }

  const actions = {
    view(el) { ui.view = el.dataset.view; ui.modal = null; if (ui.view === 'today') ui.date = ui.today; if (ui.view === 'shop') ui.shopWeek = shopListWeek(); render(); window.scrollTo(0, 0); },
    menu() { openModal({ type: 'menu' }); },
    // From an aisle box: Settings, at the branches box.
    'branches-setup'() {
      ui.view = 'settings'; ui.modal = null; render();
      const box = $('[data-setting="branches"]');
      if (box) { box.scrollIntoView({ block: 'center' }); box.focus(); }
    },
    'suggest-pick'(el) {
      const box = el.parentElement, input = box.previousElementSibling;
      box.remove();
      input.value = el.dataset.v;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    'close-modal'() { closeModal(); },
    'pick-recipe'(el) {
      const m = ui.modal, id = el.dataset.id;
      m.recipeId = id;
      if (id) m.q = '';
      onModalChange('recipeId');
      renderModal();
      if (!id) { const q = $('#pick-q'); if (q) q.focus(); }
    },
    'same-as-yesterday'() {
      const m = ui.modal, names = addItems(ui.date, m.slot, itemsBefore(ui.date, m.slot, true));
      closeModal(); toast(`Added ${names.join(', ')}`);
    },
    'same-as-day-before'() {
      const m = ui.modal, date = viewPlan(ui.week).days[m.day].date, names = addItems(date, m.slot, itemsBefore(date, m.slot, false));
      closeModal(); toast(`Added ${names.join(', ')}`);
    },
    'pick-ing'(el) {
      const m = ui.modal, ing = el.dataset.id && byId('ingredients', el.dataset.id);
      m.ingredientId = ing ? ing.id : '';
      if (ing) { m.iq = ''; m.unit = unitChoices(ing).includes(ing.defaultUnit) ? ing.defaultUnit : unitChoices(ing)[0]; }
      renderModal();
      const f = ing ? $('#modal [data-m="qty"]') : $('#ing-q');
      if (f) f.focus();
    },
    'modal-pick'(el) {
      const v = el.dataset.value;
      setPath(ui.modal, el.dataset.key, v);
      renderModal();
    },

    // Today
    day(el) { const d = Number(el.dataset.d); ui.date = d ? addDays(ui.date, d) : ui.today; render(); },
    'goto-week'() { ui.week = mondayOf(ui.date); ui.view = 'week'; render(); },
    eat(el) { startEat(el.dataset.slot, el.dataset.item); },
    'meal-menu'(el) { openModal({ type: 'mealMenu', slot: el.dataset.slot, item: el.dataset.item }); },
    'cook-ahead'(el) {
      const k = el.dataset.slot, id = el.dataset.item, { plan, i } = locateDay(ui.date), r = resolveItem(plan, i, k, findItem(plan.days[i], k, id));
      if (!r || !r.recipe) return;
      const amt = weekAlloc(mondayOf(ui.date)).slotCook[itemKey(ui.date, k, id)] || r.cook;
      openCook(ui.date, k, id, r.recipe, amt, 0);
    },
    'undo-cook'(el) {
      const k = el.dataset.slot, id = el.dataset.item;
      if (S.mealLogs.some(l => l.date === ui.date && l.slot === k && l.item === id && !l.extra)) return toast('Undo the meal first');
      undoCook(ui.date, k, id); closeModal(); toast('Cooking undone: ingredients back in the larder');
    },
    'cook-step'(el) {
      const m = ui.modal, d = Number(el.dataset.d), key = el.dataset.key;
      if (key === 'loc') m.alloc[el.dataset.loc] = Math.max(0, (m.alloc[el.dataset.loc] || 0) + d);
      else {
        m[key] = Math.max(0, m[key] + d);
        if (m.eatNow > m.made) m.eatNow = m.made;
        // Keep "put away" in step with what's left over: fewer portions come off the freezer first, more go to the
        // fridge (the freezer for a recipe eaten frozen).
        const rest = Math.max(0, m.made - m.eatNow), r = byId('recipes', m.recipeId);
        let diff = rest - Object.values(m.alloc).reduce((t, n) => t + n, 0);
        if (diff > 0) { const to = r && r.eatFrozen ? freezerLoc() : fridgeLoc(); m.alloc[to] = (m.alloc[to] || 0) + diff; }
        for (const loc of Object.keys(m.alloc).sort((a, b) => isFreezer(b) - isFreezer(a))) {
          if (diff >= 0) break;
          const t = Math.min(m.alloc[loc], -diff); m.alloc[loc] -= t; diff += t;
        }
      }
      renderModal();
    },
    'save-cook'() {
      const m = ui.modal, r = byId('recipes', m.recipeId), rest = Math.max(0, m.made - m.eatNow);
      const placed = Object.values(m.alloc).reduce((t, n) => t + n, 0);
      if (!(m.made > 0)) return toast('How many portions did it make?');
      if (placed !== rest) return toast(`Put away ${rest} portion${rest === 1 ? '' : 's'} (${placed} so far)`);
      doCook(m.date, m.slot, m.item, r, m.made, m.eatNow, m.alloc);
      closeModal();
      if (!askFlavours({ cook: { date: m.date, slot: m.slot, item: m.item } })) toast(rest ? `${rest} portion${rest === 1 ? '' : 's'} into the larder` : 'Cooked');
    },
    'move-portions'(el) {
      const n = movePortions(el.dataset.recipe, Number(el.dataset.n), isFreezer, fridgeLoc());
      toast(n ? `Moved ${n} to the ${fridgeLoc().toLowerCase()}` : 'Nothing in the freezer to move'); render();
    },
    'thaw-stock'(el) {
      const ing = byId('ingredients', el.dataset.ing), n = thawStock(el.dataset.ing, Number(el.dataset.qty), el.dataset.unit);
      toast(n ? `${ing ? ing.name : 'Moved'} to the ${fridgeLoc().toLowerCase()}` : 'Nothing in the freezer to move'); render();
    },
    'freeze-portion'(el) {
      const x = byId('pantryItems', el.dataset.id);
      if (!x) return;
      const n = Number(x.qty), rid = x.recipeId, cooked = x.cookedOn;
      shrinkPortionRow(x, n); addPortions(rid, n, freezerLoc(), cooked);
      toast(`Moved to the ${freezerLoc().toLowerCase()}`); render();
    },
    'edit-portion'(el) { const x = byId('pantryItems', el.dataset.id); openModal({ type: 'portion', id: x.id, draft: clone(x) }); },
    'add-portion'() { openModal({ type: 'portion', id: null, justCooked: true, draft: { recipeId: '', qty: null, location: fridgeLoc(), cookedOn: ui.today } }); },
    'save-portion'() {
      const m = ui.modal, d = m.draft;
      if (!byId('recipes', d.recipeId)) return toast('Choose a recipe');
      if (!(Number(d.qty) > 0)) return toast('How many portions?');
      if (m.id) {
        const x = byId('pantryItems', m.id);
        Object.assign(x, { recipeId: d.recipeId, qty: Number(d.qty), location: d.location || '', cookedOn: d.cookedOn || '' });
        put('pantryItems', x);
      } else {
        // Cooked off-plan: with the tick, the ingredients for these portions leave the larder, as a planned cook would.
        const r = byId('recipes', d.recipeId), used = m.justCooked ? drawRecipe(r.id, Number(d.qty) / (r.servings || 1)) : [];
        addPortions(d.recipeId, Number(d.qty), d.location || '', d.cookedOn || '');
        if (used.length) toast('Ingredients taken from the larder');
      }
      closeModal();
    },
    'delete-portion'() { remove('pantryItems', ui.modal.id); closeModal(); },
    'add-to'(el) { openModal({ type: 'log', slot: el.dataset.slot, extra: true, mode: 'recipe', recipeId: '', text: '', servings: 1, proteinG: null }); },
    skip(el) {
      addLog({ slot: el.dataset.slot, item: el.dataset.item, text: 'Skipped', proteinG: 0, servings: 1, planned: false, extra: false, skipped: true });
      closeModal();
    },
    swap(el) { openModal({ type: 'log', slot: el.dataset.slot, item: el.dataset.item, extra: false, mode: 'recipe', recipeId: '', text: '', servings: 1, proteinG: null }); },
    'save-protein'() {
      const m = ui.modal, r = byId('recipes', m.recipeId);
      if (!(m.proteinG >= 0) || m.proteinG === null) return toast('Enter the protein per serving');
      r.proteinPerServingG = m.proteinG; put('recipes', r);
      if (m.then.restartEat) { closeModal(); startEat(m.then.restartEat.slot, m.then.restartEat.item); return; }
      addLog({ ...m.then, recipeId: r.id, proteinG: round(m.proteinG * m.then.servings) });
      closeModal();
    },
    'save-log'() {
      const m = ui.modal;
      if (!m) return;
      const n = Number(m.servings) || 1;
      let fields;
      if (m.mode === 'ingredient') {
        const ing = byId('ingredients', m.ingredientId);
        if (!ing) return toast('Choose an ingredient');
        if (!(Number(m.qty) > 0)) return toast('How much?');
        saveIngProtein(ing, m.ingP);
        ui.modal = null;
        logIngredient({ slot: m.slot, ...(m.extra ? {} : { item: m.item }), planned: false, extra: m.extra }, ing, Number(m.qty), m.unit || ing.defaultUnit || '');
        return;
      }
      if (m.mode === 'recipe') {
        const r = byId('recipes', m.recipeId);
        if (!r) return toast('Choose a recipe');
        if (proteinPer(r) == null) {
          if (m.proteinG == null) return toast('Enter the protein per serving');
          r.proteinPerServingG = m.proteinG; put('recipes', r);
        }
        const taken = takePortions(r.id, n), got = taken.reduce((t, u) => t + u.qty, 0);
        fields = { recipeId: r.id, proteinG: round(proteinPer(r) * n), draw: Math.max(0, n - got) / (r.servings || 1), ...(taken.length ? { portionsUsed: taken } : {}) };
      } else {
        if (!String(m.text || '').trim()) return toast('Say what you ate');
        fields = { text: m.text.trim(), proteinG: m.proteinG };
      }
      const log = addLog({ ...fields, slot: m.slot, ...(m.extra ? {} : { item: m.item }), servings: n, planned: false, extra: m.extra });
      closeModal();
      askFlavours({ log: log.id });
    },
    'save-flavours'() {
      const m = ui.modal, rec = flavourRec(m.target);
      if (rec) {
        m.picks.forEach(p => { if (p.chosen !== flavourTaken(rec, p.ingredientId)) switchFlavour(rec, p.ingredientId, p.chosen); });
        saveFlavourRec(m.target, rec);
      }
      closeModal();
    },
    'undo-log'(el) {
      const l = byId('mealLogs', el.dataset.id);
      if (l) {                   // what cooking or eating took out of the larder goes back
        returnUsed(l);
        returnPortions(l.portionsUsed);
        if (l.cookedSlot) undoCook(l.date, l.slot, l.item);
      }
      remove('mealLogs', el.dataset.id); render();
    },

    // Week
    week(el) { const d = Number(el.dataset.d); ui.week = d ? addDays(ui.week, d) : mondayOf(ui.today); render(); },
    'cycle-training'(el) {
      const plan = viewPlan(ui.week), d = plan.days[el.dataset.day];
      d.training = TRAINING_ORDER[(TRAINING_ORDER.indexOf(d.training) + 1) % TRAINING_ORDER.length];
      put('weekPlans', plan); render();
    },
    'edit-slot'(el) {
      // With an item: change it. Without (an empty meal, or its +): add a new item to the meal.
      const day = Number(el.dataset.day), slot = el.dataset.slot, plan = viewPlan(ui.week);
      const s = (el.dataset.item && findItem(plan.days[day], slot, el.dataset.item)) || {};
      if (isViewer()) {
        const r = s.id && resolveItem(plan, day, slot, s);
        if (r && r.recipe) openModal({ type: 'recipeView', id: r.recipe.id, cook: r.kind === 'recipe' && r.cook ? r.cook : null });
        return;
      }
      openModal({
        type: 'slot', day, slot, item: s.id || null, mode: s.ingredientId ? 'ingredient' : s.leftoverOf ? 'leftover' : s.text != null ? 'text' : 'recipe',
        ingredientId: s.ingredientId || '', qty: s.qty == null ? null : s.qty, unit: s.unit || '',
        recipeId: s.recipeId || '', servings: s.servings || 1, cook: s.cook || null,
        src: s.leftoverOf ? `${s.leftoverOf.day}|${s.leftoverOf.slot}|${s.leftoverOf.item}` : '', freezer: !!s.freezer, text: s.text || '', proteinG: s.proteinG == null ? null : s.proteinG,
      });
    },
    'save-slot'() {
      const m = ui.modal, plan = viewPlan(ui.week);
      let v;
      if (m.mode === 'recipe') {
        if (!m.recipeId) return toast('Choose a recipe');
        v = { recipeId: m.recipeId, servings: Number(m.servings) || 1, cook: m.cook || null };
      } else if (m.mode === 'ingredient') {
        const ing = byId('ingredients', m.ingredientId);
        if (!ing) return toast('Choose an ingredient');
        if (!(Number(m.qty) > 0)) return toast('How much?');
        saveIngProtein(ing, m.ingP);
        v = { ingredientId: ing.id, qty: Number(m.qty), unit: m.unit || ing.defaultUnit || '' };
      } else if (m.mode === 'leftover') {
        if (!m.src) return toast('Choose where the leftovers come from');
        const [d, k, item] = m.src.split('|');
        v = { leftoverOf: { day: Number(d), slot: k, item }, servings: Number(m.servings) || 1, freezer: !!m.freezer };
      } else {
        if (!String(m.text || '').trim()) return toast('Type what the meal is');
        v = { text: m.text.trim(), proteinG: m.proteinG };
      }
      const day = plan.days[m.day], list = itemsOf(day, m.slot), old = m.item && findItem(day, m.slot, m.item);
      if (v.recipeId && !m.wholeDone && !(old && old.cooked)) { const w = wholeAsk(m, v, old); if (w) return openModal({ type: 'whole', slot: m, ...w }); }
      if (v.recipeId && old && old.cooked && old.recipeId === v.recipeId) v.cooked = old.cooked;   // still the same cook
      if (old) list[list.indexOf(old)] = Object.assign(v, { id: old.id }); else list.push(Object.assign(v, { id: newItemId() }));
      day.slots[m.slot] = list;
      put('weekPlans', plan); closeModal();
    },
    // "Cooking uses whole ones": cook more serves to use the whole tin, or put the whole tin in these serves.
    'whole-cook'(el) { ui.modal = { ...ui.modal.slot, cook: Number(el.dataset.n), wholeDone: true }; actions['save-slot'](); },
    'whole-keep'() { ui.modal = { ...ui.modal.slot, wholeDone: true }; actions['save-slot'](); },
    'whole-back'() { openModal(ui.modal.slot); },
    'clear-slot'() {
      const m = ui.modal, plan = viewPlan(ui.week), day = plan.days[m.day], list = itemsOf(day, m.slot).filter(x => x.id !== m.item);
      if (list.length) day.slots[m.slot] = list; else delete day.slots[m.slot];
      put('weekPlans', plan); closeModal();
    },
    'copy-last'() {
      const prev = planFor(addDays(ui.week, -7));
      if (!prev || planIsEmpty(prev)) return toast('Nothing planned last week');
      if (!planIsEmpty(viewPlan(ui.week)) && !confirm('Replace this week with last week\'s plan?')) return;
      applyDays(ui.week, prev.days); render(); toast('Copied last week');
    },
    'use-template'() { openModal({ type: 'templates' }); },
    'apply-template'(el) {
      const t = byId('weekPlans', el.dataset.id);
      if (!planIsEmpty(viewPlan(ui.week)) && !confirm(`Replace this week with "${t.templateName}"?`)) return;
      applyDays(ui.week, t.days); closeModal(); toast(`Applied ${t.templateName}`);
    },
    'delete-template'(el) {
      const t = byId('weekPlans', el.dataset.id);
      if (!confirm(`Delete the template "${t.templateName}"?`)) return;
      remove('weekPlans', t.id); renderModal();
    },
    'save-template'() {
      if (planIsEmpty(viewPlan(ui.week))) return toast('Plan the week first');
      openModal({ type: 'saveTemplate', name: '' });
    },
    'save-template-ok'() {
      const name = String(ui.modal.name || '').trim();
      if (!name) return toast('Give it a name');
      const existing = templates().find(t => t.templateName.toLowerCase() === name.toLowerCase());
      const t = existing || { weekStart: null, templateName: name };
      t.days = viewPlan(ui.week).days.map(d => ({ date: null, training: d.training, slots: freshSlots(d.slots) }));
      put('weekPlans', t); closeModal(); toast(`Saved template "${name}"`);
    },
    generate() {
      if (!plannedIn(ui.week) && !hasTopUps()) return toast('Plan the week first');
      const n = generateShopping(ui.week);
      ui.shopWeek = ui.week; ui.view = 'shop'; render(); window.scrollTo(0, 0);
      toast(`${n} items on the list`);
    },

    // Shop
    'shop-week'(el) { ui.shopWeek = addDays(ui.shopWeek, Number(el.dataset.d)); render(); },
    regenerate() {
      if (!plannedIn(ui.shopWeek) && !hasTopUps()) return toast('Nothing planned that week');
      const n = generateShopping(ui.shopWeek); render(); toast(`${n} items, ticks kept`);
    },
    'hide-ticked'() { ui.hideTicked = !ui.hideTicked; render(); },
    'shop-fold-all'() {
      const stores = shopStoresIn(listFor(ui.shopWeek)), closed = shopClosed();
      const anyOpen = stores.some(st => !closed.includes(st));
      setShopClosed(anyOpen ? closed.concat(stores) : closed.filter(st => !stores.includes(st)));
      render();
    },
    tick(el) {
      const it = byId('shoppingItems', el.dataset.id);
      if (!it) return;
      it.checked = !it.checked;
      if (it.checked) larderIn(it); else larderOut(it);
      put('shoppingItems', it);
      // The last item in a store ticked: fold the store away, so the next one is easy to find.
      const store = shopBucket(it), fold = it.checked && listFor(it.weekStart).filter(i => shopBucket(i) === store).every(i => i.checked);
      if (fold) setShopOpen(store, false);
      if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* ignore */ }
      render();
      // A tick can be a stray touch, and with ticked items hidden it vanishes: Undo puts it back where it was.
      if (it.checked) {
        toast(`${itemInfo(it).name} ticked`, 5000, { label: 'Undo', run: () => {
          const x = byId('shoppingItems', it.id);
          if (!x || !x.checked) return;
          x.checked = false; larderOut(x); put('shoppingItems', x);
          if (fold) setShopOpen(store, true);
          render();
        } });
      }
    },
    'add-item'() {
      openModal({ type: 'item', id: null, draft: { text: '', qty: null, unit: '', price: null, store: settings.stores[settings.stores.length - 1] || '', aisle: '', isLocal: false } });
    },
    'edit-item'(el) {
      const it = byId('shoppingItems', el.dataset.id), x = itemInfo(it), ing = it.ingredientId && byId('ingredients', it.ingredientId);
      const b = boughtOf(it) || {};
      openModal({ type: 'item', id: it.id, priceShown: it.price, boughtShown: { qty: b.qty == null ? null : b.qty, unit: b.unit || '' }, draft: { ...clone(it), store: x.store, aisle: x.aisle, isLocal: x.isLocal,
        packQty: ing ? ing.packQty : null, packUnit: ing ? ing.packUnit || '' : '', location: ing ? ing.location || '' : '',
        boughtQty: b.qty == null ? null : b.qty, boughtUnit: b.unit || '', flavour: boughtFlavour(it) } });
    },
    'save-item'() {
      const m = ui.modal, d = m.draft;
      const it = m.id ? byId('shoppingItems', m.id) : { weekStart: ui.shopWeek, manual: true, checked: false, ingredientId: null };
      const ing = it.ingredientId && byId('ingredients', it.ingredientId);
      if (!ing && !String(d.text || '').trim()) return toast('What do you need?');
      if (ing) {
        // Pack size, store, aisle, location and price belong to the ingredient, so future lists use them.
        const pq = Number(d.packQty) > 0 ? Number(d.packQty) : null, pu = String(d.packUnit || '').trim();
        if (pq && pu) Object.assign(ing, { packQty: pq, packUnit: pu }); else { delete ing.packQty; delete ing.packUnit; }
        Object.assign(ing, { store: d.store, isLocal: !!d.isLocal, location: d.location || '' });
        setAisleAt(ing, d.store, d.aisle);
        if (!it.checked) {
          const pk = packInfo(ing, it.qty, it.unit);
          Object.assign(it, { packs: pk ? pk.packs : null, buyQty: pk ? pk.buyQty : null, buyUnit: pk ? pk.buyUnit : null });
        }
        // Bought only counts when it was edited here; untouched, it follows the (possibly new) suggestion.
        const sugg = boughtOf({ ...it, boughtQty: null }) || {}, bq = Number(d.boughtQty) > 0 ? Number(d.boughtQty) : null;
        const bu = String(d.boughtUnit || '').trim() || sugg.unit, shown = m.boughtShown || {};
        if (bq !== shown.qty || bu !== (shown.unit || sugg.unit)) {
          if (bq && (bq !== sugg.qty || bu !== sugg.unit)) Object.assign(it, { boughtQty: bq, boughtUnit: bu }); else { delete it.boughtQty; delete it.boughtUnit; }
        }
        // A price typed here is what this line cost: it sets the ingredient's per-pack (or last) price.
        // An untouched price leaves the ingredient's price alone, even if Bought changed.
        const priceEdited = hasNum(d.price) && Number(d.price) !== Number(m.priceShown);
        it.price = d.price;
        if (priceEdited) {
          const b = boughtOf(it), pack = Number(ing.packQty) > 0 && norm(1, ing.packUnit);
          if (pack && b && norm(1, b.unit).unit === pack.unit) {
            const packsBought = norm(b.qty, b.unit).qty / norm(ing.packQty, ing.packUnit).qty;
            ing.packPrice = round(Number(d.price) / Math.max(packsBought, 0.001), 2);
          } else ing.lastPrice = Number(d.price);
          const u = b && unitPrice(d.price, b.qty, b.unit);
          if (u) ing.unitPrice = { unit: u.unit, per: round(u.per, 6) };
        }
        put('ingredients', ing);
        // The flavour bought: kept on the line, and remembered as the one to expect next time.
        const f = flavoursOf(ing).length ? String(d.flavour || '').trim() : '';
        if (f) { it.flavour = f; ing.lastFlavour = f; addFlavour(ing, f); } else delete it.flavour;
        // Already ticked and the amount (or flavour) bought changed: the larder follows.
        if (it.checked) {
          const b = boughtOf(it), a = it.pantryAdded;
          if (!a || !b || a.qty !== b.qty || a.unit !== b.unit || (a.flavour || '') !== boughtFlavour(it)) { larderOut(it); larderIn(it); }
        }
        S.pantryItems.filter(p => p.ingredientId === ing.id && !p.location && ing.location).forEach(p => { p.location = ing.location; put('pantryItems', p); });
      } else {
        Object.assign(it, { qty: d.qty, unit: d.unit, price: d.price });
        // A typed name that matches an ingredient takes that ingredient's details.
        const known = ingByName(d.text);
        Object.assign(it, known ? { ingredientId: known.id, text: null } : { text: d.text.trim(), store: d.store, isLocal: !!d.isLocal });
        if (!known) setAisleAt(it, d.store, d.aisle);
        if (known && hasNum(d.price)) {
          known.lastPrice = Number(d.price);
          const u = unitPrice(d.price, d.qty, d.unit);
          if (u) known.unitPrice = { unit: u.unit, per: round(u.per, 6) };
          put('ingredients', known);
        }
      }
      put('shoppingItems', it); closeModal();
    },
    'delete-item'() {
      const it = byId('shoppingItems', ui.modal.id), name = itemInfo(it).name;
      closeModal();
      // Hand-added lines go. Lines from the plan are marked removed instead, so Regenerate doesn't bring them back.
      const was = clone(it);
      if (it.checked) { larderOut(it); it.checked = false; }
      if (it.manual) remove('shoppingItems', it.id); else { it.removed = true; put('shoppingItems', it); }
      render();
      toast(`${name} removed from the list`, 5000, { label: 'Undo', run: () => {
        const back = clone(was);
        delete back.pantryAdded;
        if (back.checked) larderIn(back);
        put('shoppingItems', back); render();
      } });
    },

    // Pantry
    'pantry-step'(el) {
      const p = byId('pantryItems', el.dataset.id);
      p.qty = Math.max(0, round((Number(p.qty) || 0) + Number(el.dataset.d), 2)); put('pantryItems', p); render();
    },
    'edit-pantry'(el) {
      const p = byId('pantryItems', el.dataset.id), ing = byId('ingredients', p.ingredientId) || {};
      openModal({ type: 'pantry', id: p.id, draft: { ...clone(p), location: locOf(p), keepQty: ing.keepQty || null, keepUnit: ing.keepUnit || p.unit } });
    },
    'add-pantry'() { openModal({ type: 'pantry', id: null, draft: { name: '', qty: null, unit: STANDARD_UNITS[0], location: '' } }); },
    'save-pantry'() {
      const m = ui.modal, d = m.draft;
      if (m.id) {
        const p = byId('pantryItems', m.id), loc = d.location || '', f = String(d.flavour || '').trim();
        const same = S.pantryItems.find(x => x !== p && x.ingredientId === p.ingredientId && locOf(x) === loc && flv(x) === f && norm(1, x.unit).unit === norm(1, d.unit || p.unit).unit);
        if (same && (loc !== locOf(p) || f !== flv(p))) {        // moved (or relabelled) to a row that's already there: merge
          same.qty = round((Number(same.qty) || 0) + norm(Number(d.qty) || 0, d.unit || p.unit).qty / norm(1, same.unit).qty, 3);
          mergeDates(same, d); put('pantryItems', same); remove('pantryItems', p.id);
        } else {
          Object.assign(p, { qty: d.qty || 0, unit: d.unit, location: loc });
          if (f) p.flavour = f; else delete p.flavour;
          for (const k of ['useBy', 'bestBefore']) if (isYmd(d[k])) p[k] = d[k]; else delete p[k];
          put('pantryItems', p);
        }
        addFlavour(byId('ingredients', p.ingredientId), f);
        setKeep(byId('ingredients', p.ingredientId), d);
        return closeModal();
      }
      const name = String(d.name || '').trim();
      if (!name) return toast('Which item?');
      let ing = ingByName(name);
      if (!ing) { ing = { name, defaultUnit: d.unit || 'each', store: settings.stores[settings.stores.length - 1] || '', aisle: '', isLocal: false, lastPrice: null }; put('ingredients', ing); }
      const unit = d.unit || ing.defaultUnit || 'each';
      if (d.location && !ing.location) { ing.location = d.location; put('ingredients', ing); }
      const f = flavoursOf(ing).length ? String(d.flavour || '').trim() : '';
      pantryAdd(ing.id, d.qty || 0, unit, d.location || ing.location || '', f, datesOf(d));
      addFlavour(ing, f);
      setKeep(ing, d);
      closeModal();
    },
    'delete-pantry'() { remove('pantryItems', ui.modal.id); closeModal(); },
    'move-open'(el) {
      const x = byId('pantryItems', el.dataset.id), have = Number(x.qty) || 0;
      openModal({ type: 'move', id: x.id, n: have >= 1 ? 1 : have });
    },
    'move-step'(el) {
      const m = ui.modal, x = byId('pantryItems', m.id);
      m.n = Math.min(Number(x.qty) || 0, Math.max(0, round((Number(m.n) || 0) + Number(el.dataset.d), 3)));
      renderModal();
    },
    'move-all'() { ui.modal.n = Number(byId('pantryItems', ui.modal.id).qty) || 0; renderModal(); },
    'move-to'(el) {
      const m = ui.modal, x = byId('pantryItems', m.id), to = el.dataset.loc, have = Number(x.qty) || 0;
      const n = Math.min(have, Number(m.n) || 0);
      if (!(n > 0)) return toast('How many?');
      if (isPortion(x)) {
        // Portions keep their cook date, so the fridge's eat-or-freeze warning still counts from the cook.
        shrinkPortionRow(x, n); addPortions(x.recipeId, n, to, x.cookedOn || '');
      } else {
        // Joins the row already there, if any. A row moved in full goes, rather than staying as "run out".
        const unit = x.unit;
        if (n >= have) remove('pantryItems', x.id); else { x.qty = round(have - n, 3); put('pantryItems', x); }
        pantryAdd(x.ingredientId, n, unit, to, flv(x), datesOf(x));
      }
      closeModal();
      toast(`Moved ${fmtQty(n, isPortion(x) ? (n === 1 ? 'portion' : 'portions') : x.unit)} to ${to}`);
    },
    baked() { const ing = homeIngredient('sourdough', 'Sourdough', 'loaf'); pantryAdd(ing.id, 1, 'loaf'); toast('+1 sourdough loaf'); render(); },
    eggs() { openModal({ type: 'eggs' }); },
    'add-eggs'(el) { const ing = homeIngredient('eggs', 'Eggs', 'each'); pantryAdd(ing.id, Number(el.dataset.n), 'each'); toast(`+${el.dataset.n} eggs`); closeModal(); },

    // Recipes
    'recipe-tag'(el) { ui.recipeTag = el.dataset.tag; render(); },
    'new-recipe'() {
      openModal({ type: 'recipe', id: null, draft: { name: '', servings: 1, proteinPerServingG: null, lactose: 'none', tags: [], method: '', ingredients: [{ name: '', qty: null, unit: '' }] } });
    },
    'edit-recipe'(el) {
      if (isViewer()) return openModal({ type: 'recipeView', id: el.dataset.id });
      const r = byId('recipes', el.dataset.id);
      const draft = { ...clone(r), ingredients: r.ingredients.map(x => ({ name: ingName(x.ingredientId), qty: x.qty, unit: x.unit })) };
      openModal({ type: 'recipe', id: r.id, draft });
    },
    'toggle-tag'(el) {
      const tags = ui.modal.draft.tags, t = el.dataset.tag;
      ui.modal.draft.tags = tags.includes(t) ? tags.filter(x => x !== t) : [...tags, t];
      renderModal();
    },
    'add-ing'() { ui.modal.draft.ingredients.push({ name: '', qty: null, unit: '' }); renderModal(); },
    'del-ing'(el) { ui.modal.draft.ingredients.splice(Number(el.dataset.i), 1); renderModal(); },
    'save-recipe'() {
      const m = ui.modal, d = m.draft;
      if (!String(d.name || '').trim()) return toast('Give the recipe a name');
      let created = 0;
      const ingredients = d.ingredients.filter(x => String(x.name || '').trim()).map(x => {
        let ing = ingByName(x.name);
        if (!ing) {
          ing = { name: x.name.trim(), defaultUnit: x.unit || 'g', store: settings.stores[settings.stores.length - 1] || '', aisle: '', isLocal: false, lastPrice: null };
          put('ingredients', ing); created++;
        }
        return { ingredientId: ing.id, qty: Number(x.qty) || 0, unit: (x.unit || ing.defaultUnit || '').trim() };
      });
      const r = m.id ? byId('recipes', m.id) : {};
      Object.assign(r, { name: d.name.trim(), servings: Number(d.servings) || 1, proteinPerServingG: d.proteinPerServingG, lactose: d.lactose, tags: d.tags, method: d.method || '', ingredients });
      const nb = String(d.nightBefore || '').trim();
      if (nb) r.nightBefore = nb; else delete r.nightBefore;
      if (d.eatFrozen) r.eatFrozen = true; else delete r.eatFrozen;
      put('recipes', r); closeModal();
      if (created) toast(`${created} new ingredient${created > 1 ? 's' : ''}: set the store in Ingredients`);
    },
    'delete-recipe'() {
      const id = ui.modal.id;
      const used = S.weekPlans.some(p => planItems(p).some(({ x }) => x.recipeId === id));
      if (!confirm(used ? 'This recipe is in a week plan or template. Delete it anyway?' : 'Delete this recipe?')) return;
      remove('recipes', id); closeModal();
    },
    'edit-ingredient'(el) { const i = byId('ingredients', el.dataset.id); openModal({ type: 'ingredient', id: i.id, draft: { ...clone(i), aisle: aisleAt(i, i.store).aisle, flavoursText: flavoursOf(i).join('\n'), proteinIn: hasNum(i[proteinField(i)]) ? Number(i[proteinField(i)]) : null } }); },
    'save-ingredient'() {
      const m = ui.modal, d = m.draft, i = byId('ingredients', m.id);
      if (!String(d.name || '').trim()) return toast('Name it');
      const clash = ingByName(d.name);
      if (clash && clash.id !== i.id) return toast('Another ingredient already has that name');
      Object.assign(i, { name: d.name.trim(), store: d.store, defaultUnit: (d.defaultUnit || '').trim(), lastPrice: d.lastPrice, isLocal: !!d.isLocal, location: d.location || '' });
      setAisleAt(i, d.store, d.aisle);
      const fl = [...new Map(String(d.flavoursText || '').split('\n').map(x => x.trim()).filter(Boolean).map(x => [x.toLowerCase(), x])).values()];
      if (fl.length) i.flavours = fl; else { delete i.flavours; delete i.lastFlavour; }
      const pq = Number(d.packQty) > 0 ? Number(d.packQty) : null, pu = String(d.packUnit || '').trim();
      if (pq && pu) Object.assign(i, { packQty: pq, packUnit: pu, packPrice: hasNum(d.packPrice) ? Number(d.packPrice) : null });
      else { delete i.packQty; delete i.packUnit; }
      if (d.cookFromFrozen) i.cookFromFrozen = true; else delete i.cookFromFrozen;
      if (WHOLE_STEP[d.useWhole]) i.useWhole = d.useWhole; else delete i.useWhole;
      delete i.proteinPer100g; delete i.proteinEach;
      if (hasNum(d.proteinIn) && Number(d.proteinIn) >= 0) i[proteinField(i)] = Number(d.proteinIn);
      delete i.flavoursText; delete i.proteinIn;
      put('ingredients', i); closeModal();
    },
    'delete-ingredient'() {
      const id = ui.modal.id;
      if (S.recipes.some(r => r.ingredients.some(x => x.ingredientId === id)) || S.pantryItems.some(p => p.ingredientId === id)
        || S.weekPlans.some(p => planItems(p).some(({ x }) => x.ingredientId === id)))
        return toast('Used in a recipe, a meal plan or the larder; remove it there first');
      if (!confirm('Delete this ingredient?')) return;
      remove('ingredients', id); closeModal();
    },

    // Settings & data
    async 'enable-notify'() {
      try { await Notification.requestPermission(); } catch (e) { /* ignore */ }
      render(); checkReminders();
    },
    ics() {
      const { text, n } = remindersIcs();
      if (!n) return toast('No reminders in the next 7 days');
      download(`meal-planner-reminders-${ui.today}.ics`, text, 'text/calendar'); toast(`${n} reminders exported`);
    },
    export() { exportFiles().forEach((f, i) => setTimeout(() => download(f.name, f.text, f.type), i * 400)); toast('Exporting 3 files'); },
    async share() {
      try { await navigator.share({ files: shareFiles(), title: `Meal and Shopping Planner export ${ui.today}` }); }
      catch (e) { if (e.name !== 'AbortError') toast('Share failed: ' + e.message); }
    },

    'show-recipe'(el) { openModal({ type: 'recipeView', id: el.dataset.id, cook: Number(el.dataset.cook) || null, why: el.dataset.why || '' }); },
    'drive-role'(el) {
      const toViewer = el.dataset.value === 'viewer';
      if (toViewer === isViewer()) return;
      if (toViewer) {
        if (!confirm("Make this device view-only?\n\nIt will show your phone's data from Drive, replacing everything stored on this device, and it will never write to Drive.\n\nDon't do this on your main phone.")) return;
        clearTimeout(outboxTimer);
        dset({ viewer: true, dirty: false, viewMod: null, viewExportedAt: null });
        drive.pending = []; drive.error = '';
        render(); renderDriveChip();
        if (driveReady()) { loadGis().catch(() => {}); if (signedIn()) syncNow({ force: true, report: true }); }
      } else {
        if (!confirm('Make this the main device?\n\nIt will read the inbox and save its data to the outbox, replacing latest.json. Only your phone should be the main device.')) return;
        dset({ viewer: false, viewMod: null });
        drive.error = '';
        render(); renderDriveChip();
      }
    },

    // Google Drive
    drive() {
      if (!isViewer() && drive.pending.length && signedIn()) return openModal({ type: 'inbox' });
      driveTap({ openInbox: true, report: true });
    },
    'drive-sync'() { driveTap({ openInbox: true, report: true }); },
    'drive-find'() {
      const find = async () => {
        try {
          const found = await findFolders();
          if (!found) { toast("Couldn't find meal-planner-data with inbox and outbox folders in your Drive"); return; }
          dset({ ...found }); drive.pending = []; drive.error = '';
          render(); renderDriveChip();
          toast('Found your Drive folders');
          syncNow(isViewer() ? { force: true, report: true } : { openInbox: true, report: true });
        } catch (e) { toast('Search failed: ' + e.message); }
      };
      if (signedIn()) return find();
      signIn().then(find, e => { if (!/Loading/.test(e.message)) toast(e.message); });
    },
    'drive-test'() {
      const test = async () => {
        const d = dget();
        try {
          const inbox = await listFolder(d.inboxId);
          await listFolder(d.outboxId);
          dset({ dirty: true }); await flushOutbox();
          if (drive.error) throw new Error(drive.error);
          toast(`Connected: ${inbox.length} file${inbox.length === 1 ? '' : 's'} in the inbox, latest.json saved to the outbox`);
          await syncNow({ openInbox: true });
        } catch (e) { drive.error = e.message; toast('Test failed: ' + e.message); }
        render();
      };
      if (signedIn()) return test();
      signIn().then(test, e => { if (!/Loading/.test(e.message)) toast(e.message); render(); });
    },
    'drive-write'() { dset({ dirty: true }); flushOutbox().then(() => { toast(drive.error || 'Saved to Drive'); render(); }); },
    'drive-signout'() { signOut(); toast('Signed out of Google'); render(); renderDriveChip(); },
    'hh-find'() {
      withSignIn(async () => {
        const id = await findHousehold();
        if (!id) { toast(`No "${HH_FOLDER}" folder found. Has the other person invited you yet?`, 5000); return; }
        startSharing(id, false);
      });
    },
    'hh-create'() {
      withSignIn(async () => {
        const r = await api(`${DRIVE_API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: HH_FOLDER, mimeType: 'application/vnd.google-apps.folder' }) });
        startSharing((await r.json()).id, true);
      });
    },
    'hh-invite'() {
      const email = String(ui.hhEmail || '').trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return toast('Enter their email address');
      withSignIn(async () => {
        try {
          await api(`${DRIVE_API}/files/${dget().hhId}/permissions?sendNotificationEmail=true`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }) });
          ui.hhEmail = ''; render();
          toast(`Invited ${email}. On their phone: Settings → Find our shared folder`, 6000);
        } catch (e) { toast(`Couldn't invite: ${e.message}. Share "${HH_FOLDER}" from the Drive app instead.`, 6000); }
      });
    },
    'hh-sync'() { withSignIn(() => hhSync({ force: true, report: true }).then(() => render())); },
    'hh-stop'() {
      if (!confirm("Stop sharing on this phone?\n\nEverything stays on this phone, and the other phone keeps its copy. Changes just stop going between them.")) return;
      clearTimeout(hhTimer);
      dset({ hhId: '', hhFile: null, hhSeen: {}, hhPeers: {}, hhDirty: false, hhOwner: false });
      hh.error = ''; render(); renderDriveChip(); toast('Stopped sharing');
    },
    async 'inbox-apply'(el) {
      const item = drive.pending[Number(el.dataset.i)];
      if (!item || item.error) return;
      try { await applyInboxItem(item); toast(`Applied: ${item.plan.summary}`); }
      catch (e) { toast('Apply failed: ' + e.message); }
      renderDriveChip();
      if (drive.pending.length) renderModal(); else closeModal();
    },
    'inbox-skip'(el) {
      const item = drive.pending[Number(el.dataset.i)];
      if (!item) return;
      remember('skipped', item.key);
      drive.pending = drive.pending.filter(x => x !== item);
      renderDriveChip();
      if (drive.pending.length) renderModal(); else closeModal();
    },
  };

  // ---------- toast ----------
  let toastTimer;
  // An optional action ({ label, run }) shows as a button on the toast (Undo), for as long as the toast is up.
  function toast(msg, ms = 3000, action = null) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('has-action', !!action);
    if (action) {
      const b = document.createElement('button');
      b.className = 'toast-action'; b.type = 'button'; b.textContent = action.label;
      b.addEventListener('click', e => { e.stopPropagation(); t.classList.remove('show'); clearTimeout(toastTimer); action.run(); });
      t.append(' ', b);
    }
    t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  // ---------- events ----------
  const VIEWER_OK = new Set(['view', 'menu', 'close-modal', 'day', 'goto-week', 'week', 'shop-week', 'hide-ticked', 'shop-fold-all', 'recipe-tag',
    'edit-recipe', 'edit-slot', 'show-recipe', 'drive', 'drive-sync', 'drive-find', 'drive-signout', 'drive-role', 'export', 'share', 'ics', 'enable-notify']);
  // ---------- gestures ----------
  // Hold a button with data-hold for its second action. Swipe sideways on Today to change day,
  // or right on a shopping item to tick it. Buttons stay as the visible way to do the same things.
  let hold = null, swipe = null, eatClick = false;
  const cancelHold = () => { if (hold) { clearTimeout(hold.t); hold = null; } };
  document.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    eatClick = false;
    const h = e.target.closest('[data-hold]');
    if (h && !h.disabled && !isViewer()) {
      hold = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
        hold = null; eatClick = true;
        if (navigator.vibrate) navigator.vibrate(15);
        if (actions[h.dataset.hold]) actions[h.dataset.hold](h);
      }, 450) };
    }
    if (ui.modal || e.clientX < 24 || e.clientX > innerWidth - 24) return; // leave screen edges to the phone's back gesture
    const row = ui.view === 'shop' && !isViewer() && e.target.closest('.shop-row');
    if (row) swipe = { kind: 'tick', el: row.querySelector('.shop-item'), x: e.clientX, y: e.clientY, active: false };
    else if (ui.view === 'today' && e.target.closest('#app')) swipe = { kind: 'day', el: $('#app'), x: e.clientX, y: e.clientY, active: false };
  });
  document.addEventListener('pointermove', e => {
    if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) cancelHold();
    if (!swipe) return;
    const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
    if (!swipe.active) {
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { swipe = null; return; } // it's a scroll
      if (Math.abs(dx) < 12) return;
      swipe.active = true; cancelHold();
    }
    swipe.el.style.transition = 'none';
    swipe.el.style.transform = `translateX(${swipe.kind === 'day' ? dx * 0.35 : Math.max(0, Math.min(dx, 120))}px)`;
  });
  function endSwipe(e) {
    cancelHold();
    const sw = swipe; swipe = null;
    if (!sw || !sw.active) return;
    eatClick = true;
    const dx = e && e.type === 'pointerup' ? e.clientX - sw.x : 0, el = sw.el;
    el.style.transition = 'transform .16s ease, opacity .16s ease';
    if (sw.kind === 'day' && Math.abs(dx) > 70) {
      const d = dx < 0 ? 1 : -1;
      el.style.transform = `translateX(${-d * 60}px)`; el.style.opacity = '0';
      setTimeout(() => {
        ui.date = addDays(ui.date, d); render();
        el.style.transition = 'none'; el.style.transform = `translateX(${d * 60}px)`;
        void el.offsetWidth;
        el.style.transition = 'transform .18s ease, opacity .18s ease'; el.style.transform = ''; el.style.opacity = '';
      }, 160);
    } else if (sw.kind === 'tick' && dx > 70) {
      el.style.transform = '';
      actions.tick(el);
    } else el.style.transform = '';
  }
  document.addEventListener('pointerup', endSwipe);
  document.addEventListener('pointercancel', () => endSwipe(null));
  // A hold or swipe shouldn't also count as a tap.
  document.addEventListener('click', e => { if (eatClick) { eatClick = false; e.stopPropagation(); e.preventDefault(); } }, true);
  document.addEventListener('contextmenu', e => { if (e.target.closest('[data-hold]')) e.preventDefault(); });

  document.addEventListener('click', e => {
    const el = e.target.closest('[data-action]');
    if (el && isViewer() && !VIEWER_OK.has(el.dataset.action)) { toast('View-only device: make changes on your phone'); return; }
    if (el && !el.disabled && actions[el.dataset.action]) actions[el.dataset.action](el, e);
    else if (e.target.id === 'modal') closeModal();
  });
  function onField(e) {
    const el = e.target;
    if (el.dataset.m && ui.modal) {
      const v = el.type === 'checkbox' ? el.checked : el.dataset.type === 'num' ? (el.value === '' ? null : Number(el.value)) : el.value;
      setPath(ui.modal, el.dataset.m, v);
      // The unit price follows the amount and price as they're typed (no redraw, so the keyboard stays up).
      const up = ui.modal.type === 'item' && $('#modal .unit-price');
      const pc = ui.modal.type === 'recipe' && $('#modal .protein-calc');
      if (pc && /^draft\.(servings|ingredients\.\d+\.(name|qty|unit))$/.test(el.dataset.m)) pc.textContent = draftCalcText(ui.modal.draft);
      if (up && /^draft\.(price|qty|unit|boughtQty|boughtUnit)$/.test(el.dataset.m)) {
        const d = ui.modal.draft;
        up.innerHTML = unitPriceLine(d, d.ingredientId && byId('ingredients', d.ingredientId));
      }
      // Selects always redraw the sheet; text fields only when a hook filled in another field.
      // Redraw after the tap that caused the change has moved focus, then put focus back.
      if (e.type === 'change' && el.dataset.rerender !== undefined && (onModalChange(el.dataset.m) || el.tagName === 'SELECT')) {
        setTimeout(() => {
          const f = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.m : null;
          renderModal();
          const back = f && document.querySelector(`#modal [data-m="${f}"]`);
          if (back) back.focus();
        });
      }
    } else if (el.id === 'ing-q' && ui.modal && e.type === 'input') {
      ui.modal.iq = el.value; $('#ing-list').innerHTML = ingRows(ui.modal);
    } else if (el.id === 'pick-q' && ui.modal && e.type === 'input') {
      // Input only: redrawing on blur's change event would swap the list out from under the tap.
      ui.modal.q = el.value; $('#pick-list').innerHTML = pickRows(ui.modal);
    } else if (el.id === 'recipe-scale' && ui.modal && ui.modal.type === 'recipeView') {
      // Only the scaled cells change, so the box keeps focus (and the keyboard stays up) while typing.
      const m = ui.modal, r = byId('recipes', m.id);
      m.scale = el.value === '' ? null : Number(el.value);
      document.querySelectorAll('#modal td.scaled').forEach(td => { td.innerHTML = `<b>${recipeAmt(r, r.ingredients[td.dataset.i], m.scale, true)}</b>`; });
    } else if (el.id === 'recipe-q') {
      ui.recipeQuery = el.value; $('#recipe-list').innerHTML = recipeList();
    } else if (el.id === 'larder-q') {
      ui.larderQuery = el.value; $('#larder-body').innerHTML = larderBody();
      larderSearching(!!el.value.trim() || document.activeElement === el);
    }
  }
  document.addEventListener('input', onField);
  document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.suggest) showSuggest(e.target); });
  // The flavour box lists the ingredient's flavours as soon as it's tapped (there are only a few).
  document.addEventListener('focusin', e => { if (e.target.dataset && e.target.dataset.suggest === 'flavour') showSuggest(e.target); });
  // Tapping a suggestion mustn't take focus from the field first (its change event would redraw the sheet mid-tap).
  document.addEventListener('mousedown', e => { if (e.target.closest && e.target.closest('.suggest')) e.preventDefault(); });
  // Suggestions go away when you move to another field.
  // While searching the Larder (box focused or holding text), the heading and buttons step aside so results show
  // above the phone's keyboard.
  const larderSearching = on => { const l = $('#larder'); if (l) l.classList.toggle('searching', on); };
  document.addEventListener('focusin', e => { if (e.target.id === 'larder-q') { larderSearching(true); window.scrollTo(0, 0); } });
  document.addEventListener('focusout', e => { if (e.target.id === 'larder-q') larderSearching(!!e.target.value.trim()); });
  document.addEventListener('focusin', e => {
    document.querySelectorAll('.suggest').forEach(x => { if (!x.contains(e.target) && x.previousElementSibling !== e.target) x.remove(); });
  });
  // <details> toggles don't bubble, so listen in the capture phase.
  document.addEventListener('toggle', e => {
    const el = e.target;
    if (el.classList && el.classList.contains('larder-loc') && !el.hasAttribute('data-search')) setLarderOpen(el.dataset.loc, el.open);
    if (el.classList && el.classList.contains('shop-store')) setShopOpen(el.dataset.store, el.open);
  }, true);
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.change === 'import' && el.files[0]) { importFile(el.files[0]); el.value = ''; return; }
    if (el.dataset.hh) {
      if (el.dataset.hh === 'hhWho') { dset({ hhWho: el.value.trim().slice(0, 40) }); if (hhReady()) { dset({ hhDirty: true }); flushHousehold(); } return; }
      const v = el.value.trim().replace(/^.*\/folders\//, '').replace(/[?#].*$/, '');
      if (!v) return;
      if (!FOLDER_RE.test(v)) { toast("That doesn't look like a Drive folder link"); return; }
      startSharing(v, false);
      return;
    }
    if (el.dataset.hhEmail != null) { ui.hhEmail = el.value.trim(); return; }
    if (el.dataset.drive) {
      const v = el.value.trim().replace(/^.*\/folders\//, '').replace(/[?#].*$/, '');   // accept a pasted folder link too
      if (v && !FOLDER_RE.test(v)) { toast("That doesn't look like a Drive folder ID"); return; }
      dset({ [el.dataset.drive]: v }); drive.pending = [];
      if (driveReady()) loadGis().catch(() => {});
      render(); renderDriveChip();
      return;
    }
    if (el.dataset.flavourLog) {
      const l = byId('mealLogs', el.dataset.flavourLog), rec = l && usedRecord(l);
      if (!rec || isViewer()) { render(); return; }
      switchFlavour(rec, el.dataset.ing, el.value);
      if (rec === l) put('mealLogs', l); else put('weekPlans', locateDay(l.date).plan);
      render(); toast(`Took ${el.value || 'it'} instead`);
      return;
    }
    if (el.dataset.runOut != null) {
      if (isViewer()) { render(); return; }
      if (el.checked) settings.buyRunOut = true; else delete settings.buyRunOut;
      saveSettings();
      // A list already made for this week or later is updated straight away.
      if (ui.shopWeek >= mondayOf(ui.today) && listFor(ui.shopWeek).length) toast(`${generateShopping(ui.shopWeek)} items, ticks kept`);
      render();
      return;
    }
    if (el.dataset.shopAt) {
      if (isViewer()) { render(); return; }
      settings.shopAt = { ...(settings.shopAt || {}), [el.dataset.shopAt]: el.value };
      saveSettings(); render();
      return;
    }
    if (el.dataset.setting) {
      if (isViewer()) { render(); return; }
      const k = el.dataset.setting;
      let v = el.value.trim();
      if (k === 'stores' || k === 'locations') v = v.split('\n').map(s => s.trim()).filter(Boolean);
      else if (k === 'branches') {
        // "Supermarket: Mundaring, Kalamunda", one store per line; a store needs two branches to count.
        v = {};
        for (const line of el.value.split('\n')) {
          const at = line.indexOf(':'), store = line.slice(0, at).trim();
          const list = [...new Set(line.slice(at + 1).split(',').map(s => s.trim()).filter(Boolean))];
          if (at > 0 && store && list.length > 1) v[store] = list;
        }
      } else if (el.type === 'number') v = v === '' ? null : Number(v);
      if (k === 'proteinTargetGPerKg' && !(v > 0)) v = DEFAULT_SETTINGS.proteinTargetGPerKg;
      setPath(settings, k, v); saveSettings(); render();
      return;
    }
    onField(e);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { flushOutbox(); flushHousehold(); return; }
    const t = todayStr();
    if (t !== ui.today) { if (ui.date === ui.today) ui.date = t; ui.today = t; if (!ui.modal) render(); }
    checkReminders();
    if (!signedIn()) quietSignIn();
    else if (Date.now() - drive.lastCheck > 5 * 60000) syncNow();
    else if (hhReady()) hhSync();
    else if (nowDocDue()) { dset({ dirty: true }); flushOutbox(); }
    renderDriveChip();
  });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('pagehide', () => { flushOutbox(); flushHousehold(); });

  // ---------- start ----------
  (async () => {
    try {
      db = await openDb();
      if (!(await getAll('settings')).length) await firstRun();
      await loadAll();
      ui.shopWeek = shopListWeek();
    } catch (e) {
      $('#app').innerHTML = `<div class="card"><h2>Can't open storage</h2><p class="muted">${esc(e.message)}</p></div>`;
      return;
    }
    if (!TEST && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    render();
    renderDriveChip();
    // Google's sign-in script is only fetched once Drive has been set up on this device.
    helperReturn(location.hash).then(() => {
      if (!syncReady() || !navigator.onLine) return;
      if (useHelper() && authKey()) { quietSignIn(); loadGis().catch(() => {}); }
      else loadGis().then(quietSignIn, () => {});
    });
    checkReminders();
    setInterval(checkReminders, 30000);
    setInterval(renderDriveChip, 60000);
    setInterval(() => { if (isViewer() && !document.hidden) syncNow(); }, 5 * 60000);
    // A shared household checks the other phone's file every 20 seconds while the app is open.
    setInterval(() => { if (hhReady() && !document.hidden && Date.now() - hh.lastPull >= HH_POLL - 1000) { if (signedIn()) hhSync(); else quietSignIn(); } }, HH_POLL);
    if (!TEST && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    if (TEST) {
      window.__mp = {
        ready: true, ui, S, today: () => ui.today, shopListWeek: () => shopListWeek(), nowDoc: () => nowDocHtml(), alloc: week => weekAlloc(week),
        go(date) { ui.modal = null; ui.view = 'today'; ui.date = date; render(); },
        week(weekStart) { ui.modal = null; ui.view = 'week'; ui.week = weekStart; render(); },
        shop(weekStart) { ui.modal = null; ui.view = 'shop'; ui.shopWeek = weekStart; render(); },
        helperNav: () => helperNav, helperReturn, quietSignIn, signedIn: () => signedIn(),
        forgetToken() { drive.token = null; drive.expires = 0; saveToken(); },
      };
    }
  })();
})();
