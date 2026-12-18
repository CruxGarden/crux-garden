import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const dir = 'apps/home-desktop/garden-view/';
const rows = JSON.parse(readFileSync(dir + 'sample.json'));
const g = runInNewContext(readFileSync(dir + 'Map.js', 'utf8') +
  '\n;({path,tree,edges,canMove,settle,project})');
test('tree is connected and references point to existing Cruxes', () => {
  for (const [id, row] of rows.entries()) {
    if (id) assert.ok(rows[row.parent].garden && row.parent < id);
    for (const target of row.uses ?? []) assert.ok(rows[target] && target !== id);
  }
  assert.equal(g.tree(rows, rows.map(() => true), '').list.length, rows.length);
  assert.deepEqual([...g.tree(rows, {}, 'ESTUARY').matches], [25]);
  assert.equal(g.tree(rows, {}, 'absent').list.length, 0);
});
test('moves reject the root, cycles, unchanged parents and non-Gardens', () => {
  for (const [a,b] of [[0,1],[6,10],[6,6],[2,1],[2,7]]) assert.equal(g.canMove(rows,a,b),false);
  assert.ok(g.canMove(rows,2,11));
});
test('the 3D layout is repeatable and an orbit changes depth', () => {
  const points = g.settle(rows);
  assert.deepEqual(points, g.settle(rows));
  for (let i=0;i<80;i++) {
    const view = g.project(points, i/12, .3, 1, 500, 400, i/10, 0, 0);
    assert.ok(view.every(p => Number.isFinite(p.x+p.y+p.z) && p.k>0));
    assert.equal(view[0].x,500);
    assert.equal(view[0].y,400);
    if(i===30) assert.notEqual(view[1].z,points[1].z);
  }
});
test('all leaf selections have artwork, content and a type', () => {
  for (const row of rows.filter(x=>!x.garden)) {
    assert.ok([3,5,10,11,12].includes(row.art));
    assert.ok(row.type && row.description);
  }
});
test('the settled map has significant depth in every direction', () => {
  const points = g.settle(rows);
  for (const axis of ['x','y','z']) {
    assert.ok(Math.max(...points.map(p=>p[axis])) > 100);
    assert.ok(Math.min(...points.map(p=>p[axis])) < -100);
  }
});

const lib = runInNewContext(readFileSync(dir + 'Library.js','utf8') +
  '\n;({valid,change,hidden,members,canNest})');
test('promotion retains content and only an explicit Garden accepts children',()=>{
  assert.equal(lib.valid(rows),true);
  assert.equal(lib.change(rows,'move',7,2),null);
  const garden=lib.change(rows,'grow',2);
  assert.equal(garden[2].description,rows[2].description);
  assert.equal(garden[2].type,'Film');
  const moved=lib.change(garden,'move',7,2);
  assert.equal(moved[7].parent,2);
  assert.equal(lib.change(moved,'move',1,2),null);
  assert.equal(lib.valid(moved.map((r,i)=>i===1?{...r,parent:2}:r)),false);
  assert.equal(rows[7].parent,6);
});
test('manual order, independent layouts and a whole branch in Trash',()=>{
  const ordered=lib.change(rows,'before',5,2);
  assert.deepEqual([...lib.members(ordered,1)],[5,2,3,4]);
  const gallery=lib.change(ordered,'layout',1,'Gallery');
  assert.equal(gallery[1].layout,'Gallery');
  assert.equal(gallery[6].layout,undefined);
  const gone=lib.change(gallery,'trash',6);
  assert.deepEqual([...lib.members(gone,0,'',true)],[6]);
  assert.equal(lib.hidden(gone,7),true);
  assert.equal(lib.members(gone,0,'Tidal').length,0);
  assert.ok(g.edges(gone).every(e=>e.to!==7 && e.from!==7));
  const back=lib.change(gone,'trash',6);
  assert.deepEqual([...lib.members(back,0,'Tidal')],[7]);
});
test('a large Garden keeps the full list while the map bounds visible nodes and links',()=>{
  const many=rows.concat(Array.from({length:997},(_,i)=>({parent:1,title:String(i),uses:[7]})));
  const {neighborhood}=runInNewContext(readFileSync(dir+'Map.js','utf8')+';({neighborhood})');
  const edges=g.edges(many), points=g.settle(many);
  for(const max of [36,80]) {
    const {ids,edges:shown}=neighborhood(many,edges,999,max);
    assert.equal(ids.length,max);
    for(const id of [0,1,7,999]) assert.ok(ids.includes(id));
    assert.ok(shown.every(e=>ids.includes(e.from) && ids.includes(e.to)));
    const projected=g.project(points,0,0,1,200,200,0,999,.78,ids);
    assert.equal(projected.filter(Boolean).length,max);
    assert.ok(ids.every(i=>Number.isFinite(projected[i].x)));
  }
  assert.equal(lib.members(many,1).length,1001);
});
