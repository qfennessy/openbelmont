# Open Belmont

Created: 2026-12-29. Last edited: 2026-12-29.

A walkable 3D Belmont, Massachusetts, built from open data. Walk or bike any street, search an address, cross town on the map, and tap a building to read its public record. This is an early version, and it is not published anywhere yet.

It is a copy of [Open Charlottesville](https://github.com/qfennessy/opencharlottesville) with Belmont's data. That project grew from [Open Medford](https://github.com/natea/OpenMedford) and [Open Cambridge](https://github.com/burhanazeem/open-cambridge).

## Run it

You need Node 22 or newer and Python 3.

```sh
npm ci --prefix viewer
node belmont/walk/bundle.mjs
python3 -m http.server --directory dist 8000
```

Open http://localhost:8000. The landing page is at `/` and the walk is at `/walk/`.

## Check it

You need Google Chrome.

```sh
npm ci --prefix tools
node tools/check.mjs                  # landing page, place pages, Belmont Center and Cushing Square
node tools/check.mjs --size 390x844   # the same on a phone
node tools/floors.mjs                 # every shopfront and window against the ground
```

`node tools/pictures.mjs` retakes the landing page's pictures. Add names to retake only some.

## What is real

Geometry mode draws records only. Illustrated mode adds facades, windows, cars, people and tree shapes, which are invented and labelled as illustration.

- Most building outlines were traced from a picture taken in 2011. Newer houses may be missing.
- Building heights are from Overture Maps, and many are estimates.
- Belmont publishes no sidewalk, driveway or road outlines with stated terms. Sidewalks are drawn only where OpenStreetMap has them.
- Owner names, sale prices and values are never read from the assessor's file.

## Rebuild the data

```sh
python3 -m venv venv && venv/bin/pip install -r build/requirements.txt
venv/bin/python build/fetch.py raw            # about 110 MB
venv/bin/python build/build_data.py raw data  # about 2 minutes
venv/bin/python build/views.py                # where each place's visitor stands
```

`build/places.py` lists the places in the menu. The grid is EPSG:2249 (US survey feet) minus (743000, 2969000), stored as integers in tenths of a foot.

## Publish it

`vercel.json` is ready for Vercel. Set `SITE_URL` there to the public address, such as `https://example.org`. Without it, the site map uses localhost and search engines are asked to stay away.

## Licence

The code is [MIT](LICENSE). Data keeps its own terms, listed in [SOURCES.md](SOURCES.md). The sound clips have a non-commercial condition: read `audio/sfx/SOURCES.md` before any commercial use.

Not a Town of Belmont or MassGIS site, and not endorsed by either.
