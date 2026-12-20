"""Blender 4.5.3. All meshes built in meters, +Y pointing away from the camera."""

import base64
import struct
import json
import math
import random
import sys
from pathlib import Path

import bpy
import numpy as np

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "arcade/art"))
from fleet import bake, box, finish, paint, tube

wood, pine, dark = "ac5930", "855029", "413536"
cream, gold, red, slate = "fff5d0", "ffd551", "df4828", "294055"
random.seed(32)


def cone(x, y, z, radius, height, color, top=0, sides=9):
    bpy.ops.mesh.primitive_cone_add(
        vertices=sides,
        radius1=radius,
        radius2=top,
        depth=height,
        location=(x, y, z + height / 2),
    )
    finish(color)


def gem(x, y, z, size, color, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_ico_sphere_add(
        subdivisions=1, radius=size, location=(x, y, z)
    )
    bpy.context.object.scale = scale
    finish(color, (0, 0, random.randint(1, 360)))


def cube(x, y, z, w, d, h, color, ry=0):
    box((x, y, z), (w, d, h), color, (0, ry, 0), 0)


def fir(x, y, z, h):
    tube((x, y, z + h * 0.18), h * 0.066, h * 0.36, pine, sides=7)
    for i, c in enumerate(["266855", "318456", "50aa5e"]):
        cone(x, y, z + h * (0.15 + i * 0.21), h * (0.27 - i * 0.042), h * 0.5, c)


def cottage(x, y, z, c):
    cube(x, y, z + 0.2, 0.63, 0.55, 0.4, cream)
    for side in [-1, 1]:
        cube(x + side * 0.18, y, z + 0.507, 0.48, 0.68, 0.076, c, side * 34)
        cube(x + side * 0.316, y, z + 0.25, 0.018, 0.19, 0.16, slate)
    cube(x - 0.095, y - 0.28, z + 0.14, 0.16, 0.024, 0.28, wood)
    cube(x + 0.16, y - 0.28, z + 0.235, 0.126, 0.024, 0.13, slate)
    cube(x + 0.16, y - 0.297, z + 0.23, 0.09, 0.012, 0.075, gold)
    cube(x - 0.21, y + 0.12, z + 0.6, 0.103, 0.12, 0.34, slate)
    cube(x - 0.21, y + 0.12, z + 0.78, 0.14, 0.15, 0.04, red)


def tower(color):
    cone(0, 0, 0.46, 0.44, 0.13, slate, 0.41)
    for i in range(5):
        cone(
            0,
            0,
            0.59 + i * 0.221,
            0.335 - i * 0.027,
            0.222,
            cream if i % 2 == 0 else color,
            0.308 - i * 0.027,
            12,
        )
    for i in range(3):
        cube(0, -0.3 + i * 0.046, 0.77 + i * 0.38, 0.078, 0.061, 0.148, slate)
    tube((0, 0, 1.72), 0.35, 0.09, slate, sides=12)
    tube((0, 0, 1.91), 0.235, 0.33, "fff188", sides=10)
    for i in range(8):
        a = i * math.pi / 4
        tube(
            (0.25 * math.cos(a), 0.25 * math.sin(a), 1.91), 0.022, 0.34, slate, sides=6
        )
    cone(0, 0, 2.08, 0.34, 0.25, color, 0.055, 10)
    gem(0, 0, 2.375, 0.074, gold)


def haven():
    tower(red)
    cottage(0.5, -0.2, 0.48, red)
    fir(-0.56, -0.13, 0.48, 0.63)
    fir(-0.43, 0.31, 0.48, 0.84)


def beacon():
    tower(paint)
    cube(0.42, 0, 0.7, 0.24, 0.065, 0.46, wood)
    cube(0.58, 0, 0.885, 0.4, 0.068, 0.21, paint)


# Source models, versions and CC0 notices are in README.md. Sample the common
# atlas once per face to reuse the offline vertex-color loader in every export.
def miniature(path, rotor=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.suffix == ".stl":
        bpy.ops.wm.stl_import(filepath=str(path))
        obj = bpy.context.object
        mod = obj.modifiers.new("Table scale", "DECIMATE")
        mod.ratio = 0.009
        bpy.ops.object.modifier_apply(modifier=mod.name)
        obj.scale = (0.02,) * 3
    else:
        bpy.ops.import_scene.gltf(filepath=str(path))
        atlas = next(iter(bpy.data.images))
        w, h = atlas.size
        pixels = np.empty(w * h * 4, dtype=np.float32)
        atlas.pixels.foreach_get(pixels)
        rgb = (np.clip(pixels.reshape(h, w, 4)[:, :, :3], 0, 1) * 31).round().astype(
            int
        ) * 8
    bpy.context.view_layer.update()
    palette, points, faces = {}, {}, bytearray()
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH" or ("_fan_" in obj.name) != rotor:
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        for tri in mesh.loop_triangles:
            if path.suffix == ".stl":
                z = tri.center.z
                color = (
                    dark
                    if z < 2
                    else cream
                    if 16 < z < 35
                    else slate
                    if z > 39
                    else paint
                )
            else:
                u, v = (
                    sum(mesh.uv_layers.active.data[i].uv[k] for i in tri.loops) / 3
                    for k in (0, 1)
                )
                color = "%02x%02x%02x" % tuple(rgb[int(v * h) % h, int(u * w) % w])
            ids = []
            for index in tri.vertices:
                x, y, z = obj.matrix_world @ mesh.vertices[index].co
                point = tuple(round(c * 1000) for c in (x, z, -y))
                ids.append(points.setdefault(point, len(points)))
            if len(set(ids)) == 3:
                faces.extend(
                    struct.pack("<HHHB", *ids, palette.setdefault(color, len(palette)))
                )
    raw = b"".join(struct.pack("<hhh", *p) for p in points) + faces
    print(path.name, len(faces) // 7, len(palette))
    return dict(
        colors=list(palette), vertices=len(points), data=base64.b64encode(raw).decode()
    )


kit, boat = map(Path, sys.argv[1:])
models = {f.__name__: bake(f) for f in [haven, beacon]}
models["tug"] = miniature(boat)
for key, name in {
    "mill": "building_windmill_red",
    "rotor": "building_windmill_red",
    "house": "building_home_A_blue",
    "mine": "building_mine_yellow",
    "sawmill": "building_lumbermill_red",
    "peak": "mountain_A",
    "grove": "trees_A_small",
    "oak": "tree_single_B",
    "wheat": "building_grain",
    "pine": "tree_single_A",
}.items():
    models[key] = miniature(next(kit.rglob(name + ".gltf")), rotor=key == "rotor")
out = root / "starter/bay/src/models.ts"
out.write_text(
    "// Built by bay/models.py with Blender. CC0 sources in bay/README.md.\n"
    + "export const models = "
    + json.dumps(models, separators=(",", ":"))
    + ";\n"
)
