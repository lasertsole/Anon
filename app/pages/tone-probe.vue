<template>
    <div class="probe">
        <header class="probe__head">
            <h1 class="probe__title">Tone.js / AudioWorklet availability probe</h1>
            <button class="probe__btn" data-test="probe-run" @click="run">Re-run</button>
            <span class="probe__hint">{{ status }}</span>
        </header>

        <p class="probe__note">
            P1 exit criterion: record which Tone worklet effects cannot run inside the Tauri webview (for P5).
            Open this page once in the target webview (Windows: WebView2 / Linux: WebKitGTK / macOS: WKWebView)
            and copy the JSON back into the report. The probe only constructs, connects and triggers; it does
            not judge audio quality. Optional modes: <code>?full=1</code> = real-time full 210-bar playback
            (~234 s), <code>?fast=1</code> = 20x time-compressed coverage (debug only; headless Chromium may
            stall under that synthetic density).
        </p>

        <table v-if="report?.items.length" class="probe__table">
            <thead>
                <tr><th>Check</th><th>Result</th><th>Time</th><th>Detail</th></tr>
            </thead>
            <tbody>
                <tr v-for="item in report.items" :key="item.name">
                    <td>{{ item.name }}</td>
                    <td :class="item.ok ? 'probe__ok' : 'probe__bad'">{{ item.ok ? 'OK' : 'FAIL' }}</td>
                    <td>{{ item.ms }} ms</td>
                    <td>{{ item.detail }}</td>
                </tr>
            </tbody>
        </table>

        <pre id="probe-json" class="probe__json">{{ json }}</pre>
    </div>
</template>

<script lang="ts" setup>
/**
 * `/tone-probe`：Tone.js 与 AudioWorklet 的可用性探针（P1 探路，不修）。
 *
 * 结果同时写进 `window.__ANON_TONE_PROBE__`，方便无头浏览器 / 自动化取值；
 * 页面上的 `<pre id="probe-json">` 是给人眼看的同一份 JSON。
 */
import { runToneProbe, type ToneProbeReport } from '@/composables/audio/toneProbe';

const report = ref<ToneProbeReport | null>(null);
const json = ref('running...');
const status = ref('running');

async function run(): Promise<void> {
    status.value = 'running';
    json.value = 'running...';
    try {
        const result = await runToneProbe();
        report.value = result;
        json.value = JSON.stringify(result, null, 2);
        status.value = result.errors.length ? `done (${result.errors.length} async error)` : 'done';
        (window as unknown as { __ANON_TONE_PROBE__?: ToneProbeReport }).__ANON_TONE_PROBE__ = result;
        // 控制台也留一份（MiniBrowser 用 --enable-write-console-messages-to-stdout 取 JSON）
        console.log('[tone-probe-json]', JSON.stringify(result));
        // 可选：`/tone-probe?post=http://127.0.0.1:8899/report` 把结果 POST 出去，
        // 供没有 DevTools 的 webview（WebKitGTK MiniBrowser）自动化收集。生产路径不带参数，不发请求。
        const postTo = new URLSearchParams(window.location.search).get('post');
        if (postTo) {
            void fetch(postTo, {
                method: 'POST',
                headers: { 'content-type': 'text/plain' },
                body: JSON.stringify(result),
            }).catch(() => {
                // 收集端不在线就忽略，不影响页面显示
            });
        }
    } catch (error) {
        status.value = 'failed';
        json.value = `probe failed: ${error instanceof Error ? error.message : String(error)}`;
    }
}

onMounted(() => {
    void run();
});
</script>

<style lang="scss" scoped>
.probe {
    padding: 1.5rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    color: #212529;
    overflow: auto;

    &__head {
        display: flex;
        align-items: center;
        gap: 0.75rem;
    }

    &__title {
        font-size: 1.05rem;
        margin: 0;
    }

    &__btn {
        padding: 0.2rem 0.6rem;
        border: 1px solid #bbb;
        border-radius: 0.35rem;
        background: #fff;
        cursor: pointer;
    }

    &__hint {
        font-size: 0.8rem;
        color: #555;
    }

    &__note {
        max-width: 60rem;
        font-size: 0.8rem;
        line-height: 1.6;
        color: #495057;
    }

    &__table {
        border-collapse: collapse;
        margin: 0.75rem 0 1.25rem;
        font-size: 0.78rem;

        th,
        td {
            border: 1px solid #dee2e6;
            padding: 0.25rem 0.55rem;
            text-align: left;
            vertical-align: top;
        }

        th {
            background: #f1f3f5;
        }
    }

    &__ok {
        color: #2b8a3e;
        font-weight: 600;
    }

    &__bad {
        color: #c92a2a;
        font-weight: 600;
    }

    &__json {
        max-height: 42rem;
        overflow: auto;
        padding: 0.75rem;
        background: #f8f9fa;
        border: 1px solid #dee2e6;
        border-radius: 0.4rem;
        font-size: 0.72rem;
        line-height: 1.45;
    }
}
</style>
