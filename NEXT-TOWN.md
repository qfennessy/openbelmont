# Building the next town

Created: 2026-12-29. Last edited: 2026-12-30.

Notes from making Open Belmont out of Open Charlottesville, to make the next one easier. Add to them when something costs time.

## The short version

Write one file, run one command, see a first map:

```sh
venv/bin/python build/new_town.py "Watertown" ~/towns/watertown          # writes town.json, under a minute
venv/bin/python build/town.py ~/towns/watertown --site                   # downloads and builds, about 10 minutes
TOWN_DIR=~/towns/watertown node tools/serve-town.mjs                     # look at it
```

`new_town.py` takes `--from <a raw folder>` to copy the statewide files you already have, instead of downloading them again. The `skipped:` line at the end of `town.py` says what the town does not have.

To choose a town, or to see what one has before you start:

```sh
venv/bin/python build/find_sources.py raw Arlington Lexington            # or --county Middlesex, about a minute for 54 towns
```

It says which laser survey covers all of the town, its rail stations, whether it has a TreeKeeper map of its trees, and which layers of its own are open on arcgis.com. Add `--out <folder>` for the full list with links and the terms written on each. Most have no terms written: ask the town.

The viewer is not the work. Finding a town's own sources, reading their terms and joining the records is the work.

## The town is one file

`town.json` holds the name, the State's number, the boxes, the grid's origin, the tree tile, the laser survey, the places and what the town has of its own (`own`). The build scripts, the walk, the landing page and the tools read it. Belmont's is at the top of the repository. Another town has its own folder with `town.json`, `raw/`, `data/` and `dist/`, and `TOWN_DIR` names it.

- `build/new_town.py` writes the first one from the State's town list, the town's outline, the list of laser surveys, OpenStreetMap and one question to the historic inventory.
- `build/town.py` runs the steps in order, skips the ones a town has nothing for and says so. Run it again after a failure and it goes on where it stopped. It adds to `town.json` what only the downloads tell: the assessor's year, the years of the outlines' pictures and how far the tree map lies off.
- The words were written for Belmont. `belmont/walk/src/town.mjs` puts the other town's name and years in them, and leaves out each sentence about something its data does not have. A new sentence about something not every town has needs a rule there, or a `data-needs` on its element in the HTML.

## A trial: Watertown

2026-12-30, on a busy Mac. Picked because it has no commuter rail, no town layers and no tree list of ours, is called a town but runs as a city, and shares a line and a street name with Belmont. So most of what is optional was missing.

| What | Result |
|---|---|
| `new_town.py` | 18 seconds, with the statewide town and bus files copied from Belmont's |
| Downloads | 100 seconds for all but the laser survey |
| Laser survey | 1 minute to read the roofs, and about 700 MB kept |
| `build_data.py` | 18 seconds (Belmont took 200 to 230 seconds when the Mac was busier) |
| Roof shapes | 335 seconds on 2 processes |
| All steps | about 7 minutes of work |
| Disk | 1.0 GB downloads, 12 MB data, 16 MB site |
| Got | 10,018 buildings, 8,930 measured or re-measured heights, 8,721 roof shapes, 14,397 tree crowns, historic records on 990 buildings, 9 bus routes |

What broke, all fixed: the parcel files have other years in their names (`CY25_FY26`); one folder being there stopped all three State downloads; the historic inventory has a code (`NRDOE`) that Belmont does not, so it is left off the cards until someone looks it up; the best library and square were lost to worse ones when picking places.

Trees: the fit moved Watertown's 30 ft east and 6 ft south, the same as was found by hand in Belmont, from 49% to 91% of the survey's tree points under a crown. It gives 30 east and 9 south for Belmont.

## Still by hand

- **Look over the places.** Watertown Square was not found, and City Hall faces a wall from too near.
- **Terms and new sources.** A town's own layers (pavement, sidewalks, trees, zoning, historic districts) need their terms read. `fetch.py`, `town_streets.py` and the zone names in `card_facts.py` are still Belmont's.
- **Railway.** `bridges.py`, `stations.py`, `trains.py` and `islands.py` hold Belmont's own places. A town with a railway has no bridges, cuttings or trains until these are listed.
- **Landing page pictures.** A town has none until `TOWN_DIR=... node tools/pictures.mjs` is run. The icons still show Belmont's B.
- **The browser check** (`tools/check.mjs`) still names Belmont's places and buildings.
- **Publishing.** Set `site` and `repo` in `town.json`, and `SITE_URL` when building. Without `repo` the site has no report buttons.
- **A town on two tree pictures or two laser surveys.** Two tree tiles are handled. Two surveys are not.
- **A subway** is not drawn. Only commuter rail and buses are read.
- **The year under the tree pictures** ("imagery © 2016 Vantor") is for tile `0302332121`. Check it on another tile.
- **Credits** are still written in four places: `SOURCES.md`, `ui.mjs`, the landing page and `files.mjs`. Making them one list means rewriting each, because each words them differently.

## Where to look, in order

Nationwide, so the same for every town:

| Need | Source | Notes |
|---|---|---|
| Measured roofs | [USGS lidar on Amazon](https://registry.opendata.aws/usgs-lidar/) | Check this first. List the names with `https://usgs-lidar-public.s3.amazonaws.com/?list-type=2&delimiter=/&prefix=MA_` |
| Ground | USGS 3DEP `exportImage` | One call, and it can answer in the town's own grid |
| Streets, paths, shops | OpenStreetMap | Save the extract in the repository. The public servers often refuse |
| Spare heights | Overture Maps | Many are computer guesses |
| Tree crowns | Meta and WRI canopy height | Named by map tile |
| Flood areas | FEMA National Flood Hazard Layer | Its server drops about half the calls, so retry. Ask for simpler shapes, or 266 areas weigh 25 MB |
| Old maps | Library of Congress, Sanborn collection | Search by town. Public domain. Do not click corners by hand: slide today’s property lines over each crossing on the sheet (`build/old_map.py` says how). The script that does this was not kept |
| Buses and trains | The transit agency's GTFS file | |

For any Massachusetts town, MassGIS has the rest, and says it is public domain:

- Outlines and parcels: `download.massgis.digital.mass.gov/shapefiles/`, by the town's number.
- Historic inventory, precincts, open space: map services, listed at [one address](https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services) and [another](https://arcgisserver.digital.mass.gov/arcgisserver/rest/services/AGOL).

For the town's own layers, search arcgis.com for the town's name, find the account that owns the results, then list everything it owns. This found Belmont's sidewalks and roads, which a web search did not.

## What went wrong, so check it early

- **The first pass said the Town had no sidewalk outlines with terms.** It has outlines, but no terms. List the town's account before writing that something does not exist.
- **The survey had a different name from the one in our notes.** `MA_CentralEastern_2021_B21` is not on Amazon. `MA_CentralEastern_1_2021` is.
- **The transit feed's rail line is not a track.** MBTA's one shape wanders between the two tracks, and both directions ran on it. Take the tracks from OpenStreetMap's `usage=main` ways, and check what measured the line (a cutting, a crossing) against them: ours lay 17 ft off under one bridge. `build/trains.py` does this.
- **Outlines have dates.** We called them "2011". 461 are newer, up to April 2025. Read the date field and show it on the card. Don't measure an outline that is newer than the laser survey.
- **Read the survey one layer deeper for roofs.** The next layer takes 2 minutes to download and gives about three times the points in all, which is enough to see dormers.
- **Outlines and the survey disagree by up to 7 feet.** Slide the points under the outline first (`place` in `build/roof_shapes.py`), or every ridge is off center.
- **The survey calls most garages shrubs.** It sorts by height. Take those points too on a small outline, and let the fit of the roof decide.
- **An outline with bare ground in the survey is not a torn-down building.** It can be one that was not built yet: Belmont had five, and the assessor dates one to 2021.
- **Other maps' extra buildings are mostly not real.** Overture had 187 that MassGIS did not. The laser showed a clear roof on 24. We added none.
- **Trees look like roofs.** A few houses came out over 50 ft tall. Compare each height with the storeys on record: Belmont's two-storey homes measure 23 ft in the middle of the range.
- **Ask for the town's own tree list first.** Many towns use TreeKeeper, which shows a public map with no download button. `fetch.py trees` reads it. It gives the kind, trunk and height of each street tree, and it showed that our satellite trees were out of place.
- **Check where the satellite trees fall.** In Belmont the whole tree map lies 30 ft too far west, so trees stood in porches. Slide it over the laser survey's tree points (class 5) in small steps and keep the best fit: 91% of the points matched, against 60% before.
- **Roads under a railway need their own step.** The ground grid has a post every 50 ft, so the track dipped to the street, and the build left out the road because the map calls it a tunnel. List every place where a road and a railway cross, then add them to `build/bridges.py`: the road underneath (`BRIDGES`), the road above (`CUTS`) or both at one level (`LEVEL`). The survey has a class for bridge decks (17), so the deck and the track can both be measured.
- **Measure the whole railway, not only its bridges.** On ground posts 50 ft apart the track rose and fell with the lawns and went under them. `build/rail_bed.py` reads the 10 ft survey across the line and puts in the real bed and banks. If it is right, the steepest grade it prints is about 1 percent, as on a real railway.
- **Look up from every low place.** A strip of roadside grass hung over the Waverley platforms, and every picture taken from the street looked fine. `tools/check.mjs` now measures lawn over a cutting.
- **Stairs into a railway cutting hide in the survey.** The laser reads them as part of the side, so the drawn wall stands in front of them. `build/stations.py` sets the side back behind each mapped stair. Look for the National Register form of an old station too: Belmont's describes every wall, and it was filed with the bridge's.
- **Street widths in OpenStreetMap can be wrong in Massachusetts.** An old State import gave the width of the whole public strip, with sidewalks and grass. Streets came out up to twice too wide, and parked cars stood in shop windows. Use the MassDOT Road Inventory (`build/road_widths.py`), then count the parked cars that touch a building.
- **A divided street needs its islands.** OpenStreetMap has one line for each direction, down the middle of a lane. We drew two narrow roads with a wide lawn between them. The State's aerial pictures (15 cm, no restrictions) show the islands, the openings and the kerbs: list them in `build/islands.py`.
- **Use the town's own pavement outline if it has one.** `build/town_streets.py` cuts it into small pieces, draws the kerbs on its edge and moves each OpenStreetMap street line to the middle of it. Then street trees stand behind the kerb, and parked cars stay off the sidewalk. Lamp posts and signals must ask the same outline, or some stand in the road.
- **An outline can leave out a tower.** Town Hall's round tower is not in its outline, so nothing was drawn. Look at the survey's highest points beside each famous building. A circle fitted to the points on its wall gives the middle and the width. The code asked only whether the sidewalk layer was there. Belmont's is there and empty, so people, benches and hydrants were not drawn, and bus stop poles stood in the road.
- **Search for the last town's names in the signs.** The bus stops still said "CAT", the bus company of Charlottesville.
- **A big town breaks what a small one does not.** The ground server gives up on more than about four miles in one go, so `fetch.py` asks for squares and joins them. Somerville has outlines with no date for their picture. Try a new town early, and read the first error.
- **OpenStreetMap rarely marks the middle of a town.** `new_town.py` often finds only the town hall, a library and a pond. Pick the squares by hand.
- **Records name people.** The historic inventory names homes after residents, conservation land after donors, and a Town layer has an owner field. Ask the server only for the fields you need. The State's parcel file can't be asked, and comes with owners, sales and values. `fetch.py` writes the table again with nine columns and deletes the download.
- **One parcel can hold many buildings.** McLean Hospital does. Join the inventory to buildings, not parcels.
- **Take the list the by-law names.** Belmont's map has two layers of significant buildings. Only one agrees with the published list, and the other holds owners. A list drawn as building outlines matches by place; check the address too.
- **Ask the zoning layer for one field.** Belmont's zoning is drawn by lot and carries owners and prices. Read the by-law for what each code means, and keep the summary short. `card_facts.py` stops if a code has no name.
- **Terms sit in three places:** the map service, its page on arcgis.com, and the file's own notes. Read all three. "Public to download" is not a licence.
- **Give each house one style, and draw every part from it.** Windows, shutters and paint picked one by one look like patchwork. `belmont/walk/src/styles.mjs` holds the styles. Change its shares for the next town.
- **Use the state use code for businesses.** Another town's words for shop types did not match Belmont's, so every shop looked alike and nothing failed. `TRADES` in `fronts.mjs` now goes by the code, which is the same across Massachusetts.
- **Read a town's historic survey for the shares.** Count walls, panes, shutters and porches by style. A survey picks grand houses, so turn brick and stucco down for ordinary streets.
- **Check that famous buildings are still there.** Belmont's library outline is from a picture of 2011, and a new library opened in 2026. Compare the menu's places with OpenStreetMap's newest edits. To swap an outline, add it to `REBUILT` in `build_data.py`. The Planning Board's case file usually has drawings with roof heights and the floor level: put them in `PLANS` in `roof_levels.py`. Run `roof_levels.py` and `roof_shapes.py` again after `bridges.py`, as it changes the ground.
- **The browser check passed on a hidden card.** A check should ask whether the thing can be seen, not only whether its words are there.

## An order that works

1. Run `new_town.py` and `town.py`, and look at the first map.
2. List the town's own sources, their dates and terms, before writing any code. Ask the owner about the ones with no terms, all at once.
3. Add them to `town.json` and the build, one at a time.
4. Run `tools/floors.mjs` and a browser check at desktop size, phone size and Geometry mode.
5. Compare heights with storeys, and look at every picture.
6. Write the credits last, from the list made in step 2.

## Make these next

1. The credits as one list, with what each is for.
2. One package for the shared viewer, used by every town.
3. A faster `build_data.py`. It takes 2.5 minutes on one processor core, mostly on work that could be split.
