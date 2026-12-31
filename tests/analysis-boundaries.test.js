import test from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MonumentAnalyzer } from '../src/core/analyzer.js';
import * as runs from '../src/core/run-directory.js';

function fixtures(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ember-safety-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('environment credentials belong only to the selected provider', t => {
  const original = { ...process.env };
  t.after(() => { process.env = original; });
  process.env.DEEPSEEK_API_KEY = 'deepseek-test-only';
  process.env.ANTHROPIC_API_KEY = 'claude-test-only';
  assert.equal(new MonumentAnalyzer({ provider: 'claude' }).apiKey, 'claude-test-only');
  delete process.env.DEEPSEEK_API_KEY;
  assert.ok(!new MonumentAnalyzer().apiKey);
  assert.equal(new MonumentAnalyzer({ apiKey: 'manual' }).apiKey, 'manual');
});

test('unknown providers fail before analysis', () => {
  assert.throws(() => new MonumentAnalyzer({ provider: 'typo' }), /provider/);
});

test('custom URLs cannot automatically inherit provider credentials', t => {
  const old = process.env.DEEPSEEK_API_KEY;
  t.after(() => {
    if (old === undefined) delete process.env.DEEPSEEK_API_KEY;
    else process.env.DEEPSEEK_API_KEY = old;
  });
  process.env.DEEPSEEK_API_KEY = 'deepseek-test-only';
  const apiUrl = 'https://example.invalid/model';
  assert.throws(() => new MonumentAnalyzer({ apiUrl }), /apiKey/);
  assert.equal(new MonumentAnalyzer({ apiUrl, apiKey: 'explicit' }).apiKey, 'explicit');
});

test('upstream errors never echo chat text into logs', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: false, status: 401, statusText: 'private-example', text: async () => 'private-example',
  }));
  for (const provider of ['claude', 'deepseek']) {
    const analyzer = new MonumentAnalyzer({ provider, apiKey: 'offline-only' });
    await assert.rejects(analyzer._callAI('test'), error => {
      assert.match(error.message, /401/);
      assert.doesNotMatch(error.message, /private-example/);
      return true;
    });
  }
});

test('invalid remote responses do not become empty successful reports', async t => {
  const analyzer = new MonumentAnalyzer({ apiKey: 'offline-only' });
  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ choices: [{ message: { content: ' ' } }] }),
  }));
  await assert.rejects(analyzer._callAI('test'));
  for (const text of ['not JSON', 'null', '{}', '{"trajectory": "bad"}']) {
    assert.throws(() => analyzer._parseJSON(text));
  }
  assert.deepEqual(analyzer._parseJSON('{"trajectory":[]}'), { trajectory: [] });
});

test('input may never alias generated artifacts, even with --no-burn', t => {
  const dir = fixtures(t);
  const source = join(dir, 'source.json');
  writeFileSync(source, 'original');
  const out = join(dir, 'monument.json');
  linkSync(source, out);
  for (const wechat of [source, out]) {
    assert.throws(() => runs.checkOutputPaths({ output: dir, wechat, burn: false }), /重叠/);
  }
  assert.equal(readFileSync(source, 'utf8'), 'original');
});

test('invalid incremental state stops a silent full scan', t => {
  const path = join(fixtures(t), 'state.json');
  assert.equal(runs.readSince(path), null);
  for (const raw of ['{"lastRun":', '{}', '{"lastRun":"invalid"}', '{"lastRun":null}']) {
    writeFileSync(path, raw);
    assert.throws(() => runs.readSince(path));
    assert.equal(readFileSync(path, 'utf8'), raw);
  }
  writeFileSync(path, '{"lastRun":"1970-01-01T00:00:01Z"}');
  assert.equal(runs.readSince(path), 1);
});
