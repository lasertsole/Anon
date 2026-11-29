/**
 * 反复记号 -> 播放顺序规划器
 *
 * 播放引擎不直接顺序遍历音符，而是先用本模块把「导航路标」展开成一条
 * 有序的音符下标序列（`number[]`），再按这条序列调度发声。
 *
 * 约定（全部记号都是「小节线式」锚点）：
 * - `mark.index` 表示记号落在第 index 个音符**之前**，取值 0..notes.length；
 * - 反复区间 = [最近的 ‖: 位置, :‖ 位置)；
 * - 房子 (volta) 区间 = [房子位置, 下一个房子位置或 :‖ 位置)；
 * - Fine / To Coda / Coda / Segno 都是「到达该位置时」触发。
 */
import type { RepeatMark } from '@/composables/score';

/** 最多允许的调度步数，防止用户的奇怪组合造成死循环。 */
const MAX_STEPS_FACTOR = 64;

/** 按位置分组的记号索引。 */
type MarksByPosition = Map<number, RepeatMark[]>;

function groupByPosition(marks: RepeatMark[], noteCount: number): MarksByPosition {
  const map: MarksByPosition = new Map();
  for (const mark of marks) {
    if (mark.index < 0 || mark.index > noteCount) continue; // 越界记号直接忽略
    const list = map.get(mark.index);
    if (list) list.push(mark);
    else map.set(mark.index, [mark]);
  }
  return map;
}

/** 一个房子在谱面上的区间（供谱面绘制括号）。 */
export interface VoltaSpan {
  mark: RepeatMark;
  /** 房子起点（含）。 */
  start: number;
  /** 房子终点（不含），通常是下一个房子或 :‖ 的位置。 */
  end: number;
}

/**
 * 计算每个房子的区间。
 * 房子从自身位置开始，到「下一个房子」或「所属 :‖」结束。
 * 播放与谱面绘制共用这一份规则，避免两处判断不一致。
 */
export function computeVoltaSpans(noteCount: number, marks: RepeatMark[]): VoltaSpan[] {
  const repeatEnds = marks
    .filter((m) => m.type === 'repeatEnd')
    .sort((a, b) => a.index - b.index);
  const voltas = marks
    .filter((m) => m.type === 'volta')
    .sort((a, b) => a.index - b.index);

  return voltas.map((volta) => {
    const enclosing = repeatEnds.find((m) => m.index >= volta.index) ?? null;
    const limit = enclosing ? Math.min(enclosing.index, noteCount) : noteCount;
    const next = voltas.find((m) => m.index > volta.index && m.index < limit);
    return {
      mark: volta,
      start: volta.index,
      end: next ? next.index : Math.max(volta.index, limit),
    };
  });
}

/**
 * 计算一段谱面在反复记号控制下的实际播放顺序。
 *
 * @param noteCount 音符数量
 * @param marks 谱面上的全部反复记号
 * @returns 按播放先后排列的音符下标（同一个下标可能出现多次）
 */
export function buildPlaybackOrder(noteCount: number, marks: RepeatMark[]): number[] {
  if (noteCount <= 0) return [];

  const atPosition = groupByPosition(marks, noteCount);

  /** 所有反复开始的锚点，升序。 */
  const repeatStarts = marks
    .filter((m) => m.type === 'repeatStart')
    .map((m) => m.index)
    .sort((a, b) => a - b);
  /** 所有反复结束标记。 */
  const repeatEnds = marks
    .filter((m) => m.type === 'repeatEnd')
    .sort((a, b) => a.index - b.index);

  /** 反复段落起点：最近的、位置严格靠前的 ‖:；没有则从头反复。 */
  function repeatStartFor(endIndex: number): number {
    let start = 0;
    for (const s of repeatStarts) {
      if (s < endIndex) start = s;
      else break;
    }
    return start;
  }

  /** 房子所属的反复结束标记（第一个位置 >= 房子的 :‖）。 */
  function enclosingRepeatEnd(voltaIndex: number): RepeatMark | null {
    return repeatEnds.find((m) => m.index >= voltaIndex) ?? null;
  }

  /** 房子区间：与谱面绘制共用 computeVoltaSpans 的结果。 */
  const voltaSpanEnd = new Map(
    computeVoltaSpans(noteCount, marks).map((span) => [span.mark.id, span.end] as const),
  );

  const segno = marks.find((m) => m.type === 'segno') ?? null;
  const coda = marks.find((m) => m.type === 'coda') ?? null;

  /** 每个反复段落已完成的遍数，key = repeatEnd 的 id。 */
  const passes = new Map<string, number>();
  /** D.C. / D.S. 是否已经执行过（只执行一次）。 */
  let jumped = false;
  /** 跳转的收尾方式，决定 Fine / To Coda 是否生效。 */
  let ending: 'fine' | 'coda' | null = null;
  /** 是否已经跳进 Coda。 */
  let codaTaken = false;

  const order: number[] = [];
  let position = 0;
  let guard = noteCount * MAX_STEPS_FACTOR + 128;

  while (position <= noteCount && guard-- > 0) {
    const here = atPosition.get(position) ?? [];

    // 1) Fine：只有 D.C./D.S. 之后才生效，到达 Fine 的位置即停止（不演奏该处音符）。
    if (jumped && ending !== 'coda' && here.some((m) => m.type === 'fine')) break;

    // 2) To Coda：跳转后遇到 To Coda 就跳到 𝄌。
    if (
      jumped &&
      !codaTaken &&
      ending !== 'fine' &&
      coda !== null &&
      here.some((m) => m.type === 'toCoda')
    ) {
      codaTaken = true;
      position = coda.index;
      continue;
    }

    // 3) 房子：当前是第几遍就只演奏对应房号，其余整段跳过。
    const volta = here.find((m) => m.type === 'volta');
    if (volta) {
      const enclosing = enclosingRepeatEnd(volta.index);
      const currentPass = enclosing ? (passes.get(enclosing.id) ?? 0) + 1 : 1;
      const wanted = Math.max(1, volta.value ?? 1);
      if (currentPass !== wanted) {
        position = voltaSpanEnd.get(volta.id) ?? noteCount;
        continue;
      }
    }

    // 4) 反复结束：未达到目标遍数就跳回段落起点。
    //    必须先于 D.C./D.S. 处理：两者锚在同一小节线时，反复要先走完再跳。
    const repeatEnd = here.find((m) => m.type === 'repeatEnd');
    if (repeatEnd && !jumped) {
      const times = Math.max(2, repeatEnd.times ?? 2);
      const done = passes.get(repeatEnd.id) ?? 0;
      if (done < times - 1) {
        passes.set(repeatEnd.id, done + 1);
        position = repeatStartFor(repeatEnd.index);
        continue;
      }
    }

    // 5) D.C. / D.S.：只跳一次。
    if (!jumped) {
      const dc = here.find((m) => m.type === 'dc');
      const ds = here.find((m) => m.type === 'ds');
      if (dc) {
        jumped = true;
        ending = dc.ending ?? null;
        position = 0;
        continue;
      }
      if (ds && segno) {
        jumped = true;
        ending = ds.ending ?? null;
        position = segno.index;
        continue;
      }
    }

    // 6) 没有任何跳转：正常演奏当前位置的音符。
    if (position >= noteCount) break;
    order.push(position);
    position += 1;
  }

  return order;
}
