import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRunDirectory } from '../src/core/run-directory.js';

test('a new run never reuses shared temp files or a previous run', t => {
  const root = mkdtempSync(join(tmpdir(), 'ember-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'out');
  const first = createRunDirectory(output);
  const shared = join(output, 'temp');
  mkdirSync(shared);
  for (const folder of [first, shared]) {
    writeFileSync(join(folder, 'unified-data.json'), 'original');
  }
  const second = createRunDirectory(output);
  assert.equal(dirname(second), output);
  assert.deepEqual(readdirSync(second), []);
  for (const folder of [first, shared]) {
    assert.notEqual(folder, second);
    assert.equal(readFileSync(join(folder, 'unified-data.json'), 'utf8'), 'original');
  }
});

test('legacy extraction cleanup leaves unrelated JSON intact', async t => {
  const { MessageExtractor } = await import('../src/core/extractor.js');
  const root = mkdtempSync(join(tmpdir(), 'ember-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const shared = join(root, 'output', 'temp');
  mkdirSync(shared, { recursive: true });
  const file = join(shared, 'keep.json');
  writeFileSync(file, 'keep');
  const previous = process.cwd();
  try {
    process.chdir(root);
    new MessageExtractor().cleanTemp();
    assert.equal(readFileSync(file, 'utf8'), 'keep');
  } finally {
    process.chdir(previous);
  }
});
