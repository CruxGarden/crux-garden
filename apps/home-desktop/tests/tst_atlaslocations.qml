import QtQuick
import QtTest
import "Map.js" as Graph

// Only the current authorized projection can supply an origin. A repeated
// title is deliberately shared by several otherwise unrelated locations.
TestCase {
    name: "AtlasLocations"
    property var rows
    property var owner: ({parseAddress: path => {
        compare(path,"owner-link")
        return {gardenId:"left",cruxId:"a",gateId:"b"}
    }})
    function init() {
        rows=[
            {id:"home"},
            {id:"left",parentId:"home"},
            {id:"right",parentId:"home"},
            {id:"a",title:"Settings",parentId:"left"},
            {id:"b",title:"Settings",parentId:"right"},
            {id:"c",title:"Settings",parentId:"right"},
            {id:"snapshot",version:true,parentId:"a"}
        ]
        Graph.atlasNeighbors(rows,[
            {src:"left",dst:"a",type:"garden",placement:true},
            {src:"a",dst:"b",type:"gate"},
            {src:"a",dst:"c",type:"graft"},
            {src:"a",dst:"snapshot",type:"growth"},
            {src:"a",dst:"left",type:"gate"}
        ])
    }
    function test_parentAndContents() {
        compare(rows[3].neighbors.filter(n=>n.group==="Up").map(n=>n.index),[1])
        compare(rows[4].neighbors.filter(n=>n.group==="Contents").length,0)
        compare(rows[1].neighbors.filter(n=>n.group==="Contents").map(n=>n.index),[3])
        compare(Graph.linkedContext(rows[1],rows[3],owner),null)
        compare(Graph.linkedContext(rows[3],rows[1],owner),null)
        compare(Graph.linkedContext(rows[3],rows[6],owner),null)
    }
    function test_explicitOrigins() {
        compare(Graph.linkedContext(rows[4],rows[3],owner),{gateId:"b"})
        compare(Graph.linkedContext(rows[3],rows[4],owner),null)
        compare(Graph.linkedContext(rows[3],rows[5],owner),{graftId:"a"})
        compare(Graph.linkedContext(rows[5],rows[3],owner),{graftId:"c"})
        compare(Graph.linkedContext(rows[4],rows[5],owner),null)
    }
    function test_combinedAndApps() {
        Graph.atlasNeighbors(rows,[
            {src:"a",dst:"b",type:"gate"},
            {src:"b",dst:"a",type:"graft"}
        ])
        compare(rows[4].neighbors.length,1)
        compare(Graph.linkedContext(rows[4],rows[3],owner),{gateId:"b",graftId:"b"})
        rows[4].role="apps"
        rows[3].pinned=true
        compare(Graph.linkedContext(rows[4],rows[3],owner),{graftId:"b"})
    }
    function test_windowedAddress() {
        rows[3].linkedAddress="owner-link"
        compare(Graph.linkedContext(rows[4],rows[3],owner),{gateId:"b"})
        compare(Graph.linkedContext(rows[5],rows[3],owner),null)
        rows[3].parentId="moved"
        compare(Graph.linkedContext(rows[4],rows[3],owner),null)
    }
}
