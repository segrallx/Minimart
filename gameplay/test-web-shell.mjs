import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const finisher = fileURLToPath(new URL('../scripts/finish_web.py', import.meta.url));

const deployScripts = fileURLToPath(new URL('../scripts', import.meta.url));

const settings = {
  CocosEngine: '3.8.6',
  screen: { exactFitScreen: false, designResolution: { width: 1280, height: 720, policy: 4 } },
  launch: { launchScene: 'db://assets/scenes/Store01_Classic.scene' },
  assets: {
    preloadBundles: [{ bundle: 'resources' }, { bundle: 'main' }],
    projectBundles: ['internal', 'resources', 'main'],
    bundleVers: { resources: 'fixture-version' },
    server: '',
  },
  scripting: { scriptPackages: ['../src/chunks/bundle.js'] },
};

const originalHtml = [
  '<!DOCTYPE html><html><head><title>Cocos Creator | MiniMart</title>',
  '<meta name="viewport" content="width=device-width,user-scalable=no,initial-scale=1,',
  'minimum-scale=1,maximum-scale=1,minimal-ui=true"/>',
  '<meta name="screen-orientation" content="portrait"/></head><body>',
  '<h1 class="header">MiniMart</h1>',
  '<div id="GameDiv" cc_exact_fit_screen="false" style="width: 1280px; height: 960px;">',
  '<div id="Cocos3dGameContainer"><canvas id="GameCanvas" width="1280" height="960"></canvas>',
  '</div></div>\n    <p class="footer">原构建页脚</p>',
  '<script>System.import("./index.js")</script></body></html>',
].join('');

/** 把真实脚本作用域限制到含空格的临时构建目录，避免回归改动当前可试玩发布包。 */
function fixture(t, html = originalHtml) {
  const web = mkdtempSync(join(tmpdir(), 'minimart web shell '));

  t.after(
    /** 用例结束仅删除自身临时目录，不触碰项目资产。 */ () =>
      rmSync(web, { recursive: true, force: true }),
  );

  mkdirSync(join(web, 'src'));
  writeFileSync(join(web, 'index.html'), html);
  writeFileSync(join(web, 'src/settings.json'), JSON.stringify(settings));

  return {
    web,
    /** 通过与 build.command 相同的 Python 入口运行，只用 --web 注入待处理目录。 */
    run() {
      execFileSync('python3', [finisher, '--web', web], { encoding: 'utf8' });
    },
    /** 原样读取生成内容，确保幂等断言也覆盖空白与属性重复。 */
    read(name) {
      return readFileSync(join(web, name), 'utf8');
    },
  };
}

test(
  '满屏发布同时启用两处 exactFitScreen，完整保留场景、资源包和设计尺寸',
  /** 修复应回到 BrowserWindow 自动投影链，不靠改设计分辨率或删资源配置绕过。 */ (t) => {
    const web = fixture(t);

    web.run();
    const actual = JSON.parse(web.read('src/settings.json'));
    const expected = structuredClone(settings);

    expected.screen.exactFitScreen = true;
    assert.deepEqual(actual, expected);
    const html = web.read('index.html');

    assert.match(html, /<div\s+id="GameDiv"\s+cc_exact_fit_screen="true"/);
    assert.match(html, /viewport-fit=cover/);
    assert.match(html, /apple-mobile-web-app-status-bar-style/);

    const manifestUrl =
      'http://dp5/myminimart/releases/20261130T015407Z-b4ebb1766046/app.webmanifest';

    const app = JSON.parse(web.read('app.webmanifest'));

    assert.equal(app.display, 'standalone');
    assert.equal(new URL(app.start_url, manifestUrl).pathname, '/myminimart/');
    assert.equal(new URL(app.start_url, manifestUrl).search, '?home=1');
    assert.equal(new URL(app.scope, manifestUrl).pathname, '/myminimart/');
    assert.doesNotMatch(html, /screen-orientation|class="header"|class="footer"/);
    assert.match(html, /height="720"/);
    assert.match(html, /<progress max="100" aria-label="加载进度"><\/progress>/);
    assert.match(html, /data-loading-stage role="status"/);
    assert.match(html, /data-loading-retry hidden/);
    assert.match(web.read('style.css'), /#mm-loading\[hidden\]/);
    assert.match(html, /System\.import\("\.\/index\.js"\)/);

    assert.match(
      web.read('style.css'),
      /#GameDiv\{[^}]*width:100%!important;height:100%!important/,
    );
  },
);

test(
  '重复处理构建包不重复插入加载层，所有输出保持字节幂等',
  /** 修复前重复执行会累积 mm-loading，现回归使用同一真实脚本连续运行验证。 */ (t) => {
    const web = fixture(t);

    web.run();

    const first = ['index.html', 'src/settings.json', 'style.css', 'app.webmanifest'].map(
      /** 保存首次输出，以同时核对 HTML、设置和 CSS 的重复处理结果。 */ (name) => web.read(name),
    );

    web.run();
    web.run();

    const final = ['index.html', 'src/settings.json', 'style.css', 'app.webmanifest'].map(
      /** 再读完整文件，避免只数加载层却漏掉其余设置漂移。 */ (name) => web.read(name),
    );

    assert.deepEqual(final, first);
    assert.equal((final[0].match(/id="mm-loading"/g) || []).length, 1);
    assert.equal((final[0].match(/cc_exact_fit_screen="true"/g) || []).length, 1);
  },
);

test(
  '缺失 HTML 满屏属性时补齐，保留既有加载层及 body 属性',
  /** 兼容已有外壳再次发布，单引号加载层也必须识别为同一个现存元素。 */ (t) => {
    const existing = originalHtml
      .replace(' cc_exact_fit_screen="false"', '')
      .replace('<body>', '<body class="published"><div id=\'mm-loading\'>保留此加载提示</div>');

    const web = fixture(t, existing);

    web.run();
    web.run();
    const html = web.read('index.html');

    assert.match(html, /cc_exact_fit_screen="true"/);
    assert.match(html, /<body class="published">/);
    assert.match(html, /<div id='mm-loading'>保留此加载提示<\/div>/);
    assert.equal((html.match(/\bid=['"]mm-loading['"]/g) || []).length, 1);
    assert.equal(JSON.parse(web.read('src/settings.json')).screen.exactFitScreen, true);
  },
);

test(
  'iPhone 安装链接停在固定入口，从主屏幕打开则进入当前版本',
  /** 覆盖普通导航、浏览器安装和主屏幕启动；从稳定入口保存，不锁死发布版本。 */
  () => {
    const release = '20261130T015407Z-b4ebb1766046';

    const html = execFileSync(
      'python3',
      [
        '-c',
        'from deploy_static import marker; import sys; print(marker(sys.argv[1], True).decode())',
        release,
      ],
      { cwd: deployScripts, encoding: 'utf8' },
    );

    assert.match(html, /rel="manifest"/);
    assert.match(html, /apple-mobile-web-app-capable/);

    const scripts = [...html.matchAll(/<script>(.*?)<\/script>/g)];
    const script = scripts[0][1];

    /** 模拟浏览器与主屏幕两套显示模式，捕获固定入口实际跳转而非猜测脚本意图。 */
    function run(search, standalone = false, displayMode = false) {
      let redirect;
      const link = {};

      const context = {
        URLSearchParams,
        navigator: { standalone },
        /** 模拟由浏览器报告的独立窗口显示模式。 */
        matchMedia: () => ({ matches: displayMode }),
        document: {
          /** 安装页链接接收保留的关卡参数与锚点。 */
          getElementById: () => link,
        },
        location: {
          search,
          hash: '#test',
          /** 捕获同源版本跳转目标，不打开任何实际页面。 */
          replace: (url) => {
            redirect = url;
          },
        },
      };

      runInNewContext(script + scripts[1][1], context);

      return { redirect, href: link.href };
    }

    const past = 'releases/' + release + '/?scene=store01-big#test';

    assert.deepEqual(run('?home=1&scene=store01-big'), { redirect: undefined, href: past });
    assert.equal(run('?scene=store01-big').redirect, past);
    assert.equal(run('?home=1&scene=store01-big', true).redirect, past);
    assert.equal(run('?home=1&scene=store01-big', false, true).redirect, past);
  },
);
