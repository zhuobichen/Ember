import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Existing output/temp can contain unrelated exports and previous --no-burn runs.
export function createRunDirectory(output) {
  mkdirSync(output, { recursive: true });
  return mkdtempSync(join(output, 'temp-'));
}

// 只删本次 createRunDirectory() 自己造出来的那个目录；别人的 temp-* 一律不碰。
// 清理失败不抛异常，而是把错误返回：它通常在 finally 里被调用，此时抛异常会
// 顶掉真正要暴露的原始错误。`remove` 可注入，便于测试删除失败的分支。
export function discardRunDirectory(dir, { remove = rmSync } = {}) {
  try {
    remove(dir, { recursive: true, force: true });
    return null;
  } catch (error) {
    return error;
  }
}

export function readSince(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  const value = JSON.parse(text)?.lastRun;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error('增量记录无效，请检查 .ember-state.json');
  }
  return Math.floor(Date.parse(value) / 1000);
}

export function checkOutputPaths(options) {
  const targets = ['monument.json', 'monument.html'].map(name => join(options.output, name));
  if (options.burn !== false) targets.push(join(options.output, 'burn-report.json'));
  if (options.incremental) targets.push(join(process.cwd(), '.ember-state.json'));
  const existing = targets.map(name => statSync(name, { throwIfNoEntry: false })).filter(Boolean);
  for (const key of ['wechat', 'qq', 'feishu', 'tiebaFile', 'zhihuFile', 'wxDb']) {
    if (!options[key]) continue;
    const source = statSync(options[key], { throwIfNoEntry: false });
    if (source && existing.some(out => out.dev === source.dev && out.ino === source.ino)) {
      throw new Error('输入与输出文件重叠，请使用其他输出目录。');
    }
  }
}
