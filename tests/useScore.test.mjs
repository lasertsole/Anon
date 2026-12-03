/**
 * useScore.ts 的 BPM 与 reset 行为守门。
 *
 * 覆盖：
 *  1) setBpm 的 40..300 夹取、四舍五入、非有限值忽略；
 *  2) reset 恢复示例旋律 / 清空记号 / 清空选中 / BPM 回默认，
 *     并把 `keyboardAddsNote` / `selectedDuration` 一并恢复默认值。
 *
 * reset 是「回到初始状态」，弹奏模式与时值属于同一份编辑器状态，
 * 因此这里断言它们真的被重置（旧版只记录「未重置」的现状，已随修复更新）。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { useScore } from '../app/composables/useScore.ts';
import { createSampleMelody } from '../app/composables/score.ts';

const score = useScore();

describe('setBpm 夹取到 40..300', () => {
  it('越界值被夹到边界', () => {
    score.setBpm(999);
    assert.equal(score.bpm.value, 300);
    score.setBpm(-5);
    assert.equal(score.bpm.value, 40);
    score.setBpm(0);
    assert.equal(score.bpm.value, 40);
  });

  it('边界值本身保留', () => {
    score.setBpm(40);
    assert.equal(score.bpm.value, 40);
    score.setBpm(300);
    assert.equal(score.bpm.value, 300);
  });

  it('小数四舍五入后夹取', () => {
    score.setBpm(120.4);
    assert.equal(score.bpm.value, 120);
    score.setBpm(120.6);
    assert.equal(score.bpm.value, 121);
    score.setBpm(300.4);
    assert.equal(score.bpm.value, 300);
  });

  it('非有限值被忽略，不改变当前 BPM', () => {
    score.setBpm(180);
    const before = score.bpm.value;
    score.setBpm(Number.NaN);
    assert.equal(score.bpm.value, before);
    score.setBpm(Number.POSITIVE_INFINITY);
    assert.equal(score.bpm.value, before);
  });
});

describe('reset 回到初始状态', () => {
  it('恢复示例旋律、清空记号与选中、BPM 回 120', () => {
    // 先把状态改脏
    score.setBpm(200);
    score.select('some-note');
    score.addMark({ type: 'segno', index: 0 });

    score.reset();

    assert.equal(score.bpm.value, 120, 'reset 后 BPM 应回到默认 120');
    assert.equal(score.selectedId.value, null, 'reset 后不应有选中音符');
    assert.equal(score.marks.value.length, 0, 'reset 后不应残留反复记号');
    assert.equal(score.notes.value.length, createSampleMelody().length, 'reset 后应恢复示例旋律');
  });

  it('重置 keyboardAddsNote / selectedDuration 为默认值', () => {
    // useScore 把这两个 ref 原样暴露（非 readonly），可以直接改
    score.keyboardAddsNote.value = false;
    score.selectedDuration.value = 'eighth';

    score.reset();

    assert.equal(score.keyboardAddsNote.value, true, 'reset 后 keyboardAddsNote 应回到默认 true');
    assert.equal(score.selectedDuration.value, 'quarter', "reset 后 selectedDuration 应回到默认 'quarter'");
  });
});
