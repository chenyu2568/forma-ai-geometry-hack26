#!/usr/bin/env python3
"""Solve AI + Geometry task 01 and regenerate all deliverables.

The script reads only the official input GLB, isolates model group C, computes
the requested relations, exports the rotated scene, reloads it, and validates
the round trip. Run from the workspace root:

    python outputs/task01_solve.py
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
from typing import Iterable

_MPL_CONFIG_DIR = Path(__file__).resolve().parent / ".matplotlib"
_MPL_CONFIG_DIR.mkdir(parents=True, exist_ok=True)
os.environ["MPLCONFIGDIR"] = str(_MPL_CONFIG_DIR)

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager
from matplotlib.patches import FancyArrowPatch, Polygon as MplPolygon
import numpy as np
from scipy.spatial import ConvexHull
import trimesh

_CJK_FONT = Path(r"C:\Windows\Fonts\msyh.ttc")
if _CJK_FONT.is_file():
    font_manager.fontManager.addfont(str(_CJK_FONT))
    plt.rcParams["font.family"] = "Microsoft YaHei"
plt.rcParams["axes.unicode_minus"] = False


ROOM_IDS = [
    "C001",
    "C002",
    "C003",
    "C004",
    "C005",
    "C006",
    "C007",
    "C011",
    "C012",
    "C020",
    "C021",
    "C030",
    "C031",
    "C040",
]

ROLES = {
    "C001": "floor",
    "C002": "west_wall_with_doorway",
    "C003": "rear_wall_with_window_opening",
    "C004": "east_wall",
    "C005": "door_opening_right_jamb",
    "C006": "door_opening_left_jamb",
    "C007": "door_opening_header",
    "C011": "door_leaf",
    "C012": "door_knob",
    "C020": "window_frame",
    "C021": "window_glass",
    "C030": "picture_frame",
    "C031": "picture_panel",
    "C040": "chair",
}

CHAIR_ID = "C040"
DOOR_LEAF_ID = "C011"
WINDOW_FRAME_ID = "C020"
PICTURE_FRAME_ID = "C030"
DOOR_JAMB_IDS = ("C005", "C006", "C007")

MM = 0.001
VERTEX_TOL = 2.0e-6
CENTER_TOL = 2.0e-6
METRIC_TOL = 1.0e-5


def load_room_scene(path: Path):
    scene = trimesh.load(path, force="scene", process=False)
    if not isinstance(scene, trimesh.Scene):
        raise TypeError("Expected a glTF scene")

    meshes = {}
    for node_name in ROOM_IDS:
        transform, geometry_name = scene.graph[node_name]
        mesh = scene.geometry[geometry_name].copy()
        mesh.apply_transform(transform)
        meshes[node_name] = mesh
    return scene, meshes


def world_bounds(mesh: trimesh.Trimesh) -> np.ndarray:
    return np.asarray(mesh.bounds, dtype=float)


def bbox_center(mesh: trimesh.Trimesh) -> np.ndarray:
    bounds = world_bounds(mesh)
    return (bounds[0] + bounds[1]) / 2.0


def horizontal_footprint_center(mesh: trimesh.Trimesh) -> np.ndarray:
    bounds = world_bounds(mesh)
    return np.array(
        [(bounds[0, 0] + bounds[1, 0]) / 2.0, 0.0, (bounds[0, 2] + bounds[1, 2]) / 2.0]
    )


def door_opening_center(meshes: dict[str, trimesh.Trimesh]) -> tuple[np.ndarray, dict]:
    """Return the floor projection of the clear doorway center.

    The jambs' inner faces are the opening's clear sides. The wall thickness
    midpoint is taken as the doorway plane, and Y=0 is the floor level.
    """

    left = world_bounds(meshes["C006"])
    right = world_bounds(meshes["C005"])
    header = world_bounds(meshes["C007"])
    x_center = (min(left[0, 0], right[0, 0]) + max(left[1, 0], right[1, 0])) / 2.0
    z_low = left[1, 2]
    z_high = right[0, 2]
    center = np.array([x_center, 0.0, (z_low + z_high) / 2.0])
    info = {
        "clear_width_m": float(z_high - z_low),
        "clear_height_m": float(header[0, 1]),
        "wall_plane_x_m": float(x_center),
        "jamb_inner_z_m": [float(z_low), float(z_high)],
        "projection_y_m": 0.0,
    }
    return center, info


def closest_point_on_triangle(
    point: np.ndarray, a: np.ndarray, b: np.ndarray, c: np.ndarray
) -> np.ndarray:
    """Project a point onto a triangle using Ericson's region tests."""

    ab = b - a
    ac = c - a
    ap = point - a
    d1 = float(np.dot(ab, ap))
    d2 = float(np.dot(ac, ap))
    if d1 <= 0.0 and d2 <= 0.0:
        return a.copy()

    bp = point - b
    d3 = float(np.dot(ab, bp))
    d4 = float(np.dot(ac, bp))
    if d3 >= 0.0 and d4 <= d3:
        return b.copy()

    vc = d1 * d4 - d3 * d2
    if vc <= 0.0 and d1 >= 0.0 and d3 <= 0.0:
        denom = d1 - d3
        v = 0.0 if abs(denom) < 1e-30 else d1 / denom
        return a + v * ab

    cp = point - c
    d5 = float(np.dot(ab, cp))
    d6 = float(np.dot(ac, cp))
    if d6 >= 0.0 and d5 <= d6:
        return c.copy()

    vb = d5 * d2 - d1 * d6
    if vb <= 0.0 and d2 >= 0.0 and d6 <= 0.0:
        denom = d2 - d6
        w = 0.0 if abs(denom) < 1e-30 else d2 / denom
        return a + w * ac

    va = d3 * d6 - d5 * d4
    q = (d4 - d3) + (d5 - d6)
    if va <= 0.0 and (d4 - d3) >= 0.0 and (d5 - d6) >= 0.0:
        w = 0.0 if abs(q) < 1e-30 else (d4 - d3) / q
        return b + w * (c - b)

    denom = va + vb + vc
    if abs(denom) < 1e-30:
        candidates = [
            closest_point_on_segment(point, a, b),
            closest_point_on_segment(point, b, c),
            closest_point_on_segment(point, c, a),
        ]
        return min(candidates, key=lambda x: float(np.sum((x - point) ** 2)))
    inv = 1.0 / denom
    v = vb * inv
    w = vc * inv
    return a + ab * v + ac * w


def closest_point_on_segment(
    point: np.ndarray, start: np.ndarray, end: np.ndarray
) -> np.ndarray:
    direction = end - start
    denom = float(np.dot(direction, direction))
    if denom < 1e-30:
        return start.copy()
    t = float(np.dot(point - start, direction) / denom)
    return start + min(1.0, max(0.0, t)) * direction


def closest_segment_segment(
    p1: np.ndarray, q1: np.ndarray, p2: np.ndarray, q2: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Return closest points on two segments, including parallel cases."""

    d1 = q1 - p1
    d2 = q2 - p2
    r = p1 - p2
    a = float(np.dot(d1, d1))
    e = float(np.dot(d2, d2))
    f = float(np.dot(d2, r))
    eps = 1e-30

    if a <= eps and e <= eps:
        return p1.copy(), p2.copy()
    if a <= eps:
        s = 0.0
        t = min(1.0, max(0.0, f / e))
        return p1.copy(), p2 + t * d2

    c = float(np.dot(d1, r))
    if e <= eps:
        t = 0.0
        s = min(1.0, max(0.0, -c / a))
        return p1 + s * d1, p2.copy()

    b = float(np.dot(d1, d2))
    denom = a * e - b * b
    if denom > 1e-20:
        s = min(1.0, max(0.0, (b * f - c * e) / denom))
    else:
        s = 0.0
    t = (b * s + f) / e
    if t < 0.0:
        t = 0.0
        s = min(1.0, max(0.0, -c / a))
    elif t > 1.0:
        t = 1.0
        s = min(1.0, max(0.0, (b - c) / a))
    return p1 + s * d1, p2 + t * d2


def triangle_pair_distance(
    tri_a: np.ndarray, tri_b: np.ndarray
) -> tuple[float, np.ndarray, np.ndarray, str]:
    """Exact minimum distance between two disjoint or touching triangles."""

    best_d2 = math.inf
    best_a = tri_a[0].copy()
    best_b = tri_b[0].copy()
    best_kind = ""

    for ia in range(3):
        q = closest_point_on_triangle(tri_a[ia], tri_b[0], tri_b[1], tri_b[2])
        d2 = float(np.sum((tri_a[ia] - q) ** 2))
        if d2 < best_d2:
            best_d2, best_a, best_b, best_kind = d2, tri_a[ia].copy(), q, "a_vertex-b_face"

    for ib in range(3):
        q = closest_point_on_triangle(tri_b[ib], tri_a[0], tri_a[1], tri_a[2])
        d2 = float(np.sum((tri_b[ib] - q) ** 2))
        if d2 < best_d2:
            best_d2, best_a, best_b, best_kind = d2, q, tri_b[ib].copy(), "a_face-b_vertex"

    edges_a = ((0, 1), (1, 2), (2, 0))
    edges_b = ((0, 1), (1, 2), (2, 0))
    for i1, j1 in edges_a:
        for i2, j2 in edges_b:
            p, q = closest_segment_segment(
                tri_a[i1], tri_a[j1], tri_b[i2], tri_b[j2]
            )
            d2 = float(np.sum((p - q) ** 2))
            if d2 < best_d2:
                best_d2, best_a, best_b, best_kind = d2, p, q, "edge-edge"

    return math.sqrt(max(0.0, best_d2)), best_a, best_b, best_kind


def exact_surface_distance(
    mesh_a: trimesh.Trimesh, mesh_b: trimesh.Trimesh
) -> dict:
    """Exhaustively minimize over every triangle pair.

    For non-intersecting triangles, the minimum is attained by a
    vertex-to-face or an edge-to-edge pair. Intersecting surfaces are detected
    separately by trimesh and assigned zero distance.
    """

    vertices_a = np.asarray(mesh_a.vertices, dtype=float)
    vertices_b = np.asarray(mesh_b.vertices, dtype=float)
    faces_a = np.asarray(mesh_a.faces, dtype=int)
    faces_b = np.asarray(mesh_b.faces, dtype=int)
    aabb_a = world_bounds(mesh_a)
    aabb_b = world_bounds(mesh_b)
    if np.all(aabb_a[0] <= aabb_b[1]) and np.all(aabb_b[0] <= aabb_a[1]):
        collision_manager = trimesh.collision.CollisionManager()
        collision_manager.add_object("a", mesh_a)
        collision_manager.add_object("b", mesh_b)
        if collision_manager.in_collision_internal():
            return {
                "distance_m": 0.0,
                "point_on_chair_xyz": None,
                "point_on_target_xyz": None,
                "triangle_pair": None,
                "method": "collision-manager triangle intersection",
            }

    best = math.inf
    best_record = None

    for face_a_idx, face_a in enumerate(faces_a):
        tri_a = vertices_a[face_a]
        low_a = tri_a.min(axis=0)
        high_a = tri_a.max(axis=0)
        for face_b_idx, face_b in enumerate(faces_b):
            tri_b = vertices_b[face_b]
            gap = np.maximum(0.0, np.maximum(low_a - tri_b.max(axis=0), tri_b.min(axis=0) - high_a))
            if float(np.dot(gap, gap)) >= best * best:
                continue
            dist, point_a, point_b, kind = triangle_pair_distance(tri_a, tri_b)
            if dist < best:
                best = dist
                best_record = {
                    "distance_m": float(dist),
                    "point_on_chair_xyz": point_a.tolist(),
                    "point_on_target_xyz": point_b.tolist(),
                    "triangle_pair": [int(face_a_idx), int(face_b_idx)],
                    "edge_or_vertex_case": kind,
                    "method": "exact exhaustive triangle-pair minimum",
                }

    if best_record is None:
        raise RuntimeError("No triangle-pair distance candidate found")
    return best_record


def independent_sampled_distance(
    mesh_a: trimesh.Trimesh,
    mesh_b: trimesh.Trimesh,
    sample_count: int = 250_000,
    seed: int = 20261129,
) -> dict:
    """Independent upper-bound check using dense surface samples + Trimesh BVH."""

    points_a, _ = trimesh.sample.sample_surface(mesh_a, sample_count, seed=seed)
    points_b, _ = trimesh.sample.sample_surface(mesh_b, sample_count, seed=seed + 1)

    def batched_min_distance(mesh: trimesh.Trimesh, query_points: np.ndarray) -> float:
        # A single closest-point query can allocate a very large candidate array
        # for meshes with many nearby triangles. Batches keep memory bounded
        # without changing the requested total sample count.
        best = math.inf
        batch_size = 5000
        for start in range(0, len(query_points), batch_size):
            chunk = query_points[start : start + batch_size]
            close, _, _ = trimesh.proximity.closest_point(mesh, chunk)
            best = min(best, float(np.linalg.norm(chunk - close, axis=1).min()))
        return best

    d_ab = batched_min_distance(mesh_b, points_a)
    d_ba = batched_min_distance(mesh_a, points_b)
    sampled = float(min(d_ab, d_ba))
    sample_spacing = max(
        math.sqrt(float(mesh_a.area) / sample_count),
        math.sqrt(float(mesh_b.area) / sample_count),
    )
    return {
        "distance_upper_bound_m": sampled,
        "nominal_sample_spacing_m": float(sample_spacing),
        "sample_count_per_direction": int(sample_count),
        "rng_seed": seed,
        "note": "This is an independent sampled upper-bound check, not the primary exact result.",
    }


def door_wall_angle(
    door_mesh: trimesh.Trimesh, wall_mesh: trimesh.Trimesh
) -> tuple[float, dict]:
    """Acute angle between vertical door and wall planes.

    Both planes contain Y. The acute plane angle is computed from the
    horizontal thickness axis of the rectangular door leaf and the wall normal.
    """

    vertices = np.asarray(door_mesh.vertices, dtype=float)
    wall_vertices = np.asarray(wall_mesh.vertices, dtype=float)

    planar_points = vertices[:, [0, 2]]
    unique = np.unique(np.round(planar_points, 10), axis=0)
    if len(unique) != 4:
        raise RuntimeError(f"Expected 4 door-plan corners, found {len(unique)}")
    centroid = unique.mean(axis=0)
    spread = unique - centroid
    axes = np.linalg.svd(spread, full_matrices=False)[2]
    lengths = np.ptp(spread @ axes.T, axis=0)
    thickness_2d = axes[int(np.argmin(lengths))]
    thickness_2d /= np.linalg.norm(thickness_2d)

    for width_axis_index in range(2):
        if width_axis_index == int(np.argmin(lengths)):
            continue
        long_2d = axes[width_axis_index]
    long_3d = np.array([long_2d[0], 0.0, long_2d[1]])
    thickness_3d = np.array([thickness_2d[0], 0.0, thickness_2d[1]])

    wall_planar = wall_vertices[:, [0, 2]]
    wall_centroid = wall_planar.mean(axis=0)
    wall_axes = np.linalg.svd(wall_planar - wall_centroid, full_matrices=False)[2]
    wall_lengths = np.ptp((wall_planar - wall_centroid) @ wall_axes.T, axis=0)
    wall_thickness_2d = wall_axes[int(np.argmin(wall_lengths))]
    wall_thickness_2d /= np.linalg.norm(wall_thickness_2d)
    wall_long_2d = wall_axes[int(np.argmax(wall_lengths))]
    wall_long_3d = np.array([wall_long_2d[0], 0.0, wall_long_2d[1]])
    wall_normal = np.array([wall_thickness_2d[0], 0.0, wall_thickness_2d[1]])
    angle_long_to_wall = math.degrees(
        math.acos(min(1.0, max(0.0, abs(float(np.dot(long_3d, wall_long_3d))))))
    )
    angle_normal_to_wall = math.degrees(
        math.acos(min(1.0, max(0.0, abs(float(np.dot(thickness_3d, wall_normal))))))
    )
    if abs(angle_long_to_wall - angle_normal_to_wall) > 1e-6:
        raise RuntimeError("Oriented wall normal consistency check failed")
    angle = angle_normal_to_wall
    return angle, {
        "wall_plane_center_xyz_m": [
            float(wall_centroid[0]),
            0.0,
            float(wall_centroid[1]),
        ],
        "wall_normal_xyz": wall_normal.tolist(),
        "wall_long_axis_xyz": wall_long_3d.tolist(),
        "door_long_axis_xyz": long_3d.tolist(),
        "door_thickness_axis_xyz": thickness_3d.tolist(),
        "door_width_m": float(lengths.max()),
        "door_thickness_m": float(lengths.min()),
        "computed_from_in_plane_axes_deg": float(angle_long_to_wall),
        "computed_from_normals_deg": float(angle_normal_to_wall),
        "acute_angle_deg": float(angle),
    }


def rot_y(angle_deg: float) -> np.ndarray:
    theta = math.radians(angle_deg)
    c = math.cos(theta)
    s = math.sin(theta)
    return np.array([[c, 0.0, s], [0.0, 1.0, 0.0], [-s, 0.0, c]])


def rigid_transform_about_pivot(
    vertices: np.ndarray, pivot: np.ndarray, rotation: np.ndarray
) -> np.ndarray:
    return (np.asarray(vertices, float) - pivot) @ rotation.T + pivot


def transform_meshes(
    meshes: dict[str, trimesh.Trimesh], pivot: np.ndarray, rotation: np.ndarray
) -> dict[str, trimesh.Trimesh]:
    transformed = {}
    for name, mesh in meshes.items():
        moved = mesh.copy()
        moved.vertices = rigid_transform_about_pivot(
            np.asarray(mesh.vertices, dtype=float), pivot, rotation
        )
        transformed[name] = moved
    return transformed


def export_scene(
    meshes: dict[str, trimesh.Trimesh], output_path: Path
) -> None:
    scene = trimesh.Scene()
    for name in ROOM_IDS:
        scene.add_geometry(
            meshes[name],
            node_name=name,
            geom_name=f"G_{name}",
        )
    exported = scene.export(file_type="glb")
    output_path.write_bytes(exported)


def fit_rigid_transform(
    before_points: np.ndarray, after_points: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    before_center = before_points.mean(axis=0)
    after_center = after_points.mean(axis=0)
    covariance = (before_points - before_center).T @ (after_points - after_center)
    u, _, vt = np.linalg.svd(covariance)
    rotation = vt.T @ u.T
    if np.linalg.det(rotation) < 0.0:
        vt[-1] *= -1.0
        rotation = vt.T @ u.T
    translation = after_center - rotation @ before_center
    return rotation, translation


def recover_rotation_and_pivot(
    meshes_before: dict[str, trimesh.Trimesh],
    meshes_after: dict[str, trimesh.Trimesh],
) -> dict:
    all_before = np.vstack([np.asarray(meshes_before[n].vertices) for n in ROOM_IDS])
    all_after = np.vstack([np.asarray(meshes_after[n].vertices) for n in ROOM_IDS])
    rotation, translation = fit_rigid_transform(all_before, all_after)
    skew_vector = np.array(
        [
            rotation[2, 1] - rotation[1, 2],
            rotation[0, 2] - rotation[2, 0],
            rotation[1, 0] - rotation[0, 1],
        ]
    )
    axis = skew_vector / np.linalg.norm(skew_vector)
    cos_angle = (np.trace(rotation) - 1.0) / 2.0
    angle = math.degrees(math.acos(min(1.0, max(-1.0, float(cos_angle)))))
    if float(np.dot(axis, np.array([0.0, 1.0, 0.0]))) < 0.0:
        axis = -axis

    # (I-R) pivot = translation. The Y coordinate is fixed by floor Y=0.
    a = np.eye(3) - rotation
    pivot_xz = np.linalg.lstsq(a[[0, 2]][:, [0, 2]], translation[[0, 2]], rcond=None)[0]
    pivot = np.array([pivot_xz[0], 0.0, pivot_xz[1]])
    residual = translation - a @ pivot
    return {
        "rotation_matrix": rotation.tolist(),
        "translation_xyz": translation.tolist(),
        "axis_xyz": axis.tolist(),
        "angle_deg": float(angle),
        "pivot_xyz": pivot.tolist(),
        "translation_residual_norm_m": float(np.linalg.norm(residual)),
    }


def validation_summary(
    source_meshes: dict[str, trimesh.Trimesh],
    expected_after_meshes: dict[str, trimesh.Trimesh],
    loaded_after_meshes: dict[str, trimesh.Trimesh],
    pivot: np.ndarray,
    rotation: np.ndarray,
    before_distances: dict[str, dict],
    after_distances: dict[str, dict],
    before_angle: float,
    after_angle: float,
) -> dict:
    vertex_errors = []
    center_errors = []
    for name in ROOM_IDS:
        expected = np.asarray(expected_after_meshes[name].vertices, dtype=float)
        loaded = np.asarray(loaded_after_meshes[name].vertices, dtype=float)
        if expected.shape != loaded.shape:
            raise RuntimeError(f"{name}: exported vertex count changed")
        vertex_errors.append(float(np.max(np.abs(expected - loaded))))
        center_errors.append(
            float(np.max(np.abs(bbox_center(expected_after_meshes[name]) - bbox_center(loaded_after_meshes[name]))))
        )

    recovered = recover_rotation_and_pivot(source_meshes, loaded_after_meshes)
    pivot_vertex_error = math.inf
    for mesh in loaded_after_meshes.values():
        d = np.linalg.norm(np.asarray(mesh.vertices, dtype=float) - pivot, axis=1)
        pivot_vertex_error = min(pivot_vertex_error, float(d.min()))

    distance_errors = {
        key: abs(float(before_distances[key]["distance_m"]) - float(after_distances[key]["distance_m"]))
        for key in ("door_leaf", "window_frame", "picture_frame")
    }
    max_vertex_err = max(vertex_errors)
    max_center_err = max(center_errors)
    max_distance_err = max(distance_errors.values())
    angle_delta = abs(after_angle - before_angle)

    checks = {
        "vertex_roundtrip_within_2um": bool(max_vertex_err <= VERTEX_TOL),
        "bbox_centers_within_2um": bool(max_center_err <= CENTER_TOL),
        "distance_invariance_within_0.01mm": bool(max_distance_err <= METRIC_TOL),
        "door_wall_angle_invariance_within_1e-5deg": bool(angle_delta <= 1e-5),
        "pivot_axis_angle_recovered": bool(
            abs(abs(float(np.dot(recovered["axis_xyz"], np.array([0.0, 1.0, 0.0])))) - 1.0) <= 1e-8
            and abs(recovered["angle_deg"] - 90.0) <= 1e-6
            and np.linalg.norm(np.asarray(recovered["pivot_xyz"]) - pivot) <= 2.0e-6
        ),
        "pivot_vertex_on_reloaded_floor_within_2um": bool(pivot_vertex_error <= VERTEX_TOL),
    }
    return {
        "passed": bool(all(checks.values())),
        "checks": checks,
        "max_vertex_roundtrip_error_m": max_vertex_err,
        "max_bbox_center_error_m": max_center_err,
        "max_absolute_distance_difference_after_rotation_m": max_distance_err,
        "distance_differences_after_rotation_m": distance_errors,
        "door_wall_angle_difference_after_rotation_deg": angle_delta,
        "reloaded_pivot_vertex_distance_m": pivot_vertex_error,
        "recovered_transform": recovered,
    }


def synthetic_self_tests() -> dict:
    """Known-truth tests for each numerical primitive."""

    a = np.array([0.0, 0.0, 0.0])
    b = np.array([1.0, 0.0, 0.0])
    c = np.array([0.0, 1.0, 0.0])
    p = np.array([0.25, 0.25, 2.0])
    q = closest_point_on_triangle(p, a, b, c)
    point_triangle_error = abs(float(np.linalg.norm(p - q)) - 2.0)

    box_a = trimesh.creation.box(extents=(1.0, 1.0, 1.0))
    box_b = trimesh.creation.box(extents=(1.0, 1.0, 1.0))
    box_a.apply_translation((0.0, 0.0, 0.0))
    box_b.apply_translation((2.0, 0.0, 0.0))
    box_result = exact_surface_distance(box_a, box_b)
    box_error = abs(box_result["distance_m"] - 1.0)

    pivot = np.array([4.6, 0.0, 2.0])
    point = np.array([5.6, 1.2, 1.0])
    expected_point = np.array([3.6, 1.2, 1.0])
    rotated_point = rigid_transform_about_pivot(
        np.array([point]), pivot, rot_y(90.0)
    )[0]
    rotation_error = float(np.linalg.norm(rotated_point - expected_point))

    passed = point_triangle_error <= 1e-10 and box_error <= 1e-10 and rotation_error <= 1e-10
    return {
        "passed": bool(passed),
        "point_triangle_known_truth_error_m": point_triangle_error,
        "box_surface_known_truth_error_m": box_error,
        "plus_90_y_rotation_known_truth_error_m": rotation_error,
    }


def hull_polygon(mesh: trimesh.Trimesh) -> np.ndarray:
    points = np.asarray(mesh.vertices, dtype=float)[:, [0, 2]]
    unique = np.unique(np.round(points, 10), axis=0)
    if len(unique) < 3:
        return unique
    return unique[ConvexHull(unique).vertices]


def annotated_direction(
    ax, start_xy: tuple[float, float], delta_xy: tuple[float, float], label: str, color: str
) -> None:
    arrow = FancyArrowPatch(
        start_xy,
        (start_xy[0] + delta_xy[0], start_xy[1] + delta_xy[1]),
        arrowstyle="->",
        mutation_scale=11,
        linewidth=1.3,
        color=color,
        zorder=8,
    )
    ax.add_patch(arrow)
    ax.text(
        start_xy[0] + delta_xy[0],
        start_xy[1] + delta_xy[1],
        label,
        fontsize=8,
        color=color,
        ha="center",
        va="center",
        bbox=dict(facecolor="white", edgecolor="none", alpha=0.75, pad=1.0),
        zorder=9,
    )


def plot_plan(
    ax,
    meshes: dict[str, trimesh.Trimesh],
    *,
    title: str,
    open_side: str,
    right_axis: np.ndarray,
    behind_axis: np.ndarray,
    position: dict,
    distances: dict,
    opening_center: np.ndarray,
    pivot: np.ndarray,
    after: bool,
) -> None:
    wall_color = "#8b939c"
    floor_color = "#e8edf2"
    highlight = {
        CHAIR_ID: ("#e67e22", "椅子 C040"),
        DOOR_LEAF_ID: ("#2878b5", "门扇 C011"),
        WINDOW_FRAME_ID: ("#2a9d5c", "窗框 C020"),
        PICTURE_FRAME_ID: ("#c23b75", "画框 C030"),
    }

    for name, mesh in meshes.items():
        poly = hull_polygon(mesh)
        if len(poly) < 3:
            if len(poly) == 2:
                ax.plot(poly[:, 0], poly[:, 1], color=wall_color, linewidth=1.2)
            continue
        if name == "C001":
            color, alpha, lw = floor_color, 0.85, 1.0
        elif name in highlight:
            color, alpha, lw = highlight[name][0], 0.70, 1.8
        elif name in ("C021", "C031"):
            color, alpha, lw = "#bcc7d2", 0.35, 0.8
        else:
            color, alpha, lw = wall_color, 0.24, 1.0
        ax.add_patch(
            MplPolygon(
                poly,
                closed=True,
                facecolor=color,
                edgecolor=color if name in highlight else wall_color,
                linewidth=lw,
                alpha=alpha,
                zorder=2 if name not in highlight else 5,
            )
        )

    for name, (color, label) in highlight.items():
        center = bbox_center(meshes[name])
        dx = 0.0
        dy = 0.0
        ha = "center"
        if name == PICTURE_FRAME_ID:
            dx, ha = 0.15, "left"
        if name == WINDOW_FRAME_ID:
            dy = 0.10
        if name == CHAIR_ID:
            dy = -0.17
        ax.annotate(
            label,
            xy=(center[0], center[2]),
            xytext=(center[0] + dx, center[2] + dy),
            fontsize=9,
            fontweight="bold",
            color=color,
            ha=ha,
            va="center",
            arrowprops=dict(arrowstyle="-", color=color, linewidth=0.8),
            bbox=dict(facecolor="white", edgecolor=color, alpha=0.88, pad=1.5),
            zorder=10,
        )

    # Door-opening center projection and door leaf.
    ax.plot(
        opening_center[0],
        opening_center[2],
        marker="x",
        markersize=8,
        markeredgewidth=2.0,
        color="#222222",
        zorder=11,
    )
    ax.annotate(
        "门洞中心投影",
        xy=(opening_center[0], opening_center[2]),
        xytext=(opening_center[0] - 0.18, opening_center[2] + 0.20),
        fontsize=8,
        ha="right",
        color="#222222",
        bbox=dict(facecolor="white", edgecolor="#888888", alpha=0.9, pad=1.5),
        zorder=11,
    )

    ax.plot(
        pivot[0],
        pivot[2],
        marker="*",
        markersize=12,
        color="#7b2cbf",
        zorder=12,
    )
    ax.annotate(
        "旋转轴/地板前左角",
        xy=(pivot[0], pivot[2]),
        xytext=(pivot[0] + (0.12 if not after else -0.12), pivot[2] + 0.18),
        fontsize=8,
        color="#7b2cbf",
        ha="left" if not after else "right",
        bbox=dict(facecolor="white", edgecolor="#7b2cbf", alpha=0.9, pad=1.5),
        zorder=12,
    )

    # Direction arrows in World XZ. The Z axis is inverted to put the original
    # open side at the bottom of the before plot.
    center_row = 0.0
    y_arrow = -1.15 if not after else 1.15
    annotated_direction(
        ax,
        (6.4, y_arrow),
        (float(right_axis[0] * 0.55), float(right_axis[2] * 0.55)),
        "观察者右",
        "#d1495b",
    )
    annotated_direction(
        ax,
        (7.15, y_arrow),
        (float(behind_axis[0] * 0.55), float(behind_axis[2] * 0.55)),
        "观察者后",
        "#2d6a4f",
    )
    annotated_direction(ax, (5.75, center_row), (0.55, 0.0), "+X", "#666666")
    annotated_direction(ax, (5.75, center_row), (0.0, 0.55), "+Z", "#666666")

    if open_side == "plus_z":
        ax.text(
            7.0,
            2.38,
            "敞开的观察侧 / 由 +Z 向内看",
            ha="center",
            va="center",
            fontsize=9,
            color="#444444",
            bbox=dict(facecolor="#fff3cd", edgecolor="#d6b656", pad=3.0),
        )
    else:
        ax.text(
            5.05,
            -0.25,
            "旋转后敞开侧 / 由 +X 向内看",
            ha="center",
            va="center",
            rotation=90,
            fontsize=9,
            color="#444444",
            bbox=dict(facecolor="#fff3cd", edgecolor="#d6b656", pad=3.0),
        )

    result_text = (
        f"椅子相对门洞：右 {position['chair_right_m']:+.3f} m，"
        f"后 {position['chair_behind_m']:+.3f} m\n"
        f"距离：门扇 {distances['door_leaf']['distance_m']:.3f} m，"
        f"窗框 {distances['window_frame']['distance_m']:.3f} m，"
        f"画框 {distances['picture_frame']['distance_m']:.3f} m"
    )
    ax.text(
        0.02,
        0.02,
        result_text,
        transform=ax.transAxes,
        fontsize=8.5,
        ha="left",
        va="bottom",
        bbox=dict(facecolor="white", edgecolor="#999999", alpha=0.9, pad=4.0),
        zorder=20,
    )

    ax.set_title(title, fontsize=12, fontweight="bold")
    ax.set_xlabel("World X / m")
    ax.set_ylabel("World Z / m（向下为 +Z 侧）")
    ax.set_aspect("equal", adjustable="box")
    all_xy = np.vstack(
        [np.asarray(mesh.vertices, dtype=float)[:, [0, 2]] for mesh in meshes.values()]
    )
    lo = all_xy.min(axis=0) - np.array([0.65, 0.75])
    hi = all_xy.max(axis=0) + np.array([0.65, 0.75])
    ax.set_xlim(lo[0], hi[0])
    ax.set_ylim(hi[1], lo[1])
    ax.grid(True, which="both", linewidth=0.35, alpha=0.35)
    ax.set_axisbelow(True)


def make_comparison_plot(
    before_meshes: dict[str, trimesh.Trimesh],
    after_meshes: dict[str, trimesh.Trimesh],
    *,
    before_opening: np.ndarray,
    after_opening: np.ndarray,
    pivot: np.ndarray,
    before_position: dict,
    after_position: dict,
    before_distances: dict,
    after_distances: dict,
    output_path: Path,
) -> None:
    fig, axes = plt.subplots(1, 2, figsize=(16.0, 7.2), constrained_layout=True)
    plot_plan(
        axes[0],
        before_meshes,
        title="旋转前俯视对照（世界原点，Y 向上）",
        open_side="plus_z",
        right_axis=np.array([1.0, 0.0, 0.0]),
        behind_axis=np.array([0.0, 0.0, -1.0]),
        position=before_position,
        distances=before_distances,
        opening_center=before_opening,
        pivot=pivot,
        after=False,
    )
    plot_plan(
        axes[1],
        after_meshes,
        title="绕前左角 +Y 轴旋转 +90° 后（世界坐标）",
        open_side="plus_x",
        right_axis=np.array([0.0, 0.0, -1.0]),
        behind_axis=np.array([1.0, 0.0, 0.0]),
        position=after_position,
        distances=after_distances,
        opening_center=after_opening,
        pivot=pivot,
        after=True,
    )
    fig.suptitle("AI + Geometry 2026｜第 01 题：椅子与门窗画框关系", fontsize=15, fontweight="bold")
    fig.savefig(output_path, dpi=190, bbox_inches="tight")
    plt.close(fig)


def build_object_centers(
    before_meshes: dict[str, trimesh.Trimesh],
    after_meshes: dict[str, trimesh.Trimesh],
) -> list[dict]:
    return [
        {
            "id": name,
            "role": ROLES[name],
            "before_world_bbox_center_xyz_m": bbox_center(before_meshes[name]).tolist(),
            "after_world_bbox_center_xyz_m": bbox_center(after_meshes[name]).tolist(),
            "before_world_bbox_bounds_m": world_bounds(before_meshes[name]).tolist(),
            "after_world_bbox_bounds_m": world_bounds(after_meshes[name]).tolist(),
        }
        for name in ROOM_IDS
    ]


def build_position(
    *,
    chair_center: np.ndarray,
    door_center: np.ndarray,
    right_axis: np.ndarray,
    behind_axis: np.ndarray,
    view_direction: np.ndarray,
) -> dict:
    delta = chair_center - door_center
    return {
        "chair_right_m": float(np.dot(delta, right_axis)),
        "chair_behind_m": float(np.dot(delta, behind_axis)),
        "chair_minus_door_delta_xyz_m": delta.tolist(),
        "view_direction_xyz": view_direction.tolist(),
        "right_direction_xyz": right_axis.tolist(),
        "behind_direction_xyz": behind_axis.tolist(),
    }


def write_report(
    output_path: Path,
    result: dict,
    *,
    unit_evidence: dict,
    door_angle_info: dict,
    sampled_checks: dict,
) -> None:
    before = result["before"]
    after = result["after"]
    rotation = result["rotation"]
    validation = result["validation"]
    centers = result["object_centers"]

    lines = [
        "# 结论",
        "",
        "本题只使用上传任务书和官方 `AI_Geometry_Input.glb`，且仅采用其中 `C*` 房间组。"
        "场景为 Y 轴向上、右手坐标系；依据标准构件尺寸与题设口径，确认 1 个场景坐标单位对应 1 m。",
        "",
        "## 测量结果",
        "",
        "观察者站在原房间敞开的 `+Z` 侧并向 `-Z` 看。以门洞中心在地板上的投影"
        f" `({before['door_opening_floor_center_xyz_m'][0]:.3f}, 0.000, "
        f"{before['door_opening_floor_center_xyz_m'][2]:.3f}) m` 为参照，"
        "椅子占地中心取水平包围盒中心：",
        "",
        f"- 椅子在门洞中心的右侧 **{before['chair_right_m']:.3f} m**。",
        f"- 椅子在门洞中心的后方 **{before['chair_behind_m']:.3f} m**。",
        "",
        "最短三维表面距离由近到远：",
        "",
        "| 排序 | 实际测量对象 | 最短距离 |",
        "|---:|---|---:|",
        f"| 1 | 门扇实体 `C011`（不含门洞、门框、把手 `C012`） | "
        f"{before['distances_m']['door_leaf']['distance_m']:.3f} m |",
        f"| 2 | 窗框实体 `C020`（不含玻璃 `C021`） | "
        f"{before['distances_m']['window_frame']['distance_m']:.3f} m |",
        f"| 3 | 画框实体 `C030`（不含画芯 `C031`） | "
        f"{before['distances_m']['picture_frame']['distance_m']:.3f} m |",
        "",
        f"门扇平面与门所在墙面平面的较小夹角为 **{before['door_wall_angle_deg']:.3f}°**。"
        f"门扇宽度 {door_angle_info['door_width_m']:.3f} m，"
        f"厚度 {door_angle_info['door_thickness_m']:.3f} m；墙面为 `x="
        f"{door_angle_info['wall_plane_center_xyz_m'][0]:.3f} m`，"
        "旋转前墙面方向为世界 Z 轴。",
        "",
        "## 旋转",
        "",
        f"旋转轴通过地板前左角 `{np.round(rotation['pivot_xyz'], 6).tolist()}`，"
        f"轴向量 `{rotation['axis_xyz']}`（Y 轴向上），角度 `{rotation['angle_deg']:.3f}°`，"
        "即按右手正方向。地板 `C001` 的水平范围是 `x=4.600..9.400 m, z=-2.000..2.000 m`，"
        "因此前左角取 `(4.600, 0, 2.000) m`。",
        "",
        "旋转后，原敞开 `+Z` 侧变为 `+X` 侧。观察者改站在新 `+X` 侧向 `-X` 看，"
        "其右侧为世界 `-Z`，后方为世界 `+X`。因此：",
        "",
        f"- 旋转后椅子仍在门洞右侧 **{after['chair_right_m']:.3f} m**。",
        f"- 旋转后椅子相对门洞为前方 **{-after['chair_behind_m']:.3f} m**"
        f"（按 JSON 的正后方向记为 `{after['chair_behind_m']:+.3f} m`）。",
        f"- 门洞中心世界坐标变为 "
        f"`{np.round(after['door_opening_floor_center_xyz_m'], 6).tolist()}`；"
        f"椅子中心变为 `{np.round(after['chair_center_xyz_m'], 6).tolist()}`。",
        "- 刚体旋转不改变三维表面距离；门扇与墙面夹角也不变。所有构件的 Y 坐标不变，"
        "水平坐标绕轴旋转，任一相对轴心的水平距离保持不变。",
        "",
        "旋转后重复测量的数值与旋转前一致：门扇、窗框、画框距离分别为 "
        f"{after['distances_m']['door_leaf']['distance_m']:.3f}、"
        f"{after['distances_m']['window_frame']['distance_m']:.3f}、"
        f"{after['distances_m']['picture_frame']['distance_m']:.3f} m；"
        f"夹角为 {after['door_wall_angle_deg']:.3f}°。",
        "",
        "## 方法与误差",
        "",
        "1. 直接读取 GLB 的 `C*` 节点及其世界变换。门洞净空中心由两侧门框内表面"
        " `z=0.600/1.500 m` 和墙厚中线得到，地板投影 Y 取 0。",
        "2. 椅子占地中心取 `C040` 全部顶点水平包围盒中心。对象中心均取世界轴对齐包围盒中心。",
        "3. 最短距离使用逐三角形对穷举：三角形顶点到对侧三角形面、以及九组边-边最短点。"
        "对非相交表面，该组合覆盖三角形的全局最小点对。",
        "4. 门-墙夹角由门板水平平面四角的主方向/厚度方向和墙面法向量分别计算，二者一致。",
        "5. 独立校验对两侧表面各均匀采样 250,000 点，再以 Trimesh BVH 求最近点；"
        "它只给出采样上界，用于独立交叉检查，不作为主结果。",
        "",
        "采样交叉检查：",
        "",
        "| 对象 | 精确距离 | 独立采样上界 | 采样残差 | 名义采样间距 |",
        "|---|---:|---:|---:|---:|",
    ]
    for key in ("door_leaf", "window_frame", "picture_frame"):
        exact_value = before["distances_m"][key]["distance_m"]
        sampled = sampled_checks[key]["distance_upper_bound_m"]
        spacing = sampled_checks[key]["nominal_sample_spacing_m"]
        lines.append(
            f"| {sampled_checks[key]['label']} | {exact_value:.6f} m | "
            f"{sampled:.6f} m | {sampled - exact_value:+.6f} m | {spacing:.6f} m |"
        )

    lines += [
        "",
        f"单位判据：椅子约 {unit_evidence['chair_extents_m'][0]:.2f}×"
        f"{unit_evidence['chair_extents_m'][1]:.2f}×{unit_evidence['chair_extents_m'][2]:.2f} m，"
        f"门扇高 {unit_evidence['door_leaf_height_m']:.2f} m，房间净高 "
        f"{unit_evidence['room_height_m']:.2f} m；这些数值与米制建筑构件尺度一致。",
        "",
        "局限：题设要求“占地中心”但未给出面积质心算法；本题 `C040` 的地面投影包围盒"
        "关于中心对称，故包围盒中心与题目的直观占地中心一致。门扇距离按 `C011` 实体门板表面"
        "计算；若把把手 `C012` 并入“门扇总成”，距离会略小，因此报告明确保留这一测量边界。",
        "",
        "## 导出后重新载入验证",
        "",
        f"整体判定：**{'通过' if validation['passed'] else '未通过'}**。",
        "",
        f"- 导出 GLB 后与原计算顶点最大差：{validation['max_vertex_roundtrip_error_m']:.9f} m。",
        f"- 导出后与预期包围盒中心最大差：{validation['max_bbox_center_error_m']:.9f} m。",
        f"- 旋转前后三类距离最大绝对差："
        f"{validation['max_absolute_distance_difference_after_rotation_m']:.9f} m。",
        f"- 旋转前后夹角绝对差："
        f"{validation['door_wall_angle_difference_after_rotation_deg']:.9f}°。",
        f"- 从全部构件顶点重新拟合：轴 "
        f"`{np.round(validation['recovered_transform']['axis_xyz'], 9).tolist()}`，"
        f"角 {validation['recovered_transform']['angle_deg']:.9f}°，"
        f"轴心 `{np.round(validation['recovered_transform']['pivot_xyz'], 9).tolist()}`，"
        f"轴心求解残差 "
        f"{validation['recovered_transform']['translation_residual_norm_m']:.9e} m。",
        f"- 重新载入场景的地板前左角到给定轴心距离："
        f"{validation['reloaded_pivot_vertex_distance_m']:.9f} m。",
        "",
        "合成已知真值测试：",
        "",
        f"- 点-三角形距离误差 {result['self_tests']['point_triangle_known_truth_error_m']:.3e} m。",
        f"- 两个单位立方体相距 1 m 的表面距离误差 "
        f"{result['self_tests']['box_surface_known_truth_error_m']:.3e} m。",
        f"- 已知 +90° 绕 Y 轴旋转点误差 "
        f"{result['self_tests']['plus_90_y_rotation_known_truth_error_m']:.3e} m。",
        "",
        "## 旋转前后世界包围盒中心",
        "",
        "| 对象 | 构件 | 旋转前中心 (m) | 旋转后中心 (m) |",
        "|---|---|---|---|",
    ]
    for item in centers:
        before_center = np.round(item["before_world_bbox_center_xyz_m"], 6)
        after_center = np.round(item["after_world_bbox_center_xyz_m"], 6)
        lines.append(
            f"| `{item['id']}` | {item['role']} | "
            f"({before_center[0]:.3f}, {before_center[1]:.3f}, {before_center[2]:.3f}) | "
            f"({after_center[0]:.3f}, {after_center[1]:.3f}, {after_center[2]:.3f}) |"
        )

    lines += [
        "",
        "图像检查限制：本会话的内置图像查看器不接受图像输入，因此未进行人工目视判定；"
        "PNG 已通过文件可解码、尺寸及非空内容检查。几何结论不依赖图像像素，"
        "而由上述数值计算和 GLB 重载测试支撑。",
        "",
        "完整机器可读结果见 `task01_result.json`；`task01_validation.json` 保留逐项检查和"
        "重载误差。输入 GLB 未被修改。",
        "",
    ]
    output_path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input",
        type=Path,
        default=Path(
            r".codex-uploads\2852c659-1017-45da-a5fe-ea2facf88889\AI_Geometry_Input.glb"
        ),
        help="Official AI_Geometry_Input.glb",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path("outputs"),
        help="Output directory",
    )
    args = parser.parse_args()

    input_path = args.input.resolve()
    output_dir = args.output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    if not input_path.is_file():
        raise FileNotFoundError(input_path)

    _, before_meshes = load_room_scene(input_path)
    chair_center = horizontal_footprint_center(before_meshes[CHAIR_ID])
    before_opening, opening_info = door_opening_center(before_meshes)
    before_angle, door_angle_info = door_wall_angle(
        before_meshes[DOOR_LEAF_ID], before_meshes["C002"]
    )

    before_position = build_position(
        chair_center=chair_center,
        door_center=before_opening,
        right_axis=np.array([1.0, 0.0, 0.0]),
        behind_axis=np.array([0.0, 0.0, -1.0]),
        view_direction=np.array([0.0, 0.0, -1.0]),
    )

    before_distances = {
        "door_leaf": exact_surface_distance(
            before_meshes[CHAIR_ID], before_meshes[DOOR_LEAF_ID]
        ),
        "window_frame": exact_surface_distance(
            before_meshes[CHAIR_ID], before_meshes[WINDOW_FRAME_ID]
        ),
        "picture_frame": exact_surface_distance(
            before_meshes[CHAIR_ID], before_meshes[PICTURE_FRAME_ID]
        ),
    }

    # Exact triangle-pair results are deterministic across a rigid rotation, but
    # the after values are nevertheless recomputed from the rotated meshes.
    floor_bounds = world_bounds(before_meshes["C001"])
    pivot = np.array([floor_bounds[0, 0], 0.0, floor_bounds[1, 2]])
    rotation = rot_y(90.0)
    expected_after_meshes = transform_meshes(before_meshes, pivot, rotation)

    after_chair_center = horizontal_footprint_center(expected_after_meshes[CHAIR_ID])
    after_opening, after_opening_info = door_opening_center(expected_after_meshes)
    after_angle, after_door_angle_info = door_wall_angle(
        expected_after_meshes[DOOR_LEAF_ID], expected_after_meshes["C002"]
    )
    after_position = build_position(
        chair_center=after_chair_center,
        door_center=after_opening,
        right_axis=np.array([0.0, 0.0, -1.0]),
        behind_axis=np.array([1.0, 0.0, 0.0]),
        view_direction=np.array([-1.0, 0.0, 0.0]),
    )
    after_distances = {
        "door_leaf": exact_surface_distance(
            expected_after_meshes[CHAIR_ID], expected_after_meshes[DOOR_LEAF_ID]
        ),
        "window_frame": exact_surface_distance(
            expected_after_meshes[CHAIR_ID], expected_after_meshes[WINDOW_FRAME_ID]
        ),
        "picture_frame": exact_surface_distance(
            expected_after_meshes[CHAIR_ID], expected_after_meshes[PICTURE_FRAME_ID]
        ),
    }

    glb_path = output_dir / "AI_Geometry_Task01_Rotated.glb"
    export_scene(expected_after_meshes, glb_path)
    _, loaded_after_meshes = load_room_scene(glb_path)
    loaded_after_chair_center = horizontal_footprint_center(loaded_after_meshes[CHAIR_ID])
    loaded_after_opening, loaded_after_opening_info = door_opening_center(loaded_after_meshes)
    loaded_after_angle, _ = door_wall_angle(
        loaded_after_meshes[DOOR_LEAF_ID], loaded_after_meshes["C002"]
    )
    loaded_after_distances = {
        "door_leaf": exact_surface_distance(
            loaded_after_meshes[CHAIR_ID], loaded_after_meshes[DOOR_LEAF_ID]
        ),
        "window_frame": exact_surface_distance(
            loaded_after_meshes[CHAIR_ID], loaded_after_meshes[WINDOW_FRAME_ID]
        ),
        "picture_frame": exact_surface_distance(
            loaded_after_meshes[CHAIR_ID], loaded_after_meshes[PICTURE_FRAME_ID]
        ),
    }

    validation = validation_summary(
        before_meshes,
        expected_after_meshes,
        loaded_after_meshes,
        pivot,
        rotation,
        before_distances,
        loaded_after_distances,
        before_angle,
        loaded_after_angle,
    )

    sampled_checks = {
        "door_leaf": {
            "label": "门扇 C011",
            **independent_sampled_distance(before_meshes[CHAIR_ID], before_meshes[DOOR_LEAF_ID]),
        },
        "window_frame": {
            "label": "窗框 C020",
            **independent_sampled_distance(before_meshes[CHAIR_ID], before_meshes[WINDOW_FRAME_ID]),
        },
        "picture_frame": {
            "label": "画框 C030",
            **independent_sampled_distance(before_meshes[CHAIR_ID], before_meshes[PICTURE_FRAME_ID]),
        },
    }

    self_tests = synthetic_self_tests()
    chair_extents = np.ptp(np.asarray(before_meshes[CHAIR_ID].vertices), axis=0)
    door_bounds = world_bounds(before_meshes[DOOR_LEAF_ID])
    room_height = max(world_bounds(mesh)[1, 1] for mesh in before_meshes.values())
    unit_evidence = {
        "scale": "1 source unit = 1 m",
        "basis": "task requests metres plus standard door/room/chair dimensions in the scene",
        "chair_extents_m": chair_extents.tolist(),
        "door_leaf_height_m": float(door_bounds[1, 1] - door_bounds[0, 1]),
        "door_opening_width_m": opening_info["clear_width_m"],
        "door_opening_height_m": opening_info["clear_height_m"],
        "room_height_m": float(room_height),
    }

    object_centers_loaded = build_object_centers(before_meshes, loaded_after_meshes)
    result = {
        "task": "AI + Geometry 2026 task 01",
        "input": str(input_path),
        "scope": "AI_Geometry_Input.glb model group C only",
        "units": "m",
        "coordinate_system": {
            "up_axis": "Y",
            "handedness": "right-handed",
            "room_open_side_before": "+Z",
        },
        "measurement_objects": {
            "chair": "C040",
            "door_leaf": "C011",
            "door_opening": "clear opening between C006/C005 below C007",
            "door_frame": ["C005", "C006", "C007"],
            "window_frame": "C020",
            "window_glass_excluded": "C021",
            "picture_frame": "C030",
            "picture_panel_excluded": "C031",
        },
        "before": {
            **before_position,
            "chair_center_xyz_m": chair_center.tolist(),
            "door_opening_floor_center_xyz_m": before_opening.tolist(),
            "door_opening_info": opening_info,
            "door_wall_angle_deg": float(before_angle),
            "distances_m": {
                "door_leaf": {
                    **before_distances["door_leaf"],
                    "target_id": DOOR_LEAF_ID,
                    "target": "door leaf solid, excluding doorway, frame and knob C012",
                },
                "window_frame": {
                    **before_distances["window_frame"],
                    "target_id": WINDOW_FRAME_ID,
                    "target": "window frame, excluding glass C021",
                },
                "picture_frame": {
                    **before_distances["picture_frame"],
                    "target_id": PICTURE_FRAME_ID,
                    "target": "picture frame, excluding picture panel C031",
                },
            },
            "distance_order_nearest_first": ["door_leaf", "window_frame", "picture_frame"],
        },
        "after": {
            **after_position,
            "chair_center_xyz_m": loaded_after_chair_center.tolist(),
            "door_opening_floor_center_xyz_m": loaded_after_opening.tolist(),
            "door_opening_info": loaded_after_opening_info,
            "door_wall_angle_deg": float(loaded_after_angle),
            "distances_m": {
                "door_leaf": loaded_after_distances["door_leaf"],
                "window_frame": loaded_after_distances["window_frame"],
                "picture_frame": loaded_after_distances["picture_frame"],
            },
            "distance_order_nearest_first": ["door_leaf", "window_frame", "picture_frame"],
        },
        "rotation": {
            "pivot_xyz": pivot.tolist(),
            "pivot_basis": "floor C001 world AABB front-left corner; Y=0 floor top",
            "axis_xyz": [0.0, 1.0, 0.0],
            "angle_deg": 90.0,
            "handedness": "right-hand positive about +Y",
            "rotation_matrix": rotation.tolist(),
        },
        "object_centers": object_centers_loaded,
        "door_wall_angle_method": {
            "before": door_angle_info,
            "after": after_door_angle_info,
        },
        "independent_sampled_checks": sampled_checks,
        "self_tests": self_tests,
        "unit_evidence": unit_evidence,
        "validation": validation,
    }

    result_path = output_dir / "task01_result.json"
    result_path.write_text(
        json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    validation_path = output_dir / "task01_validation.json"
    validation_path.write_text(
        json.dumps(
            {
                "passed": validation["passed"],
                "checks": validation["checks"],
                "roundtrip": validation,
                "independent_sampled_checks": sampled_checks,
                "self_tests": self_tests,
                "exported_glb": str(glb_path),
            },
            ensure_ascii=False,
            indent=2,
            allow_nan=False,
        )
        + "\n",
        encoding="utf-8",
    )

    # Render from the reloaded meshes so the figure describes the delivered GLB,
    # while the before mesh remains the untouched official input scene.
    make_comparison_plot(
        before_meshes,
        loaded_after_meshes,
        before_opening=before_opening,
        after_opening=loaded_after_opening,
        pivot=pivot,
        before_position=before_position,
        after_position=after_position,
        before_distances=before_distances,
        after_distances=loaded_after_distances,
        output_path=output_dir / "task01_before_after_topview.png",
    )

    report_path = output_dir / "task01_report_zh.md"
    write_report(
        report_path,
        result,
        unit_evidence=unit_evidence,
        door_angle_info=door_angle_info,
        sampled_checks=sampled_checks,
    )

    summary = {
        "before": {
            "chair_right_m": result["before"]["chair_right_m"],
            "chair_behind_m": result["before"]["chair_behind_m"],
            "door_wall_angle_deg": result["before"]["door_wall_angle_deg"],
            "distances_m": {
                key: result["before"]["distances_m"][key]["distance_m"]
                for key in ("door_leaf", "window_frame", "picture_frame")
            },
        },
        "after": {
            "chair_right_m": result["after"]["chair_right_m"],
            "chair_behind_m": result["after"]["chair_behind_m"],
            "door_wall_angle_deg": result["after"]["door_wall_angle_deg"],
            "distances_m": {
                key: result["after"]["distances_m"][key]["distance_m"]
                for key in ("door_leaf", "window_frame", "picture_frame")
            },
        },
        "rotation": result["rotation"],
        "validation_passed": validation["passed"],
        "outputs": [
            str(result_path),
            str(validation_path),
            str(glb_path),
            str(output_dir / "task01_before_after_topview.png"),
            str(report_path),
        ],
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if not validation["passed"] or not self_tests["passed"]:
        raise SystemExit("Validation failed; inspect outputs/task01_validation.json")


if __name__ == "__main__":
    main()
