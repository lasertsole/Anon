/**
 * 四语国际化（en / zh / ja / ko）的守门测试。
 *
 * 参照 Sherry 客户端 app/composables/__tests__/locales.test.ts + i18nBlocks.test.ts 的做法，
 * 但 Anon 只用「中央 JSON 字典」一种组织方式（无 SFC <i18n> 局部块），所以这里对应四条：
 *  1) 四语 key 结构完全 parity（缺 key / 多 key 都算失败）；
 *  2) 同名 key 的命名插值占位符一致（`{count}` 这类参数不能只在某一种语言里存在）；
 *  3) 值必须是「对的语言」：en 不含 CJK、ja/ko 不含简体专用字；
 *  4) 组件 / 组合式里的静态 t() 键必须在四语里都能解析（不允许裸写 key 字符串失配）。
 *
 * 另外把「工程范式」也钉成断言：no_prefix / defaultLocale=en / detectBrowserLanguage=false、
 * 语言名用自身语言、偏好 cookie key，避免以后被悄悄改回去。
 *
 * 运行：node --test tests/i18n.test.mjs（或 pnpm test 一起跑全部用例）
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

/** 项目根目录（本文件在 tests/ 下）。 */
const ROOT = fileURLToPath(new URL('..', import.meta.url));
/** 四种界面语言。 */
const LOCALES = ['zh', 'en', 'ja', 'ko'];
/** 语言词条目录。 */
const LOCALES_DIR = path.join(ROOT, 'app', 'i18n', 'locales');

/**
 * 读取一种语言的字典。
 * @param {string} code 语言码
 */
function loadDict(code) {
    return JSON.parse(readFileSync(path.join(LOCALES_DIR, `${code}.json`), 'utf8'));
}

/** 四语字典，按语言码索引。 */
const DICTS = Object.fromEntries(LOCALES.map((code) => [code, loadDict(code)]));

/**
 * 把嵌套字典拍平成「dot.path -> 值」。
 * @param {unknown} node 子树
 * @param {string} prefix 路径前缀
 * @returns {Record<string, string>}
 */
function flatten(node, prefix = '') {
    /** @type {Record<string, string>} */
    const leaves = {};
    for (const [key, value] of Object.entries(node)) {
        const dotPath = prefix ? `${prefix}.${key}` : key;
        if (value !== null && typeof value === 'object') Object.assign(leaves, flatten(value, dotPath));
        else leaves[dotPath] = String(value);
    }
    return leaves;
}

/** 四语拍平后的字典。 */
const FLAT = Object.fromEntries(LOCALES.map((code) => [code, flatten(DICTS[code])]));

/**
 * 取出一个消息里的命名插值占位符（`{name}` -> name），已排序。
 * @param {string} value 消息文本
 */
function placeholdersOf(value) {
    return [...String(value).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
}

/** CJK 表意文字连续串（英文词条里一个都不许有）。 */
const CJK_RUN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;

/**
 * 任何语言里都可能合法出现的词条片段：语言切换器上的语言名（简体中文 / 日本語 / 한국어）
 * 必须用各自语言书写，所以对 en 的「无 CJK」规则做白名单。
 */
const ALLOWED_TOKENS = ['简体中文', '中文', '日本語', '한국어'];

/**
 * 先把白名单片段抹成空格，再找 CJK 串。
 * @param {string} value 词条值
 */
function cjkRunsIn(value) {
    let text = String(value);
    for (const token of ALLOWED_TOKENS) text = text.split(token).join(' ');
    return text.match(CJK_RUN) ?? [];
}

/**
 * 简体专用字集合（数据文件一行一个字，# 为注释）。
 * 收录标准写在文件头部：日本新字体与简体同形的字不收，避免把正常日文误判成漏翻。
 */
const SIMPLIFIED_ONLY = (() => {
    const raw = readFileSync(path.join(ROOT, 'tests', 'data', 'simplified-chinese-only.txt'), 'utf8');
    const chars = raw
        .split('\n')
        .filter((line) => !line.trim().startsWith('#'))
        .join('');
    const set = new Set([...chars].filter((char) => /\S/.test(char)));
    assert.ok(set.size > 50, '简体专用字表为空或过小');
    return set;
})();

/**
 * 找出日文 / 韩文词条里混进来的简体专用字。
 * @param {string} value 词条值
 */
function simplifiedOnlyIn(value) {
    let text = String(value);
    for (const token of ALLOWED_TOKENS) text = text.split(token).join(' ');
    return [...new Set([...text].filter((char) => SIMPLIFIED_ONLY.has(char)))].sort();
}

/**
 * 递归收集某个目录下的源码文件。
 * @param {string} dir 目录
 * @param {string[]} extensions 需要的扩展名
 * @returns {string[]}
 */
function collectSources(dir, extensions) {
    /** @type {string[]} */
    const files = [];
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) files.push(...collectSources(full, extensions));
        else if (extensions.some((ext) => entry.endsWith(ext))) files.push(full);
    }
    return files;
}

/**
 * 相对项目根的路径（测试输出更易读）。
 * @param {string} file 绝对路径
 */
const rel = (file) => path.relative(ROOT, file);

/** app/ 下的 Vue 组件与 TS 源码（组件静态 key 检查的范围）。 */
const APP_SOURCES = collectSources(path.join(ROOT, 'app'), ['.vue', '.ts']);

describe('i18n 四语 key parity', () => {
    it('en / ja / ko 与 zh 的扁平化 key 结构完全一致', () => {
        const reference = Object.keys(FLAT.zh).sort();
        for (const code of LOCALES) {
            assert.deepEqual(Object.keys(FLAT[code]).sort(), reference, `${code}.json 的 key 结构与 zh 不一致`);
        }
    });

    it('四语的根命名空间一致', () => {
        const reference = Object.keys(DICTS.zh).sort();
        for (const code of LOCALES) {
            assert.deepEqual(Object.keys(DICTS[code]).sort(), reference, `${code}.json 的根命名空间不一致`);
        }
    });

    it('同一 key 的命名插值占位符在四语中一致', () => {
        for (const key of Object.keys(FLAT.zh)) {
            const reference = placeholdersOf(FLAT.zh[key]);
            for (const code of LOCALES) {
                assert.deepEqual(placeholdersOf(FLAT[code][key]), reference, `${code}.json ${key} 的插值占位符不一致`);
            }
        }
    });

    it('所有词条都是非空字符串', () => {
        for (const code of LOCALES) {
            for (const [key, value] of Object.entries(FLAT[code])) {
                assert.equal(typeof value, 'string', `${code}.json ${key} 不是字符串`);
                assert.ok(value.trim().length > 0, `${code}.json ${key} 为空`);
            }
        }
    });
});

describe('i18n 词条语言正确性', () => {
    it('en 值不含 CJK（语言名白名单除外）', () => {
        const violations = Object.entries(FLAT.en)
            .map(([key, value]) => ({ key, runs: cjkRunsIn(value) }))
            .filter((entry) => entry.runs.length > 0)
            .map((entry) => `en ${entry.key}: ${entry.runs.join(' ')}`);
        assert.deepEqual(violations, []);
    });

    it('ja / ko 值不含简体中文专用字', () => {
        /** @type {string[]} */
        const violations = [];
        for (const code of ['ja', 'ko']) {
            for (const [key, value] of Object.entries(FLAT[code])) {
                const offenders = simplifiedOnlyIn(value);
                if (offenders.length > 0) violations.push(`${code} ${key}: ${offenders.join('')}`);
            }
        }
        assert.deepEqual(violations, []);
    });

    it('zh 词条确实含中文（防止整份文件被复制成英文）', () => {
        const withCjk = Object.values(FLAT.zh).filter((value) => cjkRunsIn(value).length > 0).length;
        assert.ok(withCjk >= 20, `zh.json 只有 ${withCjk} 条含中文，疑似未翻译`);
    });
});

describe('i18n 组件静态 key 可解析', () => {
    // 静态 t('key') / tm('key')：lookbehind 排除 emit('x') / parseInt('1') 这类同形调用，
    // 引号内的字符集只匹配字面 key（模板字符串 / 变量属于动态 key，另行检查）。
    const STATIC_T_RE = /(?<![A-Za-z0-9_])t\(\s*['"]([A-Za-z0-9_.-]+)['"]/g;
    const STATIC_TM_RE = /(?<![A-Za-z0-9_])tm\(\s*['"]([A-Za-z0-9_.-]+)['"]/g;

    it('组件 / 组合式里的静态 t()、tm() 键在四语里都存在', () => {
        /** @type {string[]} */
        const violations = [];
        let checked = 0;
        for (const file of APP_SOURCES) {
            const source = readFileSync(file, 'utf8');
            const keys = [
                ...[...source.matchAll(STATIC_T_RE)].map((match) => match[1]),
                ...[...source.matchAll(STATIC_TM_RE)].map((match) => match[1]),
            ];
            for (const key of keys) {
                checked += 1;
                for (const code of LOCALES) {
                    if (!(key in FLAT[code])) violations.push(`${rel(file)}: ${key}（${code} 缺失）`);
                }
            }
        }
        assert.deepEqual(violations, []);
        assert.ok(checked >= 30, `只检查到 ${checked} 个静态 key，疑似扫描失效`);
    });

    it('数据模型里的 labelKey / hintKey（动态 key）在四语里都存在', () => {
        // DURATIONS / REPEAT_MARK_META 是模块级常量，不能裸调 vue-i18n，所以它们只存词条 key；
        // 这些 key 是运行时拼进去的（t(meta.labelKey)），静态扫描看不到，必须单独钉住。
        const source = readFileSync(path.join(ROOT, 'app', 'composables', 'score.ts'), 'utf8');
        const keys = [...source.matchAll(/(?:labelKey|hintKey):\s*'([A-Za-z0-9_.-]+)'/g)].map((match) => match[1]);
        assert.ok(keys.length >= 14, `score.ts 里只找到 ${keys.length} 个 key`);
        const violations = [];
        for (const key of keys) {
            for (const code of LOCALES) {
                if (!(key in FLAT[code])) violations.push(`${key}（${code} 缺失）`);
            }
        }
        assert.deepEqual(violations, []);
    });
});

describe('i18n 覆盖范围：源码里不再有写死的中文文案', () => {
    /**
     * 去掉注释，只留下真正会渲染 / 执行的部分。
     * 行注释里可能出现 `;// 说明` / `{// 说明` 这类紧贴代码的写法，所以不能只认行首的 `//`；
     * `://` 里的斜杠属于 URL / 协议，不当前缀处理。
     * @param {string} source 源码
     */
    function stripComments(source) {
        return source
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(/\/\*[\s\S]*?\*\//g, ' ')
            .replace(/(?<!:)\/\/[^\n]*/g, ' ');
    }

    it('app/ 下 .vue / .ts 的注释之外没有 CJK 文案（语言名白名单除外）', () => {
        /** @type {string[]} */
        const violations = [];
        for (const file of APP_SOURCES) {
            const source = stripComments(readFileSync(file, 'utf8'));
            const lines = source.split('\n');
            lines.forEach((line, index) => {
                // 语言切换器上的语言名必须用各自语言书写，属于允许出现的 CJK
                let scrubbed = line;
                for (const token of ALLOWED_TOKENS) scrubbed = scrubbed.split(token).join(' ');
                const runs = scrubbed.match(CJK_RUN);
                if (runs) violations.push(`${rel(file)}:${index + 1} ${runs.join(' ')}`);
            });
        }
        assert.deepEqual(violations, []);
    });
});

describe('i18n 工程范式（与 Sherry 客户端一致）', () => {
    const nuxtConfig = readFileSync(path.join(ROOT, 'nuxt.config.ts'), 'utf8');
    const localeSwitch = readFileSync(path.join(ROOT, 'app', 'composables', 'useLocaleSwitch.ts'), 'utf8');
    const appVue = readFileSync(path.join(ROOT, 'app', 'app.vue'), 'utf8');

    it('nuxt.config.ts：no_prefix + defaultLocale en + 关闭浏览器语言探测', () => {
        assert.match(nuxtConfig, /strategy:\s*'no_prefix'/, 'strategy 必须是 no_prefix（URL 不带语言前缀）');
        assert.match(nuxtConfig, /defaultLocale:\s*'en'/, 'defaultLocale 必须是 en');
        assert.match(nuxtConfig, /detectBrowserLanguage:\s*false/, 'detectBrowserLanguage 必须关闭');
        assert.match(nuxtConfig, /langDir:\s*'\.\.\/app\/i18n\/locales'/, 'langDir 指向 app/i18n/locales');
    });

    it('nuxt.config.ts：声明的四种语言与词条文件一一对应', () => {
        for (const code of LOCALES) {
            assert.match(nuxtConfig, new RegExp(`code:\\s*'${code}'`), `缺少语言 ${code}`);
            assert.match(nuxtConfig, new RegExp(`file:\\s*'${code}\\.json'`), `缺少词条文件 ${code}.json`);
        }
    });

    it('语言名用各自语言书写，偏好 cookie key 为 i18n_redirected', () => {
        for (const name of ['简体中文', 'English', '日本語', '한국어']) {
            assert.ok(localeSwitch.includes(`name: '${name}'`), `LOCALE_OPTIONS 缺少语言名 ${name}`);
        }
        assert.match(localeSwitch, /LOCALE_PREF_COOKIE\s*=\s*'i18n_redirected'/);
        // 切换必须既 setLocale 又写 cookie：只切不写，刷新就回到默认语言
        assert.match(localeSwitch, /await setLocale\(code\)/);
        assert.match(localeSwitch, /preference\.value = code/);
    });

    it('app.vue 启动恢复：cookie 优先，其次浏览器语言，最后 en', () => {
        assert.ok(appVue.includes('LOCALE_PREF_COOKIE'), 'app.vue 必须读同一个偏好 cookie');
        assert.match(appVue, /navigator\.language/, 'app.vue 必须匹配浏览器语言');
        assert.match(appVue, /DEFAULT_LOCALE[^\n]*=\s*'en'/, '兜底语言必须是 en');
        // cookie 分支必须在浏览器语言分支之前
        const cookieAt = appVue.indexOf('toLocaleCode(preference.value)');
        const browserAt = appVue.indexOf('navigator.language');
        assert.ok(cookieAt >= 0 && browserAt > cookieAt, 'cookie 必须优先于浏览器语言');
    });
});
