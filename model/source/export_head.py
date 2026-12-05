import bpy, math
bpy.ops.wm.open_mainfile(filepath='/tmp/w/bearhood.blend')
for o in bpy.data.objects:
    o.select_set(False)
for o in bpy.data.objects:
    if o.name=='BearHood' or (o.parent and o.parent.name=='BearHood' and not o.name.startswith(('Eye_','Pupil_','Lid_'))):
        o.select_set(True)
for o in bpy.data.objects:
    if o.name.startswith('Eye_'): print('EYE', o.name, tuple(round(c,4) for c in o.location), o.dimensions[0]/2)
bpy.ops.export_scene.gltf(filepath='/tmp/w/out/bear_head_rigless.glb', export_format='GLB', use_selection=True, export_apply=True, export_yup=True)
print('ok')
