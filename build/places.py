"""The places in the menu, and where a visitor stands: key, name, longitude, latitude, street (or None for the
nearest street or path), and the longitude and latitude to look at. views.py turns them into camera positions."""
PLACES = [
    ("belmont-center", "Belmont Center", -71.17555, 42.39715, "Leonard Street", (-71.1748, 42.3982)),
    ("town-hall", "Town Hall", -71.17700, 42.39620, None, (-71.17727, 42.39664)),
    ("library", "Belmont Public Library", -71.17243, 42.39507, "Concord Avenue", (-71.17223, 42.39472)),
    ("clay-pit-pond", "Clay Pit Pond", -71.16560, 42.39300, None, (-71.16445, 42.39353)),
    ("cushing-square", "Cushing Square", -71.17640, 42.38130, "Trapelo Road", (-71.1748, 42.3806)),
    ("waverley-square", "Waverley Square", -71.18800, 42.38715, "Trapelo Road", (-71.1902, 42.3879)),
    ("payson-park", "Payson Park", -71.16720, 42.38080, None, (-71.16614, 42.3805)),
    ("beaver-brook", "Beaver Brook", -71.19650, 42.39120, None, (-71.19736, 42.39193)),
    ("lone-tree-hill", "Lone Tree Hill", -71.19030, 42.39840, None, (-71.19076, 42.39869)),
    ("habitat", "Habitat Sanctuary", -71.18420, 42.40200, None, (-71.18383, 42.40272)),
]
