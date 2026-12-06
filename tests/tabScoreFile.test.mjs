/**
 * `kind: 'tab'` 谱文件的往返（integration 层）。
 *
 * 主题是「两模块交界」：`scoreFile.ts` 的信封 + `tabModel.ts` 的六线谱模型。
 * 断言四件事：
 *  1. 手写的《命运之花 / 運命の華》完整编配谱能通过**正式解析入口**（不是测试专用捷径）；
 *  2. 序列化 -> 解析 -> 再序列化 是稳定的（字节级一致，便于 git diff）；
 *  3. 新增的 tab kind 不破坏旧文件：`kind: 'editor'` 照旧解析；
 *  4. 脏数据被挡在入口：越界品位 / 空 frets / 缺 tab 字段都返回 `tab-invalid`，
 *     而不是让渲染层拿到画不出来的数据。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  SCORE_FILE_ERROR,
  createEditorScoreFile,
  createTabScoreFile,
  parseScoreFile,
  serializeScoreFile
} from '../app/composables/scoreFile.ts';
import {
  STANDARD_TUNING,
  countFrets,
  mainTabStaff,
  maxChordFrets,
  tabMeasureCount,
  validateTabScore
} from '../app/composables/tab/tabModel.ts';
import { DEFAULT_TAB_LAYOUT, layoutTabScore } from '../app/composables/render/tabLayout.ts';

const DEMO_URL = new URL('../app/assets/data/hope-flower-guitar.json', import.meta.url);
const DEMO_TEXT = readFileSync(DEMO_URL, 'utf8');

/** 解析演示谱并断言成功，返回 `TabScore`。 */
function demoScore() {
  const parsed = parseScoreFile(DEMO_TEXT);
  assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
  assert.equal(parsed.file.kind, 'tab');
  return parsed.file.tab;
}

describe('命运之花完整编配谱：作为正式谱文件被解析', () => {
  it('走 parseScoreFile 成功，kind = tab，标题是《命运之花》', () => {
    const parsed = parseScoreFile(DEMO_TEXT);
    assert.equal(parsed.ok, true, parsed.ok ? '' : `${parsed.error}: ${parsed.detail}`);
    assert.equal(parsed.file.kind, 'tab');
    assert.equal(parsed.file.format, 'anon-score');
    assert.equal(parsed.file.version, 1);
    assert.match(parsed.file.title, /命运之花/);
    assert.equal(parsed.file.source, 'anon-full-arrangement');
  });

  it('标了「完整编配版」且调弦是标准 EADGBE', () => {
    const score = demoScore();
    assert.match(score.subtitle, /完整编配/);
    assert.match(score.subtitle, /64 小节/);
    assert.deepEqual(mainTabStaff(score).tuning, [...STANDARD_TUNING]);
    assert.equal(mainTabStaff(score).capo, undefined);
  });

  it('规模符合「64 小节完整编配」：64 小节 / 256 个事件 / 866 个品位数字', () => {
    const score = demoScore();
    assert.equal(tabMeasureCount(score), 64);
    assert.equal(countFrets(score), 866);
    const events = mainTabStaff(score).measures.flatMap(measure => measure.events.flat());
    assert.equal(events.length, 256);
    assert.equal(score.totalTicks, 64 * 4 * score.ticksPerQuarter);
  });

  it('每个小节都是 4/4 满小节，事件 offset 落在小节内', () => {
    const score = demoScore();
    for (const measure of mainTabStaff(score).measures) {
      assert.deepEqual(measure.timeSignature, { num: 4, den: 4 });
      assert.equal(measure.lengthTicks, 4 * score.ticksPerQuarter);
      for (const note of measure.events.flat()) {
        assert.ok(note.offset >= 0 && note.offset < measure.lengthTicks, `${note.id} offset 越界`);
        assert.equal(note.onset, measure.index * measure.lengthTicks + note.offset);
      }
    }
  });

  it('含真实和弦（同一 x 上最多 5 根弦）与单音旋律，validateTabScore 全绿', () => {
    const score = demoScore();
    assert.ok(maxChordFrets(score) >= 5, '演示谱应当展示和弦纵向对齐');
    const singles = mainTabStaff(score)
      .measures.flatMap(measure => measure.events.flat())
      .filter(note => note.frets.length === 1);
    assert.ok(singles.length >= 8, '应当有单音声部（每小节低音）');
    assert.deepEqual(validateTabScore(score), { ok: true, errors: [] });
  });

  it('最后一小节以 final 小节线收尾', () => {
    const measures = mainTabStaff(demoScore()).measures;
    assert.equal(measures[measures.length - 1].barlineRight, 'final');
    assert.equal(measures[0].barlineRight, undefined);
  });
});

describe('完整编配谱的渲染几何（不依赖 DOM）', () => {
  it('64 小节按每行 4 小节排成 16 个系统', () => {
    const layout = layoutTabScore(demoScore(), DEFAULT_TAB_LAYOUT);
    assert.equal(DEFAULT_TAB_LAYOUT.measuresPerSystem, 4);
    assert.equal(layout.systems.length, 16);
    assert.equal(layout.systems[0].measures.length, 4);
    assert.equal(layout.systems[15].measures.length, 4);
  });

  it('每个品位数字都落在弦线上、且 x 不越出谱面宽度', () => {
    const layout = layoutTabScore(demoScore(), DEFAULT_TAB_LAYOUT);
    let placed = 0;
    for (const system of layout.systems) {
      assert.equal(system.stringLines.length, 6);
      for (const measure of system.measures) {
        for (const event of measure.events) {
          for (const fret of event.frets) {
            placed += 1;
            // 数字画在自己那根弦线上：y 必须精确等于某条弦线
            assert.ok(system.stringLines.includes(fret.y), `${fret.text} 不在弦线上`);
            assert.equal(fret.baselineY, fret.y + DEFAULT_TAB_LAYOUT.lineGap * 0.38);
            assert.ok(fret.box.x >= 0 && fret.box.x + fret.box.width <= layout.width, `${fret.text} 越界`);
            assert.equal(typeof fret.fret, 'number');
            assert.ok(fret.fret >= 0 && fret.fret <= 24);
          }
        }
      }
    }
    assert.equal(placed, countFrets(demoScore()), '排出来的数字个数应与模型里的品位总数一致');
  });
});

describe('tab kind 的往返与向后兼容', () => {
  it('serialize(parse(x)) 稳定：两次往返字节一致', () => {
    const once = parseScoreFile(DEMO_TEXT);
    assert.equal(once.ok, true);
    const text1 = serializeScoreFile(once.file);
    const twice = parseScoreFile(text1);
    assert.equal(twice.ok, true);
    const text2 = serializeScoreFile(twice.file);
    assert.equal(text1, text2);
  });

  it('createTabScoreFile -> serialize -> parse 后 tab 内容等价', () => {
    const score = demoScore();
    const file = createTabScoreFile(score, { title: '往返测试', savedAt: '2026-01-01T00:00:00.000Z' });
    const parsed = parseScoreFile(serializeScoreFile(file));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.file.kind, 'tab');
    assert.equal(parsed.file.title, '往返测试');
    assert.deepEqual(parsed.file.tab, score);
  });

  it('标题优先级：显式 title > tab.title > anon-score', () => {
    const score = demoScore();
    assert.equal(createTabScoreFile(score, { title: '' }).title, score.title);
    const untitled = { ...score, title: '' };
    assert.equal(createTabScoreFile(untitled, { title: '' }).title, 'anon-score');
  });

  it('旧文件（kind = editor）语义一个字段都没变', () => {
    const legacy = createEditorScoreFile(
      { notes: [{ id: 'n1', midi: 60, duration: 'quarter' }], marks: [], bpm: 96 },
      { title: '旧编辑器谱', savedAt: '2025-01-01T00:00:00.000Z' }
    );
    const parsed = parseScoreFile(serializeScoreFile(legacy));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.file.kind, 'editor');
    assert.equal(parsed.file.editor.bpm, 96);
    assert.equal(parsed.file.editor.notes.length, 1);
  });
});

describe('脏 tab 文件被挡在入口', () => {
  /** 在演示谱文本上做一处破坏，返回解析结果。 */
  function breakDemo(mutate) {
    const raw = JSON.parse(DEMO_TEXT);
    mutate(raw);
    return parseScoreFile(JSON.stringify(raw));
  }

  it('品位 25 越界 -> tab-invalid', () => {
    const result = breakDemo(raw => {
      raw.tab.staves[0].measures[0].events[0][0].frets[0].fret = 25;
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.tabInvalid);
    assert.match(result.detail, /fret out of range \(0\.\.24\): 25/);
  });

  it('note 没有任何 frets -> tab-invalid', () => {
    const result = breakDemo(raw => {
      raw.tab.staves[0].measures[0].events[0][0].frets = [];
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.tabInvalid);
    assert.match(result.detail, /note without frets/);
  });

  it('缺少 tab 字段 -> tab-invalid', () => {
    const result = breakDemo(raw => {
      delete raw.tab;
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.tabInvalid);
  });

  it('弦号 7 越界 -> tab-invalid', () => {
    const result = breakDemo(raw => {
      raw.tab.staves[0].measures[1].events[0][0].frets[0].string = 7;
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.tabInvalid);
  });

  it('kind 不认识（tab2）-> kind-invalid', () => {
    const result = breakDemo(raw => {
      raw.kind = 'tab2';
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, SCORE_FILE_ERROR.kindInvalid);
  });
});
