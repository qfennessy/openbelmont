"""Who owned each house in 1931, for the cards: python3 build/owners_1931.py raw data

Beside each plan of 1931 (old_map_1931.py) is a typed list: house number, owner, block and lot, street by street. This
reads the 67 lists from the Boston Public Library's scans and writes data/walk/owners-1931.json: for a parcel of today, the
address of 1931 and the name as typed. The project's rule allows owners' names up to 1940, and no later.

Two programs read each line, the Mac's own (read_text.swift) and tesseract. A name is kept only if both read the same
letters, and a number the same way. A line they differ on is enlarged and read once more, and left out if they still
differ. Ditto marks repeat the line above. A house is found by its street and number, and must stand on the ground of the
plan its list belongs to: of 3,540 found, 2 did not, and are left out. So the numbers of 1931 are still those of today.
Needs a Mac with swiftc, and tesseract. The readings are kept in <raw>/atlas1931/read/. Run after old_map_1931.py.
"""
import collections, json, re, subprocess, sys, unicodedata, urllib.request
from concurrent.futures import ThreadPoolExecutor
from multiprocessing import Pool
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd
import slide
from old_map_1931 import CELL, LIBRARY, ground

RAW, DATA = Path(sys.argv[1]), Path(sys.argv[2])
LISTS, READ = RAW / "atlas1931/lists", RAW / "atlas1931/read"
KIND = re.compile(r"\b(STREET|ROAD|AVENUE|PARK|TERRACE|PLACE|LANE|CIRCLE|COURT|SQUARE|DRIVE|WAY|PATH|PARKWAY|HIGHWAY|GARDENS)\b")
SHORT = dict(st="STREET", rd="ROAD", ave="AVENUE", av="AVENUE", ter="TERRACE", terr="TERRACE", pl="PLACE", ln="LANE", cir="CIRCLE", ct="COURT", sq="SQUARE",
             dr="DRIVE", pk="PARK", pkwy="PARKWAY", hwy="HIGHWAY", gdns="GARDENS")
LINE = 31  # pixels from one typed line to the next
# Read by eye, where both programs took one letter for another or the typist ran out of room.
FIXED = {"Lda": "Ida", "Lllen": "Ellen", "Llizabeth": "Elizabeth", "Llakopoulos": "Liakopoulos", "Willlamson": "Williamson", "Phyilis": "Phyllis", "DriscolL": "Driscoll",
         "Pascarelll": "Pascarelli", "of Bost": "of Boston", "Church of Wav": "Church of Waverley"}


# ---------- pictures ----------

def fetch():
    LISTS.mkdir(parents=True, exist_ok=True)
    want = [n for n in range(1, 68) if not (LISTS / f"{n:02}.jpg").exists()]
    if not want:
        return
    get = lambda u: urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "map-reader"}), timeout=120).read()
    pages = [c["images"][0]["resource"]["service"]["@id"] for c in json.loads(get(LIBRARY))["sequences"][0]["canvases"]]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda n: (LISTS / f"{n:02}.jpg").write_bytes(get(pages[8 + 2 * (n - 1)] + "/full/4800,/0/default.jpg")), want))


def columns(n):
    """Cuts a list into its one to three tables, levels each, and finds its lines: [(list, table, where BLOCK NO. starts, lines)]."""
    im = Image.open(LISTS / f"{n:02}.jpg").convert("L")
    dark, _ = slide.dark(im)
    words = subprocess.run(["tesseract", str(LISTS / f"{n:02}.jpg"), "-", "--psm", "11", "tsv"], capture_output=True, text=True).stdout.splitlines()
    heads = sorted((int(w[6]), int(w[7])) for w in (l.split("\t") for l in words) if len(w) > 11 and "BLOCK" in w[11] and int(w[7]) < 1200)
    heads = [h for i, h in enumerate(heads) if not i or h[0] - heads[i - 1][0] > 300] or [(1314, 276)]  # list 32: its head is not read
    out = []
    for c, (x, y) in enumerate(heads):
        box = (max(0, x - 800), y - 60, min(im.width, x + 330), im.height)
        ys, xs = np.nonzero(dark[y - 30:, box[0]:box[2]])
        sharp = lambda s: (np.diff(np.bincount(np.clip((ys - s * xs).astype(int), 0, im.height)).astype(float)) ** 2).sum()
        lean = (1, 0, 0, max(np.arange(-.02, .0201, .001), key=sharp), 1, 0)
        size = (box[2] - box[0], box[3] - box[1])
        im.crop(box).transform(size, Image.AFFINE, lean, Image.BICUBIC, fillcolor=220).save(READ / f"{n:02}-{c}.png")
        ink = np.array(Image.fromarray(dark).crop(box).transform(size, Image.AFFINE, lean))
        ink[:, nd.binary_dilation(ink.mean(0) > .5, iterations=6)] = False  # the rules between the tables
        p = nd.gaussian_filter1d(ink[:, 40:].sum(1).astype(float), 4)
        out.append((n, c, x - box[0], [i for i in range(8, len(p) - 8) if p[i] == p[i - 8:i + 9].max() and p[i] > 5]))
    return out


def mac(files, high):
    """Everything the Mac reads in these pictures: {name: [(x, y, width, height, sureness, words)]}."""
    tool, got = READ / "read_text", collections.defaultdict(list)
    if not tool.exists():
        subprocess.run(["swiftc", "-O", str(Path(__file__).parent / "read_text.swift"), "-o", str(tool)], check=True)
    run = lambda part: subprocess.run([str(tool), str(high), *map(str, part)], capture_output=True, text=True).stdout
    with ThreadPoolExecutor(4) as pool:
        for text in pool.map(run, [files[i::4] for i in range(4)]):
            for l in text.splitlines():
                f, x, y, w, h, sure, words = l.split("\t", 6)
                got[Path(f).stem].append((int(x), int(y), int(w), int(h), float(sure), words))
    return got


def tess(file):
    out = subprocess.run(["tesseract", str(file), "-", "--psm", "6", "tsv"], capture_output=True, text=True, env={"OMP_THREAD_LIMIT": "1", "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin"}).stdout
    rows = [l.split("\t") for l in out.splitlines()]
    return file.stem, [(*map(int, r[6:10]), float(r[10]) / 100, r[11]) for r in rows if r[0] == "5" and r[11].strip()]


def read():
    """Both readings of every list, kept in <raw> because they take minutes."""
    kept = READ / "readings.json"
    if kept.exists():
        return json.load(open(kept))
    READ.mkdir(parents=True, exist_ok=True)
    with Pool(8) as pool:
        tables = [t for part in pool.map(columns, range(1, 68)) for t in part]
        files = [READ / f"{n:02}-{c}.png" for n, c, *_ in tables]
        theirs = dict(pool.map(tess, files))
    got = dict(tables=[(int(n), c, int(o), [int(i) for i in rows]) for n, c, o, rows in tables], mac=mac(files, 420), tess=theirs)
    kept.write_text(json.dumps(got))
    return json.load(open(kept))


def again(lines):
    """One more look by the Mac at single lines, twice as large: {line: (name, number)}."""
    kept, want = READ / "again.json", []
    if not kept.exists():
        (READ / "lines").mkdir(exist_ok=True)
        for e in lines:
            im = Image.open(READ / f"{e['plan']:02}-{e['table']}.png").convert("L")
            for up in (LINE, 0) if e["two"] else (0,):
                cut = im.crop((20, e["y"] - up - 22, e["at"] + 330, e["y"] - up + 20))
                page = Image.new("L", (cut.width + 60, 130), 200)
                page.paste(cut, (30, 44))
                want.append(READ / "lines" / f"{e['key']}_{up}.png")
                page.resize((page.width * 2, 260), Image.LANCZOS).save(want[-1])
        kept.write_text(json.dumps(mac(want, 4000)))
    got, out = json.load(open(kept)), {}
    for e in lines:
        names, number = [], ""
        for up in (LINE, 0):
            for x, *_, words in sorted(got.get(f"{e['key']}_{up}", [])):
                x = x / 2 - 10
                m = re.match(r"^([\dA-Z*-]{1,10})\s+([A-Z][a-z].*)$", words) if x < e["at"] - 640 else None
                if m:
                    number = number or m[1]
                    names.append(m[2])
                elif x < e["at"] - 640:
                    number = number or words
                elif x < e["at"] - 45:
                    names.append(re.sub(r"\s\d+\s?-\s?\d+\s?-\s?\d+\w?\W*$", "", words))
        out[e["key"]] = tidy(" ".join(names)), number
    return out


# ---------- lines ----------

def tidy(s):
    """Without the dots that lead to the next column."""
    s = re.sub(r"[.·•…:,\s_~-]{2,}$", "", re.sub(r"(\s*[.·•…]){2,}.*$", "", s))
    return re.sub(r"\s+", " ", s).strip(" ·•-_~*|'‘`\"")


def letters(s):
    """To compare two readings: letters only, and the ones that look alike as one."""
    return re.sub(r"[^a-z]", "", s.lower().translate(str.maketrans("015i|!", "olslll")))


def title(s):
    return re.sub(r"[^A-Z ]", "", re.sub(r"\(.*", "", s.upper())).strip()


def capitals(s):
    s = re.sub(r"\(.*", "", s)
    return bool(KIND.search(s)) and s.upper() == s


def once(pieces):
    """The pictures overlap a little: the widest reading of each piece."""
    out = []
    for a in sorted(pieces, key=lambda a: (-a[2], -a[4])):
        if a[3] < 60 and not any(abs(a[1] + a[3] / 2 - b[1] - b[3] / 2) < 13 and min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0]) > .5 * a[2] for b in out):
            out.append(a)
    return out


def cells(pieces, rows, at):
    """Number, owner and block of each line."""
    out, rows = [([], [], []) for _ in rows], np.array(rows)
    for x, y, w, h, sure, s in sorted(pieces):
        i = int(abs(rows - y - h / 2).argmin())
        if abs(rows[i] - y - h / 2) > 14:
            continue
        number, owner, block = out[i]
        if x < at - 640:
            m = re.match(r"^([\dA-Z*-]{1,10}|In [Rr]ear)\s+([A-Z][a-z].*)$", s) if x + w > at - 520 else None
            number.append(m[1] if m else s)
            if m:
                owner.append((sure, m[2]))
        elif x < at - 45:
            m = re.search(r"\s(\d+\s?-\s?\d+\s?-\s?\d+\w?)\W*$", s) if x + w > at + 20 else None
            if m:
                block.append(m[1])
            owner.append((sure, s[:m.start()] if m else s))
        elif x < at + 130:
            block.append(s)
    return out


def block(pieces, n):
    s = re.sub(r"[^\dA-Za-z,&-]", "", "".join(pieces)).translate(str.maketrans("lIO", "110"))
    return bool(re.match(rf"^{n}-\d+-\d+[a-zA-Z]?(?:[,&].*)?$", s))


def entries(got):
    """Each line that has a block number, with both readings of its name and number."""
    out, street = [], None
    for n, c, at, rows in got["tables"]:
        k = f"{n:02}-{c}"
        ours, theirs = once(got["mac"].get(k, [])), got["tess"][k]
        heads = sorted((y + h / 2, title(s)) for x, y, w, h, _, s in ours if x < at - 600 and capitals(s))
        street, above = None if not c else street, None  # a street goes on from one table to the next
        unread, before = None, 60  # a street's name needs the room of three lines: if none is read there, its houses are left out
        for y, a, b in zip(rows, cells(ours, rows, at), cells(theirs, rows, at)):
            full = [" ".join(t[0] + [s for _, s in t[1]]) for t in (a, b)]
            one = dict(key=f"{k}-{y}", plan=n, table=c, at=at, y=y, two=False, number=[" ".join(t[0]) for t in (a, b)], name=[tidy(" ".join(s for _, s in t[1])) for t in (a, b)],
                       dots=bool(re.search(r"[.·•…]\s?[.·•…]", " ".join(s for _, s in a[1]))), sure=min([s for s, _ in a[1]] or [0]))
            if not (block(a[2], n) or block(b[2], n)):
                if any(capitals(t) and not re.search(r"\d", t[:3]) for t in full):
                    above = None
                    if not any(abs(h[0] - y) < 14 for h in heads):
                        heads = sorted(heads + [(y, title(full[1]))])
                elif re.search("[A-Za-z]{2}", one["name"][0]) or re.search("[A-Za-z]{3}", one["name"][1]):
                    above = one
                continue
            top = above["y"] if above else y
            head = next(((h, t) for h, t in reversed(heads) if h < y - 12), (0, street))
            if top - before > 2.6 * LINE and head[0] < before:
                unread = head
            before = y
            one["street"] = None if head == unread or not KIND.search(head[1] or "") or len(head[1].split()) < 2 else head[1]
            if above and y - above["y"] < 45 and not above["dots"]:  # a long name begins on the line above
                digits = lambda e: re.search(r"\d", "".join(e["number"]))
                if not (digits(one) and digits(above)):
                    one.update(two=True, name=[p + " " + q for p, q in zip(above["name"], one["name"])], number=above["number"] if not digits(one) else one["number"])
            above = None
            out.append(one)
        street = heads[-1][1] if heads else street
    return out


def agree(a, b, sure=0):
    """Whether two readings have the same name. Tesseract reads the dots as more letters, so only its start must match."""
    p, q = letters(a), letters(b)
    if not p:
        return None
    if q.startswith(p):
        return not re.search(r"&|\band\b|[A-Z][a-z]+ [A-Z]\.", b[len(a):])
    return len(p) - len(q) in (1, 2) and p.startswith(q) and sure >= .99


def number(a, b):
    good = [s for s in (re.sub(r"[^\dA-Za-z-]", "", s) for s in (a, b)) if re.match(r"^\d{1,4}[A-Ca-c]?(-\d{1,4}[A-Ca-c]?)?$", s)]
    return good[0] if len(good) == 2 and good[0] == good[1] else None


def polish(s, count):
    """The first letters of a reading, as the typist would have them: initials in capitals, and a comma after the surname."""
    seen = 0
    for i, c in enumerate(s):
        seen += bool(letters(c))
        if seen == count:
            s = s[:i + 1] + ("." if s[i + 1:i + 2] == "." else "")
            break
    s = "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c)).replace("|", "I").replace("’", "'")
    s = re.sub(r"(?<!\d)0(?!\d)", "O", re.sub(r"[“”→}«•—=:#_]+", " ", s).replace(";", ","))
    s = re.sub(r"\bMc[lI](?=[lr]r|lw|n[a-z])", "McI", s)
    s = re.sub(r"\s*&[.]?\s*", " & ", s)
    s = re.sub(r",(?=\S)", ", ", s)
    s = re.sub(r"([A-Z])\.(?=[A-Z][a-z])", r"\1. ", s)
    s = re.sub(r"(?<= [A-Z])(?= &|$)", ".", s)
    s = re.sub(r"(?<![A-Za-z'])([a-z])(?=\.|$| |,)", lambda m: m[1].upper(), s)
    s = re.sub(r"(?:^|(?<=, )|(?<=& )|(?<=[A-Z]\. ))(?!di|de|von |van |and |of |et |inc)([a-z])", lambda m: m[1].upper(), s)
    if not s.startswith("Cong"):
        s = re.sub(r"^([A-Z][a-z]{3,})\. ?(?=[A-Z])", r"\1, ", s)
    s = re.sub(r"^((?:O'|Mc|Mac)?[A-Z][a-z]+)\.,", r"\1,", s).replace("inc.", "Inc.").replace("O' ", "O'").replace("All' Saints", "All Saints'")
    s = re.sub(r"\s+", " ", re.sub(r"[\s,]+,", ",", s)).strip(" ,-.")
    return s + "." * bool(re.search(r"(\b[A-Z]|Inc|Jr|Co|Est|Sr|Tr|Trs)$", s))


def spoiled(s):
    return len(re.findall(r"\d|[a-z][A-Z]{2}|\b[A-Z]{2,}[a-z]|\b[A-Z]{4,}|[a-z]J|^[a-z]", s))


def settle(lines):
    """The name and number of each line that is sure, and None for the rest."""
    for e in lines:
        e["ok"], e["no"] = agree(*e["name"], e["sure"]), number(*e["number"])
    doubt = [e for e in lines if not e["ok"] or (not e["no"] and "".join(e["number"]).strip())]
    third, last = again(doubt), None
    for e in lines:
        name, no = third.get(e["key"], ("", ""))
        short = e["name"][0]
        if not e["ok"] and letters(name):
            for other in e["name"]:
                if len(letters(other)) >= len(letters(name)) and agree(name, other):
                    e["ok"], short = True, name
                    break
        e["no"] = e["no"] or next((v for v in (number(no, t) for t in e["number"]) if v), None)
        e["owner"] = None
        if e["ok"]:
            k = letters(short)
            said = [polish(t, len(k)) for t in (e["name"][0], name, e["name"][1]) if letters(t)[:len(k)] == k]
            least = min(map(spoiled, said))
            said = [s for s in said if spoiled(s) == least]
            plain = lambda s: re.sub(r"[^a-z&]", "", s.lower())
            best = collections.Counter(map(plain, said)).most_common(1)[0][0]
            said = [s for s in said if plain(s) == best]
            owner = max(said, key=lambda s: (said.count(s), s.count(".") + s.count(",")))
            if not re.search(r"\d", owner) and len(k) > 3:
                e["owner"] = owner
        elif not letters(short + name) and not re.search(r"[A-Z][a-z]{2,}|,", e["name"][1]) and last and (last["plan"], last["table"]) == (e["plan"], e["table"]):
            e["owner"] = last["owner"]  # ditto marks
        last = e
    # i and l look alike: of two spellings that differ only there, the one seen more often in all the lists is taken
    words, alike = collections.Counter(w for e in lines if e["owner"] for w in re.findall(r"[A-Za-z']{3,}", e["owner"])), collections.defaultdict(list)
    for w in words:
        alike[w.lower().replace("i", "l")].append(w)
    better = {w: best for group in alike.values() for best in [max(group, key=words.get)] for w in group if words[best] > words[w] and w.lower() != best.lower()}
    for e in lines:
        if e["owner"]:
            e["owner"] = re.sub(r"[A-Za-z']{3,}", lambda m: better.get(m[0], m[0]), e["owner"])
            for wrong, right in FIXED.items():
                e["owner"] = re.sub(rf"\b{wrong}\b", right, e["owner"])
    return [e for e in lines if e["owner"] and e["no"] and e["street"]]


# ---------- houses ----------

def split(address):
    m = re.match(r"^(\d+)[A-Z]?(?:\s?-\s?(\d+)[A-Z]?)?\s+(.*)$", address.strip(), re.I)
    if not m:
        return None
    words = m[3].split()
    words[-1] = SHORT.get(words[-1].lower().strip("."), words[-1])
    return " ".join(words).upper(), int(m[1]), int(m[2] or m[1])


def today():
    """Today's addresses by street: {street: [(first number, last number, parcel, where it is)]}."""
    out = collections.defaultdict(dict)
    for address, x, y, parcel in json.load(open(DATA / "walk/addresses.json"))["addresses"]:
        if parcel and (s := split(address)):
            out[s[0]][s[1:] + (parcel,)] = (x / 10, y / 10)
    return out


def main():
    fetch()
    sure, streets, whose = settle(entries(read())), today(), ground()
    homes, found, off = collections.defaultdict(list), 0, 0
    for e in sure:
        first, last = (int(v) for v in re.match(r"(\d+)\D?(?:-(\d+))?", e["no"]).groups("0"))
        if last and last < first:
            continue
        last = last or first
        for (lo, hi, parcel), (x, y) in streets.get(e["street"], {}).items():
            if lo > last or hi < first or (lo - first) % 2:
                continue
            i, j = int((slide.NORTH - y) / CELL), int((x - slide.WEST) / CELL)
            found += 1
            if e["plan"] not in whose[max(0, i - 30):i + 31, max(0, j - 30):j + 31]:
                off += 1
                continue
            one = [f"{e['no']} {e['street'].title()}", e["owner"]]
            if one not in homes[parcel]:
                homes[parcel].append(one)
    for parcel, several in list(homes.items()):
        if len({a for a, _ in several}) < len(several):  # one address with two owners: one of them is not read right
            del homes[parcel]
    out = dict(schema=1, year=1931, source="Town of Belmont Assessors Plans, corrected to April 1, 1931. Norman B. Leventhal Map & Education Center at the Boston Public Library (no known copyright restrictions)",
               columns=["address of 1931", "name as typed"], owners=dict(sorted(homes.items())))
    (DATA / "walk/owners-1931.json").write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(len(sure), "lines sure,", found, "found today,", off, "on another plan's ground,", len(homes), "parcels")


if __name__ == "__main__":
    main()
