---
name: dispatch
description: Run the daily Pietro Dispatch pipeline. Use when asked to produce the AI-news DISPATCH cards for a given day. Searches AI sources, curates three topics, writes two variations each in the Pietro.works DISPATCH voice, generates backgrounds with GPT Image 2, renders 2160 cards through news.html, and uploads a dated folder to Google Drive.
---

# Dispatch

**Step 0 (always first): read `prompts/GENERATORS.md`** (the capability map of every generator: spec fields, glyphs, connectors, fit gates, gaps). Design the post from the full toolbox, and if another format or lever fits the idea better, say so before building.

You are running one cycle of Pietro Dispatch. Read `MASTERPLAN.md` once if you have not. Voice is governed by `prompts/PIETRO_WORKS_VOICE.MD` and `prompts/HUMANIZE.md`. Curation by `prompts/curation.md`. The artifact spec and the template field mapping by `prompts/generation.md`. Follow those files; this one is the sequence and the data contracts.

Before you start: `node ../pietro-enterprise/ops/preflight.mjs`. On a red preflight, fix it or stop and report; make nothing. Set `DATE` with `TZ=Europe/Warsaw date +%F`. All staging lives under `work/news-<DATE>/`. One batch per day
is the norm. If you deliberately run a second batch the same day (a themed set), stage it under
`work/news-<DATE>-<theme>/` so it cannot overwrite the first batch's backgrounds, and deliver it to
its own candidate folders. `generate-images.mjs` also refuses to silently overwrite: an existing
`bg-<id>.png` is preserved as `bg-<id>.old-<stamp>.png` before any rewrite.

## Step 1 — Curate

Search the sources in `sources.yaml` and the open web for the day's AI news. Fetch the full text of the strongest candidates so the writing is grounded, never guessed. Pick three topics per `prompts/curation.md`. Each topic carries a slug, a one-line angle, a category from the allowed set (BREAKING, ANALYSIS, INDUSTRY, INSIGHT, REPORT, OPINION), and the source URLs.

## Step 2 — Write

For each topic, write two variations per `prompts/generation.md`. A variation is: category, the full headline, the exact accent substring (it must appear verbatim in the headline), the summary, the post body, and the image prompt. Apply the DISPATCH four-marker form and the text-disposition targets. Vary the two takes; do not reword one into the other.

## Step 3 — Stage

Assign each variation an id `<NN>-<v>`, NN the topic 01 to 03, v the variant 1 or 2. Write under `work/news-<DATE>/`:

- `prompts.json` — array of `{ "id": "01-1", "image_prompt": "..." }`, six entries.
- `cards.json` — array of `{ "id": "01-1", "category": "INSIGHT", "headline": "...", "highlight": "...", "summary": "...", "bg": "backgrounds/bg-01-1.png" }`, six entries. A card may also carry an optional `headlineSize` (integer px) that caps the headline font size and overrides the renderer's auto-fit. The renderer already holds every headline to at most two lines on its own (three lines is not allowed), so this is rarely needed; reach for it only to pin a particular two-line break you want. Omit it for normal auto-sizing.
- `captions/caption-<id>.txt` — the post body plus the hashtag line, paste-ready, one file per variation.
- `meta/<NN>.json` — per topic: slug, angle, source urls, and the two variations' headline, highlight, summary, and image prompt.

## Step 4 — Images

Run `node pipeline/generate-images.mjs --in work/news-<DATE>/prompts.json --out work/news-<DATE>/backgrounds`. It writes `bg-<id>.png` at 1080 for each prompt. Requires `OPENAI_API_KEY` in the environment. The model is `gpt-image-2`, which needs OpenAI organization verification on the account, or the calls fail with a 401/403. A billing error or a 401/403 is account state, not a prompt problem: keep the staging folder, stop and report. Run it in the background so it does not look hung. If a generation is blocked or fails after retries, regenerate that one image prompt with a lightly rephrased prompt rather than failing the run.

Every background follows one fixed look rule: the brand's cool navy and cyan base plus a single contained warm accent on the opposite side of the color wheel. The rule lives in `prompts/generation.md`; the brand grade and palette it sits on are defined in `pietro.works/design/DESIGN.md`.

## Step 5 — Render

Run `node renderer/news.mjs --cards work/news-<DATE>/cards.json --root work/news-<DATE> --out work/news-<DATE>/cards --check-fit`. It renders each card to `post-<id>.png` at 2160 and validates the dimensions. `--check-fit` reads `measureFit()` per card and exits non-zero on any `[fit FAIL]` (headline, summary, or a stray word alone on a line), the same gate slides and article render under. On macOS with Google Chrome installed it runs locally with no setup; the script resolves the binary from `CHROME_BIN` or the usual locations. Only if no Chromium will launch does the render fork from the master plan apply: upload the backgrounds and `cards.json` to the day's Drive folder and hand off to the local render trigger instead of finishing here.

## Step 6 — Assemble and upload

Before assembling, render a 2-by-3 contact sheet of the six cards and eyeball it: each headline sits on one or two lines with no orphan (never three) and breaks balanced with the accent inside those two lines, each summary is exactly two lines with a nearly-full second line, the accent phrase reads, the summary stays legible over the background, and the warm accent landed. The renderer prints the fit measurement per card (`h=<lines>L@<size>px s=<lines>L/<fill>%`) and flags `[fit FAIL]`; treat any flag as a blocker, and run with `--check-fit` to make the render exit non-zero on a violation. Fix a card before it ships, not after.

Run both review gates (`../pietro-enterprise/skills/review/SKILL.md`) on the staging folder now, before anything is written to Drive. The objective half of gate 2 is `npm run deliver -- work/news-<DATE> --dry-run`: it assembles the delivery in a temp folder and validates it against the contract. Fix and re-render until both gates pass.

Before the first upload of a session that writes to Drive, confirm with Pietro, unless a scheduled task already authorizes it. Then:

`npm run deliver -- work/news-<DATE>`

It writes one `candidate-<NN>-<slug>/` per `meta/<NN>.json` (each needs a `slug`) to `queue/Pietro Dispatch/<DATE>/`, copies the post into `dispatch-posts/` as `news-NNN`, and adds it to Studio. It never posts. If it stops halfway, run it again. Give it the themed folder name when you staged a second batch.

Then write `_index.md` at the queue date root: the three topics, the angle for each, and the source links. A second themed batch the same day uses `_index-<theme>.md`, so it does not overwrite the first.

In a cloud run with no Drive mount, `deliver` cannot run: build the same folder through the connector.

## Files and the archive (three homes, one job each)

- **`work/news-<DATE>/`** is staging: where you work and where you fix things.
- **`queue/Pietro Dispatch/<DATE>/candidate-<NN>-<slug>/`** is the delivery. Studio schedules and posts from here.
- **`dispatch-posts/`** is the flat archive Pietro browses by number (`news-NNN`).

**Fixing a delivered post:** fix it in staging and run `npm run deliver` on the same folder again. It keeps the number, updates both homes in place, and saves a replaced background as `bg-*.old-<stamp>` first. If the staging folder is gone, fix the `queue/` folder and run `node pipeline/archive-to-dispatch-posts.mjs "<queue folder>"`, then `npm run scan`; the number stays.

## Notes

- Never put a credential in any file or log.
- The accent substring is matched against the headline by a literal string replace in the template, so it must be an exact substring.
- Caption files contain the post body only, not the headline; the headline lives on the card.
- Re-running images is safe without a manual `*_old` copy: `generate-images.mjs` preserves any existing `bg-<id>.png` as `bg-<id>.old-<stamp>.png` before rewrite (pass `--force` to overwrite in place).
- Keep everything you write free of em dashes.

## Enterprise

This module (`news`) runs under Pietro Enterprise (sibling repo `pietro-enterprise`). Two things are non-optional there:

- **Contract.** Deliver as `pietro-works-env/queue/Pietro Dispatch/<DATE>/candidate-<NN>-<slug>/` with `post-1/2.png`, `caption-1/2.txt`, `meta.json`. Studio's scanner silently skips anything else. Prove it: `node ../pietro-enterprise/registry/contracts/validate-contract.mjs "<folder>"`.
- **Two gates.** Before delivery, the output passes Brand Guardian (voice, brand, grounding) then Validator (contract, dimensions, will Studio index it). See `pietro-enterprise/skills/review`.
