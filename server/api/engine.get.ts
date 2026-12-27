/** 转谱引擎状态：进程状态、模型落盘情况、token 是否就位。 */
import { engineStatus } from '../utils/muscriptor-engine';

export default defineEventHandler(async () => engineStatus());
