# Motion system

How things move in Pietro Dispatch: in Studio, on the page that presents it, and in its film. The look is described in [DESIGN.md](DESIGN.md).

## What motion is for

It answers a person, or it shows where something went. When a card from the grid grows into the opened sheet, you know which one you picked without reading anything. That is the test for any movement here. If removing it loses no information and no answer, remove it.

Movement arrives fast and settles slowly. Nothing bounces.

**The more often you see it, the less it moves.** A hover happens all day, so it gets a colour change. Opening a post happens a few times, so it earns a real movement. The opening of a film happens once.

**One movement, not ten.** When several things change together they belong to one motion with one curve. A row of parts arriving one after another makes a reader wait for the last one, so a group is done within 300ms.

**Lift means it opens.** Only something you can press rises under the pointer.

## In Studio

The speeds are tokens in [`studio/tokens.css`](../studio/tokens.css).

| Token | Value | Used for |
|---|---|---|
| `--s-fast` | .2s | A colour, a border, a hover |
| `--s-mid` | .35s | A tile lifting |
| `--s-slow` | .7s | Something travelling across the page |
| `--s-ease` | `cubic-bezier(.2,.7,.2,1)` | All of the above |

Four movements have timings of their own.

| Movement | Timing |
|---|---|
| The queue turning to the next card | .75s move, .6s fade |
| The words beside it arriving | .6s, rising 12px, 50ms apart |
| The room changing its light | 1.2s crossfade |
| A tile growing into the sheet | .42s view transition |

The queue recedes by position, size and brightness together. Each card behind the first stands at .60, .38, .25 and .17 of its size, and is dimmer than the one before.

## On a page

A public page is read slowly, so it gets four lengths, each double the last: .16s, .32s, .64s and 1.28s. The first answers a finger. The last is for a picture arriving as you scroll.

Two curves cover it. `cubic-bezier(.2,.7,.2,1)` answers and arrives. `cubic-bezier(.35,0,.15,1)` glides between two states of the same thing, such as the ground colour changing from one section to the next.

Arrivals rise 48px, happen once, and are kept for pictures. Text is simply there. A wall of drifting pictures takes 150 to 190 seconds to pass, slow enough to read a headline on the way, and it has a pause button because it never ends by itself.

### When a list explains a picture

The word and the thing it names move together. In the six-layer card, Picture lights up in the spectrum while only the picture leaves the stack, then Shade, and so on to the signature. The words that aren't being explained stay quiet.

Layers in depth are painted in order, back to front, and each carries the whole camera in its own `transform`. Leave the sorting to `preserve-3d` and two layers that almost touch can swap places for a frame, which shows as a flash.

## What we never animate

- **Blur.** A changing blur radius repaints the whole layer on every frame. Blur a still copy and fade its opacity.
- **Width, height, top or left.** Move with `transform`.
- **Shadows on something large.** Fade in a second layer that already has the shadow.
- **Anything that loops beside text.** The drifting wall sits behind the title and nowhere else.

A video or a loop runs only while it is on screen.

## When motion is turned off

`prefers-reduced-motion` removes all of it. Every element must already be in its final place without the animation, and a film shows its poster with controls. Nothing on a page may depend on having moved.

## The film

The showcase film is made from the real interface. Nothing is mocked up, so when Studio changes the film can be shot again.

**The page runs on a virtual clock.** Time stands still while a frame is captured and then moves on by an exact step. A slow frame costs patience, never smoothness.

**The camera is a transform.** The page sits in a 3D scene, and a shot is two camera positions with an easing between them.

**The whole scene moves as one.** Camera, card and light share a single continuous motion that eases into place. A part that starts late or stops early shows the seams. The next shot picks up in the direction the last one was already going.

**Every frame is five.** Five moments within each frame are averaged, and that gives real motion blur. The master is 3840 by 2160 at 29.97 frames per second and every smaller file is made from it.

### Curves on film

| Name | Curve | Used for |
|---|---|---|
| Expo out | `.16,1,.3,1` | Words arriving |
| Quint out | `.22,1,.36,1` | Interface parts and the pointer |
| Cubic in and out | `.65,0,.35,1` | Camera moves |
| Quart in and out | `.76,0,.24,1` | A camera move that has to feel deliberate |
| Glide | `.3,.32,.3,1` | A shot that enters already moving |

### Rules for a cut

- About 30 seconds, with a shot every two seconds or so.
- The first second shows the thing itself. A title can wait.
- One idea per shot. A viewer without sound must follow it.
- A glow sits behind the subject and fades out completely before the edge of the frame. It is never cropped.
- Titles are two short lines with no full stop. One phrase carries the spectrum.
- A title sits on the scene, which falls out of focus behind it. We never cut to an empty card.
- Close-ups enlarge the page with `zoom`, so the text is drawn again at that size. Scaling up a finished layer makes it soft.
- Replace small pictures with their originals before a close-up.
- End on the name and hold it for two seconds.

### Things that break the capture

`will-change` freezes a layer at its first resolution. View transitions run on the real clock, so the film replaces them with the same movement on virtual time. A font or picture that loads late lands in the middle of a shot, so everything is decoded before the first frame.

## Loops

A loop shows one interaction, from rest back to rest, in four to eight seconds. The last frame matches the first. Use 20 to 25 frames per second and keep each file under 5 MB.

On the web page a loop is a silent video. In the README it is an animated WebP with a transparent edge, so it sits on GitHub's light and dark pages alike.

## Delivery

| File | Size | Format |
|---|---|---|
| Master | 3840 by 2160 | H.264, 29.97 fps |
| Page film | 1920 by 1080 | AV1, HEVC and H.264, in that order |
| Loop on the page | 1600 wide | AV1 and H.264, no sound |
| Loop in the README | up to 1600 wide | Animated WebP |

Colour is BT.709 and pixels are 4:2:0. The film starts on its poster frame, so nothing jumps when it begins to play.
