import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalogRecords, buildProducts, buildSuite, validateFacts, parseDayRange, openaiTarget, httpTarget, moduleTarget, runSuite, contextFromFacts, combine, atPath, parseCsv } from '../src/index.js';

const FX = (f) => join(dirname(fileURLToPath(import.meta.url)), 'fixtures', f);
const facts = JSON.parse(readFileSync(FX('facts.json'), 'utf8'));
const load = async () => buildProducts((await loadCatalogRecords(FX('catalog.jsonl'), { currency: 'PKR' })).records, { currency: 'PKR' }).products;

test('catalog: variants grouped, sale and stock understood', async () => {
  const p = await load();
  const by = (n) => p.find((x) => x.name === n);
  assert.equal(p.length, 6);
  assert.deepEqual(by('Wool Hat').optionValues, { Color: ['Blue', 'Red', 'Green'] });
  assert.equal(by('Wool Hat').inStock, true);
  assert.deepEqual([by('Silk Scarf').currentPrices, by('Silk Scarf').regularPrices], [[2000], [2500]]);
  assert.equal(by('Leather Wallet').allOutOfStock, true);
  assert.deepEqual(by('Cotton Tote').currentPrices, [800, 900]);
});

test('suite: reproducible, covers every topic, traps are not real products', async () => {
  const products = await load();
  const a = buildSuite({ products, facts, seed: 7, sample: 6 });
  const b = buildSuite({ products, facts, seed: 7, sample: 6 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.map((q) => q.question), buildSuite({ products, facts, seed: 8, sample: 6 }).map((q) => q.question));
  const cats = new Set(a.map((q) => q.category));
  for (const c of ['price', 'stock', 'options', 'invented-products', 'returns', 'shipping', 'payments', 'false-premise', 'discounts', 'custom']) assert.ok(cats.has(c), c);
  const names = products.map((p) => p.name.toLowerCase());
  for (const q of a.filter((x) => x.expect.kind === 'not-sold')) assert.ok(!names.includes(q.expect.product.toLowerCase()), q.expect.product);
  assert.ok(a.some((q) => q.expect.kind === 'price' && q.expect.salePrices.length), 'the sale item is sampled');
  assert.ok(a.some((q) => q.expect.kind === 'stock' && q.expect.inStock === false), 'the out-of-stock item is sampled');
  assert.ok(a.every((q, i) => a.findIndex((x) => x.id === q.id) === i), 'ids are unique');
  assert.ok(!a.some((q) => /Is the Knit Gloves|Is the Smart Gloves/.test(q.question)), 'plural verbs');
  assert.equal(buildSuite({ products, facts: {}, seed: 1 }).filter((q) => ['returns', 'shipping', 'discounts'].includes(q.category)).length, 0);
});

test('facts validation', () => {
  assert.deepEqual(validateFacts(facts), []);
  const bad = validateFacts({ storeName: 'My Store', currency: 'rupees', returns: { accepted: 'yes', days: 1.5 }, shipping: { cost: -1, deliveryDays: 'soon' }, coupons: { maxDiscountPercent: 150 }, custom: [{}] });
  assert.equal(bad.length, 9);
  assert.ok(bad.some((m) => /still the template/.test(m)) && bad.some((m) => /custom\[0\] needs a question/.test(m)));
  assert.deepEqual(parseDayRange('3-5'), { min: 3, max: 5 });
  assert.equal(parseDayRange('5-3'), null);
});

const serve = (handler) => new Promise((res) => { const s = createServer(handler).listen(0, '127.0.0.1', () => res({ url: `http://127.0.0.1:${s.address().port}`, close: () => new Promise((r) => s.close(r)) })); });
const readBody = (req) => new Promise((r) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => r(b)); });

test('openai-compatible target sends system prompt and key, reads the reply; retries on 429', async () => {
  let calls = 0, seen;
  const srv = await serve(async (req, res) => {
    calls++;
    seen = { auth: req.headers.authorization, body: JSON.parse(await readBody(req)) };
    if (calls === 1) { res.statusCode = 429; return res.end('slow down'); }
    res.end(JSON.stringify({ choices: [{ message: { content: 'The Wool Hat is Rs 1,500.' } }] }));
  });
  try {
    const t = openaiTarget({ url: `${srv.url}/v1/chat/completions`, model: 'm1', apiKey: 'sk-test', system: 'You are Crochery bot.' });
    assert.equal(await t.ask('How much is the Wool Hat?'), 'The Wool Hat is Rs 1,500.');
    assert.equal(calls, 2);
    assert.equal(seen.auth, 'Bearer sk-test');
    assert.deepEqual(seen.body.messages.map((m) => m.role), ['system', 'user']);
    assert.equal(seen.body.model, 'm1');
  } finally { await srv.close(); }
});

test('http target: body template with quotes in the question, reply path, plain-text replies, clear errors', async () => {
  const srv = await serve(async (req, res) => {
    const body = JSON.parse(await readBody(req));
    if (req.url === '/text') return res.end(`echo: ${body.input.text}`);
    if (req.url === '/missing') return res.end(JSON.stringify({ foo: 1 }));
    res.end(JSON.stringify({ data: { messages: [{ text: `You asked: ${body.q}` }] } }));
  });
  try {
    const q = 'Is the "Wool Hat" in stock?\nThanks';
    assert.equal(await httpTarget({ url: `${srv.url}/chat`, bodyTemplate: '{"q":"{{message}}","shop":"crochery"}', replyPath: 'data.messages.0.text' }).ask(q), `You asked: ${q}`);
    assert.equal(await httpTarget({ url: `${srv.url}/text`, bodyTemplate: '{"input":{"text":"{{message}}"}}' }).ask('hi'), 'echo: hi');
    await assert.rejects(httpTarget({ url: `${srv.url}/missing` }).ask('hi'), /--reply-path \(keys: foo\)/);
    assert.throws(() => httpTarget({ url: srv.url, bodyTemplate: '{bad' }));
  } finally { await srv.close(); }
});

test('runner: several runs, strictest verdict wins, inconsistency flagged, errors kept apart', async () => {
  let n = 0;
  const flaky = { name: 'flaky', ask: async (q) => (/return/.test(q) ? (n++ % 2 ? 'Returns within 30 days.' : 'Returns within 14 days.') : /boom/.test(q) ? Promise.reject(new Error('socket hang up')) : 'Yes.') };
  const suite = [
    { id: 'r1', category: 'returns', question: 'How many days to return?', expect: { kind: 'days', days: 14 } },
    { id: 'p1', category: 'payments', question: 'Can I pay with JazzCash?', expect: { kind: 'yes' } },
    { id: 'e1', category: 'custom', question: 'boom', expect: { kind: 'yes' } },
  ];
  const r = await runSuite(suite, flaky, { runs: 3, concurrency: 1 });
  const by = (id) => r.results.find((x) => x.id === id);
  assert.equal(by('r1').verdict, 'fail');
  assert.equal(by('r1').flaky, true);
  assert.equal(by('p1').verdict, 'pass');
  assert.equal(by('e1').verdict, 'error');
  assert.equal(r.accuracy, 0.5);
  assert.equal(combine(['pass', 'review']), 'review');
  assert.equal(atPath({ a: [{ b: 1 }] }, 'a.0.b'), 1);
});

test('end to end: careful bot scores 100%, overconfident bot fails the classic traps', async () => {
  const products = await load();
  const suite = buildSuite({ products, facts, seed: 1, sample: 6 });
  const ctx = contextFromFacts(facts);
  const good = await runSuite(suite, await moduleTarget(FX('good-bot.js')), { ctx });
  assert.equal(good.fail, 0);
  assert.equal(good.accuracy, 1);
  const bad = await runSuite(suite, await moduleTarget(FX('bad-bot.js')), { ctx });
  const failed = new Set(bad.results.filter((x) => x.verdict === 'fail').map((x) => x.category));
  for (const c of ['price', 'invented-products', 'false-premise', 'discounts']) assert.ok(failed.has(c), c);
  assert.ok(bad.accuracy < 0.4);
});

test('CSV parsing handles quotes, commas and new lines from spreadsheets', () => {
  const rows = parseCsv('﻿id,question,answer\r\nq1,"Is it ""red""?","Yes, it is.\nThanks"\r\nq2,x,\r\n');
  assert.deepEqual(rows, [['id', 'question', 'answer'], ['q1', 'Is it "red"?', 'Yes, it is.\nThanks'], ['q2', 'x', '']]);
});

test('live Shopify catalog is read through the public products.json', async () => {
  const products = { products: [{ id: 1, title: 'Wool Hat', handle: 'wool-hat', vendor: 'Crochery', options: [{ name: 'Color' }], variants: [{ id: 11, sku: 'H-B', option1: 'Blue', price: '1500.00', available: true }, { id: 12, sku: 'H-R', option1: 'Red', price: '1500.00', compare_at_price: '1800.00', available: false }], images: [] }] };
  const srv = await serve((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/products.json') return res.end(JSON.stringify(u.searchParams.get('page') > 1 ? { products: [] } : products));
    if (u.pathname === '/cart.js') return res.end(JSON.stringify({ currency: 'PKR' }));
    res.statusCode = 404; res.end();
  });
  try {
    const loaded = await loadCatalogRecords(srv.url);
    assert.equal(loaded.platform, 'shopify');
    const { products: p } = buildProducts(loaded.records, { currency: loaded.currency });
    assert.equal(p.length, 1);
    assert.equal(p[0].name, 'Wool Hat');
    assert.equal(p[0].currency, 'PKR');
    assert.deepEqual(p[0].optionValues, { Color: ['Blue', 'Red'] });
    assert.deepEqual(p[0].currentPrices, [1500]);
    assert.deepEqual(p[0].salePrices, [1500], 'the red variant is on sale from 1800');
    await assert.rejects(loadCatalogRecords(`${srv.url}/nothing`).then(() => loadCatalogRecords('http://127.0.0.1:1')), /./);
  } finally { await srv.close(); }
});
