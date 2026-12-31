import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { DataMerger } from '../src/core/merge.js';
import { createEmptyData, updateMeta } from '../src/core/schema.js';
import { MonumentGenerator } from '../src/core/generator.js';

test('large chat export is merged without spreading messages into arguments', () => {
  const messages = Array.from({ length: 160000 }, (_, i) =>
    ({ messageId: String(i), timestamp: i + 1, chatId: 'one', sender: 'demo', platform: 'qq' }));
  const result = new DataMerger().merge([{ messages, contacts: [] }]);
  assert.equal(result.meta.totalMessages, messages.length);
  assert.deepEqual(result.meta.timeRange, { start: 1, end: messages.length });
});

test('clearing a selection clears stale dates', () => {
  const data = createEmptyData();
  data.messages.push({ platform: 'qq', timestamp: 120 });
  updateMeta(data);
  data.messages = [];
  updateMeta(data);
  assert.deepEqual(data.meta.timeRange, { start: 0, end: 0 });
});

test('equal timestamps and missing IDs are insufficient to discard distinct messages', () => {
  const msg = { platform: 'qq', chatId: 'one', timestamp: 1, sender: 'demo' };
  const result = new DataMerger().merge([{ contacts: [], messages: [
    { ...msg, content: 'first' }, { ...msg, content: 'second' },
    { ...msg, messageId: 'id' }, { ...msg, messageId: 'id' },
  ] }]);
  assert.equal(result.messages.length, 3);
});

test('failed HTML rendering leaves the last complete pair untouched', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'output-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const generator = new MonumentGenerator();
  const files = generator.generate({ epitaph: 'first' }, dir);
  const old = [files.jsonPath, files.htmlPath].map(file => fs.readFileSync(file, 'utf8'));
  generator._renderHTML = () => { throw new Error('render failed'); };
  assert.throws(() => generator.generate({ epitaph: 'second' }, dir), /render failed/);
  assert.deepEqual([files.jsonPath, files.htmlPath].map(file => fs.readFileSync(file, 'utf8')), old);
});

test('an offline report cannot certify deletion, and all labels are rendered as text', () => {
  const label = 'Research <2026> & notes';
  const html = new MonumentGenerator()._renderHTML({
    trajectory: [{ year: label }], keywords: [{ year: label, words: [] }],
    meta: { platforms: [label] }, stats: { totalMessages: label },
  });
  assert.doesNotMatch(html, /原始数据已焚毁/);
  assert.ok(!html.includes(label));
  assert.ok(html.includes('Research &lt;2026&gt; &amp; notes'));
});

test('incremental statistics follow the selected platform and contact ID', () => {
  const merger = new DataMerger();
  const data = merger.merge([{ messages: [
    { platform: 'qq', chatId: '1', timestamp: 100 },
    { platform: 'wx', chatId: '1', timestamp: 200 },
    { platform: 'wx', chatId: '1', timestamp: 0 },
  ], contacts: [{ platform: 'qq', chatId: '1' }, { platform: 'wx', id: '1', msgCount: 9 }] }]);
  merger.selectSince(data, 150);
  assert.deepEqual(data.meta.platforms, ['wx']);
  assert.equal(data.meta.totalMessages, 2);
  assert.deepEqual(data.meta.timeRange, { start: 200, end: 200 });
  assert.deepEqual(data.contacts, [{ platform: 'wx', id: '1', msgCount: 2 }]);
});

test('second file replacement failure rolls the first file back', t => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'output-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const generator = new MonumentGenerator();
  const files = generator.generate({ epitaph: 'first' }, dir);
  const old = [files.jsonPath, files.htmlPath].map(file => fs.readFileSync(file, 'utf8'));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === files.htmlPath) throw new Error('read-only');
    return rename(from, to);
  });
  assert.throws(() => generator.generate({ epitaph: 'second' }, dir), /read-only/);
  assert.deepEqual([files.jsonPath, files.htmlPath].map(file => fs.readFileSync(file, 'utf8')), old);
});
