# Pages, geometry and recipes

## Geometry (A4, CSS px at 96 dpi)

| Region | Position | Notes |
|---|---|---|
| Page | 794 x 1123 | `--page-w`, `--page-h`; Letter is 816 x 1056 |
| Side gutter | 56 | `--gutter` |
| Top bar (brand, note) | y 34 | filled by `pdf.js` from `data-note` |
| Head (eyebrow, h2) | y 96 | one-line titles end near y 180, two-line near y 220 |
| Image band | 0 to 250 | `--band-h`, fades into the page |
| Body | y 264 to 76 from bottom | `--body-top`, `--body-bottom`; about 783 px tall |
| Footer | 28 from bottom | doc title, links, page number, all automatic |

On a `.no-band` page the head sits at y 84 with a 30px title and the body starts at y 186, giving about 860 px.

## Page types

Every page is a `<section class="page ...">` with an empty `<header class="top" data-note="...">` and an empty `<footer class="foot">`. Markup for each is in `showcase.html`.

| Type | Class | Use |
|---|---|---|
| Cover, image | `p-cover` + `--img` | default cover; photo on the right, text on the left, stats row, CTA row |
| Cover, split | `p-cover split` | proposals and case studies where the image is the subject |
| Cover, typographic | `p-cover type`, no `.full` | audits, memos, internal reports |
| Content, band | `page` + `.band` | the standard page: image band, head, body |
| Content, dense | `page no-band` | appendices, long tables, objection lists |
| Section divider | `p-divider` + `--img` | opens a long section; skip in documents under ten pages |
| Back cover | `p-cta` + `--img` | portrait, QR cards, buttons to pietro.works and LinkedIn |

Image pages take `style="--img:url(assets/bg/bg-NN.jpg);--pos:50% 40%"`. `--pos` is the background position; move it to keep the bright accent out from behind text.

## Density

| Body class | Size | Use |
|---|---|---|
| `.body.roomy` | 13.6px, 24 gap | sparse pages; fills the sheet instead of leaving the bottom third empty |
| `.body` | 12.5px, 16 gap | default |
| `.body.dense` | 11.5px, 11 gap | the floor; use on `.no-band` pages |

`.push` pins a block (a footnote, a scope note) to the bottom of the body.

## Fitting a page

`build.sh` reports overflow per page in pixels. Fix in this order:

1. Move the page to a lighter density, or to `.no-band` (gains about 80 px).
2. Split the page. One idea per page is the rule anyway.
3. Tighten local gaps (`style="gap:10px"` on the body) and code line height.
4. Trim copy only when you wrote it. Never trim a source you are rebranding.

The reverse also matters: a page that ends in its top two thirds reads unfinished. Use `.roomy`, or move the next section up.

## Recipes

Typical length is 8 to 14 pages. Fewer, fuller pages beat many thin ones.

**Guide or how-to** (see `examples/gemini-omni-guide/`): image cover with three stats, settings and thesis page with a `.plan` strip, one page per step or step pair with `.step` cards and callouts, a code page, a budget page with a table and stats, an objections page, references, back cover.

**Report**: typographic cover, contents (`.toc`), executive summary (`.stat` row, `.findings`, one `.verdict`), divider per major section, data pages (`.bars`, tables), method page, appendix on `.no-band`, back cover.

**Proposal**: split cover with a `.kv` block (prepared for, date, version), problem page (`.prose`, `.quote`), approach (`.plan` with a hero step, `.step` cards), timeline (`.timeline`), pricing (`.tbl` with `tr.tot`), terms (`.kv`), back cover.

**Audit**: typographic cover, summary with `.findings` and a severity table (`.yes`/`.no` or `.delta.down`), one page per area with `.callout.warn` for the worst issue, a remediation `ul.check`, appendix, back cover.

**Case study**: split cover, context (`.prose`), results (`.stat` row with `.delta`), before and after (`.pair`), a client `.quote` only if it is real and approved, back cover.

**One-pager**: one band page. The `.head` holds the eyebrow, the `h2` and a `.lead`; the body opens with a `.col3` of `.stat` cards, then `.findings`, and closes with the two `.btn` links in an `.inline` row marked `.push`. No back cover.
