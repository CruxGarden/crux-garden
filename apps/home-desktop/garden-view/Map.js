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
    rows.forEach((r, i) => {
        if (i) out.push({from:r.parent, to:i, link:false})
        for (const j of r.uses || []) out.push({from:i, to:j, link:true})
    })
    return out
}

// Start on a Fibonacci sphere with no preferred plane. Each relationship
// acts as a spring, including weaker cross-branch references. A fixed root
// and deterministic initial conditions make returning to an edit repeatable.
function settle(rows) {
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

function project(points, yaw, pitch, scale, cx, cy, time, focus, pull) {
    const ca=Math.cos(yaw), sa=Math.sin(yaw), cb=Math.cos(pitch), sb=Math.sin(pitch)
    const out = points.map((p,i) => {
        const x = p.x*ca + p.z*sa, z = p.z*ca - p.x*sa
        const y = p.y + (i ? 3*Math.sin(time*.38+i) : 0)
        const depth = z*cb + y*sb
        const k = 920/(920-depth)
        return {x:x*k*scale, y:(y*cb-z*sb)*k*scale, z:depth, k:k}
    })
    const dx=cx-out[focus].x*pull, dy=cy-out[focus].y*pull
    for (const p of out) { p.x+=dx; p.y+=dy }
    return out
}
