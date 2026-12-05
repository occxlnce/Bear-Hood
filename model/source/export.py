import bpy
bpy.ops.wm.open_mainfile(filepath='/tmp/w/bearhood.blend')
for o in bpy.data.objects: o.select_set(o.name=='BearHood' or (o.parent is not None and o.parent.name=='BearHood'))
bpy.ops.export_scene.gltf(filepath='/tmp/w/out/bear_hood.glb', export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_image_format='AUTO')
print('exported')
