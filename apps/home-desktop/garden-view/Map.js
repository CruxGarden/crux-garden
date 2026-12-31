// Identity is the original sample index. Only membership changes on a move.
function path(rows, id) {
    const result = []
    for (; id >= 0; id = rows[id].parent) result.unshift(id)
    return result
}

function canMove(rows, id, dst) {
    return id > 0 && id < rows.length && dst >= 0 && dst < rows.length && !!rows[dst].garden && rows[id].parent !== dst
        && !path(rows, dst).includes(id)
}

function tree(rows, open, query) {
    const result = [], matches = [], keep = {}
    query = query.trim().toLowerCase()
    rows.forEach((r, i) => {
        if (query && r.title.toLowerCase().includes(query)) {
            matches.push(i)
            path(rows, i).forEach(j => keep[j] = true)
        }
    })
    function visit(id, depth) {
        if (query && !keep[id]) return
        result.push({id:id, depth:depth})
        if (open[id] || query) rows.forEach((r, i) => {
            if (r.parent === id) visit(i, depth + 1)
        })
    }
    visit(0, 0)
    return {list:result, matches:matches}
}

// The owner supplies placement and cross-links separately. An explicit Gate
// names an origin. It does not move the item or add it to Browse.
function atlasNeighbors(model, edges) {
    const ids=new Map(model.map((node,i)=>[node.id,i]))
    const groups=["Up","Contents","Growth","Origins","Related"]
    for (const node of model) {
        node.parent=ids.get(node.parentId) ?? -1
        node.uses=[]
        node.neighbors=[]
    }
    function connect(from,to,group) {
        const target=model[to]
        const row={group,index:to,id:target.id,title:target.title}
        model[from].neighbors.push(row)
        return row
    }
    // One row per destination, even with both a Gate and a Graft.
    const related=new Map()
    function link(from,to,group,dimension) {
        if (from===to || model[from].parent===to || model[to].parent===from) return
        const pair=from+":"+to
        if (!related.has(pair)) related.set(pair,connect(from,to,group))
        const row=related.get(pair)
        if (group==="Origins") row.group=group
        if (dimension) row[dimension]=model[from].id
    }
    for (const edge of edges) {
        const from=ids.get(edge.src), to=ids.get(edge.dst)
        if (edge.type==="growth") {
            connect(from,to,"Growth"); connect(to,from,"Growth")
        } else if (edge.placement) {
            connect(from,to,"Contents"); connect(to,from,"Up")
        } else {
            model[from].uses.push(to)
            if (edge.type==="gate") {
                link(from,to,"Origins")
                link(to,from,"Related","gateId")
            } else {
                const context=edge.type==="graft" ? "graftId" : ""
                link(from,to,"Related",context)
                link(to,from,"Related",context)
            }
        }
    }
    for (const row of model) row.neighbors.sort((a,b)=>groups.indexOf(a.group)-groups.indexOf(b.group))
    return ids
}

// A paged branch can include the owner's path for this exact focus. The
// reusable complete graph instead carries the authorized edges in both directions.
function linkedContext(source,target,navigation) {
    if (!source?.id || !target?.parentId || target.version || target.id===source.id ||
        target.id===source.parentId || target.parentId===source.id) return null
    if (source.role==="apps" && target.pinned) return {graftId:source.id}
    const context={}
    if (target.linkedAddress) {
        const path=navigation.parseAddress(target.linkedAddress)
        if (path.invalid || path.cruxId!==target.id || path.gardenId!==target.parentId ||
            path.growthId || (path.gateId && path.gateId!==source.id) ||
            (path.graftId && path.graftId!==source.id)) return null
        if (path.gateId) context.gateId=path.gateId
        if (path.graftId) context.graftId=path.graftId
    } else {
        const edge=source.neighbors?.find(link=>link.id===target.id)
        if (edge?.gateId) context.gateId=edge.gateId
        if (edge?.graftId) context.graftId=edge.graftId
    }
    return context.gateId || context.graftId ? context : null
}

function edges(rows) {
    const out = []
    const active=rows.map((r,i)=>path(rows,i).every(k=>!rows[k].trashed))
    rows.forEach((r, i) => {
        if (!active[i]) return
        if (i) out.push({from:r.parent, to:i, link:false})
        for (const j of r.uses || []) if (active[j]) out.push({from:i, to:j, link:true})
    })
    return out
}

// Port of the D3 engine used by force-graph and 3d-force-graph.
// Source revisions and notices in ../licenses/ForceGraph.txt. Use the same
// simulation in both dimensions, with Qt's presentation clock as the timer.
// Only simulate the rendered neighborhood. Even at 80 pearls a direct sum
// needs just 3,160 pairs and avoids allocating a tree on the GUI thread.
function simulation(ids, edges, dimensions, prior) {
    const flat=dimensions===2, points=[], degree=[]
    const nodes=ids.map((id,i)=>{
        const r=10*(flat ? Math.sqrt(i+.5) : Math.cbrt(i+.5))
        const a=i*Math.PI*(3-Math.sqrt(5)), b=i*Math.PI*20/(9+Math.sqrt(221))
        const seed=prior && prior[id]
        const p={
            id, x:seed ? seed.x : flat ? r*Math.cos(a) : r*Math.sin(a)*Math.cos(b),
            y:seed ? seed.y : flat ? r*Math.sin(a) : r*Math.cos(a),
            z:flat ? 0 : seed ? seed.z : r*Math.sin(a)*Math.sin(b),
            vx:0, vy:0, vz:0
        }
        points[id]=p
        degree[id]=0
        return p
    })
    for (const e of edges) { degree[e.from]++; degree[e.to]++ }
    const springs=edges.map(e=>{
        const a=degree[e.from], b=degree[e.to]
        return {source:points[e.from],target:points[e.to],
                bias:a/(a+b), strength:(e.link ? .28 : 1)/Math.min(a,b)}
    })
    return {nodes,points,springs,flat,alpha:1,held:-1,elapsed:0}
}

function stepForce(s) {
    const nodes=s.nodes
    // Both upstream drag handlers raise alphaTarget to .3 until release.
    s.alpha+=((s.held<0 ? 0 : .3)-s.alpha)*.0228
    const charge=(s.flat ? -30 : -60)*s.alpha
    for (const link of s.springs) {
        const a=link.source, b=link.target
        const x=b.x+b.vx-a.x-a.vx, y=b.y+b.vy-a.y-a.vy, z=b.z+b.vz-a.z-a.vz
        const d=Math.sqrt(x*x+y*y+z*z) || 1
        const f=(d-30)/d*s.alpha*link.strength
        const u=f*link.bias, v=f-u
        b.vx-=x*u; b.vy-=y*u; b.vz-=z*u
        a.vx+=x*v; a.vy+=y*v; a.vz+=z*v
    }
    let cx=0,cy=0,cz=0
    for (let i=0;i<nodes.length;i++) {
        const a=nodes[i]
        cx+=a.x; cy+=a.y; cz+=a.z
        for (let j=0;j<i;j++) {
            const b=nodes[j]
            let x=b.x-a.x, y=b.y-a.y, z=b.z-a.z
            // Deterministic symmetry break for coincident drops.
            if (!x && !y && !z) x=1e-6
            const l=x*x+y*y+z*z
            const f=charge/(l<1 ? Math.sqrt(l) : l)
            a.vx+=x*f; a.vy+=y*f; a.vz+=z*f
            b.vx-=x*f; b.vy-=y*f; b.vz-=z*f
        }
    }
    cx/=nodes.length; cy/=nodes.length; cz/=nodes.length
    for (const p of nodes) {
        if (p.id===s.held) { p.vx=p.vy=p.vz=0; continue }
        p.x+=(p.vx*=.6)-cx
        p.y+=(p.vy*=.6)-cy
        p.z+=(p.vz*=.6)-cz
    }
}

// Step at the same rate on 60 and 120 Hz screens. Never replay an entire
// suspension on resume. Stop all force work after cooling.
function advance(s,dt) {
    s.elapsed+=Math.min(dt,.05)*60
    let changed=false
    while (s.elapsed>=1) {
        s.elapsed--
        if (s.held<0 && s.alpha<.001) { s.elapsed=0; break }
        if (s.core) stepCluster(s)
        else stepForce(s)
        changed=true
    }
    return changed
}

function pullNode(s,id,dx,dy,yaw,pitch,scale) {
    // Invert the camera's rotation on the plane through the picked pearl.
    // Keeping its depth fixed preserves the grab offset even in perspective.
    if (s.flat) yaw=pitch=0
    const x=dx/scale, y=dy/scale, z=-y*Math.sin(pitch)
    const p=s.points[id]
    p.x+=x*Math.cos(yaw)-z*Math.sin(yaw)
    p.y+=y*Math.cos(pitch)
    p.z+=x*Math.sin(yaw)+z*Math.cos(yaw)
    s.held=id
    s.alpha=Math.max(s.alpha,.12)
}

// The browser always lists the full collection. Bound the number of live
// shaders and labels independently. Keep neighbors and the root in reach.
function neighborhood(rows,edges,focus,limit) {
    const neighbors=rows.map(()=>[])
    for (const edge of edges) {
        neighbors[edge.from].push(edge.to)
        neighbors[edge.to].push(edge.from)
    }
    const ids=[], included={}
    function add(i) {
        if (!included[i] && ids.length<limit && rows[i] && !rows[i].trashed) {
            included[i]=true
            ids.push(i)
        }
    }
    add(0)
    add(focus)
    for (const edge of edges) if (edge.link) {
        if (edge.from===focus) add(edge.to)
        if (edge.to===focus) add(edge.from)
    }
    for (let k=1;k<ids.length && ids.length<limit;k++)
        neighbors[ids[k]].forEach(add)
    for (let k=0;k<ids.length && ids.length<limit;k++)
        neighbors[ids[k]].forEach(add)
    return {ids:ids.sort((a,b)=>a-b), edges:edges.filter(e=>included[e.from] && included[e.to])}
}

function project(s, yaw, pitch) {
    if (s.flat) yaw=pitch=0
    const ca=Math.cos(yaw), sa=Math.sin(yaw), cb=Math.cos(pitch), sb=Math.sin(pitch)
    const distance=s.core || s.large ? 820 : 270
    const out=[]
    for (const p of s.nodes) {
        const x=p.x*ca+p.z*sa, z=p.z*ca-p.x*sa
        const depth=z*cb+p.y*sb
        const k=distance/(distance-Math.min(distance*5/9,depth))
        out[p.id]={x:x*k, y:(p.y*cb-z*sb)*k, z:depth*3, k}
    }
    return out
}

// Compute a stable starting frame once. Never chase a moving bounding box
// during an orbit, drag or zoom.
function frame(points,ids) {
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity
    for (const i of ids) {
        const p=points[i]
        left=Math.min(left,p.x); right=Math.max(right,p.x)
        top=Math.min(top,p.y); bottom=Math.max(bottom,p.y)
    }
    return {x:(left+right)/2,y:(top+bottom)/2,w:right-left,h:bottom-top}
}

// Choose one opening angle, before showing the scene. Prefer views in
// which pearls are individually pickable and the volume fills the viewport.
// Never change the user's orientation on selection or on a data refresh.
function opening(s,aspect) {
    let best={score:-Infinity}
    const nodes=s.nodes
    const ids=nodes.map(n=>n.id)
    for (let k=0;k<24;k++) {
        const yaw=k*2.399963, pitch=Math.asin((k-12)/14)
        const view=project(s,yaw,pitch), box=frame(view,ids)
        const unit=Math.min(aspect/Math.max(1,box.w),1/Math.max(1,box.h))
        let score=box.w*box.h*unit*unit
        for (let i=1;i<nodes.length;i++) {
            const p=view[nodes[i].id]
            for (let j=0;j<i;j++) {
                const q=view[nodes[j].id]
                const d=((q.x-p.x)**2+(q.y-p.y)**2)*unit*unit
                score-=Math.max(0,1-d/.032)**2
            }
        }
        if (score>best.score) best={score,yaw:yaw%(2*Math.PI),pitch}
    }
    return best
}

// Keep labels off pearls and preserve each side while it still fits during
// an orbit. The selected name takes precedence over background pearls.
function labelSlots(nodes, focus, hover, width, height) {
    const priority=n=>n.id===focus ? 0 : n.id===hover ? 1 : 2
    nodes.sort((a,b)=>priority(a)-priority(b) || a.id-b.id)
    const taken=nodes.map(n=>({x:n.x-n.r,y:n.y-n.r,w:2*n.r,h:2*n.r,dim:n.lit===false}))
    const result={}
    for (const n of nodes) {
        if (n.lit===false) continue
        const gap=n.r+6, side=n.x<width/2 ? -1 : 1
        const positions=[[-n.w/2,gap],[-n.w/2,-gap-n.h],
                         [side<0 ? -gap-n.w : gap,-n.h/2],
                         [side<0 ? gap : -gap-n.w,-n.h/2],
                         [gap,gap],[-gap-n.w,gap],[gap,-gap-n.h],[-gap-n.w,-gap-n.h]]
        for (let k=-1;k<positions.length;k++) {
            const choice=k<0 ? n.previous : k
            if (!positions[choice]) continue
            const [dx,dy]=positions[choice]
            const x=n.x+dx, y=n.y+dy
            if (x<0 || y<0 || x+n.w>width || y+n.h>height) continue
            if (taken.some(b=>(!b.dim || priority(n)>1) && x<b.x+b.w+4 && x+n.w+4>b.x &&
                              y<b.y+b.h+4 && y+n.h+4>b.y)) continue
            result[n.id]={dx,dy,choice}
            taken.push({x,y,w:n.w,h:n.h})
            break
        }
    }
    return result
}

// Keep the expensive force calculation on the branching structure. Each
// terminal item still has its own position and hit target. Layout and colour
// are independent of selection, so inspecting a leaf doesn't reshuffle Home.
function topology(rows,edges,limit) {
    if (rows.length<=limit || rows.length>1536) return null
    const children=rows.map(()=>[]), ids=[0]
    for (const e of edges) if (!e.link) children[e.from].push(e.to)
    for (let k=0;k<ids.length;k++) for(const child of children[ids[k]]) ids.push(child)
    if (ids.length<=limit) return null
    const hubs=ids.filter(i=>children[i].length || rows[i].role)
    if (!hubs.length || hubs.length>128) return null
    const hubSet=new Set(hubs)
    return {ids,edges,children,hubs,topic:!!rows[0]?.topic,hubEdges:edges.filter(e=>hubSet.has(e.from)&&hubSet.has(e.to))}
}

function settle(sim,steps,warmup) {
    if (steps && warmup && warmup.settle(sim,steps)) return
    for (let n=0;n<steps;n++) stepForce(sim)
}

function clustered(graph,dimensions,seed,warmup) {
    const core=simulation(graph.hubs,graph.hubEdges,dimensions,seed)
    core.large=true
    settle(core,72,warmup)
    const points=core.points.slice(), nodes=core.nodes.slice(), leaves=[]
    for (const id of graph.hubs) {
        const parent=points[id]
        const group=graph.children[id].filter(i=>!points[i])
        group.forEach((i,j)=>{
            // A small topic opens as a shallow crown around a single anchor.
            // Larger sets use the normal spiral or spherical distribution.
            const crown=graph.topic && group.length<=12
            const a=crown ? (j+.5)*2*Math.PI/group.length + .14 : j*Math.PI*(3-Math.sqrt(5))+id
            const z=core.flat ? 0 : crown ? .34*Math.sin(2*a) : 1-2*(j+.5)/group.length
            const wide=group.length>24
            const r=crown ? 34 : core.flat ? (wide ? 13 : 6)*Math.sqrt(j+2) :
                wide ? 12*Math.sqrt(group.length) : 18*Math.max(1,Math.cbrt(group.length/14))
            const t=r*Math.sqrt(1-z*z)
            const dx=t*Math.cos(a), dy=t*Math.sin(a), dz=r*z
            const p={id:i,x:parent.x+dx,y:parent.y+dy,z:parent.z+dz,
                     dx,dy,dz,parent,vx:0,vy:0,vz:0}
            nodes.push(p)
            points[i]=p
            leaves.push(p)
        })
    }
    core.alpha=0
    return {core,nodes,points,leaves,flat:core.flat,alpha:0,held:-1,elapsed:0}
}

function stepCluster(s) {
    s.alpha=s.held<0 ? s.alpha*.93 : .12
    s.core.held=s.held
    if (s.held>=0 && !s.points[s.held].parent) s.core.alpha=Math.max(.12,s.core.alpha)
    if (s.core.alpha>.001) {
        stepForce(s.core)
        s.alpha=Math.max(s.alpha,s.core.alpha)
    }
    for(const p of s.leaves) {
        if(p.id===s.held) { p.vx=p.vy=p.vz=0; continue }
        p.x+=(p.vx=.65*p.vx+.09*(p.parent.x+p.dx-p.x))
        p.y+=(p.vy=.65*p.vy+.09*(p.parent.y+p.dy-p.y))
        p.z+=(p.vz=.65*p.vz+.09*(p.parent.z+p.dz-p.z))
    }
}

function detailIds(graph,current,matches,limit) {
    const ids=new Set([current])
    for (const e of graph.edges) {
        if (e.to===current && !e.link) ids.add(e.from)
    }
    for (const e of graph.edges) {
        if (ids.size>=limit) break
        if (e.link && (e.to===current || e.from===current)) ids.add(e.to===current ? e.from : e.to)
    }
    for (const i of matches || graph.children[current] || []) {
        if(ids.size>=limit) break
        if (graph.ids.includes(i)) ids.add(i)
    }
    return Array.from(ids)
}

function closest(points,x,y,radius) {
    let hit=-1, best=radius*radius
    for (let i=0;i<points.length;i++) {
        const p=points[i]
        if (!p) continue
        const dx=p.x-x,dy=p.y-y,d=dx*dx+dy*dy
        if (d<best) { hit=i; best=d }
    }
    return hit
}
