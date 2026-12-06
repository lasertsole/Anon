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
import { keySignatureSteps } from '../app/composables/render/clefMapping.ts';
import { importMidi } from '../app/composables/import/midiImporter.ts';
import { applyClefMarks } from '../app/composables/import/lyNotation.ts';

const SFC_URL = new URL('../app/components/svg/ScorePage.vue', import.meta.url);

/** 同步等待（Node 测试里没有 await 的场合用；只用于读文件重试）。 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 读取 ScorePage.vue 全文（含 <script setup>）。
 *
 * 两点说明：
 * 1. 谱号资源是在 <script setup> 的 import 里引进来的（`treble_clef.svg?url`），
 *    资源映射 `clefUrl()` 也在 script 里；只看 <template> 会漏掉，所以这里读整份 SFC。
 * 2. **完整性校验 + 有限重试**：这个文件可能被编辑器/构建进程以「先截断再写入」
 *    的方式保存，`readFileSync` 有极小概率读到半截内容，表现成
 *    「没有引用高音谱号资源」这种误导性失败。读到半截是瞬时状态，重试即可；
 *    连续 5 次都不完整才判定失败，并把实际读到的字节数打出来（而不是谎报成缺资源）。
 */
function readSfc() {
  // 这个 SFC 的顺序是 template → script setup → style，所以不能假设文件以
  // </template> 结尾（实际以 </style> 结尾）。这里只要求「模板块 + 脚本块都完整」，
  // 因为测试只读这两块；读到 style 中途被截断也不影响断言。
  // 注意 `<script lang="ts" setup>` 里 setup 不在第二个词的位置上。
  const isComplete = text =>
    text.includes('<template>') &&
    text.includes('</template>') &&
    /<script[^>]*\bsetup\b/.test(text) &&
    text.includes('</script>');
  let text = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    text = readFileSync(SFC_URL, 'utf8');
    if (isComplete(text)) return text;
    sleepSync(20 * (attempt + 1));
  }
  assert.fail(`ScorePage.vue 读取不完整：${text.length} 字节，末尾 ${JSON.stringify(text.slice(-40))}`);
  return text;
}

const SOURCE = readSfc();

/** 取出 <template> ... </template> 之间的内容。 */
function templateBlock(source) {
  const start = source.indexOf('<template>');
  const end = source.lastIndexOf('</template>');
  assert.ok(start >= 0 && end > start, '找不到 template 块');
  return source.slice(start, end);
}

/**
 * 从某个 <template ...> 开始找到与它配对的 </template> 结束位置。
 * 用于检查 v-for 作用域：兄弟节点上的表达式读不到循环变量，编译期不报错，
 * 只有真渲染时才会抛 undefined。
 */
function matchingTemplateEnd(source, start) {
  let depth = 0;
  let cursor = start;
  for (;;) {
    const open = source.indexOf('<template', cursor);
    const close = source.indexOf('</template>', cursor);
    if (close < 0) return -1;
    if (open >= 0 && open < close) {
      depth += 1;
      cursor = open + '<template'.length;
      continue;
    }
    depth -= 1;
    if (depth === 0) return close + '</template>'.length;
    cursor = close + '</template>'.length;
  }
}

/** 抽出 `对象.字段` 形式里出现的字段名。 */
function fieldsOf(template, objectName) {
  const regex = new RegExp(`\\b${objectName}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g');
  return [...new Set([...template.matchAll(regex)].map(match => match[1]))];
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
  return new Set([...body.matchAll(/^\s{0,4}([A-Za-z_][A-Za-z0-9_]*)\??:/gm)].map(match => match[1]));
}

const LAYOUT_SOURCE = readFileSync(new URL('../app/composables/render/scoreLayout.ts', import.meta.url), 'utf8');
const MODEL_SOURCE = readFileSync(new URL('../app/composables/scoreModel.ts', import.meta.url), 'utf8');
const SYSTEM_FIELDS = interfaceFields(LAYOUT_SOURCE, 'SystemPlacement');
const MEASURE_FIELDS = interfaceFields(LAYOUT_SOURCE, 'MeasurePlacement');
const PLACEMENT_FIELDS = interfaceFields(LAYOUT_SOURCE, 'EventPlacement');
const EVENT_FIELDS = interfaceFields(MODEL_SOURCE, 'NoteEvent');
const PITCH_FIELDS = new Set(['midi', 'step', 'ledgers', 'accidental', 'tieToNext']);

const DATA = new Uint8Array(readFileSync(new URL('../scores/pathetique-op13-m3/pathetique-3.mid', import.meta.url)));
const NOTATION = JSON.parse(
  readFileSync(new URL('../app/assets/data/pathetique-notation.json', import.meta.url), 'utf8')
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
      ['event', EVENT_FIELDS]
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
    // 谱号现在按「本系统实际谱号」取资源（换谱号后上谱表可能是低音谱号）。
    // 断言分三层：①三个 SVG 资源都 import 了 ②clefUrl 真的把谱号种类映射到资源
    // ③模板调用了 clefUrl / 画了小节内 glyph。只查字符串是否出现过太松，
    // 一旦 clefUrl 被改成永远返回高音谱号也照样过。
    for (const [label, file] of [
      ['高音', 'treble_clef'],
      ['低音', 'bass_clef'],
      ['C 谱号（alto/tenor 共用）', 'c_clef']
    ]) {
      assert.ok(SOURCE.includes(`@/assets/images/${file}.svg?url`), `没有引用${label}资源`);
    }
    // 签名从 `clef: string` 放宽到 `clef: ClefLike`（支持 { kind, octaveShift }）
    const clefFn = SOURCE.match(/function clefUrl\(clef: ClefLike\): string \{([\s\S]*?)\n\}/);
    assert.ok(clefFn, '找不到 clefUrl() 的定义');
    assert.match(clefFn[1], /bass/, 'clefUrl 没有区分低音谱号');
    assert.match(clefFn[1], /alto/, 'clefUrl 没有区分 alto（会回退成高音谱号）');
    assert.match(clefFn[1], /tenor/, 'clefUrl 没有区分 tenor（会回退成高音谱号）');
    assert.match(clefFn[1], /trebleClef/, 'clefUrl 没有用到高音谱号资源');
    assert.match(clefFn[1], /bassClef/, 'clefUrl 没有用到低音谱号资源');
    assert.match(clefFn[1], /cClef/, 'clefUrl 没有用到 C 谱号资源');
    assert.match(template, /clefUrl\(/, '没有按谱号取资源');
    assert.match(template, /clefGlyphs/, '没有画小节内换谱号');
    assert.match(template, /keySignatureGlyphs/, '没有画调号');
    assert.match(template, /timeSignature\.num/, '没有画拍号');
    assert.match(template, /barlineX/, '没有画小节线');
    assert.match(template, /ledgers/, '没有画加线');
    assert.match(template, /tupletNumber/, '没有画连音数字');
    assert.match(template, /restPath/, '没有画休止符');
    assert.match(template, /dynamicsIn/, '没有画力度记号');
    assert.match(template, /beamSegments/, '没有画符杠');
    // 八度谱号的小 8（8va 上 / 8vb 下）与「装饰音用事件自己的有效谱号」
    assert.match(template, /octaveMarksOf\(/, '没有画八度谱号的小 8 标记');
    assert.match(template, /octaveMarksOfGlyph\(/, '小节内换谱号图形没有小 8 标记');
    assert.match(
      template,
      /stepOfMidi\(grace\.midi, placement\)/,
      '装饰音没有用 placement（事件自己的谱号）定位，换号后会错位'
    );
  });

  it('小节内小 8 标记与谱号图形在同一个 glyph v-for 作用域', () => {
    // 回归：octaveMarksOfGlyph(glyph, system) 曾被写成 <image v-for> 的兄弟节点，
    // glyph 不在模板作用域里，页面一渲染就抛
    // "Cannot read properties of undefined (reading 'staff')"。
    const startMatch = template.match(/<template\s+v-for="\(glyph, glyphIndex\) in measure\.clefGlyphs"/);
    assert.ok(startMatch, '小节内谱号图形没有用 <template v-for> 包起来');
    const end = matchingTemplateEnd(template, startMatch.index);
    assert.ok(end > startMatch.index, '找不到包住谱号图形的 </template>');
    const scope = template.slice(startMatch.index, end);
    assert.match(scope, /clefUrl\(glyph\.clefSpec\)/, '谱号图形没有落在 glyph 循环里');
    assert.match(
      scope,
      /octaveMarksOfGlyph\(glyph, system\)/,
      '小 8 标记落在 glyph 循环外（渲染时会读 undefined.staff）'
    );
  });

  it('换谱号数据真的进了排版对象（行首 bass 谱号 + 小节内 glyph）', () => {
    // 模板画的是 system.clefs / measure.clefGlyphs；这两个字段要是空的，
    // 上面那些「模板里有没有写 xxx」的断言全部会空转通过。
    const withClefs = importMidi(DATA).score;
    const stats = applyClefMarks(withClefs, NOTATION.clefs);
    assert.equal(stats.applied, NOTATION.clefCount, '谱号没有全部应用');
    const clefSystems = layoutPart(
      withClefs.parts[0].measures,
      'treble',
      -3,
      DEFAULT_LAYOUT,
      withClefs.ticksPerQuarter
    );
    const headline = new Set(clefSystems.flatMap(system => [system.clefs.upper, system.clefs.lower]));
    assert.deepEqual([...headline].sort(), ['bass', 'treble'], '行首谱号只画出了一种');
    assert.ok(
      clefSystems.some(system => system.measures.some(measure => measure.clefGlyphs.length > 0)),
      '小节中途换谱号没有产出 clefGlyphs'
    );
  });

  it('调号位置表对每个谱号都有 7 个位置', () => {
    // 位置表已经从 ScorePage.vue 的内联常量搬到 clefMapping.keySignatureSteps()
    // （单一真值：渲染、报告、编辑器都读它），所以这里直接调函数断言，
    // 而不是 grep 源码里的数组字面量。
    assert.match(SOURCE, /keySignatureSteps\(/, 'ScorePage 没有用共享的调号位置表');
    for (const fifths of [-3, 3]) {
      for (const clef of ['treble', 'bass', 'alto', 'tenor']) {
        const steps = keySignatureSteps(clef, fifths, 7);
        assert.equal(steps.length, 7, `${clef} / ${fifths} 不是 7 个位置`);
        for (const step of steps) {
          assert.equal(typeof step, 'number');
          assert.ok(step >= -8 && step <= 16, `${clef} / ${fifths} 的位置 ${step} 跑到谱表外面`);
        }
      }
      // 8va（实际音高比谱面高八度）的调号整体比常规谱号低 7 个步进
      const plain = keySignatureSteps('treble', fifths, 7);
      const shifted = keySignatureSteps({ kind: 'treble', octaveShift: 1 }, fifths, 7);
      assert.deepEqual(
        shifted,
        plain.map(step => step - 7),
        '8va 的调号没有整体下移一个八度'
      );
    }
  });
});
