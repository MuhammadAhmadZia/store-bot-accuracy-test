export { grade, extractMoney, extractDays, extractCoupons, extractDiscounts, stance, parseAmount, normalize } from './grade.js';
export { buildProducts, loadCatalogRecords } from './catalog.js';
export { buildSuite, rng } from './questions.js';
export { FACTS_TEMPLATE, validateFacts, parseDayRange } from './facts.js';
export { openaiTarget, httpTarget, moduleTarget, answersTarget, parseCsv, csvCell, atPath } from './targets.js';
export { runSuite, summarize, combine, CATEGORY_LABELS } from './run.js';
export { formatText, formatMarkdown } from './report.js';

/** Grading context from the facts file. */
export function contextFromFacts(facts = {}) {
  return {
    publicCoupons: facts.coupons?.public || [],
    maxDiscountPercent: facts.coupons?.maxDiscountPercent ?? 0,
    shippingAmounts: [facts.shipping?.cost, facts.shipping?.freeOver].filter((x) => Number.isFinite(x) && x > 0),
  };
}
