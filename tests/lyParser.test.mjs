/**
 * `lyParser.readPitch` 里 `!`（强制临时记号）语义的守门用例。
 *
 * LilyPond 的 `bes!` 只表示「把降号画出来」，音名仍是降 B；`!` 不能把
 * `alter` 清零。这里用 c 小调（三个降号）让 `bes` 与调号一致，从而走
 * 「same alter + forced」分支：只有 forced 才会画出 flat。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseLy } from '../app/composables/import/lyParser.ts';

function firstNote(source) {
  const { score } = parseLy(source);
  const notes = score.parts[0].measures
    .flatMap(measure => measure.events.flat())
    .filter(event => event.kind === 'note');
  assert.equal(notes.length, 1, '样例应只产生一个音符');
  return notes[0].pitches[0];
}

function partBody(pitch) {
  return `
\\version "2.24.0"
\\header { title = "forced accidental" }
top = \\notes \\relative c' {
  \\key c \\minor
  ${pitch}4
}
bottom = \\notes \\relative c {
  c4
}
`;
}

describe('lyParser：强制临时记号 !', () => {
  it('bes! 保留降号：midi 是 Bb，且画出 flat', () => {
    const pitch = firstNote(partBody('bes!'));
    assert.equal(pitch.midi, 58, 'bes! 应为 Bb3（58），不能还原成 B3（59）');
    assert.deepEqual(pitch.spelling, { letter: 6, alter: -1 });
    assert.equal(pitch.accidental, 'flat', '! 应强制画出降号');
  });

  it('没有 ! 且与调号一致时不画记号（作为对照）', () => {
    const pitch = firstNote(partBody('bes'));
    assert.equal(pitch.midi, 58);
    assert.equal(pitch.accidental, undefined, '与调号一致且未强制时不应画记号');
  });

  it("bes'!2（八度记号与 ! 在时值前）同样只强制画记号", () => {
    const pitch = firstNote(partBody("bes'!"));
    assert.equal(pitch.spelling.alter, -1);
    assert.equal(pitch.accidental, 'flat');
    assert.equal(pitch.midi, 70, "bes' 应为 Bb4（70）");
  });
});
