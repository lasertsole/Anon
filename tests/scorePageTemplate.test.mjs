/**
 * ScorePage.vue 的「模板契约」测试。
 *
 * 背景：这个环境里的无头 Firefox 截图是坏的（任何页面都只有一条 1 像素的彩色
 * 行，其余全黑，连 `data:text/html` 都是如此），所以无法用截图做视觉验证。
 * 退而求其次：把模板里访问的字段全部抽出来，跟真实排版对象比对——模板里
 * `system.xxx` / `measure.xxx` / `placement.xxx` 写错（字段不存在）会在这里
 * 立刻失败，而这正是「页面一片空白 / 报 undefined」最常见的成因。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { DEFAULT_LAYOUT, layoutPart } from '../app/composables/render/scoreLayout.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';

const SOURCE = readFileSync(
  new URL('../app/components/svg/ScorePage.vue', import.meta.url),
  'utf8',
);

/** 取出 <template> ... </template> 之间的内容。 */
function templateBlock(source) {
  const start = source.indexOf('<template>');
  const end = source.lastIndexOf('</template>');
  assert.ok(start >= 0 && end > start, '找不到 template 块');
  return source.slice(start, end);
}

/** 抽出 `对象.字段` 形式里出现的字段名。 */
function fieldsOf(template, objectName) {
  const regex = new RegExp(`\\b${objectName}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g');
  return [...new Set([...template.matchAll(regex)].map((match) => match[1]))];
}

/**
 * 从 TS 源码里解析某个 interface 的顶层字段名。
 *
 * 为什么不用 `field in sampleObject`：可选字段在运行期可能不存在
 * （例如 NoteEvent.grace），`in` 会把合法字段误判成不存在。
 */
function interfaceFields(source, name) {
  const start = source.indexOf(`interface ${name}`);
  assert.ok(start >= 0, `找不到 interface ${name}`);
  const open = source.indexOf('{', start);
  let depth = 0;
  let end = open;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = source.slice(open + 1, end);
  // 只取顶层的 `字段名:` / `字段名?:`（嵌套对象里的字段缩进更深，先按行去重足够用）
  return new Set([...body.matchAll(/^\s{0,4}([A-Za-z_][A-Za-z0-9_]*)\??:/gm)].map((match) => match[1]));
}

const LAYOUT_SOURCE = readFileSync(
  new URL('../app/composables/render/scoreLayout.ts', import.meta.url),
  'utf8',
);
const MODEL_SOURCE = readFileSync(
  new URL('../app/composables/scoreModel.ts', import.meta.url),
  'utf8',
);
const SYSTEM_FIELDS = interfaceFields(LAYOUT_SOURCE, 'SystemPlacement');
const MEASURE_FIELDS = interfaceFields(LAYOUT_SOURCE, 'MeasurePlacement');
const PLACEMENT_FIELDS = interfaceFields(LAYOUT_SOURCE, 'EventPlacement');
const EVENT_FIELDS = interfaceFields(MODEL_SOURCE, 'NoteEvent');
const PITCH_FIELDS = new Set(['midi', 'step', 'ledgers', 'accidental', 'tieToNext']);

const DATA = new Uint8Array(
  readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)),
);
const { score } = importMidi(DATA);
const systems = layoutPart(score.parts[0].measures.slice(0, 4), 'treble', -3, DEFAULT_LAYOUT);
const sampleSystem = systems[0];
const sampleMeasure = sampleSystem.measures[0];
const samplePlacement = sampleMeasure.events[0];
const samplePitch = samplePlacement.pitches[0];

const template = templateBlock(SOURCE);

describe('ScorePage.vue 模板契约', () => {
  it('解析出的字段集合非空（防止解析器失效导致测试空转）', () => {
    assert.ok(SYSTEM_FIELDS.size >= 4, `SystemPlacement 只解析到 ${SYSTEM_FIELDS.size} 个字段`);
    assert.ok(MEASURE_FIELDS.size >= 5, `MeasurePlacement 只解析到 ${MEASURE_FIELDS.size} 个字段`);
    assert.ok(PLACEMENT_FIELDS.size >= 4, `EventPlacement 只解析到 ${PLACEMENT_FIELDS.size} 个字段`);
    assert.ok(EVENT_FIELDS.size >= 8, `NoteEvent 只解析到 ${EVENT_FIELDS.size} 个字段`);
  });

  it('模板里 system.xxx / measure.xxx / placement.xxx / pitch.xxx 的字段都存在', () => {
    const cases = [
      ['system', SYSTEM_FIELDS],
      ['measure', MEASURE_FIELDS],
      ['placement', PLACEMENT_FIELDS],
      ['pitch', PITCH_FIELDS],
      ['event', EVENT_FIELDS],
    ];
    const violations = [];
    for (const [objectName, allowed] of cases) {
      for (const field of fieldsOf(template, objectName)) {
        if (!allowed.has(field)) violations.push(`${objectName}.${field}`);
      }
    }
    assert.deepEqual(violations, [], `模板访问了模型里不存在的字段：${violations.join(', ')}`);
  });

  it('排版对象与模板使用的类型一致（同一份数据能跑通）', () => {
    assert.ok(sampleSystem.measures.length > 0);
    assert.ok(samplePlacement.pitches.length > 0 || samplePlacement.event.kind === 'rest');
    assert.equal(typeof samplePitch.step, 'number');
  });

  it('谱号 / 调号 / 拍号 / 小节线都真的画了', () => {
    assert.match(template, /treble_clef|trebleClef/, '没有画高音谱号');
    assert.match(template, /bass_clef|bassClef/, '没有画低音谱号');
    assert.match(template, /keySignatureGlyphs/, '没有画调号');
    assert.match(template, /timeSignature\.num/, '没有画拍号');
    assert.match(template, /barlineX/, '没有画小节线');
    assert.match(template, /ledgers/, '没有画加线');
    assert.match(template, /tupletNumber/, '没有画连音数字');
    assert.match(template, /restPath/, '没有画休止符');
    assert.match(template, /dynamicsIn/, '没有画力度记号');
  });

  it('调号位置表对每个谱号都有 7 个位置', () => {
    for (const table of ['FLAT_STEPS', 'SHARP_STEPS']) {
      const match = SOURCE.match(new RegExp(`const ${table}[\\s\\S]*?\\};`));
      assert.ok(match, `找不到 ${table}`);
      const rows = [...match[0].matchAll(/(treble|bass): \[([^\]]+)\]/g)];
      assert.equal(rows.length, 2, `${table} 缺少某个谱号`);
      for (const row of rows) {
        assert.equal(row[2].split(',').length, 7, `${table} ${row[1]} 不是 7 个位置`);
      }
    }
  });
});
