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
//   after(ms, fn)              runs fn later
//   done()                     ends the run; every body must call it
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

function serviceQml(body) {
  const source = fs.readFileSync(path.join(repo, "Service.qml"), "utf8")
  const props = block(source, "  // Injected", "  function secondsFromConfig")
  const functions = (source.match(/^  function [\s\S]*?^  }/gm) || []).join("\n")
  const timers = (source.match(/^  Timer \{[\s\S]*?^  }/gm) || []).join("\n")
  const commands = (source.match(/^  readonly property string (?:displaysOnCheck|dpmsOffCommand|dpmsOnCommand|screensaverStopCommand):.*$/gm) || []).join("\n")
  const processes = [...source.matchAll(/^  Process \{\n    id: (\w+)/gm)].map(m => m[1])
  const fileViews = [...source.matchAll(/^  FileView \{\n    id: (\w+)/gm)].map(m => m[1])
  const handlers = block(source, "  onCycleEnabledChanged:", "  Timer {\n    id: orderNoteTimer")
  const stubs = processes.map(id => `  QtObject { id: ${id}; property bool running: false; property var command: [] }`)
    .concat(fileViews.map(id => `  QtObject { id: ${id}; property int reloads: 0; function reload() { reloads++; root.stubReload("${id}") } }`))
    .join("\n")
  // With their continuation lines (indented deeper).
  const ownActions = (source.match(/^  readonly property (?:bool ownAction\w+|real watchIdleSeconds):.*(?:\n    .*)*$/gm) || []).join("\n")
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
  onOwnActionRunningChanged: markOwnAction()
  property var hostEntry: ({})
  property var disk: null
  function stubReload(id) {
    if (id === "shellConfigFile" && disk !== null) Qt.callLater(function() { config(disk) })
  }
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
  Timer { interval: 8000; running: true; onTriggered: if (!root.finished) { console.log("FAIL timeout"); Qt.exit(2) } }
`
  return "import QtQuick\nimport Quickshell\nimport Quickshell.Io\nimport \"IdleModel.js\" as IdleModel\nItem {\n  id: root\n"
    + [props, functions, timers, commands, stubs, handlers, scaffold].join("\n") + "\n}\n"
}

function runService(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "power-saving-service-"))
  try {
    fs.mkdirSync(path.join(dir, "runtime"), { mode: 0o700 })
    fs.copyFileSync(path.join(repo, "IdleModel.js"), path.join(dir, "IdleModel.js"))
    fs.writeFileSync(path.join(dir, "shell.qml"), serviceQml(body))
    const env = Object.assign({}, process.env, {
      HOME: dir, QT_QPA_PLATFORM: "offscreen", GSETTINGS_BACKEND: "memory",
      XDG_RUNTIME_DIR: path.join(dir, "runtime"), XDG_CACHE_HOME: path.join(dir, "cache"),
      XDG_STATE_HOME: path.join(dir, "state"), XDG_CONFIG_HOME: path.join(dir, "config")
    })
    delete env.WAYLAND_DISPLAY
    delete env.HYPRLAND_INSTANCE_SIGNATURE
    const run = spawnSync("quickshell", ["-p", path.join(dir, "shell.qml"), "--no-color"],
      { env, encoding: "utf8", timeout: 15000 })
    const output = (run.stdout || "") + (run.stderr || "")
    const results = {}
    for (const m of output.matchAll(/RESULT (\w+)=(.*)$/gm)) results[m[1]] = JSON.parse(m[2])
    return { code: run.status, output, results }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

module.exports = { quickshellAvailable, runService }
