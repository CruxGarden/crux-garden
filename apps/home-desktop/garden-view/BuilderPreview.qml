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
        visible:!game.visible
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
        onActiveFocusChanged:if (activeFocus) Qt.callLater(game.reveal,control)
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
