"""Step 1 of building the opening book: pull opening moves of strong players' games out of a
Lichess database month (CC0, https://database.lichess.org).

    python tools/book/extract.py tools/book/data/lichess_2016-01.pgn.zst tools/book/data/openings.txt

Keeps rated standard games where both players are rated >= MIN_ELO, at blitz pace or slower
(base time >= 180 s), and writes the first MAX_PLIES moves of each, in SAN, one game per line.
"""
import io
import re
import sys

import zstandard

MIN_ELO = 2000
MIN_BASE_SECONDS = 180
MAX_PLIES = 30

src, out = sys.argv[1], sys.argv[2]
token = re.compile(r"\{[^}]*\}|\([^)]*\)|\$\d+|\d+\.(?:\.\.)?|1-0|0-1|1/2-1/2|\*")

def keep(h):
    try:
        if "Rated" not in h.get("Event", "") or h.get("Variant", "Standard") != "Standard":
            return False
        if int(h.get("WhiteElo", 0)) < MIN_ELO or int(h.get("BlackElo", 0)) < MIN_ELO:
            return False
        base = h.get("TimeControl", "-").split("+")[0]
        return base.isdigit() and int(base) >= MIN_BASE_SECONDS
    except ValueError:
        return False

games = kept = 0
with open(src, "rb") as fh, open(out, "w", encoding="utf8", newline="\n") as w:
    reader = io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf8", errors="replace")
    headers, moves = {}, []
    for line in reader:
        line = line.strip()
        if line.startswith("["):
            if moves:  # previous game finished
                headers, moves = {}, []
            m = re.match(r'\[(\w+) "(.*)"\]', line)
            if m:
                headers[m.group(1)] = m.group(2)
        elif line:
            moves.append(line)
        elif moves:
            games += 1
            if keep(headers):
                sans = token.sub(" ", " ".join(moves)).split()[:MAX_PLIES]
                if len(sans) >= 8:
                    w.write(" ".join(sans) + "\n")
                    kept += 1
            headers, moves = {}, []
            if games % 500000 == 0:
                print(f"{games} games read, {kept} kept", flush=True)
print(f"done: {games} games read, {kept} kept")
