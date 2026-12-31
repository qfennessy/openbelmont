"""The places in the menu, and where a visitor stands, from town.json: key, name, longitude, latitude, street (or null
for the nearest street or path), and the longitude and latitude to look at. views.py turns them into camera positions."""
from town_config import TOWN

PLACES = TOWN["places"]
