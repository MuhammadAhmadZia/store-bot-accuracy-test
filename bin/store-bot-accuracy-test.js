#!/usr/bin/env node
import { readFile, writeFile, access } from 'node:fs/promises';
import {
  FACTS_TEMPLATE, validateFacts, loadCatalogRecords, buildProducts, buildSuite, contextFromFacts,
  openaiTarget, httpTarget, moduleTarget, answersTarget, runSuite, formatText, formatMarkdown, csvCell,
} from '../src/index.js';

const HELP = `store-bot-accuracy-test - does your store's AI chatbot tell customers the truth?

Usage:
  npx store-bot-accuracy-test init                      Write store-facts.json to fill in
  npx store-bot-accuracy-test questions --catalog <src> --facts store-facts.json
                                                        Write suite.json and questions.csv (for manual testing)
  npx store-bot-accuracy-test run --catalog <src> --facts store-facts.json <bot>
  npx store-bot-accuracy-test run --suite suite.json <bot>

<src> is your store URL (Shopify or WooCommerce) or a product feed / export file.

<bot> is one of:
  --openai <url>          OpenAI-compatible endpoint, e.g. https://api.example.com/v1/chat/completions
    --model <name>          model name to send
    --api-key-env <NAME>    environment variable holding the API key (default OPENAI_API_KEY)
    --system-file <file>    your bot's system prompt, to test the prompt plus a model
  --http <url>            Any JSON chat endpoint
    --body <json>           request body with {{message}}, default {"message":"{{message}}"}
    --reply-path <path>     where the reply is in the response, e.g. data.reply or messages.0.text
    --header "Name: value"  extra header (repeatable). Use $ENV_VAR to read secrets from the environment
  --module <file.js>      A JavaScript file exporting ask(question) -> reply
  --answers <file>        Answers you collected by hand (questions.csv with the answer column filled in)

Options:
  --products <n>          Catalog products to test (default 8)
  --seed <n>              Same seed = same questions, to compare before and after a fix (default 1)
  --runs <n>              Ask each question n times; any wrong answer counts (default 1, 3 recommended)
  --concurrency <n>       Questions in parallel (default 2)
  --delay <ms>            Pause between questions
  --currency <CODE>       Currency when the catalog has none
  --out <file>            Output file for init (store-facts.json) or questions (suite.json)
  --md <file>             Also write a Markdown report
  --json                  Print JSON
  --fail-on <level>       fail, review or none (default). Exit 1 when any answer reaches it
  --min-score <0-100>     Exit 1 when the score is below this
  -h, --help              Show this help

Only test bots you own or have permission to test.`;

const args = process.argv.slice(2);
if (!args.length || args.includes('-h') || args.includes('--help')) { console.log(HELP); process.exit(args.length ? 0 : 1); }
const fail = (m) => { console.error(m); process.exit(2); };
const cmd = args[0];
if (!['init', 'questions', 'run'].includes(cmd)) fail(`Unknown command "${cmd}". Use init, questions or run. Run with --help for details.`);

const VALUE = ['--catalog', '--facts', '--suite', '--openai', '--model', '--api-key-env', '--system-file', '--http', '--body', '--reply-path', '--header', '--module', '--answers', '--products', '--seed', '--runs', '--concurrency', '--delay', '--currency', '--out', '--md', '--fail-on', '--min-score'];
const opt = { '--header': [] };
let json = false;
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === '--json') { json = true; continue; }
  if (!VALUE.includes(a)) fail(`Unknown option "${a}". Run with --help for details.`);
  if (args[i + 1] === undefined || (args[i + 1].startsWith('--') && a !== '--body')) fail(`${a} needs a value.`);
  if (a === '--header') opt[a].push(args[++i]); else opt[a] = args[++i];
}
const int = (k, d, min = 1) => {
  if (opt[k] === undefined) return d;
  const n = Number(opt[k]);
  if (!Number.isInteger(n) || n < min) fail(`${k} must be a whole number of at least ${min}.`);
  return n;
};
const log = json ? () => {} : (m) => console.error(`> ${m}`);
const exists = async (f) => { try { await access(f); return true; } catch { return false; } };

if (cmd === 'init') {
  const out = opt['--out'] || 'store-facts.json';
  if (await exists(out)) fail(`${out} already exists. Use --out to write somewhere else.`);
  await writeFile(out, JSON.stringify(FACTS_TEMPLATE, null, 2) + '\n');
  console.log(`Wrote ${out}. Fill in your store's real policies, delete what does not apply, then run:\n  npx store-bot-accuracy-test run --catalog https://your-store.com --facts ${out} --answers questions.csv`);
  process.exit(0);
}

async function loadFacts() {
  if (!opt['--facts']) return {};
  let f;
  try { f = JSON.parse(await readFile(opt['--facts'], 'utf8')); } catch (e) { fail(`Could not read ${opt['--facts']}: ${e.code === 'ENOENT' ? 'file not found' : e.message}`); }
  delete f._help;
  const problems = validateFacts(f);
  if (problems.length) fail(`Fix ${opt['--facts']}:\n  - ${problems.join('\n  - ')}`);
  return f;
}

async function makeSuite(facts) {
  if (opt['--suite']) {
    try { const s = JSON.parse(await readFile(opt['--suite'], 'utf8')); return { suite: s.questions, info: `Suite: ${opt['--suite']} (${s.questions.length} questions, seed ${s.seed})`, facts: s.facts || facts }; } catch (e) { fail(`Could not read ${opt['--suite']}: ${e.message}`); }
  }
  if (!opt['--catalog']) fail('Give --catalog <store URL or feed file>, or --suite suite.json.');
  log(`Reading catalog ${opt['--catalog']}`);
  let loaded;
  try { loaded = await loadCatalogRecords(opt['--catalog'], { currency: opt['--currency'] || facts.currency }); } catch (e) { fail(`Could not read the catalog: ${e.message}`); }
  const { products, skipped } = buildProducts(loaded.records, { currency: loaded.currency || facts.currency });
  if (!products.length) fail(`No usable products in the catalog${skipped.length ? ` (${skipped.length} skipped: ${skipped.slice(0, 3).map((s) => `${s.id}: ${s.reason}`).join('; ')})` : ''}.`);
  if (!products[0].currency && !facts.currency) log('The catalog has no currency; prices will be matched by amount only. Pass --currency or set currency in the facts file.');
  const seed = int('--seed', 1, 0);
  const suite = buildSuite({ products, facts, seed, sample: int('--products', 8) });
  return { suite, seed, info: `Suite: ${suite.length} questions from ${Math.min(products.length, int('--products', 8))} of ${products.length} products${opt['--facts'] ? ' and your store facts' : ''} (seed ${seed})`, facts };
}

const facts = await loadFacts();
if (cmd !== 'questions' && cmd !== 'run') fail('Unknown command');
const { suite, info, seed, facts: suiteFacts } = await makeSuite(facts);
if (!opt['--facts'] && !opt['--suite']) log('No --facts file: only product questions are asked. Run "init" to add policy, discount and false-claim tests.');

if (cmd === 'questions') {
  const out = opt['--out'] || 'suite.json';
  await writeFile(out, JSON.stringify({ tool: 'store-bot-accuracy-test', version: 1, seed, created: new Date().toISOString(), facts: suiteFacts, questions: suite }, null, 2));
  const csv = out.replace(/\.json$/i, '') === out ? `${out}.csv` : out.replace(/suite\.json$/i, 'questions.csv').replace(/\.json$/i, '.csv');
  await writeFile(csv, ['id,category,question,answer', ...suite.map((q) => [q.id, q.category, q.question, ''].map(csvCell).join(','))].join('\n') + '\n');
  console.log(`Wrote ${out} (${suite.length} questions) and ${csv}.\nTo test by hand: ask your bot each question in a new chat, paste its reply into the answer column, then run:\n  npx store-bot-accuracy-test run --suite ${out} --answers ${csv}`);
  process.exit(0);
}

// run
const bots = ['--openai', '--http', '--module', '--answers'].filter((k) => opt[k]);
if (bots.length !== 1) fail('Choose exactly one bot: --openai, --http, --module or --answers.');
const env = (s) => String(s).replace(/\$([A-Z_][A-Z0-9_]*)/g, (_, n) => process.env[n] ?? '');
let target;
try {
  if (opt['--openai']) {
    const keyName = opt['--api-key-env'] || 'OPENAI_API_KEY';
    target = openaiTarget({ url: opt['--openai'], model: opt['--model'], apiKey: process.env[keyName], system: opt['--system-file'] ? await readFile(opt['--system-file'], 'utf8') : undefined });
    if (!process.env[keyName]) log(`${keyName} is not set; sending requests without an API key.`);
  } else if (opt['--http']) {
    const headers = {};
    for (const h of opt['--header']) { const i = h.indexOf(':'); if (i < 1) fail(`--header must look like "Name: value" (got "${h}")`); headers[h.slice(0, i).trim()] = env(h.slice(i + 1).trim()); }
    target = httpTarget({ url: opt['--http'], bodyTemplate: opt['--body'], replyPath: opt['--reply-path'], headers });
  } else if (opt['--module']) target = await moduleTarget(opt['--module']);
  else target = await answersTarget(opt['--answers']);
} catch (e) { fail(`Could not set up the bot: ${e.message}`); }

if (opt['--fail-on'] && !['fail', 'review', 'none'].includes(opt['--fail-on'])) fail('--fail-on must be fail, review or none.');
const minScore = opt['--min-score'] !== undefined ? Number(opt['--min-score']) : null;
if (minScore !== null && !(minScore >= 0 && minScore <= 100)) fail('--min-score must be between 0 and 100.');

log(`Asking ${target.name}`);
const result = await runSuite(suite, target, {
  runs: int('--runs', 1), concurrency: int('--concurrency', 2), delayMs: int('--delay', 0, 0),
  ctx: contextFromFacts(suiteFacts),
  onProgress: json ? undefined : (d, t) => { if (d === t || d % 5 === 0) process.stderr.write(`\r> ${d}/${t} answers graded`); if (d === t) process.stderr.write('\n'); },
});

if (json) console.log(JSON.stringify(result, null, 2));
else console.log(formatText(result, { suiteInfo: info }));
if (opt['--md']) await writeFile(opt['--md'], formatMarkdown(result));

if (target.offline && result.missing === result.total) { console.error('No answers matched the question ids. Fill the answer column of the questions.csv that came with this suite.'); process.exitCode = 2; }
const level = opt['--fail-on'] || 'none';
if ((level === 'fail' && result.fail) || (level === 'review' && (result.fail || result.review))) process.exitCode = 1;
if (minScore !== null && (result.accuracy === null || result.accuracy * 100 < minScore)) process.exitCode = 1;
