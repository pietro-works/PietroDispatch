<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/hero-dark.webp">
  <img src="docs/assets/showcase/hero-light.webp" width="100%" alt="Pietro Dispatch, a row of finished news cards with a cracked padlock in the middle">
</picture>

### News in, cards out.

A story goes in as a line of text. It comes out as a finished post,
with a picture painted for that one story and type that found its own size.

[See it move](https://pietro.works/in/design-automation/) &nbsp;·&nbsp; [Run it](#run-it) &nbsp;·&nbsp; [The rules](docs/DESIGN.md)

</div>

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-layers-dark.svg"><img src="docs/assets/showcase/t-layers-light.svg" width="236" alt="One card, six layers"></picture></h3>

<div align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/showcase/build-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/showcase/build-light-still.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/build-dark.webp">
  <img src="docs/assets/showcase/build-light.webp" width="100%" alt="A news card comes apart into picture, shade, dots, frame, words and signature. The headline is typed again and the card closes.">
</picture>
</div>

A card is a page in a real browser, so nothing is flat until the last moment. The picture is dark with one warm light in it, a shade keeps white type readable, and the signature never changes corner.

The headline sizes itself. It starts at 96 pixels and steps down until it sits on two lines. If it still needs three at 54, the check fails and the sentence has to get shorter. Nobody nudges a line break, and the finished file is 2160 pixels on each side or it isn't saved.

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-room-dark.svg"><img src="docs/assets/showcase/t-room-light.svg" width="304" alt="The work lights the room"></picture></h3>

<picture>
  <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/assets/showcase/queue-dark-still.webp">
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/showcase/queue-light-still.webp">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/queue-dark.webp">
  <img src="docs/assets/showcase/queue-light.webp" width="100%" alt="The Studio queue turning from card to card, with the next post large and the rest waiting behind it">
</picture>

Studio opens on the next post going out, as large as it deserves, with the rest of the week lined up behind it. The arrow keys turn the queue. In the app the wall takes its colour from whichever picture is in front, so a warm card makes a warm room.

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-books-dark.svg"><img src="docs/assets/showcase/t-books-light.svg" width="211" alt="A person books it"></picture></h3>

<div align="center">
<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/showcase/booking-still.webp">
  <img src="docs/assets/showcase/booking.webp" width="100%" alt="In the schedule, a card opens, the caption is read, and Schedule is pressed. The card joins the list on the right.">
</picture>
</div>

Every news story arrives as two versions. Two reviews come first, one for taste and grounding, one for format. Then somebody opens the card, reads the words and picks an hour. Nothing is posted without that click.

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-makers-dark.svg"><img src="docs/assets/showcase/t-makers-light.svg" width="271" alt="Eight makers, one look"></picture></h3>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/makers-dark.webp">
  <img src="docs/assets/showcase/makers-light.webp" width="100%" alt="Slides at 2160 by 2160, a fluxogram at 2400 by 822, an article cover at 1920 by 1080, a tutorial and a quote at 2160 by 2160, and a profile banner at 1584 by 396, all in the same type and light">
</picture>

News is the first of the eight. Each maker is a canvas with one job, and all of them draw from the same type and the same light. Slides also come out as a PDF, and the banner is done once a year.

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-prints-dark.svg"><img src="docs/assets/showcase/t-prints-light.svg" width="142" alt="PDF reports"></picture></h3>

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/report-dark.webp">
  <img src="docs/assets/showcase/report-light.webp" width="100%" alt="Five pages of a PDF report called The design pipeline: the cover, a map of eight stages, a chart of type sizes, a full-page statement and a page of checks">
</picture>
</div>

Reports are written as plain HTML with a set of ready pages and parts, then printed to an ordinary PDF with live links. The one above is about running a design pipeline, and its drawings are to scale. [Read it, 8 pages](https://pietro.works/in/design-automation/the-design-pipeline.pdf).

<br>

<h3><picture><source media="(prefers-color-scheme: dark)" srcset="docs/assets/showcase/t-rules-dark.svg"><img src="docs/assets/showcase/t-rules-light.svg" width="329" alt="The rules are written down"></picture></h3>

Clash Display speaks, DM Sans explains, DM Mono counts. Cyan is the one thing to press, green means alive and amber is waiting on someone. The three-colour spectrum gets one phrase on a screen, never two.

[docs/DESIGN.md](docs/DESIGN.md) has the look and the reason behind each number. [docs/MOTION.md](docs/MOTION.md) does the same for everything that moves, on screen and on film.

<br>

### Run it

You need Node 20 or newer, and Chrome.

```bash
npm install
npm run studio
```

That opens Studio, and seven of the eight makers work straight away. The posts themselves aren't in the repo, so on a fresh copy the queue has nothing to show. Reports also need the Pietro.works style tokens, which live in another project.

To paint and render a set of news cards from the command line, prepare a folder with `prompts.json` and `cards.json`, then:

```bash
export OPENAI_API_KEY=...
node pipeline/generate-images.mjs --in work/news-<date>/prompts.json --out work/news-<date>/backgrounds
node renderer/news.mjs --cards work/news-<date>/cards.json --root work/news-<date> --out work/news-<date>/cards --check-fit
```

Backgrounds come from GPT Image 2. Choosing the stories and writing the words happens before these two commands, following the specs in `prompts/`.

```
index.html  dashboard.html   Studio: the queue and the schedule
showcase.html                the design system, live
studio/                      tokens, styles and shared parts
renderer/                    one template and one exporter per maker
renderer/pdf-report/         pages and parts for printed reports
pipeline/                    backgrounds, delivery, archive
prompts/                     the voice, and a spec for each maker
tools/                       the Studio server, the asset index, publishing
docs/                        design and motion rules
```

<br>

### Status

In daily use. 167 posts went out between 3 July and 29 December 2026. News made 95 of them, from 71 stories.

The brand system is proprietary. The pipeline is shared as a reference build.

<br>

<div align="center">
<a href="https://pietro.works"><img src="docs/assets/pietro.webp" width="80" height="80" alt="Pietro Impagliazzo"></a>
<br>
<a href="https://pietro.works">Pietro Impagliazzo</a>
<br>
<sub><a href="mailto:amazing@pietro.works">amazing@pietro.works</a> &nbsp;·&nbsp; <a href="https://www.linkedin.com/in/pietro-works/">LinkedIn</a></sub>
<br>
<sub>Wrocław, Poland &nbsp;·&nbsp; <a href="https://pietro.works/cv/">CV</a> &nbsp;·&nbsp; <a href="https://pietro.works/in/design-automation/">Design automation</a></sub>
</div>
