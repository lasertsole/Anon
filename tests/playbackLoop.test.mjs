/**
 * 播放模式（单次 / 循环）的装配契约（源码级）。
 *
 * 真正的音频回卷由 Tone.Transport 原生 loop 负责，Node 环境没有 AudioContext，
 * 这里锁住容易回退的接线：两处下拉、两处引擎都接同一持久化 key、
 * loop 区间固定整曲、单次路径仍然自然结束。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

const PLAYBACK = read('../app/composables/audio/useTonePlayback.ts');
const PREVIEW = read('../app/composables/audio/useTonePreview.ts');
const PLAYER_BAR = read('../app/components/dom/PlayerBar.vue');
const SCORE_PAGE = read('../app/pages/score.vue');

describe('两套播放引擎的循环模式', () => {
  for (const [name, source] of [
    ['useTonePlayback', PLAYBACK],
    ['useTonePreview', PREVIEW]
  ]) {
    it(`${name}：模式持久化 + Transport 原生整曲循环`, () => {
      assert.match(source, /anon:playbackLoop/);
      assert.match(source, /export function setLoopMode/);
      assert.match(source, /transport\.loop = loop/);
      assert.match(source, /transport\.loopStart = 0/);
      assert.match(source, /transport\.loopEnd = Math\.max\(0\.1, /);
      assert.match(source, /!current\.loop && elapsed >=/);
    });
  }

  it('停止时清掉全局 Transport 的循环设置，且不用可选链做赋值目标', () => {
    assert.match(PLAYBACK, /transport\.loop = false/);
    assert.match(PREVIEW, /transport\.loop = false/);
    assert.doesNotMatch(PLAYBACK, /\?\.transport\.loop\s*=/);
    assert.doesNotMatch(PREVIEW, /\?\.transport\.loop\s*=/);
  });
});

describe('两处播放按钮右侧的下拉', () => {
  it('PlayerBar 与 /score 都有单次 / 循环 select，播放中禁用', () => {
    for (const [name, source, testId] of [
      ['PlayerBar', PLAYER_BAR, 'player-loop-mode'],
      ['score.vue', SCORE_PAGE, 'score-loop-mode']
    ]) {
      assert.match(source, new RegExp(`data-test="${testId}"`), name);
      assert.match(source, /:disabled="isPlaying"/, name);
      assert.match(source, /t\('player\.loopOnce'\)/, name);
      assert.match(source, /t\('player\.loopLoop'\)/, name);
    }
  });

  it('四语都有播放模式文案', () => {
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`../app/i18n/locales/${code}.json`));
      for (const key of ['loopMode', 'loopOnce', 'loopLoop']) {
        assert.ok(typeof dict.player?.[key] === 'string' && dict.player[key].length > 0, `${code} player.${key} 缺失`);
      }
    }
  });
});

describe('PlayerBar 折叠状态', () => {
  it('有折叠开关、圆形播放钮和独立的展开把手', () => {
    assert.match(PLAYER_BAR, /anon:playerCollapsed/);
    assert.match(PLAYER_BAR, /player-bar--collapsed/);
    assert.match(PLAYER_BAR, /data-test="player-collapse"/);
    assert.match(PLAYER_BAR, /data-test="player-mini-toggle"/);
    assert.match(PLAYER_BAR, /data-test="player-expand"/);
    assert.match(PLAYER_BAR, /@click\.stop="setCollapsed\(false\)"/);
    // 圆钮仍走同一播放入口，不另起一套播放逻辑。
    assert.match(PLAYER_BAR, /data-test="player-mini-toggle"[\s\S]*?@click="toggle"/);
  });

  it('四语都有折叠 / 展开文案', () => {
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`../app/i18n/locales/${code}.json`));
      for (const key of ['collapse', 'expand']) {
        assert.ok(typeof dict.player?.[key] === 'string' && dict.player[key].length > 0, `${code} player.${key} 缺失`);
      }
    }
  });
});
