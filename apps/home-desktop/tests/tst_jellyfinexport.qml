// Run with MediaLibrary, JellyfinExport, ServiceLabel, ServiceMarks, ControlFrost,
// RouteTransition, RouteMotion and the generated scene's Palettes.js.
import QtQuick
import QtTest
import "Palettes.js" as Palette

Item {
    id:root
    width:720; height:540
    property bool systemStill:true
    property bool immediate:true
    property var host:root
    property var finishColors:Palette.surfaces(Palette.solar(0),0,0,0)
    property var theme:({ink:finishColors.nightSelectedInk, secondary:finishColors.nightAccent,
        panel:finishColors.panel, type:Palette.daylight, family:"Helvetica", radius:24})
    property var rows:[{id:"music",title:"song.mp3",file:"original"},
        {id:"clip",title:"movie.mp4",file:"original"},{id:"other",title:"song.txt",file:"original"},
        {id:"captions",title:"Movie.eng.sdh.srt",file:"original"},
        {id:"unrelated",title:"other.vtt",file:"original"},
        {id:"elsewhere",title:"movie.vtt",file:"original",parent:1}]
    property string revision:"one"
    property bool busy:false
    property bool offline:false
    property bool importing:false
    property bool externalChange:false
    property string command:""
    property var sent:null
    function apply(op,i,v) { command=op; sent=v; busy=true }

    JellyfinExport { id:panel; owner:root }
    MediaLibrary { id:library; owner:root }
    TestCase {
        name:"JellyfinExport"
        when:windowShown
        function cleanup() {
            root.busy=false
            panel.close()
            library.close()
            root.sent=null
            root.revision="one"
            root.command=""
        }
        function test_libraryConsent() {
            root.rows.push({id:"folder",title:"Music folder",garden:true})
            const i=root.rows.length-1
            library.review(i)
            tryCompare(library,"opened",true)
            compare(root.sent.action,"status")
            root.busy=false
            library.received({mediaLibrary:{available:["Music","Videos"]}})
            const share=findChild(library.contentItem,"confirmLibrary")
            verify(!share.visible)
            findChild(library.contentItem,"shareMusic").click()
            verify(share.visible)
            share.click()
            compare(root.sent.action,"share")
            compare(root.sent.folders,["Music"])
            compare(root.sent.consent,"current-and-future")
            root.busy=false
            library.received({mediaLibrary:{folders:["Music"],title:"Music folder",url:"fixture",canMount:true}})
            verify(!share.visible)
            const mount=findChild(library.contentItem,"mountLibrary")
            verify(mount.visible)
            mount.click()
            compare(root.sent.action,"mount")
            root.busy=false
            library.received({mediaLibrary:{folders:["Music"],title:"Music folder",url:"fixture",path:"/example"}})
            verify(!mount.visible)
            findChild(library.contentItem,"revokeLibrary").click()
            compare(root.sent.action,"revoke")
            root.rows.pop()
        }
        function test_destinationsAndCaptions() {
            root.rows.push({id:"folder",title:"Media",garden:true})
            library.review(root.rows.length-1)
            tryCompare(library,"opened",true)
            root.busy=false
            library.received({mediaLibrary:{available:["Music","Videos","Subtitles"]}})
            const captions=findChild(library.contentItem,"shareSubtitles")
            const videos=findChild(library.contentItem,"shareVideos")
            verify(!captions.visible)
            videos.click()
            verify(captions.visible)
            compare(library.selected,["Videos"])
            captions.click()
            compare(library.selected,["Videos","Subtitles"])
            videos.click()
            verify(!captions.visible)
            compare(library.selected,[])
            for (const app of ["kiwix","retroarch"]) {
                findChild(library.contentItem,"library_"+app).click()
                compare(root.sent.app,app)
                compare(root.sent.action,"status")
                compare(library.selected,[])
                root.busy=false
                const group=app==="kiwix" ? "Archives" : "Games"
                library.received({mediaLibrary:{available:[group]}})
                findChild(library.contentItem,"share"+group).click()
                compare(library.selected,[group])
            }
            root.rows.pop()
        }
        function test_libraryPreview() {
            root.rows.push({id:"folder",title:"Media",garden:true})
            library.review(root.rows.length-1)
            tryCompare(library,"opened",true)
            root.busy=false
            library.received({mediaLibrary:{available:["Music","Videos","Subtitles"]}})
            const check=findChild(library.contentItem,"previewLibrary")
            const summary=findChild(library.contentItem,"librarySummary")
            const share=findChild(library.contentItem,"confirmLibrary")
            verify(!check.visible)
            findChild(library.contentItem,"shareVideos").click()
            check.click()
            compare(root.sent.action,"preview")
            compare(root.sent.folders,["Videos"])
            verify(!root.sent.consent)
            verify(!share.enabled)
            root.busy=false
            library.received({mediaLibrary:{preview:{cursor:"next"}}})
            tryVerify(()=>root.sent.cursor==="next")
            root.busy=false
            library.received({mediaLibrary:{preview:{counts:{Videos:5},total:5,skipped:1,other:2,excluded:["TXT"]}}})
            verify(summary.visible)
            verify(summary.text.includes("Videos 5"))
            verify(summary.text.includes("1 skipped"))
            verify(summary.text.includes("TXT"))
            verify(share.enabled)
            findChild(library.contentItem,"shareMusic").click()
            verify(!summary.visible)
            check.click()
            root.busy=false
            library.received({error:"failure"})
            verify(summary.text.includes("Try again"))
            verify(share.enabled)
            check.click()
            compare(check.text,"Cancel check")
            check.click()
            root.busy=false
            library.received({mediaLibrary:{preview:{cursor:"cancelled"}}})
            compare(root.sent.action,"cancelPreview")
            root.busy=false
            library.received({mediaLibrary:{cancelled:true}})
            verify(share.enabled)
            verify(!summary.visible)
            root.rows.pop()
        }
        function test_noImplicitConsent() {
            panel.review([2])
            verify(!panel.visible)
            panel.review([0,1])
            tryCompare(panel,"opened",true)
            const confirm=findChild(panel.contentItem,"confirmMediaCopy")
            verify(!confirm.visible)
            panel.folder="file:///example"
            verify(confirm.visible)
            root.revision="two"
            verify(!confirm.visible)
            compare(root.sent,null)
        }
        function test_selectedTracks() {
            verify(!panel.eligible([3]))
            verify(!panel.eligible([0,3]))
            verify(!panel.eligible([1,4]))
            verify(!panel.eligible([1,5]))
            panel.review([3,1])
            tryCompare(panel,"opened",true)
            panel.folder="file:///example"
            findChild(panel.contentItem,"confirmMediaCopy").click()
            compare(root.sent.ids,["captions","clip"])
        }
        function test_selection() {
            panel.review([0,1])
            tryCompare(panel,"opened",true)
            panel.folder="file:///example"
            const confirm=findChild(panel.contentItem,"confirmMediaCopy")
            confirm.click()
            compare(root.sent.ids,["music","clip"])
            compare(root.sent.url,panel.folder)
            compare(root.sent.consent,"copy-once")
            verify(panel.copying)
            verify(!confirm.visible)
            root.busy=false
            panel.received({copiedMedia:{folders:["Music","Videos"],name:"Saved"}})
            verify(panel.done)
            verify(!confirm.visible)
        }
    }
}
