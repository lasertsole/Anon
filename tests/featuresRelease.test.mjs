/**
 * 发行版三个功能项的回归测试（托盘/关闭偏好、抽屉工具、选页器）。
 *
 * 无浏览器环境下做「源码契约 + 真实数据」断言：
 * #3 托盘/最小化：Rust 侧必须注册 store 插件、拦截 CloseRequested、建托盘；
 *    前端必须有询问 modal 且挂到全局布局；四语必须有 tray.* 词条。
 * #4 抽屉工具：三个编辑组件必须作为 DomDrawer 的 slot 迁入，根样式去 fixed；
 *    drawer.vue 必须非模态（aside + slot + Tab）。
 * #5 选页器：工具栏必须有 «/» 与页码下拉面板，外接/ESC 关闭的监听有解绑；
 *    i18n 有 firstPage/lastPage。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = relative => readFileSync(new URL(`../${relative}`, import.meta.url), 'utf8');

describe('托盘 + 关闭询问回归（#3）', () => {
  it('Rust 侧注册 store / 托盘 / 关闭拦截', () => {
    const lib = read('src-tauri/src/lib.rs');
    assert.match(lib, /tauri_plugin_store::Builder::default\(\)\.build\(\)/, '没有注册 store 插件');
    assert.match(lib, /WindowEvent::CloseRequested/, '没有拦截 CloseRequested');
    assert.match(lib, /api\.prevent_close\(\)/, '没有阻止默认关闭');
    assert.match(lib, /TrayIconBuilder::with_id/, '没有建立系统托盘');
    assert.match(lib, /"closePref"/, '关闭偏好键缺失');
    for (const pref of ['minimize', 'exit', 'ask']) {
      assert.ok(lib.includes(`"${pref}"`), `缺少关闭偏好分支 ${pref}`);
    }
    assert.match(lib, /fn close_answer/, '没有前端回传命令');
    assert.match(lib, /reset_close_pref/, '没有清除关闭记忆命令');
  });

  it('窗口左上角图标用代码设置（tauri 2.7 窗口配置无 icon 字段）', () => {
    const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
    assert.ok(!('icon' in conf.app.windows[0]), '窗口配置含非法 icon 字段（tauri 2.7 会编译失败）');
    const lib = read('src-tauri/src/lib.rs');
    assert.match(lib, /fn setup_window_icon/, '没有用代码设置窗口图标');
    assert.match(lib, /set_icon\(/, '没有调用 set_icon');
    // 打包后 cwd 不保证是 src-tauri：图标必须编译期嵌入，不能运行时按相对路径读。
    assert.ok(!/image::Image::from_path/.test(lib), '图标仍用运行时相对路径读取（打包后会启动崩溃）');
    assert.ok(lib.includes('include_image!'), '图标没有用 include_image! 编译期嵌入');
  });

  it('前端有询问 modal 且挂到全局布局，四语有 tray.* 词条', () => {
    const modal = read('app/components/dom/CloseConfirmModal.vue');
    assert.match(modal, /onCloseRequested/, 'modal 没有监听 close-requested');
    assert.match(modal, /answerClose/, 'modal 没有回传选择');
    assert.match(modal, /tray\.remember/, 'modal 没有「记住选择」勾选');
    assert.ok(read('app/app.vue').includes('DomCloseConfirmModal'), 'modal 没有挂到全局布局');
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`app/i18n/locales/${code}.json`));
      for (const key of ['minimizePrompt', 'remember', 'minimize', 'exit', 'cancel']) {
        assert.ok(dict.tray?.[key], `${code}.json 缺少 tray.${key}`);
      }
    }
  });
});

describe('编辑工具抽屉回归（#4）', () => {
  it('抽屉是非模态 aside + Tab + 三个具名 slot', () => {
    const drawer = read('app/components/dom/drawer.vue');
    assert.match(drawer, /<aside[\s\S]*?class="drawer"/, '抽屉不是 aside');
    assert.ok(!drawer.includes('showModal'), '抽屉仍是模态 dialog');
    for (const slot of ['repeat', 'file', 'keyboard']) {
      assert.match(drawer, new RegExp(`name="${slot}"`), `抽屉缺少 ${slot} slot`);
    }
    assert.match(drawer, /drawer\.tabRepeat/, '抽屉缺少 Tab 文案');
  });

  it('三个编辑组件作为 slot 迁入编辑器页并去掉 fixed', () => {
    const index = read('app/pages/index.vue');
    for (const slot of ['repeat', 'file', 'keyboard']) {
      assert.match(index, new RegExp(`#${slot}`), `index.vue 缺少 #${slot} slot`);
    }
    assert.ok(!/^\s*<DomRepeatBar\s*\/>/m.test(index), 'RepeatBar 仍直接挂在画布上');
    assert.ok(!/^\s*<DomKeyboardPiano\s*\/>/m.test(index), 'KeyboardPiano 仍直接挂在画布上');
    for (const [label, path] of [
      ['KeyboardPiano', 'app/components/dom/KeyboardPiano.vue'],
      ['RepeatBar', 'app/components/dom/RepeatBar.vue'],
      ['ScoreFileBar', 'app/components/dom/ScoreFileBar.vue']
    ]) {
      const src = read(path);
      assert.ok(
        !/\.kb-piano\s*\{[^}]*position:\s*fixed/s.test(src) &&
          !/\.repeat-bar\s*\{[^}]*position:\s*fixed/s.test(src) &&
          !/\.file-bar\s*\{[^}]*position:\s*fixed/s.test(src),
        `${label} 仍是 fixed 浮层`
      );
    }
  });
});

describe('选页器回归（#5）', () => {
  it('工具栏有 «/» 与页码下拉面板', () => {
    const score = read('app/pages/score.vue');
    assert.match(score, /data-test="score-first-page"[\s\S]*?goPage\(1\)/, '缺少首页按钮');
    assert.match(score, /data-test="score-last-page"[\s\S]*?goPage\(totalPages\)/, '缺少末页按钮');
    assert.match(score, /class="page-jumper__panel"/, '缺少页码下拉面板');
    assert.match(score, /v-for="n in totalPages"/, '下拉面板没有列出全部页');
    assert.match(score, /'is-current': n === page/, '当前页没有高亮');
  });

  it('点外部 / ESC 关闭监听有解绑（防止 keepalive 残留）', () => {
    const score = read('app/pages/score.vue');
    assert.match(score, /document\.addEventListener\('click', onDocumentClick\)/, '没有点外部监听');
    assert.match(score, /document\.removeEventListener\('click', onDocumentClick\)/, '点外部监听没有解绑');
    assert.match(score, /event\.key === 'Escape'/, '没有 ESC 关闭');
    assert.match(score, /document\.removeEventListener\('keydown', onKeydown\)/, 'ESC 监听没有解绑');
  });

  it('四语有 firstPage / lastPage 词条', () => {
    for (const code of ['zh', 'en', 'ja', 'ko']) {
      const dict = JSON.parse(read(`app/i18n/locales/${code}.json`));
      assert.ok(dict.scorePage?.firstPage, `${code}.json 缺少 scorePage.firstPage`);
      assert.ok(dict.scorePage?.lastPage, `${code}.json 缺少 scorePage.lastPage`);
    }
  });
});
