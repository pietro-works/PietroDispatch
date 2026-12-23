# Pre-delivery checklist

## Before building

- [ ] Staging folder is `work/pdf-<DATE>-<slug>/`, never date-only.
- [ ] `<base href>` points at `renderer/pdf-report/`; `data-doc`, `data-theme` and `lang` are set on `<html>`.
- [ ] One recipe from `PAGES.md` chosen; one idea per page.
- [ ] Source text is verbatim if this is a rebrand (`WRITING.md`).

## Build gate

- [ ] `build.sh <doc> --preview` prints `"overflow":[]`. Exit code 3 means a page overflows; fix it, do not ship it.
- [ ] Every page in `preview/` looked at, not only the contact sheet.
- [ ] Gradient titles show no hairline box (the `.hl` filter is intact).
- [ ] No page ends in its top two thirds; sparse pages use `.roomy`.
- [ ] Accented glyphs render in the display font (ą, ę, ł, ñ, ü and so on).
- [ ] Code blocks are coloured, which proves `pdf.js` ran.

## Content

- [ ] Every cross-reference ("see page 9") and every `.toc` page number matches the final layout.
- [ ] The link count in the preview line matches what the document should contain, and each external link was opened once.
- [ ] Every number has its baseline; every claim is on the references page.
- [ ] Back cover and footers carry pietro.works and linkedin.com/in/pietro-works.
- [ ] No byline claims authorship of someone else's content.

## Delivery

- [ ] File size reasonable (about 6 MB for 12 pages; investigate past 10 MB).
- [ ] PDF saved where it was requested, with a descriptive name; the source document stays untouched.
- [ ] `.change-log.tsv` line appended.
