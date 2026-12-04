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
