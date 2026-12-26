---
name: article
description: Make a LinkedIn Article Cover banner (1920x1080) in the Pietro.works DISPATCH look. Use when Pietro asks for an article cover, article banner, or newsletter header. Takes an article title or draft, writes two cover variations, generates wide backgrounds with GPT Image 2, renders through article.html, and delivers to the Pietro Articles queue.
---

# Article Banner

**Step 0 (always first): read `prompts/GENERATORS.md`** (the capability map of every generator: spec fields, glyphs, connectors, fit gates, gaps). Design the post from the full toolbox, and if another format or lever fits the idea better, say so before building.

You are producing the cover banner for one LinkedIn article. The banner is 1920x1080, the article cover size LinkedIn recommends. Look and voice are governed by `prompts/article-generation.md` (artifact spec, layout-safety rules for image prompts) on top of `prompts/PIETRO_WORKS_VOICE.MD` and `prompts/HUMANIZE.md`. Follow those files; this one is the sequence and the data contracts.

Input: the article's title or draft (from Pietro or a file he points at), plus an optional category and series kicker. If there is no article text at all, ask for at least a title and angle; do not invent an article.

Set `DATE` with `TZ=Europe/Warsaw date +%F` and derive a short kebab `slug` from the article. Staging lives under `work/article-<DATE>-<slug>/`.

## Step 1 — Write

Write two variations per `prompts/article-generation.md`: category, kicker, headline, exact highlight substring, deck (may be empty), image prompt. Two genuinely different covers, not one reworded.

## Step 2 — Stage

Write under `work/article-<DATE>-<slug>/`:

- `prompts.json` — `[{ "id": "1", "image_prompt": "..." }, { "id": "2", "image_prompt": "..." }]`.
- `banners.json` — `[{ "id": "1", "category": "...", "kicker": "ARTICLE", "headline": "...", "highlight": "...", "deck": "...", "bg": "backgrounds/bg-1.png" }, ...]`. Optional `headlineSize` (integer px) pins a specific two-line break; omit for auto-fit.
- `meta.json` — `{ slug, title, angle, sources: [...], variations: [{ category, kicker, headline, highlight, deck }, ...] }`. The validator requires a top-level `variations[]` array with non-empty `headline` and `highlight` strings per entry.

## Step 3 — Backgrounds

Run `node pipeline/generate-images.mjs --in work/article-<DATE>-<slug>/prompts.json --out work/article-<DATE>-<slug>/backgrounds --format wide`. Wide format generates 1920x1088 and crops to exactly 1920x1080. Requires `OPENAI_API_KEY`; same account-state caveats as news (401/403 is billing or verification, not a prompt bug). If one image is blocked, rephrase that prompt and retry rather than failing the run.

## Step 4 — Render

Run `node renderer/article.mjs --banners work/article-<DATE>-<slug>/banners.json --root work/article-<DATE>-<slug> --out work/article-<DATE>-<slug>/banners --check-fit`. Each banner comes out exactly 1920x1080. The fit line per banner is `h=<lines>L@<size>px d=<lines>L/<fill>%`: headline 1 or 2 lines, deck 0 to 2 lines with no stub second line. Treat any `[fit FAIL]` as a blocker; fix the copy, not the renderer.

Then eyeball both banners: headline breaks clean, the accent phrase reads, the left text column sits over calm image area, the warm accent landed in the right third, nothing important hugs the extreme top or bottom edge (feed crop).

## Step 5 — Deliver

`caption.txt` is optional: the share-post text if Pietro asked for one, per the DISPATCH voice.

Run both review gates (`../pietro-enterprise/skills/review/SKILL.md`) on the staging folder now, before anything is written to Drive. The objective half of gate 2 is `npm run deliver -- work/article-<DATE>-<slug> --dry-run`: it assembles the delivery in a temp folder and validates it against the contract. Fix and re-render until both gates pass.

Before the first upload of a session that writes to Drive, confirm with Pietro, unless a scheduled task already authorizes it. Then:

`npm run deliver -- work/article-<DATE>-<slug>`

It writes both banners, their raw backgrounds and `meta.json` to `queue/Pietro Articles/<DATE>-<slug>/`, copies the post into `dispatch-posts/` as `article-NNN`, and adds it to Studio. It never posts. If it stops halfway, run it again.

The banner is uploaded manually when Pietro publishes the article on LinkedIn; Studio indexes it for browsing but never auto-posts an article cover.

## Notes

- Never put a credential in any file or log.
- The highlight substring is matched by literal string replace; exact substring or no accent.
- Keep everything you write free of em dashes.
- One article, one folder. To fix a delivered one, fix its staging folder and run `npm run deliver` on it again: it keeps the number and saves replaced backgrounds.
