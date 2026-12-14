"""Billetera de Luca Plan. Ejecutar desde la raíz con blender -b -t 6 -P scripts/design/wallet.py"""
import bpy
import os
from math import cos, sin, pi, radians, hypot
from mathutils import Vector

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('SAMPLES', '8'))
scene.cycles.max_bounces = 3
scene.cycles.use_denoising = True
scene.render.film_transparent = True
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 87
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new("Taller")
scene.world.color = (.37, .42, .55)
size = int(os.getenv('SIZE', '880'))
scene.render.resolution_x, scene.render.resolution_y = size, round(size*10/11)
scene.render.resolution_percentage = 100

def material(name, color, metal=0, rough=.42, grain=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    p = nodes.get("Principled BSDF")
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    if grain:
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = grain
        bump = nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .58
        bump.inputs['Distance'].default_value = .029
        link(noise.outputs['Fac'], bump.inputs['Height'])
        link(bump.outputs['Normal'], p.inputs['Normal'])
    return mat

ink = material('Cuero azul noche', (.003, .01, .038), .04, .5, 170)
edge = material('Canto', (.003, .005, .015))
stitch = material('Hilo', (.12, .21, .4), .25)
lime = material('Lima', (.56, .91, .024), .16)
blue = material('Cobalto', (.009,.045,.79), .38, .27)
silver = material('Aluminio', (.58,.68,.84), .68, .27, 360)
foil = material('Grabado', (.13,.36,.98), .55, .33)
gold = material('Chip', (.96,.72,.32), .72, .22)
white = material('Marfil', (.95,.97,1), .16)
font = bpy.data.fonts.load('/usr/share/fonts/liberation/LiberationSans-Bold.ttf')

def attach(obj, mat, parent, position):
    scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = position
    if mat:
        obj.data.materials.append(mat)
    return obj

def outline(w,h,r):
    return [(x*(w/2-r)+r*cos(a), y*(h/2-r)+r*sin(a))
            for i,(x,y) in enumerate([(1,1),(-1,1),(-1,-1),(1,-1)])
            for a in [(i+j/12)*pi/2 for j in range(13)]]

def slab(parent, name, dims, pos, mat, radius, bevel, pocket=False):
    w,h,d = dims
    path = outline(w,h,radius)
    if pocket:
        path[13:13] = [(x,h/2-.34*(.5+.5*cos(x*pi/1.38))) for x in [1.38-i*.069 for i in range(41)]]
    n = len(path)
    verts = [(x,y,z) for z in [-d/2,d/2] for x,y in path]
    faces = [tuple(reversed(range(n))),tuple(range(n,2*n))]
    faces.extend((i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = attach(bpy.data.objects.new(name,mesh), mat,parent,pos)
    mod = obj.modifiers.new("Canto pulido",'BEVEL')
    mod.width, mod.segments, mod.harden_normals = bevel, 5, True
    obj.modifiers.new('Normales','WEIGHTED_NORMAL')
    return obj

def thread(parent, lines, mat, r):
    data = bpy.data.curves.new('Trazos','CURVE')
    data.dimensions = '3D'
    data.bevel_depth, data.bevel_resolution = r, 2
    for line in lines:
        sp = data.splines.new('POLY')
        sp.points.add(len(line)-1)
        for p,v in zip(sp.points,line):
            p.co = (*v,1)
    return attach(bpy.data.objects.new('Trazos',data),mat,parent,(0,0,0))

def label(parent, value, pos, size, mat, align='LEFT'):
    data = bpy.data.curves.new(value,'FONT')
    data.body, data.font, data.size = value,font,size
    data.align_x, data.align_y = align, 'CENTER'
    data.extrude, data.bevel_depth = .004,.002
    return attach(bpy.data.objects.new(value,data),mat,parent,pos)

root = attach(bpy.data.objects.new('Tarjetero',None),None,None,(0,0,0))
back = slab(root,'Respaldo',(6.44,3.7,.21),(0,-1.26,-.38),ink,.41,.098)
slab(root,'Fuelle',(6.38,2.3,.69),(0,-2,-.02),edge,.36,.09)
front = slab(root,'Bolsillo',(6.48,2.85,.24),(0,-1.76,.41),ink,.38,.108,True)
seam = outline(6.1,2.47,.21)
seam[13:13] = [(x,1.235-.34*(.5+.5*cos(x*pi/1.38))) for x in [1.38-i*.069 for i in range(41)]]
stitches = []
carry = 0
for (x,y),(a,b) in zip(seam,seam[1:]+seam[:1]):
    dist = hypot(a-x,b-y)
    while carry < dist:
        dx,dy = (a-x)/dist, (b-y)/dist
        stitches.append([(x+dx*t,y+dy*t,.124) for t in (carry,carry+.075)])
        carry += .122
    carry -= dist
thread(front,stitches,stitch,.011)
label(front,'Luca',(-2.54,-.43,.128),.64,silver)
label(front,'Plan',(-1.31,-.43,.128),.64,white)
for i in range(3):
    logo = slab(front,'Marca',(.16,.32+i*.17,.024),(2.01+i*.24,-.55+i*.085,.131),lime,.065,.009)
    logo.rotation_euler.z = -.27

cards = []
for i,(mat,title) in enumerate([(lime,'Ahorro'),(silver,'Crédito'),(blue,'Débito')]):
    card = slab(root,title,(5.84,3.68,.075),(0,0,0),mat,.235,.028)
    cards.append(card)
    tint = white if i==2 else ink
    label(card,title,(2.53,1.37,.042),.355,tint,'RIGHT')
    label(card,'••   '+['4081','7312','0954'][i],(-2.57,1.49,.042),.225,tint)
    if i==2:
        # Curvas de nivel grabadas bajo la lámina de la tarjeta.
        thread(card,[[(1.64+(1.12+j*.039)*cos(a),-.64+(.87+j*.037)*sin(a)+.12*cos(3*a),.041)
            for a in [1.03+k*.035 for k in range(81)]] for j in range(24)],foil,.0065)
        chip = slab(card,'Circuito',(.82,.61,.021),(-2,.43,.05),gold,.105,.007)
        thread(chip,[[(x,y,.011) for x,y in line] for line in [
            [(-.39,0),(-.16,0)],[(.16,0),(.39,0)],
            [(-.39,.16),(-.16,.16),(-.16,-.16),(-.39,-.16)],
            [(.39,.16),(.16,.16),(.16,-.16),(.39,-.16)],
            [(-.26,.29),(-.16,.16),(.16,.16),(.26,.29)],
            [(-.26,-.29),(-.16,-.16),(.16,-.16),(.26,-.29)]]],edge,.009)
        thread(card,[[(-1.49+r*cos(a),.43+r*sin(a),.046) for a in [k*.1 for k in range(-6,7)]]
            for r in [.12,.2,.28,.36]],white,.015)

def aim(obj,position):
    obj.location=position
    obj.rotation_euler = (-Vector(position)).to_track_quat('-Z','Y').to_euler()

bpy.ops.object.camera_add()
camera=scene.camera=bpy.context.object
camera.data.type='ORTHO'
camera.data.ortho_scale=10.1
aim(camera,(-5,-6,17))
for pos,energy,width in [((4,6,7),690,4),((-6,2,4),490,4),((-4,-6,2),200,4)]:
    bpy.ops.object.light_add(type='AREA')
    light=bpy.context.object
    aim(light,pos)
    light.data.energy,light.data.size=energy,width

def frame(i):
    scene.render.resolution_percentage = 150 if i == 0 else 100
    t=i/24
    root.rotation_euler.z=radians(-51+17*t)
    root.rotation_euler.y=radians(-6+12*t)
    root.location.y=-.35+.88*t
    for j,card in enumerate(cards):
        card.location=((-1+j)*.16*(1-t), (2.32-j*.94)*(1-t)+.05*t, -.19+j*.18)
        card.rotation_euler.z=radians((6-j*6)*(1-t))
    scene.render.filepath=os.path.abspath('public/wallet/%02d.webp'%i)
    bpy.ops.render.render(write_still=True)

for i in range(int(os.getenv('FIRST','0')), int(os.getenv('LAST','24'))+1):
    frame(i)
