// Service.qml run headless (tests/service-harness.js). Skipped without quickshell.
const test = require("node:test")
const assert = require("node:assert")
const { quickshellAvailable, runService } = require("./service-harness.js")

const skip = quickshellAvailable() ? false : "quickshell not installed"

// Longer than the 2 s after the last write when pending entries settle.
const settleWait = 2300

function run(body) {
  const r = runService(body)
  assert.strictEqual(r.code, 0, r.output)
  return r.results
}

test("turning a stage on says when its time moved", { skip }, () => {
  const r = run(`
    var settleWait = ${settleWait}
    config({ screensaver: 150, lock: 900, lockEnabled: true, suspend: 600, suspendEnabled: false })
    setStageEnabled("suspend", true)
    result("note", orderNote)
    result("suspend", stageTimeout("suspend"))
    done()
  `)
  assert.strictEqual(r.suspend, 900)
  assert.strictEqual(r.note, "Suspend moved to 15 min")
})

test("an outside restore of an earlier write wins once writes settle", { skip }, () => {
  const r = run(`
    var settleWait = ${settleWait}
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    setStageTimeout("lock", 300)
    var a = hostEntry
    setStageTimeout("lock", 600)
    // Both writes reach disk, then an editor puts the first back before the reload.
    disk = a
    config(a)
    result("before", stageTimeout("lock"))
    after(settleWait, function() {
      result("after", stageTimeout("lock"))
      result("pending", pendingEntries.length)
      done()
    })
  `)
  assert.strictEqual(r.before, 600)
  assert.strictEqual(r.after, 300)
  assert.strictEqual(r.pending, 0)
})

test("two quick writes keep both changes through the settling reload", { skip }, () => {
  const r = run(`
    var settleWait = ${settleWait}
    config({ screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false })
    setStageEnabled("lock", false)
    setStageEnabled("standby", true)
    disk = hostEntry
    after(settleWait, function() {
      result("lock", stageEnabled("lock"))
      result("standby", stageEnabled("standby"))
      result("pending", pendingEntries.length)
      done()
    })
  `)
  assert.deepStrictEqual(r, { lock: false, standby: true, pending: 0 })
})

test("timeouts above 24 h are refused, and read from the file as 24 h", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 300, lockEnabled: false })
    result("huge", setStageTimeout("lock", "4294967296"))
    result("over", setStageTimeout("lock", "86401"))
    result("lockAfterRefusals", stageTimeout("lock"))
    result("max", setStageTimeout("lock", "86400"))
    result("bounds", stageTimeoutBounds("lock"))
    config({ screensaver: 150, lock: 4294967296, lockEnabled: true, standby: 3600000, standbyEnabled: true })
    result("fromFile", stageTimeout("lock"))
    root.awaySince = Date.now()
    scheduleAwayStage(standbyAwayTimer, true, standbyTimeoutSeconds)
    result("standbyInterval", standbyAwayTimer.interval)
    standbyAwayTimer.stop()
    done()
  `)
  assert.strictEqual(r.huge, false)
  assert.strictEqual(r.over, false)
  assert.strictEqual(r.lockAfterRefusals, 300)
  assert.strictEqual(r.max, true)
  assert.deepStrictEqual(r.bounds, { min: 10, max: 86400 })
  assert.strictEqual(r.fromFile, 86400)
  assert.ok(r.standbyInterval > 86000000 && r.standbyInterval <= 86400000, String(r.standbyInterval))
})

// Finding 2 of the Codex review: switches and times changed during a running cycle.
test("turning lock on during a cycle schedules it from when the user went idle", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 300, lockEnabled: false })
    noteIdle(150)
    startIdleCycle()
    result("before", lockTimer.running)
    root.awaySince = Date.now() - 200000
    setStageEnabled("lock", true)
    result("after", lockTimer.running)
    result("dueSeconds", Math.round(lockTimer.interval / 1000))
    lockTimer.stop()
    done()
  `)
  assert.deepStrictEqual(r, { before: false, after: true, dueSeconds: 100 })
})

test("a lock time changed during a cycle counts from when the user went idle", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    noteIdle(150)
    startIdleCycle()
    root.awaySince = Date.now() - 200000
    setStageTimeout("lock", 600)
    result("dueSeconds", Math.round(lockTimer.interval / 1000))
    lockTimer.stop()
    done()
  `)
  assert.strictEqual(r.dueSeconds, 400)
})

test("a lock turned on past its time locks at once and keeps the away state", { skip }, () => {
  const r = run(`
    // Lock at 100 s comes before the screensaver, so the cycle monitor is re-armed.
    config({ screensaver: 150, lock: 100, lockEnabled: false })
    noteIdle(150)
    startIdleCycle()
    root.awaySince = Date.now() - 200000
    setStageEnabled("lock", true)
    after(100, function() {
      result("away", away)
      result("locked", JSON.stringify(lockProcess.command).indexOf("omarchy-system-lock") >= 0)
      result("cycle", idledThisCycle)
      done()
    })
  `)
  assert.deepStrictEqual(r, { away: true, locked: true, cycle: false })
})

test("turning lock on while the user is here starts nothing", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 300, lockEnabled: false })
    setStageEnabled("lock", true)
    after(100, function() {
      result("lockTimer", lockTimer.running)
      result("screensaverTimer", screensaverTimer.running)
      result("lockRun", lockProcess.command.length)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { lockTimer: false, screensaverTimer: false, lockRun: 0, away: false })
})

// Finding 3 of the Codex review: DPMS steps in order, the latest request wins.
// A step "exits" here by clearing the stand-in's running and calling the exit handler's function.
test("a wake during the standby cleanup skips the off and leaves the monitors on", { skip }, () => {
  const r = run(`
    function finish(process) { process.running = false; displaysStepDone() }
    standbyDisplays("test")
    result("first", standbyOffProcess.command.join(" ").indexOf("pkill") >= 0)
    wakeDisplays("test wake")
    result("onEarly", standbyOnProcess.running)
    finish(standbyOffProcess)
    result("offAfterCleanup", standbyOffProcess.running)
    result("onAfterCleanup", standbyOnProcess.running)
    finish(standbyOnProcess)
    result("idle", displaysStep)
    result("standbyActive", standbyActive)
    done()
  `)
  assert.deepStrictEqual(r, { first: true, onEarly: false, offAfterCleanup: false, onAfterCleanup: true, idle: "", standbyActive: false })
})

test("standby, wake and standby again during the cleanup end with the monitors off", { skip }, () => {
  const r = run(`
    function finish(process) { process.running = false; displaysStepDone() }
    var commands = []
    standbyDisplays("test")
    wakeDisplays("test wake")
    standbyDisplays("test again")
    finish(standbyOffProcess)
    commands.push(standbyOffProcess.command.join(" ").indexOf("dpms") >= 0 ? "off" : "?")
    result("onRan", standbyOnProcess.running)
    // A wake while the off dispatch runs is applied after it.
    wakeDisplays("late wake")
    result("onDuringOff", standbyOnProcess.running)
    finish(standbyOffProcess)
    result("onAfterOff", standbyOnProcess.running)
    result("commands", commands)
    done()
  `)
  assert.deepStrictEqual(r, { onRan: false, commands: ["off"], onDuringOff: false, onAfterOff: true })
})
