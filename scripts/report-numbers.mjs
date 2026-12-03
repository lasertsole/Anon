/**
 * 汇总报告需要的验证数字（不参与构建 / 测试，可重复运行）。
 *
 * 采集逻辑在 `scripts/lib/reportNumbers.mjs`（与 `report-numbers-p3.mjs` 共用）；
 * 这里只做 phase 分派与打印。
 *
 * 用法：
 *   node scripts/report-numbers.mjs        # 默认 p1（演奏层）
 *   node scripts/report-numbers.mjs p1     # 演奏层：导入 / 力度 / 播放 / 布局
 *   node scripts/report-numbers.mjs p3     # 记谱层：换谱号 / 符杠 / 踏板 / 拼写
 */
import { formatReport, REPORT_PHASES } from './lib/reportNumbers.mjs';

const phase = process.argv[2] ?? 'p1';
const collect = REPORT_PHASES[phase];

if (!collect) {
  const known = Object.keys(REPORT_PHASES).join(' | ');
  console.error(`未知 phase: ${phase}（可用：${known}）`);
  process.exit(1);
}

console.log(formatReport(collect()));
