# PDF report system

Branded, print-ready PDFs in the Pietro.works look: guides, reports, proposals, audits, case studies and one-pagers. A4 by default, US Letter on request, dark or light.

This is a template system, not a generator. You write a real HTML document on a shared stylesheet, and headless Chrome prints it. There is no data model, no JSON spec and no automation step between your copy and the page, so every layout decision stays visible and editable.

## Folder

| Path | What it is |
|---|---|
| `style.css` | The whole system: print variables, page types, components. Imports the brand tokens and fonts. |
| `pdf.js` | Print-time runtime: theme and format switches, header and footer fill, page numbers, code colouring, overflow check. |
| `template.html` | Starter document: cover, one content page, back cover. Copy it to start. |
| `showcase.html` | Every page type and component, each describing itself. The visual catalog. |
| `build.sh` | Prints a document to PDF, reports overflow, optionally renders page previews. |
| `assets/bg/` | Curated backgrounds (JPEG, 1080 square). Catalog in `BACKGROUNDS.md`. |
| `assets/qr/` | QR codes for pietro.works and the LinkedIn profile. |
| `examples/gemini-omni-guide/` | A 12-page guide built on the system. Kept local, not in the repo. |

Shared files it reads from the parent `renderer/` folder: `fonts/` (Clash Display, DM Sans, DM Mono), `pietro-portrait.png`, `hero-dot-matrix-static.png`. Colour tokens come from `../../../pietro.works/design/pietro-tokens.css`, the brand's single source of truth.

## Quick start

1. Copy the starter into staging (gitignored):
   `mkdir -p work/pdf-2026-12-02-my-report && cp renderer/pdf-report/template.html work/pdf-2026-12-02-my-report/index.html`
2. In the copy, set `<base href="../../renderer/pdf-report/">` so the stylesheet, runtime and assets resolve. Set `data-doc` (footer title), `data-theme` and `lang` on `<html>`.
3. Pick a recipe in `PAGES.md`, pull page types and components from `showcase.html`, write the copy per `WRITING.md`.
4. Build and look at every page:
   `renderer/pdf-report/build.sh work/pdf-2026-12-02-my-report/index.html --preview`
5. Run `CHECKLIST.md`, then deliver the PDF where it was asked for.

## Build

```
renderer/pdf-report/build.sh <doc.html> [--out file.pdf] [--theme dark|light] [--format a4|letter] [--preview]
```

The script prints `qa: {"pages":N,"overflow":[...]}` before writing the PDF. An empty overflow list is the gate; any entry exits with code 3 and names the page and the overflow in pixels. `--preview` writes `preview/pNN.png` and `preview/sheet.png` next to the PDF and counts link annotations. Open a document with `?debug=1` in Chrome to outline overflowing pages.

Needs Google Chrome (or `CHROME_BIN`), and `uv` for `--preview` only.

## Where output goes

Staging lives in `work/pdf-<DATE>-<slug>/`, never date-only. The finished PDF goes wherever it was requested, by default next to its source document. PDFs are not part of the Studio queue: posting one as a LinkedIn document would be a new delivery type and has to be wired through every site in PACS0001 first.

## Read next

- `DESIGN.md`: how this maps onto the brand system, theme rules, print-specific rules.
- `PAGES.md`: page geometry, page types, density, fitting, and recipes per use case.
- `COMPONENTS.md`: every component with its markup.
- `WRITING.md`: voice, language, attribution, standard CTA copy.
- `BACKGROUNDS.md`: the background library and how to add to it.
- `CHECKLIST.md`: the pre-delivery gate.
