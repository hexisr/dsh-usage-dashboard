import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

export const DEFAULT_PRICING = {
  currency: 'CNY',
  unit: 'per_million_tokens',
  // DeepSeek public list prices, in CNY per 1M tokens.
  // Peak: weekdays 09:00-12:00 and 14:00-18:00 local time.
  peakHours: [[9, 12], [14, 18]],
  default: {
    offpeak: { cacheHit: 0.02, cacheMiss: 1.0, output: 4.0 },
    peak: { cacheHit: 0.04, cacheMiss: 2.0, output: 8.0 },
  },
  models: {},
};

export function decodeAll(buf) {
  const starts = [];
  let i = 0;
  while (true) {
    const k = buf.indexOf(MAGIC, i);
    if (k < 0) break;
    starts.push(k);
    i = k + 4;
  }
  if (starts.length === 0) {
    try { return zstdDecompressSync(buf).toString('utf8'); } catch { return ''; }
  }
  const parts = [];
  for (let a = 0; a < starts.length; a++) {
    const end = a + 1 < starts.length ? starts[a + 1] : buf.length;
    try { parts.push(zstdDecompressSync(buf.subarray(starts[a], end))); } catch { /* skip */ }
  }
  return Buffer.concat(parts).toString('utf8');
}

export function walkZstd(root, maxDepth = 8) {
  const files = [];
  (function walk(dir, depth) {
    if (depth > maxDepth) return;
    let entries = [];
    try { entries = readdirSync(dir); } catch { return; }
    for (const name of entries) {
      if (name === 'node_modules' || name === 'dsh-runtimes' || name === 'attachments' || name === '.git') continue;
      const p = join(dir, name);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, depth + 1);
      else if (name.endsWith('.zstd')) files.push(p);
    }
  })(root, 0);
  return files;
}

export function isPeak(date, pricing = DEFAULT_PRICING) {
  const day = date.getDay();
  if (day === 0 || day === 6) return false;
  const h = date.getHours() + date.getMinutes() / 60;
  return (pricing.peakHours || DEFAULT_PRICING.peakHours).some(([a, b]) => h >= a && h < b);
}

export function ratesFor(model, pricing = DEFAULT_PRICING) {
  const byModel = pricing.models?.[model];
  return byModel || pricing.default || DEFAULT_PRICING.default;
}

export function computeCost(usage, date, pricing = DEFAULT_PRICING, model = '') {
  const rates = ratesFor(model, pricing);
  const band = isPeak(date, pricing) ? 'peak' : 'offpeak';
  const p = rates[band] || rates.offpeak;
  const input = Number(usage.inputTokens || 0);
  const hit = Number(usage.cacheReadTokens || 0);
  const output = Number(usage.outputTokens || 0);
  return (input * p.cacheMiss + hit * p.cacheHit + output * p.output) / 1e6;
}

export function localDay(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function aggregateMessages(messages, pricing = DEFAULT_PRICING, fallbackDate = new Date()) {
  const byDay = new Map();
  const byModel = new Map();
  let totalTokens = 0;
  let totalCost = 0;
  let requests = 0;

  for (const item of messages) {
    const usage = item.usage;
    if (!usage) continue;
    const date = item.date instanceof Date && !Number.isNaN(item.date.getTime()) ? item.date : fallbackDate;
    const input = Number(usage.inputTokens || 0);
    const hit = Number(usage.cacheReadTokens || 0);
    const output = Number(usage.outputTokens || 0);
    const tokens = input + hit + output;
    const cost = computeCost(usage, date, pricing, item.model || '');
    const day = localDay(date);
    const row = byDay.get(day) || { date: day, input: 0, cacheRead: 0, output: 0, tokens: 0, cost: 0, requests: 0 };
    row.input += input;
    row.cacheRead += hit;
    row.output += output;
    row.tokens += tokens;
    row.cost += cost;
    row.requests += 1;
    byDay.set(day, row);

    const model = item.model || 'unknown';
    const mrow = byModel.get(model) || { model, tokens: 0, cost: 0, requests: 0 };
    mrow.tokens += tokens;
    mrow.cost += cost;
    mrow.requests += 1;
    byModel.set(model, mrow);

    totalTokens += tokens;
    totalCost += cost;
    requests += 1;
  }

  const days = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const models = [...byModel.values()].sort((a, b) => b.cost - a.cost);
  return { days, models, totalTokens, totalCost, requests };
}

export function extractUsage(json, fallbackDate) {
  const usage = json?.data?.usage || json?.usage;
  if (!usage) return null;
  const rawTime = json.time ?? json.data?.time ?? json.timestamp ?? json.data?.timestamp;
  const date = rawTime ? new Date(rawTime) : fallbackDate;
  const model = json.data?.model || json.model || json.data?.request?.model || '';
  return {
    usage,
    date: Number.isNaN(date.getTime()) ? fallbackDate : date,
    model,
  };
}

export function scanDshHome(root, pricing = DEFAULT_PRICING, now = new Date()) {
  const files = walkZstd(root);
  let messages = 0;
  const rows = [];

  for (const file of files) {
    let text;
    try { text = decodeAll(readFileSync(file)); } catch { continue; }
    let fallback = new Date();
    try { fallback = statSync(file).mtime; } catch { /* use now */ }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let json;
      try { json = JSON.parse(line); } catch { continue; }
      const item = extractUsage(json, fallback);
      if (!item) continue;
      rows.push(item);
      messages += 1;
    }
  }

  const agg = aggregateMessages(rows, pricing, now);
  const today = localDay(now);
  const last7Start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const todayRow = agg.days.find((d) => d.date === today) || { tokens: 0, cost: 0, requests: 0 };
  const last7 = agg.days.filter((d) => d.date >= localDay(last7Start));
  const sum = (key) => last7.reduce((a, b) => a + b[key], 0);

  return {
    generatedAt: now.toISOString(),
    dshHome: root,
    files: files.length,
    messages,
    summary: {
      today,
      todayTokens: todayRow.tokens,
      todayCost: todayRow.cost,
      todayRequests: todayRow.requests,
      last7Tokens: sum('tokens'),
      last7Cost: sum('cost'),
      last7Requests: sum('requests'),
      totalTokens: agg.totalTokens,
      totalCost: agg.totalCost,
      totalRequests: agg.requests,
    },
    days: agg.days,
    models: agg.models,
    pricing: { currency: pricing.currency || 'CNY', unit: pricing.unit || 'per_million_tokens' },
  };
}
