import QtQuick
import QtQuick.Controls
import qs.Ui
import qs.Commons
import qs.Commons as Commons
import "Model.js" as Model

// What a box has for the desktop: its apps, the programs exported from it, and
// a field for one more. Enter exports a row or takes its export back.
FocusScope {
  id: root

  property string boxName: ""
  // DistroboxState.exportList of this box, or null while it is being read.
  property var list: null
  property bool busy: false
  readonly property var rows: Model.exportRows(root.list)

  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property int fontRow: Style.font.caption
  property int fontLabel: Style.font.body
  property int fontGlyph: Style.font.iconSmall
  property int maxHeight: Style.space(340)

  readonly property color dim: Qt.darker(foreground, 1.5)
  // One line each. From the count, not contentHeight, which follows the height.
  readonly property int rowHeight: Math.ceil(root.fontLabel * 1.4) + Style.spacing.md
  property int cursor: 0

  signal backRequested()
  signal cancelRequested()
  signal exportRequested(string kind, string path)
  signal takeBackRequested(string file)

  readonly property real chrome: header.implicitHeight + pathField.implicitHeight + hint.implicitHeight + Style.spacing.md * 3
  implicitHeight: root.chrome + body.height

  // A new box, or the view opened again.
  function start(name) {
    root.boxName = name
    root.cursor = 0
    pathField.text = ""
    rowList.positionViewAtBeginning()
  }
  function focusRows() { rowsFocus.forceActiveFocus() }

  onRowsChanged: {
    // Once the list has the new rows: a new model starts at the top.
    Qt.callLater(root.settle)
  }
  function settle() {
    root.cursor = Math.max(0, Math.min(root.cursor, root.rows.length - 1))
    rowList.positionViewAtIndex(root.cursor, ListView.Contain)
    if (root.rows.some(function(row) { return row.file !== "" && row.path === pathField.text.trim() })) pathField.text = ""
  }

  function move(direction) {
    if (root.cursor + direction >= root.rows.length) { pathField.forceActiveFocus(); return }
    root.cursor = Math.max(0, root.cursor + direction)
    rowList.positionViewAtIndex(root.cursor, ListView.Contain)
  }
  function activate(index) {
    var row = root.rows[index]
    if (!row) return
    if (row.file) root.takeBackRequested(row.file)
    else root.exportRequested("app", row.path)
  }

  Item {
    id: rowsFocus
    focus: true
    Keys.onPressed: function(event) {
      var key = event.key
      if (key === Qt.Key_Escape) root.backRequested()
      else if (event.text === "K") root.cancelRequested()
      else if (key === Qt.Key_J || key === Qt.Key_Down) root.move(1)
      else if (key === Qt.Key_K || key === Qt.Key_Up) root.move(-1)
      else if (key === Qt.Key_Tab || event.text === "/") pathField.forceActiveFocus()
      else if (key === Qt.Key_Return || key === Qt.Key_Enter || key === Qt.Key_Space) root.activate(root.cursor)
      else return
      event.accepted = true
    }
  }

  Column {
    anchors.fill: parent
    spacing: Style.spacing.md

    Text {
      id: header
      width: parent.width
      text: "Exports of " + root.boxName + (root.busy ? "  ·  working…" : "")
      textFormat: Text.PlainText
      color: root.foreground
      font.family: root.fontFamily
      font.pixelSize: root.fontLabel
      font.bold: true
      elide: Text.ElideRight
    }

    Item {
      id: body
      width: parent.width
      height: Math.max(0, Math.min(root.rows.length > 0 ? root.rows.length * root.rowHeight : empty.implicitHeight, root.maxHeight - root.chrome))

      Text {
        id: empty
        visible: root.rows.length === 0
        width: parent.width
        text: root.list ? "No apps in this box, and nothing exported from it." : root.busy ? "Looking in " + root.boxName + "… A stopped box starts first." : "Not read."
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: root.dim
        font.family: root.fontFamily
        font.pixelSize: root.fontRow
      }

      ListView {
        id: rowList
        anchors.fill: parent
        clip: true
        boundsBehavior: Flickable.StopAtBounds
        model: root.rows
        ScrollBar.vertical: ScrollBar { policy: ScrollBar.AsNeeded }

        delegate: CursorSurface {
          id: exportRow
          required property var modelData
          required property int index

          width: ListView.view.width
          height: root.rowHeight
          hasCursor: rowsFocus.activeFocus && index === root.cursor
          foreground: root.foreground

          Text {
            id: rowText
            anchors.left: parent.left
            anchors.leftMargin: Style.spacing.md
            anchors.right: mark.left
            anchors.verticalCenter: parent.verticalCenter
            text: exportRow.modelData.label
            textFormat: Text.PlainText
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: root.fontLabel
            elide: Text.ElideRight
          }

          Text {
            id: mark
            anchors.right: parent.right
            anchors.rightMargin: Style.spacing.md
            anchors.verticalCenter: parent.verticalCenter
            text: exportRow.modelData.file ? "exported" : ""
            textFormat: Text.PlainText
            color: Commons.Color.accent
            font.family: root.fontFamily
            font.pixelSize: root.fontRow
          }

          MouseArea {
            anchors.fill: parent
            cursorShape: Qt.PointingHandCursor
            onClicked: {
              root.cursor = exportRow.index
              root.focusRows()
              root.activate(exportRow.index)
            }
          }
        }
      }
    }

    TextField {
      id: pathField
      width: parent.width
      foreground: root.foreground
      placeholderText: "Export a program by its path in the box, such as /usr/bin/htop"
      Keys.onPressed: function(event) {
        if (event.key === Qt.Key_Escape || event.key === Qt.Key_Up || event.key === Qt.Key_Tab || event.key === Qt.Key_Backtab) root.focusRows()
        else if (event.key === Qt.Key_Return || event.key === Qt.Key_Enter) {
          if (text.trim() !== "") root.exportRequested("bin", text.trim())
        } else return
        event.accepted = true
      }
    }

    Text {
      id: hint
      width: parent.width
      horizontalAlignment: Text.AlignRight
      text: Model.exportHint(root.rows[root.cursor], pathField.activeFocus, root.busy)
      textFormat: Text.PlainText
      color: root.foreground
      opacity: 0.65
      font.family: root.fontFamily
      font.pixelSize: root.fontRow
    }
  }
}
