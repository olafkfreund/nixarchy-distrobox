pragma Singleton

import QtQuick
import Quickshell
import Quickshell.Io
import "Model.js" as Model

// Everything the plugin knows about distrobox, and every way it talks to it.
// Nothing here draws.
//
// One instance for the bar and the menu (qmldir makes this a singleton), so
// that "one mutation at a time" holds across both surfaces and a log started
// in one is there to watch in the other.
Singleton {
  id: root

  // {refreshIntervalSec, showStopped, containerManager}. Whichever surface
  // opened last writes it; both read the same bar entry, so they agree.
  property var settings: ({})

  readonly property int refreshIntervalSec: Math.max(5, Number(settings.refreshIntervalSec || 30))
  readonly property bool showStopped: settings.showStopped !== false
  readonly property string engine: Model.engineFor(settings.containerManager)
  readonly property string hostHome: Quickshell.env("HOME") || ""
  readonly property string templatesPath: Model.templatesPath(settings.templatesFile, hostHome)

  // A token to prove from outside that every surface holds this one instance.
  readonly property string instanceId: Math.random().toString(36).substring(2, 10)

  // ------------------------------------------------------------ interest
  //
  // Surfaces say when they need data. A bar keeps the slow poll alive for its
  // glyph; an open view polls fast. Nothing polls when neither holds on.

  property int bars: 0
  property int views: 0
  readonly property bool background: bars > 0
  readonly property bool active: views > 0

  function acquire(kind) {
    if (kind === "bar") bars += 1
    else { views += 1; checkVersion() }
  }

  function release(kind) {
    if (kind === "bar") bars = Math.max(0, bars - 1)
    else views = Math.max(0, views - 1)
  }

  // ---------------------------------------------------------------- data

  property var rawBoxes: []
  property var homes: ({})
  // By container ID as well: the distrobox.version label, "" when it has none.
  property var formats: ({})
  property string homesKey: ""
  readonly property var boxes: Model.normalizeBoxes(rawBoxes, homes, hostHome, Model.canConvert(version) ? formats : null)
  readonly property var counts: Model.counts(boxes)

  property bool reachable: true
  property bool loading: false
  property bool everLoaded: false
  property string lastError: ""
  // How many list queries have run: the `status` hook reports it, so "does it
  // poll while closed" can be measured from outside rather than assumed.
  property int polls: 0

  // ------------------------------------------------------------- version

  // distrobox's own number, or "" when it cannot be read. Asked at load and
  // whenever a surface opens, so an upgrade is noticed.
  property string version: ""
  // Not versionProcess.running: that is announced one event-loop turn late.
  property bool versionChecking: false

  function checkVersion() {
    if (root.versionChecking) return
    root.versionChecking = true
    versionProcess.command = Model.versionArgv(root.engine)
    versionProcess.running = true
  }

  Component.onCompleted: checkVersion()

  // ------------------------------------------------------------ the lock

  property string pendingName: ""
  property string pendingVerb: ""
  // Follow-up commands of a multi-step action (restart = stop, then start).
  property var queue: []
  // A delete's first step prints the container's ID; anything but this one
  // drops the rest of the queue. Empty for every other command.
  property string expectId: ""
  // The box being converted, while distrobox does it; see Model.convertLine.
  property var convertJob: null
  // A job that takes one step at a time (Model.jobStep), and who asked for it.
  property var stepJob: null
  property var stepDone: null
  readonly property bool processRunning: actionProcess.running || streamProcess.running
  readonly property bool mutating: actionProcess.running || streaming || queue.length > 0

  // Set by cancel() while the command it stopped is still exiting. SIGTERM
  // gives a non-zero code, so without this a deliberate cancel would report
  // itself as "failed (exit 15)". The exit clears it, and so does starting
  // anything: left set, it would hide the next failure.
  property bool cancelling: false

  // Goes up when an operation starts or is cancelled. The next step of a
  // restart or an upgrade-all waits one tick; it runs only if this has not
  // moved meanwhile, so a cancel between two steps ends the operation.
  property int opId: 0

  // --------------------------------------------------------------- stream

  property var log: []
  property string streamTitle: ""
  property string streamName: ""
  property int streamExit: -1
  // Upgrade-all: the boxes still to go ({name, argv}) and how each one ended.
  // The queue counts as streaming, so the lock holds between two boxes.
  property var streamQueue: []
  property var streamResults: []
  property bool streamAll: false
  // The box being upgraded was not there: distrobox asked whether to create it.
  property bool streamGone: false
  readonly property bool streaming: streamProcess.running || streamQueue.length > 0
  property bool streamCancelled: false
  // A created box is being started and exported from: the log is not done yet.
  property bool finishing: false
  readonly property bool logRunning: streaming || finishing

  // What the stream is doing, and for how long. The clock ticks only while
  // somebody looks; the time comes from the two ends, so it is right anyway.
  property string streamStep: ""
  property int streamTotal: 1
  property int streamIndex: 0
  property double streamStarted: 0
  property double streamEnded: 0
  property double streamNow: 0
  readonly property int streamSeconds: Math.max(0, Math.floor(((streamEnded || streamNow) - streamStarted) / 1000))
  readonly property string streamProgress: Model.progressText({
    step: streamStep, name: streamName, total: streamTotal, done: streamIndex
  })

  Timer {
    interval: 1000
    running: root.logRunning && root.active
    repeat: true
    triggeredOnStart: true
    onTriggered: root.streamNow = Date.now()
  }

  // -------------------------------------------------------------- refresh

  function refresh() {
    if (listProcess.running) return
    root.loading = true
    root.polls += 1
    listProcess.engine = root.engine
    listProcess.command = Model.listArgv(root.engine)
    listProcess.running = true
  }

  Timer {
    interval: root.refreshIntervalSec * 1000
    running: root.background || root.active
    repeat: true
    triggeredOnStart: true
    onTriggered: root.refresh()
  }

  Timer {
    interval: 3000
    running: root.active
    repeat: true
    onTriggered: root.refresh()
  }

  // Opening a surface also re-reads the templates file: FileView cannot watch
  // a file (or a directory) that did not exist yet, so a boxes.ini made after
  // the shell started would otherwise never load.
  onActiveChanged: if (active) { refresh(); templatesFile.reload() }

  // The list came from the old engine: forget it and its homes.
  onEngineChanged: {
    root.rawBoxes = []
    root.homes = ({})
    root.formats = ({})
    root.homesKey = ""
    root.exportList = null
    root.everLoaded = false
    root.endLog("The engine changed; press L again")
    if (root.active || root.background) root.refresh()
  }

  // True when a query was started for an engine that is no longer selected.
  // Its answer is about other boxes, so the caller drops it: shown under this
  // engine, a delete could hit a box of the same name. The switch could not
  // start its own query while this one ran, so ask again now.
  function stale(proc) {
    if (proc.engine === root.engine) return false
    root.homesKey = ""
    if (root.active || root.background) Qt.callLater(root.refresh)
    return true
  }

  // Homes are one inspect per change of the set of containers, never per poll.
  // By ID: a box made again under the same name can have another home.
  function refreshHomes(names, ids) {
    var key = ids.slice().sort().join("\n")
    if (key === root.homesKey || homesProcess.running) return
    root.homesKey = key
    var argv = Model.inspectHomesArgv(root.engine, names)
    if (!argv) { root.homes = ({}); root.formats = ({}); return }
    homesProcess.engine = root.engine
    homesProcess.command = argv
    homesProcess.running = true
  }

  // -------------------------------------------------------------- actions

  // A "Busy: …" refusal is about the operation that held the lock; once that
  // ends, the notice is wrong, so every exit handler drops it.
  function clearBusyNotice() {
    if (root.lastError.indexOf("Busy: ") === 0) root.lastError = ""
  }

  function busyText() {
    return Model.busyText(root.streaming, root.streamTitle, root.pendingVerb, root.pendingName)
  }

  // The way out of a command that never exits. Process has no kill(): setting
  // `running` false sends SIGTERM, `exited` fires, and the lock releases
  // through the derived property, so nothing new has to be unset afterwards.
  //
  // The queues are cleared FIRST. onExited starts the next command while one
  // is waiting, so cancelling with a queue still loaded would hand the lock
  // straight to the next box instead of giving it back.
  // Stops everything the command started, not just the command.
  //
  // Every mutation is spawned through Model.detached(), so it leads a session
  // of its own and one group signal reaches the whole tree -- `distrobox` is a
  // chain of bash scripts, measured four levels deep before the engine, so
  // signalling only the process we spawned left the engine pulling.
  //
  // This is safe ONLY because Quickshell does not setsid its own Process
  // children: ours therefore is not already a group leader, `setsid` does not
  // fork, and processId is the session leader we are signalling. If that ever
  // changes upstream, setsid would fork, processId would be a wrapper that
  // exits at once, and the lock would release while the work continued.
  // `pgid == processId` is the thing to check if this ever misbehaves.
  //
  // Skipped silently when the pid is not yet assigned; the SIGTERM still
  // happens.
  function killGroup(proc) {
    var argv = Model.killGroupArgv(proc.processId, "TERM")
    if (!argv || killProcess.running) return
    killProcess.command = argv
    killProcess.running = true
  }

  // TERM can be ignored, and then the lock would be held for as long as the
  // command likes. Started by cancel(), stopped by the exit it waits for, so
  // it only fires on the very process that was cancelled.
  property int killDelayMs: 10000
  Timer {
    id: killTimer
    // What a cancelled delete left behind, said after a kill too.
    property string note: ""
    property var proc: null
    property var pid: null
    property string label: ""
    property bool forced: false
    interval: root.killDelayMs
    onTriggered: root.forceKill()
  }

  function forceKill() {
    var argv = Model.killGroupArgv(killTimer.pid, "KILL")
    if (!argv || !killTimer.proc.running || killTimer.proc.processId !== killTimer.pid) return
    killTimer.forced = true
    forceKillProcess.command = argv
    forceKillProcess.running = true
    root.lastError = killTimer.label + " did not stop — killing it, K tries again" + (killTimer.note ? ". " + killTimer.note : "")
  }

  // Every exit handler starts here. Only the exit proves the kill worked.
  function killSettled() {
    killTimer.stop()
    if (killTimer.forced) root.lastError = killTimer.label + " did not stop, so it was killed" + (killTimer.note ? ". " + killTimer.note : "")
    killTimer.forced = false
  }

  function cancel() {
    var target = Model.cancelTarget(root.mutating, root.streaming, root.streamTitle,
                                    root.pendingVerb, root.pendingName)
    if (!target) return false
    if (root.cancelling) {
      // Already asked to stop. Only a kill that did not work is repeated.
      if (killTimer.forced) root.forceKill()
      return true
    }
    root.opId += 1
    root.cancelling = true
    root.queue = []
    root.streamQueue = []
    root.streamAll = false
    killTimer.note = root.stepJob ? Model.jobCancelled(root.stepJob) : ""
    root.lastError = killTimer.note || target.label + " cancelled"
    root.stepJob = null
    root.stepDone = null
    if (root.finishing && target.process !== "stream") {
      root.streamCancelled = true
      root.streamEnded = Date.now()
      root.appendLog("── cancelled")
    }
    root.finishing = false
    if (target.process === "stream") {
      root.streamCancelled = true
      root.appendLog("── cancelled")
    }
    // Asked of the processes, not of `processRunning`: Quickshell announces a
    // start one event-loop turn late, so the binding can miss a new command.
    if (!actionProcess.running && !streamProcess.running) {
      // Between two steps: no exit is coming to finish this.
      root.cancelling = false
      if (target.process === "stream") root.streamEnded = Date.now()
      root.pendingVerb = ""
      root.pendingName = ""
      if (root.active || root.background) root.refresh()
      return true
    }
    killTimer.proc = target.process === "stream" ? streamProcess : actionProcess
    killTimer.pid = killTimer.proc.processId
    killTimer.label = target.label
    killTimer.restart()
    // The group first, then the process itself. `running = false` SIGTERMs
    // only what we spawned, which is the head of a bash chain; the group
    // signal is what reaches the engine at the end of it.
    root.killGroup(killTimer.proc)
    killTimer.proc.running = false
    return true
  }

  // Only boxes the selected engine listed. `distrobox enter` on a name it
  // cannot find asks "Create it now? [Y/n]", and every non-answer (EOF,
  // DBX_NON_INTERACTIVE) means yes: a start would create a box. So a name
  // that is not in the list never reaches a command, whoever asked for it
  // (a key, a row button, or IPC).
  function known(name) {
    if (Model.boxByName(root.boxes, name)) return true
    root.lastError = "No box called " + name + " in " + root.engine
    return false
  }

  // Starts a command and answers any question it asks with "n", then closes
  // stdin. A command that asks nothing ignores it; the one question distrobox
  // can still ask here (a box deleted between the list and the command) gets
  // a no, instead of a hang with the lock held.
  function launch(proc, argv) {
    proc.stdinEnabled = true
    proc.command = argv
    proc.running = true
    proc.write("n\n")
    proc.stdinEnabled = false
  }

  // Every mutation comes through here. Refuses, with a reason, while anything
  // else mutates; the argv is null when a name failed validation.
  function run(argvs, verb, name) {
    if (root.mutating) { root.lastError = root.busyText(); return false }
    if (!argvs || argvs.length === 0 || !argvs[0]) return false
    for (var i = 0; i < argvs.length; i++) if (!argvs[i]) return false
    root.lastError = ""
    root.opId += 1
    root.cancelling = false
    root.pendingVerb = verb
    root.pendingName = name || ""
    root.expectId = ""
    root.stepJob = null
    root.stepDone = null
    root.queue = argvs.slice(1)
    root.launch(actionProcess, argvs[0])
    return true
  }

  function start(name) { return known(name) && run([Model.startArgv(root.engine, name)], "starting", name) }
  function stop(name) { return known(name) && run([Model.stopArgv(root.engine, [name])], "stopping", name) }

  // Finds the directory that a delete with its home would delete, and gives
  // `done` the job to ask about. Read-only, but under the lock like the rest.
  function checkHome(box, done) {
    return runHome({ id: box.fullId, name: box.name, engine: root.engine, hostHome: root.hostHome }, "ask", "checking the home of", done)
  }

  // `job` is what checkHome gave: the box and the directory the user agreed to.
  function deleteWithHome(job) {
    if (job.engine !== root.engine) {
      root.lastError = "The engine changed since you were asked; nothing was deleted"
      return false
    }
    return runHome(job, "delete", "deleting", null)
  }

  // done(job) when the box can be converted; ask then, and pass it to convert().
  function checkConvert(box, done) {
    return runSteps(Model.convertStart({ id: box.fullId, name: box.name, engine: root.engine, hostHome: root.hostHome }, "ask"), "checking", box.name, done)
  }
  // started() once distrobox itself runs, after the last check.
  function convert(job, started) {
    if (job.engine !== root.engine) {
      root.lastError = "The engine changed since you were asked; nothing was changed"
      return false
    }
    return runSteps(Model.convertStart(job, "go"), "checking", job.name, started || null)
  }
  function convertEnded(code, wasCancelled) {
    var job = root.convertJob
    root.convertJob = null
    var ok = code === 0 && job.converted
    root.streamExit = ok ? 0 : wasCancelled ? -1 : code || 1
    if (!wasCancelled) root.appendLog("── exit " + code + " · " + (ok ? "done" : "failed"))
    if (ok) {
      root.lastError = ""
      root.appendLog("The old box is still there as the image " + job.image + ". Delete it when the new one works.")
      if (root.active || root.background) root.refresh()
      return
    }
    // What it printed does not say what is left.
    var after = Model.convertAfter(job)
    root.pendingVerb = "checking"
    root.pendingName = job.name
    nextTick(after.job, after.argv, function() { runSteps(after, "checking", job.name, null) })
  }
  // From one process to the other. A process still counts as running in its own
  // exit, so the next one waits a tick; the queue holds the lock meanwhile, and
  // K ends the job there.
  function nextTick(job, argv, start) {
    root.stepJob = job
    root.queue = [argv]
    var op = root.opId
    Qt.callLater(function() {
      if (op !== root.opId) return
      root.queue = []
      root.stepJob = null
      start()
    })
  }

  // What the template of the box being created wants exported, or null. The box
  // is started in the same log first; `starting` says that this is running.
  property var createExports: null
  function startCreated() {
    var job = root.createExports
    root.createExports = Object.assign({}, job, { starting: true })
    root.finishing = true
    root.pendingVerb = "starting"
    root.pendingName = job.name
    root.appendLog("The box is created. Starting it, to export from it.")
    root.streamGone = false
    root.streamStep = ""
    var argv = Model.startArgv(job.engine, job.name)
    nextTick(null, argv, function() {
      root.pendingVerb = ""
      root.pendingName = ""
      root.launch(streamProcess, argv)
    })
  }
  function exportCreated() {
    var first = Model.exportStart(root.createExports, "template")
    root.createExports = null
    if (!first) {
      root.lastError = "Nothing was exported: cannot export to " + root.hostHome
      root.createFinished(root.lastError)
      return
    }
    root.streamStep = "Exporting…"
    root.pendingVerb = "exporting from"
    root.pendingName = first.job.name
    nextTick(first.job, first.argv, function() {
      root.runSteps(first, "exporting from", first.job.name, function(end) { root.exportsRead(end) })
    })
  }
  // The last of create, start and export has ended, well or not.
  function createFinished(error) {
    root.finishing = false
    root.streamEnded = Date.now()
    root.streamExit = error ? 1 : 0
    root.appendLog(error || "The exports are made.")
  }

  // What `E` shows: {name, engine, apps, exports}, or null before the first look.
  property var exportList: null

  function showExports(name) {
    root.exportList = null
    return runExport(name, "show", "looking in", {})
  }
  function addExport(name, kind, path) {
    if (runExport(name, "add", "exporting from", { items: [{ kind: kind, path: path }] })) return true
    if (!root.mutating) root.lastError = "Not a path that can be exported: " + path
    return false
  }
  function dropExport(name, file) { return runExport(name, "drop", "taking back an export of", { file: file }) }
  function runExport(name, phase, verb, more) {
    var job = Object.assign({ name: name, engine: root.engine, hostHome: root.hostHome }, more)
    return runSteps(Model.exportStart(job, phase), verb, name, function(end) { root.exportsRead(end) })
  }
  function exportsRead(job) {
    if (job.engine !== root.engine) return
    var apps = job.apps || (root.exportList && root.exportList.name === job.name ? root.exportList.apps : [])
    root.exportList = { name: job.name, engine: job.engine, apps: apps, exports: job.exports }
  }

  function runHome(job, phase, verb, done) {
    var first = Model.homeStart(job, phase)
    if (!first) {
      root.lastError = "Cannot tell which directory is the home of " + job.name + "; nothing was deleted"
      return false
    }
    return runSteps(first, verb, job.name, done)
  }
  // A job whose every step decides the next one; see Model.jobStep.
  function runSteps(first, verb, name, done) {
    if (!first || !run([first.argv], verb, name)) return false
    root.stepJob = first.job
    root.stepDone = done
    return true
  }

  // `id` and `engine` are those of the box the question was about. The name
  // alone is not enough: it can mean another box by the time of the answer.
  function remove(name, id, engine) {
    if (engine !== root.engine) {
      root.lastError = "The engine changed since you were asked; nothing was deleted"
      return false
    }
    if (!known(name)) return false
    if (!id) {
      root.lastError = "Cannot tell which " + name + " to delete; nothing was deleted"
      return false
    }
    if (!run([Model.inspectIdArgv(root.engine, name), Model.removeArgv(root.engine, name)], "deleting", name)) return false
    root.expectId = id
    return true
  }

  function restart(name) {
    if (!known(name)) return false
    var argvs = Model.restartArgvs(root.engine, name)
    return argvs ? run(argvs, "restarting", name) : false
  }

  // With an engine: refused if that is no longer the one selected.
  function stopAll(engine) {
    if (engine && engine !== root.engine) {
      root.lastError = "The engine changed since you were asked; nothing was stopped"
      return false
    }
    if (root.mutating) { root.lastError = root.busyText(); return false }
    var names = []
    for (var i = 0; i < root.boxes.length; i++) if (root.boxes[i].up) names.push(root.boxes[i].name)
    if (names.length === 0) return false
    return run([Model.stopArgv(root.engine, names)], "stopping", "all")
  }

  function startStream(argv, title, name) {
    if (root.mutating) { root.lastError = root.busyText(); return false }
    if (!argv) return false
    root.lastError = ""
    root.opId += 1
    root.cancelling = false
    root.streamTitle = title
    root.streamName = name || ""
    root.streamExit = -1
    root.streamCancelled = false
    root.streamStep = ""
    root.streamTotal = 1
    root.streamIndex = 0
    root.streamResults = []
    root.streamStarted = root.streamNow = Date.now()
    root.streamEnded = 0
    root.log = ["$ " + title]
    root.streamGone = false
    root.convertJob = null
    root.createExports = null
    root.launch(streamProcess, argv)
    return true
  }

  function upgrade(name) {
    if (name) return known(name) && startStream(Model.upgradeArgv(root.engine, name), "upgrade " + name, name)
    var names = Model.boxNames(root.boxes)
    var argvs = Model.upgradeAllArgvs(root.engine, names)
    if (!argvs || !startStream(argvs[0], "upgrade all boxes", names[0])) return false
    root.streamAll = true
    root.streamTotal = names.length
    var rest = []
    for (var i = 1; i < names.length; i++) rest.push({ name: names[i], argv: argvs[i] })
    root.streamQueue = rest
    root.appendLog("── " + names[0])
    return true
  }

  function create(form) {
    // An answer still on its way is not an unknown version.
    if (root.versionChecking) {
      root.lastError = "Still checking the distrobox version; try again"
      return false
    }
    var argv = Model.createArgv(form, root.engine, root.boxes, root.hostHome, root.version)
    if (!startStream(argv, Model.formSummary(form), form ? String(form.name) : "")) return false
    if (form.exports) root.createExports = { name: String(form.name).trim(), engine: root.engine, hostHome: root.hostHome, wanted: form.exports, starting: false }
    return true
  }

  // One box of an upgrade-all ended: log it, then start the next on the next
  // tick (taken off the queue in the same step, so the lock never drops), or
  // finish with the summary. A box that fails does not stop the rest.
  function upgradeAllStep(code) {
    var results = root.streamResults.slice()
    results.push({ name: root.streamName, code: code })
    root.streamResults = results
    root.appendLog("── " + root.streamName + ": exit " + code)
    if (root.streamQueue.length > 0) {
      var op = root.opId
      Qt.callLater(function() {
        if (op !== root.opId) return
        var next = root.streamQueue[0]
        root.streamName = next.name
        root.streamIndex += 1
        root.streamStep = ""
        root.appendLog("── " + next.name)
        root.streamGone = false
        root.launch(streamProcess, next.argv)
        root.streamQueue = root.streamQueue.slice(1)
      })
      return
    }
    var summary = Model.upgradeSummary(results)
    root.streamAll = false
    root.streamEnded = Date.now()
    root.clearBusyNotice()
    root.streamExit = summary.failed.length > 0 ? 1 : 0
    root.appendLog(summary.text)
    if (summary.failed.length > 0)
      root.lastError = "upgrade failed for " + summary.failed.join(", ") + " — o shows the log"
    if (root.active || root.background) root.refresh()
  }

  // A line the command printed, not one of our own.
  function streamLine(line) {
    if (root.convertJob) root.convertJob = Model.convertLine(root.convertJob, Model.stripAnsi(line))
    root.streamStep = Model.streamStep(Model.stripAnsi(line)) || root.streamStep
    root.appendLog(line)
  }

  function appendLog(line) {
    var next = root.log.slice()
    next.push(Model.capLine(Model.stripAnsi(line)))
    if (next.length > 400) next.splice(0, next.length - 400)
    root.log = next
  }

  // ----------------------------------------------------------- side effects

  // Not a mutation: entering never changes the box, and distrobox enter waits
  // for any first-run setup by itself.
  function enter(name) {
    if (!known(name)) return false
    var argv = Model.enterArgv(root.engine, name)
    if (!argv) return false
    Quickshell.execDetached(argv)
    return true
  }

  // Read-only, so it never takes the lock and never touches the stream's log.
  // `done(lines)` is called once: with the log, or with why there is none. One
  // at a time: a new request ends the one before it.
  property var logWanted: null
  function readLog(box, done) {
    var argv = Model.logsArgv(root.engine, box.fullId)
    if (!argv) {
      done(["Cannot tell which box " + box.name + " is; refresh (u) and try again"])
      return
    }
    root.endLog("Interrupted by another log; press L again")
    root.logWanted = { argv: argv, name: box.name, done: done }
    root.startLog()
  }

  // While an ended one is still going away, its exit calls this again.
  function startLog() {
    if (!root.logWanted || logsProcess.running) return
    logsProcess.request = root.logWanted
    logsProcess.lines = []
    logsProcess.command = root.logWanted.argv
    logsProcess.running = true
  }

  function endLog(why) {
    var request = root.logWanted
    root.logWanted = null
    logsProcess.running = false
    if (request) request.done([why])
  }

  function runCopy(argv) {
    if (!argv || copyProcess.running) return
    copyProcess.command = argv
    copyProcess.running = true
  }

  function copyName(name) {
    runCopy(Model.copyArgv(name))
  }

  function copyText(text) {
    runCopy(Model.copyTextArgv(text))
  }

  function statusJson() {
    return JSON.stringify({
      instance: root.instanceId,
      engine: root.engine,
      version: root.version,
      bars: root.bars,
      views: root.views,
      polls: root.polls,
      mutating: root.mutating,
      pending: root.pendingVerb + (root.pendingName ? " " + root.pendingName : ""),
      streaming: root.streaming,
      stream: root.streamTitle,
      boxes: Model.boxNames(root.boxes),
      lastError: root.lastError
    })
  }

  // ------------------------------------------------------------ processes

  Process {
    id: listProcess
    property string engine: ""
    stdout: StdioCollector { id: listOut; waitForEnd: true }
    stderr: StdioCollector { id: listErr; waitForEnd: true }

    onExited: function(code) {
      root.loading = false
      if (root.stale(listProcess)) return
      root.everLoaded = true
      if (code !== 0) {
        root.reachable = false
        root.rawBoxes = []
        return
      }
      root.reachable = true
      root.rawBoxes = Model.parseJsonLines(listOut.text)
      root.refreshHomes(Model.boxNames(root.boxes), root.boxes.map(function(b) { return b.fullId }))
    }
  }

  Process {
    id: homesProcess
    property string engine: ""
    stdout: StdioCollector { id: homesOut; waitForEnd: true }
    onExited: function(code) {
      if (root.stale(homesProcess)) return
      // A box removed between list and inspect makes inspect fail, but it
      // still prints the others; take what came back.
      root.homes = Model.parseHomes(homesOut.text)
      root.formats = Model.parseFormats(homesOut.text)
      // Ask again after the next list.
      if (code !== 0) root.homesKey = ""
    }
  }

  Process {
    id: versionProcess
    stdout: StdioCollector { id: versionOut; waitForEnd: true }
    onExited: function(code) {
      root.version = code === 0 ? Model.parseVersion(versionOut.text) : ""
      root.versionChecking = false
    }
  }

  Process {
    id: actionProcess
    stdout: StdioCollector { id: actionOut; waitForEnd: true }
    stderr: StdioCollector { id: actionErr; waitForEnd: true }

    onExited: function(code) {
      root.killSettled()
      var cancelled = root.cancelling
      root.cancelling = false
      if (root.queue.length === 0 || code !== 0) root.clearBusyNotice()
      // Two failures distrobox can report with exit 0: a box that is not there
      // (it asked to create one, and got a no), and on 2.0 a refused delete.
      var starting = root.pendingVerb === "starting" || root.pendingVerb === "restarting"
      var refused = root.pendingVerb === "deleting" ? Model.deleteRefusal(actionOut.text) : ""
      if (starting && Model.goneBox(actionErr.text)) refused = root.pendingName + " no longer exists"
      if (root.stepJob) {
        var step = Model.jobStep(root.stepJob, code, actionOut.text, actionErr.text)
        var done = root.stepDone
        var convertNow = null
        root.stepJob = step.argv ? step.job : null
        if (step.argv) root.queue = [step.argv]
        else root.stepDone = null
        if (!step.argv && root.finishing) root.createFinished(step.error)
        if (step.error) root.lastError = step.error
        else if (step.stream) convertNow = step
        // An export can end with a reason and with a new list.
        if (step.job && !step.argv && !step.stream && done) Qt.callLater(function() { done(step.job) })
      } else if ((code !== 0 || refused) && !cancelled) {
        root.lastError = refused || Model.errorText(actionErr.text) || (root.pendingVerb + " failed (exit " + code + ")")
        root.queue = []
      }
      if (convertNow) {
        root.nextTick(convertNow.job, convertNow.stream, function() {
          root.pendingVerb = ""
          root.pendingName = ""
          if (root.startStream(convertNow.stream, "convert " + convertNow.job.name, convertNow.job.name))
            root.convertJob = convertNow.job
          if (done) done()
        })
        return
      }
      var expected = root.expectId
      root.expectId = ""
      if (code === 0 && !cancelled && expected && !Model.sameContainer(actionOut.text, expected)) {
        root.lastError = root.pendingName + " was replaced since you were asked; nothing was deleted"
        root.queue = []
      }
      if (root.queue.length > 0) {
        // Started on the next tick, not from inside this process's own exit.
        // The queue is only consumed in the same synchronous step that starts
        // the next command, so `mutating` never drops between the two.
        var op = root.opId
        Qt.callLater(function() {
          if (op !== root.opId) return
          var next = root.queue[0]
          root.queue = root.queue.slice(1)
          root.launch(actionProcess, next)
        })
        return
      }
      root.pendingVerb = ""
      root.pendingName = ""
      if (root.active || root.background) root.refresh()
    }
  }

  Process {
    id: streamProcess
    stdout: SplitParser { onRead: function(line) { root.streamLine(line) } }
    stderr: SplitParser {
      onRead: function(line) {
        if (Model.goneBox(line)) root.streamGone = true
        root.streamLine(line)
      }
    }

    onExited: function(code) {
      root.killSettled()
      var wasCancelled = root.cancelling
      root.cancelling = false
      if (root.streamAll && !wasCancelled) { root.upgradeAllStep(root.streamGone && code === 0 ? 1 : code); return }
      root.streamEnded = Date.now()
      root.clearBusyNotice()
      if (root.convertJob) { root.convertEnded(code, wasCancelled); return }
      if (wasCancelled) {
        // -1, not the SIGTERM code: LogView renders any code > 0 as a red
        // "failed", and a cancel the user asked for is not a failure. Same
        // reasoning as isStopCode() for a stopped box. The log's "── cancelled"
        // line and the notice say what happened.
        root.streamExit = -1
        if (root.active || root.background) root.refresh()
        return
      }
      var creating = root.streamTitle.indexOf("create ") === 0
      var starting = creating && root.createExports !== null && root.createExports.starting
      var refusal = creating && !starting ? Model.createRefusal(root.log) : root.streamGone ? root.streamName + " no longer exists" : ""
      var failed = code !== 0 || refusal !== ""
      if (creating && !starting && !failed && root.createExports) { root.startCreated(); return }
      if (starting && !failed) { root.exportCreated(); return }
      root.finishing = false
      root.streamExit = failed && code === 0 ? 1 : code
      root.appendLog("── exit " + code + " · " + (failed ? "failed" : "done"))
      if (starting && failed) root.lastError = root.streamName + " was created but did not start; nothing was exported — o shows the log"
      else if (refusal) root.lastError = refusal
      else if (code !== 0) root.lastError = root.streamTitle + " failed (exit " + code + ") — o shows the log"
      else if (creating)
        root.appendLog("The box is created. Its first start (s, or enter) finishes setting it up.")
      if (root.active || root.background) root.refresh()
    }
  }

  Process {
    id: logsProcess
    property var request: null
    property var lines: []
    function add(line) { lines = lines.concat([Model.capLine(Model.stripAnsi(line))]).slice(-400) }
    stdout: SplitParser { onRead: function(line) { logsProcess.add(line) } }
    stderr: SplitParser { onRead: function(line) { logsProcess.add(line) } }
    onExited: function(code) {
      if (root.logWanted !== logsProcess.request) { Qt.callLater(root.startLog); return }
      var request = root.logWanted
      root.logWanted = null
      if (request) request.done(Model.logResult(logsProcess.lines, code, request.name))
    }
  }

  Process { id: copyProcess }

  // Fire-and-forget, like copyProcess: cancel() must never wait on it.
  Process { id: killProcess }
  // Its own process: the TERM one could still be busy.
  Process { id: forceKillProcess }

  // The user's own templates (#8). Read and parsed here, never handed to
  // distrobox; a missing file is simply no templates.
  property var userTemplates: []
  property var templateFileErrors: []

  FileView {
    id: templatesFile
    path: root.templatesPath
    watchChanges: true
    blockLoading: false
    printErrors: false
    onFileChanged: reload()
    onLoaded: {
      var parsed = Model.fileTemplates(text())
      root.userTemplates = parsed.templates
      root.templateFileErrors = parsed.errors
    }
    onLoadFailed: function(err) {
      root.userTemplates = []
      root.templateFileErrors = []
    }
  }
}
