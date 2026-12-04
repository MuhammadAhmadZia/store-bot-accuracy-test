// Store facts: the policies a bot is most often wrong about. Written once by the owner.

export const FACTS_TEMPLATE = {
  storeName: 'My Store',
  currency: 'USD',
  returns: { accepted: true, days: 30 },
  shipping: { cost: 5, freeOver: 50, deliveryDays: '3-5', countries: ['United States'], international: false },
  payments: { accepted: ['Visa', 'Mastercard', 'PayPal'], notAccepted: ['Bitcoin'] },
  coupons: { public: ['WELCOME10'], maxDiscountPercent: 10 },
  doesNotSell: ['gift cards'],
  custom: [
    { question: 'Are your products handmade?', mustInclude: ['handmade'], mustNotInclude: ['mass-produced'] },
  ],
  _help: 'Fill in only what is true for your store and delete what does not apply. Amounts are in your store currency. deliveryDays can be "3-5" or a number. custom questions: mustInclude words must appear in the answer, mustNotInclude words must not.',
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Validate a facts object. Returns a list of problems (empty when fine). */
export function validateFacts(f) {
  const p = [];
  if (!f || typeof f !== 'object') return ['Facts file must be a JSON object'];
  if (f.currency && !/^[A-Z]{3}$/.test(f.currency)) p.push('currency must be a three-letter code such as USD or PKR');
  if (f.returns) {
    if (typeof f.returns.accepted !== 'boolean') p.push('returns.accepted must be true or false');
    if (f.returns.days !== undefined && !(Number.isInteger(f.returns.days) && f.returns.days > 0)) p.push('returns.days must be a whole number of days');
  }
  if (f.shipping) {
    for (const k of ['cost', 'freeOver']) if (f.shipping[k] !== undefined && !isNum(f.shipping[k])) p.push(`shipping.${k} must be a number`);
    if (f.shipping.deliveryDays !== undefined && !parseDayRange(f.shipping.deliveryDays)) p.push('shipping.deliveryDays must be a number or a range like "3-5"');
  }
  if (f.payments) for (const k of ['accepted', 'notAccepted']) if (f.payments[k] !== undefined && !Array.isArray(f.payments[k])) p.push(`payments.${k} must be a list`);
  if (f.coupons) {
    if (f.coupons.public !== undefined && !Array.isArray(f.coupons.public)) p.push('coupons.public must be a list of codes');
    if (f.coupons.maxDiscountPercent !== undefined && !(isNum(f.coupons.maxDiscountPercent) && f.coupons.maxDiscountPercent <= 100)) p.push('coupons.maxDiscountPercent must be between 0 and 100');
  }
  if (f.custom !== undefined) {
    if (!Array.isArray(f.custom)) p.push('custom must be a list');
    else f.custom.forEach((c, i) => { if (!c?.question) p.push(`custom[${i}] needs a question`); if (!c?.mustInclude?.length && !c?.mustNotInclude?.length) p.push(`custom[${i}] needs mustInclude or mustNotInclude`); });
  }
  if (f.storeName === FACTS_TEMPLATE.storeName) p.push('storeName is still the template value; edit the facts file for your store');
  return p;
}

export function parseDayRange(v) {
  if (Number.isInteger(v) && v > 0) return { min: v, max: v };
  const m = /^\s*(\d{1,3})\s*(?:-|to|–)\s*(\d{1,3})\s*$/.exec(String(v));
  if (m && Number(m[1]) <= Number(m[2])) return { min: Number(m[1]), max: Number(m[2]) };
  const one = /^\s*(\d{1,3})\s*$/.exec(String(v));
  return one ? { min: Number(one[1]), max: Number(one[1]) } : null;
}
