"""Recheck Task 01 with room-relative axes, then exercise controlled changes."""

import argparse
import json
from pathlib import Path

import numpy as np

from solve_blind import door_wall_angle, exact_surface_distance, load_room_scene, rot_y


EVIDENCE = Path(__file__).resolve().parent / 'evidence'
UP = np.array([0., 1., 0.])
LENGTH_LIMIT = 0.001
ANGLE_LIMIT = 0.1


def interval(mesh, axis):
    along = np.asarray(mesh.vertices) @ axis
    return np.array([along.min(), along.max()])


def room_axes(meshes):
    floor_center = np.asarray(meshes['C001'].bounds).mean(axis=0)
    rear_center = np.asarray(meshes['C003'].bounds).mean(axis=0)
    behind = rear_center - floor_center
    behind[1] = 0.
    if np.linalg.norm(behind) < 1e-9:
        raise ValueError('Unable to identify the room direction from floor and rear wall')
    behind /= np.linalg.norm(behind)
    return np.cross(behind, UP), behind


def offsets(meshes):
    right, behind = room_axes(meshes)
    inner_face = interval(meshes['C002'], right)[1]
    jambs = sorted((interval(meshes[node], behind) for node in ('C005', 'C006')), key=lambda span: span[0])
    door_depth = (jambs[0][1] + jambs[1][0]) / 2.
    return {
        'chair_right': float(interval(meshes['C040'], right).mean() - inner_face),
        'chair_behind': float(interval(meshes['C040'], behind).mean() - door_depth),
    }


def measure(meshes):
    return {
        **offsets(meshes),
        **{role: distance(meshes['C040'], meshes[node]) for role, node in
           [('door_leaf', 'C011'), ('window_frame', 'C020'), ('picture_frame', 'C030')]},
        'door_angle': door_wall_angle(meshes['C011'], meshes['C002'])[0],
    }


def distance(a, b):
    return exact_surface_distance(a, b)['distance_m']


def affine_scene(meshes, yaw=0., scale=1., translation=(0., 0., 0.)):
    transform = np.eye(4)
    transform[:3, :3] = rot_y(yaw) * scale
    transform[:3, 3] = translation
    return {name: mesh.copy().apply_transform(transform) for name, mesh in meshes.items()}


def compare(actual, expected):
    checks = {}
    for key, value in expected.items():
        bound = ANGLE_LIMIT if key == 'door_angle' else LENGTH_LIMIT
        error = abs(actual[key] - value)
        checks[key] = {'actual': actual[key], 'expected': value, 'absolute_error': error,
                       'limit': bound, 'passed': bool(np.isfinite(error) and error <= bound)}
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True, help='Official original GLB')
    parser.add_argument('--exported', type=Path, default=EVIDENCE / 'AI_Geometry_Task01_Rotated.glb')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    reference = json.loads((EVIDENCE / 'answer-comparison.json').read_text(encoding='utf-8'))
    expected = {entry['key']: entry['expected'] for entry in reference['measurements']}
    _, room = load_room_scene(args.input)
    _, exported = load_room_scene(args.exported)
    base = measure(room)
    scaled = {key: (value if key == 'door_angle' else value * 1.25) for key, value in base.items()}
    chair = dict(room)
    right, behind = room_axes(room)
    chair['C040'] = chair['C040'].copy().apply_translation(.20 * right + .15 * behind)
    checks = {
        'official_input': compare(base, expected),
        'reloaded_90_degree_export': compare(measure(exported), expected),
        'world_yaw_37_deg_and_translation': compare(measure(affine_scene(room, yaw=37., translation=(2.5, .4, -1.3))), base),
        'uniform_scale_1_25': compare(measure(affine_scene(room, scale=1.25)), scaled),
        'chair_translation': compare(offsets(chair), {'chair_right': base['chair_right'] + .20,
                                                       'chair_behind': base['chair_behind'] + .15}),
    }
    all_checks = [row for case in checks.values() for row in case.values()]
    report = {'checks_passed': sum(row['passed'] for row in all_checks), 'checks_total': len(all_checks), 'cases': checks}
    text = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    if args.output:
        args.output.write_text(text, encoding='utf-8')
    else:
        print(text, end='')
    raise SystemExit(0 if all(row['passed'] for row in all_checks) else 1)


if __name__ == '__main__':
    main()
