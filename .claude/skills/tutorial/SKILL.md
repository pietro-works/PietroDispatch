---
name: tutorial
description: Make one Pietro.works tutorial image: a how-to taught as one to eight captioned step images with connectors on a branded backdrop, a single 2160 PNG. Use when Pietro asks for a tutorial, how-to graphic, or step-by-step image.
---

# Tutorial

You are producing one Pietro.works tutorial image. Voice is governed by `prompts/PIETRO_WORKS_VOICE.MD` and `prompts/HUMANIZE.md`.

**Step 0 (always first): read `prompts/GENERATORS.md`** section 6 (and the format chooser). Design with the full lever set: rows, mask, size, connector types, per-cell zoom and pan.

Set `DATE` with `TZ=Europe/Warsaw date +%F` and derive a short kebab `slug`. Staging lives under `work/tutorial-<DATE>-<slug>/` and never date-only (PACS0003).

## Step 1: Pick the how-to
One procedure a reader can do in 3 to 8 steps. Evergreen, concrete, one outcome. Each step is a short verb phrase.

## Step 2: Design the spec
Write `spec.json` per `renderer/tutorial.mjs` header and `prompts/GENERATORS.md` section 6: `top`, `bot`, `size`, `shape`, `radius`, `hsize`, `scrim`, `blur`, `bg`, `text`, `cells`, optional `hConn`, `vConn`, `tf`. Always set `top` and `bot` and a real `text.headline` with one accent span.

## Step 3: Images
One backdrop (`bg.png`, 1080 square PNG, raw, keep it) and one PNG per cell, both beside `spec.json` (deliver does not look in subfolders). User may supply the images; otherwise draw simple brand-styled diagrams or prompt per `prompts/generation.md`. Images must be PNG.

## Step 4: Render and inspect
`node renderer/tutorial.mjs --spec work/tutorial-<DATE>-<slug>/spec.json --root work/tutorial-<DATE>-<slug> --out work/tutorial-<DATE>-<slug>/tutorial.png`. Look at the result; check captions, connectors and that nothing is clipped.

## Step 5: Caption
Diamond opener, one tight paragraph, DM invite, hashtags per `prompts/PIETRO_WORKS_VOICE.MD`. No em dashes.

## Step 6: Review and deliver
Staging also needs `caption.txt` and `meta.json` (`slug`, `title`, `sources[]`). Run both review gates (`../pietro-enterprise/skills/review/SKILL.md`) on the staging folder now, before anything is written to Drive. The objective half of gate 2 is `npm run deliver -- work/tutorial-<DATE>-<slug> --dry-run`: it assembles the delivery in a temp folder and validates it against the contract. Fix and re-render until both gates pass.

Before the first upload of a session that writes to Drive, confirm with Pietro, unless a scheduled task already authorizes it. Then:

`npm run deliver -- work/tutorial-<DATE>-<slug>`

It writes the image, its spec, the step images, `bg.png`, the caption and `meta.json` to `queue/Pietro Tutorials/<DATE>-<slug>/`, copies the post into `dispatch-posts/` as `tutorial-NNN`, and adds it to Studio. It never posts. If it stops halfway, run it again.

Booking is separate (`tools/publish.mjs apply-plan`).
