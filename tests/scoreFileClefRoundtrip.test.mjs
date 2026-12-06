/**
 * 谱文件（scoreFile.ts）里**谱号**的存盘 / 读回往返。
 *
 * 谱号在数据层有两种写法（见 `scoreModel.ClefLike`）：
 *  - 常规谱号写裸字符串（`"clef": "bass"`）；
 *  - 八度谱号写对象（`{ kind: 'bass', octaveShift: 1 }`）。
 *
 * 这条规则的意义是「旧文件读写往返后字节不变」：`"clef": "bass"` 不能变成
 * `{"kind":"bass","octaveShift":0}`，否则每次保存都会产生无意义的 diff。
 * 同时 `clefChange`（单项，旧入口）与 `clefChanges`（数组，一小节多次）都必须
 * 原样保留 —— 少了任一条，`lyNotation.applyClefMarks` 写出的换号在存盘/读回时
 * 会被静默丢掉，谱面与文件从此不一致。
 *
 * 纯函数、无 Vue 依赖，可被 `node --test` 直接 import。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  SCORE_FILE_FORMAT,
  SCORE_FILE_VERSION,
  canonScore,
  parseScoreFile,
  serializeScoreFile
} from '../app/composables/scoreFile.ts';

/** 每四分音符 tick 数（与桥接层一致，便于对照）。 */
const TPQ = 480;
/** 4/4 一小节。 */
const BAR = TPQ * 4;

/**
 * 一个最小合法的小节。
 *
 * `canonMeasure` 的必填字段：index / events / keySignature / timeSignature /
 * clef / lengthTicks。`events` 是「声部数组」，至少要有一组（`[[]]` = 一个空声部）。
 */
function measure(index, clef, extra = {}) {
  return {
    index,
    events: [[]],
    keySignature: 0,
    timeSignature: { num: 4, den: 4 },
    clef,
    lengthTicks: BAR,
    ...extra
  };
}

/** 一个最小合法的声部。 */
function part(id, clef, measures) {
  return { id, clef, measures };
}

/**
 * 一份最小合法的 Score。
 *
 * `canonScore` 的必填字段：title / parts / tempoMap / ticksPerQuarter /
 * totalTicks / pickupTicks；`parts` 与 `tempoMap` 都不能为空数组。
 */
function score(parts) {
  return {
    title: 'clef-roundtrip',
    parts,
    tempoMap: [{ tick: 0, usPerQuarter: 500000 }],
    ticksPerQuarter: TPQ,
    totalTicks: BAR * 2,
    pickupTicks: 0
  };
}

/** 一份最小合法的 concert 谱文件信封。 */
function concertFile(scoreValue) {
  return {
    format: SCORE_FILE_FORMAT,
    version: SCORE_FILE_VERSION,
    title: 'clef-roundtrip',
    savedAt: '2026-01-01T00:00:00.000Z',
    kind: 'concert',
    concert: { score: scoreValue }
  };
}

/** 序列化 -> 解析 -> 取回 Score（解析失败直接让用例失败，并带上错误码）。 */
function roundtrip(scoreValue) {
  const text = serializeScoreFile(concertFile(scoreValue));
  const parsed = parseScoreFile(text);
  assert.equal(parsed.ok, true, `解析失败：${parsed.ok ? '' : `${parsed.error} ${parsed.detail ?? ''}`}`);
  assert.equal(parsed.file.kind, 'concert');
  return { text, score: parsed.file.concert.score };
}

describe('常规谱号：裸字符串往返后仍是裸字符串', () => {
  it('measure.clef "bass" 序列化后 JSON 里出现 "clef": "bass"', () => {
    const { text, score: back } = roundtrip(
      score([part('up', 'treble', [measure(0, 'treble')]), part('down', 'bass', [measure(0, 'bass')])])
    );

    // 字节层面：常规谱号不能膨胀成 { kind, octaveShift: 0 } 对象。
    assert.ok(text.includes('"clef": "bass"'), '序列化结果里没有裸字符串 "clef": "bass"');
    assert.ok(!text.includes('"octaveShift": 0'), '常规谱号被写成了带 octaveShift 的对象');

    // 数据层面：读回来仍是裸字符串。
    assert.equal(back.parts[1].clef, 'bass');
    assert.equal(back.parts[1].measures[0].clef, 'bass');
    assert.equal(typeof back.parts[1].measures[0].clef, 'string');
  });
});

describe('八度谱号：对象形态往返保留', () => {
  it('measure.clef { kind: "bass", octaveShift: 1 } 往返后深等于原对象', () => {
    const { score: back } = roundtrip(
      score([
        part('up', 'treble', [measure(0, 'treble')]),
        part('down', { kind: 'bass', octaveShift: 1 }, [measure(0, { kind: 'bass', octaveShift: 1 })])
      ])
    );

    const clef = back.parts[1].measures[0].clef;
    assert.deepEqual(clef, { kind: 'bass', octaveShift: 1 });
    // octaveShift 必须是数字 1（不是字符串 '1'、不是 true）。
    assert.equal(typeof clef.octaveShift, 'number');
    assert.equal(clef.octaveShift, 1);
  });

  it('8vb（octaveShift: -1）同样往返保留', () => {
    const { score: back } = roundtrip(
      score([
        part('up', 'treble', [measure(0, 'treble')]),
        part('down', { kind: 'bass', octaveShift: -1 }, [measure(0, { kind: 'bass', octaveShift: -1 })])
      ])
    );

    assert.deepEqual(back.parts[1].measures[0].clef, { kind: 'bass', octaveShift: -1 });
  });
});

describe('clefChanges（一小节多次换号）往返', () => {
  it('两项 clefChanges 的顺序与字段原样保留', () => {
    const changes = [
      { offset: 240, clef: 'alto' },
      { offset: 1440, clef: { kind: 'tenor', octaveShift: -1 } }
    ];

    const { score: back } = roundtrip(
      score([
        part('up', 'treble', [measure(0, 'treble', { clefChanges: changes })]),
        part('down', 'bass', [measure(0, 'bass')])
      ])
    );

    const got = back.parts[0].measures[0].clefChanges;
    assert.ok(Array.isArray(got), 'clefChanges 没有往返回来');
    assert.equal(got.length, 2);
    // 顺序必须保持（同 offset 时后写覆盖先写，顺序即语义）。
    assert.equal(got[0].offset, 240);
    assert.equal(got[0].clef, 'alto');
    assert.equal(got[1].offset, 1440);
    assert.deepEqual(got[1].clef, { kind: 'tenor', octaveShift: -1 });
    // 数组形态不该被折叠成单项入口。
    assert.equal(back.parts[0].measures[0].clefChange, undefined);
  });
});

describe('clefChange（单项，旧入口）往返', () => {
  it('单项 clefChange 的 offset 与 clef 原样保留', () => {
    const { score: back } = roundtrip(
      score([
        part('up', 'treble', [measure(0, 'treble', { clefChange: { offset: 960, clef: 'bass' } })]),
        part('down', 'bass', [measure(0, 'bass')])
      ])
    );

    const got = back.parts[0].measures[0].clefChange;
    assert.ok(got, 'clefChange 没有往返回来');
    assert.equal(got.offset, 960);
    assert.equal(got.clef, 'bass');
    // 单项入口不该被升级成数组。
    assert.equal(back.parts[0].measures[0].clefChanges, undefined);
  });
});

describe('Part.clef 的八度谱号往返', () => {
  it('Part.clef { kind: "tenor", octaveShift: -1 } 往返后深等于原对象', () => {
    const { score: back } = roundtrip(
      score([
        part('up', { kind: 'tenor', octaveShift: -1 }, [measure(0, { kind: 'tenor', octaveShift: -1 })]),
        part('down', 'bass', [measure(0, 'bass')])
      ])
    );

    assert.deepEqual(back.parts[0].clef, { kind: 'tenor', octaveShift: -1 });
    assert.equal(back.parts[0].clef.octaveShift, -1);
  });
});

describe('canonScore 直接规范化', () => {
  it('canonScore 对裸字符串与对象两种写法都接受，并各自保持形态', () => {
    const canon = canonScore(
      score([
        part('up', 'alto', [measure(0, 'alto')]),
        part('down', { kind: 'bass', octaveShift: 1 }, [measure(0, { kind: 'bass', octaveShift: 1 })])
      ])
    );

    assert.equal(canon.parts[0].clef, 'alto');
    assert.deepEqual(canon.parts[1].clef, { kind: 'bass', octaveShift: 1 });
  });
});

describe('序列化幂等', () => {
  it('serialize(parse(serialize(x))) === serialize(x)', () => {
    const file = concertFile(
      score([
        part('up', 'treble', [
          measure(0, 'treble', {
            clefChanges: [
              { offset: 240, clef: 'alto' },
              { offset: 1440, clef: { kind: 'tenor', octaveShift: -1 } }
            ]
          }),
          measure(1, 'tenor', { clefChange: { offset: 480, clef: 'bass' } })
        ]),
        part('down', { kind: 'bass', octaveShift: -1 }, [
          measure(0, { kind: 'bass', octaveShift: -1 }),
          measure(1, { kind: 'bass', octaveShift: -1 })
        ])
      ])
    );

    const once = serializeScoreFile(file);
    const parsed = parseScoreFile(once);
    assert.equal(parsed.ok, true, `解析失败：${parsed.ok ? '' : `${parsed.error} ${parsed.detail ?? ''}`}`);

    const twice = serializeScoreFile(parsed.file);
    assert.equal(twice, once, '第二次序列化与第一次不一致（字段顺序或可选字段省略规则不稳定）');
  });
});
