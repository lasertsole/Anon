/**
 * 采样音源（P2）：Salamander Grand Piano 的 22 个采样点。
 *
 * 能测什么 / 不能测什么（诚实说明）：
 *  - 能测：采样表覆盖全曲音域、最近采样点与变速公式、**磁盘上确实是真实的 mp3**
 *    （文件头 ID3/MPEG 同步字 + 体积），以及合成器在采样未就绪时会退回振荡器。
 *  - 不能测：真实波形「非静音 / 无爆音」——Node 里没有 Web Audio 的 decodeAudioData，
 *    本环境也没有可用的无头浏览器录音。听感验收只能由人在浏览器里做。
 */
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import { PIANO_SAMPLES, nearestSample, samplePlaybackRate } from '../app/composables/audio/pianoSamples.ts';

describe('采样表', () => {
  it('22 个采样点，按音高升序，覆盖 A0(21)–C6(84)', () => {
    assert.equal(PIANO_SAMPLES.length, 22);
    assert.equal(PIANO_SAMPLES[0].midi, 21);
    assert.equal(PIANO_SAMPLES[PIANO_SAMPLES.length - 1].midi, 84);
    for (let index = 1; index < PIANO_SAMPLES.length; index += 1) {
      assert.ok(PIANO_SAMPLES[index].midi > PIANO_SAMPLES[index - 1].midi, '采样点必须升序');
      assert.equal(PIANO_SAMPLES[index].midi - PIANO_SAMPLES[index - 1].midi, 3, '每 3 个半音一个采样');
    }
  });

  it('URL 都在 /samples/piano/ 下且不重复', () => {
    const urls = new Set();
    for (const point of PIANO_SAMPLES) {
      assert.match(point.url, /^\/samples\/piano\/[A-G]s?\d\.mp3$/);
      assert.ok(!urls.has(point.url), `重复的 URL ${point.url}`);
      urls.add(point.url);
    }
  });

  it('最近采样点：本曲 F1(29) 用 F#1(30)，F6(89) 用 C6(84)', () => {
    assert.equal(nearestSample(29).midi, 30);
    assert.equal(nearestSample(60).midi, 60);
    assert.equal(nearestSample(89).midi, 84);
    // 恰好中间时取更近的（等距取第一个）
    assert.ok([57, 60].includes(nearestSample(58).midi));
  });

  it('变速公式：同音不变速，高八度 2 倍，低八度 0.5 倍', () => {
    assert.equal(samplePlaybackRate(60, 60), 1);
    assert.ok(Math.abs(samplePlaybackRate(72, 60) - 2) < 1e-12);
    assert.ok(Math.abs(samplePlaybackRate(48, 60) - 0.5) < 1e-12);
    // 极端情况：F1 用 F#1 采样（低 1 个半音）
    assert.ok(samplePlaybackRate(29, 30) < 1 && samplePlaybackRate(29, 30) > 0.9);
  });
});

describe('采样文件（磁盘上的真实音频）', () => {
  it('22 个 mp3 都存在、都不是占位空文件，且是合法的 mp3 头', () => {
    let total = 0;
    for (const point of PIANO_SAMPLES) {
      const path = new URL(`../public${point.url}`, import.meta.url);
      const size = statSync(path).size;
      assert.ok(size > 10_000, `${point.url} 只有 ${size} 字节，像是占位文件`);
      total += size;
      const head = readFileSync(path).subarray(0, 3);
      const isId3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33; // "ID3"
      const isMpegSync = head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
      assert.ok(isId3 || isMpegSync, `${point.url} 不是 mp3（头 ${head.toString('hex')}）`);
    }
    assert.ok(total > 1_000_000, `采样总大小只有 ${total} 字节`);
  });
});
