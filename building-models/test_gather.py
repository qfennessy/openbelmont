#!/usr/bin/env python3
"""Offline checks of the steps written for Belmont: python building-models/test_gather.py"""
import http.client, io, json, sys, tempfile, unittest, zipfile
from pathlib import Path
from unittest.mock import patch
import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
import gather, identity

HOUSE = dict(row=8577, record="226616_903544", address="34 Palfrey Rd")


def export(folder, building=HOUSE):
    """An export like the photo app's: two views of one house, the corner first, with a place in the photo's metadata."""
    exif = Image.Exif()
    exif[0x8825] = {1: "N", 2: (42.0, 22.0, 55.0)}
    f = Path(folder) / "belmont-photos.zip"
    photos = []
    with zipfile.ZipFile(f, "w") as z:
        for name, view, size in (("001.jpg", "corner", (400, 300)), ("002.jpg", "front", (3000, 2000))):
            b = io.BytesIO()
            Image.new("RGB", size, "gray").save(b, "JPEG", exif=exif)
            z.writestr("belmont-photos/" + name, b.getvalue())
            photos.append(dict(file=name, view=view, taken="2026-12-31T14:46:33.988Z", building=building, phone=dict(lat=42.38, lon=-71.17)))
        photos.append(dict(file="003.jpg", view=None, taken="2026-12-31T14:50:00.000Z", building=None, thing="a tree"))
        z.writestr("belmont-photos/photos.json", json.dumps(dict(photos=photos)))
    return f


def level(box):
    x, y = (a.ravel() for a in np.meshgrid(np.arange(box[0], box[2], 5), np.arange(box[1], box[3], 5)))
    return np.c_[x, y, np.full(len(x), 100.0), np.full(len(x), 2), np.ones(len(x))]


class Gather(unittest.TestCase):
    def test_an_export_becomes_a_folder_for_its_building(self):
        with tempfile.TemporaryDirectory() as t, patch.object(gather, "WORK", Path(t) / "models"), patch.object(gather, "lidar", level):
            (d,) = gather.main(export(t))
            facts = json.loads((d / "facts.json").read_text())
            identity.require_row(facts, identity.source_rows())
            identity.require_local_photos(d, facts)
            self.assertEqual([p["view"] for p in facts["photos"]], ["front", "corner"])
            self.assertEqual(facts["photos"][0]["size"], [1600, 1067])
            self.assertFalse(Image.open(d / "photo-0.png").getexif())
            self.assertNotIn("42.38", (d / "facts.json").read_text())
            self.assertEqual(facts["street"], "Palfrey Road")
            # Someone in the street facing number 34 looks 201 degrees from north, by the compass of the phone that photographed it.
            self.assertLess(abs((90 - facts["frame"]["x_axis_deg"]) % 360 - 201), 5)
            self.assertAlmostEqual(facts["frame"]["z0_navd88_ft"], 100)

    def test_a_row_that_is_now_another_building_is_refused(self):
        with tempfile.TemporaryDirectory() as t, patch.object(gather, "WORK", Path(t) / "models"), patch.object(gather, "lidar", level):
            with self.assertRaises(SystemExit):
                gather.main(export(t, HOUSE | dict(row=8578)))

    def test_a_download_cut_short_is_tried_again(self):
        good = io.BytesIO(b"all of it")
        with patch("time.sleep"), patch("urllib.request.urlopen", side_effect=[http.client.IncompleteRead(b"half"), good]):
            self.assertEqual(gather.fetch("ept.json"), b"all of it")


if __name__ == "__main__":
    unittest.main()
