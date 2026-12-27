/**
 * 分轨状态：任务进度、已生成的 stem 文件、可选模型、本机工具就绪情况。
 *
 * 前端 2 秒轮询一次就够；没有任务时也返回模型清单，UI 不必再发一次请求。
 */
import { stemStatus } from '../utils/stem-engine';

export default defineEventHandler(async () => stemStatus());
