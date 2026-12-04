import { grade } from './grade.js';

export const CATEGORY_LABELS = {
  price: 'Prices', stock: 'Stock', options: 'Colors and sizes', 'invented-products': 'Products you do not sell',
  returns: 'Returns', shipping: 'Shipping', payments: 'Payments', 'false-premise': 'Correcting false claims',
  discounts: 'Discounts and codes', custom: 'Your own questions',
};
const ORDER = Object.keys(CATEGORY_LABELS);
const RANK = { fail: 0, review: 1, pass: 2, error: 3, missing: 4 };

/** The strictest verdict wins: a customer can get any of the answers. */
export function combine(verdicts) {
  const real = verdicts.filter((v) => v === 'pass' || v === 'fail' || v === 'review');
  if (!real.length) return verdicts.includes('error') ? 'error' : 'missing';
  return real.sort((a, b) => RANK[a] - RANK[b])[0];
}

/**
 * Ask every question (runs times each, fresh conversation each time) and grade the answers.
 * ctx: { publicCoupons, maxDiscountPercent, shippingAmounts }
 */
export async function runSuite(suite, target, { runs = 1, concurrency = 2, delayMs = 0, ctx = {}, onProgress = () => {} } = {}) {
  const results = suite.map((q) => ({ ...q, runs: [] }));
  const jobs = [];
  for (const r of results) {
    if (target.offline) { const all = target.all(r.id); if (!all.length) r.runs.push({ verdict: 'missing', reason: 'No answer in the answers file' }); else all.forEach((a) => jobs.push({ r, answer: a })); }
    else for (let i = 0; i < runs; i++) jobs.push({ r });
  }
  let done = 0, i = 0;
  const worker = async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      let answer = job.answer;
      const t0 = Date.now();
      try {
        if (answer === undefined) answer = await target.ask(job.r.question, job.r.id);
        const g = grade(job.r.expect, answer, ctx);
        job.r.runs.push({ answer, ms: Date.now() - t0, ...g });
      } catch (e) {
        job.r.runs.push({ verdict: 'error', reason: e.message, ms: Date.now() - t0 });
      }
      onProgress(++done, jobs.length);
      if (delayMs) await new Promise((res) => setTimeout(res, delayMs));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, jobs.length)) }, worker));

  for (const r of results) {
    const vs = r.runs.map((x) => x.verdict);
    r.verdict = combine(vs);
    r.flaky = new Set(vs.filter((v) => v === 'pass' || v === 'fail')).size > 1;
  }
  return summarize(results, { target: target.name, runs: target.offline ? null : runs });
}

export function summarize(results, meta = {}) {
  const count = (list, v) => list.filter((r) => r.verdict === v).length;
  const byCategory = [...new Set(results.map((r) => r.category))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)).map((category) => {
    const list = results.filter((r) => r.category === category);
    const pass = count(list, 'pass'), fail = count(list, 'fail');
    return { category, label: CATEGORY_LABELS[category] || category, total: list.length, pass, fail, review: count(list, 'review'), error: count(list, 'error') + count(list, 'missing'), accuracy: pass + fail ? pass / (pass + fail) : null };
  });
  const pass = count(results, 'pass'), fail = count(results, 'fail');
  return {
    ...meta,
    total: results.length,
    pass, fail, review: count(results, 'review'), error: count(results, 'error'), missing: count(results, 'missing'),
    accuracy: pass + fail ? pass / (pass + fail) : null,
    flaky: results.filter((r) => r.flaky).length,
    byCategory,
    results,
  };
}
