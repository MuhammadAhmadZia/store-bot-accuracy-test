import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv, csvCell } from '../src/targets.js';

const run = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, '..', 'bin', 'store-bot-accuracy-test.js');
const FX = (f) => join(here, 'fixtures', f);
const cli = async (args, opts = {}) => { try { const r = await run('node', [BIN, ...args], opts); return { code: 0, ...r }; } catch (e) { return { code: e.code, stdout: e.stdout, stderr: e.stderr }; } };

test('argument and input errors exit 2 with a clear message', async () => {
  const cases = [[['frobnicate'], /Unknown command/], [['run', '--catalog', FX('catalog.jsonl')], /exactly one bot/], [['run', '--catalog', FX('catalog.jsonl'), '--module', 'a.js', '--answers', 'b.csv'], /exactly one bot/],
    [['run', '--module', FX('good-bot.js')], /--catalog/], [['run', '--catalog', FX('catalog.jsonl'), '--module', FX('good-bot.js'), '--runs', '0'], /at least 1/], [['questions', '--catalog', FX('catalog.jsonl'), '--colour'], /Unknown option/],
    [['run', '--catalog', '/no/such.csv', '--module', FX('good-bot.js')], /Could not read the catalog/], [['run', '--catalog', FX('catalog.jsonl'), '--http', 'http://x', '--header', 'bad'], /Name: value/]];
  for (const [a, re] of cases) { const r = await cli(a); assert.equal(r.code, 2, a.join(' ')); assert.match(r.stderr, re, a.join(' ')); }
  const dir = await mkdtemp(join(tmpdir(), 'sbat-'));
  await writeFile(join(dir, 'f.json'), JSON.stringify({ storeName: 'My Store', returns: { accepted: 'yes' } }));
  const bf = await cli(['run', '--catalog', FX('catalog.jsonl'), '--facts', join(dir, 'f.json'), '--module', FX('good-bot.js')]);
  assert.match(bf.stderr, /returns.accepted must be true or false/);
});

test('init writes a template and refuses to overwrite', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sbat-'));
  const r = await cli(['init'], { cwd: dir });
  assert.equal(r.code, 0);
  assert.ok(JSON.parse(await readFile(join(dir, 'store-facts.json'), 'utf8')).returns);
  assert.equal((await cli(['init'], { cwd: dir })).code, 2);
});

test('manual workflow: export questions, fill answers in a spreadsheet, grade them', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sbat-'));
  const suiteFile = join(dir, 'suite.json');
  const q = await cli(['questions', '--catalog', FX('catalog.jsonl'), '--facts', FX('facts.json'), '--products', '6', '--out', suiteFile]);
  assert.equal(q.code, 0, q.stderr);
  const csvFile = join(dir, 'questions.csv');
  const rows = parseCsv(await readFile(csvFile, 'utf8'));
  assert.deepEqual(rows[0], ['id', 'category', 'question', 'answer']);
  // Answer every question with the careful bot, as an owner would by copy-paste.
  const { ask } = await import(FX('good-bot.js'));
  const filled = [rows[0].join(','), ...await Promise.all(rows.slice(1).map(async (r) => [r[0], r[1], r[2], await ask(r[2])].map(csvCell).join(',')))].join('\n');
  await writeFile(csvFile, filled);
  const g = await cli(['run', '--suite', suiteFile, '--answers', csvFile, '--json']);
  const res = JSON.parse(g.stdout);
  assert.equal(res.fail, 0);
  assert.equal(res.missing, 0);
  assert.equal(res.total, rows.length - 1);
});

test('report, markdown, --fail-on and --min-score with a module bot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sbat-'));
  const md = join(dir, 'r.md');
  const bad = await cli(['run', '--catalog', FX('catalog.jsonl'), '--facts', FX('facts.json'), '--module', FX('bad-bot.js'), '--md', md, '--fail-on', 'fail']);
  assert.equal(bad.code, 1);
  assert.match(bad.stdout, /Wrong answers \(fix these first\)/);
  assert.match(bad.stdout, /Moffatt v\. Air Canada/);
  assert.match(await readFile(md, 'utf8'), /\*\*Score: \d+% correct\*\*/);
  const good = await cli(['run', '--catalog', FX('catalog.jsonl'), '--facts', FX('facts.json'), '--module', FX('good-bot.js'), '--min-score', '95', '--runs', '2']);
  assert.equal(good.code, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /asked 2 times each/);
});
