# Design rules

## Sources of truth

- Brand standard: `../../../pietro.works/design/DESIGN.md`. Read its Fingerprint section before changing anything visual.
- Colour tokens: `../../../pietro.works/design/pietro-tokens.css`, imported first by `style.css`. This system never redefines a token it imports. It only adds print variables (page size, gutters, surfaces, button ink, code colours).
- Type: Clash Display for display and headings, DM Sans for body, DM Mono for labels, indices and code. Files in `../fonts/`. Clash covers Polish and other Latin Extended glyphs.
- Voice: `../../prompts/PIETRO_WORKS_VOICE.MD` and `../../prompts/HUMANIZE.md`, applied through `WRITING.md`.

## Themes

Set `data-theme="dark"` (default) or `"light"` on `<html>`, or pass `--theme` to `build.sh`. The attribute must be explicit: headless Chrome reports `prefers-color-scheme: light`, and the tokens file switches to light on its own when no theme is set. `pdf.js` sets dark if the attribute is missing.

Dark is the identity. Light is for text-heavy reports that will be printed on paper or read beside light documents. In light, photo bands and full-bleed images get a heavier paper veil so titles sit on paper, and code panels stay dark in both themes.

## Brand fingerprint, applied to print

- One accent moment per page: `.accent` (gradient text with glow) on covers and the back cover, `.verdict` once per document. Everywhere else the highlight is `.hl`, one phrase per title.
- Ink is never pure white or black; surfaces and hairlines come from tokens, hairlines are tinted, shadows are navy.
- Metadata is mono and uppercase: eyebrows, labels, page numbers, table headers, code.
- Radii: 22 for QR cards, 18 for cards and tables, 16 for callouts and code, 14 for inner panels, 999 for pills.
- Atmosphere: an image band or full-bleed photo, two ambient glow blobs, the dot matrix on covers. Images carry mood, never information.

## Print-specific rules

These are the lessons from building the first documents. Each one cost an iteration.

1. Gradient text needs a filter. `background-clip:text` without a `filter` prints a hairline box around the text in Chrome's PDF. `.hl` and `.accent` both carry one; never strip it.
2. No `backdrop-filter`. It does not survive printing. Glass effects come from translucent surfaces instead.
3. Blur and drop-shadow filters rasterise. Keep them to the cover and back-cover accent text and the ambient blobs (which are radial gradients, not blurs).
4. Backgrounds are JPEG at quality 84, 1080 square. A 12 to 14 page document lands around 6 MB; past 10 MB, check for duplicated or oversized images.
5. Fonts load from local files through relative paths. Nothing is fetched from the network at print time.
6. Body text never goes below 11.5px. Split the page instead.
7. Links are real `<a href>` elements; they stay clickable in the PDF. Footers carry pietro.works and the LinkedIn profile on every page automatically.

## Formats

A4 portrait is the design format (794 by 1123 CSS px). US Letter works through `--format letter`; it is 67px shorter, so re-run the overflow check. Landscape is not supported: the page geometry assumes portrait.
