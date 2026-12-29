pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls as C
import "BuilderFormat.js" as Format

FocusScope {
    id: preview
    objectName: "builderPreview"
    required property var host
    required property string kind
    required property string title
    required property string body
    readonly property var document: Format.parse(kind,title,body)
    readonly property string problem: document.problem || ""
    readonly property string html: !problem && kind==="website" ? Format.page(title,document.sections) : ""
    readonly property var questions: document.questions || []
    property int number: 0
    property int score: 0
    property string pick: ""
    readonly property var answers: question ? Format.shuffled(question.answers) : []
    readonly property var question: questions[number]
    readonly property bool finished: questions.length>0 && number>=questions.length
    readonly property bool correct: !!pick && pick===question?.answers[0]

    function restart() {
        player.restart()
        number=0
        score=0
        startQuestion()
        article.positionViewAtBeginning()
    }
    function startQuestion() {
        pick=""
        game.contentY=0
    }
    function takeFocus() {
        if (player.visible) { player.focusFirst(); return }
        const item=finished ? again : pick ? nextButton : options.itemAt(0)
        if (game.visible && item) item.forceActiveFocus(Qt.TabFocusReason)
        else article.forceActiveFocus(Qt.TabFocusReason)
    }
    onDocumentChanged: restart()
    Component.onCompleted: restart()
    RouteMotion { id:motion; kind:RouteMotion.Page }

    component Copy: Text {
        width:parent.width
        color:preview.host.ink
        font.family:outfitFamily
        font.pixelSize:preview.host.sky.chatText
        textFormat:Text.PlainText
        wrapMode:Text.Wrap
    }
    ListView {
        id:article
        objectName:"builderArticle"
        anchors.fill:parent
        visible:!game.visible && !player.visible
        clip:true
        boundsBehavior:Flickable.StopAtBounds
        C.ScrollBar.vertical:C.ScrollBar {}
        model:preview.document.sections || []
        spacing:12
        header:Copy {
            width:article.width-12
            font.pixelSize:preview.host.sky.topicTitle
            text:preview.problem || preview.title.trim()
            bottomPadding:14
        }
        delegate:Copy {
            required property var modelData
            width:article.width-12
            text:modelData.text
            topPadding:modelData.heading ? 12 : 0
            font.pixelSize:modelData.heading ? preview.host.sky.topicTitle : preview.host.sky.chatText
        }
        function scrollBy(delta) {
            contentY=Math.max(originY,Math.min(originY+contentHeight-height,contentY+delta))
        }
        Keys.onUpPressed:scrollBy(-48)
        Keys.onDownPressed:scrollBy(48)
    }
    component Choice: C.Button {
        id:control
        width:parent.width
        height:Math.max(44,implicitHeight)
        horizontalPadding:18
        verticalPadding:10
        Accessible.name:text
        Keys.onReturnPressed:event=>{ if (!event.isAutoRepeat) click() }
        Keys.onEnterPressed:event=>{ if (!event.isAutoRepeat) click() }
        background:ControlFrost {
            id:surface
            mood:preview.host.finishColors
            bright:false; resting:true; chosen:control.checked
            keyboard:control.visualFocus; hovered:control.hovered; pressed:control.down
            radius:Math.min(height/2,preview.host.sky.sheetRadius)
        }
        contentItem:Copy {
            text:control.text
            color:surface.ink
            horizontalAlignment:Text.AlignHCenter
        }
        onActiveFocusChanged:if (activeFocus) Qt.callLater(player.visible ? player.reveal : game.reveal,control)
    }
    // Each launch owns its state. Page turns keep scores and checks, but
    // playing a project never writes to the author's Library note.
    Flickable {
        id:player
        objectName:"builderPlayer"
        anchors.fill:parent
        clip:true
        visible:!!preview.document.pages
        boundsBehavior:Flickable.StopAtBounds
        contentWidth:width
        contentHeight:sheet.implicitHeight
        C.ScrollBar.vertical:C.ScrollBar {}
        property int page:0
        property var history:[]
        property var values:({})
        readonly property var current:preview.document.pages?.[page]
        function restart() {
            page=0; history=[]; values={}; contentY=0
        }
        function setValue(key,value) {
            values[key]=value
            valuesChanged()
        }
        function turn(index) {
            const next=index<0 ? history[history.length-1] : index
            history=index<0 || next===history[history.length-1] ? history.slice(0,-1) : history.concat(page).slice(-32)
            page=next
            contentY=0
            motion.replay()
            Qt.callLater(focusFirst)
        }
        function focusFirst() {
            if (!visible) return
            for (let i=0;i<blocks.count;++i) {
                const control=blocks.itemAt(i)?.first
                if (control) { control.forceActiveFocus(Qt.TabFocusReason); return }
            }
            if (previous.visible) previous.forceActiveFocus(Qt.TabFocusReason)
        }
        function reveal(item) {
            if (!item || !item.activeFocus) return
            const y=item.mapToItem(sheet,0,0).y
            if (y<contentY) contentY=y
            else if (y+item.height>contentY+height) contentY=Math.min(y,y+item.height-height)
        }
        function step(control,delta) {
            const buttons=[]
            for (let i=0;i<blocks.count;++i) {
                const first=blocks.itemAt(i)?.first
                if (first) buttons.push(first)
            }
            if (previous.visible) buttons.push(previous)
            const next=buttons[buttons.indexOf(control)+delta]
            if (next) next.forceActiveFocus(Qt.TabFocusReason)
            else if (delta>0) buttons[buttons.length-1].nextItemInFocusChain().forceActiveFocus(Qt.TabFocusReason)
            else buttons[0].nextItemInFocusChain(false).forceActiveFocus(Qt.TabFocusReason)
        }
        Column {
            id:sheet
            width:Math.min(640,player.width-16)
            x:(player.width-width)/2
            opacity:motion.progress
            transform:Translate { y:motion.offset }
            spacing:preview.width<640 ? 8 : 14
            Copy {
                font.pixelSize:preview.host.sky.topicTitle
                text:player.current?.title || ""
                topPadding:preview.width<640 ? 0 : 12
            }
            Repeater {
                id:blocks
                model:player.current?.blocks || []
                delegate:Item {
                    id:block
                    required property int index
                    required property var modelData
                    readonly property string key:player.page+"_"+index
                    readonly property int value:player.values[key] || 0
                    readonly property bool counter:modelData.type==="counter"
                    readonly property bool task:modelData.type==="task"
                    readonly property Item first:counter ? plus : action.visible ? action : null
                    width:sheet.width
                    height:counter ? Math.max(preview.width<640 ? 56 : 72,label.implicitHeight+20) :
                        action.visible ? action.height : label.implicitHeight
                    Rectangle {
                        anchors.fill:parent; visible:block.counter
                        radius:Math.min(height/2,preview.host.sky.sheetRadius)
                        color:preview.host.finishColors.inset
                    }
                    Copy {
                        id:label
                        visible:block.counter || block.modelData.type==="copy"
                        text:block.modelData.text
                        color:block.counter ? preview.host.ink : preview.host.quietInk
                        anchors.verticalCenter:parent.verticalCenter
                        x:block.counter ? 18 : 0
                        width:block.counter ? Math.max(1,minus.x-x-8) : parent.width
                    }
                    Choice {
                        id:minus; visible:block.counter
                        objectName:"appMinus_"+block.index
                        width:46; text:"−"; horizontalPadding:0
                        Accessible.name:"Decrease "+block.modelData.text
                        anchors.right:score.left; anchors.verticalCenter:parent.verticalCenter
                        KeyNavigation.right:plus
                        onClicked:player.setValue(block.key,Math.max(0,block.value-1))
                    }
                    Copy {
                        id:score; visible:block.counter
                        objectName:"appValue_"+block.index
                        width:68; anchors.right:plus.left; anchors.verticalCenter:parent.verticalCenter
                        font.pixelSize:preview.host.sky.topicTitle
                        fontSizeMode:Text.HorizontalFit; minimumPixelSize:14; wrapMode:Text.NoWrap
                        horizontalAlignment:Text.AlignHCenter
                        text:block.value
                    }
                    Choice {
                        id:plus; visible:block.counter
                        objectName:"appPlus_"+block.index
                        width:46; text:"+"; horizontalPadding:0
                        Accessible.name:"Increase "+block.modelData.text
                        anchors.right:parent.right; anchors.rightMargin:12; anchors.verticalCenter:parent.verticalCenter
                        KeyNavigation.left:minus
                        onClicked:player.setValue(block.key,Math.min(9999,block.value+1))
                    }
                    Choice {
                        id:action
                        objectName:"appAction_"+block.index
                        visible:block.task || block.modelData.type==="link"
                        checked:block.task && !!block.value
                        text:block.task ? (checked ? "✓  " : "○  ")+block.modelData.text : block.modelData.text+"  →"
                        onClicked:if (block.task) player.setValue(block.key,1-block.value); else player.turn(block.modelData.target)
                    }
                    Keys.onUpPressed:player.step(first,-1)
                    Keys.onDownPressed:player.step(first,1)
                }
            }
            Choice {
                id:previous
                visible:player.history.length>0 && !player.current?.blocks.some(
                    b=>b.type==="link" && b.target===player.history[player.history.length-1])
                text:"Previous page"
                onClicked:player.turn(-1)
                Keys.onUpPressed:player.step(previous,-1)
            }
        }
    }
    Flickable {
        id:game
        visible:preview.questions.length>0
        anchors.fill:parent
        clip:true
        contentWidth:width
        contentHeight:rounds.implicitHeight
        boundsBehavior:Flickable.StopAtBounds
        C.ScrollBar.vertical:C.ScrollBar {}
        function reveal(item) {
            if (!item || !item.activeFocus) return
            if (item.y<contentY) contentY=item.y
            else if (item.y+item.height>contentY+height)
                contentY=Math.min(item.y,item.y+item.height-height)
        }
        Column {
            id:rounds
            width:game.width-12
            opacity:motion.progress
            transform:Translate { y:motion.offset }
            spacing:8
            Copy {
                color:preview.host.quietInk
                font.pixelSize:preview.host.sky.railLabelSize
                text:preview.finished ? preview.title.trim() : "Question "+(preview.number+1)+" of "+preview.questions.length
            }
            Copy {
                objectName:"builderQuizPrompt"
                font.pixelSize:preview.host.sky.topicTitle
                text:preview.finished ? preview.score+" of "+preview.questions.length+" correct" : preview.question?.prompt || ""
                bottomPadding:6
            }
            Repeater {
                id:options
                model:preview.answers
                delegate:Choice {
                    id:answer
                    required property int index
                    required property string modelData
                    objectName:"builderQuizAnswer"+index
                    text:modelData
                    enabled:!preview.pick
                    checked:modelData===preview.pick
                    KeyNavigation.up:options.itemAt(index-1)
                    KeyNavigation.down:options.itemAt(index+1)
                    onClicked:{
                        if (preview.pick) return
                        preview.pick=modelData
                        if (preview.correct) ++preview.score
                        nextButton.forceActiveFocus(Qt.TabFocusReason)
                    }
                }
            }
            Copy {
                visible:!!preview.pick
                objectName:"builderQuizFeedback"
                text:preview.correct ? "Correct!" : "Correct answer — "+(preview.question?.answers[0] || "")
                topPadding:6
            }
            Choice {
                id:nextButton
                objectName:"builderQuizNext"
                visible:!!preview.pick
                text:preview.number+1===preview.questions.length ? "See results" : "Next question"
                onClicked:{
                    if (!preview.pick) return
                    ++preview.number
                    preview.startQuestion()
                    preview.takeFocus()
                    motion.replay()
                }
            }
            Choice {
                id:again
                objectName:"builderQuizAgain"
                visible:preview.finished
                text:"Play again"
                onClicked:{
                    preview.restart()
                    preview.takeFocus()
                    motion.replay()
                }
            }
        }
    }
}
