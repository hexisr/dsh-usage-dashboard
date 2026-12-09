import test from 'node:test';
import assert from 'node:assert/strict';
import { zstdCompressSync } from 'node:zlib';
import {
  DEFAULT_PRICING,
  computeCost,
  aggregateMessages,
  decodeAll,
} from '../src/scan.mjs';

test('cost: 1M cache-miss input tokens, off-peak', () => {
  const date = new Date('2026-12-09T20:00:00'); // Wednesday evening
  const cost = computeCost({ inputTokens: 1_000_000 }, date, DEFAULT_PRICING);
  assert.equal(cost, 1.0);
});

test('cost: 1M cache-miss input tokens, peak', () => {
  const date = new Date('2026-12-09T10:00:00'); // Wednesday morning peak
  const cost = computeCost({ inputTokens: 1_000_000 }, date, DEFAULT_PRICING);
  assert.equal(cost, 2.0);
});

test('aggregate: totals and daily split', () => {
  const a = new Date('2026-12-09T10:00:00');
  const b = new Date('2026-12-10T20:00:00');
  const rows = [
    { usage: { inputTokens: 1_000_000, cacheReadTokens: 0, outputTokens: 0 }, date: a, model: 'deepseek-flash' },
    { usage: { inputTokens: 0, cacheReadTokens: 1_000_000, outputTokens: 0 }, date: b, model: 'deepseek-flash' },
  ];
  const result = aggregateMessages(rows, DEFAULT_PRICING, new Date('2026-12-10T20:00:00'));
  assert.equal(result.requests, 2);
  assert.equal(result.totalTokens, 2_000_000);
  assert.equal(result.days.length, 2);
  assert.equal(result.totalCost, 2.0 + 0.02);
});

test('decodeAll: concatenated zstd frames', () => {
  const one = Buffer.from(JSON.stringify({ a: 1 }) + '\n');
  const two = Buffer.from(JSON.stringify({ b: 2 }) + '\n');
  const buf = Buffer.concat([zstdCompressSync(one), zstdCompressSync(two)]);
  const text = decodeAll(buf);
  assert.match(text, /"a":1/);
  assert.match(text, /"b":2/);
});
