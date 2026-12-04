// Service.qml run headless (tests/service-harness.js). Skipped without quickshell.
const test = require("node:test")
const assert = require("node:assert")
const { quickshellAvailable, runService } = require("./service-harness.js")

const skip = quickshellAvailable() ? false : "quickshell not installed"

function run(body) {
  const r = runService(body)
  assert.strictEqual(r.code, 0, r.output)
  return r.results
}

test("turning a stage on says when its time moved", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 900, lockEnabled: true, suspend: 600, suspendEnabled: false })
    setStageEnabled("suspend", true)
    result("note", orderNote)
    result("suspend", stageTimeout("suspend"))
    done()
  `)
  assert.strictEqual(r.suspend, 900)
  assert.strictEqual(r.note, "Suspend moved to 15 min")
})
