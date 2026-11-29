'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parse } = require('../public/geometry-preview.js');
function inspect(file) {const b=fs.readFileSync(file); return parse(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));}
const result=inspect(path.join(__dirname,'../demo/box.glb'));
assert.equal(result.tris.length,12);
assert.deepEqual(result.max.map((v,i)=>v-result.min[i]), [2,3,4]);
assert.throws(()=>parse(new ArrayBuffer(16)));
if(process.argv[2]) {const real=inspect(process.argv[2]);assert(real.tris.length>0); console.log('Official model triangles sampled:',real.tris.length, 'bounds:',real.min,real.max);}
console.log('GLB parser: 3 checks passed');
