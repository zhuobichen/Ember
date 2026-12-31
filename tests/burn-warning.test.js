import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.js', import.meta.url));
const fixture = JSON.stringify([{ sender: 'fixture', senderName: 'user', timestamp: 1741561020,
  content: 'synthetic offline text', type: 1 }]);

// burn 只接受用户显式给出的路径，测试全部在临时目录里用假数据跑。
function runBurn(t, buildTargets) {
  const root = mkdtempSync(join(tmpdir(), 'ember-burn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'out');
  mkdirSync(output);
  const targets = buildTargets(root);
  const result = spawnSync(process.execPath, [entry, 'burn', ...targets, '--output', output], {
    cwd: root, encoding: 'utf8', timeout: 30000,
    env: { HOME: root, USERPROFILE: root },
  });
  return { root, output, result };
}

function assertNoRetentionPromise(stdout) {
  assert.ok(!stdout.includes('保留输入文件'), 'burn 不得再承诺保留输入文件');
  assert.ok(!stdout.includes('仅处理本次运行创建的临时数据'), 'burn 不再声称只处理自建临时数据');
}

test('burn says it deletes the files it was pointed at, and does delete them', t => {
  let input;
  const { result } = runBurn(t, root => {
    input = join(root, 'input.json');
    writeFileSync(input, fixture);
    return ['--files', input];
  });
  const stdout = result.stdout;
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(input), false, 'burn 仍然销毁用户显式指定的文件');
  assertNoRetentionPromise(stdout);
  assert.match(stdout, /破坏性操作/);
  assert.match(stdout, /覆写并删除/);
  assert.ok(stdout.includes(input), '警告里逐个列出将被销毁的文件');
  assert.match(stdout, /销毁文件数: 1/);
  assert.ok(stdout.indexOf('破坏性操作') < stdout.indexOf('焚毁完成'), '警告必须在销毁之前出现');
});

test('burn warns about every file inside a caller directory before deleting it', t => {
  const files = {};
  const { result } = runBurn(t, root => {
    const dir = join(root, 'dir');
    mkdirSync(join(dir, 'nested'), { recursive: true });
    files.outer = join(dir, 'a.json');
    files.inner = join(dir, 'nested', 'b.json');
    writeFileSync(files.outer, fixture);
    writeFileSync(files.inner, fixture);
    return ['--dir', dir];
  });
  const stdout = result.stdout;
  assert.equal(result.status, 0, result.stderr);
  for (const file of [files.outer, files.inner]) {
    assert.ok(stdout.includes(file), `警告里没有列出 ${file}`);
    assert.equal(existsSync(file), false);
  }
  assertNoRetentionPromise(stdout);
  assert.match(stdout, /共 2 个文件将被销毁/);
  assert.ok(stdout.indexOf('破坏性操作') < stdout.indexOf('焚毁完成'));
});
