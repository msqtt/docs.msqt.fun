import fs from 'node:fs';
import { connect, sleep } from './cdp.mjs';

const DOC = '/tmp/xpmd-hl-audit.md';
const blocks = {
  bash: '#!/usr/bin/env bash\nset -euo pipefail\n# 同步标签\ncd tag-scripts\nfor f in *.md; do\n  echo "$f" --dry-run\ndone\nmise run sync  # 幂等\n',
  shell: '$ mise run dry-run\n$ ls -la | grep md\n',
  yaml: '# 规则\nrules:\n  - name: prod-vsw\n    match: { cidr: "172.16.0.0/12", env: prod }\n    tags: &t { team: net, count: 3, enabled: true }\n    alias: *t\n    note: !!str hello\n',
  json: '{\n  "name": "docs",\n  "count": 3,\n  "ok": true,\n  "nested": { "cidr": "10.0.0.0/8" }\n}\n',
  javascript: '// save\nconst re = /^\\/md\\//i;\nexport async function save(content, baseMtime = 0) {\n  const res = await fetch(`/api/file?t=${Date.now()}`);\n  if (res.status === 409) return confirm("overwrite?");\n  return res.json();\n}\nclass Store extends Map {}\n',
  typescript: 'interface Rule { name: string; cidr: string }\nenum Env { Prod = "prod" }\nexport const parse = (s: string): Rule => JSON.parse(s) as Rule;\n',
  python: 'import os\n@decorator\ndef bliss(hill: str = "green") -> str:\n    """docstring."""\n    sky = f"#3f8fe0 over {hill}"\n    return sky  # comment\n',
  java: '@Override\npublic class Main extends Base {\n  private static final int N = 3;\n  public static void main(String[] args) { System.out.println("hi"); }\n}\n',
  go: 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("hello", 42) // comment\n}\n',
  rust: 'fn main() {\n    let mut v: Vec<i32> = vec![1, 2];\n    println!("{:?}", v); // macro\n}\n',
  css: '/* theme */\n@media (max-width: 860px) {\n  .code-window pre { background: #000; color: silver; }\n  #toolbar { flex-wrap: wrap; }\n}\n',
  html: '<!DOCTYPE html>\n<!-- comment -->\n<div class="window" data-x="1">\n  <img src="a.png" alt="x" />\n</div>\n',
  sql: 'SELECT name, cidr FROM rules WHERE env = \'prod\' AND n > 3; -- comment\n',
  diff: '--- a/rules.yaml\n+++ b/rules.yaml\n@@ -1,2 +1,2 @@\n-old: value\n+new: value\n',
  ini: '; comment\n[section]\nkey = value\nnum = 42\n',
  lua: '-- comment\nlocal function f(x) return x .. "s" end\nprint(f(1))\n',
  makefile: '# comment\nbuild:\n\tgo build -o bin/app ./...\n',
  markdown: '# Title\n\n**bold** and [link](https://x.y) and `code`\n\n- item\n',
  perl: 'my $x = 3; # comment\nprint "hello\\n";\n',
  php: '<?php\nfunction f($x) { return $x . "s"; } // comment\n',
  r: 'x <- c(1, 2) # comment\nprint(mean(x))\n',
  ruby: 'def f(x) = x.to_s # comment\nputs "hi"\n',
  scss: '$face: #ece9d8;\n.window { background: $face; &:hover { color: red; } }\n',
  swift: 'let x = 3 // comment\nfunc f(s: String) -> String { return s }\n',
  kotlin: 'val x = 3 // comment\nfun f(s: String): String = s\n',
  c: '#include <stdio.h>\nint main(void) { printf("hi %d", 3); /* c */ return 0; }\n',
  cpp: '#include <vector>\nint main() { std::vector<int> v{1}; auto x = v.size(); // cpp\n}\n',
  csharp: 'using System;\nclass P { static void Main() { Console.WriteLine("hi"); } } // cs\n',
  xml: '<?xml version="1.0"?>\n<rule name="x"><cidr>10.0.0.0/8</cidr></rule>\n',
  powershell: 'Get-ChildItem -Path . -Filter *.md | ForEach-Object { $_.Name } # ps\n',
  plaintext: 'plain text no highlight 123\n'
};
fs.writeFileSync(DOC, Object.entries(blocks).map(([l, c]) => '```' + l + '\n' + c + '```\n').join('\n'));

const p = await connect();
await p.send('Browser.grantPermissions', { permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'], origin: 'http://127.0.0.1:8787' });
await p.viewport(1440, 900);
await p.goto('http://127.0.0.1:8787/md/tmp/xpmd-hl-audit.md');
await p.waitFor(`document.querySelectorAll('.code-window').length >= ${Object.keys(blocks).length}`, 20000);
await sleep(800);

const audit = await p.eval(`(() => {
  const lum = (c) => { const [r, g, b] = c.match(/\\d+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05); };
  const bg = 'rgb(0, 0, 0)';
  const bad = [], colors = new Set(), classes = new Set();
  document.querySelectorAll('.code-window pre code').forEach((code) => {
    const base = getComputedStyle(code).color;
    if (ratio(base, bg) < 4.5) bad.push({ cls: '(base)', color: base, ratio: +ratio(base, bg).toFixed(2) });
    code.querySelectorAll('span[class]').forEach((s) => {
      const c = getComputedStyle(s).color;
      colors.add(c);
      s.className.split(/\\s+/).filter(x => x.startsWith('hljs-')).forEach(x => classes.add(x));
      const r = ratio(c, bg);
      if (r < 4.5) bad.push({ cls: s.className, color: c, ratio: +r.toFixed(2), text: s.textContent.slice(0, 24) });
    });
  });
  return {
    windows: document.querySelectorAll('.code-window').length,
    langs: [...document.querySelectorAll('.code-lang')].map(e => e.textContent),
    distinctColors: colors.size,
    distinctClasses: classes.size,
    bad
  };
})()`);
console.log('AUDIT', JSON.stringify({ windows: audit.windows, distinctColors: audit.distinctColors, distinctClasses: audit.distinctClasses, badCount: audit.bad.length }, null, 1));
if (audit.bad.length) console.log('BAD', JSON.stringify(audit.bad.slice(0, 20), null, 1));
const missing = Object.keys(blocks).filter(l => !audit.langs.includes(l));
console.log('MISSING LANG WINDOWS', JSON.stringify(missing));

// 复制按钮（新标题栏上）仍可用
await p.clickSel('.code-window .code-copy');
await sleep(500);
const clip = await p.eval(`navigator.clipboard.readText().then(t => t.slice(0, 20)).catch(e => 'ERR ' + e.message)`);
const balloon = await p.eval(`!!document.querySelector('#balloon-root .balloon')`);
console.log('COPY', JSON.stringify({ clip, balloon }));

// 截图：bash / yaml / python 控制台
for (const [lang, file] of [['bash', '/tmp/xpmd-hl-bash.png'], ['yaml', '/tmp/xpmd-hl-yaml.png'], ['python', '/tmp/xpmd-hl-python.png'], ['javascript', '/tmp/xpmd-hl-js.png']]) {
  await p.eval(`(() => { const w = [...document.querySelectorAll('.code-window')].find(w => w.querySelector('.code-lang').textContent === '${lang}'); w.scrollIntoView({ block: 'center' }); })()`);
  await sleep(350);
  await p.shot(file);
}
console.log('ERRORS', JSON.stringify(p.errors()));
await p.close();
fs.unlinkSync(DOC);
const ok = audit.bad.length === 0 && missing.length === 0 && audit.distinctColors >= 10 && balloon;
console.log(ok ? 'ALL PASS' : 'FAIL');
process.exit(ok ? 0 : 1);