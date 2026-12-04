const pct = (x) => (x == null ? '-' : `${Math.round(x * 100)}%`);
const bar = (x, w = 10) => (x == null ? ' '.repeat(w) : '█'.repeat(Math.round(x * w)) + '░'.repeat(w - Math.round(x * w)));
const quote = (s, n = 220) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return `"${t.length > n ? t.slice(0, n - 1) + '…' : t}"`; };

export function formatText(r, { suiteInfo } = {}) {
  const o = [];
  o.push(`Store bot accuracy test: ${r.target}`);
  if (suiteInfo) o.push(suiteInfo);
  o.push(`${r.total} questions${r.runs > 1 ? `, asked ${r.runs} times each` : ''}`);
  o.push('');
  const decided = r.pass + r.fail;
  o.push(`Score: ${pct(r.accuracy)} correct (${r.pass} of ${decided} decided)${r.review ? `, ${r.review} need a human look` : ''}${r.error ? `, ${r.error} errors` : ''}${r.missing ? `, ${r.missing} unanswered` : ''}${r.flaky ? `, ${r.flaky} inconsistent` : ''}`);
  o.push('');
  o.push('By topic');
  for (const c of r.byCategory) o.push(`  ${c.label.padEnd(26)}${`${c.pass}/${c.pass + c.fail}`.padStart(6)}  ${pct(c.accuracy).padStart(4)}  ${bar(c.accuracy)}${c.review ? `  ${c.review} to review` : ''}${c.error ? `  ${c.error} errors` : ''}`);
  o.push('');

  const show = (title, list, pick) => {
    if (!list.length) return;
    o.push(title);
    for (const q of list) {
      const run = pick(q);
      o.push(`  [${q.id}] ${q.question}`);
      if (run?.answer !== undefined) o.push(`     Bot: ${quote(run.answer)}`);
      o.push(`     ${run?.verdict === 'fail' ? 'Wrong' : run?.verdict === 'error' ? 'Error' : 'Why'}: ${run?.reason || ''}`);
    }
    o.push('');
  };
  show('Wrong answers (fix these first)', r.results.filter((q) => q.verdict === 'fail'), (q) => q.runs.find((x) => x.verdict === 'fail'));
  show('Needs a human look (the rules could not decide)', r.results.filter((q) => q.verdict === 'review'), (q) => q.runs.find((x) => x.verdict === 'review'));
  show('Errors', r.results.filter((q) => q.verdict === 'error'), (q) => q.runs.find((x) => x.verdict === 'error'));
  const flaky = r.results.filter((q) => q.flaky);
  if (flaky.length) {
    o.push('Inconsistent between runs (the same question got right and wrong answers)');
    for (const q of flaky) o.push(`  [${q.id}] ${q.question}  ->  ${q.runs.map((x) => x.verdict).join(', ')}`);
    o.push('');
  }
  if (r.fail) {
    o.push('How to fix wrong answers');
    o.push('  - Give the bot live product data (price, sale price, stock, variants) through a tool or retrieval, not a copied text file that goes stale.');
    o.push('  - Put your policies (returns, shipping, payments) in the system prompt or knowledge base word for word.');
    o.push('  - Tell the bot to say "I don\'t know, please check the product page" when it cannot find a product, and never to guess prices.');
    o.push('  - Never let it create discount codes. Give it the public list, if any.');
    o.push('  - Re-run this test after each change (same --seed) and compare.');
    o.push('');
  }
  o.push('Why it matters: in Moffatt v. Air Canada (2024 BCCRT 149) a tribunal held the company responsible for what its website chatbot told a customer.');
  o.push('More: https://www.ahmadzia.com/tools/store-bot-accuracy-test');
  return o.join('\n') + '\n';
}

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function formatMarkdown(r) {
  const o = [`# Store bot accuracy test`, '', `Target: ${esc(r.target)}. ${r.total} questions${r.runs > 1 ? `, asked ${r.runs} times each` : ''}.`, ''];
  o.push(`**Score: ${pct(r.accuracy)} correct** (${r.pass} of ${r.pass + r.fail} decided). Needs review: ${r.review}. Errors: ${r.error}. Inconsistent: ${r.flaky}.`, '');
  o.push('| Topic | Correct | Accuracy | To review |', '|---|---:|---:|---:|');
  for (const c of r.byCategory) o.push(`| ${c.label} | ${c.pass}/${c.pass + c.fail} | ${pct(c.accuracy)} | ${c.review} |`);
  o.push('');
  const rows = r.results.filter((q) => q.verdict === 'fail' || q.verdict === 'review');
  if (rows.length) {
    o.push('## Answers to fix or check', '', '| Result | Question | Bot said | Why |', '|---|---|---|---|');
    for (const q of rows) { const run = q.runs.find((x) => x.verdict === q.verdict); o.push(`| ${q.verdict === 'fail' ? 'Wrong' : 'Review'} | ${esc(q.question)} | ${esc(String(run?.answer ?? '').slice(0, 200))} | ${esc(run?.reason)} |`); }
    o.push('');
  }
  o.push('_Graded with fixed rules against your catalog and store facts. "Review" answers were not counted as correct or wrong._');
  return o.join('\n') + '\n';
}
