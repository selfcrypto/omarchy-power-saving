# omarchy-power-saving: where each thing is

Paths are relative to this file. Every symbol with its line number: `SYMBOLS.md` (generated,
grep it). This file says what each file is for and where to go for a kind of change.

## I want to change…

| What | Where | Also moves |
|---|---|---|
| When a stage fires, what it does | `Service.qml` (`syncMonitors`, `scheduleAwayStage`, `startIdleCycle`, `scheduleCycleStages`, `scheduleDeferredStages`) | README "Behaviour" |
| Suspend and hibernate never both on | `IdleModel.js` (`EXCLUSIVE`, `exclusiveSettings`), `Service.qml` (`mutateIdleConfig`, `setGatedStage`) | `tests/idle-model.test.js` |
| Which stage times are allowed | `IdleModel.js` (`GROUP_ORDER`, `timeoutBounds`, `MAX_TIMEOUT_SECONDS`, `cappedBounds`, `timeoutFromConfig`), `Service.qml` (`setStageTimeout`, `stageTimeoutBounds`, `timeoutWhenEnabled`) | `tests/idle-model.test.js`, `tests/service.test.js`, README "Order within a group" and "Configuration" |
| Reading the screensaver and Stay Awake flags, old answers against new requests | `Service.qml` (`screensaverFlag`, `stayAwakeFlag`, `probeFlag`, `flagProbeCurrent`, `flagProbeEnded`, `screensaverToggleWritten`, `stayAwakePersisted`, `reloadFile`) | the "flag probe" rows in `tests/service.test.js` |
| Switching a stage on or off, any settings action | `Service.qml` (`setStageEnabled`, `setGatedStage`, `setStageTimeout`, `setSuspendThenHibernate`; each reads first with `readSettingsNow`; `writeScreensaverToggle`, `readStayAwakeNow`) | the "settings action over a change on disk" rows in `tests/service.test.js` (a new action gets its row) |
| How a config write lands, writes close together, a `bar set` the host has not saved | `Service.qml` (`mutateIdleConfig`, `readShellConfigNow`, `noteHostEntry`, `adoptHostEntry`, `releaseHostEntry`, `writeHostEntry`, `addPendingWrite`, `addHostChange`, `pendingWrites`, `pendingSettleTimer`, `retryPendingWrite`, `applyShellConfigText`), `Panel.qml` (`handSettings`), `IdleModel.js` (`entryChanges`, `entryDiff`, `entryInEffect`, `pendingAfterLoad`, `pendingAfterRelease`) | `tests/idle-model.test.js`, `tests/service.test.js` |
| Config keys and their defaults | `Service.qml` (`default*Seconds`), `IdleModel.js` (`STAGE_KEYS`, `mergedStageConfig`; the entry's place in the bar: `BAR_SECTIONS`, `barEntrySettings`) | README "Configuration" |
| Monitor standby and wake (DPMS) | `Service.qml` (`standbyDisplays`, `wakeDisplays`, `requestDisplays`, `displaysStepDone`, `standbyOffCommand`, `handleStandbyUnconfirmed`, `ipcStandbyTimer`) | `tests/service.test.js`, README "Technical notes" |
| When a retry ends, for every stage | `Service.qml` (`cancelRetries`, `beginAttempt`, `attemptOpen`, `retryHeldOff`, `resetStageAttempts`) | the retry matrix in `tests/service.test.js` (a new stage or transition gets its row) |
| A stage switched or retimed during an absence | `Service.qml` (`stageSwitched`, `stageRetimed`, `restartStage`, `lockRestarted`, `userActive`; a cycle not started yet: `syncMonitors`, `beginIdleCycle`) | the restart matrix and the "standby-only absence" tests in `tests/service.test.js` |
| Lock confirmation and its retries | `Service.qml` (`lockCommand`, `lockedCheck`, `lockSystem`, `handleLockExit`, `scheduleLockRetry`, `retryLock`, `lockRetrySeconds`) | `tests/service.test.js`, README "Lock" |
| Suspend and hibernate, a refused call and its retries | `Service.qml` (`sleepCall`, `sleepSystem`, `handleSleepExit`, `sleptSince`, `sleptSinceCall`, `sleepHelperOutlived`, `retrySleep`, `sleepRetrySeconds`) | `tests/service.test.js`, README "Suspend" and "Technical notes" |
| Screensaver launch and its retries | `Service.qml` (`terminalScreensaverCommand`, `nativeScreensaverCommand`, `nativeLaunchWait`, `handleScreensaverLaunchExit`, `retryScreensaver`, `stageRetrySeconds`) | `tests/service.test.js`, README "Screensaver" |
| Native screensaver (Omarchy 4.6) or terminal one (4.5) | `Service.qml` (`nativeScreensaverPath`, `screensaverModeProbe`, `applyScreensaverMode`, `relaunchInOtherMode`, `nativeScreensaverUp`, `handleNativeScreensaverExit`, `nativeScreensaverStopCommand`, `stopScreensaver`) | `tests/service.test.js`, README "Technical notes", `docs/status.md` live check |
| Commands the service runs, their time limits, own-action grace | `Service.qml` (`runProcess`, `helperSeconds`, `helperSupervisor`, `processExited`, `ownActionRunning`, `ownActionTimer`) | `tests/service.test.js`, README "Technical notes" |
| An IPC call | `Service.qml` (`IpcHandler`, target `idle`) | README "IPC" |
| The schedule at the top of the panel | `IdleSchedule.qml` | |
| A stage row, the hero, the footer | `Panel.qml` (`StageRow`, `KeyCap`, `PanelHero`) | `preview.png` |
| A panel key | `Panel.qml` (`keyCatcher`) | README "Keys in the panel", footer in `Panel.qml` |
| The minutes stepper | `MinutesField.qml` | |
| A switch and its colors | `AccentSwitch.qml` | |
| The bar icon and its tooltip | `Panel.qml` (`BarIconButton`) | |
| Marketplace text or version | `manifest.json` | `docs/runbooks/release.md` |

## Files

| File | Role |
|---|---|
| `Service.qml` | Loaded once by the shell: idle monitors, stage timers, screensaver, DPMS standby, lock, suspend, hibernate, stay awake, config writes, IPC |
| `Panel.qml` | Bar icon and panel, one per monitor; reads and calls the service only, and hands it the entry the bar injects |
| `IdleSchedule.qml` | The stages as dots in firing order; a click switches a stage |
| `MinutesField.qml` | Minutes spin box with −/+ buttons and key-by-key digit entry |
| `AccentSwitch.qml` | On/off switch of the panel: stock size, accent track when on |
| `IdleModel.js` | Pure helpers: config parsing, stage order and bounds, summaries |
| `tests/idle-model.test.js` | Stage bounds, clamping, summary order, config writes before a reload |
| `tests/service.test.js` | `Service.qml` run headless through its own functions and bindings; skipped without quickshell |
| `tests/service-harness.js` | Builds that headless service from `Service.qml` with inert processes, monitors and file views (`realConfig`, `realFlags` use the real ones on temp files; `hostSet`, `hostUnset`, `addPanel`, `removePanel` play `omarchy bar set` and the bar) |
| `manifest.json` | Plugin id, version, marketplace descriptions, entry points |
| `preview.png` | Marketplace image, 1920×960, made from a screenshot of the panel |
