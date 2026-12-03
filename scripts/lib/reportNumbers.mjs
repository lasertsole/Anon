/**
 * 汇总报告（P1 演奏 / P3 记谱）的共享数字采集与格式化。
 *
 * 为什么抽到这里
 * --------------
 * `report-numbers.mjs` 与 `report-numbers-p3.mjs` 曾是两份平行脚本：
 * 各自读同一份 MIDI、各自把 `console.log(JSON.stringify(x, null, 1))` 抄一遍，
 * 连「遍历所有音、按谱号算纵向步进再计数」那段五重循环都写了两份
 * （`count()/far()/absurd()` 与 `tests/clefImport.test.mjs` 的 `countAbsurd`）。
 * 三处同构遍历一旦有一处改了判定阈值，报告数字就会和测试守卫悄悄分叉。
 *
 * 现在：采集逻辑只写一次（`reportP1()` / `reportP3()` 返回到纯对象），
 * 入口脚本只负责「选 phase + 打印」，测试与报告共用同一套步进判定。
 *
 * 约束：本模块只做只读统计，不改乐谱语义；输出格式改动会让 `--check` 类对比失效。
 */
import { readFileSync } from 'node:fs';
import { importMidi } from '../../app/composables/import/midiImporter.ts';
import { applyNotations } from '../../app/composables/import/articulations.ts';
import { applyClefMarks, applySpellingMarks } from '../../app/composables/import/lyNotation.ts';
import { buildPlaybackPlan, velocityToGain } from '../../app/composables/audio/playbackPlan.ts';
import { countDynamicMarks, createDynamicShape, LEVEL_VELOCITY } from '../../app/composables/dynamics.ts';
import { measureStartTicks, countPitches, maxChordSize, measureCount } from '../../app/composables/scoreModel.ts';
import { measureTimings, totalSeconds } from '../../app/composables/scoreTimeline.ts';
import { DEFAULT_LAYOUT, layoutPart, layoutScore } from '../../app/composables/render/scoreLayout.ts';
import { countStepsWhere, isAbsurdStep, isFarStep } from '../../app/composables/render/ledgerSteps.ts';

/** 《悲怆》第三乐章的 MIDI（音高与时间的权威）。 */
const MIDI_URL = new URL('../../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url);
/** 力度记号真值（tools/extract_dynamics.py 抽出）。 */
const DYNAMICS_URL = new URL('../../app/assets/data/pathetique-dynamics.json', import.meta.url);
/** 谱号 / 拼写真值（tools/extract_notation.py 抽出）。 */
const NOTATION_URL = new URL('../../app/assets/data/pathetique-notation.json', import.meta.url);

/** 读 MIDI 原始字节（每次返回新副本，`importMidi` 不会共享状态）。 */
function readMidi() {
  return new Uint8Array(readFileSync(MIDI_URL));
}

/** 读 JSON 资产。 */
function readJson(url) {
  return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * 报告的统一序列化格式（缩进 1 空格）。
 *
 * 单点定义：两个入口与任何 `--check` 对比都以这里为准，
 * 避免「一处用 2 空格、一处用 1 空格」导致逐字节比对失败。
 */
export function formatReport(value) {
  return JSON.stringify(value, null, 1);
}

/** 「加线」判定与计数由 `ledgerSteps.ts` 单点提供，P3 报告与 clefImport 测试共用。 */

/**
 * P1：演奏层数字（导入统计、力度曲线、播放计划、布局）。
 *
 * @returns {object} 可直接交给 `formatReport()` 的对象
 */
export function reportP1() {
  const { score, stats } = importMidi(readMidi());
  const dynamicsFile = readJson(DYNAMICS_URL);
  const merge = applyNotations(score, dynamicsFile.notations);

  const starts = measureStartTicks(score);
  const shape = createDynamicShape(dynamicsFile.marks, {
    ticksPerQuarter: score.ticksPerQuarter,
    measureStartTicks: starts
  });
  const plan = buildPlaybackPlan(score, {
    velocityAt: (measureIndex, offset) => shape.velocityFor(starts[measureIndex] + offset)
  });
  const slice = buildPlaybackPlan(score, { measureRange: { from: 1, to: 8 } });

  const voiceHistogram = new Map();
  for (const part of score.parts) {
    for (const measure of part.measures) {
      voiceHistogram.set(measure.events.length, (voiceHistogram.get(measure.events.length) ?? 0) + 1);
    }
  }

  const layout = layoutScore(score, DEFAULT_LAYOUT);
  const velocities = plan.notes.map(note => note.velocity);

  return {
    import: stats,
    pitches: countPitches(score),
    measureCount: measureCount(score),
    maxChord: maxChordSize(score),
    voiceHistogram: [...voiceHistogram.entries()].sort((a, b) => a[0] - b[0]),
    durationSec: totalSeconds(score),
    lastMeasure: measureTimings(score).at(-1),
    notations: merge,
    dynamicsMarks: countDynamicMarks(dynamicsFile),
    dynamicCounts: dynamicsFile.counts,
    articulationCounts: dynamicsFile.articulationCounts,
    plan: {
      notes: plan.noteCount,
      durationSec: plan.durationSec,
      velocityMin: Math.min(...velocities),
      velocityMax: Math.max(...velocities),
      eightMeasuresSec: slice.durationSec
    },
    peaks: {
      pp: velocityToGain(LEVEL_VELOCITY.pp).toFixed(4),
      p: velocityToGain(LEVEL_VELOCITY.p).toFixed(4),
      f: velocityToGain(LEVEL_VELOCITY.f).toFixed(4),
      ff: velocityToGain(LEVEL_VELOCITY.ff).toFixed(4),
      ratioPtoFF: (velocityToGain(LEVEL_VELOCITY.p) / velocityToGain(LEVEL_VELOCITY.ff)).toFixed(3)
    },
    layout: {
      systems: layout.systems.up.length,
      systemHeight: layout.systemHeight
    }
  };
}

/**
 * P3：记谱层数字（换谱号、加线、符杠、踏板、拼写）。
 *
 * 注意：`before` / `withClefs` 必须是**三份独立**的乐谱——`applyClefMarks` 就地改写，
 * 复用同一份对象会让「换谱号前」悄悄变成「换谱号后」。这里保留各自独立的导入。
 *
 * @returns {object} 可直接交给 `formatReport()` 的对象
 */
export function reportP3() {
  const notation = readJson(NOTATION_URL);

  const score = importMidi(readMidi()).score;
  const clefs = applyClefMarks(score, notation.clefs);
  const spell = applySpellingMarks(score, notation.spellings);

  const upSystems = layoutPart(score.parts[0].measures, 'treble', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
  const downSystems = layoutPart(score.parts[1].measures, 'bass', -3, DEFAULT_LAYOUT, score.ticksPerQuarter);
  const allMeasures = [...upSystems, ...downSystems].flatMap(systems => systems.measures);
  const beams = allMeasures.flatMap(measure => measure.beams);
  const firstEight = [...upSystems.slice(0, 4), ...downSystems.slice(0, 4)].flatMap(system =>
    system.measures.flatMap(measure => measure.beams)
  );

  const plan = buildPlaybackPlan(score);
  const planDry = buildPlaybackPlan(score, { pedal: { enabled: false } });
  const sustained = plan.notes.filter(note => (note.sustainSec ?? 0) > 0);

  const before = importMidi(readMidi()).score;
  const withClefs = importMidi(readMidi()).score;
  applyClefMarks(withClefs, notation.clefs);

  return {
    clefs: {
      total: notation.clefCount,
      counts: notation.clefCounts,
      applied: clefs,
      glyphs: allMeasures.reduce((sum, measure) => sum + measure.clefGlyphs.length, 0)
    },
    ledger: {
      farBefore: countStepsWhere(before, isFarStep),
      farAfter: countStepsWhere(withClefs, isFarStep),
      absurdBefore: countStepsWhere(before, isAbsurdStep),
      absurdAfter: countStepsWhere(withClefs, isAbsurdStep)
    },
    beams: {
      total: beams.length,
      firstEight: firstEight.length,
      withSecondBeam: beams.filter(beam => beam.flags >= 2).length,
      groups3: beams.filter(beam => beam.events.length === 3).length
    },
    pedal: {
      notes: plan.notes.length,
      sustained: sustained.length,
      maxSustain: Math.max(...sustained.map(note => note.sustainSec)),
      drySustained: planDry.notes.filter(note => (note.sustainSec ?? 0) > 0).length
    },
    spelling: {
      groups: notation.spellings.length,
      notes: notation.spellingCount,
      ...spell
    }
  };
}

/** phase -> 采集函数（入口脚本据此分派）。 */
export const REPORT_PHASES = {
  p1: reportP1,
  p3: reportP3
};
