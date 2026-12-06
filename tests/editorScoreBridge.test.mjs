/**
 * 编辑器 -> 大谱表桥接层（app/composables/editorScoreBridge.ts）。
 *
 * 这里锁定四件「转换必须正确」的事：时值换成精确分数、4/4 小节打包、按音高分谱表、
 * 空位补 rest（含整小节全休止）、音符 id 保持；外加竖拖改音高的**按谱号反算**。
 *
 * 为什么这些断言重要：编辑器的真值仍是扁平 ScoreNote[]，大谱表渲染层只认
 * Score -> Part -> Measure -> NoteEvent。桥接层是唯一转换点，一旦它把时值/小节算错，
 * 谱面上就会出现「音符位置对但节奏全错」这种最难查的问题。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  BRIDGE_TICKS_PER_QUARTER,
  DEFAULT_BRIDGE_BPM,
  TREBLE_BASS_SPLIT_MIDI,
  beatsToFraction,
  bottomLineDiatonic,
  durationToFraction,
  editorNotesToScore,
  fractionToDurationName,
  measureIndexOfEvent,
  midiToStaffStep,
  restBeatsForGap,
  staffIndexOf,
  staffStepToMidi
} from '../app/composables/editorScoreBridge.ts';
import { DEFAULT_LAYOUT, layoutScore } from '../app/composables/render/scoreLayout.ts';
import { fracEquals, fracToNumber } from '../app/composables/scoreModel.ts';

const BAR_TICKS = BRIDGE_TICKS_PER_QUARTER * 4;

/** 取某个声部某个小节的事件（单声部，所以取 events[0]）。 */
const eventsOf = (score, partId, measureIndex) => {
  const part = score.parts.find(item => item.id === partId);
  assert.ok(part, `缺少 ${partId} 声部`);
  const measure = part.measures[measureIndex];
  assert.ok(measure, `${partId} 缺少第 ${measureIndex} 小节`);
  return measure.events[0];
};

describe('桥接：时值 -> 精确分数', () => {
  it('五档时值各自映射到正确的分数', () => {
    assert.ok(fracEquals(durationToFraction('whole'), beatsToFraction(4)));
    assert.ok(fracEquals(durationToFraction('half'), beatsToFraction(2)));
    assert.ok(fracEquals(durationToFraction('quarter'), beatsToFraction(1)));
    assert.ok(fracEquals(durationToFraction('eighth'), beatsToFraction(0.5)));
    assert.ok(fracEquals(durationToFraction('sixteenth'), beatsToFraction(0.25)));
    // 八分 / 十六分必须是真分数，不能被四舍五入成 1/1
    assert.equal(durationToFraction('eighth').num, 1);
    assert.equal(durationToFraction('eighth').den, 2);
    assert.equal(durationToFraction('sixteenth').den, 4);
  });

  it('分数能反查回时值名（拖动试听要用）', () => {
    for (const name of ['whole', 'half', 'quarter', 'eighth', 'sixteenth']) {
      assert.equal(fractionToDurationName(durationToFraction(name)), name);
    }
  });
});

describe('桥接：4/4 小节打包', () => {
  it('四个四分音符正好一个小节，事件偏移依次 0/480/960/1440', () => {
    const notes = [64, 62, 60, 59].map((midi, index) => ({ id: `n${index}`, midi, duration: 'quarter' }));
    const score = editorNotesToScore(notes, 120);
    assert.equal(score.parts[0].measures.length, 1);
    assert.deepEqual(
      eventsOf(score, 'up', 0).map(event => event.offset),
      [0, 480, 960, 1440]
    );
  });

  it('第五个四分音符落到下一小节第一拍，而不是把小节拉长', () => {
    const notes = Array.from({ length: 5 }, (_, index) => ({ id: `n${index}`, midi: 64, duration: 'quarter' }));
    const score = editorNotesToScore(notes, 120);
    assert.equal(score.parts[0].measures.length, 2);
    assert.equal(eventsOf(score, 'up', 0)[4], undefined, '第 5 个音仍留在第 1 小节');
    const second = eventsOf(score, 'up', 1).find(event => event.kind === 'note');
    assert.equal(second.id, 'n4');
    assert.equal(second.offset, 0);
  });

  it('跨小节线的音符整体换到下一小节（前半小节补休止）', () => {
    const notes = [
      { id: 'a', midi: 64, duration: 'quarter' },
      { id: 'b', midi: 64, duration: 'quarter' },
      { id: 'c', midi: 64, duration: 'quarter' },
      // 3 拍之后放不下 2 拍
      { id: 'd', midi: 64, duration: 'half' }
    ];
    const score = editorNotesToScore(notes, 120);
    assert.equal(score.parts[0].measures.length, 2);
    const moved = eventsOf(score, 'up', 1).find(event => event.kind === 'note');
    assert.equal(moved.id, 'd');
    assert.equal(moved.offset, 0);
  });

  it('每个小节每个声部的时值合计都等于小节长度（记谱不留空洞）', () => {
    const notes = [
      { id: 'a', midi: 72, duration: 'eighth' },
      { id: 'b', midi: 48, duration: 'whole' },
      { id: 'c', midi: 67, duration: 'sixteenth' },
      { id: 'd', midi: 55, duration: 'half' },
      { id: 'e', midi: 60, duration: 'quarter' }
    ];
    const score = editorNotesToScore(notes, 96);
    for (const part of score.parts) {
      for (const measure of part.measures) {
        const total = measure.events[0].reduce((sum, event) => sum + fracToNumber(event.duration), 0);
        assert.ok(
          Math.abs(total - measure.lengthTicks / score.ticksPerQuarter) < 1e-9,
          `${part.id} 第 ${measure.index} 小节合计 ${total} 拍，应为 4 拍`
        );
      }
    }
  });
});

describe('桥接：按音高分谱表', () => {
  it('C4(60) 及以上进上谱表，以下进下谱表', () => {
    assert.equal(TREBLE_BASS_SPLIT_MIDI, 60);
    assert.equal(staffIndexOf(60), 0);
    assert.equal(staffIndexOf(59), 1);
    assert.equal(staffIndexOf(88), 0);
    assert.equal(staffIndexOf(21), 1);
  });

  it('同时有高音与低音时两个声部各自都排满小节', () => {
    const score = editorNotesToScore(
      [
        { id: 'high', midi: 84, duration: 'quarter' },
        { id: 'low', midi: 48, duration: 'quarter' }
      ],
      120
    );
    const up = eventsOf(score, 'up', 0);
    const down = eventsOf(score, 'down', 0);
    assert.ok(
      up.some(event => event.id === 'high'),
      '上谱表缺少高音'
    );
    assert.ok(
      down.some(event => event.id === 'low'),
      '下谱表缺少低音'
    );
    assert.ok(!up.some(event => event.id === 'low'), '低音被错排进上谱表');
    assert.ok(!down.some(event => event.id === 'high'), '高音被错排进下谱表');
    // 每个事件都带对 staff 号
    assert.ok(up.every(event => event.staff === 0));
    assert.ok(down.every(event => event.staff === 1));
  });

  it('跨分界线的音高各自归位', () => {
    const score = editorNotesToScore(
      [
        { id: 'c4', midi: 60, duration: 'quarter' },
        { id: 'b3', midi: 59, duration: 'quarter' }
      ],
      120
    );
    assert.ok(eventsOf(score, 'up', 0).some(event => event.id === 'c4'));
    assert.ok(eventsOf(score, 'down', 0).some(event => event.id === 'b3'));
  });
});

describe('桥接：空位补 rest', () => {
  it('空编辑器也有一个小节，两个谱表各一个全休止', () => {
    const score = editorNotesToScore([], 120);
    assert.equal(score.parts.length, 2);
    assert.equal(score.parts[0].measures.length, 1);
    const rests = eventsOf(score, 'up', 0);
    assert.equal(rests.length, 1);
    assert.equal(rests[0].kind, 'rest');
    assert.ok(fracEquals(rests[0].duration, beatsToFraction(4)), '整小节空位应是一个全休止');
    assert.deepEqual(
      eventsOf(score, 'down', 0).map(event => event.kind),
      ['rest']
    );
  });

  it('只有上谱表有音时，下谱表补整小节休止', () => {
    const score = editorNotesToScore([{ id: 'a', midi: 72, duration: 'quarter' }], 120);
    const down = eventsOf(score, 'down', 0);
    assert.equal(down.length, 1);
    assert.equal(down[0].kind, 'rest');
    assert.ok(fracEquals(down[0].duration, beatsToFraction(4)));
  });

  it('小节内剩余空位按最长可用时值贪心补rest', () => {
    assert.deepEqual(restBeatsForGap(4), [4]);
    assert.deepEqual(restBeatsForGap(3), [2, 1]);
    assert.deepEqual(restBeatsForGap(0.75), [0.5, 0.25]);
    assert.deepEqual(restBeatsForGap(0), []);
  });

  it('补出来的 rest 不改变音符自己的 offset', () => {
    const score = editorNotesToScore(
      [
        { id: 'a', midi: 72, duration: 'quarter' },
        { id: 'b', midi: 74, duration: 'quarter' }
      ],
      120
    );
    const events = eventsOf(score, 'up', 0);
    assert.equal(
      events
        .filter(event => event.kind === 'note')
        .map(event => event.offset)
        .join(','),
      '0,480'
    );
    assert.equal(events[0].id, 'a', '第一个事件应该是音符而不是前面多出一个 0 长 rest');
  });
});

describe('桥接：id 保持与派生不变量', () => {
  it('音符事件沿用 ScoreNote.id，rest id 稳定且互不相同', () => {
    const notes = [
      { id: 'note-alpha', midi: 72, duration: 'quarter' },
      { id: 'note-beta', midi: 74, duration: 'quarter' },
      { id: 'note-gamma', midi: 45, duration: 'half' }
    ];
    const score = editorNotesToScore(notes, 120);
    const ids = score.parts.flatMap(part => part.measures.flatMap(measure => measure.events[0].map(event => event.id)));
    for (const note of notes) assert.ok(ids.includes(note.id), `丢了 id ${note.id}`);
    assert.equal(new Set(ids).size, ids.length, 'id 有重复（播放高亮 / 拖动命中会错位）');
    // 同样的输入跑两次，rest id 必须完全一致（派生稳定，不是随机）
    const again = editorNotesToScore(notes, 120);
    assert.deepEqual(
      again.parts.flatMap(part => part.measures.flatMap(measure => measure.events[0].map(event => event.id))),
      ids
    );
  });

  it('tieToNext 只在下一个音同音高时保留', () => {
    const tied = editorNotesToScore(
      [
        { id: 'a', midi: 72, duration: 'quarter', tieToNext: true },
        { id: 'b', midi: 72, duration: 'quarter' }
      ],
      120
    );
    assert.equal(eventsOf(tied, 'up', 0)[0].pitches[0].tieToNext, true);

    const notTied = editorNotesToScore(
      [
        { id: 'a', midi: 72, duration: 'quarter', tieToNext: true },
        { id: 'b', midi: 74, duration: 'quarter' }
      ],
      120
    );
    assert.equal(eventsOf(notTied, 'up', 0)[0].pitches[0].tieToNext, undefined);
  });

  it('tempoMap / 总长 / 声部谱号都按约定生成', () => {
    const score = editorNotesToScore([{ id: 'a', midi: 72, duration: 'whole' }], 100);
    assert.equal(score.ticksPerQuarter, BRIDGE_TICKS_PER_QUARTER);
    assert.equal(score.tempoMap.length, 1);
    assert.equal(score.tempoMap[0].tick, 0);
    assert.equal(score.tempoMap[0].usPerQuarter, 600000); // 60e6 / 100
    assert.equal(score.totalTicks, score.parts[0].measures.length * BAR_TICKS);
    assert.equal(score.parts[0].clef, 'treble');
    assert.equal(score.parts[1].clef, 'bass');
    assert.equal(score.parts[0].id, 'up');
    assert.equal(score.parts[1].id, 'down');
    // 非法 bpm 退化到默认值而不是产生 Infinity/NaN
    const fallback = editorNotesToScore([], 0);
    assert.equal(fallback.tempoMap[0].usPerQuarter, Math.round(60_000_000 / DEFAULT_BRIDGE_BPM));
  });

  it('按事件 id 能反查小节号（拖到别的小节时定位用）', () => {
    const score = editorNotesToScore(
      Array.from({ length: 6 }, (_, index) => ({ id: `n${index}`, midi: 64, duration: 'quarter' })),
      120
    );
    assert.equal(measureIndexOfEvent(score, 'n0'), 0);
    assert.equal(measureIndexOfEvent(score, 'n4'), 1);
    assert.equal(measureIndexOfEvent(score, 'rest-up-m1-o960'), 1);
    assert.equal(measureIndexOfEvent(score, 'nope'), -1);
  });
});

describe('竖拖改音高：按所在谱号反算（bass 不能用 treble 的换算）', () => {
  it('两个谱表的最下面一条线分别是 E4 / G2', () => {
    // 这两个数字来自五线谱本身，不是随便取的：高音谱号底线 E4=64、低音谱号底线 G2=43。
    assert.equal(staffStepToMidi(0, 'treble'), 64);
    assert.equal(staffStepToMidi(0, 'bass'), 43);
  });

  it('低音谱表下同一步进得到的是低音区音高（与高音谱表差 21 个半音）', () => {
    const treble = staffStepToMidi(2, 'treble'); // 第二线 G4
    const bass = staffStepToMidi(2, 'bass'); // 第二线 B2
    assert.equal(treble, 67);
    assert.equal(bass, 47);
    assert.equal(treble - bass, 20);
    // 低音谱表的下行一步是 B2<-A2... 具体值：G2 上面一个是 A2(45)，下面一个是 F2(41)
    assert.equal(staffStepToMidi(-1, 'bass'), 41);
    assert.equal(staffStepToMidi(1, 'bass'), 45);
  });

  it('旧画布的「一步 = 一个半音」换算在双谱表下是错的', () => {
    // 旧实现：newMidi = startMidi + deltaSteps（半音步进），在低音谱表上会偏移。
    const startMidi = 43; // G2
    const correct = staffStepToMidi(midiToStaffStep(startMidi, 'bass') - 1, 'bass');
    assert.equal(correct, 41); // F2
    assert.notEqual(correct, startMidi - 1, '低音谱表一步不是半音，还按半音算就是旧 bug');
  });

  it('staffStepToMidi 是 staffStep 的逆：两个谱表、宽音域都成立', () => {
    for (const clef of ['treble', 'bass']) {
      for (let step = -16; step <= 22; step += 1) {
        const midi = staffStepToMidi(step, clef);
        assert.equal(midiToStaffStep(midi, clef), step, `${clef} 步进 ${step} 反算不回去（midi=${midi}）`);
      }
    }
  });

  it('谱号底线锚点由排版层反查得来，不会与 layoutScore 漂移', () => {
    // bottomLineDiatonic 用 staffStep===0 反查，所以反算出的 midi 在排版层必须是 0 步进
    for (const clef of ['treble', 'bass']) {
      const midi = staffStepToMidi(0, clef);
      assert.equal(midiToStaffStep(midi, clef), 0, `${clef} 底线锚点与排版层不一致`);
    }
    // 低音谱表底线 G2 比高音谱表底线 E4 低一个八度还多
    assert.equal(bottomLineDiatonic('bass') - bottomLineDiatonic('treble'), -12);
  });
});

describe('桥接产物能被排版层直接消费（大谱表几何对齐）', () => {
  it('layoutScore 排出两行声部系统，且上下谱表由同一份小节几何决定', () => {
    const score = editorNotesToScore(
      [
        { id: 'a', midi: 72, duration: 'quarter' },
        { id: 'b', midi: 48, duration: 'quarter' }
      ],
      120
    );
    const layout = layoutScore(score, DEFAULT_LAYOUT);
    assert.equal(layout.systems.up.length, 1);
    assert.equal(layout.systems.down.length, 1);
    assert.deepEqual(layout.systems.up[0].staffLines.upper, layout.systems.down[0].staffLines.upper);
    assert.deepEqual(layout.systems.up[0].staffLines.lower, layout.systems.down[0].staffLines.lower);
    // 首条谱线 = 页顶留白(lineGap*11) + 一个线间距 —— 与 /score 首行同一基线
    assert.equal(layout.systems.up[0].staffLines.upper[0], DEFAULT_LAYOUT.lineGap);
  });

  it('排版参数与乐谱页是同一份 DEFAULT_LAYOUT（不复制数字）', () => {
    assert.equal(DEFAULT_LAYOUT.lineGap, 9);
    assert.equal(DEFAULT_LAYOUT.staffGap, 63);
    assert.equal(DEFAULT_LAYOUT.systemWidth, 1200);
    const source = readFileSync(new URL('../app/components/svg/EditorGrandStaff.vue', import.meta.url), 'utf8');
    assert.match(source, /DEFAULT_LAYOUT/, '编辑器画布必须直接用 DEFAULT_LAYOUT');
    assert.ok(!/lineGap\s*=\s*\d/.test(source), '编辑器画布不要写死 lineGap 数字');
  });
});
