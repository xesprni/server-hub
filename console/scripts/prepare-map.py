"""Build offline Natural Earth physical geometry from the four original ZIPs.

Inputs are read in memory. No runtime GIS or network dependency.
Reproducible with CPython, pyshp 2.3.1, Shapely 2.0.7 (GEOS 3.11.4).
"""

import argparse
import hashlib
import io
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

import numpy as np
import shapefile
import shapely
from shapely.geometry import shape

BORDERS = "admin_0_boundary_lines_land"
INPUTS = {
    BORDERS: (
        "5.1.0",
        "02f369ae10578c4ce33fc4a08f8cdd69ea11eb39b44d7923e88eb7199aaff8ea",
    ),
    "land": (
        "4.1.0",
        "0b8e670cf80dce9cbebe2a193bc44ba5602758c22e1fa603980553646d7ff162",
    ),
    "lakes": (
        "5.0.0",
        "f28d42c286d96b57a17aac2cbeb432f8c65532c20063495711fbc64e24666df3",
    ),
    "coastline": (
        "4.1.0",
        "640f805509b822f57f4840a2e18d9ff2412cf1cf6976124701c2789436166fde",
    ),
}
# Use power-of-two units so SVG round-trips preserve exact snapped vertices.
SCALE = 32
TOLERANCE = 0.28


def load(root, name):
    version, expected = INPUTS[name]
    stem = "ne_50m_" + name
    blob = (root / (stem + ".zip")).read_bytes()
    if hashlib.sha256(blob).hexdigest() != expected:
        raise ValueError(
            name + " has changed. Review the new data and metadata before updating."
        )
    with ZipFile(io.BytesIO(blob)) as z:

        def member(extension):
            return z.read(stem + "." + extension)

        if member(
            "VERSION.txt"
        ).decode().strip() != version or b"WGS_1984" not in member("prj"):
            raise ValueError("Unexpected layer version or projection")
        with shapefile.Reader(
            shp=io.BytesIO(member("shp")),
            shx=io.BytesIO(member("shx")),
            dbf=io.BytesIO(member("dbf")),
        ) as source:
            if name == BORDERS:
                parts = [
                    shape(r.shape.__geo_interface__)
                    for r in source.iterShapeRecords()
                    if r.record.FEATURECLA == "International boundary (verify)"
                ]
                # This release has no crossing. Reject any new longitude jump
                # before projection rather than drawing it across the world.
                for line in shapely.get_parts(parts):
                    xs = shapely.get_coordinates(line)[:, 0]
                    if np.any(np.abs(np.diff(xs)) > 180):
                        raise ValueError("Split new boundaries at the antimeridian")
            else:
                parts = [shape(g.__geo_interface__) for g in source.iterShapes()]
    if not all(g.is_valid for g in parts):
        raise ValueError("Invalid source geometry")
    return shapely.union_all(parts)


def topology(g):
    return len(g.geoms), sum(len(p.interiors) for p in g.geoms)


def segments(rings):
    def rounded(xy):
        return tuple(round(n, 6) for n in xy)

    return {
        tuple(sorted((rounded(a), rounded(b))))
        for r in rings
        for a, b in zip(r.coords, list(r.coords)[1:])
    }


# Use the exact projection shipped in the console. No independently rounded
# constants, duplicated graticule or runtime geographic conversion library.
PROJECT = """
import {projectLonLat, south, north} from "./src/monitor/map/projection.ts";
import fs from "node:fs";
const xy = JSON.parse(fs.readFileSync(0,"utf8"));
const projected = xy.map(([lon,lat]) => {
  const {x,y} = projectLonLat(lon,lat);
  return [x,y];
});
process.stdout.write(JSON.stringify({south,north,projected}));
"""


def project(g):
    def convert(points):
        result = subprocess.run(
            ["node", "--input-type=module", "-e", PROJECT],
            cwd=Path(__file__).resolve().parents[1],
            input=json.dumps(points.tolist()),
            text=True,
            capture_output=True,
            check=True,
        )
        return np.asarray(json.loads(result.stdout)["projected"])

    return shapely.transform(g, convert)


def prepare(g, minimum):
    # Preserve the relationship between outer and inner rings when removing
    # tiny islands. Quantize first to avoid changing the final topology.
    big = [p for p in shapely.get_parts(g) if p.area >= minimum]
    before = shapely.set_precision(shapely.union_all(big), 1 / SCALE)
    result = before.simplify(TOLERANCE, preserve_topology=True).normalize()
    if not result.is_valid or topology(before) != topology(result):
        raise ValueError("Physical topology changed")
    return result


def physical(root):
    land = load(root, "land")
    shore = load(root, "coastline")
    lakes = load(root, "lakes")
    # The land layer already has the continental shoreline. Check the
    # separate line layer rather than encoding a second copy of the coast.
    coast = segments(shore.geoms)
    shared = segments(p.exterior for p in land.geoms) & coast
    if len(shared) / len(coast) < 0.99:
        raise ValueError("Coastal source mismatch")
    # Clip the source to the configured latitude band. Never
    # snap coordinates to the visible edge.
    limits = json.loads(
        subprocess.check_output(
            ["node", "--input-type=module", "-e", PROJECT],
            cwd=Path(__file__).resolve().parents[1],
            input="[]",
            text=True,
        )
    )
    frame = shapely.box(-180, limits["south"], 180, limits["north"])
    continents = prepare(project(land.intersection(frame)), 0.20)
    water = prepare(project(lakes.intersection(frame)), 0.9)
    # A lake may touch a slightly simplified coast. Keep water on land.
    water = shapely.intersection(water, continents, grid_size=1 / SCALE).normalize()
    water = shapely.union_all(
        [p for p in shapely.get_parts(water) if p.geom_type == "Polygon" and p.area > 0]
    ).normalize()
    if not water.is_valid:
        raise ValueError("Lake topology changed")
    # Union and node the shared linework before simplifying. Clip *after*
    # simplification to the final land minus lakes. Leave enough margin for
    # rounding to the SVG grid, even along a concave coast.
    dry = shapely.set_precision(continents.difference(water), 0)
    source = shapely.line_merge(load(root, BORDERS).intersection(frame))
    lines = project(source).simplify(0.21, preserve_topology=True)
    interior = dry.buffer(-0.12)
    clipped = shapely.set_precision(lines.intersection(interior), 1 / SCALE)
    borders = shapely.line_merge(
        shapely.union_all(
            [
                line
                for line in shapely.get_parts(clipped)
                if line.geom_type == "LineString" and line.length >= 0.25
            ]
        )
    ).normalize()
    # A triple junction may legitimately touch the middle of another line.
    # Noding coincident segments must not remove any length.
    unique = shapely.union_all(borders)
    if abs(unique.length - borders.length) > 1e-6 or not dry.covers(borders):
        raise ValueError("Duplicate or coastal boundary geometry")
    return {"land": continents, "lakes": water, "borders": borders}


def path(ring, closed):
    pts = [(round(x * SCALE), round(y * SCALE)) for x, y in ring.coords]
    if closed and (pts[-1] != pts[0] or len(pts) < 4):
        raise ValueError("Expected a closed ring")
    if any(abs(a[0] - b[0]) > SCALE * 500 for a, b in zip(pts, pts[1:])):
        raise ValueError("Unexpected jump across the map")
    x, y = pts[0]
    delta = [
        str(j - i)
        for a, b in zip(pts, pts[1:-1] if closed else pts[1:])
        for i, j in zip(a, b)
    ]
    return (
        "M%d %dl" % (x, y)
        + " ".join(delta).replace(" -", "-")
        + ("z" if closed else "")
    )


def render(g):
    rings = (r for p in g.geoms for r in [p.exterior, *p.interiors])
    return "".join(path(r, True) for r in rings)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    layers = physical(args.root)
    output = {"scale": SCALE}
    for name, layer in layers.items():
        encoded = shapely.transform(layer, lambda xy: np.rint(xy * SCALE))
        if not encoded.is_valid:
            raise ValueError("Invalid geometry after SVG quantization")
        lines = name == "borders"
        print(
            name,
            len(layer.geoms) if lines else topology(layer),
            int(shapely.get_num_coordinates(layer)),
        )
        output[name] = (
            "".join(path(r, False) for r in layer.geoms) if lines else render(layer)
        )
    args.out.write_text(
        json.dumps(output, separators=(",", ":")) + "\n", encoding="ascii"
    )
