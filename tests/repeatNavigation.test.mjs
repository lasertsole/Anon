/** 反复记号导航规划器的行为用例（node --experimental-strip-types 运行）。 */
import assert from 'node:assert/strict';
import { buildPlaybackOrder } from '../app/composables/repeatNavigation.ts';

let seq = 0;
function mark(type, index, extra = {}) {
  seq += 1;
  return { id: `${type}-${index}-${seq}`, type, index, ...extra };
}

const cases = [];

function test(name, fn) {
  cases.push({ name, fn });
}

test('无记号 = 顺序播放', () => {
  assert.deepEqual(buildPlaybackOrder(4, []), [0, 1, 2, 3]);
});

test('‖: … :‖ 段落反复两遍', () => {
  const marks = [mark('repeatStart', 1), mark('repeatEnd', 3)];
  assert.deepEqual(buildPlaybackOrder(5, marks), [0, 1, 2, 1, 2, 3, 4]);
});

test('只有 :‖ 时从头反复', () => {
  const marks = [mark('repeatEnd', 2)];
  assert.deepEqual(buildPlaybackOrder(4, marks), [0, 1, 0, 1, 2, 3]);
});

test('只有 ‖: 时播到结尾（不反复）', () => {
  const marks = [mark('repeatStart', 1)];
  assert.deepEqual(buildPlaybackOrder(4, marks), [0, 1, 2, 3]);
});

test('1. / 2. 房子：第二遍跳过 1. 进 2.', () => {
  // 0 1 2 3 | 4=1.房子 | 5=2.房子 | :‖ @6
  const marks = [
    mark('repeatStart', 0),
    mark('volta', 4, { value: 1 }),
    mark('volta', 5, { value: 2 }),
    mark('repeatEnd', 6),
  ];
  assert.deepEqual(buildPlaybackOrder(6, marks), [0, 1, 2, 3, 4, 0, 1, 2, 3, 5]);
});

test('D.C. 跳回第一小节', () => {
  const marks = [mark('dc', 4)];
  assert.deepEqual(buildPlaybackOrder(4, marks), [0, 1, 2, 3, 0, 1, 2, 3]);
});

test('D.C. al Fine：第二遍到 Fine 停止', () => {
  const marks = [mark('fine', 2), mark('dc', 5, { ending: 'fine' })];
  assert.deepEqual(buildPlaybackOrder(5, marks), [0, 1, 2, 3, 4, 0, 1]);
});

test('D.S. al Fine：跳回 𝄋 后到 Fine 停止', () => {
  const marks = [mark('segno', 1), mark('fine', 4), mark('ds', 6, { ending: 'fine' })];
  assert.deepEqual(buildPlaybackOrder(6, marks), [0, 1, 2, 3, 4, 5, 1, 2, 3]);
});

test('D.C. al Coda：To Coda 跳到 𝄌', () => {
  // 0..7 第一遍；D.C.@8；第二遍 0..3 后 To Coda@4 -> 𝄌@6
  const marks = [
    mark('toCoda', 4),
    mark('coda', 6),
    mark('dc', 8, { ending: 'coda' }),
  ];
  assert.deepEqual(buildPlaybackOrder(8, marks), [0, 1, 2, 3, 4, 5, 6, 7, 0, 1, 2, 3, 6, 7]);
});

test('D.S. al Coda：跳回 𝄋 后 To Coda 跳 𝄌', () => {
  const marks = [
    mark('segno', 2),
    mark('toCoda', 5),
    mark('coda', 7),
    mark('ds', 9, { ending: 'coda' }),
  ];
  assert.deepEqual(
    buildPlaybackOrder(9, marks),
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 2, 3, 4, 7, 8],
  );
});

test('反复 + D.C. al Fine：反复只在第一遍展开', () => {
  // 0..3 反复两遍（:‖@4），Fine@2，D.C.@4
  const marks = [
    mark('repeatStart', 0),
    mark('repeatEnd', 4),
    mark('fine', 2),
    mark('dc', 4, { ending: 'fine' }),
  ];
  assert.deepEqual(buildPlaybackOrder(4, marks), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1]);
});

test('越界 / 空谱面不崩溃', () => {
  assert.deepEqual(buildPlaybackOrder(0, [mark('repeatEnd', 0)]), []);
  assert.deepEqual(buildPlaybackOrder(3, [mark('repeatEnd', 99)]), [0, 1, 2]);
});

let failed = 0;
for (const c of cases) {
  try {
    c.fn();
    console.log(`  ok  ${c.name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${c.name}\n      ${error.message}`);
  }
}
console.log(`\n${cases.length - failed}/${cases.length} passed`);
if (failed > 0) process.exit(1);
