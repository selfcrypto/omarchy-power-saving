import QtQuick
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import Quickshell.Wayland
import "IdleModel.js" as IdleModel

// Power-saving idle service in five stages, each with its own switch and
// timeout, grouped the way they are presented in the panel:
//   display:     screensaver → standby (monitors off, DPMS)
//   system:      lock → suspend
//   hibernation: hibernate (only where logind can)
// Derived from Omarchy's omarchy.idle service, which only knows screensaver +
// lock and has no way to switch either off, and extended; Panel.qml is the bar
// widget that drives it. It replaces omarchy.idle: the manifest declares it a
// clone of that service, so enabling this plugin has the host switch the stock
// one off and removing it brings the stock one back. On hosts without that
// clone handling (before Omarchy 4.0.3) this service still disables the stock
// one on sight (once per shell session) rather than lock and launch the
// screensaver twice; re-enable it by hand and this service says it is paused.
//
// Nothing in Omarchy ever turns a monitor off: the lock screen's "blank" is
// `omarchy-brightness-display off` (backlight/DDC on the focused monitor), and
// the only DPMS keys in the defaults are the ones that switch monitors back
// *on* for input. So the standby stage drives Hyprland's dpms dispatcher
// itself. Hyprland 0.56 dropped the plain-string dispatch form ("dpms off" now
// parses as Lua), which is why it goes through `hyprctl eval`.
//
// Config is stored inline on this plugin's bar entry in
// ~/.config/omarchy/shell.json (`omarchy bar set io.github.selfcrypto.power-saving
// suspend 1200` writes the same keys). That is the one place a third-party
// plugin may write since Omarchy 4.0.3 scoped the shell object handed to
// plugins (`mutateShellConfig` is reserved for full-bar plugins there). Keys
// missing from the entry fall back to the stock `idle` block, which the host
// shares with this plugin because it is a clone of omarchy.idle
// (`shell.idleConfig`), so an older install migrates on its first write:
//   screensaver / lock / suspend   seconds since idle began (stock keys)
//   standby                        seconds since idle began (ours)
//   hibernate                      seconds since idle began (ours)
//   lockEnabled / suspendEnabled / standbyEnabled / hibernateEnabled
//                                  booleans (defaults: true / false / false / false)
// The screensaver switch is Omarchy's own `screensaver-off` toggle
// (`omarchy toggle screensaver`), so the menu and the panel agree. "Stay
// awake" (`omarchy toggle idle`) pauses all the stages.
//
// Screensaver and lock share one IdleMonitor armed at the earliest enabled
// deadline and are staggered with timers, exactly as upstream does, because
// locking ends that cycle (the lock plugin owns the screen from then on).
// Standby, suspend and hibernate get an IdleMonitor each, so each can be the first to
// see the user go idle. Once that is known they run on timers counted from
// that moment (see the away section), because the compositor resets the
// monitors whenever this service opens or closes the screensaver or locks.
// NOTE: after editing this file run `omarchy restart shell`. The hot reload
// re-instantiates but keeps the old compiled QML.
Item {
  id: root

  // Injected by omarchy-shell (the service loader).
  property var shell: null

  readonly property string home: Quickshell.env("HOME")
  readonly property string stayAwakeStateDir: home + "/.local/state/omarchy/indicators"
  readonly property string stayAwakeStatePath: stayAwakeStateDir + "/stay-awake"
  readonly property string togglesDir: home + "/.local/state/omarchy/toggles"
  readonly property int defaultScreensaverSeconds: 150
  readonly property int defaultLockSeconds: 300
  readonly property int defaultStandbySeconds: 600
  readonly property int defaultSuspendSeconds: 1800
  readonly property int defaultHibernateSeconds: 3600
  readonly property int minTimeoutSeconds: 10
  readonly property string pluginId: "io.github.selfcrypto.power-saving"
  readonly property string shellConfigPath: home + "/.config/omarchy/shell.json"
  // shell.json as read from disk (null until loaded or when there is none).
  // The host does hand plugins `barConfig` / `idleConfig` snapshots, but in
  // Omarchy 4.0.3 it refreshes them inside its own config-change handler,
  // before the derived `barConfig` binding has caught up, so a plugin sees
  // its own write only at the next config event. Watching the file the way
  // the host itself does is what makes a panel edit take effect at once.
  property var fileConfig: null
  // Stock `idle` block: the file first, then whatever the host hands over
  // (the trusted shell on older hosts, the clone snapshot `shell.idleConfig`
  // on 4.0.3+). Read-only here: the fallback for keys the bar entry lacks.
  readonly property var idleConfig: fileConfig && IdleModel.isObject(fileConfig.idle) ? fileConfig.idle
    : (shell && shell.shellConfig && shell.shellConfig.idle ? shell.shellConfig.idle
    : (shell && shell.idleConfig ? shell.idleConfig : ({})))
  // This plugin's own settings, inline on its bar entry in the layout.
  readonly property var fileEntrySettings: IdleModel.barEntrySettings(
    fileConfig && IdleModel.isObject(fileConfig.bar) ? fileConfig.bar : (shell ? shell.barConfig : null), pluginId)
  // Writes not yet seen in the file, oldest first, each as the keys it set
  // ({ changes, before }, IdleModel.entryChanges): this service's own and the
  // host's own differences from the file (noteHostEntry, adoptHostEntry). The
  // entry in effect is the file's with these keys on top, so a second write
  // keeps the first and a key changed elsewhere meanwhile is kept too.
  // Unconfirmed writes are issued again (pendingSettleTimer, retryPendingWrite),
  // but not the ones marked `host: true`: the host has those and saves them.
  property var pendingWrites: []
  property int pendingRetries: 0
  readonly property int pendingRetryLimit: 3
  // The entry as the host last held it in memory, from the panel (noteHostEntry).
  // Null while no panel is there to hand it over. It is the base of every write.
  property var hostEntrySettings: null
  // The panels that keep it current, one token each.
  property var hostEntryPanels: []
  // This service's own updateEntryInline call is running (writeHostEntry).
  property bool hostEntryWriting: false
  readonly property var entrySettings: IdleModel.entryInEffect(fileEntrySettings, pendingWrites)
  readonly property var stageConfig: IdleModel.mergedStageConfig(entrySettings, idleConfig)
  readonly property int screensaverTimeoutSeconds: secondsFromConfig(stageConfig.screensaver, defaultScreensaverSeconds)
  readonly property int lockTimeoutSeconds: secondsFromConfig(stageConfig.lock, defaultLockSeconds)
  readonly property int standbyTimeoutSeconds: secondsFromConfig(stageConfig.standby, defaultStandbySeconds)
  readonly property int suspendTimeoutSeconds: secondsFromConfig(stageConfig.suspend, defaultSuspendSeconds)
  readonly property int hibernateTimeoutSeconds: secondsFromConfig(stageConfig.hibernate, defaultHibernateSeconds)
  readonly property bool lockEnabled: IdleModel.boolFromConfig(stageConfig.lockEnabled, true)
  readonly property bool standbyEnabled: IdleModel.boolFromConfig(stageConfig.standbyEnabled, false)
  readonly property bool suspendEnabled: IdleModel.boolFromConfig(stageConfig.suspendEnabled, false)
  readonly property bool hibernateEnabled: IdleModel.boolFromConfig(stageConfig.hibernateEnabled, false)
  // Suspend through logind's SuspendThenHibernate: suspend, then hibernate when
  // systemd decides (HibernateDelaySec=, battery level). Plain suspend where
  // logind cannot.
  readonly property bool suspendThenHibernate: IdleModel.boolFromConfig(stageConfig.suspendThenHibernate, false)
  // logind's CanHibernate and CanSuspendThenHibernate answers: hibernation set
  // up (swap, resume=) and allowed.
  property bool canHibernate: false
  property bool canSuspendThenHibernate: false
  // systemd's sleep settings, read with the probe: HibernateDelaySec= (""
  // when unset), HibernateOnACPower=, and whether there is a battery.
  // hibernateDelayText says when suspend-then-hibernate hibernates.
  property string hibernateDelay: ""
  property bool hibernateOnAC: true
  property bool hasBattery: false
  readonly property string hibernateDelayText: IdleModel.hibernateDelayText(hibernateDelay, hasBattery)
  readonly property string hibernateDelayHint: IdleModel.hibernateDelayHint(hibernateDelay, hasBattery, hibernateOnAC)
  // Suspend and hibernate are exclusive (IdleModel.EXCLUSIVE). Both on in
  // shell.json by hand: hibernate wins and suspend counts as off.
  readonly property bool suspendOverridden: suspendEnabled && hibernateEnabled && canHibernate
  readonly property bool screensaverEnabled: screensaverToggleLoaded && !screensaverOff
  readonly property int firstIdleTimeoutSeconds: IdleModel.firstTimeout(screensaverEnabled, screensaverTimeoutSeconds, lockEnabled, lockTimeoutSeconds)
  readonly property int screensaverDelaySeconds: Math.max(0, screensaverTimeoutSeconds - firstIdleTimeoutSeconds)
  readonly property int lockDelaySeconds: Math.max(0, lockTimeoutSeconds - firstIdleTimeoutSeconds)
  // Only a host that hands this service the real registry (before Omarchy
  // 4.0.3) can answer this; from 4.0.3 the scoped shell carries no registry and
  // the host itself keeps omarchy.idle off while its clone is enabled, so this
  // stays false there. Re-evaluated on every registry change (registryRevision
  // is the tick).
  readonly property bool stockIdleEnabled: {
    if (!shell || !shell.pluginRegistry) return false
    var revision = shell.pluginRegistry.registryRevision
    return shell.pluginRegistry.isEnabled("omarchy.idle") === true
  }
  readonly property bool idleEnabled: stayAwakeStateLoaded && !stayAwake && !stockIdleEnabled
  readonly property bool cycleEnabled: idleEnabled && (screensaverEnabled || lockEnabled)
  readonly property bool standbyArmed: idleEnabled && standbyEnabled
  readonly property bool suspendArmed: idleEnabled && suspendEnabled && !suspendOverridden
  readonly property bool hibernateArmed: idleEnabled && hibernateEnabled && canHibernate
  readonly property string screensaverClass: "org.omarchy.screensaver"
  property var cycleMonitor: null
  property var standbyMonitor: null
  property var suspendMonitor: null
  property var hibernateMonitor: null
  property var watchMonitor: null
  readonly property bool cycleIdle: cycleMonitor ? cycleMonitor.isIdle : false
  readonly property bool standbyIdle: standbyMonitor ? standbyMonitor.isIdle : false
  readonly property bool suspendIdle: suspendMonitor ? suspendMonitor.isIdle : false
  readonly property bool hibernateIdle: hibernateMonitor ? hibernateMonitor.isIdle : false
  readonly property bool watchIdle: watchMonitor ? watchMonitor.isIdle : false
  // The cycle monitor was re-armed during this absence (a switch or time
  // changed) and has not gone idle since: a new monitor is active until its
  // whole timeout has run, with or without the user.
  property bool cycleRearmedAway: false
  // Input since the user went away, own actions included. The cycle monitor
  // stays active after any input; the watch monitor, in its place after a
  // re-arm, only shows input right now.
  readonly property bool userActive: cycleRearmedAway ? watchMonitor !== null && !watchIdle : !cycleIdle

  property bool stayAwake: false
  property bool stayAwakeStateLoaded: false
  property bool hasPendingStayAwakePersist: false
  property bool pendingStayAwakePersist: false
  property bool screensaverOff: false
  property bool screensaverToggleLoaded: false
  // The value to write once screensaverToggleWriter ends, null for none.
  property var pendingScreensaverOff: null
  // For each flag file, what tells an old probe from a current one (probeFlag):
  // `revision` moves with every request, every end of a write and every direct
  // read, `probed` is the revision the running probe started at, `again` asks
  // for another probe after it.
  readonly property var screensaverFlag: ({ revision: 0, probed: 0, again: false })
  readonly property var stayAwakeFlag: ({ revision: 0, probed: 0, again: false })
  property bool idledThisCycle: false
  // Started, not confirmed: a launch that did not take is tried again by
  // screensaverRetryTimer (handleScreensaverLaunchExit).
  property bool screensaverStartedThisCycle: false
  property int screensaverRetries: 0
  // "Away": the stretch from the moment the user went idle (awaySince, epoch
  // ms, 0 when they are here) until they touch something again. See the away
  // section below.
  property double awaySince: 0
  readonly property bool away: awaySince > 0
  property bool cycleDoneThisAway: false
  // Lock attempts that ended without a confirmed lock during this absence;
  // the next one waits lockRetrySeconds[lockRetries] (lockRetryTimer).
  property int lockRetries: 0
  readonly property var lockRetrySeconds: [5, 15, 30]
  property bool lockConfirmedThisAway: false
  // The cycle ended with a lock that was never confirmed, and its switch or
  // time changed since: lockTimer takes it up again at its time.
  property bool lockRestarted: false
  // The attempt a stage has open, by stage ("screensaver", "lock", "standby"):
  // the absence it belongs to and both clocks at its start (beginAttempt). A
  // helper's exit and a retry timer count only while it is there and valid
  // (attemptOpen); cancelRetries takes it away.
  // "sleep" stands for suspend and hibernate and keeps its own state in
  // sleepCallAt and sleepRetryStage, so only its timer goes through here.
  readonly property var retryStages: ["screensaver", "lock", "standby", "sleep"]
  property var attempts: ({})
  // A stage "fired" this absence was started, not confirmed: an unconfirmed
  // one is tried again by its own retry timer (handleStandbyUnconfirmed,
  // handleSleepExit), the flag only keeps scheduleAwayStages from starting it.
  property bool standbyFiredThisAway: false
  property bool suspendFiredThisAway: false
  property bool hibernateFiredThisAway: false
  // Seconds before each new try of a refused suspend or hibernate. Longer than
  // the other stages: what blocks a sleep (an update, a backup) takes minutes,
  // and every try lights the monitors.
  readonly property var sleepRetrySeconds: [60, 300, 900]
  property int sleepRetries: 0
  property string sleepRetryStage: ""
  // When the last sleep helper started (epoch ms, 0 when none matters any
  // more), sleepClock at that moment (sleptSinceCall), and the absence it was
  // started in (awaySince, 0 for none).
  property double sleepCallAt: 0
  property double sleepCallElapsed: 0
  property double sleepCallAway: 0
  // The machine slept and the user came back while the sleep helper still
  // runs: it no longer explains input (ownActionRunning).
  property bool sleepHelperOutlived: false
  // A stage came due while an own action held activity off; ownActionTimer
  // schedules it again once that check has run (scheduleAwayStage).
  property bool overdueDeferred: false
  // Seconds before each new try of a standby or screensaver that did not
  // take, and how many tries were used.
  readonly property var stageRetrySeconds: [5, 15, 30]
  property int standbyRetries: 0
  // The monitors were seen off after the last request (displaysStepDone).
  property bool standbyActive: false
  // DPMS requests run one step at a time (requestDisplays): the state last
  // asked for ("off" or "on"), the step in flight ("cleanup", "off", "on" or
  // ""), and whether a request came in while it ran.
  property string displaysWanted: ""
  property string displaysStep: ""
  property bool displaysRequestQueued: false
  // Seconds a helper started by runProcess may run, by its label. At the
  // limit the helper's whole process group ends (TERM, KILL 2 s later, see
  // helperSupervisor), the exit is logged as process-timeout, and an own action
  // stops holding off activity. Each limit is several times what the command
  // takes; the screensaver launch waits up to 5 s per monitor for its window.
  // 0 runs a helper without a limit. A helper meant to stay up must also
  // leave ownActionRunning, or activity is ignored for as long as it runs, and
  // bound its own steps:
  // the native screensaver's launcher is the one such helper, exempted in
  // helperLimit and ownActionRunning.
  property var helperSeconds: ({
    "screensaver": 30, "screensaver-stop": 10, "standby-cleanup": 10, "standby-off": 10, "standby-on": 10,
    "lock": 20, "wake": 30, "notify": 20, "disable-stock-idle": 20, "suspend": 120, "hibernate": 120
  })
  readonly property int defaultHelperSeconds: 30
  // runProcess's wrapper: `sh -c helperSupervisor sh <limit> <command>`.
  // `timeout` leads its own process group, so its pid is the group id; it
  // returns as soon as the shell it runs dies, and a descendant that ignores
  // TERM would outlive it. So after a timeout (124, or 137 from its KILL) the
  // group gets up to 2 s more and then KILL, and the helper counts as running
  // until then. The id cannot be reused while a member of the group lives,
  // and KILL is only sent right after `kill -0` found one. POSIX sh only:
  // the group id goes to kill without "--", which dash refuses.
  readonly property string helperSupervisor: "timeout -k 2 \"$1\" bash -lc \"$2\" & p=$!; wait \"$p\"; rc=$?; "
    + "if [ \"$rc\" -eq 124 ] || [ \"$rc\" -eq 137 ]; then i=0; "
    + "while kill -0 \"-$p\" 2>/dev/null; do "
    + "if [ \"$i\" -ge 20 ]; then kill -KILL \"-$p\" 2>/dev/null; break; fi; "
    + "sleep 0.1; i=$((i + 1)); done; fi; exit \"$rc\""
  property bool autoDisabledStockIdle: false
  property string lastEvent: "starting"
  property string lastEventAt: ""
  property string lastStandbyAt: ""
  property string lastSuspendAt: ""
  // Set when turning a stage on moved its timeout to keep the group order;
  // the panel shows it for a few seconds.
  property string orderNote: ""
  property var screensaverWindows: ({})
  property int screensaverWindowCount: 0
  // Which screensaver this Omarchy has, found by capability, never by
  // version: Omarchy 4.6 ships a native Wayland screensaver at this path
  // (one layer surface per monitor, run by omarchy-launch-screensaver until
  // dismissed); 4.5 opens terminal windows of class screensaverClass.
  // screensaverModeProbe tests the file at start and again each time the
  // user goes away; until it answers, and wherever the file is missing or
  // not executable, the terminal path is used.
  property string nativeScreensaverPath: "/usr/lib/omarchy-screensaver/omarchy-screensaver"
  readonly property var nativeScreensaverCheck: ["sh", "-c", "test -x \"$1\"", "sh", nativeScreensaverPath]
  property bool nativeScreensaver: false
  property bool screensaverModeLoaded: false
  // Native mode: the screensaver is up while its launcher runs (the launcher
  // execs the binary, which runs until dismissed). Its exit is the user
  // dismissing it, unless the service or the lock stopped it, which sets
  // screensaverStopExpected first.
  readonly property bool nativeScreensaverUp: nativeScreensaver && screensaverProcess.running
  property bool screensaverStopExpected: false
  // The launch in flight was asked for from the panel or IPC, not by the cycle.
  property bool screensaverByHand: false

  // Stage timeouts: above IdleModel.MAX_TIMEOUT_SECONDS (24 h) they read as 24 h.
  function secondsFromConfig(value, fallback) {
    return IdleModel.timeoutFromConfig(value, fallback)
  }

  function nowIso() {
    return new Date().toISOString()
  }

  function logEvent(event, details) {
    var suffix = details === undefined || details === null || details === "" ? "" : ": " + String(details)
    root.lastEventAt = nowIso()
    root.lastEvent = event + suffix
    console.log("omarchy idle " + root.lastEventAt + " " + root.lastEvent)
  }

  function refreshScreensaverMode() {
    if (!screensaverModeProbe.running) screensaverModeProbe.running = true
  }

  // The probe's answer. A screensaver of the other kind still running keeps
  // the mode it was started in; the next probe applies the change.
  function applyScreensaverMode(native) {
    var mode = native ? "native" : "terminal"
    var changed = !root.screensaverModeLoaded || root.nativeScreensaver !== !!native
    if (changed && root.screensaverModeLoaded && (screensaverProcess.running || root.screensaverWindowCount > 0)) {
      logEvent("screensaver-mode-deferred", mode + " (a screensaver is up)")
      return
    }
    root.nativeScreensaver = !!native
    root.screensaverModeLoaded = true
    if (changed) logEvent("screensaver-mode", mode)
  }

  function helperLimit(label) {
    // The native launcher runs until the screensaver is dismissed.
    if (label === "screensaver" && root.nativeScreensaver) return 0
    var seconds = root.helperSeconds[label]
    return seconds === undefined ? root.defaultHelperSeconds : seconds
  }

  // Every helper runs under its limit from helperSeconds.
  function runProcess(process, label, command) {
    if (process.running) {
      logEvent("process-skip", label + " already running")
      return false
    }
    var limit = helperLimit(label)
    logEvent("process-start", label + " " + command)
    process.command = limit > 0 ? ["sh", "-c", root.helperSupervisor, "sh", String(limit), command] : ["bash", "-lc", command]
    process.running = true
    return true
  }

  // 124 and 137 are `timeout` ending a helper at its limit.
  function processExited(label, exitCode, exitStatus) {
    var limit = helperLimit(label)
    if (limit > 0 && (exitCode === 124 || exitCode === 137))
      logEvent("process-timeout", label + " killed after " + limit + " s (exitCode=" + exitCode + ")")
    else logEvent("process-exit", label + " exitCode=" + exitCode + " status=" + exitStatus)
  }

  // ------------------------------------------------------ attempts/retries

  // Every stage retries an attempt that did not take from its own timer. The
  // rules are the same for all: a retry belongs to the absence of its attempt,
  // never follows a sleep, and waits while an own action hides input.

  function beginAttempt(stage) {
    root.attempts[stage] = { away: root.awaySince, at: Date.now(), elapsed: sleepClock.elapsedMs() }
  }

  // Whether a failed helper or a due retry of `stage` still matters.
  function attemptOpen(stage) {
    var attempt = root.attempts[stage]
    if (!attempt || !root.away || attempt.away !== root.awaySince) return false
    if (!sleptSince(attempt.at, attempt.elapsed)) return true
    // By the menu or the lid: the session was locked and the user is likely back.
    logEvent(stage + "-retry-dropped", "slept since the attempt")
    cancelRetries([stage])
    return false
  }

  // Every transition that ends retries goes through here (a stage that starts
  // only stops its own timer). An attempt whose helper still runs is forgotten
  // too, so its exit schedules nothing.
  function cancelRetries(stages) {
    for (var i = 0; i < stages.length; i++) {
      retryTimer(stages[i]).stop()
      delete root.attempts[stages[i]]
    }
    // A launch by hand still in flight is not made again in the other mode.
    if (stages.indexOf("screensaver") >= 0) root.screensaverByHand = false
    if (stages.indexOf("lock") >= 0) root.lockRestarted = false
  }

  function retryTimer(stage) {
    if (stage === "screensaver") return screensaverRetryTimer
    if (stage === "lock") return lockRetryTimer
    if (stage === "standby") return standbyRetryTimer
    return sleepRetryTimer
  }

  // Input during an own action is only looked at after its grace, so until
  // then the user may be back: the retry waits 2 s more.
  function retryHeldOff(stage) {
    if (!root.ownActionRecent) return false
    retryTimer(stage).interval = 2000
    retryTimer(stage).restart()
    return true
  }

  function retryLock() {
    if (!root.cycleEnabled || !root.lockEnabled || !attemptOpen("lock") || retryHeldOff("lock")) return
    lockSystem("lock-retry")
  }

  function retryStandby() {
    if (!root.standbyArmed || !attemptOpen("standby") || retryHeldOff("standby")) return
    beginAttempt("standby")
    standbyDisplays("standby-retry")
  }

  // A stage's switch changed. Off, its attempt ends and it counts as not
  // started, so on again it starts over at its time, counted from awaySince.
  function stageSwitched(stage) {
    var on = stage === "screensaver" ? root.screensaverEnabled : stage === "lock" ? root.lockEnabled : root[stage + "Armed"]
    // The lock is also restarted by going on: its cycle runs once per absence.
    if (!on || stage === "lock") restartStage(stage)
  }

  // A stage's time changed. An attempt that was not confirmed and is not due
  // any more by the new time ends too, and the stage starts over at that time.
  // Still due, its retries go on.
  function stageRetimed(stage) {
    if (!root.away || root.awaySince + stageTimeout(stage) * 1000 <= Date.now()) return
    if (stage === "standby" && (root.standbyActive || !root.attempts.standby)) return
    restartStage(stage)
  }

  // Forgets the stage's attempt, a helper in flight included, and its used
  // retries. syncMonitors, which follows every call, schedules it again if it
  // is on.
  function restartStage(stage) {
    if (stage === "suspend" || stage === "hibernate") {
      root[stage + "FiredThisAway"] = false
      if (root.sleepRetryStage !== stage || !sleepRetryTimer.running) return
      cancelRetries(["sleep"])
      root.sleepCallAt = 0
      return
    }
    var open = root.attempts[stage] !== undefined
    cancelRetries([stage])
    if (stage === "screensaver") {
      root.screensaverRetries = 0
      // One that is up (its attempt ended with the confirmation) stays known as started.
      if (open) root.screensaverStartedThisCycle = false
    } else if (stage === "standby") {
      root.standbyFiredThisAway = false
    } else {
      // Under a sleep call handleSleepExit takes the lock up.
      root.lockRetries = 0
      root.lockRestarted = root.lockEnabled && root.away && root.cycleDoneThisAway && !root.lockConfirmedThisAway && !root.sleepRunning
    }
  }

  // ------------------------------------------------------ screensaver/lock

  // Never onto dark monitors. A DisplayPort monitor in DPMS off can drop its
  // link and be reported unplugged: Hyprland then removes it, so a screensaver
  // started meanwhile opens into a one-monitor layout, and when the monitor
  // returns on input the window is carried back with a stale input box,
  // painted over the whole monitor, clicks falling through to the desktop.
  // Nothing is lost by skipping it: the input that wakes the monitors ends
  // the cycle anyway, and the lock stage keeps its own timer. The state is
  // read from sysfs at launch time (the one honest read, see standby below):
  // standbyActive only remembers this service's last standby, and Hyprland
  // wakes the monitors on input without telling anyone.
  // A connector without a readable dpms attribute counts as on, and so does
  // a system that exposes no connected connector at all: when the state
  // cannot be read the screensaver launches as it always did.
  readonly property string displaysOnCheck: "on=0 seen=0; for c in /sys/class/drm/card*-*; do [[ -r $c/status && $(<$c/status) == connected ]] || continue; seen=1; [[ -r $c/dpms && $(<$c/dpms) != On ]] || on=1; done; ((seen && !on)) && exit 3"
  readonly property int screensaverSkippedExitCode: 3

  // The launch helpers. Exit 0 is a screensaver on screen (native: that was on
  // screen, since its launcher runs until it is dismissed) or a session that
  // is locked and needs none, 3 dark monitors, 4 a launcher that failed or put
  // nothing on screen, 5 a screensaver of the other kind than
  // nativeScreensaver says (Omarchy updated under a running shell).
  // The native binary's path and its layer namespace are written so that no
  // helper contains them: pkill -f stops a screensaver by the path, and the
  // binary declines to start while any command line contains the namespace.
  readonly property int screensaverModeExitCode: 5
  readonly property string nativeInstalledCheck: "(cd '" + nativeScreensaverPath.replace(/\/[^\/]*$/, "") + "' 2>/dev/null && [[ -x "
    + nativeScreensaverPath.replace(/^.*\//, "") + " ]])"
  readonly property string terminalScreensaverCommand: root.displaysOnCheck + "; " + root.nativeInstalledCheck + " && exit 5; "
    + root.lockedCheck + " && exit 0; omarchy-launch-screensaver || exit 4; "
    + "hyprctl clients -j | grep -q '\"[o]rg.omarchy.screensaver\"' || exit 4"
  readonly property string terminalScreensaverForceCommand: root.displaysOnCheck + "; " + root.nativeInstalledCheck
    + " && exit 5; omarchy-launch-screensaver force"
  // The native helper has no time limit, so it bounds its own steps. It reads
  // Hyprland's layers until the screensaver is there, then only waits for
  // the launcher. One not on screen after 15 s is ended; while hyprctl does
  // not answer nothing is ended. A launcher that exits 0 without having shown
  // anything declined: right when the session is locked or another
  // screensaver is up, a failure otherwise.
  readonly property string nativeLayersCheck: "layers() { local l; l=$(timeout 2 hyprctl layers -j 2>/dev/null) || return 2; "
    + "[[ $l == *{* ]] || return 2; [[ $l == *\\\"[o]rg.omarchy.screensaver\\\"* ]]; }"
  readonly property string nativeLockedCheck: "[[ $(timeout 5 omarchy-shell lock isLocked 2>/dev/null) == \"true\" ]]"
  readonly property string nativeLaunchWait: "p=$!; " + root.nativeLayersCheck + "; s=1; end=$((SECONDS + 15)); "
    + "while kill -0 $p 2>/dev/null; do layers; s=$?; ((s == 0)) && break; "
    + "if ((SECONDS >= end)); then ((s == 2)) && break; " + root.nativeScreensaverStopCommand + "; kill -KILL $p 2>/dev/null; exit 4; fi; "
    + "sleep 0.25; done; wait $p || exit 4; ((s == 1)) || exit 0; "
    + root.nativeLockedCheck + " && exit 0; layers; (($? == 1)) && exit 4; exit 0"
  readonly property string nativeScreensaverCommand: root.displaysOnCheck + "; " + root.nativeInstalledCheck + " || exit 5; "
    + root.nativeLockedCheck + " && exit 0; omarchy-launch-screensaver & " + root.nativeLaunchWait
  readonly property string nativeScreensaverForceCommand: root.displaysOnCheck + "; " + root.nativeInstalledCheck
    + " || exit 5; omarchy-launch-screensaver force & " + root.nativeLaunchWait

  function launchScreensaver() {
    screensaverRetryTimer.stop()
    beginAttempt("screensaver")
    if (!screensaverProcess.running) root.screensaverStopExpected = false
    root.screensaverStartedThisCycle = true
    screensaverLaunchGraceTimer.restart()
    markOwnAction()
    // Native: one already up, started by hand, keeps running and is adopted.
    if (!screensaverProcess.running) root.screensaverByHand = false
    runProcess(screensaverProcess, "screensaver", root.nativeScreensaver ? root.nativeScreensaverCommand : root.terminalScreensaverCommand)
  }

  // The screensaver on request (panel, IPC), outside any idle cycle: "force"
  // starts it with the stage switched off too. An idle cycle that begins
  // while it is still up adopts it: omarchy-launch-screensaver exits early
  // when one is running, and its windows are already tracked.
  function startScreensaver(reason) {
    logEvent("screensaver-now", reason || "requested")
    if (!screensaverProcess.running) root.screensaverStopExpected = false
    if (!screensaverProcess.running) root.screensaverByHand = true
    markOwnAction()
    runProcess(screensaverProcess, "screensaver", root.nativeScreensaver ? root.nativeScreensaverForceCommand : root.terminalScreensaverForceCommand)
  }

  // The launch helper exited. Skipped on dark monitors is final. A failure or
  // timeout without a window is tried again after stageRetrySeconds while the
  // cycle runs and the stage stays on; one started by hand is not.
  function handleScreensaverLaunchExit(exitCode) {
    if (exitCode === root.screensaverSkippedExitCode) {
      logEvent("screensaver-skip", "displays off")
      screensaverLaunchGraceTimer.stop()
      root.screensaverStartedThisCycle = false
      root.screensaverStopExpected = false
      return
    }
    if (exitCode === root.screensaverModeExitCode) {
      relaunchInOtherMode()
      return
    }
    if (root.nativeScreensaver && handleNativeScreensaverExit(exitCode)) return
    if (!root.idledThisCycle || !root.screensaverStartedThisCycle) return
    if (exitCode === 0 || root.screensaverWindowCount > 0) {
      root.screensaverRetries = 0
      cancelRetries(["screensaver"])
      return
    }
    logEvent("screensaver-unconfirmed", "exitCode=" + exitCode)
    if (!root.cycleEnabled || !root.screensaverEnabled || !attemptOpen("screensaver")) {
      root.screensaverStartedThisCycle = false
      return
    }
    if (root.screensaverRetries >= root.stageRetrySeconds.length) {
      logEvent("screensaver-failed", "not started after " + (root.screensaverRetries + 1) + " attempts")
      root.screensaverStartedThisCycle = false
      return
    }
    screensaverRetryTimer.interval = root.stageRetrySeconds[root.screensaverRetries] * 1000
    root.screensaverRetries++
    logEvent("screensaver-retry-scheduled", root.screensaverRetries + " in " + (screensaverRetryTimer.interval / 1000) + " s")
    screensaverRetryTimer.restart()
  }

  // Nothing was launched: the installed screensaver is of the other kind. The
  // launch is made again in that mode, without using up a retry.
  function relaunchInOtherMode() {
    var before = root.nativeScreensaver
    applyScreensaverMode(!before)
    if (root.nativeScreensaver === before || root.screensaverStopExpected) return
    if (root.screensaverByHand) startScreensaver("mode changed")
    else if (root.idledThisCycle && root.screensaverStartedThisCycle && root.cycleEnabled && root.screensaverEnabled && !root.userActive)
      launchScreensaver()
  }

  // The native screensaver's launcher exited; true when that settles it. Stopped
  // by this service or the lock: no meaning. With the user away and active
  // again (userActive) it was dismissed: the user is back,
  // even inside the launch's own-action grace, where that input was ignored.
  // As stock Omarchy 4.6 does (5c3303b84). Exit 0 with the user still idle is
  // a launcher that declined (one already running, session locked) or a
  // screensaver whose monitors went away. Any other code is a failure, left to
  // the caller.
  function handleNativeScreensaverExit(exitCode) {
    if (root.screensaverStopExpected) {
      root.screensaverStopExpected = false
      logEvent("screensaver-closed", "stopped by the service")
      return true
    }
    if (root.away && root.userActive) {
      root.screensaverStartedThisCycle = false
      userReturned("screensaver-dismissed")
      return true
    }
    if (exitCode !== 0) return false
    logEvent("screensaver-closed", root.away ? "user still idle" : "user here")
    cancelRetries(["screensaver"])
    return true
  }

  // Not over a screensaver that is up, nor on a user who is active.
  function retryScreensaver() {
    if (!root.cycleEnabled || !root.screensaverEnabled || !root.idledThisCycle || !attemptOpen("screensaver")) return
    if (root.screensaverWindowCount > 0 || root.nativeScreensaverUp) return
    if (root.userActive) {
      logEvent("screensaver-retry-skip", "activity since the launch")
      return
    }
    launchScreensaver()
  }

  // Ends the screensaver/lock cycle without treating it as activity: no
  // omarchy-system-wake, and a screensaver window closing afterwards is
  // ignored because idledThisCycle is already false. Retries of an earlier
  // lock end with it: lockSystem opens a new attempt after this, and a sleep
  // locks by itself.
  function endIdleCycle() {
    // Lock and sleep run omarchy-system-lock, which stops the native screensaver.
    if (root.nativeScreensaverUp) root.screensaverStopExpected = true
    cancelRetries(["screensaver", "lock"])
    screensaverTimer.stop()
    lockTimer.stop()
    screensaverLaunchGraceTimer.stop()
    root.idledThisCycle = false
    root.screensaverStartedThisCycle = false
    resetScreensaverWindows()
  }

  // omarchy-system-lock exits 0 whether the lock plugin locked or refused
  // ("failed", "missing-pam"), so the helper asks the lock plugin until it
  // answers locked, for up to 5 s, and exits 4 if it never does. A retry
  // first asks whether the session got locked meanwhile.
  readonly property string lockedCheck: "[[ $(omarchy-shell lock isLocked 2>/dev/null) == \"true\" ]]"
  readonly property string lockCommand: "omarchy-system-lock; for i in $(seq 20); do "
    + root.lockedCheck + " && exit 0; sleep 0.25; done; exit 4"

  // cycleDoneThisAway keeps the cycle from starting again while the lock is
  // on its way; handleLockExit retries it when it is not confirmed.
  function lockSystem(reason) {
    logEvent("lock-system", reason || "requested")
    endIdleCycle()
    root.cycleDoneThisAway = root.away
    if (root.away) beginAttempt("lock")
    markOwnAction()
    runProcess(lockProcess, "lock", reason === "lock-retry"
      ? root.lockedCheck + " && exit 0; " + root.lockCommand : root.lockCommand)
  }

  // The lock helper exited. Only exit 0 is a confirmed lock. A refusal, an
  // unconfirmed lock or a timeout during an absence is tried again after
  // lockRetrySeconds, while the user stays away and the lock stage stays on.
  // One from before a sleep call or from an earlier absence is not
  // (attemptOpen). After the last try the user gets a notification.
  function handleLockExit(exitCode) {
    if (exitCode === 0) {
      logEvent("lock-confirmed")
      root.lockRetries = 0
      root.lockConfirmedThisAway = root.lockRestarted || attemptOpen("lock")
      cancelRetries(["lock"])
      return
    }
    logEvent("lock-unconfirmed", "exitCode=" + exitCode)
    if (!root.cycleEnabled || !root.lockEnabled || !attemptOpen("lock")) return
    if (root.lockRetries >= root.lockRetrySeconds.length) {
      logEvent("lock-failed", "not locked after " + (root.lockRetries + 1) + " attempts")
      runProcess(notifyProcess, "notify",
        "omarchy-notification-send -g 󰒲 'Power Saving could not lock the screen' 'The lock screen did not confirm the lock while you were away'")
      return
    }
    scheduleLockRetry()
  }

  function scheduleLockRetry() {
    lockRetryTimer.interval = root.lockRetrySeconds[root.lockRetries] * 1000
    root.lockRetries++
    logEvent("lock-retry-scheduled", root.lockRetries + " in " + (lockRetryTimer.interval / 1000) + " s")
    lockRetryTimer.restart()
  }

  // Only marks the cycle as running; scheduleCycleStages times its stages.
  function beginIdleCycle() {
    logEvent("idle-cycle-start", "screensaver=" + (root.screensaverEnabled ? root.screensaverTimeoutSeconds : "off")
      + " lock=" + (root.lockEnabled ? root.lockTimeoutSeconds : "off"))
    root.idledThisCycle = true
    root.screensaverStartedThisCycle = false
    root.screensaverRetries = 0
    // The tracked windows are kept: a screensaver started by hand may be up.
  }

  // The cycle monitor went idle, so the first stage is due now.
  function startIdleCycle() {
    if (root.idledThisCycle) {
      logEvent("idle-cycle-already-running")
      return
    }

    beginIdleCycle()
    if (root.screensaverEnabled && root.screensaverDelaySeconds === 0) launchScreensaver()
    if (root.lockEnabled && root.lockDelaySeconds === 0) {
      lockSystem("lock-timeout-immediate")
      return
    }
    scheduleCycleStages()
  }

  // The running cycle's screensaver and lock, counted from awaySince like the
  // away stages. Called at the start and again whenever a switch or time of
  // either changes during the cycle, so turning lock on keeps the deadline it
  // would have had. One already past fires on the next tick. Without a cycle
  // (the user is here, the normal case for a panel change) it does nothing.
  // The lock also has a time without a cycle: lockRestarted.
  function scheduleCycleStages() {
    if (root.idledThisCycle)
      scheduleAwayStage(screensaverTimer, root.screensaverEnabled && !root.screensaverStartedThisCycle, root.screensaverTimeoutSeconds)
    if (root.idledThisCycle || root.lockRestarted) scheduleAwayStage(lockTimer, root.lockEnabled, root.lockTimeoutSeconds)
  }

  function cancelIdleCycle(reason) {
    logEvent("idle-cycle-cancel", reason || "requested")
    cancelRetries(["screensaver", "lock"])
    screensaverTimer.stop()
    lockTimer.stop()
    screensaverLaunchGraceTimer.stop()

    if (root.idledThisCycle) runProcess(wakeProcess, "wake", "omarchy-system-wake")

    root.idledThisCycle = false
    root.screensaverStartedThisCycle = false
    // A screensaver still on screen stays tracked, so the watch monitor ends
    // it on the next input. Stay awake switching on cancels the cycle without
    // closing it; forgetting its windows here left one up that only a key
    // press could close, and the next cycle's launch found it running and
    // added nothing.
  }

  function resetScreensaverWindows() {
    root.screensaverWindows = ({})
    root.screensaverWindowCount = 0
    syncWatchMonitor()
  }

  function setScreensaverWindow(address, visible) {
    var next = IdleModel.screensaverWindowsAfter(root.screensaverWindows, address, visible)
    root.screensaverWindows = next.windows
    root.screensaverWindowCount = next.count
    syncWatchMonitor()
  }

  function handleScreensaverWindowOpened(address) {
    markOwnAction()
    setScreensaverWindow(address, true)
    screensaverLaunchGraceTimer.stop()
  }

  function handleScreensaverWindowClosed(address) {
    setScreensaverWindow(address, false)
    if (root.screensaverWindowCount > 0) return

    // Windows this service closes itself are forgotten before they close, so
    // a tracked window closing is the user's doing (a key press).
    if (root.away) root.userReturned("screensaver-dismissed")
  }

  function eventParts(event, count) {
    return IdleModel.eventParts(event, count)
  }

  // A screensaver already open when the service starts (the shell restarted
  // under it) sent its openwindow before anyone listened. Untracked, input
  // never closed it and the next cycle's launch found it running and added
  // nothing. So the open windows are read once at start and adopted.
  function adoptScreensaverWindows(text) {
    var clients = []
    try {
      clients = JSON.parse(String(text || "[]"))
    } catch (error) {
      return
    }
    if (!Array.isArray(clients)) return
    for (var i = 0; i < clients.length; i++) {
      var client = clients[i]
      if (!client || String(client["class"] || "") !== root.screensaverClass) continue
      // Events name windows without the 0x that hyprctl prints.
      var address = String(client.address || "").replace(/^0x/, "")
      if (!address || root.screensaverWindows[address]) continue
      logEvent("screensaver-adopted", address)
      setScreensaverWindow(address, true)
    }
  }

  function handleHyprlandEvent(event) {
    var name = String(event && event.name ? event.name : "")
    if (name === "openwindow") {
      var open = eventParts(event, 4)
      if (String(open[2] || "") === root.screensaverClass) root.handleScreensaverWindowOpened(open[0])
    } else if (name === "closewindow") {
      var close = eventParts(event, 1)
      var address = String(close[0] || "")
      if (root.screensaverWindows[address]) root.handleScreensaverWindowClosed(address)
    }
  }

  // ------------------------------------------------------------------ away

  // The compositor resets every idle notification on input, and several
  // things this service does count as input there: the screensaver opening
  // (focus hops between monitors), the screensaver closing, the lock screen
  // coming up. Left alone, each stage would push the later ones back by a
  // full timeout, and standby would even wake the monitors again a moment
  // after switching them off, because closing the screensaver looked like the
  // user coming back.
  //
  // So the idle monitors only say when the user went away. From then on the
  // stages run on timers counted from that moment (awaySince), and what the
  // monitors report next is weighed: activity while an own action is under
  // way, or just after it, is that action and is ignored.
  //
  // The user coming back is seen by a watch monitor with a 0.1 s timeout, which
  // ignores idle inhibitors: after any activity, real or not, it goes idle
  // again a moment later and so reports the next input, while the stage
  // monitors would stay silent until their long timeouts ran out again. It
  // is armed while the user is away and while a screensaver is up, which is
  // also what lets a mouse move end the screensaver: omarchy-screensaver
  // itself only exits on a key press or on losing focus.
  readonly property real watchIdleSeconds: 0.1
  readonly property bool sleepRunning: suspendProcess.running || hibernateProcess.running
  // The native screensaver's launcher is not one: it runs until dismissed,
  // and only its launch holds activity off (markOwnAction's grace).
  readonly property bool ownActionRunning: (screensaverProcess.running && !nativeScreensaver)
    || screensaverStopProcess.running || standbyOffProcess.running || lockProcess.running
    || (sleepRunning && !sleepHelperOutlived)
  readonly property bool ownActionRecent: ownActionRunning || ownActionTimer.running

  function markOwnAction() {
    ownActionTimer.restart()
  }

  onOwnActionRunningChanged: markOwnAction()

  function syncWatchMonitor() {
    root.watchMonitor = armMonitor(root.watchMonitor, root.away || root.screensaverWindowCount > 0 || root.nativeScreensaverUp,
      root.watchIdleSeconds, "watch")
  }

  // Nothing of one absence reaches the next.
  function resetStageAttempts() {
    cancelRetries(root.retryStages)
    root.lockRetries = 0
    root.lockConfirmedThisAway = false
    root.standbyRetries = 0
    root.sleepRetries = 0
    root.standbyFiredThisAway = false
    root.suspendFiredThisAway = false
    root.hibernateFiredThisAway = false
  }

  function enterAway(since) {
    root.awaySince = since
    root.cycleDoneThisAway = false
    resetStageAttempts()
    logEvent("away", "idle since " + new Date(since).toISOString())
    syncWatchMonitor()
    refreshScreensaverMode()
  }

  // Ends the away state without treating it as the user coming back.
  function endAway(reason) {
    if (!root.away) return
    logEvent("away-end", reason || "requested")
    root.awaySince = 0
    root.cycleRearmedAway = false
    if (root.sleepRunning && sleptSinceCall()) root.sleepHelperOutlived = true
    root.sleepCallAt = 0
    root.cycleDoneThisAway = false
    resetStageAttempts()
    root.overdueDeferred = false
    standbyAwayTimer.stop()
    suspendAwayTimer.stop()
    hibernateAwayTimer.stop()
    syncWatchMonitor()
  }

  // A stage monitor went idle: `seconds` is its timeout, so the user has been
  // gone that long. Standby, suspend and hibernate are (re)scheduled from
  // awaySince.
  function noteIdle(seconds) {
    if (!root.away) enterAway(Date.now() - seconds * 1000)
    scheduleAwayStages()
  }

  function scheduleAwayStages() {
    scheduleAwayStage(standbyAwayTimer, root.standbyArmed && !root.standbyFiredThisAway, root.standbyTimeoutSeconds)
    scheduleAwayStage(suspendAwayTimer, root.suspendArmed && !root.suspendFiredThisAway, root.suspendTimeoutSeconds)
    scheduleAwayStage(hibernateAwayTimer, root.hibernateArmed && !root.hibernateFiredThisAway, root.hibernateTimeoutSeconds)
  }

  function scheduleAwayStage(timer, wanted, seconds) {
    if (!root.away || !wanted) {
      timer.stop()
      return
    }
    var due = root.awaySince + seconds * 1000 - Date.now()
    // Already due while an own action runs or its grace is pending: input in
    // that window is ignored, so the away state may be stale. The stage waits
    // for ownActionTimer's check, which ends the away state if the user is
    // back and otherwise schedules it again (overdueDeferred).
    if (due <= 0 && root.ownActionRecent) {
      timer.stop()
      if (!root.overdueDeferred) logEvent("stage-deferred", "due during an own action")
      root.overdueDeferred = true
      return
    }
    // A stage that is already due fires on the next tick, not from inside
    // the monitor's signal handler.
    timer.interval = Math.max(1, due)
    timer.restart()
  }

  // Stages that came due during an own action, once ownActionTimer's check
  // has run: gone with the away state if the user is back, due now if not.
  function scheduleDeferredStages() {
    if (!root.overdueDeferred || root.ownActionRecent) return
    root.overdueDeferred = false
    scheduleCycleStages()
    scheduleAwayStages()
  }

  // None fires under a sleep call: handleSleepExit schedules them again.
  function fireAwayStandby() {
    if (!root.away || !root.standbyArmed || root.standbyFiredThisAway || root.sleepRunning) return
    root.standbyFiredThisAway = true
    root.standbyRetries = 0
    beginAttempt("standby")
    standbyDisplays("standby-timeout")
  }

  function fireAwaySuspend() {
    if (!root.away || !root.suspendArmed || root.suspendFiredThisAway || root.sleepRunning) return
    root.suspendFiredThisAway = true
    root.sleepRetries = 0
    suspendSystem("suspend-timeout", true)
  }

  function fireAwayHibernate() {
    if (!root.away || !root.hibernateArmed || root.hibernateFiredThisAway || root.sleepRunning) return
    root.hibernateFiredThisAway = true
    root.sleepRetries = 0
    hibernateSystem("hibernate-timeout", true)
  }

  // Native: the kill stock Omarchy 4.6 uses (pkill on the binary's path),
  // and the launcher's shell too, in case it has not started the binary yet.
  // Also when this cycle's launch found one already up (from the menu), which
  // has no process here.
  function stopScreensaver(reason) {
    if (root.nativeScreensaver) {
      if (!screensaverProcess.running && !root.screensaverStartedThisCycle) return
      logEvent("screensaver-stop", reason + " (native)")
      root.screensaverStopExpected = screensaverProcess.running
      runProcess(screensaverStopProcess, "screensaver-stop", root.nativeScreensaverStopCommand)
      screensaverProcess.running = false
      return
    }
    if (root.screensaverWindowCount === 0) return
    logEvent("screensaver-stop", reason + " (windows=" + root.screensaverWindowCount + ")")
    resetScreensaverWindows()
    runProcess(screensaverStopProcess, "screensaver-stop", root.screensaverStopCommand)
  }

  function userReturned(reason) {
    logEvent("user-returned", reason)
    var hadScreensaver = root.screensaverWindowCount > 0 || root.nativeScreensaverUp
      || (root.nativeScreensaver && root.screensaverStartedThisCycle)
    if (hadScreensaver) stopScreensaver(reason)
    cancelIdleCycle(reason)
    endAway(reason)
    // Hyprland wakes the monitors on input by itself, but a return seen any
    // other way would leave them dark.
    wakeDisplays(reason, true)
  }

  function handleInput(reason) {
    if (root.away) userReturned(reason)
    else stopScreensaver(reason)
  }

  // A monitor reported activity: `source` is its stage.
  function handleActivity(source) {
    // After a resume the sleep helper may still be running (up to its limit):
    // input then is the user, not the lock screen coming up.
    if (root.ownActionRecent && !sleptSinceCall()) {
      logEvent("activity-ignored", source + " (own action)")
      return
    }
    if (root.away) {
      userReturned("activity")
      return
    }
    // Not away: a screensaver started by hand, or monitors switched off from
    // the panel.
    if (source === "watch") stopScreensaver("activity")
    else if (source === "standby") wakeDisplays("activity", true)
  }

  function handleIdleChanged() {
    logEvent("idle-monitor", root.cycleIdle ? "idle" : "active")
    if (!root.cycleIdle) {
      handleActivity("cycle")
      return
    }
    if (!root.cycleEnabled) return
    noteIdle(root.firstIdleTimeoutSeconds)
    // Once the lock has fired there is nothing left for the cycle to do
    // until the user is back.
    if (!root.cycleDoneThisAway) startIdleCycle()
  }

  function handleWatchIdleChanged() {
    if (!root.watchIdle) handleActivity("watch")
  }

  // --------------------------------------------------------------- standby

  // `hyprctl dispatch dpms off` is gone on Hyprland 0.56 (the argument is
  // parsed as Lua), so the dispatcher is reached through hl.dsp. The action
  // MUST be passed as `{action = "off"}`: hl.dsp.dpms("off"), and every other
  // shape tried, builds a valid dispatcher whose argument is then ignored, and
  // the dispatch *toggles*. Verified against /sys/class/drm/*/dpms, which is
  // also the only trustworthy read of the state (`hyprctl monitors` reports
  // dpmsStatus a dispatch behind). A toggle would be silently wrong here: two
  // stages racing, or a lost wake, would leave the desktop dark. With `action`
  // the dispatch is idempotent, so a redundant "on" costs nothing. That is
  // also why neither call is gated on standbyActive: Hyprland wakes the
  // monitors itself on input, and a service that still believed them off
  // would refuse the next standby. standbyActive only records the last
  // confirmed standby, for the panel and the status output.
  //
  // Monitors also come back on their own on key press or mouse move
  // (misc.key_press_enables_dpms and misc.mouse_move_enables_dpms are on in
  // Omarchy's defaults), but a wake from anywhere else would leave a black
  // desktop, so activity turns them on explicitly too. Off and on run one
  // step at a time and the latest request wins (requestDisplays): an "on"
  // dispatched while an older "off" was still in its screensaver cleanup was
  // overtaken by that off, leaving the monitors dark with standbyActive false.
  readonly property string dpmsOffCommand: "hyprctl eval 'hl.dispatch(hl.dsp.dpms({action = \"off\"}))'"
  readonly property string dpmsOnCommand: "hyprctl eval 'hl.dispatch(hl.dsp.dpms({action = \"on\"}))'"
  // True when no monitor in use is on. A connector that was never lit reads
  // On with `enabled` disabled, and one without a readable state cannot be
  // checked: neither counts.
  readonly property string displaysOffCheck: "(for c in /sys/class/drm/card*-*; do [[ -r $c/status && $(<$c/status) == connected && -r $c/enabled && $(<$c/enabled) == enabled && -r $c/dpms && $(<$c/dpms) == On ]] && exit 1; done; exit 0)"
  // The off step: the dispatch, then up to 2 s for the monitors to read off.
  // Exit 0 is a confirmed standby, 4 a dispatch refused or without effect.
  readonly property string standbyOffCommand: root.dpmsOffCommand + " || exit 4; for i in $(seq 8); do "
    + root.displaysOffCheck + " && exit 0; sleep 0.25; done; exit 4"

  // The IPC standby is what a Hyprland keybind would call, and binds fire on
  // the key press: with misc.key_press_enables_dpms on, the release that
  // follows would switch the monitors straight back on. A short deferral
  // lets the release land first. (The panel's own "o" key runs on release
  // for the same reason and needs no delay.)
  Timer {
    id: ipcStandbyTimer
    interval: 500
    repeat: false
    onTriggered: root.standbyDisplays("ipc")
  }

  // A running screensaver is closed when the monitors go dark, for the same
  // reason none is started while they are (see launchScreensaver): its windows
  // would ride the monitor that drops out and come back broken. Its windows
  // are forgotten first so the closewindow events that follow do not read as
  // the user dismissing it; the pending lock keeps its timer. The kill is
  // the one omarchy-system-lock does, a no-op when nothing is running, and it
  // runs as the step *ahead of* the DPMS off: omarchy-screensaver's
  // exit handler restores the cursor through a Hyprland config keyword, and a
  // config change has Hyprland re-apply monitor state, which switches DPMS
  // back on. So the service waits for the screensaver scripts to be gone before
  // it turns the monitors off.
  // Native screensaver: omarchy-system-lock's own stop (Omarchy 4.6): the
  // binary exits and restores the cursor on TERM; killed after 1 s, the
  // cursor is restored here. Also run ahead of the DPMS off, for the same
  // reason as the terminal one.
  readonly property string nativeScreensaverStopCommand: "s='[/]usr/lib/omarchy-screensaver/omarchy-screensaver'; if pkill -f \"$s\" 2>/dev/null; then timeout 1s pidwait -f \"$s\" 2>/dev/null || pkill -KILL -f \"$s\" 2>/dev/null || true; hyprctl eval 'hl.config({ cursor = { invisible = false } })' >/dev/null 2>&1 || hyprctl keyword cursor:invisible false >/dev/null 2>&1 || true; fi"
  readonly property string screensaverStopCommand: "pkill -x ttfx 2>/dev/null || true; timeout 1s pidwait -x ttfx 2>/dev/null || true; pkill -f '[o]rg.omarchy.screensaver' 2>/dev/null || true; timeout 2s pidwait -f '[o]marchy-screensaver$' 2>/dev/null || true"

  function standbyDisplays(reason) {
    standbyRetryTimer.stop()
    cancelRetries(["screensaver"])
    logEvent("standby", "displays off (" + (reason || "requested") + ")")
    markOwnAction()
    var tracked = root.screensaverWindowCount
    // The launcher's shell ends here, the screensaver in the cleanup step.
    if (root.nativeScreensaverUp) {
      root.screensaverStopExpected = true
      screensaverProcess.running = false
    }
    screensaverLaunchGraceTimer.stop()
    root.screensaverStartedThisCycle = false
    resetScreensaverWindows()
    logEvent("screensaver-stop", "standby (windows=" + tracked + ")")
    requestDisplays("off")
  }

  // A wake that was asked for also drops an IPC standby still waiting for its
  // key release. One from input (byInput) does not: that input can be the
  // keybind itself.
  function wakeDisplays(reason, byInput) {
    if (!byInput) ipcStandbyTimer.stop()
    root.standbyActive = false
    cancelRetries(["standby"])
    logEvent("standby", "displays on (" + (reason || "requested") + ")")
    requestDisplays("on")
  }

  // One DPMS step in flight, and on its end the state asked for last is
  // applied. Off is two steps in standbyOffProcess, the screensaver cleanup
  // and then the dispatch, so a wake during the cleanup skips the off; on is
  // one step in standbyOnProcess.
  function requestDisplays(state) {
    root.displaysWanted = state
    if (root.displaysStep !== "") {
      root.displaysRequestQueued = true
      logEvent("standby-queued", state + " after " + root.displaysStep)
      return
    }
    runDisplaysStep(state === "off" ? "cleanup" : "on")
  }

  function runDisplaysStep(step) {
    root.displaysStep = step
    var started = step === "on" ? runProcess(standbyOnProcess, "standby-on", root.dpmsOnCommand)
      : runProcess(standbyOffProcess, "standby-" + step, step === "cleanup"
        ? (root.nativeScreensaver ? root.nativeScreensaverStopCommand : root.screensaverStopCommand) : root.standbyOffCommand)
    if (!started) root.displaysStep = ""
  }

  // The step's process exited. Only exit 0 of the off step is a standby; a
  // request that came in meanwhile is applied instead of judging the old one.
  function displaysStepDone(exitCode) {
    var finished = root.displaysStep
    var queued = root.displaysRequestQueued
    root.displaysStep = ""
    root.displaysRequestQueued = false
    if (finished === "off" && !queued) {
      if (exitCode === 0) {
        root.standbyActive = true
        root.standbyRetries = 0
        root.lastStandbyAt = nowIso()
        logEvent("standby-confirmed")
      } else {
        handleStandbyUnconfirmed(exitCode)
      }
      return
    }
    if (finished === "cleanup" && root.displaysWanted === "off") runDisplaysStep("off")
    else if (finished === "cleanup" || queued) runDisplaysStep(root.displaysWanted === "off" ? "cleanup" : "on")
  }

  // The off was refused, timed out or left a monitor on. The standby stage is
  // tried again after stageRetrySeconds while the user stays away and the
  // stage stays on; a standby asked for by hand is not.
  function handleStandbyUnconfirmed(exitCode) {
    root.standbyActive = false
    logEvent("standby-unconfirmed", "exitCode=" + exitCode)
    if (!root.standbyArmed || !attemptOpen("standby")) return
    if (root.standbyRetries >= root.stageRetrySeconds.length) {
      logEvent("standby-failed", "monitors not off after " + (root.standbyRetries + 1) + " attempts")
      return
    }
    standbyRetryTimer.interval = root.stageRetrySeconds[root.standbyRetries] * 1000
    root.standbyRetries++
    logEvent("standby-retry-scheduled", root.standbyRetries + " in " + (standbyRetryTimer.interval / 1000) + " s")
    standbyRetryTimer.restart()
  }

  function handleStandbyIdleChanged() {
    logEvent("standby-monitor", root.standbyIdle ? "idle" : "active")
    if (root.standbyIdle) {
      if (root.standbyArmed) noteIdle(root.standbyTimeoutSeconds)
      return
    }
    handleActivity("standby")
  }

  // --------------------------------------------------------------- suspend

  // Suspend is asked of logind directly: the org.freedesktop.login1 Suspend
  // call, which is what Omarchy's own Suspend menu entry ends up making too.
  // Hibernate is the same path with logind's Hibernate call. With
  // suspendThenHibernate on, suspend calls SuspendThenHibernate, asked again
  // at that moment so a system where it has gone since still suspends.
  // A call from an idle stage (sleepCall's `automatic`) never asks for a
  // password: nobody is there, and polkit would put up a prompt when another
  // program holds a sleep lock. It takes both `b false` and busctl's own
  // option, whose default allows prompts whatever the argument says. logind
  // then refuses, and handleSleepExit tries again later. Asked for by hand
  // (panel, IPC) the prompt is allowed.
  readonly property string logindManager: "call org.freedesktop.login1 /org/freedesktop/login1 org.freedesktop.login1.Manager"
  readonly property string logindCall: "busctl " + root.logindManager

  function sleepCall(label, automatic) {
    var manager = automatic ? "busctl --allow-interactive-authorization=no " + root.logindManager : root.logindCall
    var argument = automatic ? " b false" : " b true"
    if (label === "hibernate") return manager + " Hibernate" + argument
    if (!root.suspendThenHibernate) return manager + " Suspend" + argument
    return "if [ \"$(" + root.logindCall + " CanSuspendThenHibernate)\" = 's \"yes\"' ]; then "
      + manager + " SuspendThenHibernate" + argument + "; else " + manager + " Suspend" + argument + "; fi"
  }

  function suspendSystem(reason, automatic) {
    sleepSystem("suspend", root.sleepCall("suspend", automatic === true), suspendProcess, reason)
  }

  function hibernateSystem(reason, automatic) {
    sleepSystem("hibernate", root.sleepCall("hibernate", automatic === true), hibernateProcess, reason)
  }

  // It modifies suspend, so switching it on switches suspend on too, in the
  // same write.
  function setSuspendThenHibernate(value) {
    readSettingsNow()
    var enabled = !!value
    if (enabled && !stageEnabled("suspend"))
      return setGatedStage("suspend", true, function(idle) { idle.suspendThenHibernate = true })
    if (root.suspendThenHibernate === enabled) return true
    return mutateIdleConfig("suspendThenHibernate " + (enabled ? "on" : "off"), function(idle) {
      idle.suspendThenHibernate = enabled
    })
  }

  // The away state goes on until handleSleepExit knows the outcome.
  function sleepSystem(label, call, process, reason) {
    if (root.sleepRunning) {
      logEvent("process-skip", label + " while a sleep call is running")
      return
    }
    logEvent(label + "-system", reason || "requested")
    root.lastSuspendAt = nowIso()
    // Resume must not land on monitors this service left in DPMS off: the
    // machine would look dead until something happened to poke them.
    wakeDisplays("suspend")
    // omarchy-sleep-lock.service locks the session on PrepareForSleep, but
    // that path only locks: it leaves a running screensaver alone, and with
    // the lock stage off the screensaver used to outlive the suspend and greet
    // the user on the desktop after the unlock. So the cycle is ended and
    // omarchy-system-lock (lock + kill the screensaver, as the lock stage
    // does) runs first, in the same shell as the suspend call so the suspend
    // cannot overtake it. logind refuses the call while a sleep inhibitor is
    // held ("Operation denied due to active block inhibitor"), and the exit
    // code tells handleSleepExit.
    endIdleCycle()
    // Nothing from before the call may lock, darken or suspend after the
    // resume. After a refusal handleSleepExit starts the lock again.
    cancelRetries(root.retryStages)
    // The session is being locked: no new cycle on top.
    root.cycleDoneThisAway = root.away
    standbyAwayTimer.stop()
    suspendAwayTimer.stop()
    hibernateAwayTimer.stop()
    // The monitors are on again, so after a refusal standby is due again.
    root.standbyFiredThisAway = false
    markOwnAction()
    root.sleepCallAt = Date.now()
    root.sleepCallElapsed = sleepClock.elapsedMs()
    root.sleepCallAway = root.awaySince
    root.sleepHelperOutlived = false
    runProcess(process, label, "omarchy-system-lock; " + call)
  }

  // Whether the machine slept since `at` (epoch ms), when sleepClock read
  // `elapsed`. sleepClock runs from the service's start and is never restarted.
  // It is monotonic and stands still during a suspend or hibernation, the wall
  // clock does not. A wall clock moved forward reads as a sleep too, which
  // only costs a retry.
  function sleptSince(at, elapsed) {
    return Date.now() - at - (sleepClock.elapsedMs() - elapsed) > 1000
  }

  function sleptSinceCall() {
    return root.sleepCallAt > 0 && sleptSince(root.sleepCallAt, root.sleepCallElapsed)
  }

  // The sleep helper exited. Exit 0 is logind accepting the call. After a real
  // sleep the helper can still end with another code (124, its limit), so the
  // clocks decide first. Anything else was refused: standby and lock take over
  // again and the stage is tried again after sleepRetrySeconds, while the user
  // stays away and it stays on. A call from an earlier absence, or from before
  // this one, only lets the stages it held back be scheduled.
  function handleSleepExit(label, exitCode) {
    var slept = root.sleepHelperOutlived || sleptSinceCall()
    var sameAway = root.sleepCallAway === root.awaySince
    root.sleepHelperOutlived = false
    if (exitCode === 0 || slept) {
      logEvent(label + "-confirmed", slept ? "slept" : "accepted")
      root.sleepCallAt = 0
      // Whatever idle time there is after the resume counts from scratch.
      if (sameAway) endAway(label)
      else scheduleAwayStages()
      return
    }
    logEvent(label + "-refused", "exitCode=" + exitCode)
    if (!root.away || !sameAway) {
      root.sleepCallAt = 0
      scheduleAwayStages()
      return
    }
    // The helper ran the lock unconfirmed, perhaps in place of the lock stage.
    // A lock helper from before the call may still run: its exit counts again.
    if (root.cycleEnabled && root.lockEnabled) lockSystem("lock-retry")
    scheduleAwayStages()
    var retry = root[label + "Armed"] && root[label + "FiredThisAway"]
    if (retry && root.sleepRetries >= root.sleepRetrySeconds.length) {
      logEvent(label + "-failed", "refused " + (root.sleepRetries + 1) + " times")
      retry = false
    }
    if (!retry) {
      root.sleepCallAt = 0
      return
    }
    root.sleepRetryStage = label
    sleepRetryTimer.interval = root.sleepRetrySeconds[root.sleepRetries] * 1000
    root.sleepRetries++
    logEvent(label + "-retry-scheduled", root.sleepRetries + " in " + (sleepRetryTimer.interval / 1000) + " s")
    sleepRetryTimer.restart()
  }

  function retrySleep() {
    if (!root.away || !root[root.sleepRetryStage + "Armed"]) {
      root.sleepCallAt = 0
      return
    }
    // Slept meanwhile some other way (the menu, the lid).
    if (sleptSinceCall()) {
      endAway("slept")
      return
    }
    if (retryHeldOff("sleep")) return
    if (root.sleepRetryStage === "suspend") suspendSystem("suspend-retry", true)
    else hibernateSystem("hibernate-retry", true)
  }

  // Asked at start and each time the panel opens, since hibernation can be
  // set up or removed while the shell runs.
  function refreshHibernate() {
    if (!hibernateProbe.running) hibernateProbe.running = true
  }

  function applyHibernateProbe(text) {
    var values = {}
    var lines = String(text || "").split("\n")
    for (var i = 0; i < lines.length; i++) {
      var at = lines[i].indexOf("=")
      if (at > 0) values[lines[i].slice(0, at)] = lines[i].slice(at + 1).trim()
    }
    root.canHibernate = values.hibernate === "s \"yes\""
    root.canSuspendThenHibernate = values.then === "s \"yes\""
    root.hibernateDelay = values.delay || ""
    root.hibernateOnAC = IdleModel.systemdBool(values.onac, true)
    root.hasBattery = values.battery === "yes"
  }

  function handleHibernateIdleChanged() {
    logEvent("hibernate-monitor", root.hibernateIdle ? "idle" : "active")
    if (!root.hibernateIdle) {
      handleActivity("hibernate")
      return
    }
    if (root.hibernateArmed) noteIdle(root.hibernateTimeoutSeconds)
  }

  function handleSuspendIdleChanged() {
    logEvent("suspend-monitor", root.suspendIdle ? "idle" : "active")
    if (!root.suspendIdle) {
      handleActivity("suspend")
      return
    }
    if (root.suspendArmed) noteIdle(root.suspendTimeoutSeconds)
  }

  // ------------------------------------------------------------ status/IPC

  function stageEnabled(name) {
    if (name === "screensaver") return root.screensaverEnabled
    if (name === "standby") return root.standbyEnabled
    if (name === "lock") return root.lockEnabled
    if (name === "suspend") return root.suspendEnabled && !root.suspendOverridden
    if (name === "hibernate") return root.hibernateEnabled && root.canHibernate
    return false
  }

  function stageTimeout(name) {
    if (name === "screensaver") return root.screensaverTimeoutSeconds
    if (name === "standby") return root.standbyTimeoutSeconds
    if (name === "lock") return root.lockTimeoutSeconds
    if (name === "suspend") return root.suspendTimeoutSeconds
    if (name === "hibernate") return root.hibernateTimeoutSeconds
    return 0
  }

  function stageJson(name) {
    return { enabled: stageEnabled(name), timeout: stageTimeout(name) }
  }

  function statusJson() {
    return JSON.stringify({
      enabled: root.idleEnabled,
      stayAwake: root.stayAwake,
      stockIdleEnabled: root.stockIdleEnabled,
      stayAwakeStateLoaded: root.stayAwakeStateLoaded,
      stayAwakeStatePath: root.stayAwakeStatePath,
      stages: {
        screensaver: stageJson("screensaver"),
        standby: stageJson("standby"),
        lock: stageJson("lock"),
        suspend: stageJson("suspend"),
        hibernate: stageJson("hibernate")
      },
      canHibernate: root.canHibernate,
      suspendThenHibernate: {
        enabled: root.suspendThenHibernate,
        available: root.canSuspendThenHibernate,
        hibernateDelay: root.hibernateDelay,
        hibernateOnAC: root.hibernateOnAC,
        battery: root.hasBattery,
        when: root.hibernateDelayText
      },
      idle: root.cycleIdle,
      standbyIdle: root.standbyIdle,
      standbyActive: root.standbyActive,
      suspendIdle: root.suspendIdle,
      away: root.away,
      awaySince: root.away ? new Date(root.awaySince).toISOString() : "",
      ownActionRecent: root.ownActionRecent,
      inIdleCycle: root.idledThisCycle,
      screensaverStarted: root.screensaverStartedThisCycle,
      firstTimeout: root.firstIdleTimeoutSeconds,
      screensaverDelay: root.screensaverDelaySeconds,
      lockDelay: root.lockDelaySeconds,
      screensaverWindows: root.screensaverWindowCount,
      screensaverMode: root.screensaverModeLoaded ? (root.nativeScreensaver ? "native" : "terminal") : "unknown",
      monitors: {
        cycle: root.cycleMonitor !== null,
        cycleTimeout: root.cycleMonitor ? root.cycleMonitor.timeout : null,
        standby: root.standbyMonitor !== null,
        standbyTimeout: root.standbyMonitor ? root.standbyMonitor.timeout : null,
        suspend: root.suspendMonitor !== null,
        suspendTimeout: root.suspendMonitor ? root.suspendMonitor.timeout : null,
        hibernate: root.hibernateMonitor !== null,
        hibernateTimeout: root.hibernateMonitor ? root.hibernateMonitor.timeout : null,
        watch: root.watchMonitor !== null
      },
      timers: {
        screensaver: screensaverTimer.running,
        lock: lockTimer.running,
        screensaverLaunchGrace: screensaverLaunchGraceTimer.running
      },
      processes: {
        screensaver: screensaverProcess.running,
        lock: lockProcess.running,
        wake: wakeProcess.running,
        standbyOff: standbyOffProcess.running,
        standbyOn: standbyOnProcess.running,
        suspend: suspendProcess.running,
        hibernate: hibernateProcess.running
      },
      lastStandbyAt: root.lastStandbyAt,
      lastSuspendAt: root.lastSuspendAt,
      lastEvent: root.lastEvent,
      lastEventAt: root.lastEventAt
    })
  }

  // ---------------------------------------------------------- persistence

  // Writes go through the shell's own shell.json writer, as the inline
  // settings of this plugin's bar entry: the one config a scoped plugin may
  // write, and the same thing `omarchy bar set` edits. The host takes only a
  // whole entry and replaces it, so each write is the entry as the host holds
  // it (adoptHostEntry) with only the keys the action sets changed. With no
  // panel to hand that over, the base is shell.json read in the same turn
  // with the pending keys on top. The public action reads both
  // (readSettingsNow) before anything it decides (bounds, early returns,
  // notes), and this function does not read again: what was checked is what
  // is written.
  function mutateIdleConfig(label, mutate) {
    if (!root.shell || typeof root.shell.updateEntryInline !== "function") {
      logEvent("config-write-skipped", label + " (no shell)")
      return false
    }
    var current = root.entrySettings
    var next = IdleModel.stageSettingsFor(current, root.stageConfig)
    mutate(next)
    IdleModel.exclusiveSettings(next, root.canHibernate)
    var change = IdleModel.entryChanges(current, next)
    if (!change) return true
    var written = writeHostEntry(next)
    logEvent(written === false ? "config-write-rejected" : "config", label)
    if (written === false) return false
    addPendingWrite(change)
    return true
  }

  function addPendingWrite(change) {
    root.pendingWrites = root.pendingWrites.concat([change])
    root.pendingRetries = 0
    pendingSettleTimer.restart()
  }

  // Followed until the file shows it, never written by this service.
  function addHostChange(change) {
    change.host = true
    addPendingWrite(change)
  }

  // The host hands the entry back through the panel before updateEntryInline
  // returns. That echo is this service's own write, which the caller records.
  function writeHostEntry(next) {
    root.hostEntryWriting = true
    try {
      return root.shell.updateEntryInline(root.pluginId, next)
    } finally {
      root.hostEntryWriting = false
    }
  }

  // This plugin's entry as the host holds it now, from the panel: every
  // monitor's panel calls this in the same turn as each change, the host's
  // save comes later. The keys that changed or went since the last call and
  // are not in effect yet were changed elsewhere (`omarchy bar set`). They wait
  // in pendingWrites until the file shows them, like this service's own, so
  // the stages follow them at once. Only changes count here: a key that differs
  // from the file without having changed is an edit on disk the host has not
  // loaded, and the stages go by the file. `panel` is the panel's token.
  function noteHostEntry(entry, panel) {
    if (!IdleModel.isObject(entry)) return
    if (root.hostEntryPanels.indexOf(panel) < 0) root.hostEntryPanels = root.hostEntryPanels.concat([panel])
    var last = root.hostEntrySettings
    root.hostEntrySettings = entry
    if (last === null || root.hostEntryWriting) return
    var accepted = IdleModel.entryDiff(last, entry)
    var change = accepted ? IdleModel.entryChanges(root.entrySettings, accepted.changes) : null
    if (!change) return
    logEvent("config-host-change", Object.keys(change.changes).join(", "))
    addHostChange(change)
  }

  // A panel is going (its monitor, or the widget). After the last one nobody
  // reports the host's changes, so the entry it left is no base for a write
  // and the host may have taken back any change still pending. The host's own
  // are dropped. This service's stay in effect for the next write until the
  // file has had its time, and are not issued again.
  function releaseHostEntry(panel) {
    root.hostEntryPanels = root.hostEntryPanels.filter(function(p) { return p !== panel })
    if (root.hostEntryPanels.length > 0) return
    root.hostEntrySettings = null
    var left = IdleModel.pendingAfterRelease(root.pendingWrites)
    if (left.length) root.pendingWrites = left
    else clearPendingWrites()
  }

  // Before a write: whatever still tells the entry in effect from the host's
  // goes on the pending keys, so for the rest of the turn both are the same.
  // The host's side wins whether it changed the key before any panel was
  // there, before the file was read, or after a write of this service.
  function adoptHostEntry() {
    if (root.hostEntrySettings === null) return
    var change = IdleModel.entryDiff(root.entrySettings, root.hostEntrySettings)
    if (change) addHostChange(change)
  }

  // shell.json read now instead of at the watcher's next reload: the load
  // runs applyShellConfigText before this returns, so a change on disk the
  // watcher has not delivered yet is in fileEntrySettings.
  function readShellConfigNow() {
    if (typeof shellConfigFile.waitForJob !== "function") return
    reloadFile(shellConfigFile)
    shellConfigFile.waitForJob()
  }

  // A FileView's reload() does nothing while an earlier load runs, and that
  // one may have read the file before the last change. So it ends first.
  function reloadFile(view) {
    if (typeof view.waitForJob === "function") view.waitForJob()
    view.reload()
  }

  // First line of every public settings action: the settings as they are now
  // on disk (the watchers may not have delivered the last change yet) and in
  // the host, which may not have saved its last change yet.
  function readSettingsNow() {
    readShellConfigNow()
    adoptHostEntry()
    // Under its own writer the file still has the old value.
    if (screensaverToggleWriter.running) return
    root.screensaverFlag.revision++
    applyScreensaverOff(flagOnDisk(screensaverToggleFile), "toggle-file")
  }

  function readStayAwakeNow() {
    if (stayAwakeStateWriter.running) return
    root.stayAwakeFlag.revision++
    applyStayAwake(flagOnDisk(stayAwakeStateFile), false, "state-file")
  }

  // The flag probes answer later, so an answer can be older than a request.
  // While a flag's writer runs the state is the one requested last and nothing
  // read replaces it (applyScreensaverOff, applyStayAwake). After it, only a
  // probe started since the last write ended counts (flagProbeCurrent).
  function probeFlag(flag, probe) {
    if (probe.running) {
      // It may have read the file already.
      flag.again = true
      return
    }
    flag.again = false
    flag.probed = flag.revision
    probe.running = true
  }

  function flagProbeCurrent(flag) {
    return flag.probed === flag.revision
  }

  function flagProbeEnded(flag, probe) {
    if (flag.again) probeFlag(flag, probe)
  }

  function screensaverFlagProbed(off) {
    if (flagProbeCurrent(root.screensaverFlag)) applyScreensaverOff(off, "toggle-file")
  }

  function stayAwakeFlagProbed(on) {
    if (flagProbeCurrent(root.stayAwakeFlag)) applyStayAwake(on, false, "state-file")
  }

  // Omarchy's toggles are empty files: there is on.
  function flagOnDisk(view) {
    reloadFile(view)
    view.waitForJob()
    return view.loaded
  }

  function clearPendingWrites() {
    pendingSettleTimer.stop()
    root.pendingRetries = 0
    root.pendingWrites = []
  }

  // pendingSettleTimer ran out and the file has not shown every pending key.
  // The entry is built again on the same base as a first write, so a key
  // changed elsewhere since the first try is kept. The host answers false when
  // its own copy already holds the entry (the file write is still on its way)
  // and writes it when it lost it. After pendingRetryLimit tries the file wins,
  // and at once when every key left is the host's to save.
  function retryPendingWrite() {
    if (root.pendingWrites.length === 0) return
    readShellConfigNow()
    if (root.pendingWrites.length === 0) return
    if (root.pendingWrites.every(function(write) { return write.host === true })) {
      logEvent("config-host-unsaved", "shell.json does not show the host's last change, the file wins")
      clearPendingWrites()
      return
    }
    if (root.pendingRetries >= root.pendingRetryLimit) {
      logEvent("config-unconfirmed", "shell.json did not show the last write after "
        + root.pendingRetries + " retries, the file wins")
      clearPendingWrites()
      shellConfigFile.reload()
      return
    }
    var retries = root.pendingRetries + 1
    adoptHostEntry()
    root.pendingRetries = retries
    var next = IdleModel.stageSettingsFor(root.entrySettings, root.stageConfig)
    IdleModel.exclusiveSettings(next, root.canHibernate)
    var written = root.shell && typeof root.shell.updateEntryInline === "function"
      ? writeHostEntry(next) : false
    logEvent("config-retry", root.pendingRetries + (written === false ? " (host already has it)" : ""))
    pendingSettleTimer.restart()
  }

  // Every stage as { key: { enabled, seconds } }, for IdleModel.timeoutBounds.
  function stageStates() {
    var out = {}
    for (var i = 0; i < IdleModel.STAGES.length; i++) {
      var key = IdleModel.STAGES[i]
      out[key] = { enabled: stageEnabled(key), seconds: stageTimeout(key) }
    }
    return out
  }

  // Seconds `name` may be set to: { min, max }, max at most 24 h. A stage that
  // is off has no neighbour limit; it is moved into range when turned on.
  function stageTimeoutBounds(name) {
    if (!stageEnabled(name)) return IdleModel.cappedBounds({ min: root.minTimeoutSeconds, max: -1 })
    return IdleModel.cappedBounds(IdleModel.timeoutBounds(name, stageStates(), root.minTimeoutSeconds))
  }

  function setStageTimeout(name, seconds) {
    if (!IdleModel.isStage(name)) return false
    var n = Math.floor(Number(seconds))
    readSettingsNow()
    var bounds = stageTimeoutBounds(name)
    if (!isFinite(n) || n < bounds.min || (bounds.max >= 0 && n > bounds.max)) return false
    return mutateIdleConfig(name + "=" + n, function(idle) { idle[name] = n })
  }

  // The timeout `name` gets when it is turned on: its own, or the nearest one
  // that keeps it in order with the other stage of its group.
  function timeoutWhenEnabled(name) {
    var states = stageStates()
    states[name].enabled = true
    var bounds = IdleModel.timeoutBounds(name, states, root.minTimeoutSeconds)
    return IdleModel.clampToBounds(stageTimeout(name), bounds)
  }

  // Tells the panel a stage was moved; called only once the write went through.
  function noteMoved(name, seconds) {
    note(IdleModel.stageLabel(name) + " moved to " + IdleModel.durationText(seconds))
  }

  function note(text) {
    root.orderNote = text
    orderNoteTimer.restart()
  }

  function setStageEnabled(name, value) {
    var enabled = !!value
    readSettingsNow()
    if (name === "screensaver") {
      if (root.screensaverToggleLoaded && root.screensaverEnabled === enabled) return true
      // The switch is a toggle file, the timeout is config: two writes.
      // A move that cannot be written leaves the stage off rather than out of order.
      if (enabled) {
        var seconds = timeoutWhenEnabled(name)
        if (seconds !== stageTimeout(name)) {
          if (!mutateIdleConfig(name + "=" + seconds, function(idle) { idle[name] = seconds })) return false
          noteMoved(name, seconds)
        }
      }
      root.screensaverOff = !enabled
      root.screensaverToggleLoaded = true
      logEvent("stage", "screensaver " + (enabled ? "on" : "off"))
      writeScreensaverToggle(!enabled)
      return true
    }
    if (name === "standby") {
      if (root.standbyEnabled === enabled) return true
      return setGatedStage("standby", enabled)
    }
    if (name === "lock") {
      if (root.lockEnabled === enabled) return true
      return setGatedStage("lock", enabled)
    }
    if (name === "suspend" || name === "hibernate") {
      // Off checks the stored flag: one that is set but not in effect still gets cleared.
      if (enabled ? stageEnabled(name) : !root[name + "Enabled"]) return true
      if (name === "hibernate" && enabled && !root.canHibernate) return false
      return setGatedStage(name, enabled)
    }
    return false
  }

  // A second change while the first is being written waits for it.
  function writeScreensaverToggle(off) {
    root.screensaverFlag.revision++
    if (screensaverToggleWriter.running) {
      root.pendingScreensaverOff = off
      return
    }
    screensaverToggleWriter.command = ["omarchy-toggle", "screensaver-off", off ? "on" : "off"]
    screensaverToggleWriter.running = true
  }

  function screensaverToggleWritten() {
    root.screensaverFlag.revision++
    var pending = root.pendingScreensaverOff
    root.pendingScreensaverOff = null
    if (pending === null) refreshScreensaverToggle()
    else writeScreensaverToggle(pending)
  }

  // Standby, lock, suspend and hibernate in one config write, so the monitors
  // re-arm once. Off changes the switch alone. On also changes the time when
  // the group order moves it, and turns suspend or hibernate off for the other.
  // `extra`, when given, changes more keys in the same write.
  // The caller has read the settings (readSettingsNow).
  function setGatedStage(name, enabled, extra) {
    // Read before the write: once written, the pending entry already has the new time.
    var before = stageTimeout(name)
    var seconds = enabled ? timeoutWhenEnabled(name) : before
    var other = enabled ? IdleModel.exclusiveWith(name) : ""
    var otherWasOn = other !== "" && stageEnabled(other)
    var written = mutateIdleConfig(name + " " + (enabled ? "on" : "off"), function(idle) {
      idle[name + "Enabled"] = enabled
      if (seconds !== before) idle[name] = seconds
      if (other !== "" && root[other + "Enabled"]) idle[other + "Enabled"] = false
      if (extra) extra(idle)
    })
    if (!written) return false
    var notes = []
    if (seconds !== before) notes.push(IdleModel.stageLabel(name) + " moved to " + IdleModel.durationText(seconds))
    if (otherWasOn) notes.push(IdleModel.stageLabel(other) + " switched off")
    if (notes.length) note(notes.join(" · "))
    return true
  }

  function persistStayAwake(value) {
    root.stayAwakeFlag.revision++
    var command = value
      ? "mkdir -p \"$HOME/.local/state/omarchy/indicators\" && touch \"$HOME/.local/state/omarchy/indicators/stay-awake\""
      : "rm -f \"$HOME/.local/state/omarchy/indicators/stay-awake\""

    if (stayAwakeStateWriter.running) {
      root.pendingStayAwakePersist = !!value
      root.hasPendingStayAwakePersist = true
      return
    }

    stayAwakeStateWriter.command = ["bash", "-lc", command]
    stayAwakeStateWriter.running = true
  }

  function stayAwakePersisted() {
    root.stayAwakeFlag.revision++
    if (root.hasPendingStayAwakePersist) {
      root.hasPendingStayAwakePersist = false
      persistStayAwake(root.pendingStayAwakePersist)
      return
    }
    refreshStayAwakeState()
  }

  function refreshStayAwakeState() {
    probeFlag(root.stayAwakeFlag, stayAwakeStateProbe)
  }

  function applyShellConfigText(text) {
    var parsed = null
    try {
      var candidate = JSON.parse(String(text || ""))
      if (IdleModel.isObject(candidate)) parsed = candidate
    } catch (error) {
    }
    root.fileConfig = parsed
    var after = IdleModel.pendingAfterLoad(root.pendingWrites, root.fileEntrySettings)
    if (after.outside.length) logEvent("config-outside-edit", "the file wins for " + after.outside.join(", "))
    if (after.outcome === "acknowledged" || after.outcome === "outside") {
      clearPendingWrites()
    } else if (after.outcome === "partial") {
      root.pendingWrites = after.pending
      root.pendingRetries = 0
      pendingSettleTimer.restart()
    }
  }

  function refreshScreensaverToggle() {
    probeFlag(root.screensaverFlag, screensaverToggleProbe)
  }

  // The switch as read from its file. A request sets screensaverOff itself.
  function applyScreensaverOff(value, reason) {
    if (screensaverToggleWriter.running) return
    var off = !!value
    var changed = !root.screensaverToggleLoaded || root.screensaverOff !== off
    root.screensaverOff = off
    root.screensaverToggleLoaded = true
    if (changed) logEvent("screensaver-toggle", (off ? "off" : "on") + (reason ? " " + reason : ""))
  }

  // `persist` is a request; without it the value was read from the file.
  function applyStayAwake(value, persist, reason) {
    if (!persist && stayAwakeStateWriter.running) return root.stayAwake ? "disabled" : "enabled"
    var enabled = !!value
    var changed = !root.stayAwakeStateLoaded || root.stayAwake !== enabled

    if (persist) persistStayAwake(enabled)

    root.stayAwake = enabled
    root.stayAwakeStateLoaded = true

    if (!changed) return enabled ? "disabled" : "enabled"

    logEvent("stay-awake", (enabled ? "enabled" : "disabled") + (reason ? " " + reason : ""))
    if (enabled) {
      cancelIdleCycle("stay-awake")
      endAway("stay-awake")
      wakeDisplays("stay-awake")
    }
    else Qt.callLater(root.handleIdleChanged)

    return enabled ? "disabled" : "enabled"
  }

  // This plugin replaces omarchy.idle, so enabling it is the whole consent
  // needed to switch the stock service off: one `omarchy plugin add … --enable`
  // is the entire installation. Done once per shell session: a user who
  // deliberately re-enables the stock service afterwards gets the notice and
  // this one stays paused instead of fighting them for the setting.
  function handleStockIdle() {
    if (root.autoDisabledStockIdle) {
      logEvent("stock-idle-enabled", "paused until omarchy.idle is disabled")
      runProcess(notifyProcess, "notify",
        "omarchy-notification-send -g 󰒲 'Power Saving is paused' 'The stock idle service is on again: omarchy plugin disable omarchy.idle'")
      return
    }

    root.autoDisabledStockIdle = true
    logEvent("stock-idle-enabled", "disabling omarchy.idle")
    runProcess(stockIdleDisableProcess, "disable-stock-idle",
      "omarchy-shell shell setPluginEnabled omarchy.idle false")
  }

  onStockIdleEnabledChanged: if (stockIdleEnabled) handleStockIdle()

  function setIdleEnabled(value) {
    return applyStayAwake(!value, true, "ipc")
  }

  // ------------------------------------------------------------- monitors

  // Quickshell 0.3.1 bug: when an IdleMonitor's timeout (or enabled) changes
  // it destroys and recreates its ext_idle_notification in place, and when the
  // allocator hands the new one the old address the isIdle binding sees no
  // change and keeps watching the dead object, so the monitor never fires again
  // (verified standalone: Hyprland logs "marked idle", QML isIdle stays
  // false). So a monitor is never reconfigured here: every enabled/timeout
  // combination is a brand-new IdleMonitor with the timeout set at creation,
  // and the previous one is retired and destroyed.
  Component {
    id: monitorComponent

    IdleMonitor {
      // "cycle" (screensaver + lock), "standby", "suspend", "hibernate" or "watch" (the
      // user coming back, see the away section); "retired" once replaced so a
      // signal from a monitor awaiting deletion cannot reach a handler.
      property string stage: ""
      onIsIdleChanged: {
        if (stage === "cycle") root.handleIdleChanged()
        else if (stage === "standby") root.handleStandbyIdleChanged()
        else if (stage === "suspend") root.handleSuspendIdleChanged()
        else if (stage === "hibernate") root.handleHibernateIdleChanged()
        else if (stage === "watch") root.handleWatchIdleChanged()
      }
    }
  }

  function armMonitor(current, wanted, timeoutSeconds, stage) {
    if (current) {
      if (wanted && current.timeout === timeoutSeconds) return current
      current.stage = "retired"
      current.destroy()
      logEvent("monitor-disarm", stage)
    }
    if (!wanted) return null
    var monitor = monitorComponent.createObject(root, { stage: stage, timeout: timeoutSeconds, respectInhibitors: stage !== "watch" })
    if (!monitor) {
      logEvent("monitor-arm-failed", stage + " timeout=" + timeoutSeconds)
      return null
    }
    logEvent("monitor-arm", stage + " timeout=" + timeoutSeconds)
    return monitor
  }

  function syncMonitors() {
    var previousCycle = root.cycleMonitor
    var previousStandby = root.standbyMonitor
    var previousSuspend = root.suspendMonitor
    root.cycleMonitor = armMonitor(root.cycleMonitor, root.cycleEnabled, root.firstIdleTimeoutSeconds, "cycle")
    root.standbyMonitor = armMonitor(root.standbyMonitor, root.standbyArmed, root.standbyTimeoutSeconds, "standby")
    root.suspendMonitor = armMonitor(root.suspendMonitor, root.suspendArmed, root.suspendTimeoutSeconds, "suspend")
    var previousHibernate = root.hibernateMonitor
    root.hibernateMonitor = armMonitor(root.hibernateMonitor, root.hibernateArmed, root.hibernateTimeoutSeconds, "hibernate")
    var cycleRearmed = root.cycleMonitor !== previousCycle
    // While away, a re-armed cycle monitor keeps the cycle and the away state:
    // the watch monitor sees the user come back, and the stages are
    // rescheduled from awaySince. Ending them put the lock back by a full
    // cycle, or left a lock turned on mid-cycle unscheduled.
    var keepCycle = root.away && root.cycleMonitor !== null
    if (cycleRearmed) root.cycleRearmedAway = keepCycle
    if (root.idledThisCycle && cycleRearmed && !keepCycle) cancelIdleCycle("monitor-rearm")
    // The away state ends when the cycle went off, or when nothing is armed
    // any more. A standby, suspend or hibernate change keeps it and
    // reschedules those from awaySince: ending it left a running cycle
    // behind, so input only closed the screensaver and the lock fired on the
    // user later.
    if ((cycleRearmed && !keepCycle)
      || (!root.cycleMonitor && !root.standbyMonitor && !root.suspendMonitor && !root.hibernateMonitor)) {
      endAway("monitor-rearm")
    } else if (root.away && (cycleRearmed || root.standbyMonitor !== previousStandby
      || root.suspendMonitor !== previousSuspend || root.hibernateMonitor !== previousHibernate)) {
      logEvent("away-reschedule", "monitor-rearm")
      scheduleAwayStages()
    }
    // Standby, suspend or hibernate started this absence and the cycle has not
    // run in it. The new cycle monitor would count its whole timeout from now,
    // so the cycle starts here and its stages keep their time from awaySince.
    if (cycleRearmed && keepCycle && !root.idledThisCycle && !root.cycleDoneThisAway) beginIdleCycle()
    scheduleCycleStages()
  }

  onCycleEnabledChanged: syncMonitors()
  // The watch monitor stays armed while a native screensaver is up, so input
  // it never sees (a media key) still closes it.
  onNativeScreensaverUpChanged: syncWatchMonitor()
  onFirstIdleTimeoutSecondsChanged: syncMonitors()
  onCycleIdleChanged: if (cycleIdle) cycleRearmedAway = false
  // Switching standby off (or pausing it) with the monitors already dark would
  // leave nothing armed to wake them: bring them back first.
  onStandbyArmedChanged: {
    if (!standbyArmed) wakeDisplays("standby-disarmed")
    stageSwitched("standby")
    syncMonitors()
  }
  onStandbyTimeoutSecondsChanged: {
    stageRetimed("standby")
    syncMonitors()
  }
  onSuspendArmedChanged: {
    stageSwitched("suspend")
    syncMonitors()
  }
  onSuspendTimeoutSecondsChanged: {
    stageRetimed("suspend")
    syncMonitors()
  }
  onHibernateArmedChanged: {
    stageSwitched("hibernate")
    syncMonitors()
  }
  onHibernateTimeoutSecondsChanged: {
    stageRetimed("hibernate")
    syncMonitors()
  }
  // Screensaver and lock changes that leave the first deadline where it was
  // re-arm nothing, but a running cycle reschedules them (scheduleCycleStages).
  onScreensaverEnabledChanged: {
    stageSwitched("screensaver")
    syncMonitors()
  }
  onScreensaverTimeoutSecondsChanged: {
    stageRetimed("screensaver")
    syncMonitors()
  }
  onLockEnabledChanged: {
    stageSwitched("lock")
    syncMonitors()
  }
  onLockTimeoutSecondsChanged: {
    stageRetimed("lock")
    syncMonitors()
  }

  Timer {
    id: orderNoteTimer
    interval: 6000
    onTriggered: root.orderNote = ""
  }

  // 2 s after the last write (or retry) with entries still pending, the newest
  // is issued again (retryPendingWrite). 2 s is far past the host's write and
  // the watcher's reload (milliseconds) and past the panel's 400 ms commit
  // pause, so a burst of writes is retried once. With pendingRetryLimit 3 the
  // file wins 8 s after the last write that was never shown.
  Timer {
    id: pendingSettleTimer
    interval: 2000
    repeat: false
    onTriggered: root.retryPendingWrite()
  }

  // Interval set by scheduleCycleStages, from awaySince.
  Timer {
    id: screensaverTimer
    repeat: false
    onTriggered: if (root.cycleEnabled && root.screensaverEnabled && root.idledThisCycle) root.launchScreensaver()
  }

  Timer {
    id: lockTimer
    repeat: false
    onTriggered: {
      if (!root.cycleEnabled || !root.lockEnabled || !(root.idledThisCycle || root.lockRestarted)) return
      if (root.lockRestarted) {
        root.lockSystem("lock-retry")
        return
      }
      // Native: a deadline inside the launch grace does not lock a user who
      // is already back (stock Omarchy 4.6, a87ab405c).
      if (root.nativeScreensaver && root.screensaverStartedThisCycle && screensaverLaunchGraceTimer.running && root.userActive)
        root.userReturned("activity")
      else root.lockSystem("lock-timeout")
    }
  }

  // Interval set by scheduleLockRetry.
  Timer {
    id: lockRetryTimer
    repeat: false
    onTriggered: root.retryLock()
  }

  // Interval set by handleScreensaverLaunchExit.
  Timer {
    id: screensaverRetryTimer
    repeat: false
    onTriggered: root.retryScreensaver()
  }

  // Interval set by handleStandbyUnconfirmed.
  Timer {
    id: standbyRetryTimer
    repeat: false
    onTriggered: root.retryStandby()
  }

  // Interval set by handleSleepExit.
  Timer {
    id: sleepRetryTimer
    repeat: false
    onTriggered: root.retrySleep()
  }

  Timer {
    id: screensaverLaunchGraceTimer
    interval: 3000
    repeat: false
    onTriggered: {
      if (!root.cycleEnabled || !root.idledThisCycle || !root.screensaverStartedThisCycle || !root.userActive) return
      // Native: there are no windows to wait for; the grace ends with the
      // user active, so they are back (stock Omarchy 4.6, c1e9e5ccc).
      if (root.nativeScreensaver) root.userReturned("activity")
      else if (root.screensaverWindowCount === 0) root.cancelIdleCycle("screensaver-not-running")
    }
  }

  // How long after an own action reported activity is still taken to be that
  // action. The watch monitor only reports the step from idle to active, so
  // input that began meanwhile and has not paused would go unseen: a mouse
  // kept moving while the screensaver came up would never end it. So when
  // the time runs out and the watch monitor is not idle, there is input
  // right now (within its 0.1 s), and it is acted on. A helper still running
  // then is checked again when it exits (onOwnActionRunningChanged): this
  // grace does not follow the helper's lifetime, which helperSeconds bounds.
  Timer {
    id: ownActionTimer
    interval: 1500
    repeat: false
    onTriggered: {
      if (root.ownActionRunning) return
      if ((root.away || root.screensaverWindowCount > 0 || root.nativeScreensaverUp) && root.watchMonitor && !root.watchIdle)
        root.handleInput("activity")
      // After this handler: the timer counts as running inside it.
      if (root.overdueDeferred) Qt.callLater(root.scheduleDeferredStages)
    }
  }

  Timer {
    id: standbyAwayTimer
    repeat: false
    onTriggered: root.fireAwayStandby()
  }

  Timer {
    id: suspendAwayTimer
    repeat: false
    onTriggered: root.fireAwaySuspend()
  }

  Timer {
    id: hibernateAwayTimer
    repeat: false
    onTriggered: root.fireAwayHibernate()
  }

  Connections {
    target: Hyprland
    function onRawEvent(event) { root.handleHyprlandEvent(event) }
  }

  // ------------------------------------------------------------ processes

  Process {
    id: screensaverProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("screensaver", exitCode, exitStatus)
      root.handleScreensaverLaunchExit(exitCode)
    }
  }
  Process {
    id: screensaverStopProcess
    onExited: function(exitCode, exitStatus) { root.processExited("screensaver-stop", exitCode, exitStatus) }
  }
  Process {
    id: lockProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("lock", exitCode, exitStatus)
      root.handleLockExit(exitCode)
    }
  }
  Process {
    id: wakeProcess
    onExited: function(exitCode, exitStatus) { root.processExited("wake", exitCode, exitStatus) }
  }
  Process {
    id: notifyProcess
  }
  Process {
    id: standbyOffProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("standby-" + root.displaysStep, exitCode, exitStatus)
      root.displaysStepDone(exitCode)
    }
  }
  Process {
    id: standbyOnProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("standby-on", exitCode, exitStatus)
      root.displaysStepDone(exitCode)
    }
  }
  Process {
    id: stockIdleDisableProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("disable-stock-idle", exitCode, exitStatus)
      if (exitCode === 0) {
        root.runProcess(notifyProcess, "notify",
          "omarchy-notification-send -g 󰒲 'Power Saving is on' 'The stock idle service (omarchy.idle) was disabled; this plugin replaces it.'")
      } else {
        root.runProcess(notifyProcess, "notify",
          "omarchy-notification-send -g 󰒲 'Power Saving is paused' 'Could not disable the stock idle service: omarchy plugin disable omarchy.idle'")
      }
    }
  }
  ElapsedTimer { id: sleepClock }
  Process {
    id: suspendProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("suspend", exitCode, exitStatus)
      root.handleSleepExit("suspend", exitCode)
    }
  }
  Process {
    id: hibernateProcess
    onExited: function(exitCode, exitStatus) {
      root.processExited("hibernate", exitCode, exitStatus)
      root.handleSleepExit("hibernate", exitCode)
    }
  }
  Process {
    id: screensaverAdoptProbe
    command: ["hyprctl", "clients", "-j"]
    stdout: StdioCollector {
      onStreamFinished: root.adoptScreensaverWindows(text)
    }
  }
  // Exit 0: the native screensaver is installed (see nativeScreensaverPath).
  Process {
    id: screensaverModeProbe
    command: root.nativeScreensaverCheck
    onExited: function(exitCode, exitStatus) { root.applyScreensaverMode(exitCode === 0) }
  }
  Process {
    id: hibernateProbe
    // One key=value per line. cat-config prints sleep.conf and its drop-ins
    // in order, so the last assignment wins, as in systemd.
    command: ["bash", "-c", "echo \"hibernate=$(" + root.logindCall + " CanHibernate 2>/dev/null)\"; "
      + "echo \"then=$(" + root.logindCall + " CanSuspendThenHibernate 2>/dev/null)\"; "
      + "conf=$(systemd-analyze cat-config systemd/sleep.conf 2>/dev/null); "
      + "echo \"delay=$(sed -n 's/^[[:space:]]*HibernateDelaySec=[[:space:]]*//p' <<< \"$conf\" | tail -n 1)\"; "
      + "echo \"onac=$(sed -n 's/^[[:space:]]*HibernateOnACPower=[[:space:]]*//p' <<< \"$conf\" | tail -n 1)\"; "
      + "for t in /sys/class/power_supply/*/type; do [ \"$(cat \"$t\" 2>/dev/null)\" = Battery ] && { echo battery=yes; break; }; done; true"]
    stdout: StdioCollector {
      onStreamFinished: root.applyHibernateProbe(this.text)
    }
  }

  Process {
    id: stayAwakeStateProbe
    command: ["bash", "-c", "mkdir -p \"$HOME/.local/state/omarchy/indicators\"; if [[ -f $HOME/.local/state/omarchy/indicators/stay-awake ]]; then echo yes; else echo no; fi"]
    stdout: SplitParser {
      onRead: function(line) { root.stayAwakeFlagProbed(String(line).trim() === "yes") }
    }
    onExited: function() {
      stayAwakeStateDirWatcher.reload()
      root.flagProbeEnded(root.stayAwakeFlag, stayAwakeStateProbe)
    }
  }

  Process {
    id: stayAwakeStateWriter
    onExited: function() { root.stayAwakePersisted() }
  }

  FileView {
    id: stayAwakeStateDirWatcher
    path: root.stayAwakeStateDir
    watchChanges: true
    printErrors: false
    onFileChanged: root.refreshStayAwakeState()
  }

  // The screensaver switch is Omarchy's own toggle flag, watched so the
  // menu's "Toggle screensaver" and this service never disagree.
  Process {
    id: screensaverToggleProbe
    command: ["bash", "-c", "mkdir -p \"$HOME/.local/state/omarchy/toggles\"; if [[ -f $HOME/.local/state/omarchy/toggles/screensaver-off ]]; then echo yes; else echo no; fi"]
    stdout: SplitParser {
      onRead: function(line) { root.screensaverFlagProbed(String(line).trim() === "yes") }
    }
    onExited: function() {
      togglesDirWatcher.reload()
      root.flagProbeEnded(root.screensaverFlag, screensaverToggleProbe)
    }
  }

  Process {
    id: screensaverToggleWriter
    onExited: function() { root.screensaverToggleWritten() }
  }

  // The two flag files themselves, read only by flagOnDisk.
  FileView {
    id: screensaverToggleFile
    path: root.togglesDir + "/screensaver-off"
    printErrors: false
  }
  FileView {
    id: stayAwakeStateFile
    path: root.stayAwakeStatePath
    printErrors: false
  }

  // Same watch the host keeps on its config: reload on every outside write
  // (the host's own writes included, they come from another FileView).
  FileView {
    id: shellConfigFile
    path: root.shellConfigPath
    watchChanges: true
    printErrors: false
    onLoaded: root.applyShellConfigText(text())
    onLoadFailed: function(error) { root.applyShellConfigText("") }
    onFileChanged: root.reloadFile(shellConfigFile)
  }

  FileView {
    id: togglesDirWatcher
    path: root.togglesDir
    watchChanges: true
    printErrors: false
    onFileChanged: root.refreshScreensaverToggle()
  }

  Component.onCompleted: {
    logEvent("service-ready")
    if (stockIdleEnabled) handleStockIdle()
    syncMonitors()
    refreshStayAwakeState()
    refreshScreensaverToggle()
    refreshHibernate()
    refreshScreensaverMode()
    screensaverAdoptProbe.running = true
  }

  // Same target as omarchy.idle so `omarchy-shell idle …` keeps working.
  IpcHandler {
    target: "idle"

    function status(): string {
      return root.statusJson()
    }

    function debug(): string {
      return root.statusJson()
    }

    function enable(): string {
      return root.setIdleEnabled(true)
    }

    function disable(): string {
      return root.setIdleEnabled(false)
    }

    function toggle(): string {
      root.readStayAwakeNow()
      return root.setIdleEnabled(!root.idleEnabled)
    }

    // omarchy-shell idle stage <screensaver|standby|lock|suspend|hibernate> [on|off|toggle|status]
    function stage(name: string, action: string): string {
      if (!IdleModel.isStage(name)) return "unknown stage: " + name
      var act = String(action || "status")
      if (act !== "on" && act !== "off" && act !== "toggle" && act !== "status") return "unknown action: " + act
      // A written change answers with the state asked for, as the pending entry already does.
      if (act !== "status") {
        root.readSettingsNow()
        var want = act === "toggle" ? !root.stageEnabled(name) : act === "on"
        if (root.setStageEnabled(name, want)) return want ? "on" : "off"
      }
      return root.stageEnabled(name) ? "on" : "off"
    }

    // omarchy-shell idle timeout <screensaver|standby|lock|suspend|hibernate> [seconds]
    function timeout(name: string, seconds: string): string {
      if (!IdleModel.isStage(name)) return "unknown stage: " + name
      if (String(seconds || "") === "") return String(root.stageTimeout(name))
      if (root.setStageTimeout(name, seconds)) return "ok"
      var bounds = root.stageTimeoutBounds(name)
      return "invalid timeout (" + bounds.min + " s to " + bounds.max + " s)"
    }

    // omarchy-shell idle screensaver  → screensaver now, even with the stage off
    function screensaver(): string {
      root.startScreensaver("ipc")
      return "ok"
    }

    function suspend(): string {
      root.suspendSystem("ipc")
      return "ok"
    }

    // omarchy-shell idle suspendThenHibernate <on|off|toggle|status>
    function suspendThenHibernate(action: string): string {
      var act = String(action || "status")
      if (act !== "on" && act !== "off" && act !== "toggle" && act !== "status") return "unknown action: " + act
      if (act !== "status") root.readSettingsNow()
      var state = root.suspendThenHibernate
      if (act !== "status") {
        var want = act === "toggle" ? !state : act === "on"
        if (root.setSuspendThenHibernate(want)) state = want
      }
      return (state ? "on" : "off") + (root.canSuspendThenHibernate ? "" : " (not available here, suspends instead)")
    }

    function hibernate(): string {
      if (!root.canHibernate) return "hibernation not available"
      root.hibernateSystem("ipc")
      return "ok"
    }

    // omarchy-shell idle standby  → monitors off now
    // omarchy-shell idle wake     → and back on
    function standby(): string {
      ipcStandbyTimer.restart()
      return "ok"
    }

    function wake(): string {
      root.wakeDisplays("ipc")
      return "ok"
    }
  }
}
