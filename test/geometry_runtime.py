import sys
from pathlib import Path
import numpy as np
ROOT=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(ROOT/'runtime'))
from geometry import anonymous_features, inspect_model
result=inspect_model(ROOT/'demo/box.glb')
assert result['mesh_instances']==1
obj=result['objects'][0]
assert obj['watertight'] and obj['winding_consistent']
assert np.allclose(obj['extents'],[2,3,4])
assert np.isclose(obj['volume'],24)
assert np.isclose(obj['area'],52)
print('Geometry Python: 5 checks passed; volume=24, surface area=52')
features=anonymous_features(ROOT/'demo/box.glb')
feature=features['objects'][0]
assert feature['id']=='G001' and 'node' not in feature and 'geometry' not in feature
assert np.isclose(feature['projections']['XZ']['area'],8)
assert np.isclose(feature['projections']['XY']['area'],6)
assert np.isclose(feature['projections']['ZY']['area'],12)
print('Anonymous GLB features: 4 checks passed')
if len(sys.argv)>1:
    result=inspect_model(sys.argv[1]); assert result['mesh_instances']>0
    print('Official input mesh instances:',result['mesh_instances'])
