/**
 * 中止当前分轨（Windows 上连同 uvx → python 的进程树一起收掉）。
 */
import { stemStatus, stopStems } from '../../utils/stem-engine';

export default defineEventHandler(async () => {
  await stopStems();
  return stemStatus();
});
