# Backgrounds

Twelve stills from the shared library (`pietro-works-env/queue/Pietro Dispatch/2026-06-30/bg-db/`), saved here as JPEG quality 84 at 1080 square. All follow the brand look: deep navy, cold cyan, one contained amber accent.

| File | Subject | Good for |
|---|---|---|
| `bg-17.jpg` | camera iris, amber core | covers; anything about video, vision, focus |
| `bg-03.jpg` | fibre strands, one amber streak | settings, data, speed, networks |
| `bg-15.jpg` | cable sweep, amber line | steps, flow, process pages |
| `bg-09.jpg` | dark monolith aisle, amber slit | references, policy, weighty topics |
| `bg-16.jpg` | fibre tips, bokeh | prompts, detail, close reading |
| `bg-11.jpg` | stacked glass sheets, amber edge | layers, versions, pairs, comparisons |
| `bg-02.jpg` | machine row, amber light | quality control, operations |
| `bg-14.jpg` | arched tunnel, amber vanishing point | budgets, long horizons, roadmaps |
| `bg-07.jpg` | glass window grid, one lit pane | records, manifests, databases |
| `bg-13.jpg` | server corridor, amber centre | objections, operations, risk |
| `bg-12.jpg` | gears, amber glint | mechanisms, appendices, method |
| `bg-04.jpg` | server aisle, amber lamp | back cover |

## Using them

- Bands crop the top 250px of the page; set `--pos` so the amber accent lands right of the title, not behind it.
- Full-bleed pages (cover, divider, back cover) put text on the left and the light source on the right.
- Do not repeat a background on consecutive pages. A 12-page document can use 10 or more distinct images.
- In the light theme, photos sit under a heavy paper veil. They read as texture, so pick calm, low-detail images.

## Adding one

Pick a still from the library or another month-old post background, then convert it:
`sips -s format jpeg -s formatOptions 84 <source.png> --out renderer/pdf-report/assets/bg/bg-NN.jpg`

Add a row to the table above. Never put text, logos or a face in a background. New images follow the look rule in `../../prompts/generation.md`.
