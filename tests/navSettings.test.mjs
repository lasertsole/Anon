/**
 * Navigation settings gear: the language switcher lives in the shared layout
 * dropdown, not in a floating panel mounted at the root.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const layout = readFileSync(path.join(ROOT, 'app', 'layouts', 'default.vue'), 'utf8');
const appVue = readFileSync(path.join(ROOT, 'app', 'app.vue'), 'utf8');

describe('navigation settings gear', () => {
  it('renders a gear in the shared nav with a language menu', () => {
    assert.match(layout, /class="nav__settings"/, 'nav must own a settings container');
    assert.match(layout, /data-test="nav-settings-gear"/, 'gear button is missing');
    assert.match(layout, /useLocaleSwitch\(\)/, 'menu must reuse the locale composable');
    assert.match(layout, /role="menuitemradio"/, 'locale entries must be radios');
    assert.match(layout, /t\('settings\.title'\)/, 'gear title must use the central dictionary');
  });

  it('closes on outside pointer press and Escape', () => {
    assert.match(layout, /event\.key === 'Escape'/, 'Escape must close the menu');
    assert.match(layout, /event\.target instanceof Node/, 'outside click detection is missing');
    assert.match(layout, /removeEventListener\('keydown'/, 'listener must be removed on unmount');
  });

  it('retires the floating I18nPanel', () => {
    assert.ok(!appVue.includes('DomI18nPanel'), 'app.vue must not mount the floating panel');
    assert.ok(
      !existsSync(path.join(ROOT, 'app', 'components', 'dom', 'I18nPanel.vue')),
      'I18nPanel.vue must be deleted'
    );
  });

  it('defines settings.title in all four locales', () => {
    const expected = { zh: '设置', en: 'Settings', ja: '設定', ko: '설정' };
    for (const [code, title] of Object.entries(expected)) {
      const dict = JSON.parse(readFileSync(path.join(ROOT, 'app', 'i18n', 'locales', `${code}.json`), 'utf8'));
      assert.equal(dict.settings?.title, title, `${code} missing settings.title`);
    }
  });
});
