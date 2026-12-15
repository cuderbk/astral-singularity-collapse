"""
Headless Blender 5.3.0 Asset Pipeline for Astral Singularity Collapse.

Generates:
  - blender/astral_singularity_assets.blend
  - public/assets/sanctuary.glb
  - public/assets/mage_astrolabe.glb
  - blender/preview_sanctuary.png
  - blender/preview_mage.png

Run:
  blender --background --python blender/build_assets.py
"""

from __future__ import annotations

import math
import os
import random
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Paths & Constants
# ---------------------------------------------------------------------------

SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent
BLEND_OUT = SCRIPT_DIR / "astral_singularity_assets.blend"
PUBLIC_ASSETS_DIR = REPO_ROOT / "public" / "assets"
SANCTUARY_GLB = PUBLIC_ASSETS_DIR / "sanctuary.glb"
MAGE_GLB = PUBLIC_ASSETS_DIR / "mage_astrolabe.glb"
PREVIEW_SANCTUARY_PNG = SCRIPT_DIR / "preview_sanctuary.png"
PREVIEW_MAGE_PNG = SCRIPT_DIR / "preview_mage.png"

TEX_SIZE = 1024


# ---------------------------------------------------------------------------
# Scene Reset & Unit Contract
# ---------------------------------------------------------------------------

def reset_scene() -> bpy.types.Scene:
    """Clear all existing data-blocks cleanly and enforce METRIC 1.0 contract."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for col in list(bpy.data.collections):
        bpy.data.collections.remove(col)
    for mesh in list(bpy.data.meshes):
        bpy.data.meshes.remove(mesh)
    for mat in list(bpy.data.materials):
        bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        bpy.data.images.remove(img)
    for ng in list(bpy.data.node_groups):
        bpy.data.node_groups.remove(ng)
    for cam in list(bpy.data.cameras):
        bpy.data.cameras.remove(cam)
    for lgt in list(bpy.data.lights):
        bpy.data.lights.remove(lgt)

    bpy.data.orphans_purge(do_recursive=True)

    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.unit_settings.length_unit = "METERS"
    return scene


# ---------------------------------------------------------------------------
# glTF Material Output Group (ORM Occlusion Invariant)
# ---------------------------------------------------------------------------

def ensure_gltf_material_output_group() -> bpy.types.NodeTree:
    """Create or retrieve the 'glTF Material Output' ShaderNodeTree with float 'Occlusion' input."""
    name = "glTF Material Output"
    existing = bpy.data.node_groups.get(name)
    if existing is not None:
        return existing

    node_tree = bpy.data.node_groups.new(name=name, type="ShaderNodeTree")
    node_tree.interface.new_socket(
        name="Occlusion",
        in_out="INPUT",
        socket_type="NodeSocketFloat",
    )
    # Add a Group Input node inside the tree so Blender recognizes the interface cleanly
    group_in = node_tree.nodes.new("NodeGroupInput")
    group_in.location = (0, 0)
    return node_tree


# ---------------------------------------------------------------------------
# Procedural 1024x1024 NumPy Texture Synthesis
# ---------------------------------------------------------------------------

def _value_noise_2d(h: int, w: int, grid: int, seed: int) -> np.ndarray:
    """Tileable 2D smooth value noise in [0, 1]."""
    rng = np.random.default_rng(seed)
    coarse = rng.random((grid, grid), dtype=np.float32)

    y = np.linspace(0.0, grid, h, endpoint=False, dtype=np.float32)
    x = np.linspace(0.0, grid, w, endpoint=False, dtype=np.float32)
    yi = np.floor(y).astype(np.int32)
    xi = np.floor(x).astype(np.int32)
    yf = y - yi
    xf = x - xi

    # Smoothstep
    sy = yf * yf * (3.0 - 2.0 * yf)
    sx = xf * xf * (3.0 - 2.0 * xf)

    y0 = yi % grid
    y1 = (yi + 1) % grid
    x0 = xi % grid
    x1 = (xi + 1) % grid

    c00 = coarse[y0[:, None], x0[None, :]]
    c10 = coarse[y0[:, None], x1[None, :]]
    c01 = coarse[y1[:, None], x0[None, :]]
    c11 = coarse[y1[:, None], x1[None, :]]

    top = c00 * (1.0 - sx[None, :]) + c10 * sx[None, :]
    bot = c01 * (1.0 - sx[None, :]) + c11 * sx[None, :]
    return top * (1.0 - sy[:, None]) + bot * sy[:, None]


def _fbm_2d(size: int, octaves: list[tuple[int, float]], seed: int) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float32)
    weight_sum = 0.0
    for idx, (grid, weight) in enumerate(octaves):
        acc += weight * _value_noise_2d(size, size, grid, seed + idx * 31)
        weight_sum += weight
    return acc / max(weight_sum, 1e-6)


def _voronoi_cracks(size: int, cells: int, seed: int) -> np.ndarray:
    """Tileable Voronoi edge distance field (small values along crisp fracture lines)."""
    rng = np.random.default_rng(seed)
    pts_y = rng.random((cells, cells), dtype=np.float32)
    pts_x = rng.random((cells, cells), dtype=np.float32)

    yy, xx = np.mgrid[0:size, 0:size].astype(np.float32)
    gy = (yy / size) * cells
    gx = (xx / size) * cells
    cy = np.floor(gy).astype(np.int32)
    cx = np.floor(gx).astype(np.int32)

    d1 = np.full((size, size), 1e9, dtype=np.float32)
    d2 = np.full((size, size), 1e9, dtype=np.float32)

    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            ny = (cy + dy) % cells
            nx = (cx + dx) % cells
            py = (cy + dy) + pts_y[ny, nx]
            px = (cx + dx) + pts_x[ny, nx]
            dist = np.sqrt((gy - py) ** 2 + (gx - px) ** 2)
            closer = dist < d1
            d2 = np.where(closer, d1, np.minimum(d2, dist))
            d1 = np.where(closer, dist, d1)

    return np.clip(d2 - d1, 0.0, 1.0)


def _height_to_normal(height: np.ndarray, strength: float = 2.5) -> np.ndarray:
    """Convert scalar heightmap [0, 1] into tangent-space RGB normal map [0, 1]."""
    gx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    gy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nz = np.ones_like(height)
    nx = -gx
    ny = -gy
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    nx *= inv_len
    ny *= inv_len
    nz *= inv_len
    out = np.empty((*height.shape, 4), dtype=np.float32)
    out[..., 0] = nx * 0.5 + 0.5
    out[..., 1] = ny * 0.5 + 0.5
    out[..., 2] = nz * 0.5 + 0.5
    out[..., 3] = 1.0
    return out


def _make_packed_image(name: str, rgba: np.ndarray, colorspace: str = "sRGB") -> bpy.types.Image:
    """Create a Blender Image data-block from float32 RGBA array [0, 1] and pack it.

    Blender 5.3 quirk: do NOT call img.update() before img.pack() on a newly
    generated image, as img.update() regenerates the blank buffer and wipes
    pixels written via foreach_set(). Set colorspace_settings after pack().
    """
    h, w, c = rgba.shape
    assert c == 4
    img = bpy.data.images.new(name=name, width=w, height=h, alpha=True, float_buffer=False)
    img.file_format = "PNG"
    clamped = np.clip(rgba, 0.0, 1.0).astype(np.float32)
    img.pixels.foreach_set(clamped.ravel())
    img.pack()
    img.colorspace_settings.name = colorspace
    if img.packed_file is None:
        raise RuntimeError(f"Failed to pack procedural image {name}")
    return img


def synthesize_textures() -> dict[str, bpy.types.Image]:
    """Synthesize 1024x1024 packed procedural textures for Obsidian, Celestial Gold, Void Mantle, and Core Eye."""
    s = TEX_SIZE
    textures: dict[str, bpy.types.Image] = {}

    # 1. OBSIDIAN (Dark obsidian #0d1017, metallic micro-flecks, roughness 0.25-0.55, selective golden fracture inlays)
    fbm_obs = _fbm_2d(s, [(8, 0.45), (16, 0.30), (32, 0.15), (64, 0.10)], seed=101)
    vein_region = _fbm_2d(s, [(3, 0.60), (6, 0.40)], seed=199)
    micro_obs = _value_noise_2d(s, s, 256, seed=107)
    cracks = _voronoi_cracks(s, cells=5, seed=202)
    raw_crack = np.clip(1.0 - (cracks / 0.036), 0.0, 1.0) ** 2.1
    # Modulate fractures so veins cluster organically rather than uniformly tiling
    region_mask = np.clip((vein_region - 0.36) * 3.0, 0.0, 1.0)
    crack_mask = raw_crack * region_mask
    # Crisp sparse geometric arcane channel lines
    yy, xx = np.mgrid[0:s, 0:s].astype(np.float32) / s
    diag_lines = np.abs(((xx + yy) * 2.0) % 1.0 - 0.5)
    geo_inlay = np.clip(1.0 - (diag_lines / 0.009), 0.0, 1.0) ** 2.8 * 0.45
    inlay_mask = np.clip(np.maximum(crack_mask, geo_inlay), 0.0, 1.0)
    fleck_mask = (micro_obs > 0.955).astype(np.float32)

    # Obsidian BaseColor (#0d1017 base with golden fracture inlays)
    obs_base = np.zeros((s, s, 4), dtype=np.float32)
    obs_base[..., 0] = 0.052 + fbm_obs * 0.038 + fleck_mask * 0.30
    obs_base[..., 1] = 0.064 + fbm_obs * 0.042 + fleck_mask * 0.26
    obs_base[..., 2] = 0.092 + fbm_obs * 0.055 + fleck_mask * 0.18
    # Golden fracture inlay color (#ffbe55 -> 1.0, 0.745, 0.333)
    obs_base[..., 0] = obs_base[..., 0] * (1.0 - inlay_mask) + 1.00 * inlay_mask
    obs_base[..., 1] = obs_base[..., 1] * (1.0 - inlay_mask) + 0.76 * inlay_mask
    obs_base[..., 2] = obs_base[..., 2] * (1.0 - inlay_mask) + 0.34 * inlay_mask
    obs_base[..., 3] = 1.0
    textures["obsidian_base"] = _make_packed_image("Tex_Obsidian_BaseColor", obs_base, "sRGB")

    # Obsidian ORM (R=AO, G=Roughness 0.25-0.55, B=Metallic)
    obs_orm = np.zeros((s, s, 4), dtype=np.float32)
    obs_ao = 0.84 + 0.16 * fbm_obs - 0.35 * inlay_mask
    obs_rough = (0.28 + 0.24 * (1.0 - fbm_obs) + 0.04 * micro_obs) * (1.0 - inlay_mask) + 0.20 * inlay_mask
    obs_metal = np.clip(0.12 + 0.72 * fleck_mask + 0.85 * inlay_mask, 0.0, 0.95)
    obs_orm[..., 0] = np.clip(obs_ao, 0.35, 1.0)
    obs_orm[..., 1] = np.clip(obs_rough, 0.20, 0.55)
    obs_orm[..., 2] = obs_metal
    obs_orm[..., 3] = 1.0
    textures["obsidian_orm"] = _make_packed_image("Tex_Obsidian_ORM", obs_orm, "Non-Color")

    # Obsidian Normal
    obs_height = fbm_obs * 0.45 + micro_obs * 0.12 - inlay_mask * 0.65
    textures["obsidian_normal"] = _make_packed_image(
        "Tex_Obsidian_Normal", _height_to_normal(obs_height, strength=4.0), "Non-Color"
    )

    # Obsidian Emissive (glowing golden fracture veins)
    obs_emissive = np.zeros((s, s, 4), dtype=np.float32)
    vein_glow = np.clip((inlay_mask - 0.18) / 0.82, 0.0, 1.0) ** 1.35
    obs_emissive[..., 0] = vein_glow * 1.00
    obs_emissive[..., 1] = vein_glow * 0.74
    obs_emissive[..., 2] = vein_glow * 0.30
    obs_emissive[..., 3] = 1.0
    textures["obsidian_emissive"] = _make_packed_image("Tex_Obsidian_Emissive", obs_emissive, "sRGB")

    # 2. CELESTIAL GOLD (#ffbe55 - #fff0b3, metallic 0.85-0.95, brushed & engraved ticks)
    brushed = _value_noise_2d(s, s, 128, seed=303) * 0.5 + _value_noise_2d(s, s, 32, seed=307) * 0.5
    # Directional stretch along X for brushed gold
    brushed_dir = np.mean(
        np.stack([np.roll(brushed, shift, axis=1) for shift in (-4, -2, 0, 2, 4)], axis=0),
        axis=0,
    )
    tick_freq = np.abs(((xx * 32.0) % 1.0) - 0.5)
    tick_band = ((yy > 0.12) & (yy < 0.28)) | ((yy > 0.72) & (yy < 0.88))
    ticks = np.where(tick_band, np.clip(1.0 - (tick_freq / 0.08), 0.0, 1.0), 0.0)
    center_groove = np.clip(1.0 - np.abs(yy - 0.5) / 0.025, 0.0, 1.0)
    engraving = np.maximum(ticks, center_groove)

    gold_base = np.zeros((s, s, 4), dtype=np.float32)
    gold_base[..., 0] = 0.96 + 0.04 * brushed_dir - 0.25 * engraving
    gold_base[..., 1] = 0.74 + 0.16 * brushed_dir - 0.22 * engraving
    gold_base[..., 2] = 0.34 + 0.28 * brushed_dir - 0.14 * engraving
    gold_base[..., 3] = 1.0
    textures["gold_base"] = _make_packed_image("Tex_CelestialGold_BaseColor", gold_base, "sRGB")

    gold_orm = np.zeros((s, s, 4), dtype=np.float32)
    gold_orm[..., 0] = np.clip(1.0 - 0.45 * engraving, 0.45, 1.0)
    gold_orm[..., 1] = np.clip(0.18 + 0.14 * brushed_dir + 0.15 * engraving, 0.14, 0.45)
    gold_orm[..., 2] = np.clip(0.93 - 0.08 * engraving, 0.85, 0.95)
    gold_orm[..., 3] = 1.0
    textures["gold_orm"] = _make_packed_image("Tex_CelestialGold_ORM", gold_orm, "Non-Color")

    gold_height = brushed_dir * 0.22 - engraving * 0.75
    textures["gold_normal"] = _make_packed_image(
        "Tex_CelestialGold_Normal", _height_to_normal(gold_height, strength=3.2), "Non-Color"
    )

    gold_emissive = np.zeros((s, s, 4), dtype=np.float32)
    filigree = center_groove * 0.85 + ticks * 0.25
    gold_emissive[..., 0] = filigree * 1.00
    gold_emissive[..., 1] = filigree * 0.82
    gold_emissive[..., 2] = filigree * 0.42
    gold_emissive[..., 3] = 1.0
    textures["gold_emissive"] = _make_packed_image("Tex_CelestialGold_Emissive", gold_emissive, "sRGB")

    # 3. VOID MANTLE (Deep dark-void cloak with Journey-style geometric gold border trim)
    fbm_void = _fbm_2d(s, [(12, 0.5), (32, 0.3), (96, 0.2)], seed=409)
    # Trim near bottom/top V bands
    trim_band = ((yy > 0.05) & (yy < 0.11)) | ((yy > 0.89) & (yy < 0.94))
    chevron = np.abs(((xx * 16.0) % 1.0) - 0.5) * 2.0
    trim_pattern = np.where(trim_band, np.clip(1.0 - np.abs(chevron - 0.5) * 2.8, 0.0, 1.0), 0.0)
    trim_line = (
        np.clip(1.0 - np.abs(yy - 0.045) / 0.008, 0.0, 1.0)
        + np.clip(1.0 - np.abs(yy - 0.115) / 0.008, 0.0, 1.0)
    )
    trim_mask = np.clip(np.maximum(trim_pattern, trim_line), 0.0, 1.0)

    void_base = np.zeros((s, s, 4), dtype=np.float32)
    void_base[..., 0] = (0.032 + 0.020 * fbm_void) * (1.0 - trim_mask) + 0.98 * trim_mask
    void_base[..., 1] = (0.038 + 0.024 * fbm_void) * (1.0 - trim_mask) + 0.76 * trim_mask
    void_base[..., 2] = (0.062 + 0.032 * fbm_void) * (1.0 - trim_mask) + 0.34 * trim_mask
    void_base[..., 3] = 1.0
    textures["void_base"] = _make_packed_image("Tex_VoidMantle_BaseColor", void_base, "sRGB")

    void_orm = np.zeros((s, s, 4), dtype=np.float32)
    void_orm[..., 0] = np.clip(0.80 + 0.20 * fbm_void, 0.65, 1.0)
    void_orm[..., 1] = np.clip((0.46 + 0.18 * fbm_void) * (1.0 - trim_mask) + 0.22 * trim_mask, 0.20, 0.68)
    void_orm[..., 2] = np.clip(0.06 * (1.0 - trim_mask) + 0.90 * trim_mask, 0.0, 0.95)
    void_orm[..., 3] = 1.0
    textures["void_orm"] = _make_packed_image("Tex_VoidMantle_ORM", void_orm, "Non-Color")

    # 4. CORE EYE EMISSIVE (Radiant celestial gold-white rune core)
    dist_c = np.sqrt((xx - 0.5) ** 2 + (yy - 0.5) ** 2) * 2.0
    core_radial = np.clip(1.0 - dist_c * 0.75, 0.25, 1.0)
    eye_emissive = np.zeros((s, s, 4), dtype=np.float32)
    eye_emissive[..., 0] = 1.0
    eye_emissive[..., 1] = 0.85 + 0.14 * core_radial
    eye_emissive[..., 2] = 0.52 + 0.42 * (core_radial ** 2)
    eye_emissive[..., 3] = 1.0
    textures["eye_emissive"] = _make_packed_image("Tex_CoreEye_Emissive", eye_emissive, "sRGB")

    return textures


# ---------------------------------------------------------------------------
# PBR Material Construction with Packed ORM & glTF Material Output
# ---------------------------------------------------------------------------

def build_pbr_material(
    name: str,
    gltf_out_group: bpy.types.NodeTree,
    base_img: bpy.types.Image | None = None,
    orm_img: bpy.types.Image | None = None,
    normal_img: bpy.types.Image | None = None,
    emissive_img: bpy.types.Image | None = None,
    base_color: tuple[float, float, float, float] = (0.05, 0.06, 0.09, 1.0),
    roughness: float = 0.4,
    metallic: float = 0.0,
    normal_strength: float = 1.0,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    nodes.clear()

    out = nodes.new("ShaderNodeOutputMaterial")
    out.location = (500, 0)

    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (120, 0)
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Emission Strength"].default_value = emission_strength
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    if base_img is not None:
        tex_base = nodes.new("ShaderNodeTexImage")
        tex_base.image = base_img
        tex_base.location = (-480, 320)
        links.new(tex_base.outputs["Color"], bsdf.inputs["Base Color"])

    if orm_img is not None:
        tex_orm = nodes.new("ShaderNodeTexImage")
        tex_orm.image = orm_img
        tex_orm.location = (-480, 20)

        sep = nodes.new("ShaderNodeSeparateColor")
        sep.location = (-180, 20)
        links.new(tex_orm.outputs["Color"], sep.inputs["Color"])

        # G -> Roughness, B -> Metallic
        links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

        # R -> glTF Material Output (Occlusion)
        gltf_group = nodes.new("ShaderNodeGroup")
        gltf_group.node_tree = gltf_out_group
        gltf_group.location = (120, -340)
        links.new(sep.outputs["Red"], gltf_group.inputs["Occlusion"])

    if normal_img is not None:
        tex_nrm = nodes.new("ShaderNodeTexImage")
        tex_nrm.image = normal_img
        tex_nrm.location = (-480, -280)

        nrm_map = nodes.new("ShaderNodeNormalMap")
        nrm_map.inputs["Strength"].default_value = normal_strength
        nrm_map.location = (-180, -280)
        links.new(tex_nrm.outputs["Color"], nrm_map.inputs["Color"])
        links.new(nrm_map.outputs["Normal"], bsdf.inputs["Normal"])

    if emissive_img is not None:
        tex_em = nodes.new("ShaderNodeTexImage")
        tex_em.image = emissive_img
        tex_em.location = (-480, -560)
        links.new(tex_em.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = max(emission_strength, 1.0)

    return mat


def create_materials(textures: dict[str, bpy.types.Image]) -> dict[str, bpy.types.Material]:
    gltf_out = ensure_gltf_material_output_group()
    return {
        "obsidian": build_pbr_material(
            name="Mat_Obsidian",
            gltf_out_group=gltf_out,
            base_img=textures["obsidian_base"],
            orm_img=textures["obsidian_orm"],
            normal_img=textures["obsidian_normal"],
            emissive_img=textures["obsidian_emissive"],
            normal_strength=1.15,
            emission_strength=2.2,
        ),
        "gold": build_pbr_material(
            name="Mat_CelestialGold",
            gltf_out_group=gltf_out,
            base_img=textures["gold_base"],
            orm_img=textures["gold_orm"],
            normal_img=textures["gold_normal"],
            emissive_img=textures["gold_emissive"],
            normal_strength=0.85,
            emission_strength=1.4,
        ),
        "void": build_pbr_material(
            name="Mat_VoidMantle",
            gltf_out_group=gltf_out,
            base_img=textures["void_base"],
            orm_img=textures["void_orm"],
            normal_img=textures["obsidian_normal"],
            normal_strength=0.45,
            emission_strength=0.0,
        ),
        "eye": build_pbr_material(
            name="Mat_CoreEye",
            gltf_out_group=gltf_out,
            emissive_img=textures["eye_emissive"],
            base_color=(1.0, 0.94, 0.70, 1.0),
            roughness=0.12,
            metallic=0.2,
            emission_strength=6.5,
        ),
    }


# ---------------------------------------------------------------------------
# Deterministic BMesh UV & Object Helpers
# ---------------------------------------------------------------------------

def assign_box_uvs(bm: bmesh.types.BMesh, scale: float = 0.35) -> None:
    """Assign deterministic triplanar/box-projected UVs to all loops in bm."""
    uv_layer = bm.loops.layers.uv.verify()
    bm.faces.ensure_lookup_table()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay and ax >= az:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def assign_cylindrical_uvs(bm: bmesh.types.BMesh, z_min: float, z_max: float, u_repeat: float = 1.0) -> None:
    """Assign deterministic cylindrical UVs (ideal for cloak mantle and rings)."""
    uv_layer = bm.loops.layers.uv.verify()
    z_span = max(z_max - z_min, 1e-4)
    for face in bm.faces:
        for loop in face.loops:
            co = loop.vert.co
            angle = math.atan2(co.y, co.x)
            u = ((angle / (2.0 * math.pi)) + 0.5) * u_repeat
            v = (co.z - z_min) / z_span
            loop[uv_layer].uv = (u, v)


def finalize_mesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    materials: list[bpy.types.Material],
    collection: bpy.types.Collection,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """Convert bmesh to mesh object with clean normals, scale (1,1,1), and assigned materials."""
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name=f"{name}_Mesh")
    bm.to_mesh(mesh)
    mesh.update()

    # Keep sharp stylized facets crisp (flat shading on faceted hard-surface geometry)
    for poly in mesh.polygons:
        poly.use_smooth = False

    obj = bpy.data.objects.new(name=name, object_data=mesh)
    obj.location = location
    obj.rotation_euler = Euler(rotation, "XYZ")
    obj.scale = (1.0, 1.0, 1.0)
    for mat in materials:
        obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def add_beveled_prism(
    bm: bmesh.types.BMesh,
    sides: int,
    r_bottom: float,
    r_top: float,
    z_bottom: float,
    z_top: float,
    rot_offset: float = 0.0,
    bevel_width: float = 0.03,
    mat_index: int = 0,
    center_xy: tuple[float, float] = (0.0, 0.0),
) -> list[bmesh.types.BMFace]:
    """Add a beveled N-sided tapered prism to bm and tag its faces with mat_index."""
    cx, cy = center_xy
    bot_verts = []
    top_verts = []
    for i in range(sides):
        ang = rot_offset + (2.0 * math.pi * i) / sides
        ca, sa = math.cos(ang), math.sin(ang)
        bot_verts.append(bm.verts.new((cx + ca * r_bottom, cy + sa * r_bottom, z_bottom)))
        top_verts.append(bm.verts.new((cx + ca * r_top, cy + sa * r_top, z_top)))

    new_faces = []
    new_faces.append(bm.faces.new(list(reversed(bot_verts))))
    new_faces.append(bm.faces.new(top_verts))
    for i in range(sides):
        j = (i + 1) % sides
        new_faces.append(bm.faces.new([bot_verts[i], bot_verts[j], top_verts[j], top_verts[i]]))

    for f in new_faces:
        f.material_index = mat_index

    if bevel_width > 0.0:
        edges = list({e for f in new_faces for e in f.edges})
        res = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_width,
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        for f in res.get("faces", []):
            f.material_index = mat_index
            new_faces.append(f)

    return new_faces


def add_ring_band(
    bm: bmesh.types.BMesh,
    radius: float,
    radial_thickness: float,
    height: float,
    z_center: float,
    segments: int = 32,
    bevel_width: float = 0.015,
    mat_index: int = 1,
) -> None:
    """Add a closed rectangular/beveled ring band around Z axis."""
    r_in = radius - radial_thickness * 0.5
    r_out = radius + radial_thickness * 0.5
    z0 = z_center - height * 0.5
    z1 = z_center + height * 0.5

    rings = []
    for i in range(segments):
        ang = (2.0 * math.pi * i) / segments
        ca, sa = math.cos(ang), math.sin(ang)
        v_in_b = bm.verts.new((ca * r_in, sa * r_in, z0))
        v_out_b = bm.verts.new((ca * r_out, sa * r_out, z0))
        v_out_t = bm.verts.new((ca * r_out, sa * r_out, z1))
        v_in_t = bm.verts.new((ca * r_in, sa * r_in, z1))
        rings.append((v_in_b, v_out_b, v_out_t, v_in_t))

    created_faces = []
    for i in range(segments):
        j = (i + 1) % segments
        a0, a1, a2, a3 = rings[i]
        b0, b1, b2, b3 = rings[j]
        # 4 faces around cross-section
        created_faces.append(bm.faces.new([a0, b0, b1, a1]))  # bottom
        created_faces.append(bm.faces.new([a1, b1, b2, a2]))  # outer
        created_faces.append(bm.faces.new([a2, b2, b3, a3]))  # top
        created_faces.append(bm.faces.new([a3, b3, b0, a0]))  # inner

    for f in created_faces:
        f.material_index = mat_index

    if bevel_width > 0.0:
        edges = list({e for f in created_faces for e in f.edges})
        res = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_width,
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        for f in res.get("faces", []):
            f.material_index = mat_index


# ---------------------------------------------------------------------------
# Sanctuary Platform & 20 Monoliths
# ---------------------------------------------------------------------------

def build_sanctuary_platform(
    mats: dict[str, bpy.types.Material],
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Build stepped fractured 16-sided Sanctuary_Platform (radius 14m, top at Z=0) with golden inlays."""
    bm = bmesh.new()
    try:
        # Lower foundation plinth (extends below Z=0 for grounded silhouette)
        add_beveled_prism(
            bm,
            sides=16,
            r_bottom=14.6,
            r_top=14.2,
            z_bottom=-1.60,
            z_top=-0.55,
            rot_offset=math.pi / 16.0,
            bevel_width=0.12,
            mat_index=0,
        )
        # Main outer sanctuary deck (radius 14.0m, top at Z = -0.18m)
        add_beveled_prism(
            bm,
            sides=16,
            r_bottom=14.1,
            r_top=13.8,
            z_bottom=-0.58,
            z_top=-0.16,
            rot_offset=math.pi / 16.0,
            bevel_width=0.08,
            mat_index=0,
        )
        # Mid stepped terrace (radius 8.8m, top at Z = -0.07m)
        add_beveled_prism(
            bm,
            sides=16,
            r_bottom=9.1,
            r_top=8.6,
            z_bottom=-0.20,
            z_top=-0.06,
            rot_offset=math.pi / 16.0,
            bevel_width=0.05,
            mat_index=0,
        )
        # Inner ceremonial dais (radius 5.0m, top cleanly at Z = 0.0m)
        add_beveled_prism(
            bm,
            sides=8,
            r_bottom=5.35,
            r_top=5.0,
            z_bottom=-0.10,
            z_top=0.0,
            rot_offset=math.pi / 8.0,
            bevel_width=0.04,
            mat_index=0,
        )

        # Recessed/inlaid celestial gold rings on the sanctuary tiers
        add_ring_band(bm, radius=2.3, radial_thickness=0.14, height=0.018, z_center=0.002, segments=32, bevel_width=0.005, mat_index=1)
        add_ring_band(bm, radius=4.4, radial_thickness=0.18, height=0.020, z_center=0.002, segments=32, bevel_width=0.006, mat_index=1)
        add_ring_band(bm, radius=7.6, radial_thickness=0.22, height=0.022, z_center=-0.056, segments=32, bevel_width=0.006, mat_index=1)
        add_ring_band(bm, radius=11.4, radial_thickness=0.26, height=0.024, z_center=-0.156, segments=32, bevel_width=0.008, mat_index=1)
        add_ring_band(bm, radius=13.5, radial_thickness=0.20, height=0.030, z_center=-0.155, segments=16, bevel_width=0.008, mat_index=1)

        # 8 Radial golden inlay spokes connecting inner dais to outer rim
        for i in range(8):
            ang = (2.0 * math.pi * i) / 8.0
            mat_rot = Matrix.Rotation(ang, 4, "Z")
            # Inner spoke on Z=0 dais
            res1 = bmesh.ops.create_cube(bm, size=1.0)
            verts1 = res1["verts"]
            bmesh.ops.scale(bm, vec=(2.4, 0.12, 0.018), verts=verts1)
            bmesh.ops.translate(bm, vec=(3.3, 0.0, 0.002), verts=verts1)
            bmesh.ops.transform(bm, matrix=mat_rot, verts=verts1)
            for f in {f for v in verts1 for f in v.link_faces}:
                f.material_index = 1

            # Outer spoke on Z=-0.16 terrace
            res2 = bmesh.ops.create_cube(bm, size=1.0)
            verts2 = res2["verts"]
            bmesh.ops.scale(bm, vec=(4.4, 0.16, 0.022), verts=verts2)
            bmesh.ops.translate(bm, vec=(11.1, 0.0, -0.155), verts=verts2)
            bmesh.ops.transform(bm, matrix=mat_rot, verts=verts2)
            for f in {f for v in verts2 for f in v.link_faces}:
                f.material_index = 1

        # Outer perimeter fractured obsidian buttress stones (8 sculpted corner pylons)
        for i in range(8):
            ang = math.pi / 8.0 + (2.0 * math.pi * i) / 8.0
            px = math.cos(ang) * 13.7
            py = math.sin(ang) * 13.7
            add_beveled_prism(
                bm,
                sides=6,
                r_bottom=1.15,
                r_top=0.82,
                z_bottom=-1.45,
                z_top=0.22,
                rot_offset=ang,
                bevel_width=0.06,
                mat_index=0,
                center_xy=(px, py),
            )

        assign_box_uvs(bm, scale=0.18)
        return finalize_mesh_object(
            name="Sanctuary_Platform",
            bm=bm,
            materials=[mats["obsidian"], mats["gold"]],
            collection=collection,
            location=(0.0, 0.0, 0.0),
        )
    finally:
        bm.free()


def build_monoliths(
    mats: dict[str, bpy.types.Material],
    collection: bpy.types.Collection,
) -> list[bpy.types.Object]:
    """Build 20 distinct faceted obsidian monoliths (Monolith_00..Monolith_19) at radius 8-13m, heights 2.5-7.0m."""
    rng = random.Random(4201)
    monoliths: list[bpy.types.Object] = []

    # Distribute 20 monoliths around the sanctuary ring, leaving a dramatic sightline corridor around -Y (-90 deg)
    base_angles = []
    for i in range(20):
        # Spread across 310 degrees leaving a ~50-degree front framing aperture around -pi/2
        t = i / 19.0
        ang = -math.pi * 0.5 + math.radians(26.0) + t * math.radians(308.0)
        ang += rng.uniform(-0.045, 0.045)
        base_angles.append(ang)

    for idx, ang in enumerate(base_angles):
        # Alternate inner/outer ring radii between 8.3m and 12.8m
        ring_bias = 0.0 if idx % 2 == 0 else 1.0
        radius = 8.4 + ring_bias * 3.1 + rng.uniform(-0.35, 1.15)
        radius = max(8.1, min(13.0, radius))

        # Taller cathedral-like monoliths toward the back (+Y), shorter flanking pillars toward front
        back_factor = (math.sin(ang) + 1.0) * 0.5  # 0 at -Y, 1 at +Y
        height = 2.6 + back_factor * 3.6 + rng.uniform(-0.35, 0.85)
        height = max(2.5, min(7.0, height))

        sides = rng.choice([5, 6, 7])
        r_base = rng.uniform(0.58, 0.96)
        r_mid = r_base * rng.uniform(0.84, 1.02)
        r_top = r_base * rng.uniform(0.45, 0.72)
        slant_z = rng.uniform(0.35, 0.95)
        lean_x = rng.uniform(-0.14, 0.14)
        lean_y = rng.uniform(-0.14, 0.14)

        bm = bmesh.new()
        try:
            # Build 5-tier jagged obelisk column with origin at local Z=0 and a grounded
            # foundation skirt extending down to local Z=-0.22m so outer pillars seat
            # flush into the stepped Sanctuary_Platform terraces (Z=-0.06m and Z=-0.16m).
            z_levels = [-0.22, 0.0, height * 0.28, height * 0.68, height]
            r_levels = [r_base * 1.06, r_base, r_mid, r_mid * 0.86, r_top]
            ring_verts = []

            for lvl_i, (zl, rl) in enumerate(zip(z_levels, r_levels)):
                ring = []
                twist = max(0, lvl_i - 1) * rng.uniform(-0.08, 0.08)
                lean_t = max(0.0, zl / height)
                for s_i in range(sides):
                    a = twist + (2.0 * math.pi * s_i) / sides
                    jitter = 1.0 + rng.uniform(-0.12, 0.12)
                    vx = math.cos(a) * rl * jitter + lean_x * lean_t
                    vy = math.sin(a) * rl * jitter + lean_y * lean_t
                    vz = zl
                    # Slanted chisel-cut top
                    if lvl_i == len(z_levels) - 1:
                        vz = zl - slant_z * (0.5 + 0.5 * math.cos(a))
                    ring.append(bm.verts.new((vx, vy, vz)))
                ring_verts.append(ring)

            # Bottom cap, side faces, top cap
            f_bot = bm.faces.new(list(reversed(ring_verts[0])))
            f_bot.material_index = 0
            f_top = bm.faces.new(ring_verts[-1])
            f_top.material_index = 0
            for lvl_i in range(len(ring_verts) - 1):
                r0 = ring_verts[lvl_i]
                r1 = ring_verts[lvl_i + 1]
                for s_i in range(sides):
                    s_j = (s_i + 1) % sides
                    f = bm.faces.new([r0[s_i], r0[s_j], r1[s_j], r1[s_i]])
                    f.material_index = 0

            # Bevel all hard edges for crisp stylized light catch
            bmesh.ops.bevel(
                bm,
                geom=list(bm.edges),
                offset=0.045,
                segments=1,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )

            # Embedded celestial gold arcane collar band around upper third
            band_z = height * 0.64
            band_r = r_mid * 0.90
            add_ring_band(
                bm,
                radius=band_r,
                radial_thickness=0.14,
                height=0.14,
                z_center=band_z,
                segments=sides,
                bevel_width=0.015,
                mat_index=1,
            )

            # Optional secondary floating shard cap above taller monoliths
            if height > 4.6:
                add_beveled_prism(
                    bm,
                    sides=sides,
                    r_bottom=r_top * 0.68,
                    r_top=r_top * 0.18,
                    z_bottom=height + 0.12,
                    z_top=height + 0.68,
                    rot_offset=0.2,
                    bevel_width=0.03,
                    mat_index=0,
                    center_xy=(lean_x * 1.1, lean_y * 1.1),
                )

            assign_box_uvs(bm, scale=0.42)

            px = math.cos(ang) * radius
            py = math.sin(ang) * radius
            # Face inward toward the center of the sanctuary
            yaw = ang + math.pi * 0.5
            obj = finalize_mesh_object(
                name=f"Monolith_{idx:02d}",
                bm=bm,
                materials=[mats["obsidian"], mats["gold"]],
                collection=collection,
                location=(px, py, 0.0),
                rotation=(0.0, 0.0, yaw),
            )
            monoliths.append(obj)
        finally:
            bm.free()

    return monoliths


# ---------------------------------------------------------------------------
# Stylized Geometric Arcane Construct (Mage) & Astrolabe Rings
# ---------------------------------------------------------------------------

def build_mage_hierarchy(
    mats: dict[str, bpy.types.Material],
    collection: bpy.types.Collection,
) -> list[bpy.types.Object]:
    """
    Build Stylized Geometric Arcane Construct facing -Y in Blender (+Z in Three.js),
    standing at Z=0, total height ~2.02m.
    """
    created: list[bpy.types.Object] = []

    # 1. Mage_Root (Empty parent at origin, facing -Y)
    mage_root = bpy.data.objects.new(name="Mage_Root", object_data=None)
    mage_root.empty_display_type = "ARROWS"
    mage_root.empty_display_size = 0.5
    mage_root.location = (0.0, 0.0, 0.0)
    mage_root.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
    mage_root.scale = (1.0, 1.0, 1.0)
    collection.objects.link(mage_root)
    created.append(mage_root)

    # 2. Mage_Body: Sharp beveled monolith mantle robe (Z=0.0 to Z=1.48m)
    bm = bmesh.new()
    try:
        # 8-sided sculpted geometric cloak profile: flared base -> pinched waist -> angular shoulders
        profile = [
            (0.00, 0.46, 0.38),   # floor hem (slightly deeper front-to-back)
            (0.38, 0.38, 0.32),
            (0.82, 0.25, 0.22),   # narrow arcane waist
            (1.18, 0.32, 0.26),   # chest expansion
            (1.42, 0.36, 0.24),   # crisp shoulder mantle shelf
            (1.50, 0.18, 0.16),   # neck taper
        ]
        sides = 8
        rings = []
        for z, rx, ry in profile:
            ring = []
            for i in range(sides):
                ang = (math.pi / 8.0) + (2.0 * math.pi * i) / sides
                vx = math.cos(ang) * rx
                vy = math.sin(ang) * ry
                # Slight cape sweep backward (+Y) near hem
                if z < 0.5 and vy > 0:
                    vy += (0.5 - z) * 0.28
                ring.append(bm.verts.new((vx, vy, z)))
            rings.append(ring)

        bm.faces.new(list(reversed(rings[0]))).material_index = 0
        bm.faces.new(rings[-1]).material_index = 0
        for r_i in range(len(rings) - 1):
            r0, r1 = rings[r_i], rings[r_i + 1]
            for s_i in range(sides):
                s_j = (s_i + 1) % sides
                f = bm.faces.new([r0[s_i], r0[s_j], r1[s_j], r1[s_i]])
                f.material_index = 0

        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=0.018,
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

        # Front vertical golden sternum/tabard inlay plate facing -Y
        res_tab = bmesh.ops.create_cube(bm, size=1.0)
        v_tab = res_tab["verts"]
        bmesh.ops.scale(bm, vec=(0.11, 0.04, 1.12), verts=v_tab)
        bmesh.ops.translate(bm, vec=(0.0, -0.255, 0.78), verts=v_tab)
        # Taper front tabard slightly inward at waist
        for v in v_tab:
            if v.co.z < 0.35:
                v.co.y -= 0.11
            elif v.co.z > 1.2:
                v.co.x *= 1.35
        for f in {f for v in v_tab for f in v.link_faces}:
            f.material_index = 1

        # Golden waist sash ring
        add_ring_band(
            bm,
            radius=0.255,
            radial_thickness=0.04,
            height=0.055,
            z_center=0.84,
            segments=8,
            bevel_width=0.008,
            mat_index=1,
        )

        assign_cylindrical_uvs(bm, z_min=0.0, z_max=1.50, u_repeat=2.0)
        mage_body = finalize_mesh_object(
            name="Mage_Body",
            bm=bm,
            materials=[mats["void"], mats["gold"]],
            collection=collection,
            location=(0.0, 0.0, 0.0),
        )
        mage_body.parent = mage_root
        created.append(mage_body)
    finally:
        bm.free()

    # 3. Mage_Hood: Minimal dark-void faceted cowl with sculpted overhanging brow & swept peak facing -Y
    bm = bmesh.new()
    try:
        hood_rings = [
            # (z, rx, ry, y_offset)
            (0.00, 0.22, 0.22, 0.02),
            (0.14, 0.26, 0.27, -0.01),
            (0.32, 0.24, 0.28, -0.03),  # sharp overhanging cowl brow toward -Y
            (0.44, 0.16, 0.22, 0.06),
            (0.54, 0.04, 0.08, 0.19),   # dramatic swept-back Journey-style peak
        ]
        sides = 6
        rings = []
        for z, rx, ry, y_off in hood_rings:
            ring = []
            for i in range(sides):
                ang = (math.pi / 6.0) + (2.0 * math.pi * i) / sides
                vx = math.cos(ang) * rx
                vy = math.sin(ang) * ry + y_off
                # Carve deep dark-void face recess on front (-Y) at eye level
                if vy < -0.10 and 0.08 < z < 0.26:
                    vy += 0.11
                    vx *= 0.86
                ring.append(bm.verts.new((vx, vy, z)))
            rings.append(ring)

        bm.faces.new(list(reversed(rings[0]))).material_index = 0
        bm.faces.new(rings[-1]).material_index = 0
        for r_i in range(len(rings) - 1):
            r0, r1 = rings[r_i], rings[r_i + 1]
            for s_i in range(sides):
                s_j = (s_i + 1) % sides
                f = bm.faces.new([r0[s_i], r0[s_j], r1[s_j], r1[s_i]])
                f.material_index = 0

        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=0.014,
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

        # Golden crown/brow ridge framing the hood opening
        add_ring_band(
            bm,
            radius=0.245,
            radial_thickness=0.028,
            height=0.028,
            z_center=0.33,
            segments=6,
            bevel_width=0.005,
            mat_index=1,
        )

        assign_box_uvs(bm, scale=1.2)
        mage_hood = finalize_mesh_object(
            name="Mage_Hood",
            bm=bm,
            materials=[mats["void"], mats["gold"]],
            collection=collection,
            location=(0.0, 0.0, 1.50),
        )
        mage_hood.parent = mage_root
        created.append(mage_hood)
    finally:
        bm.free()

    # 4. Mage_CoreEye: Single glowing faceted diamond/octahedron rune eye facing -Y
    bm = bmesh.new()
    try:
        # Elongated vertical diamond eye + horizontal slit accent
        v_top = bm.verts.new((0.0, 0.0, 0.095))
        v_bot = bm.verts.new((0.0, 0.0, -0.095))
        v_l = bm.verts.new((-0.055, 0.0, 0.0))
        v_r = bm.verts.new((0.055, 0.0, 0.0))
        v_f = bm.verts.new((0.0, -0.048, 0.0))
        v_b = bm.verts.new((0.0, 0.032, 0.0))

        for tri in [
            (v_top, v_f, v_r),
            (v_top, v_l, v_f),
            (v_top, v_r, v_b),
            (v_top, v_b, v_l),
            (v_bot, v_r, v_f),
            (v_bot, v_f, v_l),
            (v_bot, v_b, v_r),
            (v_bot, v_l, v_b),
        ]:
            f = bm.faces.new(tri)
            f.material_index = 0

        assign_box_uvs(bm, scale=4.0)
        mage_eye = finalize_mesh_object(
            name="Mage_CoreEye",
            bm=bm,
            materials=[mats["eye"]],
            collection=collection,
            location=(0.0, -0.222, 1.695),
        )
        mage_eye.parent = mage_root
        created.append(mage_eye)
    finally:
        bm.free()

    # 5. Mage_Pauldron_L & Mage_Pauldron_R: Detached floating angular shoulder armor plates
    for side_label, sign in (("L", -1.0), ("R", 1.0)):
        bm = bmesh.new()
        try:
            # Sculpted winged obsidian pauldron shield
            res = bmesh.ops.create_cube(bm, size=1.0)
            verts = res["verts"]
            bmesh.ops.scale(bm, vec=(0.30, 0.34, 0.14), verts=verts)
            # Taper outer wing tip upward and swept back
            for v in verts:
                if v.co.x * sign > 0.0:
                    v.co.z += 0.10
                    v.co.y += 0.07
                    v.co.z *= 0.65
                if v.co.y < 0.0:
                    v.co.x *= 0.85
            for f in bm.faces:
                f.material_index = 0

            bmesh.ops.bevel(
                bm,
                geom=list(bm.edges),
                offset=0.018,
                segments=1,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )

            # Golden outer trim crest along the pauldron wing
            res_g = bmesh.ops.create_cube(bm, size=1.0)
            v_g = res_g["verts"]
            bmesh.ops.scale(bm, vec=(0.05, 0.36, 0.06), verts=v_g)
            bmesh.ops.translate(bm, vec=(sign * 0.13, 0.04, 0.09), verts=v_g)
            for f in {f for v in v_g for f in v.link_faces}:
                f.material_index = 1

            assign_box_uvs(bm, scale=1.5)
            pauldron = finalize_mesh_object(
                name=f"Mage_Pauldron_{side_label}",
                bm=bm,
                materials=[mats["obsidian"], mats["gold"]],
                collection=collection,
                location=(sign * 0.46, 0.03, 1.44),
                rotation=(math.radians(8.0), sign * math.radians(-18.0), sign * math.radians(-10.0)),
            )
            pauldron.parent = mage_root
            created.append(pauldron)
        finally:
            bm.free()

    # 6. Mage_CollarRing: Detached floating beveled golden collar halo
    bm = bmesh.new()
    try:
        add_ring_band(
            bm,
            radius=0.36,
            radial_thickness=0.055,
            height=0.032,
            z_center=0.0,
            segments=16,
            bevel_width=0.008,
            mat_index=0,
        )
        # 8 radial arcane prongs around the collar ring
        for i in range(8):
            ang = (2.0 * math.pi * i) / 8.0
            res = bmesh.ops.create_cube(bm, size=1.0)
            vs = res["verts"]
            bmesh.ops.scale(bm, vec=(0.075, 0.026, 0.042), verts=vs)
            bmesh.ops.translate(bm, vec=(0.40, 0.0, 0.0), verts=vs)
            bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z"), verts=vs)
            for f in {f for v in vs for f in v.link_faces}:
                f.material_index = 0

        assign_box_uvs(bm, scale=1.8)
        collar = finalize_mesh_object(
            name="Mage_CollarRing",
            bm=bm,
            materials=[mats["gold"]],
            collection=collection,
            location=(0.0, 0.0, 1.47),
            rotation=(math.radians(14.0), 0.0, 0.0),
        )
        collar.parent = mage_root
        created.append(collar)
    finally:
        bm.free()

    # 7. Mage_FocusCrystal: Orbiting elongated beveled octahedron focus crystal
    bm = bmesh.new()
    try:
        v_top = bm.verts.new((0.0, 0.0, 0.24))
        v_bot = bm.verts.new((0.0, 0.0, -0.24))
        eq = [
            bm.verts.new((0.10, 0.0, 0.0)),
            bm.verts.new((0.0, 0.10, 0.0)),
            bm.verts.new((-0.10, 0.0, 0.0)),
            bm.verts.new((0.0, -0.10, 0.0)),
        ]
        for i in range(4):
            j = (i + 1) % 4
            bm.faces.new([v_top, eq[i], eq[j]]).material_index = 0
            bm.faces.new([v_bot, eq[j], eq[i]]).material_index = 0

        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=0.012,
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

        # Equatorial floating gold gimbal band around the crystal
        add_ring_band(
            bm,
            radius=0.145,
            radial_thickness=0.022,
            height=0.022,
            z_center=0.0,
            segments=12,
            bevel_width=0.004,
            mat_index=1,
        )

        assign_box_uvs(bm, scale=2.5)
        crystal = finalize_mesh_object(
            name="Mage_FocusCrystal",
            bm=bm,
            materials=[mats["eye"], mats["gold"]],
            collection=collection,
            location=(0.64, -0.44, 1.28),
            rotation=(math.radians(12.0), math.radians(-15.0), math.radians(25.0)),
        )
        crystal.parent = mage_root
        created.append(crystal)
    finally:
        bm.free()

    return created


def build_astrolabe_rings(
    mats: dict[str, bpy.types.Material],
    collection: bpy.types.Collection,
) -> list[bpy.types.Object]:
    """Build 4 concentric ornate Astrolabe_Ring_0..3 (radii 1.8, 2.5, 3.3, 4.2m) centered at Z=1.25m."""
    ring_specs = [
        # (name, radius, radial_thickness, height, ticks, nodes, init_rot_deg)
        ("Astrolabe_Ring_0", 1.8, 0.085, 0.075, 24, 4, (22.0, -14.0, 10.0)),
        ("Astrolabe_Ring_1", 2.5, 0.100, 0.090, 32, 6, (-28.0, 20.0, 35.0)),
        ("Astrolabe_Ring_2", 3.3, 0.115, 0.105, 40, 6, (18.0, 32.0, -20.0)),
        ("Astrolabe_Ring_3", 4.2, 0.135, 0.120, 48, 8, (-16.0, -24.0, 15.0)),
    ]

    rings_out: list[bpy.types.Object] = []
    for name, radius, r_thick, height, tick_count, node_count, rot_deg in ring_specs:
        bm = bmesh.new()
        try:
            # Primary beveled celestial gold band
            add_ring_band(
                bm,
                radius=radius,
                radial_thickness=r_thick,
                height=height,
                z_center=0.0,
                segments=48,
                bevel_width=0.012,
                mat_index=0,
            )
            # Secondary recessed inner obsidian trim ring for rich metallic contrast
            add_ring_band(
                bm,
                radius=radius - r_thick * 0.65,
                radial_thickness=r_thick * 0.38,
                height=height * 0.55,
                z_center=0.0,
                segments=48,
                bevel_width=0.006,
                mat_index=1,
            )

            # Engraved radial calibration ticks protruding slightly from outer edge
            for t_i in range(tick_count):
                ang = (2.0 * math.pi * t_i) / tick_count
                is_major = (t_i % 4 == 0)
                t_len = r_thick * (1.25 if is_major else 0.70)
                t_wid = 0.032 if is_major else 0.018
                t_h = height * (1.15 if is_major else 0.72)

                res = bmesh.ops.create_cube(bm, size=1.0)
                vs = res["verts"]
                bmesh.ops.scale(bm, vec=(t_len, t_wid, t_h), verts=vs)
                bmesh.ops.translate(bm, vec=(radius + r_thick * 0.45, 0.0, 0.0), verts=vs)
                bmesh.ops.transform(bm, matrix=Matrix.Rotation(ang, 4, "Z"), verts=vs)
                for f in {f for v in vs for f in v.link_faces}:
                    f.material_index = 0

            # Ornate orbital diamond nodes + short beveled spoke brackets
            for n_i in range(node_count):
                ang = (2.0 * math.pi * n_i) / node_count
                mat_rot = Matrix.Rotation(ang, 4, "Z")

                # Diamond orbital node
                s_rad = height * 1.15
                v_t = bm.verts.new((radius, 0.0, s_rad))
                v_b = bm.verts.new((radius, 0.0, -s_rad))
                eq = [
                    bm.verts.new((radius + s_rad * 0.75, 0.0, 0.0)),
                    bm.verts.new((radius, s_rad * 0.75, 0.0)),
                    bm.verts.new((radius - s_rad * 0.75, 0.0, 0.0)),
                    bm.verts.new((radius, -s_rad * 0.75, 0.0)),
                ]
                node_verts = [v_t, v_b, *eq]
                for i in range(4):
                    j = (i + 1) % 4
                    bm.faces.new([v_t, eq[i], eq[j]]).material_index = 2 if (n_i % 2 == 0) else 0
                    bm.faces.new([v_b, eq[j], eq[i]]).material_index = 2 if (n_i % 2 == 0) else 0
                bmesh.ops.transform(bm, matrix=mat_rot, verts=node_verts)

                # Short inward beveled spoke fin
                res_s = bmesh.ops.create_cube(bm, size=1.0)
                vs_s = res_s["verts"]
                spoke_len = 0.28 + radius * 0.04
                bmesh.ops.scale(bm, vec=(spoke_len, 0.04, height * 0.60), verts=vs_s)
                bmesh.ops.translate(bm, vec=(radius - spoke_len * 0.5 - r_thick * 0.4, 0.0, 0.0), verts=vs_s)
                bmesh.ops.transform(bm, matrix=mat_rot, verts=vs_s)
                for f in {f for v in vs_s for f in v.link_faces}:
                    f.material_index = 0

            assign_box_uvs(bm, scale=0.65)
            ring_obj = finalize_mesh_object(
                name=name,
                bm=bm,
                materials=[mats["gold"], mats["obsidian"], mats["eye"]],
                collection=collection,
                location=(0.0, 0.0, 1.25),
                rotation=tuple(math.radians(d) for d in rot_deg),
            )
            rings_out.append(ring_obj)
        finally:
            bm.free()

    return rings_out


# ---------------------------------------------------------------------------
# Export & Preview Rendering
# ---------------------------------------------------------------------------

def export_glb_selection(objects: list[bpy.types.Object], filepath: Path) -> None:
    """Select exact objects and export clean GLB per Blender 5.3.0 contract."""
    filepath.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    if objects:
        bpy.context.view_layer.objects.active = objects[0]

    bpy.ops.export_scene.gltf(
        filepath=str(filepath),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_gn_mesh=True,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_gpu_instances=True,
        export_animations=False,
        export_skins=False,
        export_morph=False,
        export_lights=False,
        export_cameras=False,
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )


def _point_camera_at(cam_obj: bpy.types.Object, target: Vector) -> None:
    direction = target - cam_obj.location
    rot_quat = direction.to_track_quat("-Z", "Y")
    cam_obj.rotation_euler = rot_quat.to_euler()


def render_previews(scene: bpy.types.Scene) -> None:
    """Create temporary preview lighting + cameras (not exported) and render 1280x720 PNG gates."""
    preview_col = bpy.data.collections.new("Preview_Rig")
    scene.collection.children.link(preview_col)

    # Procedural twilight celestial World shader so high-metallic gold (0.85-0.95) has rich specular reflections
    if scene.world is None:
        scene.world = bpy.data.worlds.new("Cosmic_World")
    if scene.world.node_tree is None:
        scene.world.use_nodes = True
    w_nodes = scene.world.node_tree.nodes
    w_links = scene.world.node_tree.links
    w_nodes.clear()

    w_out = w_nodes.new("ShaderNodeOutputWorld")
    w_out.location = (600, 0)
    w_bg = w_nodes.new("ShaderNodeBackground")
    w_bg.inputs["Strength"].default_value = 1.65
    w_bg.location = (340, 0)
    w_links.new(w_bg.outputs["Background"], w_out.inputs["Surface"])

    tex_coord = w_nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-460, 0)
    sep_xyz = w_nodes.new("ShaderNodeSeparateXYZ")
    sep_xyz.location = (-240, 0)
    w_links.new(tex_coord.outputs["Generated"], sep_xyz.inputs["Vector"])

    # Vertical gradient: dark void ground -> warm amber-gold horizon glow -> deep indigo-violet cosmic zenith
    ramp = w_nodes.new("ShaderNodeValToRGB")
    ramp.location = (0, 0)
    elems = ramp.color_ramp.elements
    elems[0].position = 0.0
    elems[0].color = (0.025, 0.032, 0.055, 1.0)
    elems[1].position = 0.48
    elems[1].color = (0.38, 0.28, 0.16, 1.0)
    e_mid = ramp.color_ramp.elements.new(0.62)
    e_mid.color = (0.08, 0.13, 0.24, 1.0)
    e_top = ramp.color_ramp.elements.new(0.95)
    e_top.color = (0.015, 0.022, 0.048, 1.0)
    w_links.new(sep_xyz.outputs["Z"], ramp.inputs["Fac"])
    w_links.new(ramp.outputs["Color"], w_bg.inputs["Color"])

    def add_light(
        name: str,
        ltype: str,
        loc: tuple[float, float, float],
        energy: float,
        color: tuple[float, float, float],
        size: float = 3.0,
        target: Vector | None = None,
    ):
        ldata = bpy.data.lights.new(name=name, type=ltype)
        ldata.energy = energy
        ldata.color = color
        if ltype == "AREA":
            ldata.size = size
        elif ltype == "POINT":
            ldata.shadow_soft_size = size
        elif ltype == "SUN":
            ldata.angle = math.radians(size)
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        lobj.location = loc
        if target is not None:
            _point_camera_at(lobj, target)
        preview_col.objects.link(lobj)
        return lobj

    # Balanced directional SUN key (warm celestial gold from front-right elevated) — no near-field clipping
    add_light("Key_Sun_Gold", "SUN", (16.0, -18.0, 14.0), energy=3.8, color=(1.0, 0.86, 0.62), size=8.0, target=Vector((0.0, 0.0, 1.4)))
    # Cool cosmic rim SUN from rear-left to sculpt monolith silhouettes and hood edges
    add_light("Rim_Sun_Cosmic", "SUN", (-18.0, 16.0, 10.0), energy=2.2, color=(0.48, 0.70, 1.0), size=12.0, target=Vector((0.0, 0.0, 1.8)))
    # Soft overhead sanctuary fill far above the monoliths
    add_light("Overhead_Fill", "AREA", (0.0, -4.0, 22.0), energy=4200.0, color=(0.78, 0.84, 1.0), size=14.0, target=Vector((0.0, 0.0, 0.0)))
    # Subtle warm arcane bounce near mage core/crystal to highlight gold astrolabe & hood bevels
    add_light("Core_Bounce", "POINT", (0.4, -1.6, 1.6), energy=85.0, color=(1.0, 0.80, 0.44), size=0.6)

    # Camera setup
    cam_data = bpy.data.cameras.new(name="Preview_Cam")
    cam_data.lens = 35.0
    cam_data.clip_start = 0.1
    cam_data.clip_end = 200.0
    cam_obj = bpy.data.objects.new(name="Preview_Cam", object_data=cam_data)
    preview_col.objects.link(cam_obj)
    scene.camera = cam_obj

    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"

    # Prefer BLENDER_EEVEE; fall back to CYCLES CPU 32 samples if EEVEE fails headlessly
    def _do_render(out_path: Path) -> None:
        scene.render.filepath = str(out_path)
        try:
            scene.render.engine = "BLENDER_EEVEE"
            bpy.ops.render.render(write_still=True)
        except Exception as exc:
            print(f"[Preview] BLENDER_EEVEE failed ({exc}); falling back to CYCLES CPU 32 samples.")
            scene.render.engine = "CYCLES"
            scene.cycles.device = "CPU"
            scene.cycles.samples = 32
            scene.cycles.use_denoising = True
            bpy.ops.render.render(write_still=True)

    # 1. Wide sanctuary shot
    cam_data.lens = 32.0
    cam_obj.location = (9.5, -19.5, 8.2)
    _point_camera_at(cam_obj, Vector((0.0, 0.5, 1.8)))
    _do_render(PREVIEW_SANCTUARY_PNG)

    # 2. Close-up hero shot of Mage + Astrolabe
    cam_data.lens = 42.0
    cam_obj.location = (2.4, -5.8, 2.15)
    _point_camera_at(cam_obj, Vector((0.0, 0.0, 1.28)))
    _do_render(PREVIEW_MAGE_PNG)


# ---------------------------------------------------------------------------
# Main Pipeline
# ---------------------------------------------------------------------------

def main() -> None:
    scene = reset_scene()

    sanctuary_col = bpy.data.collections.new("Sanctuary")
    mage_col = bpy.data.collections.new("Mage_Astrolabe")
    scene.collection.children.link(sanctuary_col)
    scene.collection.children.link(mage_col)

    print("[Build] Synthesizing 1024x1024 procedural PBR & ORM textures...")
    textures = synthesize_textures()
    mats = create_materials(textures)

    print("[Build] Constructing Sanctuary_Platform and Monolith_00..19...")
    platform = build_sanctuary_platform(mats, sanctuary_col)
    monoliths = build_monoliths(mats, sanctuary_col)

    print("[Build] Constructing Mage_Root hierarchy and Astrolabe_Ring_0..3...")
    mage_objs = build_mage_hierarchy(mats, mage_col)
    ring_objs = build_astrolabe_rings(mats, mage_col)

    bpy.data.orphans_purge(do_recursive=True)

    print(f"[Save] Writing {BLEND_OUT}...")
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_OUT))

    print(f"[Export] Writing {SANCTUARY_GLB}...")
    export_glb_selection([platform, *monoliths], SANCTUARY_GLB)

    print(f"[Export] Writing {MAGE_GLB}...")
    export_glb_selection([*mage_objs, *ring_objs], MAGE_GLB)

    print("[Render] Rendering 1280x720 preview PNG gates...")
    render_previews(scene)

    print("[Done] Asset pipeline completed successfully.")


if __name__ == "__main__":
    main()
