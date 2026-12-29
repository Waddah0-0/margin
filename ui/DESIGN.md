# Design notes

How the web UI looks and behaves, and the reasons behind it.

## The margin

margin's agents show their work, and the name says where that work goes. So every page is
ruled like a sheet of paper. A thin red line runs down it, from below the top bar to the
footer. Left of the
line is the margin, and it holds notes: the name of a section, a count, when a run started,
which model it used. Right of the line is the content the note is about.

Everything on a page is one of these rows (`Block`, or the `m-grid` class for lists whose
rows carry their own notes). Labels are right-aligned against the line and content starts
after it, so the line is the one axis the whole page hangs from. On a phone the margin folds
away: notes sit above their content and the line moves to the edge.

The idea repeats where it is most useful. In the AI Code Detector's result, the notes on
marked code sit in the code's own margin, level with the lines they are about. In the Commit
Graph's tree, a commit's notes hang in the page margin, level with the commit. The tree's
lanes are ink, not one colour per branch: red still only means flagged (a revert, a quick
fix).

Hairlines separate sections and a firm rule starts each list. The launcher has a small
illustration of marked paper and a pencil, drawn in the same inks as the page.

## Colour

Paper, ink, and an editor's two-ended pencil.

- Red marks what is flagged: evidence that reads AI-like, a warning, an answer nobody
  confirmed, a run that needs you.
- Blue marks what is checked: evidence that reads human-like, a number that was recomputed,
  a run in progress, keyboard focus.

Nothing else is coloured. The primary action is filled with ink, and there is one per view.
Text links are underlined. The margin rule and the launcher sketch borrow the pencil colours.
Behind the page sits a faint warm light, like a desk lamp on the paper.

The tokens are in `src/styles/theme.css`, written by hand. Each one holds its light and dark
value with `light-dark()`, so the theme switch only changes `color-scheme`.

## Type

Three voices, so you can tell who is speaking:

- Archivo, a grotesque, sets navigation, section labels, and buttons.
- Newsreader, a serif, sets page titles and what agents write, including summaries, findings,
  stories, progress updates and estimates.
- JetBrains Mono is evidence: code, paths, ids, measured numbers.

All three are bundled (SIL Open Font License). Text is in sentence case. Capitals are kept
for a few small column labels.

## Measuring

Numbers are drawn on rulers. Run progress, the detector's 0 to 1 scale and score meters
all use the same ticks. A weight is a bar that grows from a centre line, red to the right
and blue to the left.

## Shape and motion

Controls have 5px corners, a 1px border and a solid fill. Shadows appear only on things
that float over the page (the agent menu, the fact panel).

Motion is short and only shows a change of state: a page settling in, a panel opening, the
progress needle moving. With `prefers-reduced-motion` it goes away.

## Where things are

- `src/styles/`: `theme.css` (colour), `tokens.css` (type, the margin grid, small shared
  classes), `base.css` (resets).
- `src/components/Block.tsx`: the margin row and the list head.
- `src/components/Shell.tsx`: the top bar and the footer.
- Icons are Phosphor, regular weight, used sparingly. `src/components/icons.ts` lists every
  one the UI uses.
