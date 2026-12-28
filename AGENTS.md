# AGENTS.md — pietro-dispatch

Agent-facing index for this repo. The product overview is `README.md` and the generator map is `prompts/GENERATORS.md`; finished plans are in `docs/history/` and describe how things were, not how they are; per-module sequences in `.claude/skills/*/SKILL.md`; artifact specs in `prompts/`. This file holds the PACS registry: the load-bearing couplings where one edit forces a matching edit somewhere non-obvious and missing it fails silently. Protocol: [PACS SPEC.md](../PACS/SPEC.md).

> **Output signal — read this.** Whenever you consult this registry while producing a response, put `P.A.C.S ✅` on its own line at the very top of that response, before anything else. Only print it when you genuinely consulted the registry for that output; a checkmark you did not earn makes the signal a lie.

> **`sync_with` is a floor, not a ceiling.** Every entry below lists the touch-points somebody already found. It is not the complete set. Before you finish a change, grep for the sites the entry does not name, and when you find one, add it to that entry in the same change. An entry that names four sites does not mean there are only four.

## PACS Registry

```yaml
PACS0001:
  anchor: "pipeline/post-types.mjs:POST_TYPES"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/scan-assets.mjs"
    - "pipeline/archive-to-dispatch-posts.mjs"
    - "../pietro-enterprise/registry/contracts/validate-contract.mjs"
    - "../pietro-enterprise/registry/modules.json"
    - "../pietro-enterprise/registry/contracts/news.contract.md"
    - "../pietro-enterprise/registry/contracts/slides.contract.md"
    - "../pietro-enterprise/registry/contracts/article.contract.md"
    - "../pietro-enterprise/registry/contracts/fluxogram.contract.md"
    - "../pietro-enterprise/registry/contracts/tutorial.contract.md"
  fails_silently: "Studio's scanner skips the delivery, or the validator classifies it as the wrong type and fails it against another type's contract; the asset never enters the queue and nothing errors"
  justification: "this repo reads its types from one file, but the enterprise repo's validator and contracts state the same rules separately, so a type wired into one side looks finished while its assets silently never reach the queue"
  kind: "registry"
  notes: "slides, article, fluxogram and tutorial folders all share the <DATE>-<slug> name and are told apart only by contents (slides.pdf, banner-1.png, fluxogram.png, tutorial.png). Any new type on that name shape must extend the content sniff in BOTH validate-contract.mjs and POST_TYPES. Tutorial fully wired 2026-07-21. Since 2026-11-12 detectType uses the validator's four markers in the same precedence and REFUSES a folder with more than one marker or none (pass --type), instead of guessing; the old post-NN.png -> tutorial fallback archived marker-less slides decks as tutorials. Since 2026-12-26 the scanner, archiver, number backfill and deliver.mjs all read pipeline/post-types.mjs (folder, marker, archive names, staging layout); a new type is one row there, one TO_ASSETS function in scan-assets.mjs, and the enterprise files listed above. Quotes are not a delivery type."

PACS0002:
  anchor: "renderer/fluxogram.html:HEADLESS"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "renderer/fluxogram.mjs"
  fails_silently: "fluxogram.mjs screenshots editor chrome or a shifted #diagram, or a renderFluxo change silently alters every delivered PNG"
  justification: "one file is both the screenshot surface and an interactive editor, so any editor DOM that escapes the headless gate is painted into every delivered fluxogram"
  kind: "determinism"
  notes: "The gate returns before any editor DOM is built when ?headless is set, window.__FLUXO is present, navigator.webdriver is true, or the UA is HeadlessChrome. Editor chrome (#ed-*, body.ed-on) must stay OUTSIDE #diagram; since 2026-12-28 it is drawn by studio/shell.css (PACS0012). Keep renderFluxo, the G glyph map and DEFAULT behavior-identical for a given spec; arr/arrColor default to the original output when absent. Widening the gate, adding a render entrypoint, or moving #diagram means re-verifying the default render is byte-identical."

PACS0003:
  anchor: "pipeline/archive-to-dispatch-posts.mjs:claimIndex"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/studio-server.mjs"
    - ".claude/skills/slides/SKILL.md"
    - ".claude/skills/dispatch/SKILL.md"
  fails_silently: "a second same-day run overwrites the first run's raw backgrounds in shared staging, or two archivers claim the same NNN and one silently overwrites the other's archived post"
  justification: "staging paths live in prose inside the skills, so nothing mechanically forces a new module, or a new script that mints numbers, to respect either rule"
  kind: "convention"
  notes: "Two halves. (1) Staging must be unique per deliverable, work/<module>-<DATE>-<slug>/, never date-only; positional bg-<id>.png filenames collide otherwise. This is how slides deck 007 lost its backgrounds on 2026-07-16. (2) dispatch-posts numbers must be claimed through claimIndex (O_EXCL .lock), never a private scan-max. Since 2026-12-26 archiveOne is the only caller: Studio's renderKind stages into work/<kind>-<DATE>-<slug>/ and mints no number. The lock is released only after every file is copied, so a run that dies keeps its number reserved and the next run on that folder finishes it. A slug that was staged or delivered before keeps its dated folder in Studio, and a news staging folder records where each candidate went (delivered.json, whose queue number may differ from the staged one), so a fix never becomes a second post."

PACS0004:
  anchor: "pipeline/generate-images.mjs:writeBg"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "pipeline/post-types.mjs"
    - "pipeline/deliver.mjs"
    - "tools/studio-server.mjs"
    - "pipeline/archive-to-dispatch-posts.mjs"
    - "../pietro-enterprise/registry/contracts/validate-contract.mjs"
    - "../pietro-enterprise/registry/contracts/slides.contract.md"
    - "../pietro-enterprise/registry/contracts/news.contract.md"
    - "../pietro-enterprise/registry/contracts/article.contract.md"
    - "../pietro-enterprise/registry/contracts/fluxogram.contract.md"
    - "../pietro-enterprise/registry/contracts/tutorial.contract.md"
    - ".claude/skills/slides/SKILL.md"
    - ".claude/skills/dispatch/SKILL.md"
    - ".claude/skills/article/SKILL.md"
  fails_silently: "a deck's raw backgrounds exist only in staging, so reusing or wiping that folder loses them for good and the deck can never be re-rendered; discovered only when someone tries"
  justification: "GPT Image 2 cannot reproduce a background identically, so a background that reaches only staging is a single-copy artifact whose absence no check ever reports"
  kind: "convention"
  notes: "A raw generative source (bg-*.png, or a fluxogram/tutorial render spec) must be delivered into the queue folder AND archived into dispatch-posts. writeBg additionally snapshots an existing bg to bg-<id>.old-<stamp>.png before rewrite; --force overwrites in place. deliver.mjs and Studio's renders keep a replaced background the same way (putFile), and deliver refuses an article or tutorial whose raw background is not staged (needs in post-types.mjs). Which backgrounds are delivered and archived is the staging and files lists in post-types.mjs. The archive renames images, so since 2026-12-26 archiveOne rewrites bg, bgTop, bgBot and img in the archived spec to the archived names, and a tutorial's step images are archived too; a new image field in a spec must be added to archivedSpec."

PACS0005:
  anchor: "tools/atomic-json.mjs:writeJsonAtomic"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/studio-server.mjs"
    - "tools/scan-assets.mjs"
    - "tools/dashboard-data.mjs"
    - "tools/publish.mjs"
    - "pipeline/deliver.mjs"
    - "pipeline/archive-to-dispatch-posts.mjs"
    - "pipeline/social/records.mjs"
    - "pipeline/social/run.mjs"
  fails_silently: "a concurrent reader loads a truncated calendar.json or assets.json and sees a partial or invalid queue"
  justification: "calendar.json and assets.json are read by Studio and publish while another process rewrites them, and a plain writeFile leaves a window where the file on disk is incomplete"
  kind: "determinism"
  notes: "Writers: scan-assets (assets.json), publish (calendar.json, synced.json), studio-server (render specs in work/), deliver, archive and the social records. dashboard-data only reads. Any NEW write path to db/*.json must go through writeJsonAtomic (tmp+rename), never writeFile in place. db/plan.json and db/dashboard.json have had no reader or writer since 2026-12-28."

PACS0006:
  anchor: "pipeline/archive-to-dispatch-posts.mjs:archiveOne"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/scan-assets.mjs"
    - "pipeline/backfill-archive-numbers.mjs"
    - "pipeline/deliver.mjs"
  fails_silently: "re-archiving a delivery mints a duplicate under a new number, or the slides LinkedIn document title loses its #NNN"
  justification: "the archive writes meta.number and scan-assets reads that same field to build the document title, so producer and consumer are coupled through a key neither side validates"
  kind: "message-contract"
  notes: "The archiver refuses a folder without a valid meta.json, because the number would have nowhere to live. On first archive the assigned number is stamped into the delivery meta.json before any file is copied; deliver.mjs takes the number from the delivered folder and ignores one in staging; a re-archive reuses it and overwrites <prefix>-NNN.* in place. scan-assets reads meta.number for the title Pietro.works IN_THE_LOOP.MD #NNN. Folders archived before numbers were stamped were backfilled 2026-11-12 by pipeline/backfill-archive-numbers.mjs (sha256 match against the archived copy, 42 stamped, 0 ambiguous); rerun it dry-run if a queue folder ever shows up without a number; since 2026-12-26 it reports a folder as ambiguous when its image matches a number another folder already holds. Since 2026-11-21 meta.doc_title, when present, wins over the #NNN title (decks outside the series, e.g. the PETRUS.PRINTS brand deck titled petrusprints.shop); never reuse meta.title for this, every series deck already carries it as the content title."

PACS0007:
  anchor: "tools/publish.mjs:withCalendarLock"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/buffer.mjs"
    - "tools/media-check.mjs"
    - "tools/buffer.test.mjs"
    - "pipeline/deliver.mjs"
    - "tools/studio-server.mjs"
    - "tools/slot-engine.mjs"
    - "tools/dashboard-data.mjs"
    - "tools/dispatch.mjs"
    - "tools/refill.mjs"
    - "pipeline/social/run.mjs"
    - "pipeline/social/safety.mjs"
    - "dashboard.html"
    - "studio/studio.js"
  fails_silently: "two runs interleave, or a lost answer from Buffer is read as a failure, and the same post goes out twice on LinkedIn or a booking disappears"
  justification: "the post leaves for Buffer before the calendar row is final, and both the CLI and Studio can start it, so neither side can tell alone that the other already sent it"
  kind: "convention"
  notes: "Posting goes through Buffer since 2026-12-28; publish.mjs is the only writer of db/calendar.json and holds calendar.json.lock from its first read to its last write. The lock names its PID and is taken over only from a dead process. Status words are shared by publish, slot-engine, dashboard-data and the pages: waiting (nothing sent, Buffer full), pending (sent, no clear answer), scheduled, posted, failed. isTaken = everything but failed, so pending blocks a second booking until sync settles it; sync never sends. A scheduled row WITHOUT buffer_post_id is native: it sits in LinkedIn's own scheduler, must never be sent to Buffer while it is ahead, and past means posted. The Buffer ID is saved right after create, before anything else can fail. safety.allowLive gates apply, apply-plan, edit and send; cancel ignores it because it only stops posts. Studio's Post now MOVES a Buffer or waiting booking to now, so it goes out once; a native booking stays and the page says so first; CLI --override always keeps the earlier booking. Rewritten posts (source_run) also need their approval to match text and time. Buffer holds 10 scheduled posts, the rest wait here until someone clicks Send or tools/refill.mjs, run daily by a LaunchAgent, sends them; it only calls sync and send, so it may never book or write by itself. Only kind refused (what the post itself lacks) fails a waiting row; every fault that passes (key, connection, Google Drive) leaves it waiting, and send stops after three posts that could not go. sync puts a lost create back to waiting only when no unclaimed post in Buffer has its words or its time, because send repeats it without asking anyone. Media is read by a child process (media-check.mjs), never in-process: a Drive read that hangs cannot be given up and would keep the lock. The lock is a symlink whose target is the PID, so read it with readlink. dashboard.html fits() repeats the ten places and the daily refill to warn about times Buffer cannot keep; deliver.mjs reads the calendar only to warn that a booking keeps its old caption. linkedin-core.mjs is used only to verify or cancel native bookings; retire it when none is left. Tests: npm run test:buffer, against a stand-in server that never gets the real key."

PACS0008:
  anchor: "renderer/news.mjs:suppressEditorChrome"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "renderer/article.mjs"
    - "renderer/news.html"
    - "renderer/article.html"
  fails_silently: "every delivered news card and article banner carries a pale hairline and a bright grab-handle pill across its bottom edge; the render succeeds, the dimensions validate and both gates pass on shape"
  justification: "the .dock is static body markup so the headless JS gate never sees it, and a clipped captureScreenshot paints the 14px sliver the fixed-position transform leaves inside the viewport"
  kind: "determinism"
  notes: "Since 2026-12-28 the pages themselves hide .dock (display:none) and studio/shell.css shows it on screen only, so a render has nothing to suppress; suppressEditorChrome stays as the second guard. Editor chrome that is STATIC markup must be suppressed by the render driver. news.html and article.html carry .dock as static <body> markup, unlike slides.html #sed-bar and fluxogram.html #ed-bar which the headless-gated editor IIFE builds and so never exist on a render. Verify by measuring: the bottom 28 device rows of a 2160 news card must show no full-width hairline and no bright centered pill. It shipped once: news-038 through news-049 carried the bar after the 2026-07-22 studio-uniform pass changed the transform from translateY(100%). renderer/tutorial.html carries an identically shaped .dock but tutorial.mjs is IMMUNE because it exports via htmlToImage.toCanvas(#tut), a subtree serialization that never includes the fixed-position sibling; if tutorial.mjs is ever moved to a clipped captureScreenshot, it joins this entry."

PACS0009:
  anchor: "tools/scan-assets.mjs:scanQuotes"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "quotes/legacy-queue.tsv"
    - "quotes/linkedin-posts.md"
    - "quotes/quotes.tsv"
    - "tools/publish.mjs"
    - "db/slots.json"
    - "renderer/quote.mjs"
    - "tools/studio-server.mjs"
  fails_silently: "a quote posted by the retired legacy scheduler re-enters the schedulable queue and is posted twice, or a quote silently drops out of assets.json because its caption heading no longer parses or its image is in another folder"
  justification: "scanQuotes takes pre-Studio posted-state from the frozen legacy queue.tsv (status scheduled|skipped) and captions from linkedin-posts.md '## Post NNN' headings, two files no running tool writes any more (both in this repo's quotes/ folder since 2026-12-21), with no check that either still means what the scanner assumes"
  kind: "message-contract"
  notes: "Since 2026-11-12 scanQuotes walks every quotes.tsv row; a row becomes an asset when its image pietro-quote-NNN.png is in assets/linkedin-images-2160 (quote.mjs DEFAULT_OUT) and linkedin-posts.md has its ## Post NNN caption; missing either is logged with the fix. The legacy queue.tsv is FROZEN as the record of quotes posted before Studio (scheduled|skipped never return). The legacy scheduler and exporter (both copies, gen/quote and quotes/) are retired with a hard exit 2 at import time; all quote bookings go through Studio or publish.mjs apply-plan to Buffer, and publish.mjs' live-booking check guards double posts. studio-server aliases /renderer/quotes.tsv to the same quotes.tsv, keeps the rest of /quotes/ private and serves the pictures from /assets/linkedin-images-2160/. 2026-12-21: quote data moved from pietro.works/gen/quote into quotes/ (the website repo keeps no generators); legacy-queue.tsv is the old linkedin-schedule/queue.tsv. Since 2026-12-26 a missing or unreadable tsv, captions file or legacy record keeps the previous quote entries and logs it, so a lost legacy record cannot put posted quotes back in the queue. The legacy scheduler copies were deleted with the website folders. Quotes are a flat library, not a delivery folder, so they sit outside PACS0001. slots.json has no managed quote pool by design (even-quote is managed:false); schedule via apply-plan."

PACS0010:
  anchor: "renderer/tutorial.mjs:inject"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "prompts/GENERATORS.md"
    - "renderer/news.mjs"
    - "renderer/article.mjs"
    - "renderer/slides.mjs"
    - "renderer/fluxogram.mjs"
    - "renderer/quote.mjs"
    - "renderer/quote.html"
    - "renderer/quote.dark.html"
    - "renderer/linkedin-banner.dark.html"
    - "renderer/linkedin-banner.light.html"
    - "tools/studio-server.mjs"
    - ".claude/skills/tutorial/SKILL.md"
    - "../pietro-enterprise/skills/pipeline/SKILL.md"
    - "renderer/pdf-report/style.css"
    - "renderer/pdf-report/COMPONENTS.md"
    - "renderer/pdf-report/PAGES.md"
    - ".claude/skills/pdf-report/SKILL.md"
  fails_silently: "a renderer gains or loses a spec field, glyph, connector or fit rule and the capability map keeps describing the old toolbox, so every future post is designed from a stale or incomplete list and the new lever is never used"
  justification: "the map is prose read by the model at the start of each pipeline, no renderer or test reads it, so nothing fails when a renderer and the map drift apart"
  kind: "convention"
  notes: "prompts/GENERATORS.md is Step 0 of the dispatch, slides, fluxogram, article and tutorial skills. Any change to a driver's spec (renderer/*.mjs), a template's lever (renderer/*.html: glyph map G, connector types, fit gates), or a Studio RENDER_KINDS entry updates GENERATORS.md in the same change. tutorial.mjs hConn, vConn and tf were added 2026-10-28 with the default render verified byte-identical (md5 before and after). Since 2026-12-02 the PDF report system (renderer/pdf-report/) is §8: a new page type or component in its style.css updates COMPONENTS.md or PAGES.md, renders in showcase.html, and updates GENERATORS.md §8 in the same change."

PACS0011:
  anchor: "renderer/fluxogram.html:BG_DB_REL"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "tools/studio-server.mjs"
    - "prompts/fluxogram-generation.md"
    - "prompts/GENERATORS.md"
    - "PROMPT-DB.md"
    - ".claude/skills/fluxogram/SKILL.md"
    - "renderer/pdf-report/BACKGROUNDS.md"
  fails_silently: "the fluxogram editor's background picker shows blank tiles and exports a PNG on plain navy, while the page and the export report success; only the 404s in the network log show it"
  justification: "the editor names the library by a relative URL and Studio serves it through a separate mount, so moving the folder or dropping the mount breaks only the picture; it shipped blank that way until 2026-07-21"
  kind: "convention"
  notes: "The library is pietro-works-env/assets/bg-db (bg-01..20.png, prompts.json) since 2026-12-26, copied from queue/Pietro Dispatch/2026-06-30/bg-db. The same day every staged, delivered and archived fluxogram spec was repointed to it, and the old folder was deleted. Specs hold absolute paths: moving the library again means repointing them too, in work/, queue/Pietro Fluxograms and dispatch-posts."

PACS0012:
  anchor: "studio/shell.js:studioStage"
  sync_with:              # KNOWN sites, not exhaustive — grep for more before you finish
    - "studio/shell.css"
    - "studio/tokens.css"
    - "studio/mark.css"
    - "renderer/news.html"
    - "renderer/article.html"
    - "renderer/tutorial.html"
    - "renderer/quote.html"
    - "renderer/quote.dark.html"
    - "renderer/slides.html"
    - "renderer/fluxogram.html"
    - "renderer/linkedin-banner.dark.html"
    - "renderer/linkedin-banner.light.html"
    - "renderer/pdf-report/showcase.html"
    - "renderer/quote.mjs"
  fails_silently: "an editor loses its controls or its canvas slides under the panel, or a Studio rule reaches the card and every PNG downloaded from the browser differs from the rendered one"
  justification: "each template is both a card and an editor; the shell finds the controls by selector and the page sizes its canvas from numbers that shell.css repeats, and html-to-image copies whatever style the canvas happens to have"
  kind: "convention"
  notes: "The loader before </head> runs on http only and never headless, so renders load no shell. The panel is found by .dock, #ed-bar, #sed-bar or .controls and the inspector by #ed-pop or #sed-pop; a new maker needs one of them, a NAME in shell.js, a tile in index.html and showcase.html, and fit() reading studioStage(). studioStage() repeats the inset of .stage-wrap and the body padding in shell.css, at both widths. shell.css may frame .stage and .sed-cell but never style anything inside them; Studio tokens start with --s- so they cannot meet a card's own --cyan. quote.mjs waits for #totalCount to read '/ N': change that text in both or every quote render times out. Check with a pixel comparison of renders before and after; quotes are not repeatable to the pixel (blur noise), so compare their computed styles instead."
```

Numbering: `0001` to `0099` are code-enforced invariants and carry a `PACS####` tag at the anchor; `0100`+ are process rules that live in prose with no anchor. Append-only: never reuse or renumber, and retire a dead entry with `retired: true` rather than deleting it. Run `pacs check` to verify registry health.
