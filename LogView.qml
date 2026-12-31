import QtQuick
import QtQuick.Controls
import qs.Ui
import qs.Commons
import qs.Commons as Commons
import "Model.js" as Model

// The output of a create or upgrade, as it arrives. It follows the end until
// you scroll; G or End goes back to following. Esc hides it and the job keeps
// running: `o` brings it back.
FocusScope {
  id: root

  property var lines: []
  property string title: ""
  property bool running: false
  property int exitCode: -1

  // With `steps`, the view opens on what the job is doing and `l` shows the
  // raw lines. Without it (the Nix snippet), it is the lines and nothing else.
  property bool steps: false
  property string progress: ""
  property int seconds: 0
  property bool cancelled: false
  // When the job started: a new one goes back to the step.
  property double started: 0
  property bool raw: false
  readonly property bool showLines: !steps || raw

  onStartedChanged: root.raw = false
  onCancelledChanged: if (root.cancelled) root.raw = false
  onExitCodeChanged: if (root.exitCode > 0) root.raw = true
  // A surface opened after the job failed has seen no change.
  Component.onCompleted: root.raw = root.exitCode > 0

  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family


  // Resolved by DistroboxView from its token set; never computed here.
  property int fontRow: Style.font.caption
  property int fontLabel: Style.font.body
  property int fontIcon: Style.font.icon
  property int fontGlyph: Style.font.iconSmall
  property int fontHero: Style.font.display


  // The most this whole view may take, title and hint included. Set by the host from the room it actually has; the default is what this
  // was fixed at before, for a host that assigns nothing.
  property int maxHeight: Style.space(340)

  readonly property color dim: Qt.darker(foreground, 1.5)

  property bool follow: true

  signal backRequested()
  signal cancelRequested()

  readonly property real chrome: header.implicitHeight + hint.implicitHeight + Style.spacing.md * 2

  implicitHeight: root.chrome + (root.showLines ? logList.height : stepFace.height)

  function toEnd() {
    root.follow = true
    logList.positionViewAtEnd()
  }

  function scroll(direction) {
    if (!root.showLines) return
    root.follow = false
    var step = Style.space(18) * 3 * direction
    logList.contentY = Math.max(0, Math.min(logList.contentHeight - logList.height, logList.contentY + step))
    if (logList.atYEnd) root.follow = true
  }

  // Every append, even once the 400-line cap keeps the height constant.
  onLinesChanged: if (root.follow) Qt.callLater(function() { logList.positionViewAtEnd() })
  onVisibleChanged: {
    if (!visible) return
    if (root.exitCode > 0) root.raw = true
    toEnd()
  }
  onRawChanged: Qt.callLater(root.toEnd)

  Keys.onPressed: function(event) {
    var key = event.key
    if (key === Qt.Key_Escape) root.backRequested()
    // event.text, not a ShiftModifier bitmask: that is how PanelKeyCatcher
    // tells "x" from "X" too, and a modifier bitmask is not reliably set by
    // every input method or keymap. Tested on razer: the bitmask never
    // matched, so K did nothing in the log while it worked in the list.
    else if (event.text === "K") root.cancelRequested()
    else if (event.text === "l" && root.steps) root.raw = !root.raw
    else if (key === Qt.Key_J || key === Qt.Key_Down) root.scroll(1)
    else if (key === Qt.Key_K || key === Qt.Key_Up) root.scroll(-1)
    else if (key === Qt.Key_PageDown) root.scroll(8)
    else if (key === Qt.Key_PageUp) root.scroll(-8)
    else if (key === Qt.Key_G || key === Qt.Key_End) root.toEnd()
    else return
    event.accepted = true
  }

  Column {
    anchors.fill: parent
    spacing: Style.spacing.md

    Row {
      id: header
      width: parent.width
      spacing: Style.spacing.md

      Text {
        anchors.verticalCenter: parent.verticalCenter
        text: Model.Glyph.logs
        textFormat: Text.PlainText
        color: root.running ? Commons.Color.accent : (root.exitCode > 0 ? Commons.Color.urgent : root.dim)
        font.family: root.fontFamily
        font.pixelSize: root.fontGlyph
      }

      Text {
        anchors.verticalCenter: parent.verticalCenter
        width: parent.width - Style.space(120)
        text: root.title
        textFormat: Text.PlainText
        color: root.foreground
        font.family: root.fontFamily
        font.pixelSize: root.fontLabel
        elide: Text.ElideRight
      }

      Text {
        anchors.verticalCenter: parent.verticalCenter
        text: root.running ? "running…" : (root.exitCode === 0 ? "done" : (root.exitCode > 0 ? "failed" : ""))
        textFormat: Text.PlainText
        color: root.running ? Commons.Color.accent : (root.exitCode > 0 ? Commons.Color.urgent : root.dim)
        font.family: root.fontFamily
        font.pixelSize: root.fontRow
      }
    }

    Column {
      id: stepFace
      visible: !root.showLines
      width: parent.width
      height: Math.min(implicitHeight, Math.max(0, root.maxHeight - root.chrome))
      clip: true
      spacing: Style.spacing.sm

      Text {
        width: parent.width
        text: root.running ? root.progress
          : root.cancelled ? "Cancelled" : root.exitCode === 0 ? "Done" : root.exitCode > 0 ? "Failed" : ""
        textFormat: Text.PlainText
        color: root.exitCode > 0 ? Commons.Color.urgent : root.foreground
        font.family: root.fontFamily
        font.pixelSize: root.fontIcon
        font.bold: true
        elide: Text.ElideRight
      }

      Text {
        text: Model.elapsedText(root.seconds)
        textFormat: Text.PlainText
        color: root.running ? Commons.Color.accent : root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontLabel
      }

      Text {
        width: parent.width
        text: Model.lastLine(root.lines)
        textFormat: Text.PlainText
        color: root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontRow
        // Two lines always, so the panel does not jump with every line printed.
        height: Style.space(32)
        maximumLineCount: 2
        wrapMode: Text.Wrap
        elide: Text.ElideRight
        clip: true
      }
    }

    ListView {
      id: logList
      visible: root.showLines
      width: parent.width
      height: Math.max(0, root.maxHeight - root.chrome)
      clip: true
      boundsBehavior: Flickable.StopAtBounds
      model: root.lines
      onMovementEnded: root.follow = atYEnd

      ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

      delegate: Text {
        required property var modelData
        width: ListView.view.width
        text: modelData
        textFormat: Text.PlainText
        // Break at words; a long hash with no spaces still breaks anywhere.
        wrapMode: Text.Wrap
        color: String(modelData).indexOf("── exit") === 0 ? (root.exitCode > 0 ? Commons.Color.urgent : Commons.Color.accent) : root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontRow
      }
    }

    Text {
      id: hint
      width: parent.width
      horizontalAlignment: Text.AlignRight
      text: Model.logHint(root.follow, logList.contentHeight > logList.height, root.running, root.steps, root.showLines)
      textFormat: Text.PlainText
      color: root.foreground
      opacity: 0.65
      font.family: root.fontFamily
      font.pixelSize: root.fontRow
    }
  }
}
