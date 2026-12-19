"""Run with Blender's Python or bpy 4.5.3. No downloads or external assets.
The generated TypeScript travels with a project through OPFS and ZIP export.
Build in Blender coordinates: +Y forward, Z up. Use 'paint' for the editable color.
"""
import base64
import json
import math
import struct
from pathlib import Path

import bpy

white, ink, blue, gold, glass = "fff7db", "162239", "32619c", "ffc13c", "6edaff"
paint = "paint"


def finish(color, rot=(0, 0, 0), bevel=0):
    obj = bpy.context.object
    obj.rotation_euler = tuple(math.radians(angle) for angle in rot)
    obj["pigment"] = color
    if bevel:
        mod = obj.modifiers.new("Rolled edges", "BEVEL")
        mod.width = bevel
        mod.segments = 2


def box(at, dims, color, rot=(0, 0, 0), bevel=.025):
    bpy.ops.mesh.primitive_cube_add(size=1, location=at)
    bpy.context.object.dimensions = dims
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    finish(color, rot, bevel)


def tube(at, radius, depth, color, rot=(0, 0, 0), sides=14):
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=depth, location=at)
    finish(color, rot)


def loft(ribs, color):
    # Cross sections along the keel, from stern to bow.
    v = [(s*w, y, z) for y, w, bottom, top in ribs
         for s, z in [(-.7, bottom), (.7, bottom), (1, top), (-1, top)]]
    faces = [(0, 1, 2, 3), tuple(reversed(range(len(v)-4, len(v))))]
    for n in range(0, len(v)-4, 4):
        for a in range(4):
            b = (a+1) % 4
            faces.append((n+a, n+a+4, n+b+4, n+b))
    mesh = bpy.data.meshes.new("Body")
    mesh.from_pydata(v, [], faces)
    obj = bpy.data.objects.new("Body", mesh)
    bpy.context.collection.objects.link(obj)
    obj["pigment"] = color


def pilot(at):
    x, y, z = at
    box((x, y, z), (.36,.26,.38), ink)
    tube((x, y, z+.26), .18, .24, white)
    box((x, y+.12, z+.26), (.34,.12,.11), blue)
    box((x, y, z+.35), (.065,.37,.08), gold)


def sea():
    loft([(-1.45,.61,-.13,.23), (-.5,.7,-.29,.27), (.7,.67,-.18,.35),
          (1.42,.32,.09,.46), (1.77,.04,.38,.52)], white)
    loft([(-1.46,.62,.11,.29), (-.5,.72,.09,.33), (.7,.68,.21,.42),
          (1.42,.33,.31,.5), (1.79,.04,.42,.54)], paint)
    box((0,-.19,.34), (1.1,1.53,.08), ink)
    box((0,.59,.55), (1.06,.075,.34), glass, (-24,0,0))
    box((0,.51,.7), (1.1,.065,.054), white)
    for s in [-1,1]:
        box((s*.51,.21,.5), (.055,.7,.23), blue,(16,0,0))
        box((s*.42,1,.47), (.085,.59,.035), white,(6,0,-16*s))
        box((s*.28,-.46,.54), (.44,.15,.37), "b95a20", (9,0,0))
        box((s*.56,-1.03,.36), (.105,.54,.04), white)
        box((s*.39,-1.5,.15), (.22,.29,.48), ink)
        box((s*.39,-1.5,.39), (.22,.28,.08), gold)
    pilot((-.21,-.15,.51))
    for i in range(3):
        box((0,-1.0-i*.14,.329), (.76,.112,.044), "ec9e45")
    tube((.59,-.77,.82),.018,1.05,white)
    box((.59,-.98,1.24), (.026,.42,.2),gold)


def sky():
    loft([(-1.58,.06,.03,.22),(-.58,.21,-.13,.31),(.52,.36,-.29,.4),(1.16,.27,-.17,.26)],paint)
    pilot((0,.13,.42))
    for z in (-.07,.86):
        box((0,.42,z), (4.38,.76,.12),paint,bevel=.057)
        for s in [-1,1]:
            for x in [1.71,1.94]:
                box((x*s,.42,z),(.122,.77,.127),white)
    for s in [-1,1]:
        for y in [.18,.62]:
            tube((1.35*s,y,.4),.033,.93,ink,(0,0,0),8)
            tube((.52*s,y,.59),.024,.78,white,(0,41*s,0),8)
        tube((s*.37,.55,-.39),.155,.11,ink,(0,90,0))
    box((0,-1.3,.17),(1.62,.55,.11),gold)
    box((0,-1.36,.43),(.105,.48,.68),paint,(18,0,0))
    box((0,-1.39,.52),(.119,.476,.115),white,(18,0,0))
    tube((0,1.18,.05),.31,.26,ink,(90,0,0))
    tube((0,1.35,.05),.13,.22,gold,(90,0,0))
    box((0,1.45,.05),(.1,.065,1.57),ink,(0,34,0))


def space():
    loft([(-1.13,.32,-.28,.3),(.36,.46,-.15,.36),(1.92,.035,.06,.14)],white)
    loft([(-.58,.27,.26,.49),(.11,.29,.33,.65),(.95,.04,.18,.3)],ink)
    box((0,-.14,.57),(.19,.8,.072),glass,(13,0,0))
    for s in [-1,1]:
        box((s*1.05,-.24,.01),(2.15,.75,.118),paint,(0,8*s,-29*s))
        box((s*.87,-.64,.26),(.115,.91,.81),white,(32,-24*s,0))
        tube((s*.85,-.79,.032),.304,1.09,blue,(90,0,0),8)
        tube((s*.85,-1.31,.032),.245,.163,ink,(90,0,0),8)
        tube((s*.85,-1.407,.032),.192,.044,glass,(90,0,0),8)
        tube((s*1.91,-.73,-.13),.09,1.1,gold,(90,0,0),8)
    tube((0,-1.15,0),.27,.16,ink,(90,0,0))
    tube((0,-1.26,0),.217,.082,"ff84ab",(90,0,0))


def bake(build):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    build()
    graph = bpy.context.evaluated_depsgraph_get()
    points, palette, faces = {}, [], bytearray()
    for original in bpy.context.scene.objects:
        obj = original.evaluated_get(graph)
        if obj.type != "MESH":
            continue
        color = obj.get("pigment", white)
        if color not in palette:
            palette.append(color)
        mesh = obj.to_mesh()
        mesh.calc_loop_triangles()
        for tri in mesh.loop_triangles:
            ids = []
            for index in tri.vertices:
                x, y, z = obj.matrix_world @ mesh.vertices[index].co
                point = tuple(round(c*1000) for c in (x,z,-y))
                ids.append(points.setdefault(point, len(points)))
            faces.extend(struct.pack("<HHHB", *ids, palette.index(color)))
        obj.to_mesh_clear()
    data = b"".join(struct.pack("<hhh", *v) for v in points) + faces
    return dict(colors=palette, vertices=len(points), data=base64.b64encode(data).decode())


if __name__ == "__main__":
    out = Path(__file__).resolve().parents[2]/"starter/arcade/src/fleet.ts"
    models = {build.__name__: bake(build) for build in [sea, sky, space]}
    out.write_text("// Generated by arcade/art/fleet.py with Blender. Units in millimeters.\n"
                   + "export const fleet = " + json.dumps(models, separators=(",",":")) + ";\n")
