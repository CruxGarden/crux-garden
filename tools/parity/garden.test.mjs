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
