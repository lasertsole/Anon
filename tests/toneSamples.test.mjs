/**
 * 采样表（P1 起：Tone `Sampler` 的输入）。取代旧的 tests/pianoSamples.test.mjs。
 *
 * 能测什么 / 不能测什么（诚实说明）：
 *  - 能测：采样表覆盖全曲音域、音名与 MIDI 对应、`Sampler.urls` 的映射、
 *    **磁盘上确实是真实的 mp3**（文件头 ID3/MPEG 同步字 + 体积）、变调跨度。
 *  - 不能测：Tone 在真实音频上下文里解码出来的波形「非静音 / 无爆音」——
 *    Node 里没有 Web Audio 的 decodeAudioData，听感验收只能在浏览器 / webview 里做
 *    （探针页见 `app/pages/tone-probe.vue`）。
 *
 * 旧版 `pianoSamples.ts` 自己实现「最近采样点 + playbackRate」。这部分现在由
 * Tone `Sampler` 内部完成，所以本测试改为断言「喂给 Tone 的采样表」是否正确，
 * 并用 `sampleRange()` 校验变调跨度（Tone 每个半音 = 2^(1/12)）。
 */
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  SALAMANDER_BASE_URL,
  SALAMANDER_SAMPLES,
  sampleRange,
  samplerUrls,
} from '../app/composables/audio/salamanderSamples.ts';

/** 本曲音域：F1(29) – F6(89)。 */
const SCORE_RANGE = { min: 29, max: 89 };

describe('采样表', () => {
  it('22 个采样点，按音高升序，覆盖 A0(21)–C6(84)', () => {
    assert.equal(SALAMANDER_SAMPLES.length, 22);
    assert.equal(SALAMANDER_SAMPLES[0].midi, 21);
    assert.equal(SALAMANDER_SAMPLES[SALAMANDER_SAMPLES.length - 1].midi, 84);
    for (let index = 1; index < SALAMANDER_SAMPLES.length; index += 1) {
      assert.ok(SALAMANDER_SAMPLES[index].midi > SALAMANDER_SAMPLES[index - 1].midi, '采样点必须升序');
      assert.equal(SALAMANDER_SAMPLES[index].midi - SALAMANDER_SAMPLES[index - 1].midi, 3, '每 3 个半音一个采样');
    }
  });

  it('音名与 MIDI 对应（Tone 用音名索引采样）', () => {
    const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    for (const sample of SALAMANDER_SAMPLES) {
      const octave = Number(sample.note.match(/(\d+)$/)?.[1]);
      const name = sample.note.replace(/\d+$/, '');
      const index = NAMES.indexOf(name);
      assert.ok(index >= 0, `不认识的音名 ${sample.note}`);
      // MIDI 60 = C4
      assert.equal((octave + 1) * 12 + index, sample.midi, `${sample.note} 与 MIDI ${sample.midi} 不符`);
    }
  });

  it('采样集覆盖本曲音域，最大变调不超过 6 个半音', () => {
    const range = sampleRange();
    assert.equal(range.min, 21);
    assert.equal(range.max, 84);
    assert.ok(range.min <= SCORE_RANGE.min, '最低音超出采样集');
    // 最高音 F6(89) 用 C6(84) 变调上去：+5 个半音，Tone 的变速范围可以接受
    assert.ok(SCORE_RANGE.max - range.max <= 6, `最高音要变调 ${SCORE_RANGE.max - range.max} 个半音，太多`);
    assert.ok(range.max - SCORE_RANGE.min >= 0);
  });

  it('samplerUrls: 音名 -> 文件名，全部在 /samples/piano/ 下且不重复', () => {
    const urls = samplerUrls();
    assert.equal(Object.keys(urls).length, SALAMANDER_SAMPLES.length);
    const seen = new Set();
    for (const [note, file] of Object.entries(urls)) {
      assert.match(file, /^[A-G]s?\d\.mp3$/, `文件名不合法：${file}`);
      assert.ok(!seen.has(file), `重复的文件 ${file}`);
      seen.add(file);
      assert.ok(`${SALAMANDER_BASE_URL}${file}`.startsWith('/samples/piano/'));
      // 音名必须是 Tone 认的升号写法（`D#1`），不能用采样集的 `Ds1`
      assert.match(note, /^[A-G](#)?\d$/, `音名不是 Tone 写法：${note}`);
    }
    assert.equal(SALAMANDER_BASE_URL, '/samples/piano/');
  });
});

describe('采样文件（磁盘上的真实音频）', () => {
  it('22 个 mp3 都存在、都不是占位空文件，且是合法的 mp3 头', () => {
    let total = 0;
    for (const sample of SALAMANDER_SAMPLES) {
      const path = new URL(`../public${SALAMANDER_BASE_URL}${sample.file}`, import.meta.url);
      const size = statSync(path).size;
      assert.ok(size > 10_000, `${sample.file} 只有 ${size} 字节，像是占位文件`);
      total += size;
      const head = readFileSync(path).subarray(0, 3);
      const isId3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33; // "ID3"
      const isMpegSync = head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
      assert.ok(isId3 || isMpegSync, `${sample.file} 不是 mp3（头 ${head.toString('hex')}）`);
    }
    assert.ok(total > 1_000_000, `采样总大小只有 ${total} 字节`);
  });
});
