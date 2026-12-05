import bpy, math, sys
from mathutils import Vector
args = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
samples = int(args[0]) if args else 32
res = int(args[1]) if len(args) > 1 else 600
views = args[2].split(',') if len(args) > 2 else ['front']

bpy.ops.wm.open_mainfile(filepath='/tmp/w/bearhood.blend')
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
sc.cycles.device = 'CPU'
sc.cycles.samples = samples
sc.cycles.use_denoising = True
sc.cycles.max_bounces = 8
sc.render.film_transparent = True
sc.render.resolution_x = sc.render.resolution_y = res
sc.render.image_settings.file_format = 'PNG'
sc.render.image_settings.color_mode = 'RGBA'
try:
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Punchy'
except Exception as e:
    print('look fail', e)

# world: soft studio grey for lighting
w = bpy.data.worlds.new('W'); sc.world = w; w.use_nodes = True
bg = w.node_tree.nodes['Background']
bg.inputs['Color'].default_value = (0.6, 0.6, 0.6, 1); bg.inputs['Strength'].default_value = 0.3

def area(name, loc, power, size, target=(0, 0, 0)):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = power; l.size = size
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o)
    o.location = loc
    d = Vector(target) - Vector(loc)
    o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    return o
area('Key', (-3.2, -4.2, 3.6), 900, 2.5)
area('Fill', (4.2, -3.2, 0.8), 170, 5.0)
area('Rim', (2.5, 4.5, 3.2), 700, 3.0)
area('RimL', (-3.5, 3.5, 2.0), 350, 3.0)
area('Top', (0, -0.5, 5.5), 250, 4.0)
area('Under', (0, -3.5, -3.0), 90, 4.0)

cam_d = bpy.data.cameras.new('Cam'); cam_d.lens = 85
cam = bpy.data.objects.new('Cam', cam_d); sc.collection.objects.link(cam); sc.camera = cam
root = bpy.data.objects['BearHood']

VIEWS = {  # name: (head yaw deg, cam elev deg, dist, target z)
    'hero':   (-4, 7, 6.6, -0.02),
    'front':  (0, 4, 6.9, -0.04),
    'q34':    (28, 4, 6.9, -0.04),
    'right':  (90, 4, 6.9, -0.04),
    'back':   (180, 4, 6.9, -0.04),
    'backq':  (205, 4, 6.9, -0.04),
    'left':   (-90, 4, 6.9, -0.04),
}
for vname in views:
    yaw, el, dist, tz = VIEWS[vname]
    root.rotation_euler = (0, 0, math.radians(yaw))
    e = math.radians(el)
    cam.location = (0, -dist * math.cos(e), tz + dist * math.sin(e))
    d = Vector((0, 0, tz)) - cam.location
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'/tmp/w/renders/{vname}.png'
    bpy.ops.render.render(write_still=True)
    print('rendered', vname)
