# Open Belmont

A walkable 3D Belmont, Massachusetts, from open data. A copy of [Open Charlottesville](https://github.com/qfennessy/opencharlottesville) with Belmont's data. Not published yet.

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
- `belmont/walk/src/`: the viewer. `app.mjs` starts it, `data.mjs` loads data, `ui.mjs` holds the cards and credits, `style.mjs` lists what each mode draws.
- `viewer/`, `tour/`, `trees/`, `journey/`, `walk/`, `audio/`: shared modules (MIT). Fixes made in Open Charlottesville can be copied here, and the other way round.
- `build/`: `places.py` (the menu), `fetch.py`, `build_data.py`, `views.py`.
- `city:*` layers hold parking lots and cemeteries from OpenStreetMap. The empty ones wait for Town data. `data/walk/levels.json` waits for roof levels from a laser survey.

## Rules

- Keep records and illustration apart. Geometry mode draws records only. Never invent a height or a fact.
- Never read or publish owner names, sale prices, values, contact details or crime. `ASKED` in `build_data.py` lists the only assessor fields that are read.
- Every new source goes in `SOURCES.md`, the credits (`ui.mjs`) and the landing page's table, with its terms. Don't add a layer without stated terms until the owner decides.
- The page loads nothing from other sites. Keep it that way.
- Coordinates are EPSG:2249 US survey feet minus (743000, 2969000), stored as integers in tenths of a foot.

## Next

1. Measured heights and roof levels from the USGS laser survey of 2021 (`MA_CentralEastern_2021_B21`), with `build/roof_levels.py` from Open Charlottesville.
2. Ask the Town for sidewalk, driveway and road outlines, and what terms apply.
3. A better drawing of Town Hall, the library and the stations.
4. A public address, then `SITE_URL`.
