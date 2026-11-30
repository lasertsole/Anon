/**
 * 延音踏板（P1）：连奏乐句的制音时刻要晚于无踏板。
 *
 * 两个层次都测：
 *  1) 播放计划里 PlaybackNote.sustainSec（数据层）；
 *  2) 合成器参数 PianoNoteSpec 的制音时刻 pianoDamperTime()（发声层）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { buildPlaybackPlan, pedalSustainSec, toPianoSpec } from '../app/composables/audio/scoreScheduler.ts';
import { pianoDamperTime } from '../app/composables/audio/pianoVoice.ts';

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const { score } = importMidi(DATA);

const withPedal = buildPlaybackPlan(score);
const withoutPedal = buildPlaybackPlan(score, { pedal: { enabled: false } });

describe('延音量（纯函数）', () => {
  it('按比例给，且有上限', () => {
    assert.equal(pedalSustainSec(0.5), 0.25);
    assert.equal(pedalSustainSec(10), 0.3);
    assert.equal(pedalSustainSec(0.5, { sustainRatio: 0.2, maxSustainSec: 1 }), 0.1);
    assert.equal(pedalSustainSec(0, {}), 0);
  });
});

describe('播放计划里的踏板', () => {
  it('带踏板时有大量连奏音获得延音，无踏板时一个都没有', () => {
    const sustained = withPedal.notes.filter((note) => (note.sustainSec ?? 0) > 0);
    assert.equal(withoutPedal.notes.filter((note) => (note.sustainSec ?? 0) > 0).length, 0);
    assert.ok(sustained.length > 200, `连奏延音的音太少：${sustained.length}`);
  });

  it('延音量不超过上限（0.3s），且断奏音不踩踏板', () => {
    for (const note of withPedal.notes) {
      assert.ok((note.sustainSec ?? 0) <= 0.3);
      if (note.staccato) assert.equal(note.sustainSec ?? 0, 0, '断奏音不应该有踏板延音');
    }
  });

  it('同一个音的释放时间：带踏板晚于无踏板', () => {
    const key = (note) => `${note.eventId}-${note.midi}`;
    const dry = new Map(withoutPedal.notes.map((note) => [key(note), note]));
    let compared = 0;
    for (const note of withPedal.notes) {
      const counterpart = dry.get(key(note));
      if (!counterpart || (note.sustainSec ?? 0) <= 0) continue;
      const wetSpec = toPianoSpec(note, 0);
      const drySpec = toPianoSpec(counterpart, 0);
      assert.ok(
        pianoDamperTime(wetSpec) > pianoDamperTime(drySpec),
        `${key(note)} 的制音时刻没有延后`,
      );
      compared += 1;
    }
    assert.ok(compared > 200, `只比较了 ${compared} 个音`);
  });
});

describe('合成器的制音时刻', () => {
  const base = { midi: 60, velocity: 96, startTime: 2, durationSec: 1 };

  it('普通音：时值末尾落制音器', () => {
    assert.equal(pianoDamperTime(base), 3);
  });

  it('断奏：一半处落制音器', () => {
    assert.equal(pianoDamperTime({ ...base, staccato: true }), 2.5);
  });

  it('踏板：制音器延后到 sustainSec 之后', () => {
    assert.equal(pianoDamperTime({ ...base, sustainSec: 0.3 }), 3.3);
    assert.ok(pianoDamperTime({ ...base, sustainSec: 0.3 }) > pianoDamperTime(base));
  });

  it('延长记号：本来就不制音，踏板不再改变', () => {
    assert.equal(pianoDamperTime({ ...base, fermata: true }), 3);
    assert.equal(pianoDamperTime({ ...base, fermata: true, sustainSec: 0.3 }), 3);
  });
});
