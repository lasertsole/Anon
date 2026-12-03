/**
 * 音频引擎生命周期的「源码契约」测试。
 *
 * 为什么是静态测试而不是行为测试（诚实说明）：
 *  - `useTonePlayback` / `useTonePreview` 是 Nuxt auto-import 上下文里的 TS 模块
 *    （直接引用 `ref` / `computed` / `onScopeDispose` 等全局），Node 里 import 会
 *    因为缺少这些全局而失败；
 *  - 就算能 import，`Tone.Sampler` / `Tone.PolySynth` 在 Node 里没有 AudioContext，
 *    没法断言「节点真的被释放」。
 *  所以这里断言的是**释放路径确实存在**：源码里有 `onScopeDispose` 挂载、
 *  有引用计数、有对 `sampler` / `synth` / `master` 的 `dispose()` 调用，并且没有
 *  被回退的旧写法（手工维护的 `samplesReady` 赋值、`cancel(0)`）。
 *  真正的听感 / 资源回收只能在 webview 里验收（`/tone-probe`）。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const PLAYBACK_URL = new URL('../app/composables/audio/useTonePlayback.ts', import.meta.url);
const PREVIEW_URL = new URL('../app/composables/audio/useTonePreview.ts', import.meta.url);

/** 读源码（去掉注释，避免注释里的示例文字骗过断言）。 */
function readSource(url) {
  const text = readFileSync(url, 'utf8');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

const playbackSource = readSource(PLAYBACK_URL);
const previewSource = readSource(PREVIEW_URL);

describe('播放引擎释放路径', () => {
  it('useTonePlayback 在 scope 销毁时 dispose 乐器图', () => {
    assert.match(playbackSource, /onScopeDispose\(/, '必须用 onScopeDispose 挂生命周期');
    assert.match(playbackSource, /function disposeEngine\(/, '必须有显式 disposeEngine');
    assert.match(playbackSource, /retainEngine\(\);/, 'useTonePlayback() 必须把 scope 挂上去');
    // 三组常驻节点都要释放
    assert.match(playbackSource, /current\.sampler\.dispose\(\)/);
    assert.match(playbackSource, /current\.synth\.dispose\(\)/);
    assert.match(playbackSource, /current\.master\.dispose\(\)/);
    // 释放后必须能重建（缓存清空），否则下次播放会拿到已销毁的节点
    assert.match(playbackSource, /enginePromise = null;/);
    assert.match(playbackSource, /engineGeneration \+= 1;/);
  });

  it('useTonePreview 在 scope 销毁时 dispose 合成器', () => {
    assert.match(previewSource, /onScopeDispose\(/);
    assert.match(previewSource, /function disposePreviewSynth\(/);
    assert.match(previewSource, /retainSynth\(\);/);
    assert.match(previewSource, /current\.dispose\(\)/);
    assert.match(previewSource, /synthPromise = null;/);
  });

  it('dispose 是引用计数的（多个组件共享单例时不会互相掐断）', () => {
    assert.match(playbackSource, /engineUsers = Math\.max\(0, engineUsers - 1\)/);
    assert.match(playbackSource, /if \(engineUsers === 0\) disposeEngine\(\)/);
    assert.match(previewSource, /previewUsers = Math\.max\(0, previewUsers - 1\)/);
    assert.match(previewSource, /if \(previewUsers === 0\) disposePreviewSynth\(\)/);
  });
});

describe('samplesReady 单一真相源', () => {
  it('samplesReady 由 Sampler.loaded 派生，不再有第二份可写状态', () => {
    assert.match(playbackSource, /const samplesReady = computed\(/, 'samplesReady 必须是派生值');
    assert.match(playbackSource, /function samplerLoadedNow\(\)/);
    // 触发路径与 UI 都读同一个函数
    const uses = playbackSource.match(/samplerLoadedNow\(\)/g) ?? [];
    assert.ok(uses.length >= 3, `触发 / 诊断 / samplesReady 都应走 samplerLoadedNow()，实际 ${uses.length} 处`);
    assert.doesNotMatch(playbackSource, /samplesReady\.value\s*=/, 'samplesReady 不应该被直接赋值');
    // `sampler.loaded` 只允许出现在 samplerLoadedNow() 里（其余地方都走那个函数）
    const rawReads = playbackSource.match(/\.sampler\.loaded/g) ?? [];
    assert.equal(rawReads.length, 1, `sampler.loaded 只该在 samplerLoadedNow() 里读一次，实际 ${rawReads.length} 次`);
  });
});

describe('transport 复位语义', () => {
  it('不再依赖 cancel(0) 的「0 在过去」隐含行为', () => {
    assert.doesNotMatch(playbackSource, /cancel\(0\)/, 'useTonePlayback 里不应再有 cancel(0)');
    assert.doesNotMatch(previewSource, /cancel\(0\)/, 'useTonePreview 里不应再有 cancel(0)');
    assert.match(playbackSource, /transport\.cancel\(\)/);
    assert.match(previewSource, /transport\.cancel\(\)/);
  });
});
