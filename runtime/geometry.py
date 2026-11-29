#!/usr/bin/env python3
"""Inspect mesh instances and extract anonymous GLB geometry features."""
import argparse
import io
import json
from pathlib import Path
import struct

import numpy as np
import trimesh


def mesh_instances(scene):
    for node in sorted(scene.graph.nodes_geometry):
        transform, name = scene.graph[node]
        mesh = scene.geometry[name].copy()
        if not isinstance(mesh, trimesh.Trimesh):
            continue
        mesh.apply_transform(transform)
        mesh.merge_vertices(merge_tex=True, merge_norm=True)
        mesh.remove_unreferenced_vertices()
        if len(mesh.faces):
            yield node, name, mesh


def inspect_model(path):
    scene = trimesh.load_scene(str(path), process=False)
    objects = []
    for node, name, mesh in mesh_instances(scene):
        closed = bool(mesh.is_watertight)
        oriented = bool(mesh.is_winding_consistent)
        solid = bool(mesh.is_volume)
        objects.append(dict(node=str(node), geometry=str(name),
                            vertices=len(mesh.vertices), faces=len(mesh.faces),
                            bounds=mesh.bounds.tolist(), extents=mesh.extents.tolist(),
                            area=float(mesh.area), watertight=closed,
                            winding_consistent=oriented,
                            volume=float(mesh.volume) if solid else None,
                            center_of_mass=mesh.center_mass.tolist() if solid else None))
    return dict(file=Path(path).name, units='source coordinates; confirm physical units separately',
                mesh_instances=len(objects), objects=objects)


def embedded_glb(path):
    data = Path(path).read_bytes()
    if len(data) < 20:
        raise ValueError('Invalid GLB header')
    magic, version, total, json_size, chunk_type = struct.unpack('<4sIII4s', data[:20])
    if magic != b'glTF' or version != 2 or total != len(data) or chunk_type != b'JSON' or not 0 < json_size <= len(data) - 20:
        raise ValueError('Invalid GLB header')
    header = json.loads(data[20:20 + json_size].rstrip(b'\x00 '))
    for field in ('buffers', 'images'):
        for entry in header.get(field, []):
            uri = entry.get('uri')
            if uri is not None and not uri.startswith('data:'):
                raise ValueError('External GLB resources are not supported')
    return trimesh.load_scene(io.BytesIO(data), file_type='glb', process=False, skip_materials=True)


def ring_coordinates(ring):
    return np.asarray(ring.coords)[:-1].round(5).tolist()


def projection(mesh, axes):
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    triangles = np.round(mesh.triangles[:, :, axes], 5)
    coverage = unary_union([polygon for polygon in map(Polygon, triangles) if polygon.area > 1e-10])
    outline = coverage.simplify(0.0003, preserve_topology=True)
    parts = [outline] if outline.geom_type == 'Polygon' else outline.geoms
    return {
        'area': round(coverage.area, 6),
        'polygons': [
            {'outer': ring_coordinates(poly.exterior), 'holes': [ring_coordinates(ring) for ring in poly.interiors]}
            for poly in parts if poly.geom_type == 'Polygon' and poly.area > 1e-7
        ],
    }


def anonymous_features(path):
    scene = embedded_glb(path)
    meshes = sorted((mesh for _, _, mesh in mesh_instances(scene)), key=lambda mesh: tuple(mesh.bounds.ravel()))
    objects = []
    for index, mesh in enumerate(meshes, 1):
        objects.append({
            'id': f'G{index:03}',
            'bounds_xyz': mesh.bounds.round(5).tolist(),
            'faces': len(mesh.faces),
            'surface_area': round(float(mesh.area), 6),
            'volume': round(float(mesh.volume), 6) if mesh.is_volume else None,
            'components': [{'faces': len(part.faces), 'bounds_xyz': part.bounds.round(5).tolist()}
                           for part in mesh.split(only_watertight=False)],
            'projections': {plane: projection(mesh, axes) for plane, axes in {'XZ': (0, 2), 'XY': (0, 1), 'ZY': (2, 1)}.items()},
        })
    return {'coordinates': 'World-space XYZ. Projection point order matches the plane label.',
            'units': 'Source coordinates. Confirm units and orientation from the input.',
            'outline_simplification': 0.0003, 'mesh_instances': len(objects), 'objects': objects}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest='action', required=True)
    for name in ('inspect', 'features'):
        command = sub.add_parser(name)
        command.add_argument('model')
        command.add_argument('--output', type=Path)
    args = p.parse_args()
    result = inspect_model(args.model) if args.action == 'inspect' else anonymous_features(args.model)
    json_format = {'indent': 2} if args.action == 'inspect' else {'separators': (',', ':')}
    text = json.dumps(result, ensure_ascii=False, allow_nan=False, **json_format)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(text+'\n', encoding='utf-8')
    else:
        print(text)

if __name__ == '__main__':
    main()
