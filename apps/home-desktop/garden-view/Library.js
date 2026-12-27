// The sample document is append-only by identity. Titles, parentage, layout
// and the Garden capability are independent of a Crux's original content.
function valid(rows) {
    if (!Array.isArray(rows) || !rows.length || !rows[0] || !rows[0].garden ||
        rows[0].parent!==-1 || rows[0].trashed) return false
    return rows.every((r,i)=>{
        if (!r || typeof r.title!=="string" || !r.title.trim()) return false
        if (r.uses && (!Array.isArray(r.uses) ||
            r.uses.some(id=>!Number.isInteger(id) || !rows[id]))) return false
        const seen={}
        while (i!==0) {
            if (!Number.isInteger(i) || seen[i] || !rows[i]) return false
            seen[i]=true
            i=rows[i].parent
            if (!rows[i] || !rows[i].garden) return false
        }
        return true
    })
}
function hidden(rows,i) {
    for (;i>0;i=rows[i].parent) if (rows[i].trashed) return true
    return false
}
function matches(row,q) {
    if (q.startsWith("#")) return q==="#" ? !!row.tags?.length : !!row.tags?.includes(q.slice(1))
    return row.title.toLowerCase().includes(q) ||
        (row.file==="note.txt" && (row.description || "").toLowerCase().includes(q))
}
function members(rows,parent,query="",trash=false,collection="",favorites=false) {
    const ids=[], q=query.toLowerCase().trim()
    rows.forEach((r,i)=>{
        if (!i) return
        if (trash) {
            if (r.trashed && !hidden(rows,r.parent)) ids.push(i)
        } else if (q || collection || favorites) {
            if ((!collection || r.collection===collection) && (!favorites || r.star) &&
                !hidden(rows,i) && matches(r,q)) ids.push(i)
        } else if (r.parent===parent && !r.trashed) ids.push(i)
    })
    return ids.sort((a,b)=>(rows[a].order ?? a)-(rows[b].order ?? b) || a-b)
}
function canNest(rows,i,dst) {
    if (!rows[i] || !rows[dst]?.garden || !i || hidden(rows,i) || hidden(rows,dst) ||
        rows[i].parent===dst) return false
    for (let j=dst;j>=0;j=rows[j].parent) if (j===i) return false
    return true
}
function change(rows,op,i,value) {
    if (!rows[i]) return null
    const next=rows.slice()
    const patch=(k,fields)=>next[k]=Object.assign({},next[k],fields)
    switch(op) {
    case "create":
        if (!rows[i].garden || !value.title.trim()) return null
        next.push(Object.assign({parent:i},value))
        break
    case "rename":
        if (!value.title.trim()) return null
        patch(i,value)
        break
    case "grow":
        if (rows[i].garden) return null
        patch(i,{garden:true})
        break
    case "move":
        if (!canNest(rows,i,value)) return null
        patch(i,{parent:value,order:rows.length+1})
        break
    case "before": {
        const parent=rows[i].parent
        if (!i || i===value || !rows[value] || rows[value].parent!==parent) return null
        const ids=members(rows,parent).filter(j=>j!==i)
        ids.splice(ids.indexOf(value),0,i)
        ids.forEach((j,n)=>patch(j,{order:n}))
        break
    }
    case "layout":
        if (!["Grid","List","Gallery"].includes(value)) return null
        patch(i,{layout:value})
        break
    case "trash":
        if (!i) return null
        patch(i,{trashed:!rows[i].trashed})
        break
    default:return null
    }
    return valid(next)?next:null
}
