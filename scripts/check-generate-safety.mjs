// Offline smoke test after installing the CLI dependencies. Use only synthetic
// input. Replace both cleanup and network access before loading the CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

test('generate preserves the caller input and scopes cleanup to its own run', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'ember-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const fixture = JSON.stringify([{ sender: 'fixture', senderName: 'user', timestamp: 1741561020,
    content: 'synthetic offline text', type: 1 }]);
  writeFileSync(join(cwd, 'input.json'), fixture);
  const entry = new URL('../src/index.js', import.meta.url).href;
  const burner = new URL('../src/core/burner.js', import.meta.url).href;
  const script = [
    "import fs from 'node:fs';",
    'import {DataBurner} from ' + JSON.stringify(burner) + ';',
    "globalThis.fetch = () => { throw Error('network disabled'); };",
    "DataBurner.prototype.burn = async files => fs.writeFileSync('planned.json', JSON.stringify(files));",
    "DataBurner.prototype.burnDirectory = async dir => fs.writeFileSync('dir.json', JSON.stringify(dir));",
    "DataBurner.prototype.saveReport = () => ({reportPath:'simulated'});",
    'DataBurner.prototype.printSummary = () => {};',
    "process.argv = [process.execPath, 'ember', 'generate', '--wechat', 'input.json', '--incremental'];",
    'await import(' + JSON.stringify(entry) + ');',
  ].join('\n');
  writeFileSync(join(cwd, 'run.mjs'), script);
  const result = spawnSync(process.execPath, ['run.mjs'], {
    cwd, env: { HOME: cwd, USERPROFILE: cwd }, encoding: 'utf8', timeout: 15000,
  });
  assert.equal(result.status, 0, result.stderr);
  const read = name => JSON.parse(readFileSync(join(cwd, name), 'utf8'));
  const dir = read('dir.json');
  assert.ok(dir.startsWith(join('output', 'temp-')));
  assert.deepEqual(read('planned.json'), [join(dir, 'unified-data.json'), join(dir, 'analysis-result.json')]);
  assert.equal(readFileSync(join(cwd, 'input.json'), 'utf8'), fixture);
  assert.equal(read('output/monument.json').meta.analysisMode, 'local-simulation');
  assert.equal(read('.ember-state.json').messages, 1);
  // generate 保留输入，因此它的「保留输入文件」文案必须仍然成立；
  // 破坏性警告只属于独立的 burn 命令（见 tests/burn-warning.test.js）。
  assert.match(result.stdout, /仅处理本次运行创建的临时数据，保留输入文件/);
  assert.doesNotMatch(result.stdout, /破坏性操作/);
});
