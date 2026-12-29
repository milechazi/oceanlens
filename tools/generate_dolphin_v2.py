import bpy
import math
import os
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
OUT_DIR = os.path.join(ROOT, 'assets', 'model-assets', 'species', '3', 'v2')
os.makedirs(OUT_DIR, exist_ok=True)
BLEND_PATH = os.path.join(OUT_DIR, 'chinese-white-dolphin-v2.blend')
GLB_PATH = os.path.join(OUT_DIR, 'model.glb')
PNG_PATH = os.path.join(OUT_DIR, 'preview.png')

# Clean scene
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials, bpy.data.cameras, bpy.data.lights):
    pass

# Materials

def make_mat(name, color, roughness=0.38, metallic=0.0, subsurface=0.0):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1.0)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get('Principled BSDF') or mat.node_tree.nodes.get('Principled BSDF.001')
    if bsdf is None:
        bsdf = mat.node_tree.nodes.new('ShaderNodeBsdfPrincipled')
        output = mat.node_tree.nodes.get('Material Output') or mat.node_tree.nodes.new('ShaderNodeOutputMaterial')
        mat.node_tree.links.new(bsdf.outputs['BSDF'], output.inputs['Surface'])
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Roughness'].default_value = roughness
    bsdf.inputs['Metallic'].default_value = metallic
    if 'Subsurface Weight' in bsdf.inputs:
        bsdf.inputs['Subsurface Weight'].default_value = subsurface
    elif 'Subsurface' in bsdf.inputs:
        bsdf.inputs['Subsurface'].default_value = subsurface
    return mat

skin = make_mat('White_Pink_Dolphin_Skin', (0.88, 0.65, 0.68), 0.32, 0.0, 0.12)
belly = make_mat('Warm_Pale_Belly', (1.0, 0.82, 0.85), 0.36, 0.0, 0.15)
fin_mat = make_mat('Translucent_Pink_Fins', (0.78, 0.50, 0.55), 0.3, 0.0, 0.08)
eye_mat = make_mat('Deep_Black_Eyes', (0.008, 0.012, 0.016), 0.16, 0.15, 0.0)
water_mat = make_mat('Soft_Aqua_Backdrop', (0.035, 0.14, 0.18), 0.28, 0.0, 0.0)

# A single connected longitudinal surface for tail, body, head and rostrum.
# x runs from tail root to rounded snout, y is lateral, z is vertical.
rings = [
    (-3.45, 0.13, 0.18, 0.06), (-3.18, 0.30, 0.30, 0.02), (-2.82, 0.54, 0.48, 0.02),
    (-2.42, 0.88, 0.68, 0.03), (-1.90, 1.18, 0.86, 0.07), (-1.25, 1.43, 1.00, 0.12),
    (-0.45, 1.58, 1.12, 0.18), (0.35, 1.54, 1.14, 0.24), (1.05, 1.40, 1.06, 0.31),
    (1.60, 1.23, 0.96, 0.36), (2.02, 1.05, 0.84, 0.39), (2.35, 0.82, 0.66, 0.38),
    (2.68, 0.58, 0.46, 0.34), (2.98, 0.42, 0.34, 0.29), (3.28, 0.28, 0.25, 0.24),
    (3.48, 0.10, 0.12, 0.20)
]
SEG = 48
verts = []
for x, ry, rz, cz in rings:
    for j in range(SEG):
        a = 2 * math.pi * j / SEG
        # fuller forehead and softly flattened belly
        y = ry * math.cos(a)
        z = cz + rz * math.sin(a) * (0.92 if math.sin(a) < 0 else 1.0)
        verts.append((x, y, z))
faces = []
for i in range(len(rings) - 1):
    for j in range(SEG):
        nj = (j + 1) % SEG
        faces.append((i * SEG + j, i * SEG + nj, (i + 1) * SEG + nj, (i + 1) * SEG + j))
# end caps
verts.append((rings[0][0], 0, rings[0][3]))
tail_c = len(verts) - 1
verts.append((rings[-1][0], 0, rings[-1][3]))
snout_c = len(verts) - 1
for j in range(SEG):
    nj = (j + 1) % SEG
    faces.append((tail_c, nj, j))
    base = (len(rings) - 1) * SEG
    faces.append((snout_c, base + j, base + nj))
mesh = bpy.data.meshes.new('Connected_Dolphin_Body_Head_Rostrum')
mesh.from_pydata(verts, [], faces)
mesh.update()
body = bpy.data.objects.new('Dolphin_Body_Head_Rostrum_Continuous', mesh)
bpy.context.collection.objects.link(body)
body.data.materials.append(skin)
for poly in mesh.polygons:
    poly.use_smooth = True
bev = body.modifiers.new('Continuous_Surface_Soften', 'BEVEL')
bev.width = 0.055
bev.segments = 2
sub = body.modifiers.new('Body_Subdivision', 'SUBSURF')
sub.levels = 1
sub.render_levels = 1

# Helpers
def uv(name, loc, scale, mat, segments=32, rings_n=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings_n, location=loc)
    obj = bpy.context.object
    obj.name = name
    obj.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.data.materials.append(mat)
    for p in obj.data.polygons: p.use_smooth = True
    return obj

def fin_mesh(name, points, thickness, mat):
    # rounded, tapered solid fin from a polygon outline in x/y/z space
    n = len(points)
    vs = [(x, y, z + thickness/2) for x,y,z in points] + [(x, y, z - thickness/2) for x,y,z in points]
    fs = [tuple(range(n)), tuple(range(2*n-1, n-1, -1))]
    for i in range(n):
        j = (i + 1) % n
        fs.append((i, j, n+j, n+i))
    me = bpy.data.meshes.new(name + '_Mesh')
    me.from_pydata(vs, [], fs); me.update()
    ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
    ob.data.materials.append(mat)
    for p in me.polygons: p.use_smooth = True
    bevel = ob.modifiers.new('Rounded_Edges', 'BEVEL'); bevel.width = thickness * 0.72; bevel.segments = 4
    return ob

# Curved dorsal fin, with a broad rounded leading edge.
fin_mesh('Dorsal_Fin_Arched', [(-0.95, 0.02, 1.04), (-0.55, 0.02, 1.72), (-0.18, 0.02, 2.02), (0.10, 0.02, 1.95), (0.00, 0.02, 1.35), (-0.38, 0.02, 1.06)], 0.16, fin_mat)
# Rounded pectoral fins, gently swept backwards.
left_fin = uv('Pectoral_Fin_Left_Rounded', (0.62, -1.30, -0.10), (0.88, 0.20, 0.25), fin_mat)
left_fin.rotation_euler = (math.radians(-18), math.radians(14), math.radians(-18))
right_fin = uv('Pectoral_Fin_Right_Rounded', (0.62, 1.30, -0.10), (0.88, 0.20, 0.25), fin_mat)
right_fin.rotation_euler = (math.radians(-18), math.radians(-14), math.radians(18))
# Horizontal tail flukes.
left_fluke = uv('Tail_Fluke_Left_Horizontal', (-3.38, -0.45, 0.03), (0.42, 1.38, 0.12), fin_mat)
left_fluke.rotation_euler[0] = math.radians(-8)
right_fluke = uv('Tail_Fluke_Right_Horizontal', (-3.38, 0.45, 0.03), (0.42, 1.38, 0.12), fin_mat)
right_fluke.rotation_euler[0] = math.radians(8)
# Small eye placement on visible side and a subtle far eye.
eye = uv('Eye_Left', (2.10, -1.04, 0.62), (0.13, 0.075, 0.13), eye_mat, 24, 16)
eye_far = uv('Eye_Right', (2.10, 1.04, 0.62), (0.13, 0.075, 0.13), eye_mat, 24, 16)
# Soft pink cheek patches help the pale pink coloration read in a small preview.
cheek = uv('Pink_Cheek_Left', (1.72, -0.91, 0.28), (0.32, 0.035, 0.18), belly, 24, 16)
cheek_far = uv('Pink_Cheek_Right', (1.72, 0.91, 0.28), (0.32, 0.035, 0.18), belly, 24, 16)

# Underwater presentation stage
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, -1.35))
plane = bpy.context.object
plane.name = 'Preview_Water_Plane'
plane.data.materials.append(water_mat)

# Camera and lighting
def look_at(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()

bpy.ops.object.camera_add(location=(7.8, -13.8, 2.8))
cam = bpy.context.object
cam.name = 'Preview_Camera'
look_at(cam, (0.15, 0, 0.22))
bpy.context.scene.camera = cam
cam.data.lens = 54

bpy.ops.object.light_add(type='AREA', location=(1.0, -4.2, 7.2))
key = bpy.context.object; key.name = 'Key_Light'; key.data.energy = 1050; key.data.shape = 'DISK'; key.data.size = 5.5
look_at(key, (0, 0, 0))
bpy.ops.object.light_add(type='AREA', location=(-3.8, 4.2, 2.8))
fill = bpy.context.object; fill.name = 'Fill_Light'; fill.data.energy = 700; fill.data.size = 4.0
look_at(fill, (-0.4, 0, 0.2))
bpy.ops.object.light_add(type='AREA', location=(4.4, 0, 1.6))
rim = bpy.context.object; rim.name = 'Rim_Light'; rim.data.energy = 900; rim.data.size = 3.0
look_at(rim, (1, 0, 0.4))

scene = bpy.context.scene
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_shadows = True
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = 'BOTH'
scene.render.resolution_x = 1024
scene.render.resolution_y = 768
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = PNG_PATH
scene.render.film_transparent = False
scene.world.color = (0.015, 0.055, 0.075)
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.view_settings.exposure = -0.65

# Save source before export.
bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
# Export only the model and its fins/eyes, excluding camera, lights, and stage.
bpy.ops.object.select_all(action='DESELECT')
for ob in bpy.context.scene.objects:
    if ob.type == 'MESH' and ob.name != 'Preview_Water_Plane':
        ob.select_set(True)
bpy.context.view_layer.objects.active = body
bpy.ops.export_scene.gltf(filepath=GLB_PATH, export_format='GLB', use_selection=True, export_apply=True, export_image_format='AUTO')
# Render after export.
bpy.ops.render.render(write_still=True)
print('DOLPHIN_V2_OUTPUT', BLEND_PATH, GLB_PATH, PNG_PATH)
