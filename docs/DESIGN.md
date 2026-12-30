# Design system

How Pietro Dispatch looks, and why. The values live in [`studio/tokens.css`](../studio/tokens.css), the parts are drawn in [`studio/studio.css`](../studio/studio.css), and `showcase.html` shows all of it running on real posts. When this page and the stylesheet disagree, the stylesheet is right. Movement has its own page, [MOTION.md](MOTION.md).

## What we believe

**The picture is the post.** A schedule row is a title and a date until you see the card. So the card leads on every screen, large and uncropped, and text sits beside it.

**Show the work, then get out of its way.** Studio is a dark room for looking at pictures. A control that doesn't help you choose or send a post doesn't get a place in the room.

**The room takes its light from the picture.** Behind each page there is a soft, blurred copy of whatever is on screen. Turn to a warm card and the room warms up. Nobody picks a background colour by hand.

**One bright button.** Cyan fill means go. There is one per view, so you never look for it.

**Nothing leaves without a click.** Posting is public. The page says what will happen and when, then waits.

**Say it out loud.** States are words first. "Waiting" is written down, and amber only helps you find it faster.

## Colour

Colour has a job or it isn't used. Every name below is a token in `tokens.css`.

| Token | Value | Job |
|---|---|---|
| `--s-bg` | `#04070d` | The room |
| `--s-well` `--s-raise` `--s-lift` | `#050912` `#080e1b` `#0d1628` | One step in, one step out, floating |
| `--s-ink` | `#eef4ff` | What you came to read |
| `--s-read` `--s-mute` | `#d6e0f3` `#9fb0d0` | Long text, then supporting text |
| `--s-dim` | `#7284a8` | Counts and labels |
| `--s-off` | `#50618a` | Shelves that are closed. Large type only |
| `--s-cyan` | `#39e8ff` | Go |
| `--s-green` | `#00ff99` | Alive, out in the world |
| `--s-amber` | `#f5b54a` | Waiting on a person or a slot |
| `--s-red` | `#f87171` | Stopped |
| `--s-spectrum` | cyan to green to purple | The one phrase that matters |

Purple never appears alone. It is the far end of the spectrum, and the spectrum belongs to one phrase per screen. On a card that phrase is the turn in the headline.

Lines between things are `--s-line`, a tinted blue at low opacity. Grey hairlines look dirty on this navy.

## Three voices

Clash Display speaks. DM Sans explains. DM Mono counts.

That covers nearly every decision about type. A headline is Clash at 600. A caption or a button is DM Sans. Dates, times and totals are DM Mono, because figures in a fixed width line up.

| Token | Size | Used for |
|---|---|---|
| `--s-t1` | 12px | Facts |
| `--s-t2` | 13.5px | Quiet actions |
| `--s-t3` | 15px | Body |
| `--s-t4` | 25px | Titles and shelves |
| `--s-t5` | 34 to 64px | The next post out |
| `--s-t6` | 46 to 128px | One line that opens a page |

Large type is set tight, near 1.04 with slightly negative tracking. A phrase in the spectrum needs extra room on its right and below, about 0.1em, taken back with a negative margin. The colour only paints inside the word's own box, and tight tracking makes that box end before its last letter does. Headings use sentence case. Mono in capitals is kept for the mark and for card kickers.

## Space and shape

Eight steps from 4px to a full breath of 96 to 200px, and the jumps get bigger as they go. Inside a group use the small end. Between ideas use `--s-8` and let it feel like too much.

Corners follow size: 9px for a thumbnail, 14px for a picture, 22px for a sheet, full round for a pill. A picture that scales keeps the same visible corner, so the radius is divided by the scale.

Boxes are rare. A group is held together by space and alignment, and a hairline is the next thing to try. The only real container is the sheet, which opens over a darkened room when you look at one post.

## Parts

| Part | Class | Rule |
|---|---|---|
| Light | `.light` | Two layers that crossfade, each a blurred copy of the current picture at 42% |
| Mark | `.mark` | Top left on every page, always the way home |
| Press | `.press` | The bright button. One per view |
| Quiet | `.quiet` | Every other action. Text that brightens |
| Tile | `.tile` `.pic` | A picture that lifts 3px, with its fact underneath |
| Shelf | `.tab` | A title you can choose, with its count beside it |
| Item | `.item` | A thumbnail, a title and a time, in a list of what goes out |
| Sheet | `.sheet` | One post opened. The rest of the room goes dark |
| Toast | `.toast` | One sentence about what just happened |

Every focusable part shows a 2px cyan outline, 4px away from its edge.

## Cards

The posts have their own rules, because they are read in a feed at the size of a thumb.

- Square cards are 2160 by 2160. Fluxograms are 2400 by 822 and article covers 1920 by 1080.
- A news headline takes two lines at most. The summary takes exactly two, and its second line is at least three quarters full.
- One phrase in the headline carries the spectrum.
- The picture is dark, with one warm light in it. The bottom third stays calm so the words can sit there.
- No line ends with a single word on its own.
- One portrait signs everything, the dark one, on light cards as well.

The renderers measure the fit rules in the browser and report a card that breaks them.

## Pages that show the work

The project page and the README share one language with Studio, at a bigger scale.

- Open on the work itself, large and slightly tilted, with the name over it.
- Each section is a statement on the left and a short explanation on the right, then a picture as wide as the page allows.
- Pictures sit on the ground colour with no frame. Their edges fade out, or their shadow is the colour of the page.
- When a piece has a dark and a light version, the scroll uncovers one over the other. It stands half and half when the picture is in the middle of the screen.
- Captions in DM Mono carry the plain facts. A number is counted, or it stays out.
- Finish with one line and one press.

## Before it ships

Look at it at 1440 and at 390 wide, with a long headline, with nothing in the queue, and with something that failed. Then read it once with animation turned off.
