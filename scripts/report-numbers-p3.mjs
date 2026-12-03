/**
 * P3 报告用的汇总数字（换谱号 / 符杠 / 踏板 / 拼写）。
 *
 * 过渡期薄包装：实现已并入 `scripts/lib/reportNumbers.mjs` 的 `reportP3()`，
 * 本文件等价于 `node scripts/report-numbers.mjs p3`。保留是因为报告与文档里
 * 已有指向这个路径的引用；新代码请用主入口 + phase。
 */
import { formatReport, reportP3 } from './lib/reportNumbers.mjs';

console.log(formatReport(reportP3()));
