/** 停止转谱引擎（连子进程树一起收掉）。 */
import { stopEngine } from '../../utils/muscriptor-engine';

export default defineEventHandler(async () => stopEngine());
