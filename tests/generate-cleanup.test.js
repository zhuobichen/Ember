import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { discardRunDirectory } from '../src/core/run-directory.js';

const entry = new URL('../src/index.js', import.meta.url).href;
const analyzer = new URL('../src/core/analyzer.js', import.meta.url).href;
// 微信 raw 格式：createTime 才会映射成 timestamp，增量窗口判断才有时间可用。
const fixture = JSON.stringify([{ createTime: 1741561020, senderName: 'user', content: 'synthetic offline text', type: 1 }]);

/**
 * 在临时 cwd 里跑一次真实 CLI。事先放一个 output/temp-previous，
 * 用来断言本次运行只清理自己新建的 temp-*，不会顺手删掉别人的。
 */
function runCli(t, { args = [], prelude = [], state = null } = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'ember-cli-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const outputDir = join(cwd, 'output');
  mkdirSync(join(outputDir, 'temp-previous'), { recursive: true });
  writeFileSync(join(outputDir, 'temp-previous', 'keep.json'), 'keep');
  writeFileSync(join(cwd, 'input.json'), fixture);
  if (state) writeFileSync(join(cwd, '.ember-state.json'), JSON.stringify(state));
  const script = [
    ...prelude,
    `process.argv = [process.execPath, 'ember', 'generate', '--wechat', 'input.json'${args.map(a => ', ' + JSON.stringify(a)).join('')}];`,
    `await import(${JSON.stringify(entry)});`,
  ].join('\n');
  writeFileSync(join(cwd, 'run.mjs'), script);
  const result = spawnSync(process.execPath, ['run.mjs'], {
    cwd, env: { HOME: cwd, USERPROFILE: cwd }, encoding: 'utf8', timeout: 20000,
  });
  const runs = readdirSync(outputDir).filter(name => name.startsWith('temp-') && name !== 'temp-previous');
  return { result, runs, outputDir };
}

test('a failed analyze leaves no temp directory holding the chat log', t => {
  const { result, runs } = runCli(t, {
    prelude: [
      `import { MonumentAnalyzer } from ${JSON.stringify(analyzer)};`,
      "MonumentAnalyzer.prototype.analyze = async () => { throw new Error('simulated analyze failure'); };",
    ],
  });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  // 清理不能把原始错误吞掉或替换掉
  assert.match(result.stderr, /simulated analyze failure/);
  assert.deepEqual(runs, []);
});

test('an incremental run without new messages leaves no empty temp directory', t => {
  const { result, runs, outputDir } = runCli(t, {
    args: ['--incremental'],
    state: { lastRun: '2025-03-11T00:00:00.000Z', messages: 1 },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /增量窗口内没有新消息/);
  assert.deepEqual(runs, []);
  // 旧目录和旧文件都不该被碰
  assert.equal(readFileSync(join(outputDir, 'temp-previous', 'keep.json'), 'utf8'), 'keep');
});

test('--no-burn still keeps this run temp directory for inspection', t => {
  const { result, runs, outputDir } = runCli(t, { args: ['--no-burn'] });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(runs.length, 1);
  const data = readFileSync(join(outputDir, runs[0], 'unified-data.json'), 'utf8');
  assert.match(data, /synthetic offline text/);
});

test('a failing cleanup returns the error instead of throwing over the original one', t => {
  const root = mkdtempSync(join(tmpdir(), 'ember-clean-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, 'temp-abc');
  mkdirSync(dir);
  const failure = discardRunDirectory(dir, {
    remove: () => { throw new Error('simulated EPERM'); },
  });
  assert.equal(failure?.message, 'simulated EPERM');
  assert.equal(existsSync(dir), true, 'cleanup failure must leave the path for the warning');
  assert.equal(discardRunDirectory(dir), null);
  assert.equal(existsSync(dir), false);
  // 目录已经被焚毁器删掉时再清理不算错误
  assert.equal(discardRunDirectory(dir), null);
});
