/**
 * 编辑器「四乐器档位」的装配契约（源码级）。
 *
 * 模型 / 适配器的纯逻辑由 drumPlayback.test.mjs 覆盖；这里锁住最容易漏掉的
 * 几处接线：鼓视图的点击事件有没有回灌、播放条有没有拿到鼓/贝斯音色、
 * 文件面板能不能保存与恢复 drum 文件、谱文件库能不能打开两种示范谱。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

const INDEX = read('../app/pages/index.vue');
const FILE_BAR = read('../app/components/dom/ScoreFileBar.vue');
const LIBRARY = read('../app/pages/scores.vue');
const DRUM_EDITOR = read('../app/components/dom/EditorDrumScore.vue');

describe('编辑器页的四乐器接线', () => {
  it('鼓格子点击回灌 drumScore，播放条按视图切换音色', () => {
    assert.match(INDEX, /@toggle="onDrumToggle"/);
    assert.match(INDEX, /toggleDrumHit\(drumScore\.value, payload\)/);
    assert.match(INDEX, /setTabPreviewEvents\([\s\S]*?'drum'\)/);
    assert.match(INDEX, /setTabPreviewEvents\(timeline\.events, 'bass'\)/);
    assert.match(INDEX, /setTabPreviewEvents\(null\)/);
  });

  it('谱文件面板能接鼓文件，query 载入覆盖 tab / drum / bass', () => {
    assert.match(INDEX, /@drum-file="onDrumFile"/);
    assert.match(INDEX, /route\.query\.drum/);
    assert.match(INDEX, /route\.query\.bass/);
    assert.match(FILE_BAR, /createDrumScoreFile/);
    assert.match(FILE_BAR, /emit\('drumFile'/);
  });

  it('谱文件库有四个乐器 Tab，鼓 / 贝斯示范谱分别回对应视图', () => {
    assert.match(LIBRARY, /'scorePage\.libraryTabDrum'/);
    assert.match(LIBRARY, /'scorePage\.libraryTabBass'/);
    assert.match(LIBRARY, /query: \{ drum: entry\.path \}/);
    assert.match(LIBRARY, /query: \{ bass: entry\.path \}/);
  });
});

describe('鼓编辑器：五线谱打击谱（默认）+ 步进网格（可选）', () => {
  it('默认视图是谱面，复用 BandScorePage + buildBandScore 的 percussion 排版', () => {
    assert.match(DRUM_EDITOR, /viewMode = ref<'staff' \| 'grid'>\('staff'\)/, '默认必须是五线谱视图');
    assert.match(DRUM_EDITOR, /<SvgBandScorePage/, '未复用打击谱渲染');
    assert.match(DRUM_EDITOR, /buildBandScore\(\{[\s\S]*?drum: props\.score/, '鼓谱未包成 BandScore');
    assert.match(DRUM_EDITOR, /data-test="drum-staff-view"/);
  });

  it('有谱面 / 步进切换按钮，网格保留为可选视图', () => {
    assert.match(DRUM_EDITOR, /data-test="drum-view-staff"/);
    assert.match(DRUM_EDITOR, /data-test="drum-view-grid"/);
    assert.match(DRUM_EDITOR, /data-test="drum-grid-view"/, '步进网格被删掉了');
    assert.match(DRUM_EDITOR, /data-test="`drum-cell-/);
  });

  it('谱面录入条按当前鼓件点击放 / 撤鼓击，仍走 toggle 回灌', () => {
    assert.match(DRUM_EDITOR, /activeDrum = ref<DrumKind>/, '缺当前鼓件选择');
    assert.match(DRUM_EDITOR, /data-test="drum-staff-entry"/);
    assert.match(DRUM_EDITOR, /data-test="`drum-entry-/);
    assert.match(DRUM_EDITOR, /onCell\(measure, activeDrum, step\)/, '录入条未用当前鼓件');
    assert.match(DRUM_EDITOR, /emit\('toggle', \{ measureIndex: measure\.index, drum, offset/);
  });
});

describe('四语言包', () => {
  it('四语都有鼓件名、视图名、库 Tab 与内置示范简介', () => {
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`../app/i18n/locales/${code}.json`));
      const keys = [
        'tab.bassView',
        'tab.drumView',
        'drum.kick',
        'drum.snare',
        'drum.hihat',
        'drum.tom1',
        'drum.tom2',
        'drum.floor',
        'drum.ride',
        'drum.crash',
        'drum.hits',
        'drum.hint',
        'drum.viewMode',
        'drum.viewStaff',
        'drum.viewGrid',
        'drum.selectDrum',
        'scorePage.libraryTabBass',
        'scorePage.libraryTabDrum',
        'scorePage.libraryBassDemoSummary',
        'scorePage.libraryDrumDemoSummary',
        'scorePage.fileKindDrum'
      ];
      for (const key of keys) {
        const value = key.split('.').reduce((node, part) => node?.[part], dict);
        assert.ok(typeof value === 'string' && value.length > 0, `${code} 缺少 ${key}`);
      }
    }
  });
});
