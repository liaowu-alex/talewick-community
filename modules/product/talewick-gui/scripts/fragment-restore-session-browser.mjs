/** Exercise in-session transitions the normal modal prevents a user from triggering directly. */
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const root = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: {resolveDir: root, loader: 'tsx', contents: `
    import {StrictMode, useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import {FragmentRestorePreview} from './src/features/FragmentRestorePreview.tsx';
    import {prepareFragmentRestore} from './src/model/fragment-restore.ts';
    import {createProject} from './src/model/seed.ts';
    const chapter = body => ({id:'chapter', title:'同名', body});
    const plan = prepareFragmentRestore({
      ...createProject('合成会话'), messages:[], pendingEdits:[], chapters:[chapter('甲今天回去。')],
      versions:[{id:'version', label:'存稿', date:'', chapters:[chapter('乙今天回来。')]}]
    }, 'version');
    function Harness() {
      const [source, setSource] = useState(plan);
      const [cursor, setCursor] = useState(undefined);
      function locate(text, start, number) {
        setSource({...plan, scopeChapterId:'chapter'});
        setCursor({chapterId:'chapter', side:'current', text, start, number});
      }
      const [blocked, setBlocked] = useState(false);
      const [attempts, record] = useState([]);
      return <>
        <button onClick={() => locate('甲今天回去', 0, 1)}>跨两处定位</button>
        <button onClick={() => locate('甲今天回去', 0, 2)}>错误序号定位</button>
        <button onClick={() => setSource(plan)}>返回普通恢复</button>
        <button onClick={() => setBlocked(value => !value)}>切换阻断</button>
        <button onClick={() => setSource({...source,source:{...source.source,chapters:[chapter('丙今天回来。')]}})}>同源更新</button>
        <button onClick={() => setSource({...source,chapters:[chapter('过'.repeat(500001))]})}>模拟超限</button>
        <output data-testid="attempts">{JSON.stringify(attempts)}</output>
        <FragmentRestorePreview plan={source} occurrence={source.scopeChapterId ? cursor : undefined} sourceNumber={1} blocked={blocked} onCancel={() => {}}
          onConfirm={indices => {
            const copy = [...indices];
            record(previous => [...previous, copy]);
            if (!attempts.length) {indices.pop(); throw new Error('synthetic');}
            return {ok:true};
          }}/>
      </>;
    }
    createRoot(document.getElementById('root')).render(<StrictMode><Harness/></StrictMode>);
  `},
  alias: {'@': path.join(root, 'src')}, loader: {'.css':'empty'}, jsx:'automatic',
  define: {'import.meta.env.BASE_URL':'"/"'}, bundle:true, platform:'browser', format:'iife', write:false,
});
const pw = process.env.TALEWICK_PLAYWRIGHT_MODULE
  ? await import(pathToFileURL(path.resolve(process.env.TALEWICK_PLAYWRIGHT_MODULE))) : await import('playwright');
const browser = await pw.chromium.launch({headless:true, executablePath:process.env.TALEWICK_BROWSER_EXECUTABLE || undefined});
try {
  const page = await browser.newPage();
  const errors = [], requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {if (message.type() === 'error') errors.push(message.text());});
  await page.route('**/*', route => {requests.push(route.request().url()); return route.abort();});
  await page.setContent('<html lang="zh"><body><main id="root"></main></body></html>');
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  page.setDefaultTimeout(5000);
  const button = name => page.getByRole('button', {name, exact:true});
  const click = name => button(name).click();
  const choose = async () => {await click('全选差异'); await click('预览恢复后全文');};
  const boxes = page.getByRole('checkbox');
  const preview = button('预览恢复后全文'), confirm = button('确认恢复并保存');
  const attempts = async () => JSON.parse(await page.getByTestId('attempts').textContent());
  await click('跨两处定位');
  assert.equal(await boxes.count(), 2);
  assert.ok(await preview.isDisabled());
  assert.deepEqual(await page.locator('mark[data-fragment-hit]').allTextContents(), ['甲今天回去', '甲今天回去']);
  await click('全选筛选结果');
  await click('预览恢复后全文');
  await click('错误序号定位');
  assert.equal(await confirm.count(), 0);
  assert.equal(await boxes.count(), 0);
  assert.match(await page.getByRole('alert').textContent(), /定位/);
  assert.ok(await preview.isDisabled());
  await click('跨两处定位');
  assert.ok(await preview.isDisabled());
  await click('全选筛选结果');
  await click('切换阻断');
  assert.equal(await boxes.count(), 0);
  assert.equal(await page.getByRole('region', {name:'命中定位'}).count(), 0);
  await click('切换阻断');
  assert.ok(await preview.isDisabled());
  assert.deepEqual(await attempts(), []);
  await click('返回普通恢复');
  await choose();
  assert.deepEqual(await page.locator('[data-change-index]').allTextContents(), ['乙', '来']);
  await click('切换阻断');
  assert.equal(await confirm.count(), 0);
  assert.equal(await boxes.count(), 0);
  assert.equal(await page.locator('[data-fragment-text]').count(), 0);
  await click('切换阻断');
  assert.ok(await preview.isDisabled(), 'lifting a block cannot revive old selections');
  await choose();
  await click('同源更新');
  assert.equal(await confirm.count(), 0);
  assert.ok(await preview.isDisabled());
  assert.deepEqual(await attempts(), []);
  await choose();
  assert.deepEqual(await page.locator('[data-change-index]').allTextContents(), ['丙', '来']);
  await confirm.click();
  await page.getByRole('alert').waitFor();
  assert.deepEqual(await attempts(), [[0, 1]]);
  await confirm.evaluate(el => {el.click(); el.click();});
  assert.deepEqual(await attempts(), [[0, 1], [0, 1]]);
  assert.ok(await confirm.isDisabled());
  await click('模拟超限');
  assert.match(await page.getByRole('alert').textContent(), /500000/);
  assert.ok(await preview.isDisabled());
  assert.equal(await boxes.count(), 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(requests, []);
  console.log('PASS fragment restore StrictMode: block, same-ID drift, retry, duplicate confirm, excessive input');
} finally {
  await browser.close();
}
