// Stage order within a group: `node --test tests/`.
const test = require("node:test")
const assert = require("node:assert")
const M = require("../IdleModel.js")

function states(ss, sb, lk, su) {
  return {
    screensaver: { enabled: ss[0], seconds: ss[1] },
    standby: { enabled: sb[0], seconds: sb[1] },
    lock: { enabled: lk[0], seconds: lk[1] },
    suspend: { enabled: su[0], seconds: su[1] }
  }
}

const all = states([true, 300], [true, 600], [true, 900], [true, 1200])

test("the later stage of a group starts at the earlier one's time", () => {
  assert.deepStrictEqual(M.timeoutBounds("standby", all, 10), { min: 300, max: -1 })
  assert.deepStrictEqual(M.timeoutBounds("suspend", all, 10), { min: 900, max: -1 })
})

test("the earlier stage of a group ends at the later one's time", () => {
  assert.deepStrictEqual(M.timeoutBounds("screensaver", all, 10), { min: 10, max: 600 })
  assert.deepStrictEqual(M.timeoutBounds("lock", all, 10), { min: 10, max: 1200 })
})

test("lock and standby are in different groups", () => {
  const s = states([false, 300], [true, 1800], [true, 60], [false, 1200])
  assert.deepStrictEqual(M.timeoutBounds("lock", s, 10), { min: 10, max: -1 })
  assert.deepStrictEqual(M.timeoutBounds("standby", s, 10), { min: 10, max: -1 })
})

test("a stage that is off sets no limit", () => {
  const s = states([false, 300], [true, 600], [true, 900], [false, 1200])
  assert.deepStrictEqual(M.timeoutBounds("standby", s, 10), { min: 10, max: -1 })
  assert.deepStrictEqual(M.timeoutBounds("lock", s, 10), { min: 10, max: -1 })
})

test("clampToBounds moves a time into range", () => {
  assert.strictEqual(M.clampToBounds(60, { min: 300, max: -1 }), 300)
  assert.strictEqual(M.clampToBounds(2000, { min: 10, max: 1200 }), 1200)
  assert.strictEqual(M.clampToBounds(500, { min: 10, max: 1200 }), 500)
})

test("the minimum wins over a neighbour's time set below it by hand", () => {
  const s = states([false, 300], [true, 5], [true, 900], [false, 1200])
  const b = M.timeoutBounds("screensaver", Object.assign({}, s, { screensaver: { enabled: true, seconds: 300 } }), 10)
  assert.deepStrictEqual(b, { min: 10, max: 5 })
  assert.strictEqual(M.clampToBounds(300, b), 10)
})

test("summaryText lists stages that are on, in firing order", () => {
  const list = [{ key: "lock", enabled: true, seconds: 600 }, { key: "standby", enabled: false, seconds: 60 },
    { key: "screensaver", enabled: true, seconds: 120 }]
  assert.strictEqual(M.summaryText(list), "Screensaver 2 min → Lock 10 min")
})

test("hibernate only follows lock", () => {
  assert.ok(M.isStage("hibernate"))
  const s = Object.assign(states([true, 300], [true, 600], [true, 900], [true, 1200]), { hibernate: { enabled: true, seconds: 60 } })
  assert.deepStrictEqual(M.timeoutBounds("hibernate", s, 10), { min: 900, max: -1 })
  assert.deepStrictEqual(M.timeoutBounds("suspend", s, 10), { min: 900, max: -1 })
})

test("the hibernate keys are carried on every write", () => {
  const out = M.stageSettingsFor({}, { hibernate: 3600, hibernateEnabled: true })
  assert.strictEqual(out.hibernate, 3600)
  assert.strictEqual(out.hibernateEnabled, true)
})

test("lock comes no later than suspend or hibernate, whichever is earlier", () => {
  const s = Object.assign(states([false, 300], [false, 600], [true, 600], [true, 1200]), { hibernate: { enabled: true, seconds: 900 } })
  assert.deepStrictEqual(M.timeoutBounds("lock", s, 10), { min: 10, max: 900 })
  assert.deepStrictEqual(M.timeoutBounds("hibernate", s, 10), { min: 600, max: -1 })
})

test("suspend and hibernate exclude each other", () => {
  assert.strictEqual(M.exclusiveWith("suspend"), "hibernate")
  assert.strictEqual(M.exclusiveWith("hibernate"), "suspend")
  assert.strictEqual(M.exclusiveWith("lock"), "")
})

test("systemd time spans", () => {
  assert.strictEqual(M.timespanSeconds("2h"), 7200)
  assert.strictEqual(M.timespanSeconds("1h 30min"), 5400)
  assert.strictEqual(M.timespanSeconds("1h30min"), 5400)
  assert.strictEqual(M.timespanSeconds("90"), 90)
  assert.strictEqual(M.timespanSeconds(""), -1)
  assert.strictEqual(M.timespanSeconds("soon"), -1)
})

test("systemd booleans", () => {
  assert.strictEqual(M.systemdBool("no", true), false)
  assert.strictEqual(M.systemdBool("On", false), true)
  assert.strictEqual(M.systemdBool("", true), true)
  assert.strictEqual(M.systemdBool("maybe", true), true)
})

test("the then-hibernate delay box and its tooltip", () => {
  assert.strictEqual(M.hibernateDelayText("", false), "2 h")
  assert.strictEqual(M.hibernateDelayText("45min", false), "45 min")
  assert.strictEqual(M.hibernateDelayText("45min", true), "45 min / battery")
  assert.strictEqual(M.hibernateDelayText("", true), "Low battery")
  assert.ok(M.hibernateDelayHint("", false).startsWith("2 h (System default). "))
  assert.ok(M.hibernateDelayHint("45min", true, true).startsWith("45 min or at low battery (System setting). "))
  assert.ok(M.hibernateDelayHint("45min", true, false).endsWith("The delay starts after unplugging."))
  assert.ok(!M.hibernateDelayHint("45min", false, false).includes("unplugging"))
})

test("next stage", () => {
  assert.strictEqual(M.nextStageText([{ key: "lock", enabled: true, seconds: 600 }, { key: "screensaver", enabled: true, seconds: 120 }]), "Next: Screensaver after 2 min idle")
  assert.strictEqual(M.nextStageText([{ key: "lock", enabled: false, seconds: 600 }]), "")
})

test("why a time is bounded", () => {
  const s = Object.assign(states([true, 300], [true, 600], [true, 900], [true, 1200]), { hibernate: { enabled: false, seconds: 3600 } })
  assert.strictEqual(M.boundsReason("screensaver", s), "Screensaver cannot follow Standby")
  assert.strictEqual(M.boundsReason("suspend", s), "Suspend cannot come before Lock")
  assert.strictEqual(M.boundsReason("lock", s), "Lock cannot follow Suspend")
  assert.strictEqual(M.boundsReason("hibernate", s), "")
})

test("a config write never keeps suspend and hibernate both on", () => {
  assert.deepStrictEqual(M.exclusiveSettings({ suspendEnabled: true, hibernateEnabled: true, suspendThenHibernate: true }, true),
    { suspendEnabled: false, hibernateEnabled: true, suspendThenHibernate: false })
  // Without hibernation, suspend stays on.
  assert.deepStrictEqual(M.exclusiveSettings({ suspendEnabled: true, hibernateEnabled: true }, false),
    { suspendEnabled: true, hibernateEnabled: true })
})

test("then hibernate goes off with suspend, string values included", () => {
  assert.deepStrictEqual(M.exclusiveSettings({ suspendEnabled: "false", suspendThenHibernate: true }, true),
    { suspendEnabled: "false", suspendThenHibernate: false })
  assert.deepStrictEqual(M.exclusiveSettings({ suspendEnabled: true, suspendThenHibernate: true }, true),
    { suspendEnabled: true, suspendThenHibernate: true })
  assert.deepStrictEqual(M.exclusiveSettings({ hibernateEnabled: true }, true), { hibernateEnabled: true })
})

// The service as Service.qml writes it: the host replaces the whole entry,
// and the plugin sees the file only when `reload` runs.
function fakeService(entry, canHibernate) {
  const s = { file: Object.assign({}, entry), pending: [] }
  s.entry = () => M.entryInEffect(s.file, s.pending)
  s.write = (mutate) => {
    const current = s.entry()
    const next = M.stageSettingsFor(current, M.mergedStageConfig(current, {}))
    mutate(next)
    M.exclusiveSettings(next, canHibernate)
    s.host = Object.assign({}, next)
    const change = M.entryChanges(current, next)
    if (change) s.pending = s.pending.concat([change])
  }
  s.reload = (fileEntry) => {
    s.file = Object.assign({}, fileEntry || s.host)
    const after = M.pendingAfterLoad(s.pending, s.file)
    s.pending = after.pending
    return after.outcome
  }
  return s
}

test("two writes before the reload keep both changes", () => {
  const s = fakeService({ lockEnabled: true, lock: 300, suspendEnabled: true, suspend: 1800 }, false)
  s.write(idle => { idle.lockEnabled = false })
  s.write(idle => { idle.suspendEnabled = false })
  assert.deepStrictEqual(s.host, { lockEnabled: false, lock: 300, suspendEnabled: false, suspend: 1800 })
  s.reload()
  assert.deepStrictEqual(s.entry(), { lockEnabled: false, lock: 300, suspendEnabled: false, suspend: 1800 })
  assert.deepStrictEqual(s.pending, [])
})

test("a reload of the first write keeps the second in effect", () => {
  const s = fakeService({ lock: 300 }, false)
  s.write(idle => { idle.lock = 120 })
  const first = s.host
  s.write(idle => { idle.standby = 600 })
  s.reload(first)
  assert.deepStrictEqual(s.entry(), { lock: 120, standby: 600 })
  assert.strictEqual(s.pending.length, 1)
  s.reload()
  assert.deepStrictEqual(s.pending, [])
})

test("an outside edit of the entry wins over pending writes", () => {
  const s = fakeService({ lock: 300 }, false)
  s.write(idle => { idle.lock = 120 })
  s.reload({ lock: 900 })
  assert.deepStrictEqual(s.entry(), { lock: 900 })
  assert.deepStrictEqual(s.pending, [])
})

test("a reload still showing the entry from before the writes keeps them all", () => {
  const s = fakeService({ lockEnabled: false, lock: 300 }, false)
  s.write(idle => { idle.lockEnabled = true })
  assert.strictEqual(s.reload({ lockEnabled: false, lock: 300 }), "in-transit")
  assert.strictEqual(s.pending.length, 1)
  s.write(idle => { idle.standbyEnabled = true })
  assert.strictEqual(s.host.lockEnabled, true)
  assert.strictEqual(s.reload(), "acknowledged")
  assert.deepStrictEqual(s.entry(), { lockEnabled: true, lock: 300, standbyEnabled: true })
})

test("after a partial reload the shown entry is the new baseline", () => {
  const s = fakeService({ lock: 900 }, false)
  s.write(idle => { idle.lock = 300 })
  const a = s.host
  s.write(idle => { idle.lock = 600 })
  assert.strictEqual(s.reload(a), "partial")
  assert.deepStrictEqual(s.pending, [{ changes: { lock: 600 }, before: { lock: 300 } }])
  // The same file read again: the second write is still on its way.
  assert.strictEqual(s.reload(a), "in-transit")
  assert.strictEqual(s.entry().lock, 600)
  // The value from before both writes is not in transit any more: an outside edit.
  assert.strictEqual(s.reload({ lock: 900 }), "outside")
  assert.deepStrictEqual(s.pending, [])
  assert.strictEqual(s.entry().lock, 900)
})

// Marketplace review of 1.6.2: a key changed elsewhere before the plugin read it.
test("a key changed elsewhere is kept by the plugin's pending writes", () => {
  const s = fakeService({ lockEnabled: true, lock: 300, suspendEnabled: false }, false)
  s.write(idle => { idle.lock = 600 })
  // The host lost the write and `omarchy bar set` then turned lock off.
  assert.strictEqual(s.reload({ lockEnabled: false, lock: 300, suspendEnabled: false }), "in-transit")
  assert.deepStrictEqual(s.entry(), { lockEnabled: false, lock: 600, suspendEnabled: false })
  s.write(idle => { idle.suspendEnabled = true })
  assert.deepStrictEqual(s.host, { lockEnabled: false, lock: 600, suspendEnabled: true })
})

test("an outside edit of a pending key wins for that key only", () => {
  const s = fakeService({ lock: 300, standby: 600 }, false)
  s.write(idle => { idle.lock = 120; idle.standby = 900 })
  assert.strictEqual(s.reload({ lock: 450, standby: 600 }), "partial")
  assert.deepStrictEqual(s.entry(), { lock: 450, standby: 900 })
  assert.strictEqual(s.reload({ lock: 450, standby: 900 }), "acknowledged")
  assert.deepStrictEqual(s.pending, [])
})

test("a write only carries the keys it changes", () => {
  assert.strictEqual(M.entryChanges({ lock: 300 }, { lock: 300 }), null)
  assert.deepStrictEqual(M.entryChanges({ lock: 300, x: 1 }, { lock: 600 }),
    { changes: { lock: 600 }, before: { lock: 300 } })
})

test("a key taken out of the entry is a difference, pending until the file lacks it", () => {
  assert.strictEqual(M.entryDiff({ lock: 300 }, { lock: 300 }), null)
  const gone = M.entryDiff({ lock: 300, x: 1 }, { x: 2, y: 3 })
  assert.deepStrictEqual(gone, { changes: { lock: undefined, x: 2, y: 3 }, before: { lock: 300, x: 1, y: undefined } })
  assert.deepStrictEqual(M.entryInEffect({ lock: 300, x: 1 }, [gone]), { x: 2, y: 3 })
  assert.strictEqual(M.pendingAfterLoad([gone], { lock: 300, x: 1 }).outcome, "in-transit")
  assert.strictEqual(M.pendingAfterLoad([gone], { x: 2, y: 3 }).outcome, "acknowledged")
})

test("with the last panel gone only own keys the host did not change later stay pending, as the host's", () => {
  const own = { changes: { lock: 900, standby: 700 }, before: { lock: 300, standby: 600 } }
  const host = { changes: { lock: 300, x: 1 }, before: { lock: 900, x: undefined }, host: true }
  const later = { changes: { x: 2 }, before: { x: 1 } }
  assert.deepStrictEqual(M.pendingAfterRelease([own, host, later]), [
    { changes: { standby: 700 }, before: { standby: 600 }, host: true },
    { changes: { x: 2 }, before: { x: 1 }, host: true }
  ])
  assert.deepStrictEqual(M.pendingAfterRelease([host]), [])
})

test("a load keeps the origin of what stays pending", () => {
  const host = { changes: { lock: 900, x: 1 }, before: { lock: 300, x: undefined }, host: true }
  assert.deepStrictEqual(M.pendingAfterLoad([host], { lock: 300, x: 1 }).pending,
    [{ changes: { lock: 900 }, before: { lock: 300 }, host: true }])
})

test("a stage timeout is at most 24 h, and its milliseconds fit a timer", () => {
  assert.strictEqual(M.MAX_TIMEOUT_SECONDS, 86400)
  assert.ok(M.MAX_TIMEOUT_SECONDS * 1000 < 2147483647)
  assert.strictEqual(M.timeoutFromConfig(4294967296, 300), 86400)
  assert.strictEqual(M.timeoutFromConfig(86400, 300), 86400)
  assert.strictEqual(M.timeoutFromConfig(900.7, 300), 900)
  assert.strictEqual(M.timeoutFromConfig(-1, 300), 300)
  assert.strictEqual(M.timeoutFromConfig("soon", 300), 300)
})

test("bounds always end at the 24 h limit", () => {
  assert.deepStrictEqual(M.cappedBounds({ min: 10, max: -1 }), { min: 10, max: 86400 })
  assert.deepStrictEqual(M.cappedBounds({ min: 10, max: 1200 }), { min: 10, max: 1200 })
  assert.deepStrictEqual(M.cappedBounds({ min: 10, max: 100000 }), { min: 10, max: 86400 })
})

// The sections of Omarchy 4.6.2, shell/Commons/Util.qml barSections.
for (const section of ["left", "centerBegin", "center", "centerEnd", "right", "tray"]) {
  test("the plugin's entry is found in the bar section " + section, () => {
    const layout = { left: [], centerBegin: [], center: [{ id: "omarchy.clock", lock: 1 }], centerEnd: [], right: [], tray: [] }
    layout[section] = layout[section].concat([{ id: "mine", lock: 900, lockEnabled: true }])
    assert.deepStrictEqual(M.barEntrySettings({ layout }, "mine"), { lock: 900, lockEnabled: true })
  })
}

test("a layout from before Omarchy 4.5, with three sections, is read as before", () => {
  const layout = { left: [{ id: "omarchy.menu" }], center: ["omarchy.clock"], right: [{ id: "mine", lock: 900 }] }
  assert.deepStrictEqual(M.barEntrySettings({ layout }, "mine"), { lock: 900 })
  assert.deepStrictEqual(M.barEntrySettings({ layout }, "other"), {})
  assert.deepStrictEqual(M.barEntrySettings({ layout: {} }, "mine"), {})
  assert.deepStrictEqual(M.barEntrySettings(null, "mine"), {})
})
