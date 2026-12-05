import bpy, bmesh, math, sys, os
import numpy as np
from mathutils import Vector, Matrix

TEX = '/tmp/w/tex'
OUTBLEND = '/tmp/w/bearhood.blend'

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

# ---------------------------------------------------------- helpers
def catmull(pts, n=600):
    P = np.array(pts, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for t in np.linspace(0, 1, 40, endpoint=False):
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(P[-2])
    out = np.array(out)
    seg = np.linalg.norm(np.diff(out, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    si = np.linspace(0, s[-1], n)
    return np.stack([np.interp(si, s, out[:, 0]), np.interp(si, s, out[:, 1])], 1), si

def link(obj):
    scene.collection.objects.link(obj)
    return obj

def mesh_obj(name, verts, faces, uvs=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    if uvs is not None:
        uvl = me.uv_layers.new(name='UVMap')
        loops_v = np.zeros(len(me.loops), int)
        me.loops.foreach_get('vertex_index', loops_v)
        # uvs given per vertex
        flat = np.asarray(uvs)[loops_v].ravel()
        uvl.data.foreach_set('uv', flat)
    me.update()
    ob = bpy.data.objects.new(name, me)
    link(ob)
    return ob

def merge_and_smooth(ob, dist=1e-5):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bm.to_mesh(ob.data); bm.free()
    for p in ob.data.polygons: p.use_smooth = True

def revolve(profile, NA, sx=1.0, sy=1.0, col_tiles=1.0, row_len=1.0, arc=None):
    """profile: (NP,2) of (r,z) from top to bottom. phi=0 is front (-Y).
    u around = arc-length fraction * col_tiles, v = arc from bottom / row_len"""
    NP = len(profile)
    phis = np.linspace(0, 2 * np.pi, NA + 1)
    verts, uvs = [], []
    if arc is None:
        seg = np.linalg.norm(np.diff(profile, axis=0), axis=1)
        arc = np.concatenate([[0], np.cumsum(seg)])
    total = arc[-1]
    # arc-length param around an ellipse ring (sx,sy) for uniform columns
    ex = sx * np.sin(phis); ey = -sy * np.cos(phis)
    d = np.sqrt(np.diff(ex) ** 2 + np.diff(ey) ** 2)
    ufrac = np.concatenate([[0], np.cumsum(d)]); ufrac /= ufrac[-1]
    for i, (r, z) in enumerate(profile):
        for j, ph in enumerate(phis):
            verts.append((r * sx * math.sin(ph), -r * sy * math.cos(ph), z))
            uvs.append(((ufrac[j] - 0.5) * col_tiles, (total - arc[i]) / row_len))
    faces = []
    W = NA + 1
    for i in range(NP - 1):
        for j in range(NA):
            a = i * W + j
            faces.append((a, a + W, a + W + 1, a + 1))
    return np.array(verts), faces, np.array(uvs)

# ---------------------------------------------------------- materials
def img(name, colorspace='sRGB'):
    im = bpy.data.images.load(f'{TEX}/{name}')
    im.colorspace_settings.name = colorspace
    return im

def mat_knit(name, tint=1.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    bsdf = N['Principled BSDF']
    tc = N.new('ShaderNodeTexImage'); tc.image = IM['knit_color']
    tn = N.new('ShaderNodeTexImage'); tn.image = IM['knit_normal']
    tr = N.new('ShaderNodeTexImage'); tr.image = IM['knit_rough']
    nm = N.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 1.6
    L.new(tc.outputs['Color'], bsdf.inputs['Base Color'])
    L.new(tr.outputs['Color'], bsdf.inputs['Roughness'])
    L.new(tn.outputs['Color'], nm.inputs['Color'])
    L.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    bsdf.inputs['Sheen Weight'].default_value = 0.15
    bsdf.inputs['Sheen Roughness'].default_value = 0.45
    bsdf.inputs['Sheen Tint'].default_value = (0.5, 0.5, 0.5, 1)
    bsdf.inputs['Specular IOR Level'].default_value = 0.35
    return m

def mat_skin():
    m = bpy.data.materials.new('Skin'); m.use_nodes = True
    nt = m.node_tree; N = nt.nodes; L = nt.links
    bsdf = N['Principled BSDF']
    bsdf.inputs['Base Color'].default_value = (0.29, 0.078, 0.024, 1)
    bsdf.inputs['Roughness'].default_value = 0.42
    bsdf.inputs['Coat Weight'].default_value = 0.25
    bsdf.inputs['Coat Roughness'].default_value = 0.3
    bsdf.inputs['Subsurface Weight'].default_value = 0.08
    bsdf.inputs['Subsurface Radius'].default_value = (0.3, 0.1, 0.05)
    bsdf.inputs['Subsurface Scale'].default_value = 0.02
    tn = N.new('ShaderNodeTexImage'); tn.image = IM['skin_normal']
    nm = N.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = 0.45
    L.new(tn.outputs['Color'], nm.inputs['Color'])
    L.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return m

def mat_simple(name, col, rough, coat=0.0, ss=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Coat Weight'].default_value = coat
    if ss:
        b.inputs['Subsurface Weight'].default_value = ss
        b.inputs['Subsurface Scale'].default_value = 0.02
    return m

IM = {
    'knit_color': img('knit_color.png'),
    'knit_normal': img('knit_normal.png', 'Non-Color'),
    'knit_rough': img('knit_rough.png', 'Non-Color'),
    'skin_normal': img('skin_normal.png', 'Non-Color'),
}
M_KNIT = mat_knit('Knit')
M_SKIN = mat_skin()
M_WHITE = mat_simple('EyeWhite', (0.80, 0.79, 0.77), 0.38, coat=0.15, ss=0.05)
M_PUPIL = mat_simple('Pupil', (0.002, 0.002, 0.002), 0.3, coat=0.25)
M_INNER = mat_simple('Inner', (0.006, 0.006, 0.006), 0.9)

root = bpy.data.objects.new('BearHood', None); link(root)

def parent(ob):
    ob.parent = root
    return ob

# ---------------------------------------------------------- hood
SX, SY = 1.0, 1.06
COLS = 176          # stitch columns around
TILE_COLS = 8; TILE_ROWS = 8
ROW_H = 0.03       # physical stitch row height
prof_pts = [(0, 0.97), (0.30, 0.935), (0.58, 0.81), (0.80, 0.59), (0.94, 0.30), (1.0, 0.0),
            (0.99, -0.22), (0.945, -0.45), (0.865, -0.64), (0.775, -0.80), (0.705, -0.915),
            (0.675, -0.995), (0.668, -1.06), (0.672, -1.095)]
prof, arc = catmull(prof_pts, 200)
# r(z) lookup for surface projection (monotonic z)
PZ = prof[::-1, 1]; PR = prof[::-1, 0]
def r_of_z(z): return float(np.interp(z, PZ, PR))

v, f, uv = revolve(prof, 288, SX, SY, col_tiles=COLS / TILE_COLS, row_len=ROW_H * TILE_ROWS, arc=arc)

# face opening: superellipse in front projection
OA, OB, OZ, OP = 0.56, 0.228, -0.01, 2.6
def se(x, z): return (abs(x / OA) ** OP + abs((z - OZ) / OB) ** OP) ** (1 / OP)
keep = []
for face in f:
    c = v[list(face)].mean(0)
    if c[1] < 0 and se(c[0], c[2]) < 1.0:
        continue
    keep.append(face)
hood = mesh_obj('Hood', v, keep, uv)
merge_and_smooth(hood)
# remove loose verts & snap boundary to curve
bm = bmesh.new(); bm.from_mesh(hood.data)
loose = [vv for vv in bm.verts if not vv.link_faces]
bmesh.ops.delete(bm, geom=loose, context='VERTS')
for vv in bm.verts:
    if vv.is_boundary and vv.co.y < 0 and vv.co.z > -1.0:
        x, z = vv.co.x, vv.co.z
        s = se(x, z)
        x2, z2 = x / s, OZ + (z - OZ) / s
        r = r_of_z(z2)
        yy = -SY * math.sqrt(max(r * r - (x2 / SX) ** 2, 1e-6))
        vv.co = Vector((x2, yy, z2))
bm.to_mesh(hood.data); bm.free()
hood.data.materials.append(M_KNIT)
parent(hood)

def surf_point(x, z, off=0.0):
    r = r_of_z(z)
    y = -SY * math.sqrt(max(r * r - (x / SX) ** 2, 1e-6))
    # normal via gradient
    dz = 1e-3
    drdz = (r_of_z(z + dz) - r_of_z(z - dz)) / (2 * dz)
    n = Vector((x / SX ** 2, y / SY ** 2, -r * drdz)).normalized()
    return Vector((x, y, z)) + n * off, n

def tube(name, centers, normals, radius, closed=True, nseg=20, flatten=1.0, col_len=0.05, around_rows=3.0):
    Npts = len(centers)
    verts, uvs = [], []
    arcl = [0.0]
    for i in range(1, Npts + (1 if closed else 0)):
        arcl.append(arcl[-1] + (centers[i % Npts] - centers[i - 1]).length)
    total = arcl[-1]
    ncols = max(1, round(total / col_len))
    rng = range(Npts + (1 if closed else 0))
    for i in rng:
        c = centers[i % Npts]; n = normals[i % Npts]
        t = (centers[(i + 1) % Npts] - centers[(i - 1) % Npts]).normalized()
        b = t.cross(n).normalized(); n2 = b.cross(t).normalized()
        for k in range(nseg + 1):
            a = 2 * math.pi * k / nseg
            p = c + n2 * (math.cos(a) * radius) + b * (math.sin(a) * radius * flatten)
            verts.append(tuple(p))
            uvs.append((arcl[i] / total * ncols / TILE_COLS, k / nseg * around_rows / TILE_ROWS))
    faces = []
    W = nseg + 1
    for i in range(len(rng) - 1):
        for k in range(nseg):
            a = i * W + k
            faces.append((a, a + 1, a + W + 1, a + W))
    ob = mesh_obj(name, verts, faces, uvs)
    merge_and_smooth(ob)
    return ob

# rolled rim around opening
pts, nrms = [], []
dense = []
for th in np.linspace(0, 2 * np.pi, 2000, endpoint=False):
    c, s_ = math.cos(th), math.sin(th)
    x = OA * math.copysign(abs(c) ** (2 / OP), c)
    z = OZ + OB * math.copysign(abs(s_) ** (2 / OP), s_)
    dense.append((x, z))
dense = np.array(dense)
P3 = []
for x, z in dense:
    p, n = surf_point(x, z)
    P3.append(np.array(p))
P3 = np.array(P3)
seg = np.linalg.norm(np.diff(np.vstack([P3, P3[:1]]), axis=0), axis=1)
cum = np.concatenate([[0], np.cumsum(seg)])
NR = 220
targets = np.linspace(0, cum[-1], NR, endpoint=False)
RIM_R = 0.052
for tg in targets:
    idx = np.searchsorted(cum, tg, side='right') - 1
    x, z = dense[idx % len(dense)]
    p, n = surf_point(x * 0.985, OZ + (z - OZ) * 0.97, off=RIM_R * 0.15)
    # push slightly outward (away from opening center) so the roll overlaps the knit
    pts.append(p); nrms.append(n)
rim = tube('Rim', pts, nrms, RIM_R, nseg=24, flatten=0.85, col_len=0.034, around_rows=5)
rim.data.materials.append(M_KNIT); parent(rim)

# hem roll at bottom
rb, zb = prof[-1]
hp, hn = [], []
for th in np.linspace(0, 2 * np.pi, 160, endpoint=False):
    p = Vector((rb * SX * math.sin(th), -rb * SY * math.cos(th), zb + 0.01))
    n = Vector((math.sin(th), -math.cos(th), -0.6)).normalized()
    hp.append(p); hn.append(n)
hem = tube('Hem', hp, hn, 0.022, nseg=16, col_len=0.034, around_rows=3)
hem.data.materials.append(M_KNIT); parent(hem)

# inner bottom cap
bpy.ops.mesh.primitive_circle_add(vertices=96, radius=rb * 1.02, fill_type='NGON', location=(0, 0, zb + 0.02))
cap = bpy.context.active_object; cap.name = 'Cap'
cap.data.materials.append(M_INNER); parent(cap)

# ---------------------------------------------------------- face
bpy.ops.mesh.primitive_uv_sphere_add(segments=128, ring_count=64, radius=1.0, location=(0, 0.0, 0.0))
face = bpy.context.active_object; face.name = 'Face'
face.scale = (0.97, 1.04, 0.955)
bpy.ops.object.transform_apply(scale=True)
for p in face.data.polygons: p.use_smooth = True
for d in face.data.uv_layers[0].data: d.uv = (d.uv[0] * 8, d.uv[1] * 4)
face.data.materials.append(M_SKIN); parent(face)

def uv_scale(ob, su, sv):
    for d in ob.data.uv_layers[0].data: d.uv = (d.uv[0] * su, d.uv[1] * sv)

EYE_R = 0.146
for s in (-1, 1):
    ex, ez = s * 0.28, -0.07
    # eyeball sits on face surface
    fy = -1.04 * math.sqrt(max(1 - (ex / 0.97) ** 2 - (ez / 0.955) ** 2, 0))
    E = Vector((s * 0.27, -1.07, -0.035))
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=EYE_R, location=E)
    eb = bpy.context.active_object; eb.name = f'Eye_{"L" if s < 0 else "R"}'
    for p in eb.data.polygons: p.use_smooth = True
    eb.data.materials.append(M_WHITE); parent(eb)
    # pupil
    d = Vector((0.05, -1.0, 0.07)).normalized()
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=0.07, location=E + d * (EYE_R - 0.004))
    pu = bpy.context.active_object; pu.name = f'Pupil_{"L" if s < 0 else "R"}'
    pu.scale = (1, 0.28, 1)
    pu.rotation_mode = 'QUATERNION'
    pu.rotation_quaternion = Vector((0, -1, 0)).rotation_difference(d)
    for p in pu.data.polygons: p.use_smooth = True
    pu.data.materials.append(M_PUPIL); parent(pu)
    # heavy upper lid: ellipsoid, cut by tilted plane, shell
    Lc = E.copy()
    bpy.ops.mesh.primitive_uv_sphere_add(segments=72, ring_count=36, radius=1.0, location=(0, 0, 0))
    lid = bpy.context.active_object; lid.name = f'Lid_{"L" if s < 0 else "R"}'
    bm = bmesh.new(); bm.from_mesh(lid.data)
    for vv in bm.verts:
        vv.co = Vector((vv.co.x * 0.1848, vv.co.y * 0.165, vv.co.z * 0.175))
    # cut plane in lid-local coords: through eye center height + small offset
    plane_co = Vector((0, 0, -0.004))
    nrm = Vector((0, -0.05, 1.0)).normalized()
    res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=plane_co, plane_no=nrm, clear_inner=True)
    bm.to_mesh(lid.data); bm.free()
    lid.location = Lc
    # keep UVs scaled for grain
    uv_scale(lid, 3, 1.5)
    for p in lid.data.polygons: p.use_smooth = True
    sol = lid.modifiers.new('Solid', 'SOLIDIFY'); sol.thickness = 0.022; sol.offset = -1; sol.use_rim = True
    sub = lid.modifiers.new('Sub', 'SUBSURF'); sub.levels = 1; sub.render_levels = 1
    lid.data.materials.append(M_SKIN); parent(lid)

# ---------------------------------------------------------- ears
EAR_R = 0.335
ear_pts = [(0, EAR_R), (EAR_R * 0.5, EAR_R * 0.87), (EAR_R * 0.87, EAR_R * 0.5), (EAR_R, 0),
           (EAR_R * 0.87, -EAR_R * 0.5), (EAR_R * 0.5, -EAR_R * 0.87), (0, -EAR_R)]
eprof = np.array([(EAR_R * math.sin(a), EAR_R * math.cos(a)) for a in np.linspace(0, math.pi, 64)])
for s in (-1, 1):
    ev, ef, euv = revolve(eprof, 96, 1.0, 0.56, col_tiles=(2 * math.pi * EAR_R * 0.8) / 0.062 / TILE_COLS, row_len=0.056 * TILE_ROWS)
    ear = mesh_obj(f'Ear_{"L" if s < 0 else "R"}', ev, ef, euv)
    merge_and_smooth(ear)
    ear.location = (s * 0.615, 0.03, 0.735)
    ear.rotation_euler = (math.radians(-8), math.radians(s * 38), math.radians(-s * 8))
    ear.data.materials.append(M_KNIT); parent(ear)

for o in bpy.data.objects:
    if o.data is not None: o.data.name = o.name
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=OUTBLEND)
print('built')
