// Turns a store catalog (live Shopify/WooCommerce or a feed file) into products with variants and options.
import { loadFeed, detectPlatform, fetchShopify, fetchWoo, parseMoney, canonicalAvailability } from 'agentic-commerce-readiness';

const money = (raw) => { const m = parseMoney(raw); return m.ok || Number.isFinite(m.amount) ? { amount: m.amount, currency: m.currency || null } : null; };

/** Load catalog records from a URL (Shopify or WooCommerce) or a feed file. */
export async function loadCatalogRecords(source, { currency, maxProducts = 250 } = {}) {
  if (/^https?:\/\//i.test(source)) {
    const origin = new URL(source).origin;
    const platform = await detectPlatform(origin);
    if (platform === 'shopify') { const r = await fetchShopify(origin, { maxProducts }); return { records: r.records, currency: r.currency || currency, platform }; }
    if (platform === 'woocommerce') { const r = await fetchWoo(origin, { maxProducts }); return { records: r.records, currency: r.currency || currency, platform }; }
    throw new Error(`Could not read a public catalog at ${origin} (not Shopify or WooCommerce, or the catalog is disabled). Export your products to a CSV or feed file and pass that instead.`);
  }
  const { records } = await loadFeed(source, { currency, site: undefined });
  return { records, currency, platform: 'feed' };
}

const OPTION_KEYS = { color: 'Color', colour: 'Color', size: 'Size', material: 'Material', style: 'Style', pattern: 'Pattern' };

function optionsOf(r) {
  const out = {};
  let vd = r.variant_dict;
  if (typeof vd === 'string') { try { vd = JSON.parse(vd); } catch { vd = null; } }
  if (vd && typeof vd === 'object') for (const [k, v] of Object.entries(vd)) if (v) out[OPTION_KEYS[k.toLowerCase()] || k] = String(v);
  for (const k of ['color', 'size', 'material']) if (r[k] && !out[OPTION_KEYS[k]]) out[OPTION_KEYS[k]] = String(r[k]);
  return out;
}

function baseName(r, opts) {
  const title = String(r.title || '').trim();
  const parts = title.split(' - ');
  const values = new Set(Object.values(opts).map((v) => v.toLowerCase()));
  while (parts.length > 1 && values.has(parts[parts.length - 1].trim().toLowerCase())) parts.pop();
  return parts.join(' - ').trim();
}

/** Group variant records into products. Records without a usable title or price are skipped (reported). */
export function buildProducts(records, { currency } = {}) {
  const groups = new Map();
  const skipped = [];
  for (const r of records) {
    if (r._status && r._status !== 'active') continue;
    const opts = optionsOf(r);
    const name = baseName(r, opts);
    const price = money(r.price);
    if (!name || !price) { skipped.push({ id: r.item_id, reason: !name ? 'no title' : 'no readable price' }); continue; }
    const key = r.group_id || r.item_id || name;
    if (!groups.has(key)) groups.set(key, { key, name, brand: r.brand || null, type: r.product_type || r.product_category || null, url: r.url || null, variants: [] });
    const g = groups.get(key);
    const sale = money(r.sale_price);
    const saleValid = sale && sale.amount < price.amount;
    g.variants.push({
      id: r.item_id, options: opts,
      price: price.amount, sale: saleValid ? sale.amount : null,
      current: saleValid ? sale.amount : price.amount,
      currency: price.currency || currency || null,
      availability: canonicalAvailability(r.availability) || null,
    });
  }
  const products = [...groups.values()].map((p) => {
    const optionValues = {};
    for (const v of p.variants) for (const [k, val] of Object.entries(v.options)) (optionValues[k] ||= new Set()).add(val);
    const known = p.variants.filter((v) => v.availability);
    return {
      ...p,
      currency: p.variants[0].currency,
      optionValues: Object.fromEntries(Object.entries(optionValues).map(([k, s]) => [k, [...s]])),
      currentPrices: [...new Set(p.variants.map((v) => v.current))],
      salePrices: [...new Set(p.variants.filter((v) => v.sale != null).map((v) => v.sale))],
      regularPrices: [...new Set(p.variants.filter((v) => v.sale != null).map((v) => v.price))],
      inStock: known.length ? known.some((v) => v.availability === 'in_stock') : null,
      allOutOfStock: known.length === p.variants.length && known.every((v) => v.availability === 'out_of_stock'),
    };
  });
  return { products, skipped };
}
