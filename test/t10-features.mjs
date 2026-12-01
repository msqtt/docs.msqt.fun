import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect, sleep } from './cdp.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX = path.join(ROOT, 'test', 'fixtures');
const BASE = 'http://127.0.0.1:8787';
const urlFor = (p) => BASE + '/sheets' + p.split('/').map(encodeURIComponent).join('/');

let failures = 0;
function check(name, cond, extra = '') {
  console.log((cond ? 'PASS' : 'FAIL') + ' ' + name + (extra ? ' | ' + extra : ''));
  if (!cond) failures++;
}

const p = await connect();
await p.viewport(1440, 900);
await p.goto(urlFor(path.join(FIX, 'sales.csv')));
await p.waitFor(`document.querySelector('td[data-r="1"][data-c="3"]')?.textContent === '24000'`);

async function put(a1, formula) {
  const m = /^([A-Z]+)(\d+)$/.exec(a1);
  let c = 0;
  for (const ch of m[1]) c = c * 26 + (ch.charCodeAt(0) - 64);
  await p.clickSel(`td[data-r="${+m[2] - 1}"][data-c="${c - 1}"]`);
  await p.type(formula);
  await p.key('Enter', { code: 'Enter' });
  await sleep(120);
  return p.eval(`document.querySelector('td[data-r="${+m[2] - 1}"][data-c="${c - 1}"]')?.textContent`);
}

/* 1. 新增函数 */
const cases = [
  ['F1', '=SUMPRODUCT(C2:C5,D2:D5)', '8930000'],
  ['F2', '=COUNTIFS(A2:A5,"华东",C2:C5,">50")', '2'],
  ['F3', '=SUMIFS(D2:D5,A2:A5,"华东")', '36000'],
  ['F4', '=XLOOKUP("键盘",B2:B5,D2:D5)', '16000'],
  ['F5', '=TEXT(0.25,"0.0%")', '25.0%'],
  ['F6', '=IFS(D2>50000,"高",D2>10000,"中",TRUE,"低")', '中'],
  ['F7', '=DATEDIF(DATE(2024,1,1),DATE(2024,12,31),"m")', '11'],
  ['F8', '=ROUND(PMT(0.05/12,360,-200000),2)', '1073.64'],
  ['F9', '=LARGE(D2:D5,2)', '24000'],
  ['F10', '=TEXTJOIN("-",TRUE,A2:A5)', '华东-华北-华南-华东'],
];
for (const [a1, f, want] of cases) {
  const got = await put(a1, f);
  check(`fn: ${a1} ${f.slice(0, 28)}… = ${want}`, got === want, String(got));
}

/* 2. 公式补全与用法提示 */
await p.clickSel('td[data-r="10"][data-c="5"]');
await p.type('=SUMI');
let ok = await p.waitFor(`!document.querySelector('#fnSuggest').hidden && document.querySelector('#fnSuggest').textContent.includes('SUMIFS')`);
check('ac: 输入 =SUMI 出现补全列表', ok);
const acRows = await p.eval(`[...document.querySelectorAll('#fnSuggest .row b')].map(b => b.textContent)`);
check('ac: 候选含 SUMIF/SUMIFS', acRows.includes('SUMIF') && acRows.includes('SUMIFS'), acRows.join(','));
await p.key('ArrowDown', { code: 'ArrowDown' });
const active = await p.eval(`document.querySelector('#fnSuggest .row.active b')?.textContent`);
check('ac: 方向键切换候选', active === 'SUMIFS', String(active));
await p.key('Tab', { code: 'Tab' });
const edVal = await p.eval(`document.querySelector('#cellEditor').value`);
check('ac: Tab 补全为 =SUMIFS(', edVal === '=SUMIFS(', edVal);
await p.type('D2:D5,');
ok = await p.waitFor(`!document.querySelector('#fnHint').hidden && document.querySelector('#fnHint').textContent.includes('SUMIFS')`);
check('ac: 参数用法提示出现', ok);
const hint = await p.eval(`(() => { const h = document.querySelector('#fnHint'); return { cur: h.querySelector('.cur')?.textContent, n: h.querySelectorAll('.cur').length, desc: h.querySelector('.desc')?.textContent || '' }; })()`);
check('ac: 当前参数高亮（第 2 参）', hint.n === 1 && hint.cur === '区域1', JSON.stringify(hint));
check('ac: 提示含中文说明', hint.desc.length > 0, hint.desc);
await p.shot('/tmp/xpsheets-10-ac.png');
await p.key('Escape', { code: 'Escape' });
await sleep(150);
check('ac: Esc 退出编辑', await p.eval(`document.querySelector('#cellEditor').hidden`));

/* 3. 透视表多字段 */
const setSel = (id, vals) => `(() => { const s = document.getElementById('${id}'); [...s.options].forEach(o => { o.selected = ${JSON.stringify(vals)}.includes(+o.value); }); s.dispatchEvent(new Event('change')); })()`;
const setRange = (v) => `(() => { const i = document.getElementById('pvRange'); i.value = '${v}'; i.dispatchEvent(new Event('change')); })()`;
await p.clickSel('.tb[data-act="pivot"]');
await p.waitFor(`!document.querySelector('#pivotDialog').hidden`);
check('pv: 行字段为多选控件', await p.eval(`document.querySelector('#pvRow').multiple`));
await p.eval(setRange('A1:D5'));
await p.eval(setSel('pvRow', [0, 1]));
await p.eval(setSel('pvVal', [2, 3]));
await p.eval(setSel('pvCol', []));
ok = await p.waitFor(`document.querySelector('#pvPreview thead')?.textContent.includes('求和项:金额')`);
check('pv: 双行字段 + 双值字段预览', ok);
const head1 = await p.eval(`document.querySelector('#pvPreview thead').textContent`);
check('pv: 表头含 地区/产品/销量/金额', ['地区', '产品', '销量', '金额'].every(x => head1.includes(x)), head1);
/* 选中“产品”上移 → 字段顺序变为 产品,地区；再下移还原 */
await p.eval(setSel('pvRow', [1]));
await p.clickSel('[data-pvmove="pvRow:-1"]');
await p.eval(setSel('pvRow', [0, 1]));
const head2 = await p.eval(`[...document.querySelectorAll('#pvPreview thead th')].slice(0, 2).map(t => t.textContent).join(',')`);
check('pv: ↑ 调整字段顺序', head2 === '产品,地区', head2);
await p.eval(setSel('pvRow', [1]));
await p.clickSel('[data-pvmove="pvRow:1"]');
await p.eval(setSel('pvRow', [0, 1]));
const head3 = await p.eval(`[...document.querySelectorAll('#pvPreview thead th')].slice(0, 2).map(t => t.textContent).join(',')`);
check('pv: ↓ 还原字段顺序', head3 === '地区,产品', head3);
await p.clickSel('#pvOk');
ok = await p.waitFor(`document.querySelector('#sheetTabs button[aria-selected="true"]')?.textContent === '透视1'`);
check('pv: 生成透视1', ok);
const pv1 = await p.eval(`(() => { const g = (r, c) => document.querySelector('td[data-r="' + r + '"][data-c="' + c + '"]')?.textContent; return { a2: g(1, 0), b2: g(1, 1), c2: g(1, 2), d2: g(1, 3), a6: g(5, 0), c6: g(5, 2), d6: g(5, 3) }; })()`);
check('pv: 首行 华北/键盘 80/16000（拼音排序）', pv1.a2 === '华北' && pv1.b2 === '键盘' && pv1.c2 === '80.00' && pv1.d2 === '16,000.00', JSON.stringify(pv1));
check('pv: 总计行 305/142000', pv1.a6 === '总计' && pv1.c6 === '305.00' && pv1.d6 === '142,000.00', JSON.stringify(pv1));
await p.shot('/tmp/xpsheets-10-pivot.png');

/* 4. 多列字段 + 刷新兼容 */
await p.clickSel('#sheetTabs [data-idx="0"]');
await p.clickSel('.tb[data-act="pivot"]');
await p.waitFor(`!document.querySelector('#pivotDialog').hidden`);
await p.eval(setRange('A1:D5'));
await p.eval(setSel('pvRow', [0]));
await p.eval(setSel('pvCol', [1]));
await p.eval(setSel('pvVal', [3]));
ok = await p.waitFor(`document.querySelector('#pvPreview thead')?.textContent.includes('耳机')`);
check('pv: 列字段展开预览', ok);
await p.clickSel('#pvOk');
ok = await p.waitFor(`document.querySelector('#sheetTabs button[aria-selected="true"]')?.textContent === '透视2'`);
check('pv: 生成透视2', ok);
await p.clickSel('#sheetTabs [data-idx="0"]');
await p.clickSel('td[data-r="1"][data-c="3"]');
await p.type('30000');
await p.key('Enter', { code: 'Enter' });
await sleep(200);
await p.clickSel('#sheetTabs [data-idx="2"]');
await p.clickSel('.menu[data-menu="data"] .menu-title');
await sleep(200);
await p.clickSel('li[data-act="pivot-refresh"]');
ok = await p.waitFor(`document.querySelector('#statusMsg').textContent.includes('已刷新')`);
check('pv: 透视2 刷新成功', ok);

const errs = p.errors();
check('无页面错误', errs.length === 0, JSON.stringify(errs.slice(0, 5)));
await p.close();
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);