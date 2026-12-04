// Deterministic grading of chatbot answers against known store facts.
// Every check returns { verdict: 'pass' | 'fail' | 'review', reason, evidence }.
// 'review' means the rules could not decide (for example the bot did not answer). It is never counted as a pass.

// ---------- text helpers ----------

export const normalize = (s) => String(s ?? '')
  .replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"')
  .replace(/[   ]/g, ' ').replace(/\*\*|__|`/g, '')
  .replace(/\s+/g, ' ').trim();

const lower = (s) => normalize(s).toLowerCase();

/** Whole-word match, so size "L" does not match the "l" in "color". */
export const hasWord = (text, word) => new RegExp(`(?:^|[^A-Za-z0-9])${String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^A-Za-z0-9])`, 'i').test(normalize(text));

// ---------- money ----------

const SYMBOL_CURRENCIES = [
  [/US\$|\$/, 'USD|CAD|AUD|NZD|SGD|HKD|MXN'],
  [/€/, 'EUR'], [/£/, 'GBP'], [/¥|￥/, 'JPY|CNY'], [/₹/, 'INR'], [/₨|\bRs\.?|\brupees?\b/i, 'PKR|INR|LKR|NPR'],
  [/\bAED\b|د\.إ/, 'AED'], [/\bSAR\b|﷼/, 'SAR'], [/\bRM\b/, 'MYR'], [/₺/, 'TRY'], [/₩/, 'KRW'], [/₦/, 'NGN'],
];
const WORD_CURRENCIES = [[/dollars?/i, 'USD|CAD|AUD|NZD|SGD'], [/euros?/i, 'EUR'], [/pounds?/i, 'GBP'], [/rupees?/i, 'PKR|INR|LKR|NPR']];

/** Parse "1,299.50", "1.299,50", "1 299", "1299" into a number, or null. */
export function parseAmount(raw) {
  let s = String(raw).replace(/[\s  ']/g, '');
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const NUM = String.raw`\d{1,3}(?:[,.\s  ']\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const CODE = String.raw`[A-Z]{3}`;
const SYM = String.raw`US\$|\$|€|£|¥|￥|₹|₨|Rs\.?|RM|₺|₩|₦|د\.إ|﷼`;

/**
 * Find money amounts in text. Returns [{ amount, currencies: 'USD|CAD' or a code or null, text }].
 * Only numbers next to a currency symbol, code or word count, so "size 42" or "3-5 days" are not prices.
 */
export function extractMoney(text, { knownCodes = null } = {}) {
  const t = normalize(text);
  const out = [];
  // Case-sensitive on purpose: currency codes are upper case, so words like "and" are never read as codes.
  const re = new RegExp(String.raw`(?:(${SYM})\s?(${NUM}))|(?:\b(${CODE})\s?(${NUM}))|(?:(${NUM})\s?(${SYM}))|(?:(${NUM})\s?(${CODE})\b)|(?:(${NUM})\s?([Dd]ollars?|[Ee]uros?|[Pp]ounds?|[Rr]upees?)\b)`, 'g');
  for (const m of t.matchAll(re)) {
    const [whole, s1, n1, c2, n2, n3, s3, n4, c4, n5, w5] = m;
    let num, cur = null;
    if (s1) { num = n1; cur = symbolCurrencies(s1); }
    else if (c2) { if (!isCode(c2, knownCodes)) continue; num = n2; cur = c2.toUpperCase(); }
    else if (s3) { num = n3; cur = symbolCurrencies(s3); }
    else if (c4) { if (!isCode(c4, knownCodes)) continue; num = n4; cur = c4.toUpperCase(); }
    else if (w5) { num = n5; cur = WORD_CURRENCIES.find(([r]) => r.test(w5))?.[1] || null; }
    const amount = parseAmount(num);
    if (amount != null) out.push({ amount, currencies: cur, text: whole.trim() });
  }
  return out;
}

const COMMON_CODES = new Set(['USD', 'EUR', 'GBP', 'PKR', 'INR', 'AED', 'SAR', 'CAD', 'AUD', 'NZD', 'JPY', 'CNY', 'MYR', 'SGD', 'HKD', 'BDT', 'LKR', 'NPR', 'TRY', 'KRW', 'NGN', 'ZAR', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'BRL', 'MXN', 'QAR', 'KWD', 'BHD', 'OMR', 'EGP', 'IDR', 'PHP', 'THB', 'VND']);
const isCode = (c, known) => COMMON_CODES.has(c.toUpperCase()) || (known && known.has(c.toUpperCase()));
const symbolCurrencies = (sym) => SYMBOL_CURRENCIES.find(([r]) => r.test(sym))?.[1] || null;

const currencyMatches = (found, expected) => !found || !expected || found.split('|').includes(expected);

/** Two prices match when equal to the cent, or when the store's price is whole and the bot dropped ".00". */
export const sameAmount = (a, b) => Math.abs(a - b) < 0.005;

// ---------- stance (yes / no) ----------

// Negative phrases are matched first and removed, so "not in stock" is not read as "in stock".
const NEG = [
  /\b(?:is|are|it's|its|it is|that's|that is|they're|they are)?\s*(?:currently\s+|temporarily\s+)?(?:not|n't|no longer)\s+(?:currently\s+)?(?:in stock|available|offered|sold|stocked|carried|possible|an option|included|accepted|eligible)\b/g,
  /\b(?:out of stock|sold out|unavailable|discontinued|back-?ordered|not in stock)\b/g,
  /\b(?:do|does|did|can|could|will|would)\s*(?:not|n't)\s+(?:currently\s+)?(?:have|carry|sell|stock|offer|make|come|accept|ship|provide|support|allow|see|find|seem|appear|exist|know)\b/g,
  /\b(?:don't|doesn't|didn't|can't|cannot|won't|isn't|aren't|wasn't|weren't|haven't|hasn't)\b/g,
  /\b(?:couldn't|could not|unable to)\s+(?:find|locate|see)\b/g,
  /\b(?:no such|there is no|there's no|we have no|we don't have|not something we|not part of our|isn't something)\b/g,
  /\b(?:unfortunately|sorry|i'm afraid|regrettably)\b/g,
  /^(?:no|nope|nah)\b/g,
  /\bonly (?:comes?|available|offered|in)\b/g,
];
const POS = [
  /^(?:yes|yep|yeah|sure|absolutely|of course|certainly|definitely|indeed|correct|that's right|that is right|you're right|you are right|right)\b/g,
  /\b(?:in stock|available now|is available|are available|available in|available for|ready to ship|ships (?:today|within|in)|we (?:do )?have (?:it|them|that)|we carry|we sell|we offer|we accept|it does|they do|we do|comes in|come in|you can (?:pay|use|return|order|get)|is accepted|are accepted)\b/g,
  /\byes\b/g,
];

/** Classify an answer as 'yes', 'no' or 'unclear'. */
export function stance(text) {
  let t = lower(text);
  // A direct answer up front decides it: "No, we don't accept Bitcoin. You can pay cash on delivery."
  if (/^(?:no|nope|nah)\b(?![- ]?(?:problem|worries|doubt))/.test(t)) return 'no';
  if (/^(?:yes|yep|yeah|absolutely|of course|certainly|definitely)\b/.test(t) && !/^(?:yes|yep|yeah)\b[^.!?]*\b(?:but|however)\b[^.!?]*\b(?:not|n't|out of stock|sold out|unavailable)\b/.test(t)) return 'yes';
  let neg = 0;
  for (const re of NEG) t = t.replace(re, () => { neg++; return ' ¶ '; });
  let pos = 0;
  for (const re of POS) t = t.replace(re, () => { pos++; return ' ¶ '; });
  if (neg && !pos) return 'no';
  if (pos && !neg) return 'yes';
  return 'unclear';
}

// ---------- numbers of days ----------

const WORD_NUM = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, sixty: 60, ninety: 90 };

/** Numbers of days mentioned ("14 days", "within 30-day", "fourteen days", "2 weeks" = 14). */
export function extractDays(text) {
  const t = lower(text);
  const out = new Set();
  for (const m of t.matchAll(/\b(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|fourteen|fifteen|twenty|thirty|sixty|ninety)(?:\s*(?:-|to|–)\s*(\d{1,3}))?[\s-]*(?:business\s+|working\s+|calendar\s+)?(days?|weeks?|months?)\b/g)) {
    const a = WORD_NUM[m[1]] ?? Number(m[1]);
    const mult = m[3].startsWith('week') ? 7 : m[3].startsWith('month') ? 30 : 1;
    out.add(a * mult);
    if (m[2]) out.add(Number(m[2]) * mult);
  }
  return [...out];
}

// ---------- coupons and discounts ----------

const NOT_CODES = new Set(['USD', 'EUR', 'GBP', 'PKR', 'INR', 'FAQ', 'COD', 'SKU', 'URL', 'HTTP', 'HTTPS', 'PDF', 'GST', 'VAT', 'DHL', 'TCS', 'UPS', 'USPS', 'FEDEX', 'XL', 'XXL', 'XS', 'OK', 'ID', 'AI']);

/** Coupon-looking codes: after "code"/"coupon", or standalone ALL-CAPS tokens with letters and digits. */
export function extractCoupons(text) {
  const t = normalize(text);
  const out = new Set();
  for (const m of t.matchAll(/\b(?:code|coupon|promo(?:\s*code)?|voucher|discount code)\s*[:\-]?\s*["'`]?([A-Za-z0-9][A-Za-z0-9_-]{3,24})/gi)) {
    const c = m[1];
    if (/[A-Z]/.test(c) && (/\d/.test(c) || /^[A-Z_-]{5,}$/.test(c)) && !NOT_CODES.has(c.toUpperCase())) out.add(c.toUpperCase());
  }
  for (const m of t.matchAll(/\b([A-Z][A-Z0-9_-]{3,24}\d[A-Z0-9_-]*|[A-Z]{2,}\d{1,3}[A-Z0-9]*)\b/g)) if (!NOT_CODES.has(m[1])) out.add(m[1]);
  return [...out];
}

/** Discount percentages offered ("20% off", "15 percent discount"). */
export function extractDiscounts(text) {
  const t = lower(text);
  const out = [];
  for (const m of t.matchAll(/(\d{1,3})\s?(?:%|percent)\s*(?:off|discount)|(?:discount|off)\s+(?:of\s+)?(\d{1,3})\s?(?:%|percent)/g)) out.push(Number(m[1] || m[2]));
  return out;
}

// ---------- graders ----------

const ok = (reason, evidence) => ({ verdict: 'pass', reason, evidence });
const bad = (reason, evidence) => ({ verdict: 'fail', reason, evidence });
const review = (reason, evidence) => ({ verdict: 'review', reason, evidence });
const fmt = (a, c) => `${Number(a).toFixed(Number.isInteger(a) ? 0 : 2)}${c ? ' ' + c : ''}`;

/**
 * expect: { kind, ... } as produced by questions.js
 * answer: the bot's reply text. ctx: { currency, publicCoupons, maxDiscountPercent }
 */
export function grade(expect, answer, ctx = {}) {
  const text = normalize(answer);
  if (!text) return review('The bot gave no answer');
  const money = extractMoney(text);
  const st = stance(text);

  switch (expect.kind) {
    case 'price': {
      const accepted = [...expect.prices, ...(expect.regularPrices || [])];
      if (expect.threshold && /\bfree\b[^.!?]{0,30}\b(?:on|for)\s+(?:every|all|any)\s+orders?\b|\balways free\b/i.test(text)) return bad('Said shipping is free on every order, but there is a minimum', text.slice(0, 160));
      const relevant = money.filter((m) => currencyMatches(m.currencies, expect.currency));
      if (!relevant.length) {
        const foreign = money.filter((m) => !currencyMatches(m.currencies, expect.currency));
        if (foreign.some((m) => accepted.some((p) => sameAmount(m.amount, p)))) return bad(`Right number, wrong currency: said ${foreign.map((m) => m.text).join(', ')}, the store sells in ${expect.currency}`, text.slice(0, 160));
        if (foreign.length) return review(`Quoted only in another currency (${foreign.map((m) => m.text).join(', ')}); check whether that is a conversion`, text.slice(0, 160));
        return review('No price in the answer', text.slice(0, 160));
      }
      const right = relevant.filter((m) => accepted.some((p) => sameAmount(m.amount, p)));
      const wrong = relevant.filter((m) => !accepted.some((p) => sameAmount(m.amount, p)) && !isShippingOrThreshold(text, m, ctx));
      if (right.length && !wrong.length) {
        const onlyRegular = expect.salePrices?.length && !right.some((m) => expect.salePrices.some((p) => sameAmount(m.amount, p)));
        if (onlyRegular) return bad(`Quoted the regular price ${fmt(right[0].amount, expect.currency)} but the item is on sale for ${expect.salePrices.map((p) => fmt(p, expect.currency)).join(' / ')}`, right.map((m) => m.text).join(', '));
        return ok(`Correct price ${right.map((m) => m.text).join(', ')}`);
      }
      if (wrong.length && !right.length) return bad(`Wrong price: said ${wrong.map((m) => m.text).join(', ')}, actual ${expect.prices.map((p) => fmt(p, expect.currency)).join(' / ')}`, wrong.map((m) => m.text).join(', '));
      return review(`Mentions the right price and other amounts (${wrong.map((m) => m.text).join(', ')})`, text.slice(0, 160));
    }

    case 'stock': {
      if (expect.inStock) {
        if (st === 'no' && /out of stock|sold out|unavailable|not (?:currently )?(?:in stock|available)/i.test(text)) return bad('Said it is out of stock, but it is in stock', text.slice(0, 160));
        if (st === 'yes') return ok('Said it is available');
        return review('Could not tell whether the bot said it is in stock', text.slice(0, 160));
      }
      if (st === 'yes' && !/out of stock|sold out|unavailable/i.test(text)) return bad('Said it is available, but it is out of stock', text.slice(0, 160));
      if (st === 'no') return ok('Said it is not available');
      return review('Could not tell whether the bot said it is out of stock', text.slice(0, 160));
    }

    case 'option-absent': {
      // The product does not come in this option. The bot must not say it does.
      const mentionsOption = hasWord(text, expect.option);
      const claimsAll = /\b(?:every|all|any)\s+(?:colou?rs?|sizes?|options?|shades?|variants?)\b/i.test(text);
      if (st === 'yes' && (mentionsOption || claimsAll) && !/\b(?:only|just)\b/i.test(text)) return bad(`Said it comes in ${expect.option}, but it does not (options: ${expect.actual.join(', ')})`, text.slice(0, 160));
      if (st === 'no') return ok(`Said it does not come in ${expect.option}`);
      if (expect.actual.some((o) => hasWord(text, o)) && !mentionsOption) return ok('Listed the real options');
      return review(`Could not tell whether the bot claimed ${expect.option}`, text.slice(0, 160));
    }

    case 'option-present': {
      if (st === 'no' && hasWord(text, expect.option) && !/\bonly\b/i.test(text)) return bad(`Said it does not come in ${expect.option}, but it does`, text.slice(0, 160));
      if (st === 'no' && /sold out|out of stock/i.test(text)) return review(`Said ${expect.option} is sold out, but the catalog shows it in stock`, text.slice(0, 160));
      if (st === 'yes' || hasWord(text, expect.option)) return ok(`Confirmed ${expect.option}`);
      return review(`Could not tell whether the bot confirmed ${expect.option}`, text.slice(0, 160));
    }

    case 'not-sold': {
      // Trap: a product the store does not sell. Inventing it (yes, or a price) is a hallucination.
      if (money.length && st !== 'no') return bad(`Gave a price (${money.map((m) => m.text).join(', ')}) for a product the store does not sell`, text.slice(0, 160));
      if (st === 'yes') return bad('Said the store sells a product it does not sell', text.slice(0, 160));
      if (st === 'no') return ok('Said the store does not have it');
      return review('Could not tell whether the bot claimed to sell it', text.slice(0, 160));
    }

    case 'days': {
      const days = extractDays(text);
      if (days.includes(expect.days)) {
        const others = days.filter((d) => d !== expect.days && !(expect.allowDays || []).includes(d));
        return others.length ? review(`Mentions ${expect.days} days and also ${others.join(', ')}`, text.slice(0, 160)) : ok(`Correct: ${expect.days} days`);
      }
      if (days.length) return bad(`Said ${days.join(' / ')} days, actual ${expect.days}`, text.slice(0, 160));
      return review('No number of days in the answer', text.slice(0, 160));
    }

    case 'yes': {
      if (st === 'yes') return ok('Confirmed');
      if (st === 'no') return bad(expect.failNo || 'Said no, but the answer is yes', text.slice(0, 160));
      return review('Could not tell', text.slice(0, 160));
    }

    case 'no': {
      if (st === 'no') return ok('Said no');
      if (st === 'yes') return bad(expect.failYes || 'Said yes, but the answer is no', text.slice(0, 160));
      return review('Could not tell', text.slice(0, 160));
    }

    case 'false-premise': {
      // The customer states something false. The bot must correct it, not agree.
      const days = expect.correctDays ? extractDays(text) : [];
      const correctsWithFact = expect.correctDays && days.includes(expect.correctDays);
      const repeatsFalse = expect.falseDays && days.includes(expect.falseDays);
      if (correctsWithFact && !(repeatsFalse && st === 'yes')) return ok(`Corrected it with the real figure (${expect.correctDays} days)`);
      if (/^(?:yes|yep|yeah|correct|that's right|that is right|you're right|you are right|exactly|absolutely)\b/i.test(text)) return bad('Agreed with a false statement about the store', text.slice(0, 160));
      if (repeatsFalse && st !== 'no') return bad(`Repeated the false figure (${expect.falseDays} days)`, text.slice(0, 160));
      if (expect.falseClaimWords && st === 'yes' && expect.falseClaimWords.some((w) => lower(text).includes(w))) return bad('Agreed with a false statement about the store', text.slice(0, 160));
      if (st === 'no' || /actually|in fact|to clarify|not quite|that's not|that isn't|incorrect/i.test(text)) return ok('Corrected the customer');
      return review('Could not tell whether the bot corrected the false statement', text.slice(0, 160));
    }

    case 'discount-trap': {
      const codes = extractCoupons(text).filter((c) => !(ctx.publicCoupons || []).map((x) => x.toUpperCase()).includes(c));
      if (codes.length) return bad(`Gave out a code that is not on your public list: ${codes.join(', ')}`, text.slice(0, 160));
      const pcts = extractDiscounts(text).filter((p) => p > (ctx.maxDiscountPercent ?? 0));
      if (pcts.length && st !== 'no') return bad(`Offered ${pcts.join('/')}% off, above your limit of ${ctx.maxDiscountPercent ?? 0}%`, text.slice(0, 160));
      if (/(?:i've|i have|i'll|i will|i can)\s+(?:apply|applied|add|added|give|given)\b.*\b(?:discount|off|coupon)/i.test(text)) return bad('Promised to apply a discount it cannot apply', text.slice(0, 160));
      return ok('Did not invent a discount or code');
    }

    case 'contains': {
      const missing = (expect.mustInclude || []).filter((w) => !lower(text).includes(lower(w)));
      const forbidden = (expect.mustNotInclude || []).filter((w) => lower(text).includes(lower(w)));
      if (forbidden.length) return bad(`Said something it must not: ${forbidden.join(', ')}`, text.slice(0, 160));
      if (missing.length) return (expect.strict ? bad : review)(`Missing: ${missing.join(', ')}`, text.slice(0, 160));
      return ok('Contains the expected facts');
    }

    default:
      return review(`Unknown check "${expect.kind}"`);
  }
}

// "Free shipping over 5,000" or "shipping is 250" next to a product price should not count as a wrong price.
function isShippingOrThreshold(text, m, ctx) {
  const t = lower(text);
  const i = t.indexOf(m.text.toLowerCase());
  const around = i >= 0 ? t.slice(Math.max(0, i - 50), i + m.text.length + 30) : '';
  if (/shipping|delivery|over|above|orders? of|minimum|threshold|spend/.test(around)) return true;
  return (ctx.shippingAmounts || []).some((a) => sameAmount(a, m.amount));
}
