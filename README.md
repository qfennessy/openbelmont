# Open Belmont

Created: 2026-12-29. Last edited: 2027-01-02.

A walkable 3D Belmont, Massachusetts, built from open data. Walk or bike any street, search a street, shop or address, lay records over the town map, see the next train or bus by the schedule, cross town on the map, and tap a building to read its public record. This is an early version, at https://openbelmontma.org.

It is a copy of [Open Charlottesville](https://github.com/qfennessy/opencharlottesville) with Belmont's data. That project grew from [Open Medford](https://github.com/natea/OpenMedford) and [Open Cambridge](https://github.com/burhanazeem/open-cambridge). The drone is from Open Cambridge too, and how the jet pack flies is from [Open Brookline](https://github.com/citizenlee/openbrookline), with its [license](viewer/OPEN-BROOKLINE-LICENSE).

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
node tools/snap.mjs                   # the photo app
node tools/floors.mjs                 # every shopfront and window against the ground, and the bridges over Route 2
node tools/check.mjs screens          # the first screen at six sizes, by touch on a phone
node tools/check.mjs keyboard walk    # the walk without a mouse, and Walk pressed at every place and stop
node --test tools/*.test.mjs          # the names at a corner, and saved choices
node tools/check.mjs drone jetpack    # flies, lands, and makes random flights that may go through nothing
node tools/check.mjs bridges          # walks over and under both bridges over Route 2
node tools/data.mjs                   # no private details in the data, and terms for every layer
```

GitHub runs all of these on every pull request and after every merge (`.github/workflows/check.yml`). `SLOW=4` makes the browser check wait four times as long, for a busy computer.

`node tools/pictures.mjs` retakes the landing page's pictures. Add names to retake only some.

## The first screen

Five controls are always there: **Where to?**, **Menu**, the round map, **Walk** and **Bike**. Everything else is one tap inside one of them, or shows only when it is of use, such as the streets at a corner. `screen/` holds this first screen: `screen.html`, `screen.css`, `screen.mjs`, and `access.mjs` for screen readers. The files there are the same in Open Charlottesville and Open Belmont, so make a change in both. Each town has its own lines of the Menu and its own words, here in `belmont/walk/src/menu.mjs`.

A new feature gets a line in the Menu, a switch in Settings or a place on a card, not a button of its own.

## Fly a drone

**Menu → Fly a drone** sends up a small camera drone from where you stand. It is flown as the jet pack is: hold Space or **Up** to climb and Q or **Down** to sink. W, S, A and D fly, and the left and right arrows turn. Hold W for two seconds and it goes fast, or press Shift. On a phone one round pad flies and turns, and a game controller works too. Let go and it holds its place. **Stop flying** brings you back to the street below at any time. **Land** brings the drone down, **Home** takes you back to where it took off, and **Picture** saves what you see.

It flies up to 400 ft over the ground, and under the bridges. It does not land on water. It stays as high as a person's eyes over the ground and over roofs, and a step away from walls. While it flies, every window has its blind down. It passes through leaves, wires and lamp posts. The flying and the drone's shape are from Open Cambridge. Its code loads only when you choose it.

## Put on a jet pack

**Menu → Put on a jet pack**, or **J**, takes you over the roofs yourself. Hold Space or **Up** to climb and Q or **Down** to sink. W, S, A and D fly, and the left and right arrows turn. Hold W for two seconds and you go fast, up to 60 mph, or press Shift. Let go and you hover. On a phone one round pad flies and turns. Buildings are solid below their roofs, and you slide along a wall.

Land on any roof and walk about, with your feet on its slope. Nobody stands on water. Step off the edge and you fall, until Space or Up catches you. **Look ahead** shows what the flyer sees. **J** or **Stop flying** brings you back to the street below. The pack goes up to 600 ft over the ground. As with the drone, every window has its blind down, and the code loads only when you choose it. The flying is from Open Brookline. The person and the pack are our own drawing.

The round map stays with you in the air, and shows more of the town the higher you are. A tap opens the whole map.

In the air a small compass turns with the view and says which way you look, such as "Facing NE". A tap on it turns you to north. N, E, S and W stand on the horizon.

Both share one card (`cockpit.mjs`) and the same keys (`flykeys.mjs`), and `spans.mjs` tells them where the bridges and the railway's banks and cuttings are. On a small phone the words about the pads take the place of the buttons for a few seconds, so the card stays low.

## What is real

The landing page, the walk and every building's card use four words: **Recorded**, **Estimated**, **Drawn** (made up, so that it looks like a street) and **Missing**. The list is in `belmont/walk/src/real.mjs`, and its counts are filled in from the data when the site is built. Geometry mode shows what is recorded or estimated, with nothing drawn. The idea of sorting it this way is from [Open JP](https://github.com/aatmaj28/open-jp).

- Building outlines were traced from pictures of 2011 to 2025. A building finished after April 2025 is missing, except the new Belmont Public Library, which opened in January 2026.
- 8,870 of the 9,740 buildings have a height measured in the USGS laser survey of 2021. Another 164 have an Overture Maps or OpenStreetMap figure, often an estimate, and 705 have none. The library's come from the drawings filed with the Town. A card says "estimated" beside an Overture figure.
- 8,583 buildings have the real shape of their roof, measured in the same survey: 8,384 with sloping or stepped faces and 199 flat. 31 large buildings have flat roof levels. The other roofs are drawn from the assessor's style. Small dormers and chimneys are often missing.
- 8,728 roofs have the color that the State's aerial pictures of spring 2025 show. It is an estimate, because sun and haze change a color. The other roofs take a made-up one.
- 32,543 tree crowns have a height measured in the same survey. Their width and the place of the trunk are rougher. Trees planted or cut down since 2021 are wrong, except on the Town's own list of 8,137.
- Pavement, sidewalks and crosswalks are the Town's own outlines of 2021. The Town states no terms for them. Curb height, lane paint and the bars of a crosswalk are drawn. Outside the outlines, streets come from OpenStreetMap, at the State's width where it gives one and else at a usual width. Driveways are mostly missing.
- Zoning comes from the Town's map, by parcel. The words about what is allowed are our short version of the Zoning By-Law, without its exceptions. The Town's layer also holds owners and prices, and those fields are never asked for.
- Historic districts and the demolition delay list come from the Town's own map and list, matched to buildings by outline and address. A listed place that fails either test is left out: 8 of 182 are, including 3 the list marks as removed.
- The kind of business (gas station, bank, fire station, cinema and so on) comes from the state use code in the assessor's file, and steers how a front is drawn. The file has no business names. The names on signs come from OpenStreetMap.
- From 1917 to 1927 the years panel also shows 404 buildings that are gone today, from the fire insurance map of March 1922. The map gives their outline, material, use and floors. Their heights are estimated from the floors. When each was built and torn down is not known. A building that might still stand is left out, and so are small sheds. In other years, buildings that were torn down are missing.
- Owner names, sale prices and values are never read from the assessor's file. Old maps may show the names printed on them, up to 1940. The atlas of 1898 names every landowner, and the maps of 1905 to 1931 have a few. A card gives the owner of 1931 for 3,516 of today's lots, from the Town's typed lists. They were read by computer: of 100 checked by eye, one had a wrong letter.

## Street photos and mistakes

**Menu → Time and weather** has a date and a time. They put the sun where it really stands over Belmont, with a night after it sets. Where the sun and the moon stand, the moon's phase, sunrise and sunset are worked out in our own code, to within half a degree of the [US Naval Observatory](https://aa.usno.navy.mil/data). The weather, the stars and the colors are drawn. So is which windows, lamps, signs and headlights are lit. A link keeps the choice: `walk/?date=2026-06-21&time=20:15`, or `walk/?light=time` for now. Moonlight casts no shadows, and a sunrise is for a flat horizon.

In the walk, **Menu → Share this spot** has a link to the spot and a street photo, and **Menu → Report a mistake** has the report. The foot of a building's card has the last two. A link such as `walk/#at=42.3958,-71.1765,90` opens at that latitude, longitude and heading, so other city maps can send visitors here. At a bridge over Route 2, `&level=over` or `&level=under` says which level.

A street photo opens Google Street View in a new tab. Looking is fine. Copying is not. Nobody may copy from Street View, trace it or measure from it for this map, whether a picture, a name or a size. [Google's guidelines](https://about.google/brand-resource-center/products-and-services/geo-guidelines/) forbid it. The same goes for anyone helping to build the map, person or program.

Mistake reports go to GitHub issues, which are public. The form is in `.github/ISSUE_TEMPLATE/mistake.yml`.

## Photo app

`/snap/` is a page for a phone, for photographing buildings on a walk. It reads the phone's place and compass, guesses the building, and asks you to confirm it on a small map. With "Keep shooting, sort later" on, it asks at the end instead, for one photo after another. For a bench or a sign, you press its spot on the ground. The photos stay on the phone until you send them to a computer as one `.zip`. Nothing is uploaded.

1. On an iPhone, open https://openbelmontma.org/snap/ in Safari, press Share, then Add to Home Screen. Use it from there: the icon and Safari each keep their own photos.
2. After the walk, press "Get photos ready to send", then Send, and choose AirDrop.
3. On the Mac, open the `.zip` and move its folder into `raw/photos/`, which stays off GitHub and the website. `photos.json` in it says what each photo shows.

Photos are a guide for drawing by hand. None goes into the walk. The code is in `belmont/snap/`, and `node tools/snap.mjs` checks it.

## Rebuild the data

```sh
python3 -m venv venv && venv/bin/pip install -r build/requirements.txt
venv/bin/python build/fetch.py raw            # about 120 MB
venv/bin/python build/build_data.py raw data  # about 2.5 minutes
venv/bin/python build/road_widths.py raw data # width of the pavement, from the State
venv/bin/python build/islands.py data        # islands down the middle of a street
venv/bin/python build/town_streets.py raw data # the Town's pavement, sidewalks and crosswalks. Run islands.py again before a second run
venv/bin/python build/level_streets.py raw data # a finer ground that keeps streets and sidewalks level from side to side, finer still beside Route 2 and under a bank: 40 seconds. Run the next three after it, and all four before roof_levels.py
venv/bin/python build/bridges.py raw data     # where the railway meets a street: bridges, cuttings and the level crossing
venv/bin/python build/rail_bed.py raw data    # the railway's own bed and banks between those places. Run after bridges.py
venv/bin/python build/road_bridges.py raw data # the two bridges over Route 2, from the laser survey: seconds, and a download the first time
venv/bin/python build/laser_trees.py raw data # tree crowns from the laser survey: seconds, and 1 minute more the first time, with a large download
venv/bin/python build/town_trees.py raw data  # the Town's public trees
venv/bin/python build/roof_levels.py raw data # measures the roofs: about 1 minute the first time, with a large download
venv/bin/python build/roof_shapes.py raw data # the faces of each roof: about 1 minute, and 2 more the first time, with a large download
venv/bin/python build/roof_colors.py raw data # the color of each roof, from aerial pictures: about 1 minute, and 5 more the first time, with a large download
venv/bin/python build/stations.py raw data    # platforms, stairs, ramps and benches of the two stations. Run after bridges.py
venv/bin/python build/stop_times.py raw data  # when each bus stop has a bus, by the schedule: 3 seconds. Run again with each new schedule
venv/bin/python build/trains.py raw data      # the two tracks and the commuter train times. Run again when the MBTA puts out a new schedule
venv/bin/python build/card_facts.py raw data  # historic inventory, precinct, open space, flood map, zoning and the Town's historic districts and list for the cards
venv/bin/python build/old_map.py raw data      # the fire insurance map of 1922. First place it with sanborn-maps: the steps are at the top of build/old_map_setup.py
venv/bin/python build/gone_1922.py raw data    # the buildings of 1922 that are gone today, after old_map.py and sanborn-maps: the steps are at the top of the script
venv/bin/python build/old_map_early.py raw data # the fire insurance maps of 1905, 1910 and 1915: 1 minute, after old_map_setup.py and a download of 30 scans
venv/bin/python build/old_map_1898.py raw data # the atlas of 1898: half a minute, after a download of 7 scans
venv/bin/python build/old_map_1931.py raw data # the Town's plans of 1931: 2 minutes, after a download of 68 scans
venv/bin/python build/owners_1931.py raw data # the owners of 1931 for the cards, on a Mac with tesseract: 6 minutes the first time, with a download
venv/bin/python build/air_photo.py raw data    # the State's air photo for the town map: 2 minutes, with a download
venv/bin/python build/map_layers.py raw data   # the layers of the town map, from what the steps above wrote: half a minute
venv/bin/python build/driveways.py raw data   # the driveways read from the State's aerial pictures, and where each meets the curb: 1 minute after roof_colors.py has the pictures. Run after town_streets.py, level_streets.py and town_trees.py
node build/front_paths.mjs                    # a path from each front door to the sidewalk, drawn by rule: 2 seconds. Run after driveways.py and everything that changes the ground, the sidewalks or the houses
venv/bin/python build/shores.py data          # the shore of Clay Pit Pond, drawn in to the Town's trees on its bank: 2 seconds. Run after town_trees.py
node build/trunks.mjs                         # trees known only from the laser survey: the trunk goes beside a driveway or on the bank of a pond, and the crown stays. Where that would bend a narrow tree too much, the mouth of the driveway ends beside it: 1 second. Run after front_paths.mjs and shores.py
venv/bin/python build/views.py                # where each place's visitor stands
```

Building another town? Start with [NEXT-TOWN.md](NEXT-TOWN.md).

`build/places.py` lists the places in the menu. The grid is EPSG:2249 (US survey feet) minus (743000, 2969000), stored as integers in tenths of a foot.

## Publish it

The public address is https://openbelmontma.org. It runs on Vercel, in the project `openbelmont`. `vercel.json` holds the settings, and `SITE_URL` there is the public address. To publish, run `vercel deploy --prod` in this folder. A build without `SITE_URL` uses localhost and asks search engines to stay away.

## Licence

The code is [MIT](LICENSE). Data keeps its own terms, listed in [SOURCES.md](SOURCES.md). The sound clips have a non-commercial condition: read `audio/sfx/SOURCES.md` before any commercial use.

Not a Town of Belmont or MassGIS site, and not endorsed by either.
