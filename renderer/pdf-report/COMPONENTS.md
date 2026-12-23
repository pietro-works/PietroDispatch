# Components

Every component renders in `showcase.html` with its own class names as the label, so the catalog and the code never disagree. Markup below is the minimum; copy the fuller version from the showcase.

## Text

| Component | Markup | Notes |
|---|---|---|
| Eyebrow | `<div class="eyebrow"><span class="dot"></span>Label</div>` | once per page, above the title |
| Title | `<h2>Title with <span class="hl">one highlight</span></h2>` | one `.hl` per title, the last two or three words |
| Display accent | `<span class="accent">phrase</span>` | covers and back cover only; the page's one glow |
| Lead | `<p class="lead">…</p>` | 15px, under a cover or divider title |
| Section heading | `<h3>`, `<h4>` | inside the body |
| Two-column prose | `<div class="prose"><p>…</p></div>` | report pages; paragraphs never split |
| Pull quote | `<div class="quote">“…”<cite>source</cite></div>` | real, attributable quotes only |
| Label | `<span class="label">` + `.c` `.g` `.p` for cyan, green, violet | mono uppercase metadata |
| Small print | `<p class="small">` | captions, assumptions, scope notes |
| Inline | `<b>`, `<code>`, `<a class="lnk">` | `<code>` for identifiers and commands |
| Chip, tag | `<span class="chip">`, `<i class="tag">` | group chips in `<div class="inline">` |

## Containers

| Component | Markup | Notes |
|---|---|---|
| Card | `<div class="card">` (+ `.tight`, `.strong`) | `.strong` for the one card the eye should land on |
| Callout | `<div class="callout"><span class="label">Note</span>…</div>` | `.warn` for the costliest mistake, `.ok` for why it matters |
| Spec tile | `<div class="card tight tile"><span class="label">Key</span><div class="v">value</div></div>` | grid them in `.col3`; `.span2` widens one |
| Key-value | `<dl class="kv"><dt>Key</dt><dd>Value</dd></dl>` | metadata, glossaries, terms |
| Verdict | `<div class="verdict">…</div>` | gradient border and glow; once per document |

## Data

| Component | Markup | Notes |
|---|---|---|
| KPI stat | `<div class="stat"><div class="num">42%</div><span class="label">metric</span><span class="delta">+12 pts vs baseline</span></div>` | `.delta.down` for regressions; every number has a baseline |
| Bar chart | `<div class="bars"><div class="bar" style="--v:72"><span class="k">Label</span><span class="t"><i></i></span><span class="n">72%</span></div></div>` | `--v` is 0 to 100 |
| Meter | `<div class="meter" style="--v:76"><i></i></div>` | a single proportion |
| Table | `<div class="tbl"><table>…</table></div>` | `th.r`/`td.r` right-align numbers, `tr.tot` totals |
| Comparison | table cells with `<span class="yes">yes</span>` / `<span class="no">no</span>` | first column is the criterion |

## Process

| Component | Markup | Notes |
|---|---|---|
| Plan strip | `<div class="plan"><div class="c"><div class="badge">1</div><span>Step</span></div>…</div>` | 3 to 8 steps; one `.c.hero` with `<i class="tag">` |
| Step card | `<div class="card step"><div class="badge">1</div><div><h3>…</h3><p>…</p></div></div>` | `.badge.solid` fills the badge |
| Flow | `<div class="flow"><div class="card">…</div><div class="arr">→</div><div class="card">…</div></div>` | alternate card and arrow |
| Timeline | `<div class="timeline"><div class="t"><span class="when">Week 1</span><p>…</p></div></div>` | `.t.now` marks the current point |
| Pair | `<div class="pair"><div>A</div><div class="b">B</div></div>` | before and after, control and variant |
| Numbered findings | `<div class="findings"><div><p>…</p></div></div>` | numbers itself, 3 to 6 rows |
| Lists | `ul.arrow`, `ol.steps`, `ul.check` with `li.done` | arrow is the default bullet |

## Code

```html
<div class="codewrap"><span class="lang">sql</span>
<pre data-lang="sql">SELECT …</pre></div>
```

Languages: `prompt`, `sql`, `python`, `js`, `json`, `bash`. Escape `&lt;` and `&gt;` in the source. Panels stay dark in both themes. Highlighting rules live in `pdf.js` and must use non-capturing groups only.

## People and calls to action

| Component | Markup | Notes |
|---|---|---|
| Button | `<a class="btn p" href="…">` primary, `.btn.s` secondary | one primary per view |
| QR card | `<a class="qr" href="…"><img src="assets/qr/site.svg">…</a>` | site and LinkedIn codes in `assets/qr/` |
| Person | `<div class="who"><img src="../pietro-portrait.png"><div><b>Name</b><span>Role</span></div></div>` | `.who.sm` for the cover |
| Contents | `<div class="toc"><a href="#"><span class="i">01</span><span class="t">Title</span><span class="p">p. 05</span></a></div>` | page numbers are typed by hand |

## Layout

`.col2`, `.col3`, `.col4`, `.cols-7-5`, `.cols-5-7`, `.row` (equal flex), `.inline` (wrapping chips and buttons), `.span2`, `.span3`, `.start` (top-align a grid), `.push` (pin to the bottom of the body).

## Adding a component

Add it to `style.css`, render it in `showcase.html` with its class name as its label, add a row here, and update `prompts/GENERATORS.md` section 8 in the same change (PACS0010). Build the showcase in both themes before calling it done.
