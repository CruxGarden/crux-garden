import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const dir = 'apps/home-desktop/garden-view/';
const rows = JSON.parse(readFileSync(dir + 'sample.json'));
const g = runInNewContext(readFileSync(dir + 'Map.js', 'utf8') +
  '\n;({path,tree,edges,canMove,simulation,project,frame,pullNode,advance})');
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
function settled(dim, ids=rows.map((_,i)=>i), edges=g.edges(rows)) {
  const s=g.simulation(ids,edges,dim);
  for(let n=0;n<360;n++) g.advance(s,1/60);
  return s;
}
test('both force layouts settle deterministically and stop working when cold', () => {
  for (const dim of [2,3]) {
    const layout=settled(dim);
    assert.deepEqual(layout,settled(dim));
    assert.equal(g.advance(layout,1/60),false);
    const view=g.project(layout,1,.3);
    const bounds=g.frame(view,layout.nodes.map(n=>n.id));
    assert.ok(bounds.w>50 && bounds.h>50);
    assert.ok(view.every(p=>Number.isFinite(p.x+p.y+p.z) && p.k>0));
    if(dim===2) {
      assert.deepEqual(view,g.project(layout,0,0));
      assert.ok(view.every(p=>p.z===0 && p.k===1));
    } else {
      for(const axis of ['x','y','z']) {
        assert.ok(Math.max(...layout.nodes.map(p=>p[axis]))>25);
        assert.ok(Math.min(...layout.nodes.map(p=>p[axis]))<-25);
      }
      assert.notEqual(view[1].z,g.project(layout,0,0)[1].z);
    }
  }
});
test('drag pins to the pointer in either view, wakes neighbors and releases without editing',()=>{
  const before=JSON.stringify(rows);
  for(const dim of [2,3]) {
    const layout=settled(dim);
    const [yaw,pitch,unit]=[.72,-.4,4];
    const screen=()=>g.project(layout,yaw,pitch);
    const old=screen()[1], neighbor=screen()[2];
    g.pullNode(layout,1,45,-74,yaw,pitch,unit*old.k);
    for(let i=0;i<35;i++) g.advance(layout,1/60);
    const now=screen()[1];
    assert.ok(Math.abs((now.x-old.x)*unit-45)<1e-6);
    assert.ok(Math.abs((now.y-old.y)*unit+74)<1e-6);
    assert.ok(Math.abs(now.z-old.z)<1e-6);
    assert.notDeepEqual(neighbor,screen()[2]);
    layout.held=-1;
    g.advance(layout,1/60);
    assert.notDeepEqual(now,screen()[1]);
  }
  assert.equal(JSON.stringify(rows),before);
});
test('force clock is independent of refresh rate and a pause cannot queue unbounded work',()=>{
  const make=()=>g.simulation(rows.map((_,i)=>i),g.edges(rows),3);
  const a=make(),b=make();
  for(let i=0;i<60;i++) g.advance(a,1/60);
  for(let i=0;i<120;i++) g.advance(b,1/120);
  assert.deepEqual(a,b);
  g.advance(a,60);
  g.advance(b,.05);
  assert.deepEqual(a,b);
});
test('all leaf selections have artwork, content and a type', () => {
  for (const row of rows.filter(x=>!x.garden)) {
    assert.ok([3,5,10,11,12].includes(row.art));
    assert.ok(row.type && row.description);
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
  const edges=g.edges(many);
  for(const max of [36,80]) {
    const {ids,edges:shown}=neighborhood(many,edges,999,max);
    assert.equal(ids.length,max);
    for(const id of [0,1,7,999]) assert.ok(ids.includes(id));
    assert.ok(shown.every(e=>ids.includes(e.from) && ids.includes(e.to)));
    const projected=g.project(settled(3,ids,shown),0,0);
    assert.equal(projected.filter(Boolean).length,max);
    assert.ok(ids.every(i=>Number.isFinite(projected[i].x)));
  }
  assert.equal(lib.members(many,1).length,1001);
});

test('the placement tree matches upstream d3-force-3d in both dimensions',()=>{
  // Reference 268a55c, link -> charge (theta 0) -> center, decay .0228,
  // 55 steps. Omit Crux-specific Grafts with their weaker link strengths.
  const expected=[[2,-95.630845695,-55.833036782,0],[3,-93.503467827,-35.145917506,56.222468579]];
  for(const [dim,x,y,z] of expected) {
    const s=g.simulation(rows.map((_,i)=>i),g.edges(rows).filter(e=>!e.link),dim);
    for(let i=0;i<55;i++) g.advance(s,1/60);
    const p=s.points[7];
    assert.ok(Math.hypot(p.x-x,p.y-y,p.z-z)<1e-6);
  }
});

test('large map projects every visible identity while bounding forces and labels',()=>{
  const {topology,clustered,detailIds,closest}=runInNewContext(readFileSync(dir+'Map.js','utf8')+
    ';({topology,clustered,detailIds,closest})');
  const many=[{parent:-1,garden:true}];
  for(let i=0;i<100;i++) many.push({parent:i<10?0:1+i%10,garden:true});
  for(let i=0;i<900;i++) many.push({parent:11+i%90});
  many.push({parent:1,trashed:true},{parent:1001});
  many[999].uses=[10];
  const graph=topology(many,g.edges(many),80);
  assert.equal(graph.ids.length,1001);
  assert.equal(graph.hubs.length,101);
  assert.equal(detailIds(graph,0,graph.ids,32).length,32);
  assert.deepEqual([...detailIds(graph,999,null,32)],[999,many[999].parent,10]);
  for(const dim of [2,3]) {
    const sim=clustered(graph,dim);
    assert.equal(sim.core.nodes.length,101);
    const points=g.project(sim,.4,.3);
    assert.equal(points.filter(Boolean).length,1001);
    for(const id of graph.ids) assert.ok(Number.isFinite(points[id].x));
    const target=points[999];
    assert.equal(closest(points,target.x,target.y,8),999);
    assert.equal(closest(points,1e6,1e6,8),-1);
    g.pullNode(sim,999,40,30,.4,.3,target.k);
    g.advance(sim,1/60);
    assert.ok(Math.abs(g.project(sim,.4,.3)[999].x-target.x-40)<.001);
    sim.held=-1;
    for(let i=0;i<100;i++)g.advance(sim,1/60);
    assert.ok(Math.abs(g.project(sim,.4,.3)[999].x-target.x)<.01);
    assert.equal(g.advance(sim,1/60),false);
  }
  const deep=Array.from({length:200},(_,i)=>({parent:i-1}));
  assert.equal(topology(deep,g.edges(deep),80),null);
});
