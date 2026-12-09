/**
 * 谱号映射：`ClefSpec` 的**单一真值**。
 *
 * 为什么单独成模块
 * ----------------
 * 「这个音在当前谱号下画在第几线/间」这条换算以前有两份实现：
 *  - `scoreLayout.staffStep()`（正向，midi -> step，渲染用）；
 *  - `editorScoreBridge.staffStepToMidi()`（反向，step -> midi，拖动反算用），它还靠
 *    「从 midi 0..127 里扫出 staffStep === 0 的那个音」来反查底线，等于把同一个
 *    底线表又抄了一遍。
 * 两份常量一旦有一处改动就会静默漂移（谱面与拖动各说各话）。现在底线表、正向换算、
 * 反向换算、谱号种类/八度标记的派生全部只在这里，`scoreLayout` 与 `editorScoreBridge`
 * 都改成薄包装。
 *
 * 八度谱号（8va / 8vb）为什么用 `octaveShift` 而不是新谱号种类
 * ------------------------------------------------------------
 * 8va 的**谱号图形**与基谱号完全相同（高音谱号 + 一个小 8），变的只是「同一个音在
 * 谱表上的位置」：8va 表示实际音高比谱面高八度，所以同样的 midi 要画在比普通高音谱号
 * **低 7 个步进**（低一个八度）的位置。于是：
 *  - `kind` 决定画哪个字形（`glyphKindOf`）与锚点线（`clefGeometry`）；
 *  - `octaveShift`（8va = +1、8vb = -1）只进 `stepOf` 的底线偏移（±7 个全音阶步进）
 *    与 `octaveMarkOf` 的小 8 位置。
 * 这样两件事各自只有一个真值来源，字形与位置不会互相污染。
 *
 * 纯函数、无 Vue / Nuxt 依赖，可被 `node --test` 直接 import；相互引用写显式 `.ts` 后缀。
 */
import { diatonicIndex, keySignatureAlter, naturalMidiOf, spellPitch } from '../pitchSpelling.ts';
import type { ClefChangeMark, ClefKind, ClefLike, ClefSpec, Measure, OctaveShift } from '../scoreModel.ts';

export type { ClefKind, ClefLike, ClefSpec, OctaveShift } from '../scoreModel.ts';

/**
 * 四个**有音高的**基谱号（字形种类）。
 *
 * 注意：`percussion`（打击谱号 / 中性谱号）不在这个表里 —— 它没有底线音高，
 * 鼓件的纵向位置由鼓谱约定给出（`band/percussion.ts`）。它仍然是一个合法的
 * `ClefKind`（`isClefKind` 接受），只是不参与音高换算表。
 */
export const CLEF_KINDS: readonly ClefKind[] = ['treble', 'bass', 'alto', 'tenor'];

/** 打击谱号（中性谱号，两条实心斜线）：不含音高信息。 */
export const PERCUSSION_CLEF_KIND = 'percussion' as const;

/** 合法的八度偏移。 */
export const OCTAVE_SHIFTS: readonly OctaveShift[] = [1, 0, -1];

/** 一个全音阶步进 = 半个线间距；一个八度 = 7 个步进（谱面上 3.5 个线间距）。 */
export const STEPS_PER_OCTAVE = 7;

/** 是否是合法的基谱号种类（含打击谱号）。 */
export function isClefKind(value: unknown): value is ClefKind {
  if (value === PERCUSSION_CLEF_KIND) return true;
  return typeof value === 'string' && (CLEF_KINDS as readonly string[]).includes(value);
}

/** 把任意数字收敛成合法的八度偏移（非法 / 缺省 -> 0）。 */
export function normalizeOctaveShift(value: unknown): OctaveShift {
  if (value === 1 || value === '1' || value === true) return 1;
  if (value === -1 || value === '-1') return -1;
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase();
    if (text === '8va' || text === '+8' || text === '8up' || text === 'up') return 1;
    if (text === '8vb' || text === '-8' || text === '8down' || text === 'down') return -1;
  }
  return 0;
}

/** 是否是 `{ kind, octaveShift? }` 形态（与裸字符串区分）。 */
export function isClefSpec(value: unknown): value is ClefSpec {
  return typeof value === 'object' && value !== null && 'kind' in value && isClefKind((value as ClefSpec).kind);
}

/**
 * 把「裸谱号名」或 `ClefSpec` 统一成 `ClefSpec`。
 *
 * 旧数据（`"clef": "bass"`）与旧调用（`staffStep(midi, 'treble', ...)`）走的都是
 * 裸字符串这条兼容入口，所以这是全项目唯一的规范化点。
 */
export function toClefSpec(value: ClefLike | null | undefined, fallback: ClefKind = 'treble'): ClefSpec {
  if (isClefKind(value)) return { kind: value, octaveShift: 0 };
  if (isClefSpec(value)) return { kind: value.kind, octaveShift: normalizeOctaveShift(value.octaveShift) };
  return { kind: fallback, octaveShift: 0 };
}

/** 谱号是否相同（含八度偏移）。 */
export function clefSpecEquals(a: ClefLike | null | undefined, b: ClefLike | null | undefined): boolean {
  const left = toClefSpec(a);
  const right = toClefSpec(b);
  return left.kind === right.kind && (left.octaveShift ?? 0) === (right.octaveShift ?? 0);
}

/**
 * `ClefSpec` -> 数据层的**规范写法**：常规谱号写裸字符串，八度谱号写对象。
 *
 * 这条规则让「旧文件 / 旧数据」在读写往返后字节不变（`"clef": "bass"` 不会变成
 * `{"kind":"bass","octaveShift":0}`），只有真正需要八度信息时才出现对象形态。
 */
export function clefSpecValue(value: ClefLike | null | undefined): ClefLike {
  const spec = toClefSpec(value);
  const shift = spec.octaveShift ?? 0;
  return shift === 0 ? spec.kind : { kind: spec.kind, octaveShift: shift };
}

/**
 * 谱号的稳定字符串键（用于分组 / Map 键 / id）。
 * 例：`'treble'`、`'bass+8'`（8va）、`'bass-8'`（8vb）。
 */
export function clefSpecKey(value: ClefLike | null | undefined): string {
  const spec = toClefSpec(value);
  const shift = spec.octaveShift ?? 0;
  return shift === 0 ? spec.kind : `${spec.kind}${shift > 0 ? '+' : '-'}8`;
}

/** 该谱号要画的字形种类（8va/8vb 与基谱号同形）。 */
export function glyphKindOf(value: ClefLike | null | undefined): ClefKind {
  return toClefSpec(value).kind;
}

/**
 * 该谱号旁边的小 8 标记：
 *  - `'8va'`：8va（实际音高比谱面高八度）→ 小 8 画在谱号**上方**；
 *  - `'8vb'`：8vb（实际音高比谱面低八度）→ 小 8 画在谱号**下方**；
 *  - `null`：常规谱号，不画。
 */
export function octaveMarkOf(value: ClefLike | null | undefined): '8va' | '8vb' | null {
  const shift = toClefSpec(value).octaveShift ?? 0;
  if (shift > 0) return '8va';
  if (shift < 0) return '8vb';
  return null;
}

/**
 * 每个基谱号「最下面一条线」的全音阶序号（**全项目唯一一份**）。
 *
 *  - treble 底线 E4；bass 底线 G2；alto 底线 F3；tenor 底线 D3。
 *
 * 四种谱号的锚点线都由此推得，且与五线谱乐理一致：
 *  - alto 中线 = C4（底线 F3 往上 4 个步进）；
 *  - tenor 第四线（自上而下第 2 条）= C4（底线 D3 往上 6 个步进）。
 */
export const BOTTOM_LINE_DIATONIC: Record<ClefKind, number> = {
  treble: diatonicIndex({ letter: 2, alter: 0, octave: 4 }),
  bass: diatonicIndex({ letter: 4, alter: 0, octave: 2 }),
  alto: diatonicIndex({ letter: 3, alter: 0, octave: 3 }),
  tenor: diatonicIndex({ letter: 1, alter: 0, octave: 3 }),
  /**
   * 打击谱号没有「底线音高」：`stepOf` 对它的结果没有乐理意义（鼓件位置由
   * `band/percussion.ts` 的 `percussionStepOf` 按鼓件查表）。这里仍给一个条目，
   * 只是为了让这张表保持「全 ClefKind 覆盖」，并让误用 `stepOf(midi, 'percussion')`
   * 的调用得到一个与高音谱号一致的可比数值，而不是 NaN。
   */
  percussion: diatonicIndex({ letter: 2, alter: 0, octave: 4 })
};

/** 八度偏移对应的全音阶步进偏移（+1 八度 = +7 个步进）。 */
export function octaveStepOffset(value: ClefLike | null | undefined): number {
  return (toClefSpec(value).octaveShift ?? 0) * STEPS_PER_OCTAVE;
}

/**
 * 该谱号的「底线全音阶序号」（含八度偏移）。
 *
 * 8va（+1）意味着谱面上的音比实际音高低八度，所以**实际音高**的底线要上移一个八度：
 * E4 的线在 8va 高音谱表上对应实际音高 E5。
 */
export function bottomLineDiatonicOf(value: ClefLike | null | undefined): number {
  const spec = toClefSpec(value);
  return BOTTOM_LINE_DIATONIC[spec.kind] + octaveStepOffset(spec);
}

/**
 * MIDI 音高 -> 该谱号（含八度偏移）下的全音阶步进。
 *
 * 0 = 最下面一条线，8 = 最上面一条线；偶数落线、奇数落间；负数 / 大于 8 需要加线。
 *
 * @param midi     实际音高（MIDI）
 * @param spec     谱号（裸字符串按常规谱号处理）
 * @param fifths   调号（五度圈位置），决定没有 `spelling` 时怎么拼写黑键
 * @param spelling 谱面写法的字母 + 变化音（覆盖数据用）；八度缺省时由 midi 反推
 */
export function stepOf(
  midi: number,
  spec: ClefLike | null | undefined,
  fifths = 0,
  spelling?: { letter: number; alter: number; octave?: number }
): number {
  const resolved = spelling
    ? diatonicIndex({
        letter: spelling.letter,
        alter: spelling.alter,
        // 覆盖数据只带字母 + 变化音；八度由音高反推（C4 = 中央 C）
        octave: spelling.octave ?? Math.floor((midi - spelling.alter) / 12) - 1
      })
    : diatonicIndex(spellPitch(midi, fifths));
  return resolved - bottomLineDiatonicOf(spec);
}

/**
 * 全音阶步进 -> MIDI 音高（{@link stepOf} 的逆）。
 *
 * 与旧实现（从 midi 0..127 里扫出 `staffStep === 0` 的音再反查）等价，但是解析式：
 * `底线序号 + step` 直接给出音级与八度，再叠调号的固有变化音。
 */
export function midiOfStep(step: number, spec: ClefLike | null | undefined, fifths = 0): number {
  const diatonic = bottomLineDiatonicOf(spec) + step;
  const letter = ((diatonic % 7) + 7) % 7;
  const octave = (diatonic - letter) / 7;
  return naturalMidiOf(letter, octave) + keySignatureAlter(letter, fifths);
}

/**
 * 小节起始谱号（`clef` 缺省时用调用方给的兜底谱号）。
 *
 * `Measure.clef` 在数据里是必填的，但旧代码/手写 fixture 可能留空，所以这里仍然容忍缺省。
 */
export function startClefOf(measure: Pick<Measure, 'clef'> | undefined, fallback: ClefLike = 'treble'): ClefSpec {
  if (!measure) return toClefSpec(fallback);
  return toClefSpec(measure.clef ?? fallback, glyphKindOf(fallback));
}

/**
 * 一小节内全部换谱号，按 offset 升序规范化。
 *
 * 兼容两条入口：新的 `clefChanges` 数组（一小节多次）与旧的单个 `clefChange`。
 * 同 offset 时数组里的排在后面（后写覆盖先写），与 LilyPond 顺序语义一致。
 */
export function measureClefChanges(measure: Pick<Measure, 'clefChange' | 'clefChanges'> | undefined): ClefChangeMark[] {
  if (!measure) return [];
  const list: ClefChangeMark[] = [];
  if (measure.clefChange) list.push(measure.clefChange);
  if (measure.clefChanges) list.push(...measure.clefChanges);
  return list
    .filter((change): change is ClefChangeMark => Boolean(change) && Number.isFinite(change.offset))
    .map((change, order) => ({ change, order }))
    .sort((a, b) => a.change.offset - b.change.offset || a.order - b.order)
    .map(item => item.change);
}

/**
 * 某个 tick 处实际生效的谱号（含八度偏移）。
 *
 * 换谱号在自己的 offset 处**立即**生效：`offset - 1` 用旧谱号，`offset` 与
 * `offset + 1` 用新谱号。这是「有效谱号边界」的唯一判定点（排版、加线统计、
 * 符杠切分、装饰音定位都调它）。
 */
export function effectiveClefAt(
  measure: Pick<Measure, 'clef' | 'clefChange' | 'clefChanges'> | undefined,
  tick: number,
  fallback: ClefLike = 'treble'
): ClefSpec {
  let current = startClefOf(measure, fallback);
  for (const change of measureClefChanges(measure)) {
    if (tick >= change.offset) current = toClefSpec(change.clef, current.kind);
  }
  return current;
}

/**
 * 把一张调号位置表按「两个谱号的底线差」整体平移，并折回谱表可读范围。
 *
 * 用于 alto / tenor：它们的调号线/间位置与高音谱号是同一套相对关系，只是整体
 * 平移了 `delta = bottomLineDiatonicOf(基准) - bottomLineDiatonicOf(目标)` 个步进。
 * 折回范围取 `[-1, 8]`（第一线下方一间 ~ 第五线上方一间），超出的按一个八度折返，
 * 这样 7 个记号不会跑到谱表外面去。
 */
export function transposeKeySignatureSteps(steps: readonly number[], delta: number): number[] {
  return steps.map(step => {
    let value = step + delta;
    while (value > 8) value -= STEPS_PER_OCTAVE;
    while (value < -1) value += STEPS_PER_OCTAVE;
    return value;
  });
}

/** 降号出现顺序 B E A D G C F 在**高音谱号**上的步进。 */
const TREBLE_FLAT_STEPS: readonly number[] = [4, 7, 3, 6, 2, 5, 1];

/** 升号出现顺序 F C G D A E B 在**高音谱号**上的步进。 */
const TREBLE_SHARP_STEPS: readonly number[] = [8, 5, 9, 6, 3, 7, 4];

/** 降号出现顺序在**低音谱号**上的步进（原谱 ♭♭♭ 的实测位置）。 */
const BASS_FLAT_STEPS: readonly number[] = [2, 5, 1, 4, 0, 3, -1];

/** 升号出现顺序在**低音谱号**上的步进。 */
const BASS_SHARP_STEPS: readonly number[] = [6, 3, 7, 4, 1, 5, 2];

/**
 * 某个谱号下调号记号应该画在哪些步进上（按出现顺序，最多 7 个）。
 *
 * high 音 / 低音用实测校准过的固定表（与原谱 PDF 对位，改动会直接破坏可见谱面）；
 * alto / tenor 由高音谱号的表按底线差平移得到（同一套相对关系，只是整体移位）；
 * 8va / 8vb 再整体减 / 加 7 个步进 —— 与 `stepOf` 的底线偏移方向一致。
 */
export function keySignatureSteps(
  value: ClefLike | null | undefined,
  fifths: number,
  count = Math.min(7, Math.abs(fifths))
): number[] {
  const spec = toClefSpec(value);
  if (fifths === 0 || count <= 0) return [];
  const base = fifths > 0 ? TREBLE_SHARP_STEPS : TREBLE_FLAT_STEPS;
  let steps: readonly number[];
  if (spec.kind === 'bass') {
    steps = fifths > 0 ? BASS_SHARP_STEPS : BASS_FLAT_STEPS;
  } else if (spec.kind === 'treble') {
    steps = base;
  } else {
    const delta = BOTTOM_LINE_DIATONIC.treble - BOTTOM_LINE_DIATONIC[spec.kind];
    steps = transposeKeySignatureSteps(base, delta);
  }
  return steps.slice(0, count).map(step => step - octaveStepOffset(spec));
}

/** 谱号名 -> `ClefSpec`（解析失败返回 null，由调用方决定回退还是报错）。 */
export function parseClefName(text: string): ClefSpec | null {
  let body = text
    .trim()
    .toLowerCase()
    .replace(/^["']|["']$/g, '');
  if (!body) return null;
  // 去掉 LilyPond 的引号 / 空白，便于统一匹配
  body = body.replace(/\s+/g, '');

  let octaveShift: OctaveShift = 0;
  // 八度后缀：^8 / +8 / 8va / _8 / -8 / 8vb（按出现位置从后往前剥）
  const up = body.match(/(?:\^8|\+8|8va)$/);
  const down = body.match(/(?:_8|-8|8vb)$/);
  if (up) {
    octaveShift = 1;
    body = body.slice(0, -up[0].length);
  } else if (down) {
    octaveShift = -1;
    body = body.slice(0, -down[0].length);
  }

  // 后缀已被剥掉，这里只需要认基谱号名（LilyPond 的 treble / G / violin 是同义词）
  const kind: ClefKind | null =
    body === 'treble' || body === 'g' || body === 'violin' || body === 'g2'
      ? 'treble'
      : body === 'bass' || body === 'f' || body === 'f4'
        ? 'bass'
        : body === 'alto' || body === 'c' || body === 'c3'
          ? 'alto'
          : body === 'tenor' || body === 'c4'
            ? 'tenor'
            : body === 'percussion' || body === 'neutral' || body === 'perc'
              ? PERCUSSION_CLEF_KIND
              : null;
  if (!kind) return null;
  return { kind, octaveShift };
}

/** 供测试 / 报告用：谱号的可读名（`treble+8va` 之类）。 */
export function clefSpecName(value: ClefLike | null | undefined): string {
  const mark = octaveMarkOf(value);
  return mark ? `${glyphKindOf(value)}·${mark}` : glyphKindOf(value);
}
