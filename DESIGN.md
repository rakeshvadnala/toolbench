# Toolbench design direction

Direction chosen by the owner: **clean neutral, blue accent**. Light and dark are both first-class.

Dial: ENERGY 2 / RHYTHM 1 / MOTION 1
(RHYTHM 1 on purpose: this is a tool shell, panes must be predictable.)

## Themes
Two themes, Light and Dark, each a true-neutral gray ramp plus one blue accent. Colors live in `styles.css` as tokens; `THEMES` in `app.js` lists them. With nothing saved, the app follows the operating system setting. Themes saved by older versions (Graphite, Ember, Solder, Paper, Sage) map to Dark or Light.

## Identity
- Neutral grays carry the surfaces; blue marks what is active or primary (primary buttons, active tab bar, selected tree row, focus ring). Green and red are for status only.
- Code colors come from the `--syn-*` tokens so editors, trees and notes agree: keys/properties blue, strings green, numbers orange, booleans and keywords red, comments gray.
- Type: IBM Plex Sans for UI, IBM Plex Mono for code. One family; hierarchy from size and weight.
- The array or object under the cursor in the JSON editor is tinted soft amber (`--block-hl`), not blue, so structure highlighting never reads as a selection.
- Shapes: 4 to 8px radius, hard 1px borders, no pills.
- Motif: one 2px blue line marks "you are here" (active tab, selected tree row).
- Dividers between side-by-side panes, and between stacked panes (`.vstack` / `.vpane`), can be dragged (or moved with arrow keys; double-click resets).
- Notes: row actions appear on hover or focus so the sidebar reads as a list; preview text stops at 72 characters for reading comfort.
- HTML previews sit on white, because that is the browser default a page is written against.
- Shadow only on things that float (palette, modal, toast, mobile drawer). No blur, glow, gradients or background patterns.

## App icon
- The bracket mark from the original logo: white brackets and a pale blue dot on a blue (#1a66d9) rounded tile. A filled tile keeps it recognisable at 16px in a browser tab.

## Open items for the owner
- The topbar wordmark is text. Swap in a final logo when you have one.
