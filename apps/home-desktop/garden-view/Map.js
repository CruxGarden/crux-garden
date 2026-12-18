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

// Start on a Fibonacci sphere with no preferred plane. Each relationship
// acts as a spring, including weaker cross-branch references. A fixed root
// and deterministic initial conditions make returning to an edit repeatable.
function settle(rows,prior) {
    // Preserve the established camera frame as new Cruxes grow from a pearl.
    if (prior && prior.length) {
        const next=prior.slice(0,rows.length)
        for (let i=next.length;i<rows.length;++i) {
            const p=next[rows[i].parent] || next[0], a=i*2.399963
            next.push({x:p.x+130*Math.cos(a),y:p.y+130*Math.sin(a),z:p.z+48*Math.sin(2*a)})
        }
        for (let i=1;i<next.length;i++) {
            const p=next[i], b=next[rows[i].parent]
            const d=Math.hypot(p.x-b.x,p.y-b.y,p.z-b.z)
            if (d>310) next[i]={x:b.x+(p.x-b.x)*.48,y:b.y+(p.y-b.y)*.48,z:b.z+(p.z-b.z)*.48}
        }
        return next
    }
    if (rows.length>96) return settle(rows, [{x:0,y:0,z:0}])
    const springs = edges(rows)
    const points = rows.map((_,i) => {
        const a = i*2.399963, z = i ? 1-2*(i-.5)/(rows.length-1) : 0
        const r = i ? Math.sqrt(1-z*z)*155 : 0
        return {x:r*Math.cos(a), y:r*Math.sin(a), z:z*155, vx:0,vy:0,vz:0}
    })
    function pair(a,b,rest,stiffness) {
        const x=b.x-a.x, y=b.y-a.y, z=b.z-a.z
        const length=Math.max(.001,Math.sqrt(x*x+y*y+z*z))
        const force=stiffness ? stiffness*(length-rest) :
            -4700/(length*length+240)-.24*Math.max(0,95-length)
        const f=force/length
        a.vx+=x*f; a.vy+=y*f; a.vz+=z*f
        b.vx-=x*f; b.vy-=y*f; b.vz-=z*f
    }
    for (let step=0;step<360;++step) {
        for (let i=1;i<points.length;++i)
            for (let j=0;j<i;++j) pair(points[i],points[j],0,0)
        for (const e of springs)
            pair(points[e.from],points[e.to],e.link?182:e.from?103:171,e.link?.012:.078)
        for (let i=1;i<points.length;++i) {
            const p=points[i]
            p.vx=(p.vx-p.x*.002)*.79
            p.vy=(p.vy-p.y*.002)*.79
            p.vz=(p.vz-p.z*.002)*.79
            p.x+=p.vx; p.y+=p.vy; p.z+=p.vz
        }
    }
    // Rotate the settled volume as a unit to frame this sample on first open.
    const a=-1.54,b=-.69,c=2.16
    return points.map(p=>{
        const x=p.x*Math.cos(a)+p.z*Math.sin(a), z=p.z*Math.cos(a)-p.x*Math.sin(a)
        const y=p.y*Math.cos(b)-z*Math.sin(b)
        return {x:x*Math.cos(c)-y*Math.sin(c),y:x*Math.sin(c)+y*Math.cos(c),
                z:z*Math.cos(b)+p.y*Math.sin(b)}
    })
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

function project(points, yaw, pitch, scale, cx, cy, time, focus, pull, ids) {
    const ca=Math.cos(yaw), sa=Math.sin(yaw), cb=Math.cos(pitch), sb=Math.sin(pitch)
    const out = new Array(points.length)
    if (!ids) ids=points.map((_,i)=>i)
    for (const i of ids) {
        const p=points[i]
        const x = p.x*ca + p.z*sa, z = p.z*ca - p.x*sa
        const y = p.y + (i ? 3*Math.sin(time*.38+i) : 0)
        const depth = z*cb + y*sb
        const k = 920/(920-Math.min(520,depth))
        out[i]={x:x*k*scale, y:(y*cb-z*sb)*k*scale, z:depth, k:k}
    }
    const dx=cx-out[focus].x*pull, dy=cy-out[focus].y*pull
    for (const i of ids) { out[i].x+=dx; out[i].y+=dy }
    return out
}

// Work in projected screen coordinates. Reserve the lit pearls first, then
// their labels in priority order. A faint background pearl can sit behind text.
function labelSlots(nodes, focus, hover, width, height) {
    const priority=n=>n.id===focus ? 0 : n.id===hover ? 1 : 2
    nodes.sort((a,b)=>priority(a)-priority(b) || a.id-b.id)
    const taken=nodes.map(n=>({x:n.x-n.r,y:n.y-n.r,w:2*n.r,h:2*n.r}))
    const result={}
    for (const n of nodes) {
        const gap=n.r+6, side=n.x<width/2 ? -1 : 1
        const positions=[[-n.w/2,gap],[-n.w/2,-gap-n.h],
                         [side<0 ? -gap-n.w : gap,-n.h/2],
                         [side<0 ? gap : -gap-n.w,-n.h/2]]
        for (const [dx,dy] of positions) {
            const x=n.x+dx, y=n.y+dy
            if (x<0 || y<0 || x+n.w>width || y+n.h>height) continue
            if (taken.some(b=>x<b.x+b.w+4 && x+n.w+4>b.x &&
                              y<b.y+b.h+4 && y+n.h+4>b.y)) continue
            result[n.id]={dx,dy}
            taken.push({x,y,w:n.w,h:n.h})
            break
        }
    }
    return result
}
