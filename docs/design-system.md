# Design system

All values live in `app/frontend/css/tokens.css`; components are in `app/frontend/css/app.css`.

## Tokens

| Group | Tokens | Use |
|---|---|---|
| Surfaces | `--bg`, `--surface`, `--tile`, `--raised` | Page, cards, tiles inside cards, controls and menus |
| Text | `--text`, `--text-2`, `--text-3` | Primary, secondary, muted |
| Lines | `--line`, `--line-strong` | Dividers, control borders |
| Accents | `--teal`, `--blue`, `--amber`, `--orange`, `--purple`, `--red` | Each with `-fill` (shapes) and `-soft` (tinted background) |
| Shape | `--r-card`, `--r-tile`, `--r-pill` | 28 px, 18 px, pill |
| Type | `--font`, `--mono` | System fonts only; ids are shown in mono |

Meaning of the accents: teal is healthy or active, amber is light and warnings, orange needs attention, blue is doors and wired links, purple is motion and Zigbee, red is offline.

## Themes

Light and dark define the same tokens. There is one choice, the same in the theme menu, the settings and the setup: Light, Dark or Automatic (dark only while the sun is known to be down, otherwise light).

## Layouts

| Layout | When | Artwork |
|---|---|---|
| Phone | Up to 699 px wide, or up to 499 px high | None. Room list, flow tiles and device list instead |
| Tablet | 700 to 899 px | Floor plan, property illustration, network map |
| Landscape tablet | 900 to 1099 px | The same. On Home, lights and music sit beside the floor plan, Tonight under it, and the other cards below both |
| Desktop | From 1100 px | The same as a landscape tablet, with wider grids; from 1280 px at full size |

Below 1024 px the top bar keeps its icons and drops secondary labels. The narrowest width is 320 px: a small phone, or a larger one with its display zoomed in. Below 375 px a long button and a card's header may take two rows.

On a phone the screen's title is in the top bar and the language and theme menus are in the settings. Home shows only what can be tapped as a chip; the other facts are one line of text. The pencil in the top bar starts editing, and the floors' own edit button follows it.

On a landscape tablet and a computer every home card has a place: the left or right column, above or under the floor plan, or the bottom row. From 1280 px both columns can be used; below that there is one, on the left when all its cards are. The arrows move a card within its place; the menu or a drag moves it to another. The user's card order is one list for every layout, so a phone and an upright tablet show the same order in one column. Both columns end at the same height. Cards on Energy are packed: each next card goes into the shortest column (`packCards` in `main.js`).

## Components

Card, tile, chip, button (default, solid, gold, dashed, danger), icon button, segmented control, toggle, range, text field, select, banner, sheet, menu, toast. Buttons, fields and list rows are at least 44 px high; a toggle is drawn 62 x 36 px and can be touched 44 px high. A select is drawn by the dashboard itself, so it has the same height and border in every browser.

Every card starts with the same header: an icon in a circle and a title; the small capitals are for sections inside a sheet. A segmented control picks one of a few short choices and wraps instead of scrolling sideways; where several can be on, use chips with a check mark. A button that hides something says hide, not remove. Colour never carries a state alone: add a word, a mark or a pattern.

Editing patterns:

- A destructive action needs a second tap on the same button.
- Editing ends with Done in the bar on top. A panel inside an editor closes with Close.
- Everything that can be dragged (a card by its handle, a room or part on the floor's grid) also has buttons or a menu. Nothing depends on dragging, and a drop that would overlap something is refused.
- A missing reference uses the dashed amber tile with the id in mono.

## Icons and artwork

Icons are inline 24 px stroke SVG in `js/icons.js`. The floor plan, the property illustration and the network map are generated SVG and positioned HTML. They are schematic and do not depict a real building or network. The icon for a home screen (`icon.png`) is a drawing of the same kind. The property is drawn from the household's own arrangement (`house.js`), and its scale and the places of the callouts follow from that; the default is a made-up house.

Both drawings have to stay light for an old tablet: many small shapes of one colour are one `path`, there are no filters or blurs, and the moving energy lines are an SVG of their own over the house, so a frame never repaints the house. They move in small steps instead of on every frame. A test keeps the house under 330 elements for 250 plots put together at random.

## Accessibility

- Text pairs meet WCAG AA (4.5:1) in both themes, and icons 3:1; `tests/unit/contrast.test.js` checks the tokens. A white icon goes on a `-box` colour, not on a `-fill`; on amber it is dark.
- What tells how something is never fades: on a locked device a lamp keeps its colours and gets a lock, and something that is put to rest turns grey instead of transparent.
- "Increase contrast" of the device (`prefers-contrast`): muted text reaches 7:1, lines and the edge of a switch 3:1.
- Visible focus ring for the keyboard (a touch hides it, except on a text field), focus trap and Escape in sheets, focus returns to the control that opened a sheet, and after the doorbell or a timer to where it was.
- Every control has a name of its own. Two with the same words say what they belong to, or are in a group that does.
- State is never shown by colour alone: labels, icons or line styles carry it too.
- Animation is limited to the energy flow and stops with reduced motion.

## Browser support

Safari 15 is the floor, because older tablets end at iPadOS 15.8. No CSS nesting, `:has()`, container queries or range media syntax, and ES2021 syntax at most. Lint enforces this against `.browserslistrc`.
