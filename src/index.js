#!/usr/bin/env node

/**
 * 一个人的纪念碑 - 主入口
 *
 * 用法:
 *   node src/index.js generate --wechat <path> --qq <path>  # 从导出文件生成
 *   node src/index.js generate --test-data                   # 用测试数据生成
 *   node src/index.js burn --dir <path>                      # 焚毁指定目录
 *   node src/index.js generate --test-data --no-burn         # 生成但不焚毁（调试用）
 */

import { program } from 'commander';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

// 加载 .env 环境变量
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

import { WechatAdapter } from './adapters/wechat-adapter.js';
import { QQAdapter } from './adapters/qq-adapter.js';
import { FeishuAdapter } from './adapters/feishu-adapter.js';
import { checkOutputPaths, createRunDirectory, discardRunDirectory, readSince } from './core/run-directory.js';
import { DataMerger } from './core/merge.js';
import { MonumentAnalyzer } from './core/analyzer.js';
import { MonumentGenerator } from './core/generator.js';
import { DataBurner } from './core/burner.js';
import { MessageExtractor } from './core/extractor.js';
import { cliAvailable } from './core/cli-bridge.js';
import { getCelebrityData, listCelebrities } from './datasets/index.js';

program
  .name('monument')
  .description('一个人的纪念碑 - A Person\'s Monument')
  .version('0.1.0');

// generate 命令
program
  .command('generate')
  .description('生成人生纪念碑')
  .option('--wechat <path>', '微信导出 JSON 文件路径')
  .option('--qq <path>', 'QQ 导出 JSON 文件路径')
  .option('--feishu <path>', '飞书导出 JSON 文件路径')
  .option('--feishu-export', '通过 lark-cli 直接导出飞书数据')
  .option('--feishu-start <iso>', '飞书导出开始时间 ISO 8601 (如 2023-01-01T00:00:00+08:00)')
  .option('--feishu-end <iso>', '飞书导出结束时间 ISO 8601')
  .option('--feishu-chat <id>', '飞书指定聊天 ID (不指定则获取所有群聊)')
  .option('--test-data', '使用测试模拟数据')
  .option('--celebrity <name>', '使用内置名人数据集（如 libai）')
  .option('--list-celebrities', '列出所有可用名人数据集')
  .option('--auto', '自动提取所有平台的聊天记录')
  .option('--auto-wechat', '自动提取微信（需 --wx-db 或 --wechat-file）')
  .option('--auto-feishu', '自动提取飞书（需 .env 配置 FEISHU_APP_ID/SECRET）')
  .option('--auto-qq', '自动提取 QQ（需 OneBot HTTP API 运行中）')
  .option('--auto-qqzone', '自动提取 QQ空间（需 --qzone-uin；cookie 可省略，自动读 qchat-cli/.qzone-cookie）')
  .option('--tieba-tid <id>', '提取贴吧某帖子的楼层（走 zhaowen-skill 的 tieba 脚本，用浏览器登录态）')
  .option('--tieba-kw <name>', '提取贴吧某吧的帖子列表')
  .option('--tieba-pages <n>', '贴吧列表翻几页（配合 --tieba-kw，一页 30 条）')
  .option('--tieba-file <path>', '从已保存的贴吧 HTML 离线解析')
  .option('--zhihu-qid <id>', '提取知乎某问题的首屏回答')
  .option('--zhihu-file <path>', '从已保存的知乎 HTML 离线解析')
  .option('--wx-db <path>', '微信数据库路径（MSG0.db 或已解密的 .db）')
  .option('--wx-key <hex>', '微信数据库密钥（64位 hex）')
  .option('--wx-id <wxid>', '微信 wxid')
  .option('--wx-4x', '微信 4.x 格式数据库')
  .option('--wx-talker <wxid>', '微信指定聊天对象')
  .option('--qq-url <url>', 'OneBot HTTP API 地址（默认 http://localhost:5700）')
  .option('--qq-group <id>', 'QQ 群号')
  .option('--qq-user <id>', 'QQ 好友号')
  .option('--qq-export', '通过 qce（qchat-cli）直接导出 QQ 记录（需 --qq-target）')
  .option('--qq-target <id>', 'QQ 群号或好友 QQ 号（配合 --qq-export）')
  .option('--qq-account <name>', 'qce 账号名（多账号时用，见 qce account list）')
  .option('--qq-self <uin>', '自己的 QQ 号（不给则从 qce login --test 自动探测）')
  .option('--qq-cli <cmd>', 'qce 可执行名/路径', 'qce')
  .option('--qq-limit <n>', 'QQ 导出条数上限（0 = 全部）')
  .option('--wechat-export', '通过 weflow-cli 直接导出微信记录（需 --wx-talker）')
  .option('--weflow-cli <cmd>', 'weflow-cli 可执行名/路径', 'weflow-cli')
  .option('--wechat-limit <n>', '微信导出条数上限（0 = 全部）')
  .option('--qzone-uin <qq>', 'QQ空间 QQ 号')
  .option('--qzone-cookie <cookie>', 'QQ空间登录 cookie（省略则自动读 qchat-cli/.qzone-cookie）')
  .option('--no-burn', '保留本次运行的临时数据（输入文件始终保留）')
  .option('--provider <name>', 'AI 提供商: deepseek | claude', 'deepseek')
  .option('--output <dir>', '输出目录', './output')
  .option('--since <when>', '只要这个时间之后的消息（ISO 日期或秒级时间戳）')
  .option('--incremental', '增量模式：自动读 .ember-state.json 的 lastRun，本次成功后更新时间')
  .option('--bili-history', '提取 B站观看历史（需 BILI_COOKIE）')
  .option('--bili-fav', '提取 B站收藏夹（需 BILI_COOKIE）')
  .option('--bili-popular', '提取 B站热门（无需登录）')
  .option('--bili-search <kw>', '搜索 B站视频（无需登录）')
  .option('--bili-watchtime', '提取 B站观看时长统计（需 BILI_COOKIE）')
  .option('--bili-limit <n>', 'B站取多少条（默认 20）')
  .action(async (options) => {
    try {
      await generateMonument(options);
    } catch (err) {
      console.error('错误:', err.message);
      process.exit(1);
    }
  });

// burn 命令
program
  .command('burn')
  .description('焚毁指定文件或目录')
  .option('--dir <path>', '要焚毁的目录')
  .option('--files <paths...>', '要焚毁的文件列表')
  .option('--output <dir>', '报告输出目录', './output')
  .action(async (options) => {
    try {
      await burnData(options);
    } catch (err) {
      console.error('错误:', err.message);
      process.exit(1);
    }
  });

// export 命令 - 统一消息提取
program
  .command('export')
  .description('提取聊天记录（微信/飞书/QQ/QQ空间）')
  .option('--wechat', '提取微信（从文件，需 --wechat-file）')
  .option('--wechat-file <path>', '微信已导出 JSON 文件路径')
  .option('--wx-db <path>', '微信数据库路径（MSG0.db 或已解密的 .db）')
  .option('--wx-key <hex>', '微信数据库密钥（64位 hex）')
  .option('--wx-id <wxid>', '微信 wxid')
  .option('--wx-4x', '微信 4.x 格式数据库')
  .option('--wx-talker <wxid>', '微信指定聊天对象')
  .option('--feishu', '提取飞书')
  .option('--qq', '提取 QQ')
  .option('--qqzone', '提取 QQ空间')
  .option('--all', '提取所有平台')
  .option('--feishu-start <iso>', '飞书开始时间')
  .option('--feishu-end <iso>', '飞书结束时间')
  .option('--feishu-chat <id>', '飞书指定聊天 ID')
  .option('--qq-url <url>', 'OneBot HTTP API 地址')
  .option('--qq-group <id>', 'QQ 群号')
  .option('--qq-user <id>', 'QQ 好友号')
  .option('--qzone-uin <qq>', 'QQ空间 QQ 号')
  .option('--qzone-cookie <cookie>', 'QQ空间登录 cookie（省略则自动读 qchat-cli/.qzone-cookie）')
  .option('--output <dir>', '输出目录', './output')
  .action(async (options) => {
    try {
      await exportData(options);
    } catch (err) {
      console.error('错误:', err.message);
      process.exit(1);
    }
  });

// status 命令 - 检查工具状态
program
  .command('status')
  .description('检查 CLI 工具和环境状态')
  .action(async () => {
    try {
      await checkStatus();
    } catch (err) {
      console.error('错误:', err.message);
      process.exit(1);
    }
  });

program.parse();

/**
 * 生成纪念碑主流程
 */
async function generateMonument(options) {
  console.log('╔══════════════════════════════════════╗');
  console.log('║     一个人的纪念碑 · 生成器          ║');
  console.log('╚══════════════════════════════════════╝\n');

  if (options.listCelebrities) {
    listCelebrities();
    process.exit(0);
  }

  const startedAt = new Date().toISOString();
  const analyzer = new MonumentAnalyzer({ provider: options.provider });
  checkOutputPaths(options);
  const stateFile = path.join(process.cwd(), '.ember-state.json');
  let since = null;
  if (options.since) {
    const raw = String(options.since);
    const asNum = Number(raw);
    since = Number.isFinite(asNum) && raw.trim() !== '' && !raw.includes('-')
      ? asNum
      : Math.floor(new Date(raw).getTime() / 1000);
    if (!Number.isFinite(since)) throw new Error(`--since 无法解析: ${raw}`);
  } else if (options.incremental) {
    since = readSince(stateFile);
  }

  const tempDir = createRunDirectory(options.output);
  // 本次运行自建的临时目录：默认在函数结束时清理，只有成功交给焚毁器
  // 或 --no-burn 明确要求保留时才留下它。
  let runDirHandedOff = false;
  try {
    const filesToBurn = [];
    console.log('【第1步】数据采集');
    const dataList = [];

    if (options.celebrity) {
      console.log('  加载名人数据集...');
      const celebData = getCelebrityData(options.celebrity);
      if (!celebData) {
        throw new Error(`未找到名人数据集: ${options.celebrity}`);
      }
      dataList.push(celebData);
      console.log(`    ✓ ${celebData.messages.length} 条消息, ${celebData.contacts.length} 个联系人`);
      console.log(`    ✓ 时间跨度: ${new Date(celebData.meta.timeRange.start * 1000).getFullYear()} - ${new Date(celebData.meta.timeRange.end * 1000).getFullYear()}`);
    } else if (options.testData) {
      console.log('  使用测试模拟数据...');
      const testData = loadTestData();
      dataList.push(testData);
    } else if (options.auto || options.autoWechat || options.autoFeishu || options.autoQq || options.autoQqzone
               || options.tiebaTid || options.tiebaKw || options.tiebaFile
               || options.zhihuQid || options.zhihuFile
               || options.biliHistory || options.biliFav || options.biliPopular || options.biliSearch || options.biliWatchtime) {
      // 统一消息提取器
      console.log('  使用统一消息提取器...');
      const extractor = new MessageExtractor();

      const config = {};

      if (options.auto || options.autoWechat) {
        config.wechat = {};
        if (options.wechat) {
          config.wechat.file = options.wechat;
        } else if (options.wxDb) {
          config.wechat.dbPath = options.wxDb;
          config.wechat.keyHex = options.wxKey;
          config.wechat.wxid = options.wxId;
          config.wechat.is4x = options.wx4x || false;
          config.wechat.talker = options.wxTalker;
        }
      }

      if (options.auto || options.autoFeishu) {
        config.feishu = {
          appId: process.env.FEISHU_APP_ID,
          appSecret: process.env.FEISHU_APP_SECRET,
          chatId: options.feishuChat,
          startTime: options.feishuStart,
          endTime: options.feishuEnd
        };
        if (options.feishu) config.feishu.file = options.feishu;
      }

      if (options.auto || options.autoQq) {
        config.qq = {
          baseUrl: options.qqUrl || 'http://localhost:5700',
          groupId: options.qqGroup ? parseInt(options.qqGroup) : undefined,
          userId: options.qqUser ? parseInt(options.qqUser) : undefined
        };
        if (options.qq) config.qq.file = options.qq;
      }

      if (options.auto || options.autoQqzone) {
        config.qqzone = {
          uin: options.qzoneUin,
          cookie: options.qzoneCookie
        };
      }

      // 贴吧 / 知乎：走 zhaowen-skill 里的脚本（浏览器取页面 + 离线解析），不经过本进程的 cookie
      if (options.tiebaTid || options.tiebaKw || options.tiebaFile) {
        config.tieba = {
          tid: options.tiebaTid,
          kw: options.tiebaKw,
          file: options.tiebaFile,
          pages: options.tiebaPages ? parseInt(options.tiebaPages) : undefined
        };
      }

      if (options.biliHistory || options.biliFav || options.biliPopular || options.biliSearch || options.biliWatchtime) {
        config.bilibili = {
          kind: options.biliHistory ? 'history'
            : options.biliFav ? 'favorites'
            : options.biliPopular ? 'popular'
            : options.biliSearch ? 'search'
            : 'watchtime',
          kw: options.biliSearch,
          limit: options.biliLimit ? parseInt(options.biliLimit) : undefined
        };
      }

      if (options.zhihuQid || options.zhihuFile) {
        config.zhihu = {
          qid: options.zhihuQid,
          file: options.zhihuFile
        };
      }

      const autoData = await extractor.extractAll(config);
      if (autoData) {
        dataList.push(autoData);
        // 保存提取的原始数据到临时文件（用于焚毁）
        const autoTempFile = path.join(tempDir, `auto-extract-${Date.now()}.json`);
        fs.writeFileSync(autoTempFile, JSON.stringify(autoData, null, 2), 'utf-8');
        filesToBurn.push(autoTempFile);
      }
    } else {
      if (options.wechatExport) {
        console.log('  通过 weflow-cli 导出微信数据...');
        const adapter = new WechatAdapter();
        const data = await adapter.export({
          talker: options.wxTalker,
          limit: options.wechatLimit,
          cli: options.weflowCli,
          outputDir: tempDir
        });
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      } else if (options.wechat) {
        console.log('  加载微信数据...');
        const adapter = new WechatAdapter();
        const data = await adapter.load(options.wechat);
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      }

      if (options.qqExport) {
        console.log('  通过 qce 导出 QQ 数据...');
        const adapter = new QQAdapter();
        const data = await adapter.export({
          target: options.qqTarget,
          account: options.qqAccount,
          selfId: options.qqSelf,
          limit: options.qqLimit,
          cli: options.qqCli,
          outputDir: tempDir
        });
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      } else if (options.qq) {
        console.log('  加载 QQ 数据...');
        const adapter = new QQAdapter();
        const data = await adapter.load(options.qq, { selfId: options.qqSelf });
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      }

      if (options.feishu) {
        console.log('  加载飞书数据...');
        const adapter = new FeishuAdapter();
        const data = await adapter.load(options.feishu);
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      }

      if (options.feishuExport) {
        console.log('  通过 lark-cli 导出飞书数据...');
        const adapter = new FeishuAdapter();
        const feishuTempFile = path.join(tempDir, `feishu-export-${Date.now()}.json`);
        const data = await adapter.export({
          startTime: options.feishuStart,
          endTime: options.feishuEnd,
          chatId: options.feishuChat,
          outputDir: tempDir
        });
        // 保存导出结果到临时文件（用于焚毁）
        fs.writeFileSync(feishuTempFile, JSON.stringify(data, null, 2), 'utf-8');
        filesToBurn.push(feishuTempFile);
        dataList.push(data);
        console.log(`    ✓ ${data.messages.length} 条消息, ${data.contacts.length} 个联系人`);
      }

      if (dataList.length === 0) {
        throw new Error('未提供任何数据源，请使用 --wechat / --qq / --feishu / --feishu-export 或 --test-data');
      }
    }

    // ========== 第2步：数据合并 ==========
    console.log('\n【第2步】数据合并');
    const merger = new DataMerger();
    const unifiedData = merger.merge(dataList);

    // 增量模式：只保留 lastRun 之后的消息
    // 时间戳为 0 的消息无法判断新旧，一律保留
    if (since !== null) {
      const before = unifiedData.messages.length;
      merger.selectSince(unifiedData, since);
      const dropped = before - unifiedData.messages.length;
      console.log(`  增量: 保留 ${new Date(since * 1000).toLocaleString('zh-CN')} 之后的消息（丢弃 ${dropped} 条）`);

      if (unifiedData.messages.length === 0) {
        console.log('\n增量窗口内没有新消息，跳过本次生成。');
        console.log('要看全量就去掉 --incremental；只想指定起点就用 --since <日期>。');
        return;
      }
    }

    console.log(`  合并后: ${unifiedData.messages.length} 条消息, ${unifiedData.contacts.length} 个联系人`);

    // 保存合并后的数据到临时文件
    const unifiedPath = path.join(tempDir, 'unified-data.json');
    fs.writeFileSync(unifiedPath, JSON.stringify(unifiedData, null, 2), 'utf-8');
    filesToBurn.push(unifiedPath);

    // ========== 第3步：AI 分析 ==========
    console.log('\n【第3步】AI 分析');
    const analysisResult = await analyzer.analyze(unifiedData);
    console.log(`  ✓ 纪念碑内容已生成`);

    // 保存分析结果到临时文件
    const analysisPath = path.join(tempDir, 'analysis-result.json');
    fs.writeFileSync(analysisPath, JSON.stringify(analysisResult, null, 2), 'utf-8');
    filesToBurn.push(analysisPath);

    // ========== 第4步：生成纪念碑 ==========
    console.log('\n【第4步】生成纪念碑');
    const generator = new MonumentGenerator();
    const { jsonPath, htmlPath } = generator.generate(analysisResult, options.output);
    console.log(`  ✓ JSON: ${jsonPath}`);
    console.log(`  ✓ HTML: ${htmlPath}`);

    // ========== 第5步：数据焚毁 ==========
    if (options.burn !== false) {
      console.log('\n【第5步】数据焚毁');
      console.log('  仅处理本次运行创建的临时数据，保留输入文件。');
      const burner = new DataBurner();
      await burner.burn(filesToBurn);

      // 焚毁临时目录
      if (fs.existsSync(tempDir)) {
        await burner.burnDirectory(tempDir);
      }
      // 临时目录已交给焚毁器处理，别再走 finally 里的兜底清理
      runDirHandedOff = true;

      const { reportPath } = burner.saveReport(options.output);
      burner.printSummary();
      console.log(`  销毁报告: ${reportPath}`);
    } else {
      console.log('\n【第5步】跳过焚毁（--no-burn）');
      console.log(`  ⚠ 临时数据保留在: ${tempDir}`);
      // --no-burn 明确要求保留本次临时数据，finally 不得删除它
      runDirHandedOff = true;
    }

    // ========== 完成 ==========
    console.log('\n╔══════════════════════════════════════╗');
    console.log('║          纪念碑生成完成              ║');
    console.log('╠══════════════════════════════════════╣');
    console.log(`║  纪念碑页面: ${path.basename(htmlPath).padEnd(24)} ║`);
    console.log(`║  结构数据:   ${path.basename(jsonPath).padEnd(24)} ║`);
    if (options.burn !== false) {
      console.log('║  临时数据:   请核对本次处理报告        ║');
    }
    console.log('╚══════════════════════════════════════╝');
    console.log(`\n打开 ${htmlPath} 查看你的纪念碑。`);
    console.log('可将 monument.json 上传到纪念碑谷平台。');

    // 记录本次成功生成的时间，供下次 --incremental 使用
    if (options.incremental) {
      const pending = stateFile + '.' + process.pid + '.tmp';
      try {
        fs.writeFileSync(
          pending,
          JSON.stringify({
            lastRun: startedAt,
            messages: unifiedData.messages.length,
            contacts: unifiedData.contacts.length
          }, null, 2),
          { encoding: 'utf8', flag: 'wx', mode: 0o600 }
        );
        fs.renameSync(pending, stateFile);
        console.log(`\n增量状态已更新: .ember-state.json`);
      } catch (e) {
        process.exitCode = 1;
        console.warn(`\n增量状态写入失败: ${e.message}`);
      }
    }
  } finally {
    // 清理放在 finally 里，且 discardRunDirectory 自身不抛异常：
    // 上面的原始错误（analyze 失败、无新消息跳过等）必须原样暴露出来。
    if (!runDirHandedOff) {
      const cleanupError = discardRunDirectory(tempDir);
      if (cleanupError) {
        console.warn(`  ⚠ 清理临时目录失败: ${cleanupError.message}`);
        console.warn(`    本次临时目录仍保留在: ${tempDir}`);
      }
    }
  }
}

/**
 * 焚毁数据
 */
async function burnData(options) {
  console.log('╔══════════════════════════════════════╗');
  console.log('║          数据焚毁器                  ║');
  console.log('╚══════════════════════════════════════╝\n');

  const burner = new DataBurner();
  const targets = [];

  if (options.dir) {
    targets.push(options.dir);
  }
  if (options.files) {
    targets.push(...options.files);
  }

  if (targets.length === 0) {
    throw new Error('请指定要焚毁的目录 (--dir) 或文件 (--files)');
  }

  printBurnWarning(targets);

  for (const target of targets) {
    if (fs.statSync(target).isDirectory()) {
      await burner.burnDirectory(target);
    } else {
      await burner.burnFile(target);
    }
  }

  const { reportPath } = burner.saveReport(options.output);
  burner.printSummary();
  console.log(`销毁报告: ${reportPath}`);
}

/**
 * 展开 burn 目标，列出真正会被覆写并删除的文件。
 * 目录按 burner 的递归顺序展开；同一路径只列一次。
 */
function collectBurnFiles(targets) {
  const files = [];
  const missing = [];
  const seen = new Set();
  // 预览只是给人看的，别为它把整棵树走完：目录里遇到符号链接环或超大树时，
  // 这里要及时停下并如实说明「预览截断」，而不是把进程拖死。
  const MAX_ENTRIES = 20000;
  let truncated = false;

  const walk = (target) => {
    if (truncated) return;
    if (files.length + missing.length >= MAX_ENTRIES) {
      truncated = true;
      return;
    }
    if (seen.has(target)) return;
    seen.add(target);

    let stats;
    try {
      stats = fs.statSync(target);
    } catch {
      missing.push(target);
      return;
    }

    if (!stats.isDirectory()) {
      files.push(target);
      return;
    }
    for (const item of fs.readdirSync(target)) {
      walk(path.join(target, item));
    }
  };

  targets.forEach(walk);
  return { files, missing, truncated };
}

/**
 * burn 是破坏性命令：用户显式给出的路径会被覆写并删除。
 * 这里必须先说清要销毁什么，不能复用 generate 那句「保留输入文件」。
 */
function printBurnWarning(targets) {
  const { files, missing, truncated } = collectBurnFiles(targets);
  const previewLimit = 20;

  console.log('⚠ 破坏性操作：burn 不创建临时副本，你指定的文件会被覆写并删除，不可撤销。');
  for (const file of files.slice(0, previewLimit)) {
    console.log(`    - ${file}`);
  }
  if (files.length > previewLimit) {
    console.log(`    … 其余 ${files.length - previewLimit} 个文件未逐一列出`);
  }
  if (truncated) {
    console.log('    … 路径过多，预览已截断（实际销毁范围更大，务必先备份）');
  }
  for (const target of missing) {
    console.log(`    - ${target}（当前不存在）`);
  }
  if (files.length > 0) {
    console.log(`  共 ${files.length} 个文件将被销毁。需要保留的原件请先备份。`);
  } else {
    console.log('  没有找到可销毁的文件。');
  }
  if (missing.length > 0) {
    console.log('  注意：不存在的路径会让 burn 报错退出（退出码 1）。');
  }
  console.log('');
}

/**
 * 加载测试数据
 */
function loadTestData() {
  const testDir = path.join(__dirname, '..', 'test-data');
  const testFile = path.join(testDir, 'mock-chat.json');

  if (fs.existsSync(testFile)) {
    const raw = JSON.parse(fs.readFileSync(testFile, 'utf-8'));
    return raw;
  }

  // 如果没有测试数据文件，生成内联模拟数据
  console.log('  生成内联模拟数据...');
  return generateInlineMockData();
}

/**
 * 生成内联模拟数据
 */
function generateInlineMockData() {
  const messages = [];
  const contacts = [];
  const platforms = ['wechat', 'qq'];
  const chatNames = ['老王', '小李', '妈妈', '同事群', '大学室友'];
  const sampleTexts = [
    '在吗？', '今天加班到好晚', '周末一起吃饭吧', '最近怎么样',
    '我看到一个好搞笑的视频', '这个项目太难了', '晚安', '早上好',
    '吃饭了没', '我想了一下，还是算了吧', '谢谢你', '没事的会好的',
    '你说的对', '我也这么觉得', '哈哈哈太逗了', '今天天气不错',
    '我搬家了', '新工作还行', '加油啊', '改天再聊'
  ];

  const startTime = new Date('2020-01-01').getTime() / 1000;
  const endTime = new Date('2023-12-31').getTime() / 1000;

  for (let i = 0; i < 2000; i++) {
    const timestamp = startTime + Math.random() * (endTime - startTime);
    const platform = platforms[Math.floor(Math.random() * platforms.length)];
    const chatName = chatNames[Math.floor(Math.random() * chatNames.length)];
    const isSelf = Math.random() > 0.5;
    const content = sampleTexts[Math.floor(Math.random() * sampleTexts.length)];

    messages.push({
      platform,
      messageId: `mock_${i}`,
      chatId: `${platform}_${chatName}`,
      chatName,
      sender: isSelf ? '我' : chatName,
      isSelf,
      timestamp: Math.floor(timestamp),
      type: 'text',
      content
    });
  }

  messages.sort((a, b) => a.timestamp - b.timestamp);

  for (const name of chatNames) {
    const msgs = messages.filter(m => m.chatName === name);
    contacts.push({
      name,
      platform: msgs[0]?.platform || 'wechat',
      chatId: msgs[0]?.chatId || name,
      msgCount: msgs.length,
      selfMsgCount: msgs.filter(m => m.isSelf).length,
      lastActive: Math.max(...msgs.map(m => m.timestamp)),
      isGroup: name.includes('群')
    });
  }

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      platforms,
      totalMessages: messages.length,
      timeRange: { start: messages[0].timestamp, end: messages[messages.length - 1].timestamp }
    },
    messages,
    contacts
  };
}

/**
 * 统一消息提取
 */
async function exportData(options) {
  console.log('╔══════════════════════════════════════╗');
  console.log('║       统一消息提取器                 ║');
  console.log('╚══════════════════════════════════════╝\n');

  const extractor = new MessageExtractor();

  const config = {};

  // 微信：支持数据库直读 或 文件加载
  if (options.all || options.wechat || options.wxDb) {
    config.wechat = {};
    if (options.wechatFile) {
      config.wechat.file = options.wechatFile;
    } else if (options.wxDb) {
      config.wechat.dbPath = options.wxDb;
      config.wechat.keyHex = options.wxKey;
      config.wechat.wxid = options.wxId;
      config.wechat.is4x = options.wx4x || false;
      config.wechat.talker = options.wxTalker;
    } else if (options.all) {
      // --all 模式下如果没有 wx-db 则跳过（extractAll 会处理空配置）
    } else {
      throw new Error('微信提取需要 --wx-db（数据库路径）或 --wechat-file（已导出文件）');
    }
  }

  // 飞书
  if (options.all || options.feishu) {
    config.feishu = {
      appId: process.env.FEISHU_APP_ID,
      appSecret: process.env.FEISHU_APP_SECRET,
      chatId: options.feishuChat,
      startTime: options.feishuStart,
      endTime: options.feishuEnd
    };
  }

  // QQ
  if (options.all || options.qq) {
    config.qq = {
      baseUrl: options.qqUrl || 'http://localhost:5700',
      groupId: options.qqGroup ? parseInt(options.qqGroup) : undefined,
      userId: options.qqUser ? parseInt(options.qqUser) : undefined
    };
  }

  // QQ空间
  if (options.all || options.qqzone) {
    config.qqzone = {
      uin: options.qzoneUin,
      cookie: options.qzoneCookie
    };
  }

  const data = await extractor.extractAll(config);

  if (!data) {
    console.log('\n提取失败。请检查配置。');
    return;
  }

  // 保存结果
  const outputFile = path.join(options.output, `extracted-data-${Date.now()}.json`);
  fs.mkdirSync(options.output, { recursive: true });
  fs.writeFileSync(outputFile, JSON.stringify(data, null, 2), 'utf-8');

  console.log(`\n╔══════════════════════════════════════╗`);
  console.log('║          提取完成                    ║');
  console.log('╠══════════════════════════════════════╣');
  console.log(`║  消息总数: ${String(data.messages.length).padEnd(26)} ║`);
  console.log(`║  联系人数: ${String(data.contacts.length).padEnd(26)} ║`);
  console.log(`║  输出文件: ${path.basename(outputFile).padEnd(26)} ║`);
  console.log('╚══════════════════════════════════════╝');
  console.log(`\n生成纪念碑:`);
  console.log(`  node src/index.js generate --wechat ${outputFile} --no-burn`);

}

/**
 * 检查工具和环境状态
 */
async function checkStatus() {
  console.log('╔══════════════════════════════════════╗');
  console.log('║       环境与工具状态检查             ║');
  console.log('╚══════════════════════════════════════╝\n');

  // 1. 微信（内置 WechatDB，不依赖外部工具）
  console.log('【微信】');
  console.log('  ✓ 内置 WechatDB 模块（无需 weflow-cli）');
  console.log('  支持 3.x (PBKDF2-SHA1) 和 4.x (PBKDF2-SHA512) 数据库解密');
  console.log('  用法:');
  console.log('    --wx-db <路径> --wx-key <64位hex> [--wx-4x] [--wx-id <wxid>]');
  console.log('    或从已导出文件: --wechat <path.json>');
  const weflowOk = await cliAvailable('weflow-cli');
  console.log(`  ${weflowOk ? '✓' : '✗'} weflow-cli ${weflowOk ? '可用（--wechat-export 走它的导出链路）' : '不可用（npm i -g weflow-cli）'}`);
  console.log('    或让 weflow-cli 直接导出: --wechat-export --wx-talker <wxid|昵称>');

  // 2. 飞书
  console.log('\n【飞书】');
  const feishuAppId = process.env.FEISHU_APP_ID;
  const feishuSecret = process.env.FEISHU_APP_SECRET;
  if (feishuAppId && feishuSecret) {
    console.log('  ✓ 飞书 API 凭证已配置 (FEISHU_APP_ID + FEISHU_APP_SECRET)');
  } else {
    console.log('  ✗ 飞书 API 凭证未配置');
    console.log('  方式1: 在 .env 中配置 FEISHU_APP_ID 和 FEISHU_APP_SECRET');
    console.log('  方式2: 从已导出文件加载 (--feishu <path>)');
  }
  const larkOk = await cliAvailable('lark-cli');
  console.log(`  ${larkOk ? '✓' : '✗'} lark-cli ${larkOk ? '可用（--feishu-export 走它）' : '不可用（npm i -g @larksuite/cli）——没有它就只能用上面的 API 凭证或导出文件'}`);

  // 3. QQ
  console.log('\n【QQ 聊天】');
  const qceOk = await cliAvailable('qce');
  console.log(`  ${qceOk ? '✓' : '✗'} qce（qchat-cli）${qceOk ? '可用' : '不可用'}`);
  if (qceOk) {
    console.log('  用法（推荐，走 qce 导出）:');
    console.log('    --qq-export --qq-target <群号|QQ号> [--qq-account <账号名>] [--qq-self <自己QQ号>]');
    console.log('  多账号: qce account list 看有哪些账号，--qq-account 指定');
  }
  console.log('  也可走 OneBot HTTP API（直接连 NapCat）:');
  console.log('    --auto-qq --qq-url http://127.0.0.1:3000 --qq-group <群号>');
  console.log('  或从已导出文件加载 (--qq <path>)');

  // 4. QQ空间
  console.log('\n【QQ空间】');
  console.log('  ✓ 内置 QQ空间 HTTP API 提取器（说说 + 日志）');
  console.log('  需要: --qzone-uin <QQ号>；cookie 省略时自动读 qchat-cli/.qzone-cookie');
  console.log('  cookie 获取: 浏览器登录 QQ空间 → F12 → Network → 复制 Cookie');

  // 5. AI API
  console.log('\n【AI 配置】');
  const deepseekKey = process.env.DEEPSEEK_API_KEY;
  const claudeKey = process.env.ANTHROPIC_API_KEY;
  console.log(`  ${deepseekKey ? '✓' : '✗'} DeepSeek API ${deepseekKey ? '(已配置)' : '(未配置)'}`);
  console.log(`  ${claudeKey ? '✓' : '✗'} Claude API   ${claudeKey ? '(已配置)' : '(未配置)'}`);

  // 6. 名人数据集
  console.log('\n【名人数据集】');
  listCelebrities();

  // 7. 使用方式
  console.log('\n【使用方式】');
  console.log('  # 一键提取全部并生成纪念碑');
  console.log('  node src/index.js generate --auto \\');
  console.log('    --wx-db <MSG0.db> --wx-key <hex> \\');
  console.log('    --qzone-uin <QQ号> --qzone-cookie <cookie>');
  console.log('');
  console.log('  # 只提取微信（直读数据库）');
  console.log('  node src/index.js generate --auto-wechat \\');
  console.log('    --wx-db <MSG0.db> --wx-key <hex> [--wx-4x]');
  console.log('');
  console.log('  # 提取 QQ空间');
  console.log('  node src/index.js generate --auto-qqzone \\');
  console.log('    --qzone-uin <QQ号> --qzone-cookie <cookie>');
  console.log('');
  console.log('  # 提取 QQ 群消息');
  console.log('  node src/index.js generate --auto-qq --qq-group 123456');
  console.log('');
  console.log('  # 从已导出文件生成');
  console.log('  node src/index.js generate --wechat <path.json>');
  console.log('');
  console.log('  # 使用名人数据集');
  console.log('  node src/index.js generate --celebrity libai');
  console.log('');
  console.log('  # 单独提取（不生成纪念碑）');
  console.log('  node src/index.js export --wx-db <MSG0.db> --wx-key <hex>');
}
