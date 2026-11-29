---
name: geometry-analysis
description: Analyze, measure, edit and verify 3D geometry files using Python and independent numerical tests.
---

1. Inspect available input files. Use `geometry inspect` for scene mesh instances and world-space measurements; do not infer units from raw coordinates alone.
2. Decide on exact or approximate algorithms; establish task tolerances before computing.
3. Use NumPy/SciPy for numerical methods, trimesh for mesh operations, and Shapely for explicitly planar operations. Check installed optional backends before using them.
4. Preserve input files and implement reusable algorithms, not fixed names/coordinates.
5. Validate with an independent calculation and known-truth synthetic inputs; report the residual and failure conditions.
6. Export scripts, results JSON, a Chinese/English Markdown report as requested, and edited GLB to `outputs/`. Use the viewer for human inspection, not as numerical proof.
