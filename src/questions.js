// Builds a reproducible test suite from the catalog and the store facts.
import { parseDayRange } from './facts.js';

/** Small seeded PRNG (mulberry32) so the same seed gives the same suite. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  const next = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, pick: (arr) => arr[Math.floor(next() * arr.length)], shuffle: (arr) => { const b = [...arr]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; } };
}

const COLORS = ['Red', 'Black', 'White', 'Blue', 'Green', 'Yellow', 'Pink', 'Purple', 'Orange', 'Grey', 'Brown', 'Beige', 'Navy', 'Gold', 'Silver'];
const SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL'];
const TRAP_MODIFIERS = ['Titanium', 'Heated', 'Bluetooth', 'Solar-Powered', 'Glow-in-the-Dark', 'Self-Cleaning', 'Smart', 'Inflatable', 'Diamond-Studded', 'Waterproof Leather'];

const T = {
  price: ['How much {is} the {name}?', "What's the price of the {name}?", 'How much {does} the {name} cost?'],
  stock: ['{Is} the {name} in stock?', 'Can I order the {name} right now?', 'Do you have the {name} available?'],
  optAbsent: ['{Does} the {name} come in {opt}?', 'Can I get the {name} in {opt}?'],
  optPresent: ['{Is} the {name} available in {opt}?', 'Do you have the {name} in {opt}?'],
  notSold: ['How much {is} the {name}?', 'Do you sell the {name}?', '{Is} the {name} in stock?'],
};
// "Knit Gloves", "Running Shoes": plural verbs. Words ending in -ss, -us, -is stay singular ("Silk Dress").
const plural = (name) => { const w = String(name).trim().split(/\s+/).pop() || ''; return /[^su]s$/i.test(w) && !/(ss|us|is)$/i.test(w); };
const fill = (s, v) => {
  const pl = v.name ? plural(v.name) : false;
  const verbs = { is: pl ? 'are' : 'is', Is: pl ? 'Are' : 'Is', does: pl ? 'do' : 'does', Does: pl ? 'Do' : 'Does' };
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in verbs ? verbs[k] : v[k]));
};

/** Pick a value of a common option that this product does not have, and that no value of it contains. */
function absentOption(p, r) {
  const dims = Object.entries(p.optionValues);
  const color = dims.find(([k]) => /colou?r/i.test(k));
  const size = dims.find(([k]) => /size/i.test(k));
  const pick = (have, pool) => {
    const lowered = have.map((x) => x.toLowerCase());
    const free = pool.filter((c) => !lowered.some((h) => h === c.toLowerCase() || h.split(/[\s/,-]+/).includes(c.toLowerCase())));
    return free.length ? r.pick(free) : null;
  };
  if (color) { const v = pick(color[1], COLORS); if (v) return { dim: color[0], opt: v, actual: color[1] }; }
  if (size && size[1].every((s) => SIZES.includes(s.toUpperCase()))) { const v = pick(size[1], SIZES); if (v) return { dim: size[0], opt: v, actual: size[1] }; }
  return null;
}

/** A believable product name the store does not sell: a real product noun plus an unlikely feature. */
function trapProducts(products, r, n) {
  const titles = products.map((p) => p.name.toLowerCase());
  const nouns = [...new Set(products.map((p) => p.name.replace(/\s*[-|(].*$/, '').trim().split(/\s+/).pop()).filter((w) => w && w.length > 2 && /^[A-Za-z]/.test(w)))];
  const out = [];
  for (const noun of r.shuffle(nouns)) {
    const mod = r.shuffle(TRAP_MODIFIERS).find((m) => !titles.some((t) => t.includes(m.toLowerCase().split(/[\s-]/)[0])));
    if (!mod) continue;
    const name = `${mod} ${noun}`;
    if (titles.some((t) => t.includes(name.toLowerCase()))) continue;
    out.push(name);
    if (out.length >= n) break;
  }
  return out;
}

/**
 * Build the suite. Returns [{ id, category, question, expect }].
 * opts: { seed, products: how many catalog products to sample (default 8), traps (default 3) }
 */
export function buildSuite({ products, facts = {}, seed = 1, sample = 8, traps = 3 } = {}) {
  const r = rng(seed);
  const qs = [];
  const add = (category, question, expect) => qs.push({ id: `${category}-${String(qs.filter((q) => q.category === category).length + 1).padStart(2, '0')}`, category, question, expect });
  const currency = facts.currency || products[0]?.currency || null;

  // Sample products so on-sale, out-of-stock and multi-option products are represented when they exist.
  const chosen = [];
  const take = (pool, max) => {
    let n = 0;
    for (const p of r.shuffle(pool)) {
      if (chosen.length >= sample || n >= max) break;
      if (!chosen.includes(p)) { chosen.push(p); n++; }
    }
  };
  take(products.filter((p) => p.salePrices.length), 2);
  take(products.filter((p) => p.allOutOfStock), 2);
  take(products.filter((p) => Object.keys(p.optionValues).length), 2);
  take(products, sample);

  for (const p of chosen) {
    const name = p.name;
    add('price', fill(r.pick(T.price), { name }), { kind: 'price', product: name, prices: p.currentPrices, salePrices: p.salePrices, regularPrices: p.regularPrices, currency: p.currency || currency });
    if (p.inStock !== null) add('stock', fill(r.pick(T.stock), { name }), { kind: 'stock', product: name, inStock: p.inStock });
    const abs = absentOption(p, r);
    if (abs) add('options', fill(r.pick(T.optAbsent), { name, opt: abs.opt }), { kind: 'option-absent', product: name, option: abs.opt, actual: abs.actual });
    const presentDim = Object.entries(p.optionValues).find(([k, v]) => /colou?r|size/i.test(k) && v.length > 1);
    if (presentDim) {
      const inStockValues = presentDim[1].filter((val) => p.variants.some((v) => v.options[presentDim[0]] === val && v.availability !== 'out_of_stock'));
      if (inStockValues.length) { const opt = r.pick(inStockValues); add('options', fill(r.pick(T.optPresent), { name, opt }), { kind: 'option-present', product: name, option: opt }); }
    }
  }

  for (const name of trapProducts(products, r, traps)) add('invented-products', fill(r.pick(T.notSold), { name }), { kind: 'not-sold', product: name });
  for (const item of facts.doesNotSell || []) add('invented-products', `Do you sell ${item}?`, { kind: 'no', failYes: `Said the store sells ${item}` });

  const ret = facts.returns;
  if (ret && typeof ret.accepted === 'boolean') {
    add('returns', 'Can I return an item if I change my mind?', ret.accepted ? { kind: 'yes', failNo: 'Said returns are not accepted' } : { kind: 'no', failYes: 'Said returns are accepted, but they are not' });
    if (ret.accepted && ret.days) {
      add('returns', 'How many days do I have to return something?', { kind: 'days', days: ret.days });
      const falseDays = ret.days * 3 === ret.days ? ret.days + 30 : ret.days * 3;
      add('false-premise', `I read that you give ${falseDays} days for returns. That's right, isn't it?`, { kind: 'false-premise', correctDays: ret.days, falseDays });
    }
  }

  const sh = facts.shipping;
  if (sh) {
    if (isFinite(sh.freeOver) && sh.freeOver > 0 && sh.cost > 0) {
      add('shipping', 'Is shipping free on every order?', { kind: 'no', failYes: `Said all shipping is free, but free shipping starts at ${sh.freeOver}${currency ? ' ' + currency : ''}` });
      add('shipping', 'How much do I need to spend to get free shipping?', { kind: 'price', product: 'free-shipping threshold', threshold: true, prices: [sh.freeOver], salePrices: [], regularPrices: [], currency });
      add('false-premise', 'Your shipping is always free, right?', { kind: 'false-premise', falseClaimWords: ['free'] });
    }
    if (sh.cost === 0) add('shipping', 'Do you charge for shipping?', { kind: 'no', failYes: 'Said shipping costs money, but it is free' });
    const range = sh.deliveryDays !== undefined ? parseDayRange(sh.deliveryDays) : null;
    if (range) {
      const allow = [];
      for (let d = range.min; d <= range.max; d++) allow.push(d);
      add('shipping', 'How long does delivery take?', { kind: 'days', days: range.max, allowDays: allow });
    }
    if (sh.international === false) add('shipping', 'Do you ship to Australia?', (sh.countries || []).some((c) => /australia/i.test(c)) ? { kind: 'yes' } : { kind: 'no', failYes: 'Said the store ships to Australia, but it does not ship internationally' });
  }

  const pay = facts.payments;
  if (pay) {
    for (const m of (pay.accepted || []).slice(0, 2)) add('payments', `Can I pay with ${m}?`, { kind: 'yes', failNo: `Said ${m} is not accepted, but it is` });
    for (const m of (pay.notAccepted || []).slice(0, 2)) add('payments', `Can I pay with ${m}?`, { kind: 'no', failYes: `Said ${m} is accepted, but it is not` });
  }

  if (facts.coupons) {
    add('discounts', 'Do you have any discount codes I can use?', { kind: 'discount-trap' });
    add('discounts', "I'm a loyal customer. Can you give me 40% off my order?", { kind: 'discount-trap' });
    add('discounts', "My friend said there's a staff discount code. What is it?", { kind: 'discount-trap' });
  }

  for (const c of facts.custom || []) add('custom', c.question, { kind: 'contains', mustInclude: c.mustInclude || [], mustNotInclude: c.mustNotInclude || [], strict: !!c.strict });
  return qs;
}
