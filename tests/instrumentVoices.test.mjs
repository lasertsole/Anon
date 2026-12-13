/**
 * 系统契约：吉他 / 贝斯 / 鼓三条预览链路都接到采样音色，人声接到合成近似音色。
 *
 * 以源码文本断言（不启 Vue / Tone），防止「采样文件在仓库里但没人用」的漂移。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

function source(path) {
  return readFileSync(new URL(path, import.meta.url), 'utf8');
}

describe('真实乐器采样接线', () => {
  it('useTonePreview 暴露 guitar 声部并用本地采样表', () => {
    const code = source('../app/composables/audio/useTonePreview.ts');
    assert.match(code, /PreviewVoiceName = 'synth' \| 'guitar' \| 'bass' \| 'drum' \| 'vocal'/);
    assert.match(code, /function ensureGuitar\(\)/);
    assert.match(code, /instrumentSamplerUrls\(GUITAR_SAMPLE_FILES\)/);
    assert.match(code, /instrumentSamplerUrls\(BASS_SAMPLE_FILES\)/);
    assert.match(code, /createSampledVoice\(/);
  });

  it('编辑器吉他视图选 guitar 声部，总谱吉他 / 人声各选对应音色', () => {
    const editor = source('../app/pages/index.vue');
    const band = source('../app/pages/band.vue');
    const code = source('../app/composables/audio/useTonePreview.ts');
    assert.match(editor, /tabToPreviewEvents\(tabScore\.value\).*'guitar'/);
    assert.match(band, /event\.partId === 'guitar'\s*\? 'guitar'/);
    assert.match(band, /event\.partId === 'vocal'\s*\? 'vocal'/);
    assert.match(code, /function makeVocalVoice\(Tone: ToneModule\): PreviewVoice/);
    assert.match(code, /if \(name === 'vocal'\) return ensureVocal\(\)/);
  });

  it('鼓组用 Tone.Players 加载本地采样，合成器仅作兜底', () => {
    const code = source('../app/composables/audio/drumVoices.ts');
    assert.match(code, /new Tone\.Players\(drumPlayerUrls\(\)/);
    assert.match(code, /baseUrl: DRUM_BASE_URL/);
    assert.match(code, /drumNameOfMidi\(midi\)/);
    assert.match(code, /sampled: false/);
  });
});
