# Open Belmont

Created: 2026-12-29. Edited: 2027-01-01.

A walkable 3D Belmont, Massachusetts, from open data. A copy of [Open Charlottesville](https://github.com/qfennessy/opencharlottesville) with Belmont's data. Published at https://openbelmontma.org, on Vercel.

## Commands

```sh
npm ci --prefix viewer && npm ci --prefix tools   # once
node belmont/walk/bundle.mjs                      # build dist/ (about 1 second)
python3 -m http.server --directory dist 8000      # run it at http://localhost:8000
node tools/check.mjs                              # browser check; add place keys, --size 390x844, --mode geometry
node tools/floors.mjs                             # shopfronts and windows against the ground
node tools/pictures.mjs                           # retake the landing page's pictures
```

Run the check at desktop and phone size after a viewer change. Rebuilding `data/` is in the README.

## Where things are

- `belmont/landing/`: the landing page. `build.mjs` fills in its counts, and `files.mjs` makes the place pages and the files for search engines. Set `SITE_URL` when building for the public.
- `belmont/walk/src/`: the viewer. `app.mjs` starts it, `data.mjs` loads data, `ui.mjs` holds the cards and credits, `style.mjs` lists what each mode draws. `styles.mjs` holds Belmont's house styles, their paint and the landmarks. `library.mjs` draws the new library and `townhall.mjs` Town Hall. `real.mjs` is the one list of what is recorded, estimated, drawn or missing: add a line there, not to a page.
- `viewer/`, `tour/`, `trees/`, `journey/`, `walk/`, `audio/`: shared modules (MIT). Fixes made in Open Charlottesville can be copied here, and the other way round.
- `build/`: `places.py` (the menu), `fetch.py`, `build_data.py`, `road_widths.py` (pavement widths), `islands.py` (islands down the middle of a street, read from the State's aerial pictures), `town_streets.py` (the Town's pavement, sidewalks and crosswalks), `level_streets.py` (the ground, set to keep streets level), `bridges.py` (railway bridges, cuttings and the level crossing, drawn by `bridge.mjs`), `rail_bed.py` (the railway's banks between them), `road_bridges.py` (the two bridges over Route 2, drawn by `deck.mjs`), `town_trees.py` (the Town's public trees), `roof_levels.py` (measured heights), `roof_shapes.py` (the real faces of each roof, drawn by `roofs.mjs`), `card_facts.py` (historic inventory, precinct, open space, flood, zoning, the Town's historic districts and demolition delay list), `views.py`. Run them in that order.
- `NEXT-TOWN.md`: notes on building the next town faster. Add to it when something costs time.
- `city:*` layers hold parking lots and cemeteries from OpenStreetMap. The empty ones wait for Town data.

## Saving and publishing

1. Make a branch for each change. Don't commit to `main` directly.
2. Run the checks, then open a pull request with a before-and-after note on what a visitor will see.
3. The owner decides when it is merged.
4. Publish from an up-to-date `main` after the merge, so the public site always matches `main`. The command is under "Publish it" in the README.

## Rules

- Keep records and illustration apart. Geometry mode draws records only. Never invent a height or a fact.
- Never read or publish sale prices, values, contact details, crime, or owner names from after 1940. Names printed on maps and records up to 1940 may be shown (the owner's decision, 2027-01-01). `ASKED` in `build_data.py` lists the only assessor fields that are read. The historic inventory names homes after people, so `card_facts.py` leaves those names out.
- Every new source goes in `SOURCES.md`, the credits (`ui.mjs`) and the landing page's table, with its terms. Don't add a layer without stated terms until the owner decides.
- The page loads nothing from other sites. Keep it that way.
- Looking at Google Street View is fine. Never copy, trace or measure anything from it for this map.
- Coordinates are EPSG:2249 US survey feet minus (743000, 2969000), stored as integers in tenths of a foot.

## Next

1. A map of 1922 from the Library of Congress, with `build/old_map.py` from Open Charlottesville. Read the labels first.
2. A better drawing of the stations. `library.mjs` shows how to draw a whole building from filed drawings, and `townhall.mjs` how to add towers and a front to a measured roof.
3. Commuter trains on the Fitchburg Line. None is drawn yet, so the arms at Brighton Street stand up.
