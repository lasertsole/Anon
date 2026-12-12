/**
 * 吉他 / 贝斯 / 鼓的本地采样表与磁盘文件。
 *
 * 与 `toneSamples.test.mjs`（钢琴）同规格：Node 里只能断言采样表正确、
 * 磁盘上确实是 mp3；真实听感要在 webview 里验收。
 */
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  BASS_BASE_URL,
  BASS_SAMPLE_FILES,
  DRUM_BASE_URL,
  DRUM_SAMPLE_FILES,
  GUITAR_BASE_URL,
  GUITAR_SAMPLE_FILES,
  drumPlayerUrls,
  instrumentSamplerUrls,
  toneNoteOf
} from '../app/composables/audio/instrumentSamples.ts';

function assertMp3(baseUrl, file) {
  const path = new URL(`../public${baseUrl}${file}`, import.meta.url);
  const size = statSync(path).size;
  assert.ok(size > 5_000, `${baseUrl}${file} 只有 ${size} 字节，像是占位文件`);
  const head = readFileSync(path).subarray(0, 3);
  const isId3 = head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33;
  const isMpegSync = head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
  assert.ok(isId3 || isMpegSync, `${file} 不是 mp3（头 ${head.toString('hex')}）`);
}

describe('采样集文件名 -> Tone 音名', () => {
  it('s 是升号，Tone 认 #', () => {
    assert.equal(toneNoteOf('As2.mp3'), 'A#2');
    assert.equal(toneNoteOf('Cs5.mp3'), 'C#5');
    assert.equal(toneNoteOf('Fs4.mp3'), 'F#4');
    assert.equal(toneNoteOf('G3.mp3'), 'G3');
  });

  it('吉他 37 点 / 贝斯 17 点，音名不重复且都是 Tone 写法', () => {
    for (const [base, files] of [
      [GUITAR_BASE_URL, GUITAR_SAMPLE_FILES],
      [BASS_BASE_URL, BASS_SAMPLE_FILES]
    ]) {
      assert.equal(base, base.startsWith('/samples/guitar/') ? '/samples/guitar/' : '/samples/bass/');
      const urls = instrumentSamplerUrls(files);
      assert.equal(Object.keys(urls).length, files.length, '音名不能重复');
      for (const [note, file] of Object.entries(urls)) {
        assert.match(note, /^[A-G]#?\d$/, `音名不是 Tone 写法：${note}`);
        assert.match(file, /^[A-G]s?\d\.mp3$/, `文件名不合法：${file}`);
        assertMp3(base, file);
      }
    }
    assert.equal(GUITAR_SAMPLE_FILES.length, 37);
    assert.equal(BASS_SAMPLE_FILES.length, 17);
  });

  it('鼓采样覆盖 8 件鼓，包含 ride / crash', () => {
    const urls = drumPlayerUrls();
    assert.deepEqual(Object.keys(urls).sort(), Object.keys(DRUM_SAMPLE_FILES).sort());
    assert.equal(Object.keys(urls).length, 8);
    assert.equal(urls.floor, 'tom3.mp3');
    assert.ok(urls.ride.endsWith('.mp3'));
    assert.ok(urls.crash.endsWith('.mp3'));
    for (const file of Object.values(urls)) assertMp3(DRUM_BASE_URL, file);
    assert.equal(DRUM_BASE_URL, '/samples/drums/');
  });
});
