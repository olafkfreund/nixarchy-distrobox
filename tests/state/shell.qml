import QtQuick
import Quickshell
import Quickshell.Io
import "."
import "Model.js" as Model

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

  // A create or an upgrade that has ended, and the notice it left.
  function streamed(want, next) {
    until("the end of the stream", 3000, function() { return DistroboxState.streamExit !== -1 && !DistroboxState.streaming }, function() {
      // The refresh that follows must not take the notice away.
      after(300, function() {
        if (DistroboxState.streamExit === 0) finish("reported as done: " + DistroboxState.lastError)
        else if (DistroboxState.lastError !== want) finish("wrong notice: " + DistroboxState.lastError)
        else next()
      })
    })
  }
  function pass() { finish("") }
  readonly property string eraseHome: Quickshell.env("ERASE_HOME")
  // The question was answered with yes.
  function confirmed(next) {
    listed(function() {
      DistroboxState.checkHome(Model.boxByName(DistroboxState.boxes, "dev"), function(job) {
        if (job.path !== eraseHome) finish("asked about " + job.path)
        else if (!DistroboxState.deleteWithHome(job)) finish("refused: " + DistroboxState.lastError)
        else next()
      })
    })
  }
  readonly property string home: Quickshell.env("HOME")
  readonly property string viewer: "/usr/share/applications/org.demo.Viewer.desktop"
  Process { id: swap; command: ["bash", "-c", "echo mine now > " + t.home + "/.local/bin/env"] }
  function withExports(exports, next) {
    listed(function() {
      after(300, function() {
        var f = form("")
        if (exports) f.exports = exports
        if (!DistroboxState.create(f)) finish(DistroboxState.lastError)
        else next()
      })
    })
  }
  // null: the notice does not matter.
  function exportsEnded(exit, notice, exported) {
    until("the end", 4000, idle, function() {
      after(400, function() {
        var got = [DistroboxState.streamExit, notice === null ? null : DistroboxState.lastError, DistroboxState.exportList ? DistroboxState.exportList.exports.length : 0]
        finish(JSON.stringify(got) === JSON.stringify([exit, notice, exported]) ? "" : JSON.stringify(got))
      })
    })
  }
  function exportsShown(next) {
    listed(function() {
      DistroboxState.showExports("t1")
      until("the exports", 3000, function() { return idle() && DistroboxState.exportList }, function() {
        if (DistroboxState.lastError) finish(DistroboxState.lastError)
        else next(DistroboxState.exportList)
      })
    })
  }
  function outAndBack(kind, path) {
    exportsShown(function() {
      DistroboxState.addExport("t1", kind, path)
      until("the export", 3000, function() { return idle() && DistroboxState.exportList.exports.length === 1 }, function() {
        if (DistroboxState.exportList.apps.length !== 1) { finish("the apps are gone"); return }
        DistroboxState.dropExport("t1", DistroboxState.exportList.exports[0].file)
        until("the way back", 3000, function() { return idle() && DistroboxState.exportList.exports.length === 0 }, function() { finish(DistroboxState.lastError) })
      })
    })
  }
  function exportRefused(path, want) {
    exportsShown(function() {
      DistroboxState.addExport("t1", "bin", path)
      noticed(want)
    })
  }
  function converted(next) {
    listed(function() {
      until("the label", 3000, function() { return Model.boxByName(DistroboxState.boxes, "dev").old }, function() {
        DistroboxState.checkConvert(Model.boxByName(DistroboxState.boxes, "dev"), function(job) {
          if (!DistroboxState.convert(job)) finish("refused: " + DistroboxState.lastError)
          else next()
        })
      })
    })
  }
  function convertEnds(want, exit) {
    converted(function() {
      if (exit === 1) until("the exit", 3000, function() { return DistroboxState.streamExit === 1 }, function() { noticed(want) })
      else noticed(want)
    })
  }
  // K in that step. The lock is free afterwards, and nothing more runs.
  function eraseCancelled(phase, step, want) {
    confirmed(function() {
      until(phase + " " + step, 3000, function() { return DistroboxState.stepJob && DistroboxState.stepJob.phase === phase && DistroboxState.stepJob.step === step }, function() {
        after(200, function() {
          DistroboxState.cancel()
          noticed(want)
        })
      })
    })
  }
  function erased(want) { confirmed(function() { noticed(want) }) }
  function logged(name, good) {
    listed(function() {
      DistroboxState.readLog(Model.boxByName(DistroboxState.boxes, name), function(lines) { finish(good(lines) ? "" : "got " + JSON.stringify(lines)) })
    })
  }
  function noticed(want) {
    until("the end", 3000, idle, function() {
      after(300, function() { finish(DistroboxState.lastError === want ? "" : "wrong notice: " + DistroboxState.lastError) })
    })
  }
  function form(volumes) {
    return Object.assign(Model.emptyForm(), { name: "t1", image: "quay.io/a/b:1", volumes: volumes })
  }
  function versioned(want) {
    until("the version", 3000, function() { return DistroboxState.version === want }, function() {
      finish(JSON.parse(DistroboxState.statusJson()).version === want ? "" : "not in the status")
    })
  }

  Component { id: timerFactory; Timer {} }

  // Every progress text shown, in order.
  property var seen: []
  function look() {
    if (t.seen[t.seen.length - 1] !== DistroboxState.streamProgress) t.seen = t.seen.concat([DistroboxState.streamProgress])
  }
  Connections {
    target: DistroboxState
    ignoreUnknownSignals: true
    function onStreamProgressChanged() { Qt.callLater(t.look) }
  }
  function ended(exit, cancelled, seconds) {
    var s = DistroboxState
    if (s.streamExit !== exit) return "exit " + s.streamExit
    if (s.streamCancelled !== cancelled) return "cancelled " + s.streamCancelled
    if (!(s.streamEnded >= s.streamStarted && s.streamStarted > 0)) return "times " + s.streamStarted + " " + s.streamEnded
    // At least: a loaded machine may take longer than the fake's sleeps.
    if (s.streamSeconds < seconds || s.streamSeconds !== Math.floor((s.streamEnded - s.streamStarted) / 1000)) return "seconds " + s.streamSeconds
    return ""
  }
  // A create waits for the version; ask until it is taken.
  function created(name, next) {
    until("the create", 3000, function() { return DistroboxState.create(Object.assign(form(""), { name: name })) }, next)
  }
  function sawSteps(want) {
    return JSON.stringify(t.seen) === JSON.stringify(want) ? "" : "steps: " + JSON.stringify(t.seen)
  }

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

    "home-recreated": function() {
      listed(function() {
        until("its home", 2000, function() { return DistroboxState.boxes[0].home === "/home/podman" }, function() {
          DistroboxState.refresh()
          until("the new box's home", 2000, function() { return DistroboxState.boxes[0].home === "/home/podman-again" }, pass)
        })
      })
    },

    "home-retry": function() {
      listed(function() {
        after(400, function() {
          if (DistroboxState.boxes[0].home !== "") { finish("the first inspect should have failed"); return }
          DistroboxState.refresh()
          until("the home, asked for again", 2000, function() { return DistroboxState.boxes[0].home === "/home/podman" }, pass)
        })
      })
    },

    "steps-create": function() {
      listed(function() {
        DistroboxState.acquire("test")
        created("t1", function() {
          until("the end", 5000, function() { return idle() && DistroboxState.streamExit !== -1 }, function() {
            finish(ended(0, false, 1) || sawSteps(["Downloading the image", "Creating the box"]))
          })
        })
      })
    },
    // Exit code 0, but the box was not made.
    "steps-refused": function() {
      listed(function() {
        created("t1", function() {
          until("the end", 3000, function() { return idle() && DistroboxState.streamExit !== -1 }, function() { finish(ended(1, false, 0)) })
        })
      })
    },
    // The first box fails, the last one does not: the whole job failed.
    "steps-all": function() {
      listed(function() {
        DistroboxState.acquire("test")
        DistroboxState.upgrade(null)
        until("the end", 5000, function() { return idle() && DistroboxState.streamExit !== -1 }, function() {
          finish(ended(1, false, 1) || sawSteps(["1 of 2 · bad-a · Starting…", "1 of 2 · bad-a · Upgrading packages",
            "2 of 2 · z · Starting…", "2 of 2 · z · Starting the box"]))
        })
      })
    },
    "steps-cancel": function() {
      listed(function() {
        created("slow", function() {
          after(1200, function() {
            DistroboxState.cancel()
            until("the cancel", 2000, idle, function() { finish(ended(-1, true, 1)) })
          })
        })
      })
    },
    // The first of three, cancelled: it stays the first while it is stopping.
    "steps-cancel-all": function() {
      listed(function() {
        DistroboxState.acquire("test")
        DistroboxState.upgrade(null)
        after(500, function() {
          DistroboxState.cancel()
          until("the cancel", 2000, idle, function() { finish(ended(-1, true, 0) || sawSteps(["1 of 3 · slow · Starting…"])) })
        })
      })
    },
    "steps-gap": function() {
      listed(function() {
        t.gapArmed = true
        DistroboxState.upgrade(null)
        gapReached(function() { finish(ended(-1, true, 0)) })
      })
    },
    // Nobody looks: no clock ticks, and the time is still right at the end.
    "steps-closed": function() {
      listed(function() {
        created("t1", function() {
          var start = DistroboxState.streamNow
          after(1100, function() {
            if (!DistroboxState.streaming) { finish("ended too early to tell"); return }
            if (DistroboxState.streamNow !== start) { finish("the clock ran with every surface closed"); return }
            until("the end", 3000, function() { return idle() && DistroboxState.streamExit !== -1 }, function() { finish(ended(0, false, 1)) })
          })
        })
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

    "logs-lines": function() { logged("z", function(got) { return got.join("|") === "one red|two" }) },
    "logs-empty": function() { logged("z", function(got) { return got.join("|") === "z has not logged anything" }) },
    "logs-fail": function() { logged("z", function(got) { return got.join("|") === "Could not read the log: no container with that ID" }) },
    // The second request ends the first, and each caller gets only its own answer.
    "logs-second": function() {
      listed(function() {
        var first = []
        var second = []
        DistroboxState.readLog(Model.boxByName(DistroboxState.boxes, "slow"), function(lines) { first.push(lines.join("|")) })
        after(300, function() {
          DistroboxState.readLog(Model.boxByName(DistroboxState.boxes, "z"), function(lines) { second.push(lines.join("|")) })
          until("the second log", 2000, function() { return second.length > 0 }, function() {
            after(200, function() {
              finish(JSON.stringify([first, second]) === JSON.stringify([["Interrupted by another log; press L again"], ["one red|two"]]) ? "" : "got " + JSON.stringify([first, second]))
            })
          })
        })
      })
    },
    "logs-engine": function() {
      listed(function() {
        var got = []
        DistroboxState.readLog(Model.boxByName(DistroboxState.boxes, "slow"), function(lines) { got.push(lines.join("|")) })
        after(300, function() {
          DistroboxState.settings = { containerManager: "docker" }
          after(300, function() {
            DistroboxState.refresh()
            after(300, function() { finish(JSON.stringify(got) === '["The engine changed; press L again"]' ? "" : "got " + JSON.stringify(got)) })
          })
        })
      })
    },
    // Must answer, not leave "Reading the log…" up for ever.
    "logs-no-id": function() {
      after(50, function() { DistroboxState.readLog({ name: "z", fullId: "sha256:" + "a".repeat(64) }, function(lines) { finish(lines.join("|") === "Cannot tell which box z is; refresh (u) and try again" ? "" : "got " + lines) }) })
    },
    // Read-only: a running job neither blocks it nor loses its own log.
    "logs-stream": function() {
      listed(function() {
        DistroboxState.upgrade("slow")
        until("the upgrade", 2000, function() { return DistroboxState.streaming }, function() {
          var before = DistroboxState.log.join("|")
          DistroboxState.readLog(Model.boxByName(DistroboxState.boxes, "slow"), function(lines) {
            finish(lines.length === 2 && DistroboxState.streaming && DistroboxState.log.join("|") === before ? "" : "got " + JSON.stringify([lines, DistroboxState.streaming, DistroboxState.log]))
          })
        })
      })
    },

    "erase-ok": function() { erased("") },
    "erase-swap": function() { erased("dev is deleted, but its home " + eraseHome + " was kept: it is not the directory you were asked about any more") },
    "erase-stays": function() { erased("dev is still there; its home was kept") },
    "erase-fail": function() { erased("dev is deleted, but not all of its home " + eraseHome + ": rm: cannot remove '" + eraseHome + "/x': Permission denied") },
    "erase-link": function() {
      listed(function() {
        var asked = 0
        DistroboxState.checkHome(Model.boxByName(DistroboxState.boxes, "dev"), function() { asked += 1 })
        until("the check", 3000, idle, function() {
          after(200, function() { finish(asked === 0 && /is your own home/.test(DistroboxState.lastError) ? "" : "asked " + asked + ", notice: " + DistroboxState.lastError) })
        })
      })
    },
    "create-export-ok": function() {
      withExports({ apps: ["viewer", "nope"], bins: ["/usr/bin/env", "/usr/bin/less"] }, function() {
        exportsEnded(1, "Not exported: t1 has no app nope; " + home + "/.local/bin/less is already there and is not from t1", 2)
      })
    },
    // The log must not say done while the exports are still being made.
    "create-export-cancel-end": function() {
      withExports({ apps: ["viewer"], bins: [] }, function() {
        until("the run", 3000, function() { return DistroboxState.stepJob && DistroboxState.stepJob.step === "run" }, function() {
          after(200, function() {
            var during = [DistroboxState.streamExit, DistroboxState.logRunning]
            DistroboxState.cancel()
            var log = DistroboxState.log
            if (JSON.stringify(during) !== "[-1,true]" || DistroboxState.logRunning || log[log.length - 1] !== "── cancelled") finish(JSON.stringify([during, log]))
            else exportsEnded(-1, null, 0)
          })
        })
      })
    },
    "export-engine": function() {
      exportsShown(function() {
        DistroboxState.settings = { containerManager: "docker" }
        after(100, function() { finish(DistroboxState.exportList ? "the podman list is still there" : "") })
      })
    },
    "create-export-blank": function() {
      withExports(undefined, function() { exportsEnded(0, "", 0) })
    },
    "create-export-refused": function() {
      withExports({ apps: ["viewer"], bins: [] }, function() { exportsEnded(1, "Distrobox named 'v1-a' already exists.", 0) })
    },
    "create-export-nostart": function() {
      withExports({ apps: ["viewer"], bins: [] }, function() { exportsEnded(1, "t1 was created but did not start; nothing was exported — o shows the log", 0) })
    },
    "create-export-cancel": function() {
      withExports({ apps: ["viewer"], bins: [] }, function() { after(500, function() { DistroboxState.cancel(); exportsEnded(-1, null, 0) }) })
    },
    "create-export-cancel-start": function() {
      withExports({ apps: ["viewer"], bins: [] }, function() {
        until("the start", 3000, function() { return DistroboxState.createExports && DistroboxState.createExports.starting && DistroboxState.streaming }, function() {
          after(300, function() { DistroboxState.cancel(); exportsEnded(-1, null, 0) })
        })
      })
    },
    "export-show": function() {
      exportsShown(function(list) {
        finish(JSON.stringify([list.name, list.apps, list.exports]) === JSON.stringify(["t1", [{ file: viewer, name: "Viewer" }], []]) ? "" : JSON.stringify(list))
      })
    },
    "export-app": function() { outAndBack("app", viewer) },
    "export-bin": function() { outAndBack("bin", "/usr/bin/env") },
    "export-taken": function() { exportRefused("/usr/bin/less", "Not exported: " + home + "/.local/bin/less is already there and is not from t1") },
    "export-link": function() { exportRefused("/usr/bin/link", "Not exported: " + home + "/.local/bin/link is already there and is not from t1") },
    "export-gone": function() { exportRefused("/usr/bin/plain", "Not exported: t1 has no program /usr/bin/plain that can be run") },
    "export-swap": function() {
      exportsShown(function() {
        DistroboxState.addExport("t1", "bin", "/usr/bin/env")
        until("the export", 3000, function() { return idle() && DistroboxState.exportList.exports.length === 1 }, function() {
          swap.running = true
          after(300, function() {
            DistroboxState.dropExport("t1", home + "/.local/bin/env")
            noticed(home + "/.local/bin/env is not an export of t1 any more; nothing was deleted")
          })
        })
      })
    },
    "export-cancel": function() {
      exportsShown(function() {
        DistroboxState.addExport("t1", "bin", "/usr/bin/env")
        until("the run", 3000, function() { return DistroboxState.stepJob && DistroboxState.stepJob.step === "run" }, function() {
          after(200, function() {
            DistroboxState.cancel()
            noticed("Cancelled while exporting /usr/bin/env; it may be on the desktop already")
          })
        })
      })
    },
    "convert-ok": function() {
      converted(function() {
        until("the end", 3000, function() { return idle() && DistroboxState.streamExit !== -1 }, function() {
          var log = DistroboxState.log.join("\n")
          finish(DistroboxState.lastError ? "notice: " + DistroboxState.lastError
            : DistroboxState.streamExit !== 0 ? "exit " + DistroboxState.streamExit
            : log.indexOf("still there as the image dev:migrate-") === -1 ? "no image in the log: " + log : "")
        })
      })
    },
    "convert-own-home": function() {
      listed(function() {
        DistroboxState.checkConvert(Model.boxByName(DistroboxState.boxes, "dev"), function() { finish("asked") })
        noticed("dev cannot be converted: it has a home of its own, and distrobox 2.0 deletes such a box without making it again")
      })
    },
    "convert-changed": function() { convertEnds("dev cannot be converted: it changed since you were asked", -1) },
    "convert-declined": function() { convertEnds("dev was not converted; it is still there", 1) },
    "convert-fail": function() { convertEnds("dev was removed but not made again. Its contents are in the image dev:migrate-20261231-104217: press c and use it as the image", 1) },
    "convert-remade": function() { convertEnds("dev was made again, but converting it did not finish; its old contents are also in the image dev:migrate-20261231-104215", 1) },
    "convert-unknown": function() { convertEnds("It is not known whether dev is still there; its contents are in the image dev:migrate-20261231-104217", 1) },
    "convert-cancel": function() {
      converted(function() {
        until("the removal", 3000, function() { return DistroboxState.streamStep === "Removing the old box" }, function() {
          after(200, function() {
            DistroboxState.cancel()
            noticed("dev was removed but not made again. Its contents are in the image dev:migrate-20261231-104215: press c and use it as the image")
          })
        })
      })
    },
    "convert-cancel-check": function() {
      listed(function() {
        DistroboxState.checkConvert(Model.boxByName(DistroboxState.boxes, "dev"), function() { finish("asked") })
        until("the check", 3000, function() { return DistroboxState.stepJob && DistroboxState.stepJob.step === "inspect" }, function() {
          after(200, function() {
            DistroboxState.cancel()
            noticed("Checking dev cancelled; nothing was changed")
          })
        })
      })
    },
    "erase-query": function() { erased("dev is deleted, but its home " + eraseHome + " was kept: cannot connect") },
    "erase-shared": function() { erased("dev is deleted, but its home " + eraseHome + " was kept: another container uses " + eraseHome) },
    "erase-cancel": function() { eraseCancelled("gone", "erase", "Cancelled while deleting " + eraseHome + "; part of it may be gone") },
    "erase-cancel-check": function() { eraseCancelled("delete", "inspect", "Deleting dev cancelled; its home " + eraseHome + " was kept") },
    "erase-cancel-box": function() { eraseCancelled("delete", "remove", "Deleting dev cancelled; its home " + eraseHome + " was kept") },
    "erase-cancel-gone": function() { eraseCancelled("gone", "inspect", "Deleting dev cancelled; its home " + eraseHome + " was kept") },
    "erase-kill": function() {
      DistroboxState.killDelayMs = 300
      eraseCancelled("gone", "erase", "deleting dev did not stop, so it was killed. Cancelled while deleting " + eraseHome + "; part of it may be gone")
    },
    "erase-ask-cancel": function() {
      listed(function() {
        var asked = 0
        DistroboxState.checkHome(Model.boxByName(DistroboxState.boxes, "dev"), function() { asked += 1 })
        after(400, function() {
          if (DistroboxState.start("dev")) { finish("the lock was free"); return }
          DistroboxState.cancel()
          until("the cancel", 1000, idle, function() {
            after(300, function() { finish(asked === 0 && DistroboxState.lastError === "Checking the home of dev cancelled" ? "" : "asked " + asked + ", notice: " + DistroboxState.lastError) })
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

    "version-1": function() { versioned("1.8.2.5") },
    "version-2": function() { versioned("2.0.0") },

    "delete-refused": function() {
      listed(function() {
        var id = DistroboxState.boxes[0].fullId
        DistroboxState.acquire("view")
        DistroboxState.remove("shared", id, "podman")
        until("the end", 3000, idle, function() {
          var polls = DistroboxState.polls
          DistroboxState.refresh()
          until("a new list", 3000, function() { return DistroboxState.polls >= polls && !DistroboxState.loading }, function() {
            if (names() !== "shared" || DistroboxState.boxes[0].fullId !== id) finish("the box left the list")
            else noticed("cannot remove container: device or resource busy")
          })
        })
      })
    },

    // The list does not have t1: only distrobox itself can say it exists.
    "create-taken-1": function() {
      listed(function() {
        after(300, function() {
          DistroboxState.create(form(""))
          streamed("Distrobox named 'v1-a' already exists.", pass)
        })
      })
    },
    "create-taken-2": function() {
      listed(function() {
        after(300, function() {
          DistroboxState.create(form(""))
          streamed("Distrobox named 'v2-a' already exists.", pass)
        })
      })
    },

    "gone-start": function() {
      listed(function() { DistroboxState.start("gone"); noticed("gone no longer exists") })
    },
    "gone-restart": function() {
      listed(function() { DistroboxState.restart("gone"); noticed("gone no longer exists") })
    },
    "gone-upgrade": function() {
      listed(function() { DistroboxState.upgrade("gone"); streamed("gone no longer exists", pass) })
    },
    "gone-upgrade-all": function() {
      listed(function() {
        DistroboxState.upgrade("")
        streamed("upgrade failed for gone — o shows the log", function() {
          var results = DistroboxState.streamResults.map(function(r) { return r.name + ":" + (r.code === 0) }).join(",")
          finish(results === "gone:false,z:true" ? "" : "wrong results: " + results)
        })
      })
    },

    // Sent before distrobox said which version it is.
    "comma-early": function() {
      var early = DistroboxState.create(form("/a:/b:ro,z"))
      if (early || DistroboxState.lastError.indexOf("version") === -1) { finish("not held back: " + DistroboxState.lastError); return }
      until("the version", 3000, function() { return DistroboxState.version === "2.0.0" }, function() {
        var late = DistroboxState.create(form("/a:/b:ro,z"))
        after(300, function() { finish(late ? "the comma was let through" : "") })
      })
    },
    "comma-unknown": function() {
      after(500, function() {
        DistroboxState.create(form("/a:/b:ro,z"))
        until("the create", 3000, function() { return DistroboxState.streamExit === 0 }, pass)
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
