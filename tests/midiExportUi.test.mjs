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

  it('音频转谱入口存在，且复用的是同一条 importMidi 链路', () => {
    assert.match(PAGE, /data-test="score-transcribe-audio"/, '缺音频转谱按钮');
    assert.match(PAGE, /data-test="score-audio-input"/, '缺音频 file input');
    assert.match(PAGE, /:accept="AUDIO_FILE_ACCEPT"/, '音频 file input 未用统一 accept');
    assert.match(PAGE, /transcribeAudioToMidi\(file/, '未调用音频转谱客户端');
    assert.doesNotMatch(PAGE, /importMidi\([^)]*transcribe/, '转谱结果不该绕过 importMidi');
  });

  it('四语都有音频转谱文案', () => {
    for (const lang of ['zh', 'en', 'ja', 'ko']) {
      const json = JSON.parse(read(`../app/i18n/locales/${lang}.json`));
      for (const key of [
        'transcribeAudio',
        'transcribing',
        'transcribeHint',
        'transcribeSuccess',
        'transcribeEmpty',
        'transcribeOffline',
        'transcribeBusy',
        'transcribeRejected',
        'transcribeFailed',
        'engine',
        'engineReady',
        'engineStarting',
        'engineStopped',
        'engineError',
        'engineTokenRequired',
        'engineNoUv',
        'engineStart',
        'engineStop',
        'engineDownload',
        'engineTokenPlaceholder',
        'engineTokenSave'
      ]) {
        assert.ok(json.scorePage[key], `${lang}.scorePage.${key} 缺失`);
      }
    }
  });

  it('乐谱页挂着转谱引擎面板，转谱前会先确保引擎就绪', () => {
    const PANEL = read('../app/components/dom/TranscribeEnginePanel.vue');
    assert.match(PAGE, /<DomTranscribeEnginePanel\s*\/>/, '/score 没挂引擎面板');
    assert.match(PAGE, /ensureEngineReady\(\)/, '转谱前没先确保引擎就绪');
    assert.match(PANEL, /data-test="score-engine-chip"/, '面板缺状态胶囊');
    assert.match(PANEL, /data-test="score-engine-download"/, '面板缺下载按钮');
    assert.match(PANEL, /data-test="score-engine-token"/, '面板缺 token 输入');
    assert.match(PANEL, /data-test="score-engine-endpoint"/, '面板缺镜像地址输入');
  });

  it('乐谱页挂着分轨面板，分轨产物能直接转谱', () => {
    const STEMS = read('../app/components/dom/StemsPanel.vue');
    assert.match(PAGE, /<DomStemsPanel/, '/score 没挂分轨面板');
    assert.match(PAGE, /@transcribe="onStemTranscribe"/, '分轨结果没接转谱');
    assert.match(PAGE, /async function onStemTranscribe/, '缺少 stem -> 转谱的实现');
    assert.match(STEMS, /data-test="score-stems-chip"/, '面板缺状态胶囊');
    assert.match(STEMS, /data-test="score-stems-pick"/, '面板缺选择音频按钮');
    assert.match(STEMS, /score-stems-transcribe-/, '每轨缺转谱按钮');
    assert.match(STEMS, /data-test="score-stems-download"/, '面板缺下载权重按钮');
    assert.match(STEMS, /data-test="score-stems-download-progress"/, '面板缺下载进度条');
    assert.match(STEMS, /scorePage\.modelDir/, '面板没显示权重目录');
    for (const key of [
      'stems',
      'stemsPick',
      'stemsRunning',
      'stemsDone',
      'stemsTranscribe',
      'stemsNoUvx',
      'stemsDownload',
      'stemsDownloading',
      'stemsPhaseDownload',
      'stemsPhaseSeparate',
      'stemsWeightsReady',
      'stemsWeightsMissing',
      'modelDir'
    ]) {
      for (const lang of ['zh', 'en', 'ja', 'ko']) {
        const json = JSON.parse(read(`../app/i18n/locales/${lang}.json`));
        assert.ok(json.scorePage[key], `${lang}.scorePage.${key} 缺失`);
      }
    }
  });
});
