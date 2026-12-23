// Service.qml run headless (tests/service-harness.js). Skipped without quickshell.
const test = require("node:test")
const assert = require("node:assert")
const { quickshellAvailable, runService } = require("./service-harness.js")

const skip = quickshellAvailable() ? false : "quickshell not installed"

function run(body, options) {
  const r = runService(body, options)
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

// Finding 1 of the second Codex review: the host writes shell.json asynchronously.
test("two quick writes land in the file and both stay in effect", { skip }, () => {
  const r = run(`
    after(300, function() {
      fileHost(fileEntrySettings, 0)
      setStageEnabled("lock", false)
      setStageEnabled("standby", true)
      after(1000, function() {
        result("lock", stageEnabled("lock"))
        result("standby", stageEnabled("standby"))
        result("pending", pendingWrites.length)
        result("file", fileEntrySettings)
        done()
      })
    })
  `, { realConfig: true, shellEntry: { screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false } })
  assert.deepStrictEqual([r.lock, r.standby, r.pending], [false, true, 0])
  assert.strictEqual(r.file.lockEnabled, false)
  assert.strictEqual(r.file.standbyEnabled, true)
})

test("a write still on its way after the settle time keeps its change", { skip }, () => {
  // The host's file write lands 3 s after the call; the second write comes at 2.4 s.
  const r = run(`
    after(300, function() {
      fileHost(fileEntrySettings, 3000)
      setStageEnabled("lock", true)
      after(2400, function() {
        result("lockBeforeSecond", lockEnabled)
        result("pendingBeforeSecond", pendingWrites.length)
        setStageEnabled("standby", true)
        result("secondWriteLock", hostEntry.lockEnabled)
      })
      after(7500, function() {
        result("lock", lockEnabled)
        result("standby", standbyEnabled)
        result("pending", pendingWrites.length)
        result("file", fileEntrySettings)
        done()
      })
    })
  `, { realConfig: true, timeoutMs: 12000,
       shellEntry: { screensaver: 150, lock: 300, lockEnabled: false, standby: 600, standbyEnabled: false } })
  assert.deepStrictEqual([r.lockBeforeSecond, r.pendingBeforeSecond, r.secondWriteLock], [true, 1, true])
  assert.deepStrictEqual([r.lock, r.standby, r.pending], [true, true, 0])
  assert.strictEqual(r.file.lockEnabled, true)
  assert.strictEqual(r.file.standbyEnabled, true)
})

test("an earlier write shown again keeps the later one pending and issues it again", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    setStageTimeout("lock", 300)
    var a = hostEntry
    setStageTimeout("lock", 600)
    var b = hostEntry
    hostEntry = {}
    config(a)
    result("pendingAfterFirst", pendingWrites.length)
    result("lockAfterFirst", stageTimeout("lock"))
    // What pendingSettleTimer does when it runs out.
    retryPendingWrite()
    result("retried", hostEntry.lock)
    config(b)
    result("pending", pendingWrites.length)
    result("lock", stageTimeout("lock"))
    result("timer", pendingSettleTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { pendingAfterFirst: 1, lockAfterFirst: 600, retried: 600, pending: 0, lock: 600, timer: false })
})

test("an outside edit wins over pending writes", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    setStageTimeout("lock", 300)
    config({ screensaver: 150, lock: 1200, lockEnabled: true })
    result("pending", pendingWrites.length)
    result("lock", stageTimeout("lock"))
    result("timer", pendingSettleTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { pending: 0, lock: 1200, timer: false })
})

test("a write the file never shows is retried three times, then the file wins", { skip }, () => {
  const r = run(`
    pendingSettleTimer.interval = 200
    var calls = 0
    root.shell = { updateEntryInline: function(id, next) { calls++; return true } }
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    disk = { screensaver: 150, lock: 900, lockEnabled: true }
    setStageTimeout("lock", 300)
    // The reload that a watcher would make, still showing the old entry.
    config(disk)
    result("pendingInTransit", pendingWrites.length)
    // Three retries at 200 ms each, then the file wins at 800 ms.
    after(2000, function() {
      result("calls", calls)
      result("pending", pendingWrites.length)
      result("lock", stageTimeout("lock"))
      result("event", lastEvent)
      done()
    })
  `)
  assert.strictEqual(r.pendingInTransit, 1)
  assert.strictEqual(r.calls, 4)
  assert.strictEqual(r.pending, 0)
  assert.strictEqual(r.lock, 900)
  assert.match(r.event, /^config-unconfirmed/)
})

// Finding 1 of the marketplace review of 1.6.2: a change accepted through the
// host CLI and on disk, but not yet seen by the watcher, was overwritten.
test("a write keeps a key changed on disk that the watcher has not read yet", { skip }, () => {
  const r = run(`
    after(300, function() {
      fileHost(fileEntrySettings, 0)
      // omarchy bar set ... lockEnabled false: the host's copy and the file change.
      var cli = JSON.parse(JSON.stringify(hostMemory))
      cli.lockEnabled = false
      root.hostMemory = cli
      hostWriter.setText(JSON.stringify({ bar: { layout: { right: [Object.assign({ id: pluginId }, cli)] } } }))
      hostWriter.waitForJob()
      setStageEnabled("standby", true)
      result("written", hostEntry)
      after(800, function() { result("file", fileEntrySettings); result("pending", pendingWrites.length); done() })
    })
  `, { realConfig: true, shellEntry: { screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false } })
  assert.strictEqual(r.written.lockEnabled, false)
  assert.strictEqual(r.written.standbyEnabled, true)
  assert.strictEqual(r.file.lockEnabled, false)
  assert.strictEqual(r.file.standbyEnabled, true)
  assert.strictEqual(r.pending, 0)
})

test("the settings are read and a write confirmed with the widget beside the clock", { skip }, () => {
  const r = run(`
    function load(entry) { applyShellConfigText(JSON.stringify({ bar: { layout: { left: [], centerEnd: [{ id: "omarchy.weather" }, Object.assign({ id: pluginId }, entry)], right: [] } } })) }
    load({ lock: 900, lockEnabled: true })
    result("lock", stageTimeout("lock"))
    setStageTimeout("lock", 1200)
    result("written", hostEntry)
    result("pending", pendingWrites.length)
    load(hostEntry)
    result("landed", pendingWrites.length)
    done()
  `)
  assert.deepStrictEqual(r, { lock: 900, written: { lock: 1200, lockEnabled: true }, pending: 1, landed: 0 })
})

// The finding of the marketplace review of 1.6.3: a change the host accepted
// and had not saved yet was overwritten by the plugin's next write.
// `before` runs ahead of the first panel.
const unsavedHost = (body, before = "") => run(`
  after(300, function() {
    fileHost(fileEntrySettings, 80)
    ${before}
    addPanel()
    ${body}
    after(900, function() {
      result("host", hostMemory)
      result("file", fileEntrySettings)
      result("effective", entrySettings)
      result("pending", pendingWrites.length)
      done()
    })
  })
`, { realConfig: true, shellEntry: { screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false } })

const unsavedCases = [
  ["bar set, then a switch", `
    hostSet("lock", 1200)
    setStageEnabled("standby", true)`, { lock: 1200, standbyEnabled: true }],
  ["a switch, bar set, then a time", `
    setStageEnabled("standby", true)
    hostSet("lock", 1200)
    setStageTimeout("standby", 700)`, { lock: 1200, standby: 700, standbyEnabled: true }],
  ["bar set twice on one key, then a switch", `
    hostSet("lock", 1200)
    hostSet("lock", 1300)
    setStageEnabled("standby", true)`, { lock: 1300, standbyEnabled: true }],
  ["bar set, then a switch, with a panel on each of two monitors", `
    addPanel()
    hostSet("lock", 1200)
    result("once", pendingWrites.length)
    setStageEnabled("standby", true)`, { lock: 1200, standbyEnabled: true }, { once: 1 }],
  ["bar set on an entry that had no such key, then a switch", `
    hostSet("suspend", 2400)
    setStageEnabled("standby", true)`, { suspend: 2400, standbyEnabled: true }],
]
for (const [name, body, changed, more] of unsavedCases) {
  test("a change the host has not saved is kept: " + name, { skip }, () => {
    const entry = Object.assign({ screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false }, changed)
    assert.deepStrictEqual(unsavedHost(body), Object.assign({ host: entry, file: entry, effective: entry, pending: 0 }, more))
  })
}

test("a change the host took before any panel handed the entry over is kept", { skip }, () => {
  const entry = { screensaver: 150, lock: 1200, lockEnabled: true, standby: 600, standbyEnabled: true }
  assert.deepStrictEqual(unsavedHost(`setStageEnabled("standby", true)`, `hostSet("lock", 1200)`),
    { host: entry, file: entry, effective: entry, pending: 0 })
})

test("a time is checked against the host's entry, taken before any panel too", { skip }, () => {
  const r = unsavedHost(`
    result("refused", setStageTimeout("standby", 400))
    result("bounds", stageTimeoutBounds("standby"))`, `
    hostSet("standbyEnabled", true)
    hostSet("screensaver", 500)`)
  assert.strictEqual(r.refused, false)
  assert.strictEqual(r.bounds.min, 500)
  assert.strictEqual(r.file.screensaver, 500)
  assert.strictEqual(r.file.standby, 600)
  assert.strictEqual(r.pending, 0)
})

test("a key the host removed is not written back", { skip }, () => {
  const entry = { screensaver: 150, lockEnabled: true, standby: 600, standbyEnabled: true }
  const r = unsavedHost(`
    hostUnset("lock")
    result("event", lastEvent)
    result("lock", stageTimeout("lock"))
    setStageEnabled("standby", true)`)
  assert.deepStrictEqual(r, { event: "config-host-change: lock", lock: 300, host: entry, file: entry, effective: entry, pending: 0 })
})

test("a change the host took before the service read the file is kept", { skip }, () => {
  const entry = { screensaver: 150, lock: 1200, lockEnabled: true, standby: 600, standbyEnabled: true }
  assert.deepStrictEqual(unsavedHost(`
    hostSet("lock", 1200)
    setStageEnabled("standby", true)`, `root.fileConfig = null`), { host: entry, file: entry, effective: entry, pending: 0 })
})

test("a key the host changed or removed after an own write stays so through the retry and the next write", { skip }, () => {
  const entry = { screensaver: 150, lockEnabled: true, standby: 800, standbyEnabled: true }
  const r = unsavedHost(`
    setStageTimeout("standby", 700)
    setStageTimeout("lock", 900)
    hostSet("standby", 800)
    hostUnset("lock")
    retryPendingWrite()
    result("retried", hostMemory)
    setStageEnabled("standby", true)`)
  assert.deepStrictEqual(r.retried, { screensaver: 150, lockEnabled: true, standby: 800, standbyEnabled: false })
  assert.deepStrictEqual([r.host, r.file, r.effective, r.pending], [entry, entry, entry, 0])
})

// A monitor unplugged: nobody hands the later changes over, and the entry last
// handed over is old.
test("with the last panel gone a write is built on the file again", { skip }, () => {
  const r = run(`
    after(300, function() {
      fileHost(fileEntrySettings, 0)
      var first = addPanel()
      var second = addPanel()
      removePanel(first)
      after(100, function() {
        result("one", hostEntrySettings !== null)
        removePanel(second)
        after(100, function() {
          result("none", hostEntrySettings)
          hostSet("lock", 1200)
          hostUnset("suspend")
          after(500, function() {
            setStageEnabled("standby", true)
            result("written", hostEntry)
            done()
          })
        })
      })
    })
  `, { realConfig: true, shellEntry: { lock: 300, suspend: 1800, standbyEnabled: false } })
  assert.deepStrictEqual(r, { one: true, none: null, written: { lock: 1200, standbyEnabled: true } })
})

// Review of 5e0808f: the retry sent a change the host had made and taken back.
// The host saves only its last state, and the settle timer runs by itself.
const settled = body => run(`
  after(300, function() {
    pendingSettleTimer.interval = 200
    fileHost(fileEntrySettings, 0)
    var asked = 0
    var accept = root.shell.updateEntryInline
    root.shell = { updateEntryInline: function(id, next) { asked++; return accept(id, next) } }
    ${body}
    after(1500, function() {
      result("asked", asked)
      result("host", hostMemory)
      result("file", fileEntrySettings)
      result("effective", entrySettings)
      result("pending", [pendingWrites.length, pendingSettleTimer.running])
      done()
    })
  })
`, { realConfig: true, shellEntry: { lock: 300, lockEnabled: true, standbyEnabled: false } })
const settledCases = [
  ["a time set and set back, the last panel gone in between", `
    var panel = addPanel()
    hostSet("lock", 1200)
    removePanel(panel)
    hostSet("lock", 300)`, 0, {}],
  ["a switch set and set back, the last panel gone in between", `
    var panel = addPanel()
    hostSet("lockEnabled", false)
    removePanel(panel)
    hostSet("lockEnabled", true)`, 0, {}],
  ["a time set and set back with the panel there", `
    addPanel()
    hostSet("lock", 1200)
    hostSet("lock", 300)`, 0, {}],
  ["an own write set back by the host, the last panel gone in between", `
    var panel = addPanel()
    setStageTimeout("lock", 1200)
    removePanel(panel)
    hostSet("lock", 300)`, 1, {}],
  ["an own write set back by the host before the last panel goes", `
    var panel = addPanel()
    setStageTimeout("lock", 1200)
    hostSet("lock", 300)
    removePanel(panel)`, 1, {}],
]
for (const [name, body, asked, changed] of settledCases) {
  test("no retry undoes the host: " + name, { skip }, () => {
    const entry = Object.assign({ lock: 300, lockEnabled: true, standbyEnabled: false }, changed)
    assert.deepStrictEqual(settled(body), { asked, host: entry, file: entry, effective: entry, pending: [0, false] })
  })
}

test("a change of the host's own is never sent back to it, and the file wins when it is not saved", { skip }, () => {
  const r = settled(`
    addPanel()
    hostDelayMs = 60000
    hostSet("lock", 1200)
    result("lock", stageTimeout("lock"))`)
  assert.strictEqual(r.lock, 1200)
  assert.strictEqual(r.asked, 0)
  assert.strictEqual(r.host.lock, 1200)
  assert.strictEqual(r.effective.lock, 300)
  assert.deepStrictEqual(r.pending, [0, false])
})

test("an own write not saved yet is kept by the next one after the last panel is gone", { skip }, () => {
  const entry = { screensaver: 150, lock: 900, lockEnabled: true, standby: 600, standbyEnabled: true }
  const r = run(`
    after(300, function() {
      fileHost(fileEntrySettings, 300)
      var panel = addPanel()
      setStageTimeout("lock", 900)
      removePanel(panel)
      after(100, function() {
        result("released", hostEntrySettings)
        setStageEnabled("standby", true)
        after(900, function() { result("host", hostMemory); result("file", fileEntrySettings); result("pending", pendingWrites.length); done() })
      })
    })
  `, { realConfig: true, shellEntry: { screensaver: 150, lock: 300, lockEnabled: true, standby: 600, standbyEnabled: false } })
  assert.deepStrictEqual(r, { released: null, host: entry, file: entry, pending: 0 })
})

test("a time the host already took from bar set is not refused", { skip }, () => {
  const r = unsavedHost(`
    hostSet("lock", 1200)
    result("same", setStageTimeout("lock", 1200))
    result("writes", hostWrites)
    result("other", setStageTimeout("lock", 1100))`)
  assert.strictEqual(r.same, true)
  assert.strictEqual(r.writes, 1)
  assert.strictEqual(r.other, true)
  assert.strictEqual(r.file.lock, 1100)
  assert.strictEqual(r.pending, 0)
})

test("the service's own write, handed back by the panel, is recorded once", { skip }, () => {
  const r = unsavedHost(`
    addPanel()
    setStageEnabled("standby", true)
    result("own", pendingWrites)
    result("noted", hostEntrySettings.standbyEnabled)
    // The host lost it: the retry sends it again and gets the same echo.
    hostMemory.standbyEnabled = false
    retryPendingWrite()
    result("retried", pendingWrites)
    result("writes", hostWrites)
    result("event", lastEvent)`)
  const own = [{ changes: { standbyEnabled: true }, before: { standbyEnabled: false } }]
  assert.deepStrictEqual(r.own, own)
  assert.strictEqual(r.noted, true)
  assert.deepStrictEqual(r.retried, own)
  assert.strictEqual(r.writes, 2)
  assert.match(r.event, /^config-retry/)
  assert.strictEqual(r.file.standbyEnabled, true)
  assert.strictEqual(r.pending, 0)
})

test("a retry keeps a change the host has not saved", { skip }, () => {
  const r = unsavedHost(`
    setStageEnabled("standby", true)
    hostSet("lock", 1200)
    hostMemory.standbyEnabled = false
    retryPendingWrite()
    result("retried", hostEntry)`)
  assert.strictEqual(r.retried.lock, 1200)
  assert.strictEqual(r.retried.standbyEnabled, true)
  assert.strictEqual(r.file.lock, 1200)
  assert.strictEqual(r.file.standbyEnabled, true)
})

test("a panel hands nothing over before the bar sets its settings, an empty entry included after", { skip }, () => {
  const r = run(`
    after(300, function() {
      fileHost({}, 80)
      var panel = addBarePanel()
      result("bare", hostEntrySettings)
      injectSettings(panel)
      result("injected", hostEntrySettings)
      hostSet("lock", 1200)
      result("lock", stageTimeout("lock"))
      result("pending", pendingWrites.length)
      setStageEnabled("standby", true)
      result("written", hostEntry)
      done()
    })
  `, { realConfig: true, shellEntry: {} })
  assert.strictEqual(r.bare, null)
  assert.deepStrictEqual(r.injected, {})
  assert.strictEqual(r.lock, 1200)
  assert.strictEqual(r.pending, 1)
  assert.deepStrictEqual(r.written, { lock: 1200, standbyEnabled: true })
})

test("an entry handed over with nothing new changes nothing", { skip }, () => {
  const r = unsavedHost(`
    injectSettings(panels[0])
    addPanel()
    result("same", [pendingWrites.length, pendingSettleTimer.running, hostWrites])
    // An edit on disk that this service has read and the host has not: the
    // host's older value is no change, and loading the edit later is not new.
    applyShellConfigText(JSON.stringify({ bar: { layout: { right: [Object.assign({ id: pluginId }, hostMemory, { lock: 500 })] } } }))
    injectSettings(panels[0])
    result("older", [pendingWrites.length, stageTimeout("lock")])
    hostMemory.lock = 500
    injectSettings(panels[0])
    result("loaded", [pendingWrites.length, stageTimeout("lock")])`)
  assert.deepStrictEqual(r.same, [0, false, 0])
  assert.deepStrictEqual(r.older, [0, 500])
  assert.deepStrictEqual(r.loaded, [0, 500])
})

test("a retry is built on the file as it is now, not on the entry first sent", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    setStageTimeout("lock", 300)
    // The host lost the write and the CLI then turned lock off; the watcher has not reloaded.
    disk = { screensaver: 150, lock: 900, lockEnabled: false }
    hostEntry = {}
    retryPendingWrite()
    result("retried", hostEntry)
    result("pending", pendingWrites.length)
    done()
  `)
  assert.deepStrictEqual(r.retried, { screensaver: 150, lock: 300, lockEnabled: false })
  assert.strictEqual(r.pending, 1)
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
    // The screensaver launch is over and its grace has passed; no input since.
    screensaverProcess.running = false
    ownActionTimer.stop()
    watchMonitor.isIdle = true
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

// Finding 2 of the second Codex review: the user is back but inside an own action's grace.
test("a lock turned on past its time does not lock a user who came back during the grace", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 100, lockEnabled: false })
    noteIdle(150)
    startIdleCycle()
    // The launch ends; the user moves the mouse and keeps moving it.
    screensaverProcess.running = false
    watchMonitor.isIdle = false
    handleActivity("watch")
    result("awayAfterInput", away)
    setStageEnabled("lock", true)
    result("lockTimerAtOnce", lockTimer.running)
    after(2500, function() {
      result("locked", lockProcess.command.length > 0)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { awayAfterInput: true, lockTimerAtOnce: false, locked: false, away: false })
})

test("a lock turned on past its time during an own action locks once its grace is over", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 100, lockEnabled: false })
    noteIdle(150)
    startIdleCycle()
    // The launch ends and nobody touches anything.
    screensaverProcess.running = false
    watchMonitor.isIdle = true
    setStageEnabled("lock", true)
    result("lockTimerAtOnce", lockTimer.running)
    after(2500, function() {
      result("locked", JSON.stringify(lockProcess.command).indexOf("omarchy-system-lock") >= 0)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { lockTimerAtOnce: false, locked: true, away: true })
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

// Finding 1 of the Codex review of 1.6.3: standby started the absence with screensaver and
// lock off, so no cycle was running when one of them was switched on.
const standbyOnly = `
  function standbyAbsence(entry) {
    applyScreensaverOff(true, "test")
    config(Object.assign({ standbyEnabled: true, standby: 600 }, entry))
    standbyMonitor.isIdle = true
    handleStandbyIdleChanged()
    check(away && !idledThisCycle, "absence without a cycle")
    watchMonitor.isIdle = true
  }
  function secondsLeft(timer) { return timer.running ? Math.round(timer.interval / 1000) : -1 }
`
test("a lock turned on during a standby-only absence locks at its time", { skip }, () => {
  const r = run(standbyOnly + `
    standbyAbsence({ lock: 900, lockEnabled: false })
    result("answer", ipc.stage("lock", "on"))
    result("left", secondsLeft(lockTimer))
    result("locking", lockProcess.running)
    // 300 s later.
    awaySince -= 300000
    scheduleCycleStages()
    after(100, function() {
      result("locked", lockProcess.running)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { answer: "on", left: 300, locking: false, locked: true, away: true })
})

for (const stage of ["screensaver", "lock"]) test("a " + stage + " turned on past its time during a standby-only absence starts at once", { skip }, () => {
  const r = run(standbyOnly + `
    standbyAbsence({ screensaver: 300, lock: 500, lockEnabled: false })
    result("answer", ipc.stage("${stage}", "on"))
    after(100, function() {
      result("started", ${stage}Process.running)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { answer: "on", started: true, away: true })
})

test("a lock retimed during an absence whose cycle has not started locks at its new time", { skip }, () => {
  const r = run(standbyOnly + `
    standbyAbsence({ lock: 900 })
    result("answer", ipc.timeout("lock", "1000"))
    result("left", secondsLeft(lockTimer))
    done()
  `)
  assert.deepStrictEqual(r, { answer: "ok", left: 400 })
})

test("a lock turned on during a standby-only absence ends with the user's return", { skip }, () => {
  const r = run(standbyOnly + `
    standbyAbsence({ lock: 900, lockEnabled: false })
    ipc.stage("lock", "on")
    result("scheduled", lockTimer.running)
    watchMonitor.isIdle = false
    handleWatchIdleChanged()
    result("away", away)
    result("cycle", idledThisCycle)
    result("lockTimer", lockTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { scheduled: true, away: false, cycle: false, lockTimer: false })
})

for (const back of [true, false]) test("a lock turned on past its time during the standby's grace waits for the activity check, user " + (back ? "back" : "away"), { skip }, () => {
  const r = run(standbyOnly + `
    standbyAbsence({ lock: 500, lockEnabled: false })
    markOwnAction()
    watchMonitor.isIdle = ${!back}
    ipc.stage("lock", "on")
    result("lockTimerAtOnce", lockTimer.running)
    result("deferred", overdueDeferred)
    // The stage's own standby would start another own action.
    standbyAwayTimer.stop()
    after(2000, function() {
      result("locked", lockProcess.running)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { lockTimerAtOnce: false, deferred: true, locked: !back, away: !back })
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

// Finding 2 of the Codex review of 1.6.3: the IPC standby waits 500 ms for the key release.
const newerWakes = { "wake": `ipc.wake()`, "Stay Awake": `ipc.disable()`, "standby stage off": `ipc.stage("standby", "off")` }
for (const [name, request] of Object.entries(newerWakes)) test("an IPC standby still waiting is dropped by a newer request: " + name, { skip }, () => {
  const r = run(`
    config({ standbyEnabled: true })
    ipc.standby()
    ${request}
    // Stay Awake asks twice, once for the standby stage going off.
    while (displaysStep === "on") {
      standbyOnProcess.running = false
      displaysStepDone(0)
    }
    after(650, function() {
      result("wanted", displaysWanted)
      result("step", displaysStep)
      done()
    })
  `)
  assert.deepStrictEqual(r, { wanted: "on", step: "" })
})

// The key press and release of the keybind itself, or the screensaver that key closed.
const keybindInput = {
  "activity while away": `noteIdle(600); ipc.standby(); handleActivity("watch")`,
  "activity seen by standby": `ipc.standby(); handleActivity("standby")`,
  "screensaver dismissed": `noteIdle(600); setScreensaverWindow("a1", true); ipc.standby(); handleScreensaverWindowClosed("a1")`
}
for (const [name, input] of Object.entries(keybindInput)) test("an IPC standby still waiting goes on after input: " + name, { skip }, () => {
  const r = run(`
    config({ standbyEnabled: true, standby: 6000 })
    ${input}
    result("woken", displaysWanted)
    standbyOnProcess.running = false
    displaysStepDone(0)
    after(650, function() {
      result("wanted", displaysWanted)
      result("step", displaysStep)
      done()
    })
  `)
  assert.deepStrictEqual(r, { woken: "on", wanted: "off", step: "cleanup" })
})

test("an IPC standby after a wake switches the monitors off", { skip }, () => {
  const r = run(`
    ipc.standby()
    ipc.wake()
    ipc.standby()
    standbyOnProcess.running = false
    displaysStepDone(0)
    result("early", displaysWanted)
    after(650, function() {
      result("wanted", displaysWanted)
      done()
    })
  `)
  assert.deepStrictEqual(r, { early: "on", wanted: "off" })
})

// Finding 5 of the Codex review: a helper that never returns.
test("every helper runs under its time limit", { skip }, () => {
  const r = run(`
    runProcess(screensaverProcess, "screensaver", "true")
    runProcess(lockProcess, "lock", "true")
    runProcess(suspendProcess, "suspend", "true")
    runProcess(notifyProcess, "something-new", "true")
    result("commands", [screensaverProcess.command, lockProcess.command, suspendProcess.command, notifyProcess.command])
    done()
  `)
  const limits = r.commands.map(c => c[4])
  assert.deepStrictEqual(limits, ["30", "20", "120", "30"])
  for (const c of r.commands) {
    assert.deepStrictEqual([c[0], c[1], c[3], c[5]], ["sh", "-c", "sh", "true"])
    assert.match(c[2], /^timeout -k 2 "\$1" bash -lc "\$2" & p=\$!;/)
  }
})

// Real processes: the limit is enforced by the command itself. Times are
// taken when the process reports its end, and only bounded loosely.
test("a hung helper is killed at its limit", { skip }, () => {
  const r = run(`
    var hung = Qt.createQmlObject("import Quickshell.Io; Process {}", root)
    var started = Date.now()
    hung.runningChanged.connect(function() {
      if (hung.running) return
      result("endedAfterMs", Date.now() - started)
      done()
    })
    helperSeconds = Object.assign({}, helperSeconds, { "screensaver": 1 })
    runProcess(hung, "screensaver", "sleep 6")
  `)
  assert.ok(r.endedAfterMs >= 900 && r.endedAfterMs < 5000, String(r.endedAfterMs))
})

// Finding 3 of the second Codex review: the shell dies on TERM, its child ignores it.
test("a helper's descendant that ignores TERM is dead before the helper counts as ended", { skip }, () => {
  let late = null
  const r = run(`
    var helper = Qt.createQmlObject("import Quickshell.Io; Process {}", root)
    var started = Date.now()
    helper.runningChanged.connect(function() {
      if (helper.running) return
      result("endedAfterMs", Date.now() - started)
      // The descendant would write its file at 4 s.
      after(4500, function() { done() })
    })
    helperSeconds = Object.assign({}, helperSeconds, { "lock": 1 })
    runProcess(helper, "lock", "sh -c 'trap \\"\\" TERM; sleep 4; touch \\"$HOME/late\\"' & wait")
  `, { timeoutMs: 12000, inspect: dir => { late = require("node:fs").existsSync(require("node:path").join(dir, "late")) } })
  // TERM at 1 s, KILL to what is left of the group 2 s later.
  assert.ok(r.endedAfterMs >= 2500, String(r.endedAfterMs))
  assert.strictEqual(late, false)
})

test("activity held off by a running helper ends the away state once it is killed", { skip }, () => {
  const r = run(`
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    noteIdle(150)
    startIdleCycle()
    // The launch never returns: input is taken to be the launch while it runs.
    handleActivity("watch")
    result("awayWhileRunning", away)
    after(1700, function() {
      // The 1.5 s grace is over and does not follow the helper's lifetime.
      result("graceAfter1700", ownActionTimer.running)
      result("heldOff", ownActionRecent)
      // timeout kills it at its limit; the stand-in exits here.
      screensaverProcess.running = false
      if (typeof processExited === "function") processExited("screensaver", 124, 0)
      after(1700, function() {
        result("awayAfterKill", away)
        result("lockTimer", lockTimer.running)
        done()
      })
    })
  `)
  assert.deepStrictEqual(r, { awayWhileRunning: true, graceAfter1700: false, heldOff: true, awayAfterKill: false, lockTimer: false })
})

// Finding 2 of the marketplace review of 1.6.2: the lock stage counted as done
// before the lock was confirmed, and a refusal or timeout was never retried.
function lockAttempt(code) {
  return `
    config({ screensaver: 150, lock: 100, lockEnabled: true })
    noteIdle(100)
    startIdleCycle()
    result("firstCommand", lockProcess.command[lockProcess.command.length - 1])
    lockProcess.running = false
    processExited("lock", ${code}, 0)
    handleLockExit(${code})
    ownActionTimer.stop()
  `
}

for (const code of [4, 124]) test("an unconfirmed lock (exit " + code + ") is tried again during the same absence", { skip }, () => {
  const r = run(lockAttempt(code) + `
    result("retryInterval", lockRetryTimer.running ? lockRetryTimer.interval : 0)
    lockRetryTimer.interval = 50
    lockRetryTimer.restart()
    after(300, function() {
      result("retrying", lockProcess.running)
      result("retryCommand", lockProcess.command[lockProcess.command.length - 1])
      result("away", away)
      done()
    })
  `)
  assert.match(r.firstCommand, /^omarchy-system-lock; .*omarchy-shell lock isLocked.*exit 4$/)
  assert.strictEqual(r.retryInterval, 5000)
  assert.strictEqual(r.retrying, true)
  assert.match(r.retryCommand, /^\[\[ \$\(omarchy-shell lock isLocked.* && exit 0; omarchy-system-lock; /)
  assert.strictEqual(r.away, true)
})

test("a confirmed lock is not tried again", { skip }, () => {
  const r = run(lockAttempt(0) + `
    result("retryTimer", lockRetryTimer.running)
    result("retries", lockRetries)
    done()
  `)
  assert.deepStrictEqual([r.retryTimer, r.retries], [false, 0])
})

test("after the last retry the lock gives up and notifies", { skip }, () => {
  const r = run(lockAttempt(4) + `
    var intervals = [lockRetryTimer.interval]
    for (var i = 0; i < 3; i++) {
      lockRetryTimer.stop()
      lockSystem("lock-retry")
      lockProcess.running = false
      handleLockExit(4)
      intervals.push(lockRetryTimer.running ? lockRetryTimer.interval : 0)
    }
    result("intervals", intervals)
    result("notified", notifyProcess.command.join(" ").indexOf("could not lock") >= 0)
    result("event", lastEvent)
    done()
  `)
  assert.deepStrictEqual(r.intervals, [5000, 15000, 30000, 0])
  assert.strictEqual(r.notified, true)
})

test("the user's return or the lock stage going off stops the retries", { skip }, () => {
  const r = run(lockAttempt(4) + `
    result("scheduled", lockRetryTimer.running)
    userReturned("activity")
    result("afterReturn", lockRetryTimer.running)
    noteIdle(100)
    startIdleCycle()
    lockProcess.running = false
    setStageEnabled("lock", false)
    handleLockExit(4)
    result("lockOff", lockRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual([r.scheduled, r.afterReturn, r.lockOff], [true, false, false])
})

// Pending item 1 of docs/status.md: the same defect in the other stages, a
// stage marked done before its helper confirmed it.
function standbyAttempt(code) {
  return `
    function finishStep(code) { standbyOffProcess.running = false; displaysStepDone(code) }
    function shellCommand(process) { return process.command[process.command.length - 1] }
    config({ standby: 600, standbyEnabled: true, lockEnabled: false })
    noteIdle(600)
    fireAwayStandby()
    finishStep(0)
    result("offCommand", shellCommand(standbyOffProcess))
    result("activeBefore", standbyActive)
    finishStep(${code})
  `
}

for (const code of [4, 124]) test("an unconfirmed standby (exit " + code + ") is tried again during the same absence", { skip }, () => {
  const r = run(standbyAttempt(code) + `
    result("active", standbyActive)
    result("lastStandbyAt", lastStandbyAt)
    result("retryInterval", standbyRetryTimer.running ? standbyRetryTimer.interval : 0)
    ownActionTimer.stop()
    standbyRetryTimer.interval = 50
    standbyRetryTimer.restart()
    after(300, function() {
      result("retryStep", displaysStep)
      finishStep(0)
      finishStep(0)
      result("activeAfterRetry", standbyActive)
      result("retryAfterConfirm", standbyRetryTimer.running)
      done()
    })
  `)
  assert.match(r.offCommand, /^hyprctl eval .*dpms.* \|\| exit 4; .*\/dpms.*exit 4$/)
  assert.deepStrictEqual([r.activeBefore, r.active, r.lastStandbyAt], [false, false, ""])
  assert.strictEqual(r.retryInterval, 5000)
  assert.deepStrictEqual([r.retryStep, r.activeAfterRetry, r.retryAfterConfirm], ["cleanup", true, false])
})

test("the standby retries end after three and on the user's return", { skip }, () => {
  const r = run(standbyAttempt(4) + `
    var intervals = [standbyRetryTimer.interval]
    for (var i = 0; i < 3; i++) {
      standbyRetryTimer.stop()
      standbyDisplays("standby-retry")
      finishStep(0)
      finishStep(4)
      intervals.push(standbyRetryTimer.running ? standbyRetryTimer.interval : 0)
    }
    result("intervals", intervals)
    // A new absence starts over; the user's return ends its retries.
    endAway("test")
    noteIdle(600)
    fireAwayStandby()
    finishStep(0)
    finishStep(4)
    result("newAbsence", standbyRetryTimer.running ? standbyRetryTimer.interval : 0)
    userReturned("activity")
    result("afterReturn", standbyRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r.intervals, [5000, 15000, 30000, 0])
  assert.deepStrictEqual([r.newAbsence, r.afterReturn], [5000, false])
})

test("a standby asked for by hand is not tried again", { skip }, () => {
  const r = run(`
    config({ standbyEnabled: false })
    standbyDisplays("panel")
    standbyOffProcess.running = false
    displaysStepDone(0)
    standbyOffProcess.running = false
    displaysStepDone(4)
    result("active", standbyActive)
    result("retry", standbyRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { active: false, retry: false })
})

// The off step's own check, in bash with a fake sysfs and a fake hyprctl.
test("the off step confirms only when no monitor in use reads on", { skip }, () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path")
  const { spawnSync } = require("node:child_process")
  const command = run(`result("command", standbyOffCommand); done()`).command
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "power-saving-drm-"))
  const attempt = (connectors, hyprctlExit) => {
    fs.rmSync(path.join(dir, "drm"), { recursive: true, force: true })
    for (const [name, values] of Object.entries(connectors)) {
      fs.mkdirSync(path.join(dir, "drm", name), { recursive: true })
      for (const [file, value] of Object.entries(values)) fs.writeFileSync(path.join(dir, "drm", name, file), value + "\n")
    }
    fs.writeFileSync(path.join(dir, "hyprctl"), "#!/bin/sh\nexit " + hyprctlExit + "\n", { mode: 0o755 })
    return spawnSync("bash", ["-c", command.replaceAll("/sys/class/drm", path.join(dir, "drm"))],
      { env: { PATH: dir + ":" + process.env.PATH } }).status
  }
  const off = { status: "connected", enabled: "enabled", dpms: "Off" }
  const on = { status: "connected", enabled: "enabled", dpms: "On" }
  try {
    assert.strictEqual(attempt({ "card1-DP-1": off, "card1-DP-2": off }, 0), 0)
    assert.strictEqual(attempt({ "card1-DP-1": off, "card1-DP-2": on }, 0), 4)
    assert.strictEqual(attempt({ "card1-DP-1": off }, 7), 4)
    // Unplugged, never lit, or without a readable state: not counted.
    assert.strictEqual(attempt({ "card1-DP-1": off, "card1-DP-2": { status: "disconnected", enabled: "disabled", dpms: "On" },
      "card1-DP-3": { status: "connected", enabled: "disabled", dpms: "On" }, "card1-DP-4": { status: "connected" } }, 0), 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Suspend at 1800 s with standby at 600 s already done, the call refused.
// The stand-in run ends with `code`; `slept` first moves the start of the call
// an hour back, as the wall clock does over a suspend.
function sleepAttempt(stage, code, slept) {
  return `
    function endSleep(code) {
      var process = "${stage}" === "suspend" ? suspendProcess : hibernateProcess
      process.running = false
      handleSleepExit("${stage}", code)
    }
    function fire() { if ("${stage}" === "suspend") fireAwaySuspend(); else fireAwayHibernate() }
    canHibernate = true
    config({ standby: 600, standbyEnabled: true, lock: 900, lockEnabled: true, ${stage}: 1800, ${stage}Enabled: true })
    noteIdle(1800)
    standbyFiredThisAway = true
    fire()
    result("awayDuringCall", away)
    ${slept ? "sleepCallAt -= 3600000" : ""}
    endSleep(${code})
  `
}

for (const stage of ["suspend", "hibernate"]) for (const code of [1, 124])
  test("a refused " + stage + " (exit " + code + ") keeps the away state and is tried again", { skip }, () => {
    const r = run(sleepAttempt(stage, code) + `
      result("away", away)
      result("retryInterval", sleepRetryTimer.running ? sleepRetryTimer.interval : 0)
      lockProcess.running = false
      handleLockExit(0)
      ownActionTimer.stop()
      sleepRetryTimer.interval = 50
      sleepRetryTimer.restart()
      after(300, function() {
        result("retrying", ${stage}Process.running)
        endSleep(0)
        result("awayAfterAccepted", away)
        result("retryAfterAccepted", sleepRetryTimer.running)
        done()
      })
    `)
    assert.deepStrictEqual(r, { awayDuringCall: true, away: true, retryInterval: 60000, retrying: true,
      awayAfterAccepted: false, retryAfterAccepted: false })
  })

for (const code of [0, 1, 124]) test("no suspend retry after a real suspend and resume (exit " + code + ")", { skip }, () => {
  const r = run(sleepAttempt("suspend", code, true) + `
    result("away", away)
    result("retry", sleepRetryTimer.running)
    result("standby", standbyAwayTimer.running || overdueDeferred)
    done()
  `)
  assert.deepStrictEqual(r, { awayDuringCall: true, away: false, retry: false, standby: false })
})

test("a sleep between the refusal and the retry ends the absence instead", { skip }, () => {
  const r = run(sleepAttempt("suspend", 1) + `
    sleepCallAt -= 3600000
    retrySleep()
    result("suspending", suspendProcess.running)
    result("away", away)
    done()
  `)
  assert.deepStrictEqual(r, { awayDuringCall: true, suspending: false, away: false })
})

test("a refused suspend confirms the lock and turns the monitors off again", { skip }, () => {
  const r = run(sleepAttempt("suspend", 1) + `
    result("lockCheck", lockProcess.running && lockProcess.command[lockProcess.command.length - 1].indexOf("[[ $(omarchy-shell lock isLocked") === 0)
    lockProcess.running = false
    handleLockExit(0)
    // The wake that ran ahead of the call.
    standbyOnProcess.running = false
    displaysStepDone(0)
    watchMonitor.isIdle = true
    after(1900, function() {
      result("standbyStep", displaysStep)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { awayDuringCall: true, lockCheck: true, standbyStep: "cleanup", away: true })
})

test("the suspend retries end after three, on the user's return and with the stage", { skip }, () => {
  const r = run(sleepAttempt("suspend", 1) + `
    var intervals = [sleepRetryTimer.interval]
    for (var i = 0; i < 3; i++) {
      sleepRetryTimer.stop()
      suspendSystem("suspend-retry")
      endSleep(1)
      intervals.push(sleepRetryTimer.running ? sleepRetryTimer.interval : 0)
    }
    result("intervals", intervals)
    endAway("test")
    noteIdle(1800)
    fire()
    endSleep(1)
    result("newAbsence", sleepRetryTimer.running ? sleepRetryTimer.interval : 0)
    userReturned("activity")
    result("afterReturn", sleepRetryTimer.running)
    noteIdle(1800)
    fire()
    setStageEnabled("suspend", false)
    endSleep(1)
    result("stageOff", sleepRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r.intervals, [60000, 300000, 900000, 0])
  assert.deepStrictEqual([r.newAbsence, r.afterReturn, r.stageOff], [60000, false, false])
})

test("input under a sleep call is held off before the sleep and is the user after it", { skip }, () => {
  const r = run(`
    config({ suspend: 1800, suspendEnabled: true, lockEnabled: false })
    noteIdle(1800)
    fireAwaySuspend()
    handleActivity("watch")
    result("lockScreen", away)
    sleepCallAt -= 3600000
    handleActivity("watch")
    result("afterResume", away)
    done()
  `)
  assert.deepStrictEqual(r, { lockScreen: true, afterResume: false })
})

test("a suspend asked for by hand is not tried again when refused", { skip }, () => {
  const r = run(`
    config({ suspend: 1800, suspendEnabled: true })
    suspendSystem("panel")
    suspendProcess.running = false
    handleSleepExit("suspend", 1)
    result("retry", sleepRetryTimer.running)
    result("callAt", sleepCallAt)
    done()
  `)
  assert.deepStrictEqual(r, { retry: false, callAt: 0 })
})

// Nobody is at the keyboard when an idle stage fires: a sleep lock held by
// another program must be a refusal, not a password prompt.
test("an idle suspend or hibernate never allows a password prompt, one asked for by hand does", { skip }, () => {
  const r = run(`
    canHibernate = true
    function called(process) {
      var command = process.command[process.command.length - 1]
      process.running = false
      return command
    }
    var idle = [], byHand = []
    var entries = [{ suspendEnabled: true }, { suspendEnabled: true, suspendThenHibernate: true }, { hibernateEnabled: true }]
    for (var i = 0; i < entries.length; i++) {
      config(Object.assign({ suspend: 1800, hibernate: 1800, lockEnabled: false }, entries[i]))
      var process = i === 2 ? hibernateProcess : suspendProcess
      noteIdle(1800)
      if (i === 2) fireAwayHibernate(); else fireAwaySuspend()
      idle.push(called(process))
      handleSleepExit(i === 2 ? "hibernate" : "suspend", 1)
      ownActionTimer.stop()
      retrySleep()
      idle.push(called(process))
      endAway("test")
      if (i === 2) hibernateSystem("panel"); else suspendSystem("panel")
      byHand.push(called(process))
    }
    result("idle", idle)
    result("byHand", byHand)
    done()
  `)
  const sleepCalls = command => command.match(/busctl [^;]*? (?:Suspend|SuspendThenHibernate|Hibernate) b \w+/g)
  assert.strictEqual(r.idle.length, 6)
  assert.deepStrictEqual(r.idle.map(c => sleepCalls(c).length), [1, 1, 2, 2, 1, 1])
  for (const call of r.idle.flatMap(sleepCalls)) assert.match(call, /^busctl --allow-interactive-authorization=no call .* b false$/)
  for (const call of r.byHand.flatMap(sleepCalls)) assert.match(call, /^busctl call .* b true$/)
})

function screensaverAttempt(code) {
  return `
    function endLaunch(code) { screensaverProcess.running = false; handleScreensaverLaunchExit(code) }
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    cycleMonitor.isIdle = true
    noteIdle(150)
    startIdleCycle()
    result("launched", screensaverProcess.running)
    endLaunch(${code})
  `
}

for (const code of [4, 124]) test("a screensaver launch that did not take (exit " + code + ") is tried again", { skip }, () => {
  const r = run(screensaverAttempt(code) + `
    result("retryInterval", screensaverRetryTimer.running ? screensaverRetryTimer.interval : 0)
    screensaverRetryTimer.interval = 50
    screensaverRetryTimer.restart()
    after(300, function() {
      result("retrying", screensaverProcess.running)
      endLaunch(0)
      result("retryAfterConfirm", screensaverRetryTimer.running)
      result("lockTimer", lockTimer.running)
      done()
    })
  `)
  assert.deepStrictEqual(r, { launched: true, retryInterval: 5000, retrying: true, retryAfterConfirm: false, lockTimer: true })
})

test("the screensaver retries end after three, on activity, the user's return, the lock and standby", { skip }, () => {
  const r = run(screensaverAttempt(4) + `
    var intervals = [screensaverRetryTimer.interval]
    for (var i = 0; i < 3; i++) {
      screensaverRetryTimer.stop()
      retryScreensaver()
      endLaunch(4)
      intervals.push(screensaverRetryTimer.running ? screensaverRetryTimer.interval : 0)
    }
    result("intervals", intervals)
    result("started", screensaverStartedThisCycle)
    var ended = []
    var ways = [function() { userReturned("activity") }, function() { lockSystem("lock-timeout") }, function() { standbyDisplays("test") }]
    for (var w = 0; w < ways.length; w++) {
      endAway("test")
      endIdleCycle()
      noteIdle(150)
      startIdleCycle()
      endLaunch(4)
      ended.push(screensaverRetryTimer.running)
      ways[w]()
      ended.push(screensaverRetryTimer.running)
    }
    result("ended", ended)
    endAway("test")
    endIdleCycle()
    noteIdle(150)
    startIdleCycle()
    endLaunch(4)
    cycleMonitor.isIdle = false
    retryScreensaver()
    result("onActivity", screensaverProcess.running)
    done()
  `)
  assert.deepStrictEqual(r.intervals, [5000, 15000, 30000, 0])
  assert.strictEqual(r.started, false)
  assert.deepStrictEqual(r.ended, [true, false, true, false, true, false])
  assert.strictEqual(r.onActivity, false)
})

test("a screensaver on screen, skipped or started by hand is not launched again", { skip }, () => {
  const r = run(screensaverAttempt(3) + `
    result("skipped", screensaverRetryTimer.running)
    launchScreensaver()
    setScreensaverWindow("a1", true)
    endLaunch(124)
    result("shown", screensaverRetryTimer.running)
    endAway("test")
    endIdleCycle()
    startScreensaver("ipc")
    endLaunch(4)
    result("byHand", screensaverRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { launched: true, skipped: false, shown: false, byHand: false })
})

// The launch helpers themselves in bash, with fakes for all they call: PATH
// has the fakes first, and the native install folder is a temp one.
function launchHelpers(body) {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path")
  const { spawnSync } = require("node:child_process")
  const commands = run(`
    result("terminal", terminalScreensaverCommand)
    result("terminalForce", terminalScreensaverForceCommand)
    result("native", nativeScreensaverCommand)
    result("nativeForce", nativeScreensaverForceCommand)
    done()
  `)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "power-saving-launch-"))
  const file = name => path.join(dir, name)
  const fake = (name, script) => fs.writeFileSync(file(name), "#!/bin/bash\ncd " + dir + "\n" + script + "\n", { mode: 0o755 })
  // `launcher` is the fake omarchy-launch-screensaver; `on` and `off` in it put
  // the layer on screen and take it away.
  const attempt = (kind, launcher, options) => {
    options = Object.assign({ locked: "false", installed: kind.startsWith("native"), layer: false, clients: "[]", hyprctl: "exit 0" }, options)
    for (const name of ["launched", "ended", "stopped", "layer", "native"]) fs.rmSync(file(name), { recursive: true, force: true })
    if (options.installed) {
      fs.mkdirSync(file("native"))
      fs.writeFileSync(file("native/omarchy-screensaver"), "", { mode: 0o755 })
    }
    if (options.layer) fs.writeFileSync(file("layer"), "")
    fake("omarchy-shell", "echo " + options.locked)
    fake("omarchy-launch-screensaver", "on() { touch layer; }; off() { rm -f layer; }; echo \"$*\" > launched\n" + launcher)
    fake("hyprctl", `case "$1" in
      clients) echo '${options.clients}' ;;
      layers) [ -e layer ] && ns=org.omarchy.screensaver || ns=omarchy-bar
        printf '{"DP-1": {"levels": {"3": [{"namespace": "%s"}]}}}' "$ns"; ${options.hyprctl} ;;
    esac`)
    fake("pkill", "touch stopped; exit 1")
    fake("pidwait", "exit 0")
    const command = commands[kind].replaceAll("/sys/class/drm", file("drm")).replace("'/usr/lib/omarchy-screensaver'", "'" + file("native") + "'")
      .replace("SECONDS + 15", "SECONDS + 1")
    const status = spawnSync("bash", ["-c", command], { env: { PATH: dir + ":" + process.env.PATH }, timeout: 15000 }).status
    const has = name => fs.existsSync(file(name))
    return { status, launched: has("launched") ? fs.readFileSync(file("launched"), "utf8").trim() : null, ended: has("ended"), stopped: has("stopped") }
  }
  try {
    body(attempt, commands)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

test("the terminal launch confirms a window or a lock, and reports a launcher that did nothing", { skip }, () => {
  launchHelpers(attempt => {
    const shown = { clients: JSON.stringify([{ class: "org.omarchy.screensaver" }]) }
    const outcome = (launcher, options) => { const r = attempt("terminal", launcher, options); return [r.status, r.launched !== null] }
    assert.deepStrictEqual(outcome("exit 0", shown), [0, true])
    assert.deepStrictEqual(outcome("exit 0"), [4, true])
    assert.deepStrictEqual(outcome("exit 1", shown), [4, true])
    assert.deepStrictEqual(outcome("exit 0", { locked: "true" }), [0, false])
  })
})

test("no launch helper matches the patterns that stop a screensaver or make the native one decline", { skip }, () => {
  launchHelpers((attempt, commands) => {
    for (const command of Object.values(commands))
      assert.doesNotMatch(command, /org\.omarchy\.screensaver|\/usr\/lib\/omarchy-screensaver\/omarchy-screensaver|omarchy-screensaver$/)
  })
})

test("a launch helper of the wrong kind launches nothing and says so", { skip }, () => {
  launchHelpers(attempt => {
    for (const kind of ["terminal", "terminalForce"]) assert.deepStrictEqual(attempt(kind, "on", { installed: true }),
      { status: 5, launched: null, ended: false, stopped: false })
    for (const kind of ["native", "nativeForce"]) assert.deepStrictEqual(attempt(kind, "on", { installed: false }),
      { status: 5, launched: null, ended: false, stopped: false })
  })
})

test("the native launch waits for a screensaver on screen past every limit, until it is dismissed", { skip }, () => {
  launchHelpers(attempt => {
    // The start limit is 1 s here.
    for (const kind of ["native", "nativeForce"]) assert.deepStrictEqual(attempt(kind, "on; sleep 2.5; off; touch ended; exit 0"),
      { status: 0, launched: kind === "native" ? "" : "force", ended: true, stopped: false })
    // Hyprland not answering is no proof that nothing is on screen.
    assert.deepStrictEqual(attempt("native", "sleep 2.5; touch ended; exit 0", { hyprctl: "exit 1" }),
      { status: 0, launched: "", ended: true, stopped: false })
  })
})

test("the native launch reports a launcher that failed or showed nothing", { skip }, () => {
  launchHelpers(attempt => {
    const status = (launcher, options) => attempt("native", launcher, options).status
    assert.strictEqual(status("exit 1"), 4)
    assert.strictEqual(status("on; sleep 0.6; exit 1"), 4)
    // Declined with nothing on screen, then with a reason to decline.
    assert.strictEqual(status("exit 0"), 4)
    assert.strictEqual(status("exit 0", { layer: true }), 0)
    assert.deepStrictEqual(attempt("native", "exit 0", { locked: "true" }), { status: 0, launched: null, ended: false, stopped: false })
    // Still running, nothing on screen at the start limit: ended.
    assert.deepStrictEqual(attempt("native", "sleep 4; touch ended"), { status: 4, launched: "", ended: false, stopped: true })
  })
})

// Omarchy 4.6 native screensaver: detection by capability.
// The probe is Service.qml's own check run as a real process; HOME is the temp folder.
function probeMode(setup) {
  return run(`
    ${setup}
    result("before", statusJson().indexOf('"screensaverMode":"unknown"') >= 0)
    var probe = Qt.createQmlObject("import Quickshell.Io; Process {}", root)
    probe.exited.connect(function(exitCode) {
      applyScreensaverMode(exitCode === 0)
      result("native", nativeScreensaver)
      result("mode", JSON.parse(statusJson()).screensaverMode)
      done()
    })
    probe.command = nativeScreensaverCheck
    probe.running = true
  `)
}

test("the terminal screensaver is used when the native binary is missing", { skip }, () => {
  const r = probeMode(`nativeScreensaverPath = Quickshell.env("HOME") + "/omarchy-screensaver"`)
  assert.deepStrictEqual(r, { before: true, native: false, mode: "terminal" })
})

test("the native screensaver is used when its binary is there and executable", { skip }, () => {
  const fs = require("node:fs")
  const r = probeMode(`
    nativeScreensaverPath = "/bin/sh"
  `)
  assert.deepStrictEqual(r, { before: true, native: true, mode: "native" })
  // A file that is there but not executable does not count (the copy of IdleModel.js is 644).
  const r2 = probeMode(`nativeScreensaverPath = Quickshell.env("HOME") + "/IdleModel.js"`)
  assert.strictEqual(r2.native, false)
  assert.ok(fs.readFileSync(require("node:path").join(__dirname, "..", "Service.qml"), "utf8")
    .includes('"/usr/lib/omarchy-screensaver/omarchy-screensaver"'))
})

// Omarchy 4.6 native screensaver. The stand-in launcher stays "running" until
// the test ends it with exitLauncher, which does what the real onExited does.
// cycleMonitor.isIdle and watchMonitor.isIdle say whether the user is idle.
const native = `
  applyScreensaverMode(true)
  function exitLauncher(code) {
    screensaverProcess.running = false
    processExited("screensaver", code, 0)
    handleScreensaverLaunchExit(code)
  }
  function goAway() {
    cycleMonitor.isIdle = true
    noteIdle(firstIdleTimeoutSeconds)
    watchMonitor.isIdle = true
    startIdleCycle()
  }
  var nativeKill = "[/]usr/lib/omarchy-screensaver/omarchy-screensaver"
`

test("native: the launcher has no time limit and is not an own action", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    result("command", screensaverProcess.command)
    result("up", nativeScreensaverUp)
    result("ownActionRunning", ownActionRunning)
    result("launchGrace", ownActionTimer.running)
    result("mode", JSON.parse(statusJson()).screensaverMode)
    done()
  `)
  assert.deepStrictEqual(r.command.slice(0, 2), ["bash", "-lc"])
  assert.match(r.command[2], /omarchy-launch-screensaver & /)
  assert.deepStrictEqual([r.up, r.ownActionRunning, r.launchGrace, r.mode], [true, false, true, "native"])
})

test("native: input during the launch grace is held for its end, as on 4.5", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    // Activity the launch itself causes, and nothing after it.
    watchMonitor.isIdle = false
    handleActivity("watch")
    watchMonitor.isIdle = true
    result("awayInGrace", away)
    after(3300, function() {
      result("awayAfterGrace", away)
      result("launcherRunning", screensaverProcess.running)
      result("lockTimer", lockTimer.running)
      lockTimer.stop()
      done()
    })
  `)
  assert.deepStrictEqual(r, { awayInGrace: true, awayAfterGrace: true, launcherRunning: true, lockTimer: true })
})

test("native: a user who stays active through the launch grace is back at its end", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    cycleMonitor.isIdle = false
    handleActivity("cycle")
    result("awayInGrace", away)
    after(3300, function() {
      result("away", away)
      result("stop", screensaverStopProcess.command.join(" ").indexOf(nativeKill) >= 0)
      result("lockTimer", lockTimer.running)
      done()
    })
  `)
  assert.deepStrictEqual(r, { awayInGrace: true, away: false, stop: true, lockTimer: false })
})

test("native: the launcher's exit is the user back, and no lock follows", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 152, lockEnabled: true })
    goAway()
    after(1700, function() {
      // A key press dismisses it; the launcher exits.
      cycleMonitor.isIdle = false
      exitLauncher(0)
      result("away", away)
      result("cycle", idledThisCycle)
      result("event", lastEvent)
      after(1500, function() {
        result("locked", lockProcess.command.length > 0)
        done()
      })
    })
  `)
  assert.strictEqual(r.away, false)
  assert.strictEqual(r.cycle, false)
  assert.strictEqual(r.locked, false)
})

test("native: a dismissal inside the launch grace is the user back", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    after(300, function() {
      cycleMonitor.isIdle = false
      handleActivity("cycle")
      result("ignored", away)
      exitLauncher(0)
      result("away", away)
      result("lockTimer", lockTimer.running)
      done()
    })
  `)
  assert.deepStrictEqual(r, { ignored: true, away: false, lockTimer: false })
})

test("native: a launcher that declined (exit 0, user still idle) changes nothing", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    exitLauncher(0)
    result("away", away)
    result("lockTimer", lockTimer.running)
    result("retry", screensaverRetryTimer.running)
    lockTimer.stop()
    done()
  `)
  assert.deepStrictEqual(r, { away: true, lockTimer: true, retry: false })
})

test("native: a launcher that failed is tried again, and never over a running screensaver", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    goAway()
    exitLauncher(4)
    result("retryInterval", screensaverRetryTimer.running ? screensaverRetryTimer.interval : 0)
    retryScreensaver()
    result("retrying", nativeScreensaverUp)
    // It stays up now: a retry timer left over would find it running.
    var starts = 0
    screensaverProcess.runningChanged.connect(function() { starts++ })
    retryScreensaver()
    result("startsWhileUp", starts)
    result("retryWhileUp", screensaverRetryTimer.running)
    // Dismissed in the end: the user is back, whatever the code.
    cycleMonitor.isIdle = false
    exitLauncher(0)
    result("away", away)
    result("retryAfterDismissal", screensaverRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { retryInterval: 5000, retrying: true, startsWhileUp: 0, retryWhileUp: false,
    away: false, retryAfterDismissal: false })
})

test("native: a user who stays away is locked at the lock time", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 152, lockEnabled: true })
    goAway()
    after(2600, function() {
      result("locked", JSON.stringify(lockProcess.command).indexOf("omarchy-system-lock") >= 0)
      result("stopExpected", screensaverStopExpected)
      // omarchy-system-lock stops the screensaver: not a return.
      exitLauncher(143)
      result("away", away)
      done()
    })
  `)
  assert.deepStrictEqual(r, { locked: true, stopExpected: true, away: true })
})

test("native: a lock deadline inside the launch grace does not lock a user who is back", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 152, lockEnabled: true })
    goAway()
    // A media key the overlay never sees, inside the own-action grace.
    cycleMonitor.isIdle = false
    after(2600, function() {
      result("locked", lockProcess.command.length > 0)
      result("away", away)
      result("stop", screensaverStopProcess.command.join(" ").indexOf(nativeKill) >= 0)
      done()
    })
  `)
  assert.deepStrictEqual(r, { locked: false, away: false, stop: true })
})

test("native: standby stops the screensaver with the 4.6 command before the monitors go off", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    standbyDisplays("test")
    result("cleanup", standbyOffProcess.command.join(" ").indexOf(nativeKill) >= 0)
    result("noTerminalKill", standbyOffProcess.command.join(" ").indexOf("ttfx") < 0)
    standbyOffProcess.running = false
    displaysStepDone()
    result("off", standbyOffProcess.command.join(" ").indexOf("dpms") >= 0)
    // The killed screensaver's launcher exits: not a return.
    exitLauncher(143)
    result("away", away)
    result("lockTimer", lockTimer.running)
    lockTimer.stop()
    done()
  `)
  assert.deepStrictEqual(r, { cleanup: true, noTerminalKill: true, off: true, away: true, lockTimer: true })
})

test("native: after Stay Awake the next input closes the screensaver with the 4.6 command", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 300, lockEnabled: true })
    goAway()
    applyStayAwake(true, false, "test")
    result("away", away)
    result("keptForTheUser", screensaverStopProcess.command.length === 0)
    result("watch", watchMonitor !== null)
    after(1700, function() {
      // A media key: the overlay never sees it, the watch monitor does.
      watchMonitor.isIdle = false
      handleActivity("watch")
      result("stop", screensaverStopProcess.command.join(" ").indexOf(nativeKill) >= 0)
      result("launcherEnded", screensaverProcess.running)
      done()
    })
  `)
  assert.deepStrictEqual(r, { away: false, keptForTheUser: true, watch: true, stop: true, launcherEnded: false })
})

// Real process: the native launcher outlives the screensaver's 1 s limit.
test("native: the launcher is not killed by the helper limit", { skip }, () => {
  const r = run(`
    applyScreensaverMode(true)
    var launcher = Qt.createQmlObject("import Quickshell.Io; Process {}", root)
    var started = Date.now()
    launcher.exited.connect(function(exitCode) {
      result("endedAfterMs", Date.now() - started)
      result("exitCode", exitCode)
      done()
    })
    helperSeconds = Object.assign({}, helperSeconds, { "screensaver": 1 })
    runProcess(launcher, "screensaver", "sleep 2.5")
  `)
  assert.ok(r.endedAfterMs >= 2400, String(r.endedAfterMs))
  assert.strictEqual(r.exitCode, 0)
})

test("a launch in the wrong mode is made again at once in the other one, without using up a retry", { skip }, () => {
  const r = run(`
    function exitLauncher(code) { screensaverProcess.running = false; handleScreensaverLaunchExit(code) }
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    cycleMonitor.isIdle = true
    noteIdle(150)
    startIdleCycle()
    var launches = [screensaverProcess.command.join(" ").indexOf("hyprctl clients") >= 0]
    exitLauncher(5)
    launches.push(nativeScreensaver, nativeScreensaverUp, helperLimit("screensaver"))
    result("launches", launches)
    result("retries", [screensaverRetries, screensaverRetryTimer.running])
    // By hand, back the other way.
    endAway("test")
    endIdleCycle()
    screensaverProcess.running = false
    startScreensaver("ipc")
    exitLauncher(5)
    result("byHand", [nativeScreensaver, screensaverProcess.running, /omarchy-launch-screensaver force$/.test(screensaverProcess.command.join(" "))])
    done()
  `)
  assert.deepStrictEqual(r, { launches: [true, true, true, 0], retries: [0, false], byHand: [false, true, true] })
})

test("native: input closes a screensaver this cycle found already up", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    goAway()
    exitLauncher(0)
    result("retry", screensaverRetryTimer.running)
    after(1700, function() {
      watchMonitor.isIdle = false
      handleActivity("watch")
      result("away", away)
      result("stop", screensaverStopProcess.command.join(" ").indexOf(nativeKill) >= 0)
      result("stopExpected", screensaverStopExpected)
      done()
    })
  `)
  assert.deepStrictEqual(r, { retry: false, away: false, stop: true, stopExpected: false })
})

test("native: a screensaver started by hand is adopted by the cycle, not launched again", { skip }, () => {
  const r = run(native + `
    config({ screensaver: 150, lock: 900, lockEnabled: true })
    startScreensaver("ipc")
    var starts = 0
    screensaverProcess.runningChanged.connect(function() { starts++ })
    goAway()
    result("starts", starts)
    result("force", screensaverProcess.command.join(" ").indexOf("omarchy-launch-screensaver force &") >= 0)
    cycleMonitor.isIdle = false
    exitLauncher(0)
    result("away", away)
    result("retry", screensaverRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { starts: 0, force: true, away: false, retry: false })
})

// Retry lifecycle: every stage, with its retry timer pending or its helper in
// flight, against every transition that ends the attempt ("screensaver" is the
// terminal one, "native" that of Omarchy 4.6). Afterwards nothing
// of it may be pending, and the helper's late failure may schedule nothing.
const lifecycle = `
  function endProcess(process, code, handler) { process.running = false; handler(code) }
  var stages = {
    screensaver: { timer: screensaverRetryTimer, start: function() {},
      fail: function() { endProcess(screensaverProcess, 4, handleScreensaverLaunchExit) } },
    lock: { timer: lockRetryTimer, start: function() { lockSystem("lock-timeout") },
      fail: function() { endProcess(lockProcess, 4, handleLockExit) } },
    standby: { timer: standbyRetryTimer,
      start: function() { fireAwayStandby(); endProcess(standbyOffProcess, 0, displaysStepDone) },
      fail: function() { endProcess(standbyOffProcess, 4, displaysStepDone) } },
    suspend: { timer: sleepRetryTimer, start: function() { fireAwaySuspend() },
      fail: function() { endProcess(suspendProcess, 1, function(code) { handleSleepExit("suspend", code) }) } },
    hibernate: { timer: sleepRetryTimer, start: function() { fireAwayHibernate() },
      fail: function() { endProcess(hibernateProcess, 1, function(code) { handleSleepExit("hibernate", code) }) } }
  }
  function settings(changes) {
    return Object.assign({ screensaver: 100, lock: 200, lockEnabled: true, standby: 300, standbyEnabled: true,
      suspend: 400, hibernate: 400 }, changes)
  }
  stages.native = stages.screensaver
  function goAway(stage, seconds) {
    canHibernate = true
    if (stage === "native") applyScreensaverMode(true)
    var sleepStage = stage === "hibernate" ? { hibernateEnabled: true } : { suspendEnabled: true }
    config(settings(sleepStage))
    noteIdle(seconds)
    cycleMonitor.isIdle = true
    startIdleCycle()
  }
`

const transitions = {
  "the user's return": `userReturned("activity")`,
  "a suspend call": `suspendSystem("ipc", true)`,
  "a hibernate call": `hibernateSystem("ipc", true)`,
  "a new absence": `endAway("test"); idledThisCycle = false; noteIdle(100)`,
  "its stage switched off": `if (stages[stage] === stages.screensaver) setStageEnabled("screensaver", false); else {
    var off = {}
    off[stage + "Enabled"] = false
    config(settings(off))
  }`,
  "the cycle switched off": `applyScreensaverOff(true, "test"); config(settings({ lockEnabled: false, suspendEnabled: true }))`,
  "stay awake": `applyStayAwake(true, false, "test")`
}

for (const stage of ["screensaver", "native", "lock", "standby", "suspend", "hibernate"])
  for (const state of ["retry pending", "helper in flight"])
    for (const [name, transition] of Object.entries(transitions)) {
      // The service refuses a second sleep call while one runs.
      if (state === "helper in flight" && /^(suspend|hibernate)$/.test(stage) && /call$/.test(name)) continue
      test("retry matrix: " + stage + ", " + state + ", then " + name, { skip }, () => {
        const pending = state === "retry pending"
        const r = run(lifecycle + `
          var stage = "${stage}"
          goAway(stage, 400)
          stages[stage].start()
          ${pending ? "stages[stage].fail()" : ""}
          result("before", stages[stage].timer.running)
          ${transition}
          result("after", stages[stage].timer.running)
          ${pending ? "" : "stages[stage].fail()"}
          result("afterExit", stages[stage].timer.running)
          done()
        `)
        assert.deepStrictEqual(r, { before: pending, after: false, afterExit: false })
      })
    }

for (const stage of ["screensaver", "native", "lock", "standby"])
  for (const state of ["retry pending", "helper in flight"])
    test("retry matrix: " + stage + ", " + state + ", then a sleep by the menu or the lid", { skip }, () => {
      const r = run(lifecycle + `
        var stage = "${stage}"
        goAway(stage, 400)
        stages[stage].start()
        ${state === "retry pending" ? "stages[stage].fail(); sleepAnHour()" : "sleepAnHour(); stages[stage].fail()"}
        var process = { screensaver: screensaverProcess, native: screensaverProcess, lock: lockProcess, standby: standbyOffProcess }[stage]
        ownActionTimer.stop()
        screensaverTimer.stop(); lockTimer.stop(); standbyAwayTimer.stop(); suspendAwayTimer.stop()
        if (stages[stage].timer.running) { stages[stage].timer.interval = 50; stages[stage].timer.restart() }
        after(300, function() {
          result("retried", process.running)
          result("pending", stages[stage].timer.running)
          done()
        })
      `)
      assert.deepStrictEqual(r, { retried: false, pending: false })
    })

// The finding of the 1.6.3 review, through the resume.
for (const stage of ["suspend", "hibernate"]) test("no lock retry runs beside a " + stage + " call or after its resume", { skip }, () => {
  const r = run(lifecycle + `
    goAway("${stage}", 400)
    lockSystem("lock-timeout")
    stages.lock.fail()
    lockRetryTimer.interval = 50
    lockRetryTimer.restart()
    stages.${stage}.start()
    result("sleeping", ${stage}Process.running)
    after(300, function() {
      result("beside", lockProcess.running)
      sleepAnHour()
      after(300, function() {
        result("afterResume", lockProcess.running)
        ${stage}Process.running = false
        handleSleepExit("${stage}", 0)
        result("away", away)
        result("retry", lockRetryTimer.running || lockProcess.running)
        done()
      })
    })
  `)
  assert.deepStrictEqual(r, { sleeping: true, beside: false, afterResume: false, away: false, retry: false })
})

test("a refused suspend counts the exit of a lock helper from before the call", { skip }, () => {
  const r = run(lifecycle + `
    goAway("suspend", 400)
    lockSystem("lock-timeout")
    fireAwaySuspend()
    stages.suspend.fail()
    result("lockRunning", lockProcess.running)
    stages.lock.fail()
    result("retry", lockRetryTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { lockRunning: true, retry: true })
})

test("a stage switched off and on again during the absence starts over", { skip }, () => {
  const r = run(lifecycle + `
    var out = {}
    var names = ["screensaver", "lock", "standby", "suspend"]
    for (var i = 0; i < names.length; i++) {
      var stage = names[i]
      goAway(stage, 400)
      stages[stage].start()
      stages[stage].fail()
      screensaverProcess.running = false
      ownActionTimer.stop()
      if (stage === "suspend") { endProcess(lockProcess, 0, handleLockExit); ownActionTimer.stop() }
      if (stage === "screensaver") {
        applyScreensaverOff(true, "test")
        applyScreensaverOff(false, "test")
        out[stage] = screensaverTimer.running
      } else {
        var off = { suspendEnabled: stage !== "suspend" }
        off[stage + "Enabled"] = false
        config(settings(off))
        config(settings({ suspendEnabled: true }))
        out[stage] = { lock: lockTimer, standby: standbyAwayTimer, suspend: suspendAwayTimer }[stage].running
      }
      userReturned("activity")
      standbyOnProcess.running = false
      displaysStep = ""
      displaysRequestQueued = false
      wakeProcess.running = false
      ownActionTimer.stop()
    }
    result("startedOver", out)
    done()
  `)
  assert.deepStrictEqual(r.startedOver, { screensaver: true, lock: true, standby: true, suspend: true })
})

test("a confirmed lock is not taken up again when its stage is switched off and on", { skip }, () => {
  const r = run(lifecycle + `
    goAway("suspend", 210)
    lockSystem("lock-timeout")
    endProcess(lockProcess, 0, handleLockExit)
    config(settings({ lockEnabled: false, suspendEnabled: true }))
    config(settings({ suspendEnabled: true }))
    result("away", away)
    result("retry", lockRetryTimer.running || lockProcess.running)
    done()
  `)
  assert.deepStrictEqual(r, { away: true, retry: false })
})

// Input during an own action is ignored until its grace ends, so the user may
// already be back when the retry comes due.
for (const stage of ["lock", "standby"]) test("a " + stage + " retry due during an own action waits for its activity check", { skip }, () => {
  const r = run(lifecycle + `
    goAway("suspend", 400)
    screensaverTimer.stop(); lockTimer.stop(); standbyAwayTimer.stop(); suspendAwayTimer.stop()
    watchMonitor.isIdle = false
    stages.${stage}.start()
    stages.${stage}.fail()
    screensaverProcess.running = false
    var process = ${stage === "lock" ? "lockProcess" : "standbyOffProcess"}
    markOwnAction()
    stages.${stage}.timer.interval = 50
    stages.${stage}.timer.restart()
    after(300, function() {
      result("held", !process.running && stages.${stage}.timer.running)
      after(2200, function() {
        result("away", away)
        result("retried", process.running)
        done()
      })
    })
  `)
  assert.deepStrictEqual(r, { held: true, away: false, retried: false })
})

// A sleep helper can outlive the resume, up to its limit.
test("a sleep helper that ends in a later absence leaves that absence alone", { skip }, () => {
  for (const code of [0, 1, 124]) for (const slept of [true, false]) {
    const r = run(lifecycle + `
      goAway("suspend", 400)
      fireAwaySuspend()
      ${slept ? "sleepAnHour(); handleActivity(\"watch\")" : "endAway(\"test\")"}
      result("ended", !away)
      noteIdle(100)
      cycleMonitor.isIdle = true
      startIdleCycle()
      suspendProcess.running = false
      handleSleepExit("suspend", ${code})
      result("away", away)
      result("cycle", idledThisCycle)
      result("locking", lockProcess.running)
      result("lockTimer", lockTimer.running)
      result("retry", sleepRetryTimer.running)
      done()
    `)
    assert.deepStrictEqual(r, { ended: true, away: true, cycle: true, locking: false, lockTimer: true, retry: false }, code + " " + slept)
  }
})

test("after a resume a sleep helper still running does not hide the user in the next absence", { skip }, () => {
  const r = run(lifecycle + `
    goAway("suspend", 400)
    fireAwaySuspend()
    sleepAnHour()
    handleActivity("watch")
    noteIdle(100)
    screensaverProcess.running = false
    ownActionTimer.stop()
    result("away", away)
    handleActivity("watch")
    result("afterInput", away)
    done()
  `)
  assert.deepStrictEqual(r, { away: true, afterInput: false })
})

test("a hibernate due under a suspend call is scheduled again when that is refused", { skip }, () => {
  const r = run(lifecycle + `
    goAway("suspend", 400)
    fireAwaySuspend()
    config(settings({ hibernateEnabled: true }))
    fireAwayHibernate()
    stages.suspend.fail()
    result("fired", hibernateFiredThisAway)
    result("due", hibernateAwayTimer.running || overdueDeferred)
    done()
  `)
  assert.deepStrictEqual(r, { fired: false, due: true })
})

test("a standby asked for over IPC just before a suspend does not darken the resume", { skip }, () => {
  const r = run(`
    config({ lockEnabled: false })
    ipcStandbyTimer.restart()
    suspendSystem("ipc")
    result("standby", ipcStandbyTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { standby: false })
})

test("a screensaver by hand found of the other kind is not launched over a lock or a suspend", { skip }, () => {
  for (const action of [`lockSystem("panel")`, `suspendSystem("panel")`]) {
    const r = run(`
      applyScreensaverMode(false)
      startScreensaver("panel")
      ${action}
      screensaverProcess.running = false
      handleScreensaverLaunchExit(5)
      result("relaunched", screensaverProcess.running)
      done()
    `)
    assert.deepStrictEqual(r, { relaunched: false }, action)
  }
})

// Findings 1 to 3 of the second Codex review of 1.6.3.

test("changing a switch preserves its timeout freshly written by the CLI", { skip }, () => {
  const r = run(`
    config({ lock: 300, lockEnabled: true })
    disk = { lock: 1200, lockEnabled: true }
    result("accepted", setStageEnabled("lock", false))
    result("written", hostEntry)
    done()
  `)
  assert.strictEqual(r.accepted, true)
  assert.strictEqual(r.written.lockEnabled, false)
  assert.strictEqual(r.written.lock, 1200)
})

test("a timeout edit checks the newly read neighbour's bound", { skip }, () => {
  const r = run(`
    config({ lock: 300, lockEnabled: true, suspend: 1800, suspendEnabled: true })
    disk = { lock: 300, lockEnabled: true, suspend: 600, suspendEnabled: true }
    result("accepted", setStageTimeout("lock", 900))
    result("written", hostEntry)
    result("answer", ipc.timeout("lock", "900"))
    done()
  `)
  assert.strictEqual(r.accepted, false)
  assert.deepStrictEqual(r.written, {})
  assert.strictEqual(r.answer, "invalid timeout (10 s to 600 s)")
})

// Every settings action, called while the service still holds `cached` and
// the file already has other values for every key. It may change `changes`
// and nothing else of the file.
const cached = { screensaver: 100, standby: 200, standbyEnabled: false, lock: 300, lockEnabled: false,
  suspend: 400, suspendEnabled: false, hibernate: 500, hibernateEnabled: false, suspendThenHibernate: false }
const allOn = { screensaver: 1010, standby: 1020, standbyEnabled: true, lock: 1030, lockEnabled: true,
  suspend: 1040, suspendEnabled: true, hibernate: 1050, hibernateEnabled: false, suspendThenHibernate: true }
const allOff = Object.assign({}, allOn, { standbyEnabled: false, lockEnabled: false, suspendEnabled: false, suspendThenHibernate: false })
const hibernating = Object.assign({}, allOff, { lockEnabled: true, hibernateEnabled: true })
const settingsActions = [
  ["screensaver time", `setStageTimeout("screensaver", 1015)`, allOn, { screensaver: 1015 }],
  ["standby time", `setStageTimeout("standby", 1025)`, allOn, { standby: 1025 }],
  ["lock time", `setStageTimeout("lock", 1035)`, allOn, { lock: 1035 }],
  ["suspend time", `setStageTimeout("suspend", 1045)`, allOn, { suspend: 1045 }],
  ["hibernate time", `setStageTimeout("hibernate", 1055)`, allOn, { hibernate: 1055 }],
  ["standby off", `setStageEnabled("standby", false)`, allOn, { standbyEnabled: false }],
  ["lock off", `setStageEnabled("lock", false)`, allOn, { lockEnabled: false }],
  // "Hibernate after" belongs to suspend and goes off with it.
  ["suspend off", `setStageEnabled("suspend", false)`, allOn, { suspendEnabled: false, suspendThenHibernate: false }],
  ["hibernate off", `setStageEnabled("hibernate", false)`, hibernating, { hibernateEnabled: false }],
  ["standby on", `setStageEnabled("standby", true)`, allOff, { standbyEnabled: true }],
  ["lock on", `setStageEnabled("lock", true)`, allOff, { lockEnabled: true }],
  ["suspend on", `setStageEnabled("suspend", true)`, allOff, { suspendEnabled: true }],
  ["hibernate on", `setStageEnabled("hibernate", true)`, allOff, { hibernateEnabled: true }],
  ["suspend on over hibernate", `setStageEnabled("suspend", true)`, hibernating, { suspendEnabled: true, hibernateEnabled: false }],
  ["hibernate on over suspend", `setStageEnabled("hibernate", true)`, Object.assign({}, allOn, { suspendThenHibernate: false }),
    { hibernateEnabled: true, suspendEnabled: false }],
  ["standby on, moved by the screensaver on disk", `setStageEnabled("standby", true)`, Object.assign({}, allOff, { screensaver: 1200 }),
    { standbyEnabled: true, standby: 1200 }],
  ["lock on, moved by suspend on disk", `setStageEnabled("lock", true)`, Object.assign({}, allOff, { suspendEnabled: true, suspend: 700 }),
    { lockEnabled: true, lock: 700 }],
  ["screensaver on, moved by standby on disk", `screensaverOff = true; setStageEnabled("screensaver", true)`,
    Object.assign({}, allOn, { standby: 800 }), { screensaver: 800 }],
  ["then hibernate on", `setSuspendThenHibernate(true)`, Object.assign({}, allOn, { suspendThenHibernate: false }), { suspendThenHibernate: true }],
  ["then hibernate on with suspend off", `setSuspendThenHibernate(true)`, allOff, { suspendEnabled: true, suspendThenHibernate: true }],
  ["then hibernate off", `setSuspendThenHibernate(false)`, allOn, { suspendThenHibernate: false }],
  ["IPC stage toggle", `ipc.stage("lock", "toggle")`, allOn, { lockEnabled: false }],
  ["IPC time", `ipc.timeout("lock", "1035")`, allOn, { lock: 1035 }],
  ["IPC then hibernate toggle", `ipc.suspendThenHibernate("toggle")`, allOn, { suspendThenHibernate: false }]
]
for (const [name, action, disk, changes] of settingsActions)
  test("settings action over a change on disk: " + name, { skip }, () => {
    const r = run(`
      canHibernate = true
      config(${JSON.stringify(cached)})
      disk = ${JSON.stringify(disk)}
      ${action}
      result("written", hostEntry)
      done()
    `)
    assert.deepStrictEqual(r.written, Object.assign({}, disk, changes))
  })

test("a key missing from the file is not written by a switch", { skip }, () => {
  const r = run(`
    config({ note: "mine" })
    setStageEnabled("standby", true)
    result("written", hostEntry)
    done()
  `)
  assert.deepStrictEqual(r.written, { note: "mine", standbyEnabled: true })
})

test("a switch already set on disk is left alone, one only set in memory is written", { skip }, () => {
  const r = run(`
    config({ lock: 300, lockEnabled: true, standbyEnabled: false })
    disk = { lock: 300, lockEnabled: false, standbyEnabled: true }
    result("standby", setStageEnabled("standby", true))
    result("untouched", hostEntry)
    config({ lock: 300, lockEnabled: true, standbyEnabled: false })
    result("lock", setStageEnabled("lock", true))
    result("written", hostEntry)
    done()
  `)
  assert.deepStrictEqual(r, { standby: true, untouched: {}, lock: true, written: { lock: 300, lockEnabled: true, standbyEnabled: true } })
})

test("the screensaver switch and Stay Awake start from their files, not from the last probe", { skip }, () => {
  const r = run(`
    config({ screensaver: 100 })
    screensaverToggleFile.exists = true
    result("answer", ipc.stage("screensaver", "on"))
    result("command", screensaverToggleWriter.command)
    screensaverToggleWriter.running = false
    screensaverToggleWritten()
    result("toggled", ipc.stage("screensaver", "toggle"))
    stayAwakeStateFile.exists = true
    result("idle", ipc.toggle())
    result("stayAwake", stayAwake)
    done()
  `)
  assert.deepStrictEqual(r, { answer: "on", command: ["omarchy-toggle", "screensaver-off", "off"], toggled: "on", idle: "enabled", stayAwake: false })
})

test("a second screensaver switch while the first is being written is written after it", { skip }, () => {
  const r = run(`
    config({ screensaver: 100 })
    setStageEnabled("screensaver", false)
    result("first", screensaverToggleWriter.command)
    setStageEnabled("screensaver", true)
    result("inFlight", screensaverToggleWriter.command)
    screensaverToggleWriter.running = false
    screensaverToggleWritten()
    result("second", screensaverToggleWriter.command)
    result("running", screensaverToggleWriter.running)
    result("on", screensaverEnabled)
    screensaverToggleWriter.running = false
    screensaverToggleWritten()
    result("ended", !screensaverToggleWriter.running)
    done()
  `)
  const off = ["omarchy-toggle", "screensaver-off", "on"], on = ["omarchy-toggle", "screensaver-off", "off"]
  assert.deepStrictEqual(r, { first: off, inFlight: off, second: on, running: true, on: true, ended: true })
})

test("re-enabling a failed lock respects its new future deadline", { skip }, () => {
  const r = run(`
    config({ screensaver: 100, lock: 200, lockEnabled: true })
    noteIdle(400)
    cycleMonitor.isIdle = true
    watchMonitor.isIdle = true
    lockSystem("lock-timeout")
    lockProcess.running = false
    handleLockExit(4)
    config({ screensaver: 100, lock: 1200, lockEnabled: false })
    config({ screensaver: 100, lock: 1200, lockEnabled: true })
    after(5600, function() {
      result("lockingBeforeDeadline", lockProcess.running)
      result("away", away)
      result("due", Math.round((awaySince + 1200000 - Date.now() - lockTimer.interval) / 1000))
      result("scheduled", lockTimer.running)
      done()
    })
  `)
  assert.strictEqual(r.away, true)
  assert.strictEqual(r.lockingBeforeDeadline, false)
  assert.strictEqual(r.scheduled, true)
  assert.ok(Math.abs(r.due + 5.6) <= 1.5, "counted from awaySince, less the 5.6 s waited: " + r.due)
})

// One stage due at 390 s with the user away for 400 s, the others hours off.
// `starts`: the timer each stage starts from, counted from awaySince.
const restarts = lifecycle + `
  var starts = { screensaver: screensaverTimer, native: screensaverTimer, lock: lockTimer, standby: standbyAwayTimer,
    suspend: suspendAwayTimer, hibernate: hibernateAwayTimer }
  var processes = { screensaver: screensaverProcess, native: screensaverProcess, lock: lockProcess, standby: standbyOffProcess,
    suspend: suspendProcess, hibernate: hibernateProcess }
  function stageSettings(stage, changes) {
    var out = { screensaver: 9000, lock: 9000, lockEnabled: true, standby: 9000, standbyEnabled: true, suspend: 9000, hibernate: 9000 }
    out[stage === "hibernate" ? "hibernateEnabled" : "suspendEnabled"] = true
    out[stage === "native" ? "screensaver" : stage] = 390
    return Object.assign(out, changes)
  }
  function secondsLeft(timer) { return timer.running ? Math.round(timer.interval / 1000) : -1 }
  function begin(stage) {
    canHibernate = true
    if (stage === "native") applyScreensaverMode(true)
    config(stageSettings(stage, {}))
    noteIdle(400)
    cycleMonitor.isIdle = true
    watchMonitor.isIdle = true
    if (["screensaver", "native", "lock"].indexOf(stage) >= 0) startIdleCycle()
    if (!processes[stage].running) stages[stage].start()
  }
  function settle() {
    if (lockProcess.running) endProcess(lockProcess, 0, handleLockExit)
    ownActionTimer.stop()
  }
  function toggle(stage, changes) {
    if (stages[stage] === stages.screensaver) {
      applyScreensaverOff(true, "test")
      config(stageSettings(stage, changes))
      applyScreensaverOff(false, "test")
      return
    }
    var off = Object.assign({}, changes)
    off[stage + "Enabled"] = false
    config(stageSettings(stage, off))
    config(stageSettings(stage, changes))
  }
`
for (const stage of ["screensaver", "native", "lock", "standby", "suspend", "hibernate"]) {
  const key = stage === "native" ? "screensaver" : stage
  for (const state of ["retry pending", "helper in flight"])
    for (const change of ["switched off and on", "retimed"])
      test("restart matrix: " + stage + ", " + state + ", " + change + " with a later time", { skip }, () => {
        const r = run(restarts + `
          var stage = "${stage}"
          begin(stage)
          ${state === "retry pending" ? "stages[stage].fail(); settle()" : ""}
          var later = { ${key}: 1200 }
          ${change === "retimed" ? "config(stageSettings(stage, later))" : "toggle(stage, later)"}
          ${state === "retry pending" ? "" : "stages[stage].fail(); settle()"}
          // Switching standby off asked for the monitors back.
          if (standbyOnProcess.running) endProcess(standbyOnProcess, 0, displaysStepDone)
          result("away", away)
          result("retry", stages[stage].timer.running)
          result("left", secondsLeft(starts[stage]))
          // A time that is past again fires on the next tick.
          ownActionTimer.stop()
          config(stageSettings(stage, { ${key}: 390 }))
          after(200, function() {
            result("started", processes[stage].running)
            done()
          })
        `)
        assert.deepStrictEqual({ away: r.away, retry: r.retry, started: r.started }, { away: true, retry: false, started: true })
        assert.ok(r.left >= 798 && r.left <= 801, "due at 1200 s idle, 800 s from now: " + r.left)
      })

  test("restart matrix: " + stage + ", retry pending, retimed to a time already past, keeps its retry", { skip }, () => {
    const r = run(restarts + `
      var stage = "${stage}"
      begin(stage)
      stages[stage].fail()
      settle()
      config(stageSettings(stage, { ${key}: 380 }))
      result("retry", stages[stage].timer.running)
      result("start", starts[stage].running)
      done()
    `)
    assert.deepStrictEqual(r, { retry: true, start: false })
  })

  test("restart matrix: " + stage + ", retries used up, switched off and on gets all of them again", { skip }, () => {
    const r = run(restarts + `
      var stage = "${stage}"
      var retry = { screensaver: retryScreensaver, native: retryScreensaver, lock: retryLock, standby: retryStandby,
        suspend: retrySleep, hibernate: retrySleep }[stage]
      function failOnce() {
        if (stage === "standby" && displaysStep === "on") endProcess(standbyOnProcess, 0, displaysStepDone)
        if (stage === "standby" && displaysStep === "cleanup") endProcess(standbyOffProcess, 0, displaysStepDone)
        stages[stage].fail()
        settle()
      }
      // The retries that follow a failure, until the stage gives up.
      function useUp() {
        var n = 0
        failOnce()
        while (stages[stage].timer.running && n < 9) {
          stages[stage].timer.stop()
          retry()
          if (!processes[stage].running) { result("skippedRetry", n); break }
          failOnce()
          n++
        }
        return n
      }
      begin(stage)
      result("first", useUp())
      toggle(stage, {})
      if (standbyOnProcess.running) endProcess(standbyOnProcess, 0, displaysStepDone)
      after(200, function() {
        result("started", processes[stage].running)
        result("second", useUp())
        result("away", away)
        done()
      })
    `)
    assert.deepStrictEqual(r, { first: 3, started: true, second: 3, away: true })
  })
}

test("a lock taken up again is not due before its time when the first one is still running", { skip }, () => {
  const r = run(restarts + `
    begin("lock")
    toggle("lock", { lock: 1200 })
    endProcess(lockProcess, 0, handleLockExit)
    result("confirmed", lockConfirmedThisAway)
    toggle("lock", { lock: 390 })
    ownActionTimer.stop()
    after(200, function() {
      result("again", lockProcess.running)
      done()
    })
  `)
  assert.deepStrictEqual(r, { confirmed: true, again: false })
})

test("a confirmed standby is not repeated when its time changes", { skip }, () => {
  const r = run(restarts + `
    begin("standby")
    endProcess(standbyOffProcess, 0, displaysStepDone)
    result("active", standbyActive)
    config(stageSettings("standby", { standby: 1200 }))
    result("scheduled", standbyAwayTimer.running)
    done()
  `)
  assert.deepStrictEqual(r, { active: true, scheduled: false })
})

test("switching screensaver off and on gives its new attempt a fresh retry budget", { skip }, () => {
  const r = run(`
    config({ screensaver: 100, lock: 900, lockEnabled: true })
    cycleMonitor.isIdle = true
    noteIdle(100)
    watchMonitor.isIdle = true
    startIdleCycle()
    function failLaunch() {
      screensaverProcess.running = false
      handleScreensaverLaunchExit(4)
    }
    failLaunch()
    for (var i = 0; i < 3; i++) {
      screensaverRetryTimer.stop()
      retryScreensaver()
      failLaunch()
    }
    result("exhausted", !screensaverRetryTimer.running)
    ownActionTimer.stop()
    applyScreensaverOff(true, "toggle-file")
    applyScreensaverOff(false, "toggle-file")
    after(150, function() {
      result("newLaunch", screensaverProcess.running)
      failLaunch()
      result("newRetry", screensaverRetryTimer.running)
      done()
    })
  `)
  assert.strictEqual(r.exhausted, true)
  assert.strictEqual(r.newLaunch, true)
  assert.strictEqual(r.newRetry, true)
})

// A re-armed cycle monitor is active until its whole timeout runs again,
// with nobody there: that is not the user.
for (const kind of ["screensaver", "native"]) {
  test("a cycle monitor re-armed during the absence is not the user back (" + kind + ")", { skip }, () => {
    const r = run(restarts + `
      begin("${kind}")
      stages.screensaver.fail()
      settle()
      toggle("${kind}", {})
      result("rearmed", !cycleIdle)
      after(200, function() {
        result("launched", screensaverProcess.running)
        // The launch grace ends with the launch still under way.
        after(3200, function() {
          result("away", away)
          result("lock", lockTimer.running)
          endProcess(screensaverProcess, 4, handleScreensaverLaunchExit)
          result("awayAfterExit", away)
          result("retry", screensaverRetryTimer.running)
          screensaverRetryTimer.stop()
          retryScreensaver()
          result("retried", screensaverProcess.running)
          done()
        })
      })
    `)
    assert.deepStrictEqual(r, { rearmed: true, launched: true, away: true, lock: true, awayAfterExit: true, retry: true, retried: true })
  })

  test("input after a cycle monitor re-armed during the absence still stops the retries (" + kind + ")", { skip }, () => {
    const r = run(restarts + `
      begin("${kind}")
      stages.screensaver.fail()
      settle()
      toggle("${kind}", {})
      after(200, function() {
        endProcess(screensaverProcess, 4, handleScreensaverLaunchExit)
        watchMonitor.isIdle = false
        screensaverRetryTimer.stop()
        retryScreensaver()
        result("retried", screensaverProcess.running)
        done()
      })
    `)
    assert.deepStrictEqual(r, { retried: false })
  })
}

test("a screensaver that is up stays known as started when its stage goes off", { skip }, () => {
  const r = run(restarts + `
    begin("screensaver")
    endProcess(screensaverProcess, 0, handleScreensaverLaunchExit)
    applyScreensaverOff(true, "test")
    result("terminal", screensaverStartedThisCycle)
    userReturned("test")
    applyScreensaverOff(false, "test")
    begin("native")
    endProcess(screensaverProcess, 0, handleScreensaverLaunchExit)
    applyScreensaverOff(true, "test")
    result("native", screensaverStartedThisCycle)
    done()
  `)
  assert.deepStrictEqual(r, { terminal: true, native: true })
})

// The finding of the third Codex review of 1.6.3: a probe's answer that is
// older than a request.

test("a stale flag probe must not discard the second screensaver switch", { skip }, () => {
  const r = run(`
    config({ screensaver: 100, lock: 900, lockEnabled: true })
    // A probe started before the first action has read the absent flag.
    setStageEnabled("screensaver", false)
    // Its stdout is delivered while the writer is running.
    applyScreensaverOff(false, "toggle-file")
    setStageEnabled("screensaver", true)
    result("queued", pendingScreensaverOff)
    done()
  `)
  assert.strictEqual(r.queued, false, "the second request must remove the flag after the first creates it")
})

test("a stale state probe must not turn a second Stay Awake toggle around", { skip }, () => {
  const r = run(`
    config({ screensaver: 100, lock: 900, lockEnabled: true })
    refreshStayAwakeState()
    result("first", ipc.toggle())
    stayAwakeFlagProbed(false)
    result("kept", stayAwake)
    result("second", ipc.toggle())
    result("queued", hasPendingStayAwakePersist && pendingStayAwakePersist === false)
    done()
  `)
  assert.deepStrictEqual(r, { first: "disabled", kept: true, second: "enabled", queued: true })
})

// Each flag: what the service shows, a request, the probe's answer, the ends
// of the probe and the writer.
const flags = {
  screensaver: `{ on: function() { return screensaverOff }, ask: function(on) { setStageEnabled("screensaver", !on) },
    refresh: refreshScreensaverToggle, answer: screensaverFlagProbed, probe: screensaverToggleProbe, writer: screensaverToggleWriter,
    probeEnded: function() { flagProbeEnded(screensaverFlag, screensaverToggleProbe) }, written: screensaverToggleWritten,
    file: screensaverToggleFile, readNow: readSettingsNow }`,
  "Stay Awake": `{ on: function() { return stayAwake }, ask: function(on) { setIdleEnabled(!on) },
    refresh: refreshStayAwakeState, answer: stayAwakeFlagProbed, probe: stayAwakeStateProbe, writer: stayAwakeStateWriter,
    probeEnded: function() { flagProbeEnded(stayAwakeFlag, stayAwakeStateProbe) }, written: stayAwakePersisted,
    file: stayAwakeStateFile, readNow: readStayAwakeNow }`
}
for (const [name, flag] of Object.entries(flags)) {
  const start = `
    config({ screensaver: 100, lock: 900, lockEnabled: true })
    var f = ${flag}
    function endProbe() { f.probe.running = false; f.probeEnded() }
    function endWriter() { f.writer.running = false; f.written() }
  `
  test("flag probe, " + name + ": one from before or during a write is ignored after it too, one from after it counts", { skip }, () => {
    const r = run(start + `
      f.refresh()
      f.ask(true)
      endWriter()
      f.answer(false)
      result("fromBefore", f.on())
      // The refresh after the write waited for the old probe.
      endProbe()
      result("probedAgain", f.probe.running)
      f.answer(true)
      endProbe()
      result("once", !f.probe.running)
      f.ask(false)
      f.refresh()
      endWriter()
      f.answer(true)
      result("fromDuring", f.on())
      endProbe()
      // Changed outside since the last write.
      f.answer(true)
      result("fromAfter", f.on())
      done()
    `)
    assert.deepStrictEqual(r, { fromBefore: true, probedAgain: true, once: true, fromDuring: false, fromAfter: true })
  })

  test("flag probe, " + name + ": a queued request is held until its own write ends", { skip }, () => {
    const r = run(start + `
      f.ask(true)
      f.ask(false)
      endWriter()
      result("writing", f.writer.running)
      f.refresh()
      f.answer(true)
      result("held", f.on())
      endWriter()
      endProbe()
      // The write did not take: the file has the last word.
      f.answer(true)
      result("file", f.on())
      done()
    `)
    assert.deepStrictEqual(r, { writing: true, held: false, file: true })
  })

  test("flag probe, " + name + ": one from before a direct read does not replace what that read", { skip }, () => {
    const r = run(start + `
      f.refresh()
      f.file.exists = true
      f.readNow()
      f.answer(false)
      result("on", f.on())
      done()
    `)
    assert.deepStrictEqual(r, { on: true })
  })
}

test("the flags with their real probes, writers and watchers end where the last request left them", { skip }, () => {
  let flagLeft = null
  const r = run(`
    config({ screensaver: 100, lock: 900, lockEnabled: true })
    after(400, function() {
      refreshScreensaverToggle()
      setStageEnabled("screensaver", false)
      // The probe has answered, the first write has not landed.
      after(150, function() {
        result("probed", !screensaverToggleProbe.running && screensaverToggleWriter.running)
        setStageEnabled("screensaver", true)
        refreshStayAwakeState()
        setIdleEnabled(false)
        setIdleEnabled(true)
        setIdleEnabled(false)
        after(1200, function() {
          result("screensaver", screensaverEnabled)
          result("stayAwake", stayAwake)
          result("quiet", !screensaverToggleProbe.running && !screensaverToggleWriter.running && !stayAwakeStateProbe.running && !stayAwakeStateWriter.running)
          Quickshell.execDetached(["rm", stayAwakeStatePath])
          after(600, function() {
            result("outside", stayAwake)
            done()
          })
        })
      })
    })
  `, { realFlags: true, inspect: dir => { flagLeft = require("node:fs").existsSync(dir + "/.local/state/omarchy/toggles/screensaver-off") } })
  assert.deepStrictEqual(r, { probed: true, screensaver: true, stayAwake: true, quiet: true, outside: false })
  assert.strictEqual(flagLeft, false)
})

// Quickshell: FileView.reload() during a load is dropped, so without care a
// read "now" answers with what an earlier load saw.
const writeLock = `
  function writeLock(seconds) {
    hostWriter.setText(JSON.stringify({ bar: { layout: { right: [{ id: pluginId, lock: seconds, lockEnabled: true }] } } }))
    hostWriter.waitForJob()
  }
`
test("a settings action reads the file again when a load from before the change is still running", { skip }, () => {
  const r = run(writeLock + `
    after(300, function() {
      shellConfigFile.reload()
      writeLock(1200)
      setStageEnabled("lock", false)
      result("written", hostEntry)
      done()
    })
  `, { realConfig: true, shellEntry: { lock: 300, lockEnabled: true } })
  assert.deepStrictEqual(r.written, { lock: 1200, lockEnabled: false })
})

test("a change notice during a load is not lost", { skip }, () => {
  const r = run(writeLock + `
    after(300, function() {
      shellConfigFile.watchChanges = false
      shellConfigFile.reload()
      writeLock(1200)
      shellConfigFile.fileChanged()
      after(300, function() {
        result("lock", stageTimeout("lock"))
        done()
      })
    })
  `, { realConfig: true, shellEntry: { lock: 300, lockEnabled: true } })
  assert.deepStrictEqual(r, { lock: 1200 })
})
