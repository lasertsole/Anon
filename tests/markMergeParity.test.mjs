/**
 * 记号合并的**命中数**守门用例（F 项）。
 *
 * `applyNotations` / `applySpellingMarks` 迁移到共享 `visitNoteMarks` 时，最危险的
 * 回归不是抛异常，而是「少挂了几条」——曲线、拼写看起来都正常，只是少了 3 个断奏。
 * 这里把真值（《悲怆》III + `pathetique-*.json`）上的 applied / missed / changed
 * 钉成精确数字，任何遍历语义漂移都会立刻变红。
 *
 * 真值来源（迁移前后逐字节一致，见报告 F 项）：
 *   - 演奏法：287 命中 / 20 未命中（近 300 条记号，容差 1/4 拍）；
 *   - 拼写：1460 命中 / 560 未命中 / 39 个音真正改写拼写（容差 32 tick）；
 *   - 谱号：22 命中 / 0 未命中（未迁移，防止误伤）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { applyNotations } from '../app/composables/import/articulations.ts';
import { applyClefMarks, applySpellingMarks } from '../app/composables/import/lyNotation.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const DYN = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-dynamics.json', import.meta.url), 'utf8'));
const NOT = JSON.parse(readFileSync(new URL('../app/assets/data/pathetique-notation.json', import.meta.url), 'utf8'));

describe('记号合并命中数（真值锁定）', () => {
  it('演奏法：287 命中 / 20 未命中', () => {
    const { score } = importMidi(DATA);
    assert.deepEqual(applyNotations(score, DYN.notations), { applied: 287, missed: 20 });
  });

  it('拼写：1460 命中 / 560 未命中 / 39 改写', () => {
    const score = importMidi(DATA).score;
    assert.deepEqual(applySpellingMarks(score, NOT.spellings), { applied: 1460, missed: 560, changed: 39 });
  });

  it('谱号（未迁移）：22 命中 / 0 未命中 / 15 换小节 / 7 中途换', () => {
    const score = importMidi(DATA).score;
    assert.deepEqual(applyClefMarks(score, NOT.clefs), {
      applied: 22,
      missed: 0,
      measureChanges: 15,
      midMeasureChanges: 7
    });
  });

  it('合并结果真的落到事件字段上（不只是计数）', () => {
    const { score } = importMidi(DATA);
    applyNotations(score, DYN.notations);
    const events = score.parts.flatMap(part => part.measures.flatMap(m => m.events.flat()));
    const marked = events.filter(event => (event.articulations ?? []).length > 0);
    assert.ok(marked.length > 0, '应该有事件带上演奏法');
    assert.ok(
      marked.some(event => event.articulations.includes('staccato')),
      '断奏应出现在某些事件上'
    );
  });
});
