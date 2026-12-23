/* PIETRO.WORKS · PDF REPORT RUNTIME
   Runs in the page before headless Chrome prints. No build step, no data model.
   1. ?theme=dark|light and ?format=a4|letter override the <html> attributes.
   2. Fills empty <header class="top"> and <footer class="foot"> from <html data-*>.
   3. Numbers pages ("03 / 12") on every .foot .pg.
   4. Colours <pre data-lang> blocks (prompt, sql, python, bash, js, json).
   5. Flags pages whose .body overflows: data-overflow on the .page, and a
      #pdf-report-qa JSON node that build.sh reads from --dump-dom. ?debug=1 outlines them. */
(function () {
  const html = document.documentElement;
  const q = new URLSearchParams(location.search);
  if (q.get('theme')) html.dataset.theme = q.get('theme');
  if (!html.dataset.theme) html.dataset.theme = 'dark';
  if (q.get('debug')) html.dataset.debug = '1';

  const format = q.get('format') || html.dataset.format || 'a4';
  if (format === 'letter') {
    html.style.setProperty('--page-w', '215.9mm');
    html.style.setProperty('--page-h', '279.4mm');
    const s = document.createElement('style');
    s.textContent = '@page{size:215.9mm 279.4mm;margin:0}';
    document.head.appendChild(s);
  }

  const d = html.dataset;
  const site = d.site || 'pietro.works';
  const li = d.linkedin || 'linkedin.com/in/pietro-works';
  const pages = [...document.querySelectorAll('.page')];
  const total = String(pages.length).padStart(2, '0');

  pages.forEach((pg, i) => {
    const top = pg.querySelector('.top');
    if (top && !top.children.length) {
      top.innerHTML = `<div class="brand">Pietro<sup>works</sup></div><div class="topnote">${top.dataset.note || d.note || ''}</div>`;
    }
    const foot = pg.querySelector('.foot');
    if (foot && !foot.children.length) {
      foot.innerHTML = `<span>${d.doc || ''}</span><span class="mid"><a href="https://${site}"><b>${site}</b></a> · <a href="https://www.${li}">${li}</a></span><span class="pg"></span>`;
    }
    const n = pg.querySelector('.foot .pg');
    if (n) n.innerHTML = `${String(i + 1).padStart(2, '0')} <i>/ ${total}</i>`;
  });

  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Rules must use non-capturing groups only: the matcher maps capture group N to rule N.
  const RULES = {
    sql: [['c', /--[^\n]*/], ['s', /'[^'\n]*'/], ['k', /\b(?:CREATE|TABLE|PRIMARY|KEY|NOT|NULL|SELECT|FROM|WHERE|GROUP|BY|ORDER|INSERT|INTO|VALUES|UPDATE|SET|JOIN|ON|AS|AND|OR|LIMIT|WITH)\b/], ['f', /\b(?:TEXT|TIMESTAMP|NUMERIC|BOOLEAN|INT|INTEGER|REAL|COUNT|SUM|AVG)\b/], ['n', /\b\d+(?:[.,]\d+)?\b/]],
    python: [['c', /#[^\n]*/], ['s', /"[^"\n]*"|'[^'\n]*'/], ['k', /\b(?:from|import|def|return|class|if|else|elif|for|in|while|with|as|True|False|None|lambda|try|except)\b/], ['n', /\b\d+(?:\.\d+)?\b/]],
    js: [['c', /\/\/[^\n]*/], ['s', /"[^"\n]*"|'[^'\n]*'|`[^`]*`/], ['k', /\b(?:const|let|var|function|return|import|from|export|await|async|if|else|for|of|new|true|false|null)\b/], ['n', /\b\d+(?:\.\d+)?\b/]],
    json: [['s', /"[^"\n]*"(?=\s*:)/], ['f', /"[^"\n]*"/], ['n', /\b-?\d+(?:\.\d+)?\b|\b(?:true|false|null)\b/]],
    bash: [['c', /#[^\n]*/], ['s', /"[^"\n]*"|'[^'\n]*'/], ['k', /(?:^|\s)(?:node|npm|uv|pip|git|cd|ffmpeg|curl|python3?)\b/], ['f', /\s--?[a-z][\w-]*/]],
    prompt: [['k', /\[[^\]\n]+\]/], ['n', /<[A-Z][A-Z0-9_ ]*>/], ['s', /\b[A-Z][A-Z]+:/]],
  };
  document.querySelectorAll('pre[data-lang]').forEach((pre) => {
    const rules = RULES[pre.dataset.lang];
    if (!rules) return;
    const text = pre.textContent;
    const re = new RegExp(rules.map((r) => '(' + r[1].source + ')').join('|'), 'gm');
    let out = '', last = 0, m;
    while ((m = re.exec(text))) {
      if (!m[0]) { re.lastIndex++; continue; }
      out += esc(text.slice(last, m.index));
      const i = m.slice(1).findIndex((x) => x !== undefined);
      out += `<span class="${rules[i][0]}">${esc(m[0])}</span>`;
      last = m.index + m[0].length;
    }
    pre.innerHTML = out + esc(text.slice(last));
  });

  const report = [];
  const check = () => {
    report.length = 0;
    pages.forEach((pg, i) => {
      const body = pg.querySelector('.body');
      const foot = pg.querySelector('.foot');
      if (!body) return;
      let over = body.scrollHeight - body.clientHeight;
      if (foot) {
        const limit = foot.getBoundingClientRect().top - 6;
        body.querySelectorAll('*').forEach((el) => { const b = el.getBoundingClientRect().bottom; if (b - limit > over) over = Math.round(b - limit); });
      }
      if (over > 1) { pg.dataset.overflow = over; report.push({ page: i + 1, overflow_px: Math.round(over) }); }
      else delete pg.dataset.overflow;
    });
    let node = document.getElementById('pdf-report-qa');
    if (!node) { node = document.createElement('script'); node.type = 'application/json'; node.id = 'pdf-report-qa'; document.body.appendChild(node); }
    node.textContent = JSON.stringify({ pages: pages.length, overflow: report });
  };
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(check);
  check();
})();
