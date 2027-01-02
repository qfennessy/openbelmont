# Building the next town

Created: 2026-12-29. Last edited: 2027-01-02.

Notes from making Open Belmont out of Open Charlottesville, to make the next one easier. Add to them when something costs time.

## The short version

The viewer is not the work. Finding the sources, reading their terms and joining the records is the work. Two changes would save the most:

1. **Move the town out of the code and into one file.** Today a new town means a copy of the whole repository, edited in about 20 places.
2. **Keep one shared viewer.** Three repositories now hold copies of the same modules, and each fix must be copied by hand.

## Put the town in one file

These are spread through the code today. One `town.json` could hold them all:

| What | Where it is now |
|---|---|
| Name, state, "town" or "city" | `ui.mjs`, `citymap.mjs`, both `index.html` files, `files.mjs`, `bundle.mjs` |
| Coordinate system and origin | `build_data.py`, `roof_levels.py`, `card_facts.py`, and again as map projection numbers in `vehicles.mjs` |
| Box to download, and the wider box for the ground | `fetch.py`, and the tree part of `build_data.py` |
| State's number for the town, and file names with it (`M026`, `structures_poly_26`) | `fetch.py`, `build_data.py` |
| Satellite tree tile, laser survey name | `fetch.py`, `roof_levels.py` |
| Places, and where a visitor stands | `places.py` |
| Assessor use codes to building kinds | `klass()` in `build_data.py`. Every Massachusetts town uses the same codes |
| Credits | `SOURCES.md`, `ui.mjs`, the landing page and `files.mjs`: four copies of one list |

How far the two viewers differ, in changed lines: `citymap` 116, `ui` 114, `app` 43, `minimap` 25, `views` 23, `vehicles` 22, `data` 16, `style` 16, and under 10 in four others. Much of that is town names and the grid. The folders `viewer/`, `tour/`, `trees/`, `journey/`, `walk/` and `audio/` are the same in both.

The credits should be written once, as data, with the source, link, terms and date. The page, the card and `SOURCES.md` can all be made from it.

## Where to look, in order

Nationwide, so the same for every town:

| Need | Source | Notes |
|---|---|---|
| Measured roofs | [USGS lidar on Amazon](https://registry.opendata.aws/usgs-lidar/) | Check this first. List the names with `https://usgs-lidar-public.s3.amazonaws.com/?list-type=2&delimiter=/&prefix=MA_` |
| Ground | USGS 3DEP `exportImage` | One call, and it can answer in the town's own grid |
| Streets, paths, shops | OpenStreetMap | Save the extract in the repository. The public servers often refuse |
| Spare heights | Overture Maps | Many are computer guesses |
| Tree crowns | The same USGS lidar | `build/laser_trees.py` reads its tall plants (class 5): 26 million points for Belmont, about a minute to download. The satellite tree map of Meta and WRI is a poor second |
| Flood areas | FEMA National Flood Hazard Layer | Its server drops about half the calls, so retry. Ask for simpler shapes, or 266 areas weigh 25 MB |
| Old maps | Library of Congress, Sanborn collection | Search by town. Public domain. Use [sanborn-maps](https://github.com/crschmidt/sanborn-maps) (MIT), which slides the painted buildings over old houses that still stand and fits all sheets together. `build/old_map_setup.py` gets a town ready for it. Give it only buildings the assessor dates to the map’s year or before. Sheets of farmland need a few street corners read by eye. Belmont went from 7 placed sheets to all 24 in an afternoon |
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
- **Roof colors can be read from the State's aerial pictures.** `build/roof_colors.py` takes the middle color of the sunny part of each roof, 3 ft in from its outline. Draw it against the usual roof in the same picture, or the whole town comes out hazy.
- **The town map's layers cost little once the cards are done.** `build/map_layers.py` makes 17 of them in half a minute, almost all from records the cards already use. The viewer reads names, colors and sources from one index, so a new layer needs no viewer code.
- **A tree over a house can look like a tower.** A small roof face more than 12 ft over the rest of a house is almost always a branch or a pole. `lower` in `build/roof_shapes.py` gives it the slope beside it. It leaves churches, schools and other big buildings alone, since their towers are real.
- **Walk at 25 random places before telling anyone it is done.** Four views at each found a 66 ft tower on a 20 ft house and street signs standing in the road, which no check had looked for.
- **Outlines and the survey disagree by up to 7 feet.** Slide the points under the outline first (`place` in `build/roof_shapes.py`), or every ridge is off center.
- **Where the outline and the survey differ, a thin low strip of roof is left at the edge of a house.** Its edge then runs at a slant across the wall behind it. `drawnFaces` in `roofs.mjs` draws the slope behind it on to the edge, in the illustration only. It does so only on the houses listed in `mended.mjs`. Rules alone were not enough: of 30 changed houses picked by chance, 7 looked better and 5 worse. So take a picture from the street before and after for every house, and list only those that are clearly better. `node tools/floors.mjs --also 123,456` tries more houses and names the faults a new roof makes.
- **The survey calls most garages shrubs.** It sorts by height. Take those points too on a small outline, and let the fit of the roof decide.
- **An outline with bare ground in the survey is not a torn-down building.** It can be one that was not built yet: Belmont had five, and the assessor dates one to 2021.
- **Other maps' extra buildings are mostly not real.** Overture had 187 that MassGIS did not. The laser showed a clear roof on 24. We added none.
- **Trees look like roofs.** A few houses came out over 50 ft tall. Compare each height with the storeys on record: Belmont's two-storey homes measure 23 ft in the middle of the range.
- **Ask for the town's own tree list first.** Many towns use TreeKeeper, which shows a public map with no download button. `fetch.py trees` reads it. It gives the kind, trunk and height of each street tree, and it showed that our satellite trees were out of place.
- **Take the trees from the laser survey, not from a satellite.** We began with the Meta and WRI tree map. It lay 30 ft too far west, and after moving it only 57% of the Town's larger trees had a crown within 12 ft. The laser survey gives 73%, and 86% of its heights fit the Town's list, against 61%.
- **Draw a house from one photograph with a line of text.** `given.mjs` lists each wall as its direction, its length and its windows, left to right, such as `3s D 3s`. The walls are found again by direction and length, so the list survives new outlines. Check each address against the photograph: the photo app named the house behind a church once.
- **Set the ground posts together, not one by one.** A post every 50 ft, read at its own spot, tilted streets cut into a bank by up to 7 ft in 20. `build/level_streets.py` puts a post every 25 ft and sets them all at once, so the drawn ground lies closest to the survey, with streets counting 100 times. Places that tilt over 1 in 5 fell from 581 to 46. It costs a visitor about 0.3 MB more.
- **The ground and the streets must fold along the same line.** The ground split each square one way and the streets the other, so on a steep bank the far ground showed through. See `split` in `viewer/terrain.js`.
- **Roads under a railway need their own step.** The ground grid has a post every 25 ft, so the track dipped to the street, and the build left out the road because the map calls it a tunnel. List every place where a road and a railway cross, then add them to `build/bridges.py`: the road underneath (`BRIDGES`), the road above (`CUTS`) or both at one level (`LEVEL`). The survey has a class for bridge decks (17), so the deck and the track can both be measured.
- **A few crude trucks spoil a street of good cars.** One parked car in seven was a box on wheels, often four in one view, and it was the first thing the owner saw. Park no delivery truck unless a loading zone is on record, let about one in twenty of the moving cars be one, and draw it in the same paint and glass as the cars (`truck.mjs`). Give the simple far-off cars the shape and the paint of the car they stand for (`plain-cars.mjs`), so nothing changes color as you come near.
- **One filter can make the whole town look dull.** Belmont kept a filter over the picture that took a tenth of the color out, after Charlottesville had dropped it. Cars, brick and sky all looked gray, and the owner blamed the cars. When two maps share code, compare `light.mjs`, `surfaces.mjs` and `skylook.mjs` too. Car paint that is half metal turns dark colors black in the shade: a fifth is enough.
- **Measure before you switch the good cars off.** On a phone slowed 24 times a picture took 67 ms with the detailed cars, 51 with the lighter ones and 49 with the simplest. So the lighter ones are the last step.
- **A highway in a cutting needs finer ground and real decks.** The ground survey leaves bridges out, so a street over a highway fell into the cutting and the highway ran into a wall of asphalt. Posts 25 ft apart also pulled the outer lanes up the bank. `build/level_streets.py` now puts a post every 5 ft in the squares beside Route 2 that need it, for about 55 KB more, and keeps the steep part outside the Town's pavement and sidewalks. `build/road_bridges.py` reads the top of each deck from the survey's bridge points (class 17). Then everything that moves or stands must ask which level it is on: cars, buses, people, shadows, lamps, trees and the walker (`deck.mjs`). Test each end of a deck over its whole width: a corner was 2 ft too low when the middle fitted.
- **Set the sidewalks level too.** The ground survey has a point every 10 ft, so it blurs a bank over the sidewalk in front of it. 6.7 percent of the points on Belmont's sidewalks leaned over 1 ft in 12. `build/level_walks.py` reads the height along the middle of each sidewalk, holds it close to the edge of the street, and lets the grass behind it climb. Now it is 1.1 percent, for about 160 KB more. Three things went wrong on the way. Finer ground next to ordinary ground has a straight edge, so a bank stood there as a wall: give the next square finer posts too. A path up to a door is part of the Town's sidewalks, and must climb with the ground. Front steps were measured 4 ft from the wall, so on a steeper bank the lowest step hung in the air (`steps.mjs`).
- **Work out the front steps once, before the walls are painted.** `steps.mjs` picks the way each flight goes: straight out, or along the wall to one side. It keeps off sidewalks, streets and other walls. The painted walls, the near windows and the bushes then all ask it where the steps are, so no window or bush ends up inside them. Before that, one flight in 19 covered part of a sidewalk or a street.
- **Measure the whole railway, not only its bridges.** On ground posts 50 ft apart the track rose and fell with the lawns and went under them. `build/rail_bed.py` reads the 10 ft survey across the line and puts in the real bed and banks. If it is right, the steepest grade it prints is about 1 percent, as on a real railway.
- **Look up from every low place.** A strip of roadside grass hung over the Waverley platforms, and every picture taken from the street looked fine. `tools/check.mjs` now measures lawn over a cutting.
- **Stairs into a railway cutting hide in the survey.** The laser reads them as part of the side, so the drawn wall stands in front of them. `build/stations.py` sets the side back behind each mapped stair. Look for the National Register form of an old station too: Belmont's describes every wall, and it was filed with the bridge's.
- **Street widths in OpenStreetMap can be wrong in Massachusetts.** An old State import gave the width of the whole public strip, with sidewalks and grass. Streets came out up to twice too wide, and parked cars stood in shop windows. Use the MassDOT Road Inventory (`build/road_widths.py`), then count the parked cars that touch a building.
- **A house needs a path to its door.** Without one every front step ends in grass. `build/front_paths.mjs` draws it by rule, with the same code that places the steps, and leaves it out where a tree, a bank or another lot is in the way. About 85 in 100 houses got one. Run it last, because it follows the ground and the steps.
- **Plan a house in the build step with the very same inputs as the page.** The step that draws front paths left out the State's inventory, which gives 776 buildings their style. Their floors came out at another height, so 176 paths started at steps that are not there. `tools/data.mjs` now works out every flight of steps again and fails when a path does not touch its foot.
- **Look for trees in the water, and ask which record is wrong.** 77 trees on the Town's list stood in Clay Pit Pond. The trees were right. OpenStreetMap's outline of the pond has 29 corners and lay up to 18 ft out on the land. `build/shores.py` brings the drawn shore in to the trees. A tree that only the laser survey saw is the other way round: its branches reach over the water, so `build/trunks.mjs` moves its trunk to the bank.
- **Check a porch against the edge of the roof above that porch.** One height for the whole house left 538 porch roofs standing above the edge.
- **A record does not give way to a drawing.** New paving took away about 160 trees that the laser survey had seen, and nobody would have missed them. Now a path is left out where a tree stands, and a trunk moves beside a driveway while its crown stays. `tools/data.mjs` counts it.
- **Look for driveways from the garage, not along the curb.** An earlier try asked of every foot of curb whether a driveway crosses there. It was right 84 times in 100 and found 39 in 100. `build/driveways.py` starts from each small building that shares a lot with a house, and looks for the easiest paved way to its street. It was right 92 times in 96 on squares of town kept apart, and 36 times in 40 when somebody else looked at others, and it found one for half of the 2,273 garages. It needs no training and runs in a minute.
- **Ask the house next door before drawing long steps.** Steps that go along the wall can take 19 ft, and then they run into the neighbor's porch. `build/front_paths.mjs` turns those the other way and writes down which, so the page does not depend on which houses have loaded.
- **A file can hang: no answer and no error.** In a tunnel that lasts for minutes, and building the nearest square first then stops the whole town. Build whatever has come, and ask again once the line is quiet (`again.mjs`). A check should hold a file back as well as lose one.
- **After a jump, "everything is there" is still said of the old place.** On a slow machine for a second. Let the map say for which place it counted.
- **Measure a garage door against its own wall.** One height for the whole building left 76 garage doors out, because the other side of the roof was lower. A front with a corner in it is still one front.
- **A lowered curb needs the grass cut away first.** The strip beside the curb is laid higher than the low end of the slope, so it shows through.
- **A divided street needs its islands.** OpenStreetMap has one line for each direction, down the middle of a lane. We drew two narrow roads with a wide lawn between them. The State's aerial pictures (15 cm, no restrictions) show the islands, the openings and the kerbs: list them in `build/islands.py`.
- **Use the town's own pavement outline if it has one.** `build/town_streets.py` cuts it into small pieces, draws the kerbs on its edge and moves each OpenStreetMap street line to the middle of it. Then street trees stand behind the kerb, and parked cars stay off the sidewalk. Lamp posts and signals must ask the same outline, or some stand in the road.
- **An outline can leave out a tower.** Town Hall's round tower is not in its outline, so nothing was drawn. Look at the survey's highest points beside each famous building. A circle fitted to the points on its wall gives the middle and the width. The code asked only whether the sidewalk layer was there. Belmont's is there and empty, so people, benches and hydrants were not drawn, and bus stop poles stood in the road.
- **Search for the last town's names in the signs.** The bus stops still said "CAT", the bus company of Charlottesville.
- **Records name people.** The historic inventory names homes after residents, conservation land after donors, and a Town layer has an owner field. Ask the server only for the fields you need.
- **One parcel can hold many buildings.** McLean Hospital does. Join the inventory to buildings, not parcels.
- **Take the list the by-law names.** Belmont's map has two layers of significant buildings. Only one agrees with the published list, and the other holds owners. A list drawn as building outlines matches by place; check the address too.
- **Ask the zoning layer for one field.** Belmont's zoning is drawn by lot and carries owners and prices. Read the by-law for what each code means, and keep the summary short. `card_facts.py` stops if a code has no name.
- **Terms sit in three places:** the map service, its page on arcgis.com, and the file's own notes. Read all three. "Public to download" is not a licence.
- **Give each house one style, and draw every part from it.** Windows, shutters and paint picked one by one look like patchwork. `belmont/walk/src/styles.mjs` holds the styles. Change its shares for the next town.
- **Use the state use code for businesses.** Another town's words for shop types did not match Belmont's, so every shop looked alike and nothing failed. `TRADES` in `fronts.mjs` now goes by the code, which is the same across Massachusetts.
- **Read a town's historic survey for the shares.** Count walls, panes, shutters and porches by style. A survey picks grand houses, so turn brick and stucco down for ordinary streets.
- **Check that famous buildings are still there.** Belmont's library outline is from a picture of 2011, and a new library opened in 2026. Compare the menu's places with OpenStreetMap's newest edits. To swap an outline, add it to `REBUILT` in `build_data.py`. The Planning Board's case file usually has drawings with roof heights and the floor level: put them in `PLANS` in `roof_levels.py`. Run `roof_levels.py` and `roof_shapes.py` again after `bridges.py`, as it changes the ground.
- **Look for the assessors' old plans, not only for insurance maps.** Belmont's of 1931 cover the whole town with every lot and house, and a library had them for free. Lot lines last longer than houses, so `build/slide.py` could place 61 of 67 plans by sliding their lines over today's lots. Try every turn, and trust a place only if it beats the next one by 1.3 times.
- **Let the key map say where one plan ends.** Its heavy lines part the plans. Then give each lot to the plan with ink in it, and each street between two plans to one of them, or its name is cut in half.
- **Place a county atlas by its painted streets.** An atlas of about 1900 has few lot lines that still exist, so sliding lots fails. Read 10 to 20 street corners off each plate by eye, and take the same corners from OpenStreetMap. Then let `build/old_map_1898.py` bend the plate until its pink streets lie on today's. Belmont's seven plates took under an hour. Keep the old houses out of it, and use them to measure the error.
- **Place the later insurance map first, and the earlier ones on it.** Its painted buildings are a better guide than today's, since most were still there. `build/old_map_early.py raw data find 1905` slides each sheet's paint over the whole town at every turn. Small corner maps have too few buildings for that, so read their street names and search near there. Look at every sheet over today's streets. Two of Belmont's were drawn about 6 percent too narrow and needed street corners read by eye.
- **Show what an old fire insurance map has and today has not.** sanborn-maps traces every building. Slide each outline by as much as the map can be wrong, and call it gone only if nothing of today fits. Belmont got 404 lost buildings, 1 in 6 of them greenhouses. Read the floors and uses by eye from sheets of 50 to 100 small pictures: the program's numbers were wrong for 4 in 10.
- **Read old typed lists with two programs, and keep only what both say.** The Mac's own reader and tesseract agreed on most of Belmont's 5,600 lines of 1931. Give them whole table rows, because single columns of numbers get read upside down. Then test the result on the ground: a house number must stand on the plan its list belongs to.
- **Light on the ground must lean with the ground.** The pool of light under a street lamp was a level disc. In flat Medford nobody saw it. On Belmont's hills its edge stood out of the street as a bright line.
- **The browser check passed on a hidden card.** A check should ask whether the thing can be seen, not only whether its words are there.
- What flies must know every bridge, bank and cutting that is drawn, or it goes through them. Only `belmont/walk/src/spans.mjs` is the town's own. The random flights in `tools/flights.mjs` find what it forgets: mark each drawn bridge with `userData.span`.
- Water comes in three kinds: ponds, pools and brooks. A brook is a line on the map, so give it a width, or people stand on it.

## An order that works

1. Copy the repository. Set the name, grid, box and places.
2. List every source, its date and its terms, before writing any code. Ask the owner about the ones with no terms, all at once.
3. Download everything at the same time. The files don't depend on each other.
4. Run the build scripts, then `tools/floors.mjs`, then the browser check at desktop size, phone size and Geometry mode, all at once.
5. Compare heights with storeys, and look at every picture.
6. Write the credits last, from the list made in step 2.

## Make these next

1. `town.json`, read by the build scripts and the viewer.
2. One package for the shared viewer, used by every town.
3. A `find_sources.py` that takes a town name and state, runs the searches above and prints what exists, with dates and terms.
4. A faster `build_data.py`. It takes 2.5 minutes on one processor core, mostly on work that could be split.
