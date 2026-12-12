/**
 * MIDI 导入/导出 UI 装配契约（源码级）。
 *
 * exporter 本身的字节正确性由 midiRoundTrip.test.mjs 守门；这里锁住「用户真的能点到」：
 * /score 有导入+导出按钮与隐藏 file input，edition 文件栏有导出按钮，二进制下载工具存在，
 * 四语都有对应文案。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const PAGE = read('../app/pages/score.vue');
const FILE_BAR = read('../app/components/dom/ScoreFileBar.vue');
const DOWNLOAD = read('../app/composables/downloadFile.ts');

describe('MIDI 导入导出 UI', () => {
  it('/score 有导出 / 导入按钮与隐藏 MIDI file input', () => {
    assert.match(PAGE, /data-test="score-export-midi"/, '缺导出按钮');
    assert.match(PAGE, /data-test="score-import-midi"/, '缺导入按钮');
    assert.match(PAGE, /data-test="score-midi-input"/, '缺隐藏 file input');
    assert.match(PAGE, /accept="\.mid,\.midi,audio\/midi"/, 'file input 未限定 MIDI 类型');
    assert.match(PAGE, /exportMidi\(score\.value/, '导出按钮未接 exportMidi');
    assert.match(PAGE, /importMidi\(bytes/, '导入按钮未接 importMidi');
  });

  it('导入复用 applyScore 链路，并停在钢琴视图', () => {
    assert.match(PAGE, /applyScore\(imported, null\)/, '导入后未走 applyScore');
    assert.match(PAGE, /viewMode\.value = 'piano'/, '导入后未切回钢琴视图');
  });

  it('edition 文件栏有导出 MIDI 按钮，走 documentToScore 保真导出', () => {
    assert.match(FILE_BAR, /data-test="score-file-export-midi"/, 'edition 缺导出按钮');
    assert.match(FILE_BAR, /documentToScore\(scoreDocument\.value\)/, '未从编辑器文档导出');
    assert.match(FILE_BAR, /exportMidi\(score/, '未调用 exportMidi');
  });

  it('二进制下载工具存在且用 Blob + download', () => {
    assert.match(DOWNLOAD, /export function downloadBinaryFile/);
    assert.match(DOWNLOAD, /new Blob\(\[buffer\]/);
    assert.match(DOWNLOAD, /anchor\.download = fileName/);
  });

  it('四语都有 MIDI 导入导出文案', () => {
    for (const lang of ['zh', 'en', 'ja', 'ko']) {
      const json = JSON.parse(read(`../app/i18n/locales/${lang}.json`));
      for (const key of [
        'importMidi',
        'exportMidi',
        'exportMidiHint',
        'importMidiSuccess',
        'importMidiFailed',
        'exportMidiSuccess',
        'exportMidiFailed'
      ]) {
        assert.ok(json.scorePage[key], `${lang}.scorePage.${key} 缺失`);
      }
    }
  });
});
