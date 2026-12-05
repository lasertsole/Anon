/**
 * 谱面可读性回归：
 *  - 上声部力度文字（dolce 等）画在两谱表之间时不得压到音符头；
 *  - 符干方向按音高自动判定（单声部）或多声部按声部固定，连杠组统一。
 *
 * 原谱 pathetique-3-let.pdf 里单声部小节占绝大多数，符干随音高翻转；旧实现把
 * voice 0 一律朝上，导致高音区的符干/符杠与原谱相反。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  DEFAULT_LAYOUT,
  autoStemDirection,
  betweenStavesDynamicY,
  hasMultipleVoices,
  layoutPart,
  mergeGrandStaffSystems,
  placeBetweenStavesText,
  stemDirectionFor
} from '../app/composables/render/scoreLayout.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score } = importMidi(DATA);
const g = DEFAULT_LAYOUT.lineGap;
const upSystems = layoutPart(score.parts[0].measures, 'treble', -3, DEFAULT_LAYOUT);
const downSystems = layoutPart(score.parts[1].measures, 'bass', -3, DEFAULT_LAYOUT);
const systems = mergeGrandStaffSystems(upSystems, downSystems);
const marks = JSON.parse(
  readFileSync(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url), 'utf8')
).marks.filter(mark => mark.part === 'up' && mark.kind !== 'text');

/** 文字基线 y 对应的包围盒（与 betweenStavesDynamicY 的假设一致）。 */
function textBox(y) {
  return { top: y - g * 1.2, bottom: y + g * 0.15 };
}

function noteBox(system, placement, step) {
  const lines = system.staffLines[placement.staff === 0 ? 'upper' : 'lower'];
  const center = lines[0] + (8 - step) * (g / 2);
  return { top: center - g * 0.5, bottom: center + g * 0.5 };
}

/** 文字与附近音符头的最大重叠量（0 = 不相交）。 */
function maxOverlap(system, measure, x, text, y) {
  const box = textBox(y);
  const half = Math.max(2, text.length) * g * 0.5;
  let worst = 0;
  for (const placement of measure.events) {
    if (Math.abs(placement.x - x) > half + g * 0.5) continue;
    for (const pitch of placement.pitches) {
      const note = noteBox(system, placement, pitch.step);
      const overlap = Math.min(box.bottom, note.bottom) - Math.max(box.top, note.top);
      if (overlap > worst) worst = overlap;
    }
  }
  return worst;
}

describe('力度文字避让', () => {
  it('第 2 页第 3 行的 dolce 不再被下谱表音符头压住', () => {
    // 系统 6 = 第 2 页第 3 行；dolce 在小节 26 的第 4 拍（0-based measure 26, offset 3 拍）
    const system = systems[6];
    const measure = system.measures.find(item => item.index === 26);
    assert.ok(measure, '找不到小节 26');
    const length = score.parts[0].measures[26].lengthTicks;
    const x =
      measure.x +
      DEFAULT_LAYOUT.measurePadding +
      ((3 * 384) / length) * (measure.width - DEFAULT_LAYOUT.measurePadding * 2);
    const y = betweenStavesDynamicY(measure, system, x, 'dolce', g);

    assert.equal(maxOverlap(system, measure, x, 'dolce', y), 0, 'dolce 仍与音符头重叠');
    assert.ok(y > system.staffLines.upper[4], '文字跑进了上谱表');
    assert.ok(y < system.staffLines.lower[0], '文字跑进了下谱表');
  });

  it('全曲所有上声部力度文字都不与附近音符头重叠', () => {
    let checked = 0;
    for (const system of systems) {
      for (const mark of marks) {
        const measure = system.measures.find(item => item.index === mark.measure);
        if (!measure) continue;
        const length = score.parts[0].measures[mark.measure].lengthTicks;
        const x =
          measure.x +
          DEFAULT_LAYOUT.measurePadding +
          ((mark.offset * 384) / length) * (measure.width - DEFAULT_LAYOUT.measurePadding * 2);
        const y = betweenStavesDynamicY(measure, system, x, mark.text, g);
        assert.equal(
          maxOverlap(system, measure, x, mark.text, y),
          0,
          `第 ${mark.measure + 1} 小节「${mark.text}」与音符头重叠`
        );
        checked += 1;
      }
    }
    assert.ok(checked >= 50, `只检查到 ${checked} 个力度记号，覆盖不足`);
  });

  it('首选位置被占时向下挪到空位', () => {
    const obstacle = { top: 89, bottom: 103 };
    const y = placeBetweenStavesText({
      preferredY: 100,
      maxY: 160,
      lineGap: g,
      textHeight: g * 1.2,
      obstacles: [obstacle]
    });
    assert.ok(y > obstacle.bottom, `没有避让障碍：y=${y}，障碍底 ${obstacle.bottom}`);
    const box = textBox(y);
    assert.ok(box.top >= obstacle.bottom, '避让后的文字仍压住障碍');
  });

  it('两谱表间距足够容纳文字并留出避让空间', () => {
    assert.ok(DEFAULT_LAYOUT.staffGap >= DEFAULT_LAYOUT.lineGap * 6, `staffGap=${DEFAULT_LAYOUT.staffGap} 太小`);
  });
});

describe('符干方向', () => {
  it('单声部按音高：中线（step 4）以上朝下，以下朝上，骑中线朝上', () => {
    assert.equal(autoStemDirection([10]), 'down');
    assert.equal(autoStemDirection([2]), 'up');
    assert.equal(autoStemDirection([4]), 'up');
    assert.equal(autoStemDirection([8, 5]), 'down');
    assert.equal(autoStemDirection([3, 2]), 'up');
    // 和弦取离中线最远的音：上距离 4、下距离 3 → 朝下
    assert.equal(autoStemDirection([8, 1]), 'down');
  });

  it('多声部沿用 voiceOne/voiceTwo：voice 0 朝上，其余朝下', () => {
    assert.equal(stemDirectionFor([10], 0, true), 'up');
    assert.equal(stemDirectionFor([2], 1, true), 'down');
    assert.equal(stemDirectionFor([10], 0, false), 'down');
  });

  it('真实排版：单声部高音连杠朝下、低音连杠朝上', () => {
    const counts = { up: { up: 0, down: 0 }, down: { up: 0, down: 0 } };
    for (const part of ['up', 'down']) {
      const systemsOfPart = part === 'up' ? upSystems : downSystems;
      const measures = score.parts[part === 'up' ? 0 : 1].measures;
      for (const system of systemsOfPart) {
        for (const measure of system.measures) {
          const source = measures[measure.index];
          for (const beam of measure.beams) {
            const steps = beam.events.flatMap(item => {
              const placement = measure.events.find(event => event.event.id === item.eventId);
              return placement ? placement.pitches.map(pitch => pitch.step) : [];
            });
            const expected = stemDirectionFor(steps, beam.voice, hasMultipleVoices(source, beam.staff));
            assert.equal(beam.direction, expected, `第 ${measure.index + 1} 小节符杠方向与规则不一致`);
            counts[part][beam.direction] += 1;
          }
        }
      }
    }
    // 旧实现里上声部符杠 0 个朝下、下声部 0 个朝上；修复后两个方向都必须真实存在
    assert.ok(counts.up.down > 100, `上声部朝下符杠只有 ${counts.up.down} 个`);
    assert.ok(counts.down.up > 20, `下声部朝上符杠只有 ${counts.down.up} 个`);
  });

  it('真实排版：非连杠音符使用排版阶段算好的方向（m26 高音朝下、低音朝上）', () => {
    const measure = systems[6].measures.find(item => item.index === 26);
    const up = measure.events.filter(item => item.staff === 0 && item.pitches.length);
    const down = measure.events.filter(item => item.staff === 1 && item.pitches.length);
    assert.ok(
      up.some(item => item.pitches.some(pitch => pitch.step >= 5) && item.stem === 'down'),
      '高音没有朝下的符干'
    );
    assert.ok(
      up.some(item => item.pitches.some(pitch => pitch.step <= 4) && item.stem === 'up'),
      '低音没有朝上的符干'
    );
    assert.ok(
      down.some(item => item.stem === 'up'),
      '下谱表没有朝上的符干'
    );
    for (const placement of measure.events) {
      const source = [score.parts[0].measures[26], score.parts[1].measures[26]].find(measureOfPart =>
        measureOfPart.events.flat().some(event => event.id === placement.event.id)
      );
      assert.ok(source, `找不到 ${placement.event.id} 的源小节`);
      const expected = stemDirectionFor(
        placement.pitches.map(pitch => pitch.step),
        placement.voice,
        hasMultipleVoices(source, placement.staff)
      );
      assert.equal(placement.stem, expected, `${placement.event.id} 的符干方向与规则不一致`);
    }
  });
});
