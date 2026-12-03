/**
 * staffConfig.ts 单例的直接单测。
 *
 * 重点：
 *  1) 懒初始化——模块加载时不构造实例，首次 getInstance() 才 new，且始终是同一实例；
 *  2) getter 默认值与派生值；
 *  3) setter 合法值生效、越界值静默拒绝（这是既有 API 契约，本批不改它的返回类型/抛错行为）。
 *
 * 注意：StaffConfig 是进程级单例，用例有先后依赖（后一个用例看到前一个的状态），
 * 因此按「默认值 -> 越界拒绝 -> 合法值」的顺序书写，每步都基于上一状态断言。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { StaffConfig } from '../app/composables/staffConfig.ts';

const SOURCE = readFileSync(new URL('../app/composables/staffConfig.ts', import.meta.url), 'utf8');

describe('懒初始化', () => {
  it('模块加载时不再急切构造实例', () => {
    assert.ok(
      !/private\s+static\s+instance\s*:\s*StaffConfig\s*=\s*new\s+StaffConfig\(\)/.test(SOURCE),
      '静态字段仍是 `= new StaffConfig()`，模块加载即建实例'
    );
    assert.match(SOURCE, /private\s+static\s+instance\s*:\s*StaffConfig\s*\|\s*null\s*=\s*null/);
    assert.match(SOURCE, /if\s*\(\s*!this\.instance\s*\)\s*this\.instance\s*=\s*new\s+StaffConfig\(\)/);
  });

  it('getInstance() 始终返回同一个实例', () => {
    const first = StaffConfig.getInstance();
    const second = StaffConfig.getInstance();
    assert.equal(first, second);
    assert.ok(first instanceof StaffConfig);
  });
});

describe('getter 默认值', () => {
  const config = StaffConfig.getInstance();

  it('各字段的初始值', () => {
    assert.equal(config.getPaddingY().value, 5);
    assert.equal(config.getStaffNum().value, 5);
    assert.equal(config.getHeightPercent().value, 10);
    assert.equal(config.getGapPerStaff().value, 5);
    assert.equal(config.getPageIndex().value, 1);
  });

  it('派生值：bias / 每页最多谱表数 / 页数 / 当前页谱表数', () => {
    // bias = heightPercent + gapPerStaff = 10 + 5
    assert.equal(config.getBaisPerStaff().value, 15);
    // floor((100 - 2*paddingY) / bias) = floor(90 / 15) = 6
    assert.equal(config.getMaxStaffNumPerPage().value, 6);
    // ceil(staffNum / maxPerPage) = ceil(5 / 6) = 1
    assert.equal(config.getPageNum().value, 1);
    // 只有一页：当前页谱表数 = staffNum
    assert.equal(config.getStaffNumOfcurrentPage().value, 5);
  });
});

describe('setter 越界值静默拒绝（既有行为，不改）', () => {
  const config = StaffConfig.getInstance();

  it('paddingY 必须 (0,100)', () => {
    config.setPaddingY(0);
    assert.equal(config.getPaddingY().value, 5);
    config.setPaddingY(100);
    assert.equal(config.getPaddingY().value, 5);
    config.setPaddingY(-1);
    assert.equal(config.getPaddingY().value, 5);
  });

  it('staffNum 必须 (0,50)', () => {
    config.setStaffNum(0);
    assert.equal(config.getStaffNum().value, 5);
    config.setStaffNum(50);
    assert.equal(config.getStaffNum().value, 5);
  });

  it('heightPercent 必须 (10,100)（下界比其他字段更严格）', () => {
    config.setHeightPercent(10);
    assert.equal(config.getHeightPercent().value, 10);
    config.setHeightPercent(100);
    assert.equal(config.getHeightPercent().value, 10);
    config.setHeightPercent(0);
    assert.equal(config.getHeightPercent().value, 10);
  });

  it('gapPerStaff 必须 (0,100)', () => {
    config.setGapPerStaff(0);
    assert.equal(config.getGapPerStaff().value, 5);
    config.setGapPerStaff(100);
    assert.equal(config.getGapPerStaff().value, 5);
  });

  it('pageIndex 必须 (0, pageNum]', () => {
    config.setPageIndex(0);
    assert.equal(config.getPageIndex().value, 1);
    config.setPageIndex(2); // 当前只有 1 页
    assert.equal(config.getPageIndex().value, 1);
  });

  it('setter 返回 void（不返回 boolean，也不抛错）', () => {
    assert.equal(config.setPaddingY(0), undefined);
    assert.equal(config.setPaddingY(10), undefined);
  });
});

describe('setter 合法值生效', () => {
  const config = StaffConfig.getInstance();

  it('paddingY / staffNum / heightPercent / gapPerStaff 写入后反射到派生值', () => {
    config.setPaddingY(10);
    assert.equal(config.getPaddingY().value, 10);
    // floor((100 - 20) / 15) = 5
    assert.equal(config.getMaxStaffNumPerPage().value, 5);

    config.setStaffNum(12);
    assert.equal(config.getStaffNum().value, 12);
    // ceil(12 / 5) = 3 页
    assert.equal(config.getPageNum().value, 3);

    config.setHeightPercent(20);
    assert.equal(config.getHeightPercent().value, 20);
    // bias = 20 + 5 = 25；floor(80 / 25) = 3
    assert.equal(config.getBaisPerStaff().value, 25);
    assert.equal(config.getMaxStaffNumPerPage().value, 3);
    // ceil(12 / 3) = 4 页
    assert.equal(config.getPageNum().value, 4);

    config.setGapPerStaff(10);
    assert.equal(config.getGapPerStaff().value, 10);
    // bias = 20 + 10 = 30；floor(80 / 30) = 2
    assert.equal(config.getBaisPerStaff().value, 30);
    assert.equal(config.getMaxStaffNumPerPage().value, 2);
    // ceil(12 / 2) = 6 页
    assert.equal(config.getPageNum().value, 6);
  });

  it('pageIndex 在 (0, pageNum] 内可切换，当前页谱表数按末页规则计算', () => {
    // 此时 pageNum = 6，maxPerPage = 2，staffNum = 12
    config.setPageIndex(2);
    assert.equal(config.getPageIndex().value, 2);
    // 非末页 = maxPerPage
    assert.equal(config.getStaffNumOfcurrentPage().value, 2);

    config.setPageIndex(6);
    assert.equal(config.getPageIndex().value, 6);
    // 末页 = staffNum - (pageNum - 1) * maxPerPage = 12 - 5*2 = 2
    assert.equal(config.getStaffNumOfcurrentPage().value, 2);

    config.setPageIndex(7);
    assert.equal(config.getPageIndex().value, 6, '超出 pageNum 的值被拒绝');
  });
});
