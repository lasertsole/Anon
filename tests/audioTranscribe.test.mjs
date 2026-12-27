/**
 * 音频转谱链路（音频 -> 本机 MuScriptor -> MIDI 字节 -> importMidi）的守门用例。
 *
 * 这里只测 `audioTranscribe.ts` 这一层：请求怎么拼、服务怎么找、失败怎么归类。
 * 真正的模型推理不在测试范围里，`fetch` 一律用假的。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AUDIO_FILE_ACCEPT,
  DEFAULT_TRANSCRIBE_ENDPOINT,
  TRANSCRIBE_ROUTE,
  TranscribeError,
  audioTitle,
  buildTranscribeForm,
  errorDetailOf,
  failureKindForStatus,
  isMidiBytes,
  resolveTranscribeEndpoint,
  transcribeAudioToMidi,
  transcribeUrl
} from '../app/composables/import/audioTranscribe.ts';

/** 一个头合法的最小 MIDI（MThd + 长度 6 + format 0 / 1 轨 / 480 ppq）。 */
const MINIMAL_MIDI = new Uint8Array([
  0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, 0x00, 0x00, 0x00, 0x01, 0x01, 0xe0
]);

function audioFile(name = 'take-1.mp3', bytes = new Uint8Array([1, 2, 3, 4])) {
  return new File([bytes], name, { type: 'audio/mpeg' });
}

/** 假 fetch：记录调用，按队列吐响应。 */
function fakeFetch(responses, calls = []) {
  const impl = async (url, init) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (typeof next === 'function') return next();
    if (next instanceof Error) throw next;
    return next;
  };
  impl.calls = calls;
  return impl;
}

const midiResponse = () => new Response(MINIMAL_MIDI, { status: 200, headers: { 'content-type': 'audio/midi' } });

describe('buildTranscribeForm', () => {
  it('只带 file 时不写 instruments / detect_tempo', () => {
    const form = buildTranscribeForm(new Blob([new Uint8Array([1])]), 'a.wav');
    assert.equal(form.get('file').name ?? 'a.wav', 'a.wav');
    assert.equal(form.getAll('instruments').length, 0);
    assert.equal(form.get('detect_tempo'), null);
  });

  it('乐器范围重复成多个 instruments 字段，空白项被丢掉', () => {
    const form = buildTranscribeForm(new Blob([new Uint8Array([1])]), 'a.wav', {
      instruments: ['voice', ' ', 'drums'],
      detectTempo: 'false'
    });
    assert.deepEqual(form.getAll('instruments'), ['voice', 'drums']);
    assert.equal(form.get('detect_tempo'), 'false');
  });
});

describe('服务地址', () => {
  it('空值/空白回落到默认端口', () => {
    assert.equal(resolveTranscribeEndpoint(''), DEFAULT_TRANSCRIBE_ENDPOINT);
    assert.equal(resolveTranscribeEndpoint('   '), DEFAULT_TRANSCRIBE_ENDPOINT);
    assert.equal(resolveTranscribeEndpoint(null), DEFAULT_TRANSCRIBE_ENDPOINT);
  });

  it('去掉尾斜杠，保留自定义端口', () => {
    assert.equal(resolveTranscribeEndpoint('http://127.0.0.1:9000//'), 'http://127.0.0.1:9000');
  });

  it('没配地址时走同源代理，配了地址就直连 /transcribe/midi', () => {
    assert.equal(transcribeUrl(), TRANSCRIBE_ROUTE);
    assert.equal(transcribeUrl(''), TRANSCRIBE_ROUTE);
    assert.equal(transcribeUrl('http://127.0.0.1:8222'), 'http://127.0.0.1:8222/transcribe/midi');
  });
});

describe('音频标题', () => {
  it('去掉后缀当谱名，没有后缀时原样保留', () => {
    assert.equal(audioTitle('命运之花 人声.wav'), '命运之花 人声');
    assert.equal(audioTitle('take-1.MP3'), 'take-1');
    assert.equal(audioTitle('noext'), 'noext');
  });
});

describe('失败归类', () => {
  it('状态码 -> 前端可翻译的类型', () => {
    assert.equal(failureKindForStatus(0), 'offline');
    assert.equal(failureKindForStatus(429), 'busy');
    assert.equal(failureKindForStatus(503), 'busy');
    assert.equal(failureKindForStatus(400), 'rejected');
    assert.equal(failureKindForStatus(422), 'rejected');
    assert.equal(failureKindForStatus(500), 'unknown');
  });

  it('代理报 502/504 时按「服务没起」处理', () => {
    assert.equal(failureKindForStatus(502), 'offline');
    assert.equal(failureKindForStatus(504), 'offline');
  });

  it('从 JSON 错误体里抠出 detail', () => {
    assert.equal(errorDetailOf('{"detail":"unknown instrument name(s): foo"}', 400), 'unknown instrument name(s): foo');
    assert.equal(errorDetailOf('{"message":"boom"}', 500), 'boom');
    assert.equal(errorDetailOf('plain text', 502), 'plain text');
    assert.equal(errorDetailOf('', 503), 'HTTP 503');
    assert.equal(errorDetailOf('x'.repeat(400), 500).length, 301); // 300 + 省略号
  });
});

describe('isMidiBytes', () => {
  it('认 MThd 头，挡住空壳和乱码', () => {
    assert.equal(isMidiBytes(MINIMAL_MIDI), true);
    assert.equal(isMidiBytes(new Uint8Array(0)), false);
    assert.equal(isMidiBytes(new Uint8Array([0x4d, 0x54, 0x68])), false);
    assert.equal(isMidiBytes(new Uint8Array(20)), false);
  });
});

describe('transcribeAudioToMidi', () => {
  it('成功时 POST 到同源代理并带 accept，返回 MIDI 字节与去后缀标题', async () => {
    const calls = [];
    const fetchImpl = fakeFetch([midiResponse()], calls);
    const result = await transcribeAudioToMidi(audioFile('命运之花 人声.mp3'), { fetchImpl });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, TRANSCRIBE_ROUTE);
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].init.headers.accept, 'audio/midi');
    assert.equal(calls[0].init.body.get('detect_tempo'), null);
    assert.deepEqual(result.bytes, MINIMAL_MIDI);
    assert.equal(result.title, '命运之花 人声');
  });

  it('配了 endpoint 就直连服务，并把乐器范围与节拍策略一并提交', async () => {
    const calls = [];
    const fetchImpl = fakeFetch([midiResponse()], calls);
    await transcribeAudioToMidi(audioFile(), {
      fetchImpl,
      endpoint: 'http://127.0.0.1:8222/',
      instruments: ['voice'],
      detectTempo: 'true'
    });

    assert.equal(calls[0].url, 'http://127.0.0.1:8222/transcribe/midi');
    assert.deepEqual(calls[0].init.body.getAll('instruments'), ['voice']);
    assert.equal(calls[0].init.body.get('detect_tempo'), 'true');
  });

  it('代理 404（静态壳没有 Nitro 路由）时退回直连默认端口', async () => {
    const calls = [];
    const fetchImpl = fakeFetch([new Response('not found', { status: 404 }), midiResponse()], calls);
    const result = await transcribeAudioToMidi(audioFile('a.wav'), { fetchImpl });

    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, `${DEFAULT_TRANSCRIBE_ENDPOINT}/transcribe/midi`);
    assert.equal(result.title, 'a');
  });

  it('503 归为 busy', async () => {
    const fetchImpl = fakeFetch([new Response('{"detail":"busy"}', { status: 503 })]);
    await assert.rejects(
      () => transcribeAudioToMidi(audioFile(), { fetchImpl }),
      error => error instanceof TranscribeError && error.kind === 'busy' && error.status === 503
    );
  });

  it('4xx 带出服务端原话，归为 rejected', async () => {
    const fetchImpl = fakeFetch([new Response('{"detail":"unknown instrument name(s): foo"}', { status: 400 })]);
    await assert.rejects(
      () => transcribeAudioToMidi(audioFile(), { fetchImpl }),
      error =>
        error instanceof TranscribeError &&
        error.kind === 'rejected' &&
        error.detail === 'unknown instrument name(s): foo'
    );
  });

  it('响应不是 MIDI 时归为 empty（模型啥也没听出来）', async () => {
    const fetchImpl = fakeFetch([new Response('<html>oops</html>', { status: 200 })]);
    await assert.rejects(
      () => transcribeAudioToMidi(audioFile(), { fetchImpl }),
      error => error instanceof TranscribeError && error.kind === 'empty'
    );
  });

  it('请求发不出去（服务没起）归为 offline', async () => {
    const fetchImpl = fakeFetch([new TypeError('Failed to fetch')]);
    await assert.rejects(
      () => transcribeAudioToMidi(audioFile(), { fetchImpl }),
      error => error instanceof TranscribeError && error.kind === 'offline' && error.status === 0
    );
  });

  it('外部取消直接传播为 offline，不会吞掉', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = fakeFetch([() => Promise.reject(new DOMException('aborted', 'AbortError'))]);
    await assert.rejects(() => transcribeAudioToMidi(audioFile(), { fetchImpl, signal: controller.signal }));
  });
});

describe('文件选择器契约', () => {
  it('accept 覆盖常见无损/有损音频，并兜底 audio/*', () => {
    for (const ext of ['.wav', '.mp3', '.flac', '.ogg', '.m4a']) {
      assert.ok(AUDIO_FILE_ACCEPT.includes(ext), `missing ${ext}`);
    }
    assert.ok(AUDIO_FILE_ACCEPT.includes('audio/*'));
  });
});
