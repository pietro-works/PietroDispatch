---
name: pdf-report
description: Make a branded Pietro.works PDF document (guide, report, proposal, audit, case study, one-pager) or rebrand an existing PDF in the Pietro.works look with a CTA to pietro.works and LinkedIn. Use when Pietro asks for a PDF, a report, a guide, a proposal, or to brand a document.
---

# PDF report

You are producing one multi-page PDF on the Pietro.works report system. It is a template system: you write HTML on a shared stylesheet and print it headless. Do not build a generator, a spec format or a pipeline around it.

**Step 0 (always first): read `prompts/GENERATORS.md` §8, then `renderer/pdf-report/README.md`.** Read `PAGES.md` and `WRITING.md` before designing. Open `renderer/pdf-report/showcase.html` (or build it with `--preview`) to see every page type and component.

Set `DATE` to today and a short kebab `slug`. Staging is `work/pdf-<DATE>-<slug>/`, never date-only (PACS0003).

## Step 1: Source
Rebrand: extract the source text page by page (`uv run --with pymupdf`), keep it verbatim, and record every link target from the source PDF. New document: outline the argument and collect sources first.

## Step 2: Plan the pages
Pick the recipe in `PAGES.md` that fits. One idea per page, 8 to 14 pages typical. Assign a page type, a density and a background (`BACKGROUNDS.md`) to each page; no background twice in a row.

## Step 3: Write
Copy `renderer/pdf-report/template.html` to `work/pdf-<DATE>-<slug>/index.html`, set `<base href="../../renderer/pdf-report/">`, `data-doc`, `data-theme`, `lang`. Build pages from `showcase.html` blocks. Copy rules and the standard CTA are in `WRITING.md`.

## Step 4: Build and fit
`renderer/pdf-report/build.sh work/pdf-<DATE>-<slug>/index.html --preview`. Fix every overflow the QA line reports (fitting order in `PAGES.md`). Look at every page PNG, not just the sheet.

## Step 5: Gate and deliver
Run `renderer/pdf-report/CHECKLIST.md`. Save the PDF where Pietro asked (default: next to the source, descriptive name, source untouched). Append the `.change-log.tsv` line.

A new component or page type is a system change: add it to `style.css`, `showcase.html`, `COMPONENTS.md` or `PAGES.md`, and `GENERATORS.md` §8 together (PACS0010).
