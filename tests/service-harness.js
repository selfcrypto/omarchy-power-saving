// Runs Service.qml's own properties, functions, timers and change handlers in
// a headless Quickshell. Processes, idle monitors and file views are inert
// stand-ins, HOME is a temp folder, and the host writer is a fake that keeps
// the entry it was given. Nothing here can lock, suspend or touch the displays.
// A stand-in process only records `command` and `running`; a test ends a run
// by setting `running` false and calling what the real onExited would.
//
// `runService(body)` runs `body` (QML JavaScript) once the service is up and
// returns { code, output, results }. In `body`:
//   check(condition, message)  fails the run when false
//   result(key, value)         reported back in `results`
//   config(entry)              a shell.json load with `entry` as this plugin's entry
//   hostEntry                  the last entry the fake host was given
//   disk                       this plugin's entry as a file view reload reads it
//                              (next tick, or at once when the service waits for the load)
//   screensaverToggleFile.exists, stayAwakeStateFile.exists
//                              whether the flag file is there when the service reads
//                              it (as the service has it until a test sets it)
//   ipc                        the functions of the IPC target
//   after(ms, fn)              runs fn later
//   sleepAnHour()              what a real sleep does to the clocks: the wall
//                              clock the service reads moves on, sleepClock does not
//   done()                     ends the run; every body must call it
//
// `runService(body, options)` options:
//   shellEntry   this plugin's entry in a real $HOME/.config/omarchy/shell.json
//   realConfig   shellConfigFile is Service.qml's own FileView (watcher and
//                handlers), and fileHost(entry, delayMs) installs a host that
//                writes that file through another FileView, delayMs late, and,
//                like the real host, answers false when its copy already
//                holds the entry (hostWrites counts the writes). With it:
//                  hostSet(key, value)  what `omarchy bar set` does: the host's copy
//                                       changes at once, the file delayMs later
//                  hostUnset(key)       the same for a key taken out of the entry
//                  addPanel()           a panel as the bar makes it, with Panel.qml's
//                                       own hand-over of `settings`: gets `bar`, then
//                                       the host's copy of the entry, then every change
//                                       of it before the call that made it returns
//                  addBarePanel()       the same, before the bar sets `settings`
//                  removePanel(panel)   its monitor is gone
//   realFlags    the screensaver and Stay Awake flags with Service.qml's own
//                probes, writers and watchers, on files in the temp HOME.
//                omarchy-toggle is a stand-in that waits 0.3 s before it writes
//   timeoutMs    run time limit (default 8000)
//   inspect(dir) called with the temp HOME before it is removed
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const repo = path.resolve(__dirname, "..")

function quickshellAvailable() {
  return spawnSync("quickshell", ["--version"], { encoding: "utf8" }).status === 0
}

function block(source, start, end) {
  const from = source.indexOf(start)
  const to = source.indexOf(end, from)
  if (from < 0 || to < 0) throw new Error("Service.qml marker not found: " + (from < 0 ? start : end))
  return source.slice(from, to)
}

function serviceQml(body, options) {
  options = options || {}
  const source = fs.readFileSync(path.join(repo, "Service.qml"), "utf8")
  const props = block(source, "  // Injected", "  function secondsFromConfig")
  const panel = block(fs.readFileSync(path.join(repo, "Panel.qml"), "utf8"), "  readonly property var svc:", "  readonly property bool stayAwake:")
  const functions = (source.match(/^  function [\s\S]*?^  }/gm) || []).join("\n")
  const timers = (source.match(/^  Timer \{[\s\S]*?^  }/gm) || []).join("\n")
  // With their continuation lines (indented deeper).
  const commands = (source.match(/^  readonly property (?:string (?:displaysOnCheck|dpmsOffCommand|dpmsOnCommand|displaysOffCheck|standbyOffCommand|screensaverStopCommand|nativeScreensaverStopCommand|nativeInstalledCheck|terminalScreensaver\w*Command|nativeLayersCheck|nativeLockedCheck|nativeLaunchWait|nativeScreensaver(?:Force)?Command|lockedCheck|lockCommand|logindManager|logindCall)|int screensaver(?:Skipped|Mode)ExitCode):.*(?:\n    .*)*$/gm) || []).join("\n")
  const processes = [...source.matchAll(/^  Process \{\n    id: (\w+)/gm)].map(m => m[1])
  const fileViews = [...source.matchAll(/^  FileView \{\n    id: (\w+)/gm)].map(m => m[1])
  const handlers = block(source, "  onCycleEnabledChanged:", "  Timer {\n    id: orderNoteTimer")
  const flagFiles = { screensaverToggleFile: "screensaverOff", stayAwakeStateFile: "stayAwake" }
  const ipc = block(source, "  IpcHandler {", "\n  }\n").replace(/IpcHandler \{\n    target: "idle"/, "QtObject {\n    id: ipc") + "\n  }"
  const realFileViews = (options.realConfig ? ["shellConfigFile"] : [])
    .concat(options.realFlags ? ["screensaverToggleFile", "stayAwakeStateFile", "togglesDirWatcher", "stayAwakeStateDirWatcher"] : [])
  const realProcesses = options.realFlags ? ["screensaverToggleProbe", "screensaverToggleWriter", "stayAwakeStateProbe", "stayAwakeStateWriter"] : []
  const real = realFileViews.map(id => ["FileView", id]).concat(realProcesses.map(id => ["Process", id])).map(([type, id]) => {
    const m = source.match(new RegExp("^  " + type + " \\{\\n    id: " + id + "\\n[\\s\\S]*?^  }", "m"))
    if (!m) throw new Error("Service.qml " + type + " not found: " + id)
    return m[0]
  })
  const stubs = processes.filter(id => realProcesses.indexOf(id) < 0).map(id => `  QtObject { id: ${id}; property bool running: false; property var command: [] }`)
    .concat(real)
    .concat(Object.keys(flagFiles).filter(id => realFileViews.indexOf(id) < 0).map(id => `  QtObject { id: ${id}; property var exists: null; readonly property bool loaded: exists === null ? root.${flagFiles[id]} : exists; function reload() {} function waitForJob() { return true } }`))
    .concat(fileViews.filter(id => realFileViews.indexOf(id) < 0 && !flagFiles[id]).map(id => `  QtObject { id: ${id}; property int reloads: 0; function reload() { reloads++; root.stubReload("${id}") } function waitForJob() { root.stubWait("${id}"); return true } }`))
    .join("\n")
  // With their continuation lines (indented deeper).
  const ownActions = (source.match(/^  readonly property (?:bool (?:ownAction\w+|sleepRunning)|real watchIdleSeconds):.*(?:\n    .*)*$/gm) || []).join("\n")
  const scaffold = `
  Component { id: monitorComponent
    QtObject {
      property string stage: ""
      property real timeout: 0
      property bool respectInhibitors: true
      property bool isIdle: false
    }
  }
  ${ownActions}
  ElapsedTimer { id: sleepClock }
  onOwnActionRunningChanged: markOwnAction()
  property var hostEntry: ({})
  property var disk: null
  // A stand-in reload loads disk on the next tick, or at once on waitForJob.
  property bool diskLoadQueued: false
  function stubReload(id) {
    if (id !== "shellConfigFile" || disk === null) return
    diskLoadQueued = true
    Qt.callLater(function() { if (diskLoadQueued) { diskLoadQueued = false; config(disk) } })
  }
  function stubWait(id) {
    if (id !== "shellConfigFile" || !diskLoadQueued) return
    diskLoadQueued = false
    config(disk)
  }
  property double wallShift: 0
  function wallNow() { return Date.now() + wallShift }
  function sleepAnHour() { wallShift += 3600000 }
  property bool finished: false
  Component { id: laterComponent; Timer { repeat: false } }
  function check(condition, message) {
    if (!condition) { console.log("FAIL " + message); Qt.exit(1); throw new Error(message) }
  }
  function result(key, value) { console.log("RESULT " + key + "=" + JSON.stringify(value)) }
  function config(entry) {
    applyShellConfigText(JSON.stringify({ bar: { layout: { right: [Object.assign({ id: pluginId }, entry)] } } }))
  }
  function after(ms, fn) {
    var t = laterComponent.createObject(root, { interval: ms })
    t.triggered.connect(function() { fn(); t.destroy() })
    t.start()
  }
  function done() { finished = true; Qt.exit(0) }
  property var hostMemory: null
  property int hostWrites: 0
  ${options.realConfig ? `FileView { id: hostWriter; path: root.shellConfigPath; atomicWrites: true; printErrors: false }
  property int hostDelayMs: 0
  property var panels: []
  Component { id: panelComponent
    QtObject {
      property var bar: null
      property var settings: ({})
    ${panel}
    }
  }
  function fileHost(entry, delayMs) {
    root.hostMemory = JSON.parse(JSON.stringify(entry))
    root.hostDelayMs = delayMs
    root.shell = { updateEntryInline: function(id, next) {
      if (JSON.stringify(next) === JSON.stringify(root.hostMemory)) return false
      root.hostEntry = JSON.parse(JSON.stringify(next))
      hostAccept(next)
      return true
    } }
  }
  function hostAccept(next) {
    root.hostMemory = JSON.parse(JSON.stringify(next))
    root.hostWrites++
    for (var i = 0; i < root.panels.length; i++) injectSettings(root.panels[i])
    var text = JSON.stringify({ bar: { layout: { right: [Object.assign({ id: pluginId }, next)] } } })
    if (hostDelayMs > 0) after(hostDelayMs, function() { hostWriter.setText(text) })
    else hostWriter.setText(text)
  }
  function hostSet(key, value) {
    var next = JSON.parse(JSON.stringify(root.hostMemory))
    next[key] = value
    hostAccept(next)
  }
  function hostUnset(key) {
    var next = JSON.parse(JSON.stringify(root.hostMemory))
    delete next[key]
    hostAccept(next)
  }
  function removePanel(panel) {
    root.panels = root.panels.filter(function(p) { return p !== panel })
    panel.destroy()
  }
  function injectSettings(panel) { panel.settings = JSON.parse(JSON.stringify(root.hostMemory)) }
  function addBarePanel() {
    var panel = panelComponent.createObject(root)
    panel.bar = { shell: { serviceFor: function(id) { return id === pluginId ? root : null } } }
    root.panels = root.panels.concat([panel])
    return panel
  }
  function addPanel() {
    var panel = addBarePanel()
    injectSettings(panel)
    return panel
  }` : ""}
  Component.onCompleted: Qt.callLater(function() {
    root.shell = { updateEntryInline: function(id, next) { root.hostEntry = JSON.parse(JSON.stringify(next)); return true } }
    root.stayAwakeStateLoaded = true
    root.screensaverToggleLoaded = true
    try {
      ${body}
    } catch (error) {
      console.log("FAIL " + error)
      Qt.exit(1)
    }
  })
  Timer { interval: ${options.timeoutMs || 8000}; running: true; onTriggered: if (!root.finished) { console.log("FAIL timeout"); Qt.exit(2) } }
`
  return "import QtQuick\nimport Quickshell\nimport Quickshell.Io\nimport \"IdleModel.js\" as IdleModel\nItem {\n  id: root\n"
    + [props, functions, timers, commands, stubs, handlers, ipc].join("\n").replaceAll("Date.now()", "root.wallNow()") + "\n" + scaffold + "\n}\n"
}

function runService(body, options) {
  options = options || {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "power-saving-service-"))
  try {
    fs.mkdirSync(path.join(dir, "runtime"), { mode: 0o700 })
    fs.copyFileSync(path.join(repo, "IdleModel.js"), path.join(dir, "IdleModel.js"))
    if (options.shellEntry) {
      fs.mkdirSync(path.join(dir, ".config", "omarchy"), { recursive: true })
      fs.writeFileSync(path.join(dir, ".config", "omarchy", "shell.json"), JSON.stringify(
        { bar: { layout: { right: [Object.assign({ id: "io.github.selfcrypto.power-saving" }, options.shellEntry)] } } }))
    }
    fs.writeFileSync(path.join(dir, "shell.qml"), serviceQml(body, options))
    if (options.realFlags) {
      for (const d of ["bin", ".local/state/omarchy/toggles", ".local/state/omarchy/indicators"]) fs.mkdirSync(path.join(dir, d), { recursive: true })
      fs.writeFileSync(path.join(dir, "bin", "omarchy-toggle"), "#!/bin/sh\nsleep 0.3\nf=\"$HOME/.local/state/omarchy/toggles/$1\"\n[ \"$2\" = on ] && touch \"$f\" || rm -f \"$f\"\n", { mode: 0o755 })
    }
    const env = Object.assign({}, process.env, options.realFlags ? { PATH: path.join(dir, "bin") + ":" + process.env.PATH } : {}, {
      HOME: dir, QT_QPA_PLATFORM: "offscreen", GSETTINGS_BACKEND: "memory",
      XDG_RUNTIME_DIR: path.join(dir, "runtime"), XDG_CACHE_HOME: path.join(dir, "cache"),
      XDG_STATE_HOME: path.join(dir, "state"), XDG_CONFIG_HOME: path.join(dir, "config")
    })
    delete env.WAYLAND_DISPLAY
    delete env.HYPRLAND_INSTANCE_SIGNATURE
    const run = spawnSync("quickshell", ["-p", path.join(dir, "shell.qml"), "--no-color"],
      { env, encoding: "utf8", timeout: (options.timeoutMs || 8000) + 7000 })
    const output = (run.stdout || "") + (run.stderr || "")
    const results = {}
    for (const m of output.matchAll(/RESULT (\w+)=(.*)$/gm)) results[m[1]] = JSON.parse(m[2])
    if (options.inspect) options.inspect(dir)
    return { code: run.status, output, results }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

module.exports = { quickshellAvailable, runService }
