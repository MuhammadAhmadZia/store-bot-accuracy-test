// How to ask the bot. Each target is { name, ask(question) -> Promise<string> }.
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const UA = 'store-bot-accuracy-test/0.1 (+https://www.ahmadzia.com/tools/store-bot-accuracy-test)';

/** Read a value at a dot path: "choices.0.message.content". */
export function atPath(obj, path) {
  if (!path) return obj;
  return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[/^\d+$/.test(k) ? Number(k) : k]), obj);
}

async function post(url, body, headers, { timeoutMs = 60000, fetchImpl = globalThis.fetch, retries = 2 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': UA, ...headers }, body: JSON.stringify(body), signal: ctl.signal });
      const text = await r.text();
      if (r.status === 429 || r.status >= 500) throw Object.assign(new Error(`HTTP ${r.status}`), { retry: true, status: r.status });
      if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`), { status: r.status });
      return text;
    } catch (e) {
      lastErr = e.name === 'AbortError' ? Object.assign(new Error(`timed out after ${timeoutMs / 1000}s`), { retry: true }) : e;
      if (!lastErr.retry && !/fetch failed|ECONNRESET|ETIMEDOUT|EAI_AGAIN/.test(String(lastErr.message))) throw lastErr;
      if (attempt < retries) await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
    } finally { clearTimeout(t); }
  }
  throw lastErr;
}

/** OpenAI-compatible chat completions endpoint (your own backend, a proxy, or a model provider). */
export function openaiTarget({ url, model, apiKey, system, temperature, timeoutMs, fetchImpl }) {
  if (!url) throw new Error('openai target needs a URL ending in /chat/completions');
  return {
    name: `openai-compatible ${url}${model ? ` (${model})` : ''}`,
    async ask(question) {
      const messages = [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: question }];
      const body = { messages, ...(model ? { model } : {}), ...(temperature !== undefined ? { temperature } : {}) };
      const text = await post(url, body, apiKey ? { authorization: `Bearer ${apiKey}` } : {}, { timeoutMs, fetchImpl });
      const json = JSON.parse(text);
      const out = atPath(json, 'choices.0.message.content');
      if (typeof out !== 'string') throw new Error('Response has no choices[0].message.content');
      return out;
    },
  };
}

/** Any JSON HTTP endpoint. bodyTemplate is JSON text with {{message}} where the question goes. */
export function httpTarget({ url, bodyTemplate = '{"message":"{{message}}"}', replyPath, headers = {}, timeoutMs, fetchImpl }) {
  if (!url) throw new Error('http target needs a URL');
  JSON.parse(bodyTemplate.replace(/\{\{message\}\}/g, 'x')); // fail early on a broken template
  return {
    name: `http ${url}`,
    async ask(question) {
      const body = JSON.parse(bodyTemplate.replace(/"\{\{message\}\}"/g, JSON.stringify(question)).replace(/\{\{message\}\}/g, JSON.stringify(question).slice(1, -1)));
      const text = await post(url, body, headers, { timeoutMs, fetchImpl });
      let json;
      try { json = JSON.parse(text); } catch { return text; }
      const out = replyPath ? atPath(json, replyPath) : (typeof json === 'string' ? json : json.reply ?? json.answer ?? json.message ?? json.text ?? json.output);
      if (out == null) throw new Error(`Could not find the reply in the response. Use --reply-path (keys: ${Object.keys(json || {}).join(', ')})`);
      return typeof out === 'string' ? out : JSON.stringify(out);
    },
  };
}

/** A JavaScript module exporting ask(question) (default or named). */
export async function moduleTarget(file) {
  const mod = await import(pathToFileURL(resolve(file)).href);
  const fn = mod.ask || mod.default;
  if (typeof fn !== 'function') throw new Error(`${file} must export a function ask(question) that returns the bot's reply`);
  return { name: `module ${file}`, ask: async (q) => String(await fn(q)) };
}

/** Answers collected by hand (CSV with id,question,answer or JSONL with {id, answer}). */
export async function answersTarget(file) {
  const text = await readFile(file, 'utf8');
  const map = new Map();
  if (/\.jsonl?$/i.test(file) || text.trim().startsWith('{')) {
    for (const line of text.split(/\r?\n/)) { if (!line.trim()) continue; const o = JSON.parse(line); if (o.id) map.set(o.id, (map.get(o.id) || []).concat(String(o.answer ?? ''))); }
  } else {
    const rows = parseCsv(text);
    const head = rows.shift()?.map((h) => h.trim().toLowerCase()) || [];
    const id = head.indexOf('id'), ans = head.indexOf('answer');
    if (id < 0 || ans < 0) throw new Error(`${file} needs "id" and "answer" columns (export them with: store-bot-accuracy-test questions)`);
    for (const r of rows) if (r[id]) map.set(r[id].trim(), (map.get(r[id].trim()) || []).concat(r[ans] ?? ''));
  }
  const used = new Map();
  return {
    name: `answers from ${file}`,
    offline: true,
    has: (qid) => map.has(qid),
    all: (qid) => map.get(qid) || [],
    async ask(_question, qid) {
      const list = map.get(qid);
      if (!list) return null;
      const i = used.get(qid) || 0;
      used.set(qid, i + 1);
      return list[Math.min(i, list.length - 1)];
    },
  };
}

/** RFC 4180 CSV, enough for questions/answers files edited in a spreadsheet. */
export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

export const csvCell = (v) => (/[",\n\r]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
