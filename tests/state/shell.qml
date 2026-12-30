import QtQuick
import Quickshell
import "."

// Runs one scenario ($SCENARIO) against the real DistroboxState, with the fake
// commands in bin/ on PATH. Prints "RESULT pass" or "RESULT fail: why";
// run.sh reads that, then checks which commands were run.
ShellRoot {
  id: t

  readonly property string scenario: Quickshell.env("SCENARIO")
  property bool finished: false
  property bool gapArmed: false
  property int gapQueued: -1
  // Watched on every change, so a wrong row shown for a moment counts.
  property string leaked: ""

  function finish(why) {
    if (finished) return
    finished = true
    console.log(why ? "RESULT fail: " + why : "RESULT pass")
    Qt.quit()
  }

  function names() { return DistroboxState.boxes.map(function(b) { return b.name }).join(",") }

  function after(ms, fn) {
    var timer = timerFactory.createObject(t, { interval: ms })
    timer.triggered.connect(function() { timer.destroy(); if (!t.finished) fn() })
    timer.start()
  }

  function until(what, ms, cond, next) {
    if (cond()) { next(); return }
    if (ms <= 0) { finish("timed out waiting for " + what + "; " + DistroboxState.statusJson()); return }
    after(20, function() { until(what, ms - 20, cond, next) })
  }

  // Not `mutating` alone: Quickshell announces a start one event-loop turn late,
  // so right after a start it still says false.
  function idle() { return !DistroboxState.mutating && !DistroboxState.pendingVerb && !DistroboxState.streamAll }
  function listed(next) {
    DistroboxState.settings = { containerManager: "podman" }
    DistroboxState.refresh()
    until("the first list", 4000, function() { return DistroboxState.boxes.length > 0 }, next)
  }

  Component { id: timerFactory; Timer {} }

  Connections {
    target: DistroboxState
    ignoreUnknownSignals: true
    function onBoxesChanged() {
      if (DistroboxState.engine !== "docker") return
      for (var i = 0; i < DistroboxState.boxes.length; i++) {
        var box = DistroboxState.boxes[i]
        if (box.name === "pod-only" || box.home === "/home/podman") t.leaked = box.name + " " + box.home
      }
    }
    // The gap between two steps: nothing runs, a step is still queued. Quickshell
    // reports the exit before `running` drops, so the plugin's exit handler has
    // already put the next step off to the next tick: cancel right here, before it.
    function onProcessRunningChanged() {
      if (!t.gapArmed || DistroboxState.processRunning) return
      t.gapArmed = false
      t.gapQueued = DistroboxState.queue.length + DistroboxState.streamQueue.length
      DistroboxState.cancel()
    }
  }

  function gapReached(next) {
    until("the gap", 3000, function() { return t.gapQueued >= 0 }, function() {
      if (t.gapQueued === 0) { finish("the cancel did not land between two steps"); return }
      after(300, function() {
        if (DistroboxState.mutating || DistroboxState.cancelling) finish("still busy after a cancel in the gap: " + DistroboxState.statusJson())
        else next()
      })
    })
  }

  readonly property var scenarios: ({
    "basic": function() {
      listed(function() {
        DistroboxState.start("shared")
        until("the start", 3000, idle, function() {
          DistroboxState.stop("shared")
          until("the stop", 3000, idle, function() { finish(DistroboxState.lastError) })
        })
      })
    },

    "engine-switch": function() {
      DistroboxState.settings = { containerManager: "podman" }
      DistroboxState.acquire("view")
      after(150, function() {
        DistroboxState.settings = { containerManager: "docker" }
        // Under 3 s, so this is not just the next poll.
        until("docker's list", 1800, function() { return names() === "shared" }, function() {
          after(200, function() { finish(t.leaked ? "podman's box under docker: " + t.leaked : "") })
        })
      })
    },

    "stale-homes": function() {
      DistroboxState.settings = { containerManager: "podman" }
      DistroboxState.acquire("view")
      until("podman's list", 2000, function() { return DistroboxState.boxes.length > 0 }, function() {
        DistroboxState.settings = { containerManager: "docker" }
        until("docker's home", 2000, function() {
          return DistroboxState.boxes.length > 0 && DistroboxState.boxes[0].home === "/home/docker"
        }, function() { finish(t.leaked ? "podman's home under docker: " + t.leaked : "") })
      })
    },

    "gap-upgrade": function() {
      listed(function() {
        t.gapArmed = true
        DistroboxState.upgrade(null)
        gapReached(function() {
          DistroboxState.upgrade(null)
          until("the second upgrade", 3000, idle, function() {
            finish(DistroboxState.lastError.indexOf("upgrade failed for bad-a") === 0 ? "" : "failure hidden: " + DistroboxState.lastError)
          })
        })
      })
    },

    "gap-restart": function() {
      listed(function() {
        t.gapArmed = true
        DistroboxState.restart("a")
        gapReached(function() {
          DistroboxState.start("bad")
          until("the start", 3000, idle, function() {
            finish(DistroboxState.lastError === "starting failed (exit 3)" ? "" : "failure hidden: " + DistroboxState.lastError)
          })
        })
      })
    },

    // A cancel in the same turn as the next box's start must stop that box.
    "cancel-at-start": function() {
      listed(function() {
        DistroboxState.upgrade(null)
        DistroboxState.cancel()
        after(500, function() { finish(idle() && !DistroboxState.cancelling ? "" : "still busy: " + DistroboxState.statusJson()) })
      })
    },

    "stubborn": function() {
      listed(function() {
        DistroboxState.killDelayMs = 600
        DistroboxState.stop("stubborn")
        after(300, function() {
          DistroboxState.cancel()
          after(400, function() {
            if (idle()) { finish("freed before the wait was over"); return }
            // A second K must not start the wait again.
            DistroboxState.cancel()
            until("the kill", 400, idle, function() {
              finish(DistroboxState.lastError.indexOf("killed") !== -1 ? "" : "no word of the kill: " + DistroboxState.lastError)
            })
          })
        })
      })
    },

    // The fake kill refuses the first KILL.
    "kill-fails": function() {
      listed(function() {
        DistroboxState.killDelayMs = 200
        DistroboxState.stop("stubborn")
        after(300, function() {
          DistroboxState.cancel()
          after(500, function() {
            if (idle() || DistroboxState.lastError.indexOf("was killed") !== -1) { finish("claims a kill that failed: " + DistroboxState.lastError); return }
            DistroboxState.cancel()
            until("the second kill", 1000, idle, function() {
              finish(DistroboxState.lastError.indexOf("was killed") !== -1 ? "" : "no word of the kill: " + DistroboxState.lastError)
            })
          })
        })
      })
    },

    "no-late-kill": function() {
      listed(function() {
        DistroboxState.killDelayMs = 500
        DistroboxState.stop("slow")
        after(300, function() {
          DistroboxState.cancel()
          until("the cancel", 400, idle, function() {
            after(700, function() { finish(DistroboxState.lastError === "stopping slow cancelled" ? "" : "wrong notice: " + DistroboxState.lastError) })
          })
        })
      })
    },

    "delete-same": function() {
      listed(function() {
        DistroboxState.remove("shared", DistroboxState.boxes[0].fullId, "podman")
        until("the delete", 3000, idle, function() { finish(DistroboxState.lastError) })
      })
    },

    "delete-replaced": function() {
      listed(function() {
        DistroboxState.remove("shared", DistroboxState.boxes[0].fullId, "podman")
        until("the refusal", 3000, idle, function() {
          finish(DistroboxState.lastError.indexOf("was replaced") !== -1 ? "" : "not refused: " + DistroboxState.lastError)
        })
      })
    },

    "delete-no-id": function() {
      listed(function() {
        var ran = DistroboxState.remove("shared", "", "podman")
        until("idle", 3000, idle, function() { finish(!ran && DistroboxState.lastError ? "" : "not refused") })
      })
    },

    "delete-engine-changed": function() {
      listed(function() {
        var ran = DistroboxState.remove("shared", DistroboxState.boxes[0].fullId, "docker")
        until("idle", 3000, idle, function() {
          finish(!ran && DistroboxState.lastError.indexOf("engine") !== -1 ? "" : "not refused: " + DistroboxState.lastError)
        })
      })
    }
  })

  Component.onCompleted: {
    if (scenarios[scenario]) scenarios[scenario]()
    else finish("no scenario called " + scenario)
  }
}
