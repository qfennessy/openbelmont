# Building models

Turns photos from the [photo app](../README.md#photo-app) into measured 3D models of buildings. The size and roof come from the 2021 laser survey. The windows, doors, porch and colors are read from the photo. A photo is never copied into a model, and it stays in `raw/`, off GitHub and the website.

The models are not shown in the walk yet.

## Make one

It needs Python 3.13 and a network connection, for the laser survey.

```sh
python3.13 -m venv venv-models && venv-models/bin/pip install -r building-models/requirements.txt   # once
venv-models/bin/python building-models/model.py start ~/Downloads/belmont-photos.zip
# for each building: look at raw/models/<row>/read.png and write reading.json beside it, as READING.md explains
venv-models/bin/python building-models/model.py finish raw/models/8577 --by-hand     # or --model NAME --thinking LEVEL
venv-models/bin/python building-models/model.py save raw/models/8577                 # writes specs/8577.json, to commit
```

`start` handles every building in the zip. The middle step needs a person or an AI that can look at pictures. The rest is measuring, with no AI.

`finish` ends with a verdict. "pass" means the photo, the roof and the openings agree. "ESCALATE" names what does not. Look at `compare.png` either way: photo, photo with the model's outline on it, model.

## Taking the photos

- One **Straight on**, with the whole roof and both ends of the front in the picture.
- One **Corner**, showing the front and a side. Walls that no photo shows get guessed windows, marked as guesses.
- Keep the phone upright or level, and use the normal lens.

## When a mark misses

The roof corners in `read.png` are placed by the outline in `data/walk/tiles`, traced from an aerial picture that can be a foot or more off. If a good mark misses by a lot, or the camera comes out at ground level, compare the outline with the roof in `points.npy`. A mark can give its place in feet, `[u, v, x, y, z]`, and `set` can move the walls. `specs/8577.json` does both.

## Where it comes from

These files are copied unchanged from [Open Cambridge](https://github.com/burhanazeem/open-cambridge/tree/4a3db9a23bf054a013590bc43626f5148c26678e/building-models) (MIT, see `LICENSE`), so its fixes can be copied over them: `survey`, `draft`, `sheet`, `apply`, `shorthand`, `solve`, `build`, `look`, `panes`, `drape`, `paint`, `check`, `gate`, `made`, `render`, `photo`, `READING.md`, `SPEC.md` and `requirements.txt`. Run them through `model.py`. Where they say "the City" or "assessor", Belmont has no such layer: porches, stairs and floor areas come from the laser survey and the photos.

Written for Belmont: `gather.py` reads the photo app's export and the walk's data, `identity.py` ties a model to its building, and `model.py` runs the steps. `test_gather.py` checks them without a network.
