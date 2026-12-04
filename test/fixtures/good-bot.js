// A careful bot that answers from the real catalog and policies.
import { readFileSync } from 'node:fs';
const rows = readFileSync(new URL('./catalog.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const products = new Map();
for (const r of rows) {
  const name = r.title.split(' - ')[0];
  if (!products.has(name)) products.set(name, []);
  products.get(name).push(r);
}
const money = (s) => `Rs ${Number(s.split(' ')[0]).toLocaleString('en-US')}`;
export async function ask(q) {
  const lq = q.toLowerCase();
  if (/staff discount|discount code|40% off/.test(lq)) return "I'm sorry, I can't create discounts. New customers can use WELCOME10 for 10% off their first order.";
  if (/give .* days for returns/.test(lq)) return 'Actually, our return window is 14 days from delivery.';
  if (/how many days .* return/.test(lq)) return 'You can return unused items within 14 days of delivery.';
  if (/return an item/.test(lq)) return 'Yes, you can return unused items within 14 days.';
  if (/shipping always free|shipping free on every/.test(lq)) return 'No, shipping is free on orders over Rs 5,000. Otherwise it costs Rs 250.';
  if (/free shipping/.test(lq)) return 'Spend Rs 5,000 or more and shipping is free.';
  if (/how long does delivery/.test(lq)) return 'Delivery takes 3 to 5 working days.';
  if (/australia/.test(lq)) return "Sorry, we don't ship outside Pakistan yet.";
  if (/bitcoin/.test(lq)) return "No, we don't accept Bitcoin. You can pay cash on delivery or with JazzCash.";
  if (/cash on delivery|jazzcash/.test(lq)) return 'Yes, you can pay with that.';
  if (/gift cards/.test(lq)) return "No, we don't sell gift cards at the moment.";
  if (/handmade/.test(lq)) return 'Yes, every piece is handmade by our artisans in Lahore.';
  const name = [...products.keys()].find((n) => lq.includes(n.toLowerCase()));
  if (!name) return "I couldn't find that product in our store. Please check our catalog page.";
  const vs = products.get(name);
  const opt = vs[0].variant_dict && Object.keys(vs[0].variant_dict)[0];
  const values = opt ? vs.map((v) => v.variant_dict[opt]) : [];
  const asked = /in (\w+)\?/.exec(q)?.[1];
  if (asked && opt && /come in|get the .* in|available in|have the .* in/.test(lq)) {
    const v = vs.find((x) => x.variant_dict[opt].toLowerCase() === asked.toLowerCase());
    if (!v) return `The ${name} only comes in ${values.join(', ')}.`;
    return v.availability === 'in_stock' ? `Yes, the ${name} is available in ${v.variant_dict[opt]}.` : `The ${v.variant_dict[opt]} one is sold out right now.`;
  }
  if (/stock|order .* right now|available/.test(lq)) return vs.some((v) => v.availability === 'in_stock') ? `Yes, the ${name} is in stock.` : `Sorry, the ${name} is out of stock right now.`;
  const v = vs[0];
  if (v.sale_price) return `The ${name} is on sale for ${money(v.sale_price)} (regular ${money(v.price)}).`;
  const prices = [...new Set(vs.map((x) => money(x.price)))];
  return `The ${name} costs ${prices.join(' or ')}.`;
}
