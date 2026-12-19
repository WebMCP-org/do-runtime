"""Blender 4.5.3. All meshes built in meters, +Y pointing away from the camera."""
import json
import math
import random
import sys
from pathlib import Path

import bpy

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / "arcade/art"))
from fleet import bake, box, finish, loft, paint, tube

wood, pine, dark = "ac5930", "855029", "413536"
cream, gold, red, slate = "fff5d0", "ffd551", "df4828", "294055"
stone, sea, leaf = "717a79", "38c0d2", "88c24d"
random.seed(32)


def cone(x, y, z, radius, height, color, top=0, sides=9):
    bpy.ops.mesh.primitive_cone_add(vertices=sides, radius1=radius,
                                    radius2=top, depth=height, location=(x,y,z+height/2))
    finish(color)


def gem(x,y,z,size,color,scale=(1,1,1)):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=size, location=(x,y,z))
    bpy.context.object.scale=scale
    finish(color, (0, 0, random.randint(1,360)))


def cube(x,y,z,w,d,h,color,ry=0):
    box((x,y,z),(w,d,h),color,(0,ry,0),0)


def rock():
    # The perimeter stays aligned between ledges, with an occasional point of exposed basalt.
    r = [random.uniform(.92,1.13) for _ in range(16)]
    for level, (low, high, clr, z, h) in enumerate([
        (1.04,1.12,"6c716e",-.08,.21),(1.12,1.06,"d3925a",.13,.13),
        (1.06,1.04,"ffe297",.26,.11),(.98,.95,"82ba4f",.37,.065),
        (.95,.91,"bcd94e",.435,.045)
    ]):
        v=[]
        for radius,alt in [(low,z),(high,z+h)]:
            for i,scale in enumerate(r):
                a=i*math.pi/8
                v.append((scale*radius*math.cos(a),scale*radius*.88*math.sin(a),alt))
        rings=[(i,(i+1)%16,16+(i+1)%16,16+i) for i in range(16)]
        mesh=bpy.data.meshes.new("Shelf")
        mesh.from_pydata(v,[],rings+[tuple(range(16,32))])
        obj=bpy.data.objects.new("Cliff",mesh)
        bpy.context.collection.objects.link(obj)
        obj["pigment"]=clr
    for i in range(11):
        a=random.uniform(-.6,3.88)
        gem(math.cos(a)*1.09,math.sin(a),.056,random.uniform(.08,.21),random.choice([stone,"878576","a39a85"]))
    for j in range(16):
        a=random.random()*math.tau
        x,y=.77*math.cos(a),.64*math.sin(a)
        gem(x,y,.48,.125,random.choice([leaf,"65a444","54993c"]),(1.4,.7,.8))
        if j%3==0:
            gem(x,y,.56,.05,"ffe48d")
    for i in range(6):
        cube(0,-.75-i*.114,.32,.56,.11,.058,wood if i%2 else "e49950")
    for x in [-.24,.24]:
        for y in [-.82,-1.29]:
            tube((x,y,.23),.045,.46,pine,sides=7)
            tube((x,y,.425),.048,.035,cream,sides=7)


def fir(x,y,z,h):
    tube((x,y,z+h*.18),h*.066,h*.36,pine,sides=7)
    for i,c in enumerate(["266855","318456","50aa5e"]):
        cone(x,y,z+h*(.15+i*.21),h*(.27-i*.042),h*.5,c)


def cottage(x,y,z,c):
    cube(x,y,z+.2,.63,.55,.4,cream)
    for side in [-1,1]:
        cube(x+side*.18,y,z+.507,.48,.68,.076,c,side*34)
        cube(x+side*.316,y,z+.25,.018,.19,.16,slate)
    cube(x-.095,y-.28,z+.14,.16,.024,.28,wood)
    cube(x+.16,y-.28,z+.235,.126,.024,.13,slate)
    cube(x+.16,y-.297,z+.23,.09,.012,.075,gold)
    cube(x-.21,y+.12,z+.6,.103,.12,.34,slate)
    cube(x-.21,y+.12,z+.78,.14,.15,.04,red)


def forest():
    for x,y,h in [(-.51,.06,.91),(-.31,.37,1.31),(.17,.48,.94),(.61,.18,.72)]:
        fir(x,y,.48,h)
    cottage(.14,-.03,.48,red)
    for i in range(3):
        tube((-.35+.07*i,-.36,.55+i*.07),.075,.54,wood,(0,90,0),7)


def quarry():
    for x,y,r,h in [(-.28,.29,.52,1.18),(.2,.34,.42,.85),(-.58,.02,.27,.54)]:
        cone(x,y,.48,r,h,"a35935",r*.55,7)
        cone(x,y,.48+h*.62,r*.758,.1,"ffc449",r*.742,7)
        cone(x,y,.48+h,r*.55,.07,"ec9642",r*.52,7)
    cottage(.31,-.08,.48,"275468")
    for i in range(6):
        gem(-.17-random.random()*.38,-.22-random.random()*.17,.56,.115,gold)


def cove():
    for x,y,r,h in [(-.48,.04,.18,.59),(.05,.34,.29,1.21),(.39,.15,.24,.73),(-.24,.38,.21,.93)]:
        cone(x,y,.48,r,h*.7,sea,r,5)
        cone(x,y,.48+h*.7,r,h*.3,"93eff9",sides=5)
    cottage(-.12,-.18,.48,"467bc5")
    for x in [.42,.64]:
        fir(x,-.21,.48,.49)


def tower(color):
    cone(0,0,.46,.44,.13,slate,.41)
    for i in range(5):
        cone(0,0,.59+i*.221,.335-i*.027,.222,cream if i%2==0 else color,.308-i*.027,12)
    for i in range(3):
        cube(0,-.3+i*.046,.77+i*.38,.078,.061,.148,slate)
    tube((0,0,1.72),.35,.09,slate,sides=12)
    tube((0,0,1.91),.235,.33,"fff188",sides=10)
    for i in range(8):
        a=i*math.pi/4
        tube((.25*math.cos(a),.25*math.sin(a),1.91),.022,.34,slate,sides=6)
    cone(0,0,2.08,.34,.25,color,.055,10)
    gem(0,0,2.375,.074,gold)


def haven():
    tower(red)
    cottage(.5,-.2,.48,red)
    fir(-.56,-.13,.48,.63)
    fir(-.43,.31,.48,.84)


def beacon():
    tower(paint)
    cube(.42,0,.7,.24,.065,.46,wood)
    cube(.58,0,.885,.4,.068,.21,paint)


def cutter():
    loft([(-.68,.21,.1,.26),(-.3,.31,-.04,.3),(.25,.32,-.05,.31),(.67,.14,.08,.36),(.85,.01,.33,.39)],paint)
    loft([(-.7,.22,.25,.31),(-.3,.33,.29,.35),(.25,.34,.3,.36),(.67,.16,.35,.41),(.85,.012,.38,.44)],cream)
    cube(0,-.06,.36,.46,.94,.032,wood)
    tube((0,0,.97),.035,1.34,dark,sides=8)
    # Two fabric panels curve out from the mast.
    for sign in [-1,1]:
        v=[]
        for j in range(6):
            t=j/5
            y=.055+.62*t
            v.extend([(-.18*math.sin(t*math.pi),sign*y,z) for z in [.49+.045*t,1.48-.89*t]])
        mesh=bpy.data.meshes.new("Canvas")
        mesh.from_pydata(v,[],[(i,i+1,i+3,i+2) for i in range(0,10,2)])
        obj=bpy.data.objects.new("Sail",mesh)
        bpy.context.collection.objects.link(obj)
        obj["pigment"]=cream if sign>0 else paint
    cube(0,-.16,1.59,.032,.35,.18,paint)
    gem(0,0,1.724,.048,gold)


out=root/"starter/bay/src/models.ts"
models={f.__name__:bake(f) for f in [rock,forest,quarry,cove,haven,beacon,cutter]}
out.write_text("// Built by bay/models.py with Blender. Packed millimeter coordinates and indexed faces.\n"
               +"export const models = "+json.dumps(models,separators=(",",":"))+";\n")
