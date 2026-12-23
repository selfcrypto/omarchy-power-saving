# Decisions

Append-only. One entry per decision a future session would otherwise re-litigate or silently
contradict. Newest last. Navigate by grepping titles or the index; never read this file in full.

Format:

```
## YYYY-MM-DD · short title
**Decision.** What was decided.
**Why.** The reason, briefly. Who asked, if someone did.
**Alternative rejected.** What was not chosen, and what it would have cost.
```

Titles are never changed once cited from another file.

## Index

- `Stage order within a group` · `CLAUDE.md`, `MAP.md`
- `Panel keys: standby on release, lock on k` · `CLAUDE.md`

## 2026-09-04 · Standby drives DPMS itself
**Decision.** The standby stage calls Hyprland's dpms dispatcher on its own idle monitor.
**Why.** Omarchy has no monitor standby; the lock screen's "blank" only lowers one monitor's brightness.
**Alternative rejected.** Reusing the lock blank: one monitor, backlight only.

## 2026-09-04 · Suspend through logind over D-Bus
**Decision.** Suspend is `busctl` to logind, never `systemctl`.
**Why.** The marketplace scanner reads any `systemctl` mention as service management, which blocks a standard-installation listing.
**Alternative rejected.** `systemctl suspend`: same call, failed the scan.

## 2026-09-04 · Panel keys: standby on release, lock on k
**Decision.** The panel has its own key catcher. `o` and `r` run on key release; lock is `k`.
**Why.** `misc.key_press_enables_dpms` woke the monitors on the release of the key that turned them off. The stock catcher turns lowercase `l` into a cursor move.
**Alternative rejected.** Stock `PanelKeyCatcher`: press only, no `l`.

## 2026-09-09 · Settings live on the plugin's bar entry
**Decision.** Stage settings are written to this plugin's entry in `shell.json`; the stock `idle` block is only read.
**Why.** Since Omarchy 4.0.3 a third-party plugin can only write its own bar entry.
**Alternative rejected.** `mutateShellConfig`: reserved for full-bar plugins.

## 2026-10-02 · Stages count from when the user went idle
**Decision.** Idle monitors only mark when the user went idle; stages run on timers from that moment.
**Why.** Hyprland resets idle monitors when the screensaver or lock opens, which pushed later stages back and cancelled standby.
**Alternative rejected.** One idle monitor per stage: reset by the service's own actions.

## 2026-10-14 · Minutes field without an editable text control
**Decision.** The minutes box shows a plain `Text` and takes digits key by key.
**Why.** Marketplace review of 1.4.4 (#11121): letters must reach the panel's shortcuts while the field has focus.
**Alternative rejected.** `TextInput`: swallows panel keys.

## 2026-10-22 · Stage order within a group
**Decision.** While both are on, the screensaver may not come after standby and lock may not come after suspend; equal times are allowed. The service rejects an out-of-order timeout, the steppers stop at the neighbour, and switching a stage on moves its time into range with a note in the panel. Times written to `shell.json` by hand are used as they are.
**Why.** Kike asked that a step's waiting time never be lower than the previous one. Per group, because the defaults put lock (5 min) before standby (10 min) and that order is valid.
**Alternative rejected.** One chain 1 to 4: rejects the defaults and forbids locking before the monitors go off.

## 2026-10-22 · Schedule-first panel shared with WireGuard
**Decision.** The panel opens with the stages as dots in firing order (`IdleSchedule.qml`), evenly spaced; rows are one line with a key cap and a −/+ stepper. The same language (hero, one live card, grouped rows, key-cap footer, theme accent) is used in `omarchy-wireguard`.
**Why.** Kike found the panel plain next to the top marketplace plugins, which each have one visual tied to their subject. Codex (gpt-6-astra) reached the same proposal independently.
**Alternative rejected.** A timeline to scale: short stages bunch up when suspend is far out; the labels carry the minutes.

## 2026-10-22 · Marketplace preview from a real screenshot
**Decision.** `preview.png` is 1920×960: name and three plain lines on the left, a screenshot of the panel on the right, cropped to its border.
**Why.** Matches the layout of the best marketplace previews without showing anything that is not the real panel.
**Alternative rejected.** An HTML mock-up of the panel: drifts from the real one.

## 2026-10-22 · Cancelling the idle cycle keeps the screensaver tracked
**Decision.** `cancelIdleCycle` no longer forgets the screensaver windows; they are forgotten when they close or when the service closes them (`stopScreensaver`, standby, lock).
**Why.** Stay awake switching on while the screensaver was up (Claude's hooks did it every few minutes) cancelled the cycle and forgot windows that stayed on screen. Mouse movement then woke the monitors but left the screensaver, which only a key press closed. The next cycle's launch found it running and added nothing. Reported by Kike twice on 2026-10-22.
**Alternative rejected.** Closing the screensaver when stay awake switches on: hides it from someone who is away for no reason the user caused.

## 2026-10-23 · A standby or suspend change keeps the away state
**Decision.** When only the standby or suspend monitor is re-armed (switched or retimed), the away state is kept and those two stages are rescheduled from `awaySince`. The away state still ends when the cycle monitor changes or nothing is armed.
**Why.** Ending it left the screensaver/lock cycle running with nothing to cancel it: input only closed the screensaver, and the lock fired minutes later while the user was at the machine. Seen on 2026-10-23 when the Claude hook switched suspend on during an idle cycle; any config write does the same.
**Alternative rejected.** Cancelling the cycle with the away state: a config write while the user is away would put the lock back by a full cycle.

## 2026-10-23 · Hibernate is a stage of its own
**Decision.** Hibernate is a fifth stage in its own panel section, with switch, minutes stepper, key `5`, run-now key `h` and a schedule dot. It calls logind's `Hibernate` after locking, and is shown and armed only when `CanHibernate` answers `yes`.
**Why.** Kike asked for hibernation as a section with the same rules as the others. A mode chooser under the suspend row (suspend / then hibernate / hibernate) was built first and rejected as looking botched.
**Alternative rejected.** The mode chooser. Astra (gpt-6-astra) suggested putting Hibernate in the System section; Kike asked for its own section.

## 2026-10-23 · Screensaver windows open at start are adopted
**Decision.** At start the service reads `hyprctl clients -j` once and tracks any `org.omarchy.screensaver` window already open.
**Why.** A shell restart under a running screensaver (Claude restarted it for a live check while Kike was away) left the window untracked: input did not close it, the next cycle's launch found it running and added nothing, and the restarted bar was drawn over it.
**Alternative rejected.** Closing it at start: the user may still be away.

## 2026-10-23 · Suspend and hibernate exclusive; then hibernate as a suspend switch
**Decision.** Switching suspend or hibernate on switches the other off in the same write, keeping both times; both on by hand means hibernate wins. Lock comes no later than hibernate, as with suspend. Suspend-then-hibernate is a switch under the suspend row (`suspendThenHibernate`), shown where logind can, captioned "Timing managed by system"; the schedule notes "then hibernate" on the suspend stop.
**Why.** With both on only the earlier ever fires: the machine is asleep when the later time comes. The suspend-to-hibernate delay is systemd's (`HibernateDelaySec=`, battery alarms, `HibernateOnACPower=`), root only, so the plugin cannot show an exact time. Astra's (gpt-6-astra) recommendation, accepted by Kike.
**Alternative rejected.** Hibernate later than suspend meaning suspend-then-hibernate: changes the suspend call by moving a time, and shows a time the plugin cannot keep.

## 2026-10-23 · The hibernate delay is shown, not set
**Decision.** Under the "Then hibernate" switch the panel shows when systemd will hibernate, read from `systemd-analyze cat-config systemd/sleep.conf` (`HibernateDelaySec=`, `HibernateOnACPower=`) and whether there is a battery. Changing it is documented in the README as a root drop-in.
**Why.** Kike could not see after how long it hibernates. The plugin runs as the user and the logind call takes no delay.
**Alternative rejected.** A stepper writing the drop-in through a root prompt: a plugin writing `/etc`, likely refused by the marketplace security review.

## 2026-10-23 · The panel explains itself
**Decision.** The schedule line says what fires next ("Next: Screensaver after 2 min idle") with "Times count from your last activity" under the stops; suspend and hibernate rows say what they do when on; switch tooltips say when turning one on turns the other off; minutes fields show their range and the stage limiting it; the footer notes that apps can delay idle actions and when hibernation is unavailable; run-now tooltips say they work while paused. The then-hibernate row is "↳ Hibernate after", under the suspend name with systemd's delay in a greyed stepper-sized box ("2 h", "45 min / battery") and, on hovering the box, where it comes from and how to change it.
**Why.** Kike found the plugin's information scarce. Astra (gpt-6-astra) ranked what a user cannot learn from the panel; Kike asked for it where better, and for "Then hibernate after".
**Alternative rejected.** An "Idle for 8 min" countdown: the panel opening is activity, so it would never show. Naming the inhibiting app: the service does not know it. Replacing the hero's stage count with "Automatic stages on": the count says more. Captions under the suspend and hibernate names ("Locks, then suspends"): pushed the row's controls out of the card, and Kike found them pointless.

## 2026-10-24 · Every config write keeps the stage rules
**Decision.** `mutateIdleConfig` passes each new entry through `IdleModel.exclusiveSettings`: suspend and hibernate both on becomes hibernate only (where the system can hibernate), and "Hibernate after" goes off while suspend is off. Hibernate counts as off where logind cannot hibernate.
**Why.** A config edited by hand with both on left a stale `suspendEnabled` that bounds ignored and that came back when hibernate went off, out of order with lock. Found by a Claude review of the branch.
**Alternative rejected.** Fixing each switch path: misses timeouts and any write added later.

## 2026-10-24 · 1.6.0 replaces 1.5.0 in #12622
**Decision.** 1.5.0 was never approved, so #12622 was retitled to 1.6.0 and pointed at the 1.6.0 commit instead of waiting to publish 1.5.0 first. Tag `v1.5.0` stays where it was.
**Why.** Kike: publishing an old version and then this one makes no sense.
**Alternative rejected.** A second `[Verify]` issue after 1.5.0's approval.

## 2026-10-24 · No sudo in the README
**Decision.** The README gives the hibernate delay drop-in as a file path and its content, not as `sudo` commands.
**Why.** The marketplace security baseline flags any `sudo` or `pkexec` line, README included, and asks for a manual review. Seen on #12622 for 1.6.0.

## 2026-10-24 · Panel notes behind an ⓘ in the hero
**Decision.** "Apps can delay idle actions" and "Hibernation unavailable" are the tooltip of an ⓘ left of the main switch, not a footer line.
**Why.** Kike: the footer note was misaligned and took a whole line.

## 2026-11-22 · Switches use the accent when on
**Decision.** The panel draws its own switch, `AccentSwitch.qml`: size and off look of the shell's `ToggleSwitch`, solid accent track and a knob in the popup background color when on.
**Why.** Kike: the switches showed only a grey fill when enabled and he wants that fill in the theme accent. The stock switch takes its on color from the theme's `selected-color`, and the generated `shell.toml` of every theme writes it as the foreground hex at 0.18 alpha, so no property passed from outside changes it.
**Alternative rejected.** Passing the accent as `foreground` to the stock switch while checked: tried first, no effect, the hex in `shell.toml` wins. Setting `selected-color` in the user's `shell.toml`: changes every control of the shell and only on that machine.

## 2026-11-22 · Preview switches redrawn, not recaptured
**Decision.** For the accent switch, `preview.png` keeps the earlier capture and only its on switches were redrawn in place (accent `#7aa2f7` track, `#1a1b26` knob, the capture's Tokyo Night colors, same size and position).
**Why.** Nothing else in the panel changed, and a new capture needs the old theme and the demo state again.
**Alternative rejected.** A full recapture: same picture, at the cost of a theme switch and demo setup on Kike's desktop.

## 2026-12-04 · Config writes build on the last entry written
**Decision.** `mutateIdleConfig` keeps every entry it wrote that the file has not shown yet (`pendingEntries`). The newest is the entry in effect for reads and for the next write. A reload that shows one of them drops it and the older ones; a reload that shows none of them is an outside edit, and the file wins, unless it still shows the entry from before the writes (see "A pending write stays until the file shows it, and is issued again").
**Why.** The host replaces the whole entry on each write and the plugin sees the file only after an async reload, so a second write in that window started from the old entry and undid the first. Raised by the marketplace review of 1.6.1, listed since the Fable review of 2026-10-22.
**Alternative rejected.** A queue with one write in flight: every caller checks bounds and answers from current state synchronously (panel, IPC), so queued writes would need re-evaluation and async answers, and reads would stay stale until the reload.

## 2026-12-04 · Service tests run Service.qml headless
**Decision.** `tests/service-harness.js` builds a Quickshell file from `Service.qml`'s own properties, functions, timers and change handlers, with processes, idle monitors and file views replaced by inert objects and a fake host writer, and runs it offscreen with a temp HOME. `tests/service.test.js` holds the tests; they are skipped where `quickshell` is not installed.
**Why.** The pure helper tests passed while `setGatedStage` lost its "moved to" notice (Codex review of `fix/settings-write-race`). Taken from Codex's reproduction script.
**Alternative rejected.** Loading `Service.qml` whole: it needs the shell's `qs.*` imports and starts real processes and file watchers.

## 2026-12-04 · A pending write stays until the file shows it, and is issued again
**Decision.** When the first of a run of writes is issued, `mutateIdleConfig` records the entry the file shows then (`pendingBaseline`). Each reload of `shell.json` is compared with the pending list (`IdleModel.pendingAfterLoad`): the newest entry clears the list; an earlier one drops it and the older ones and becomes the new baseline; the baseline keeps everything pending, since the write has not landed yet; anything else is an outside edit and the file wins. `pendingSettleTimer` (2 s after the last write or retry) issues the newest entry again through `updateEntryInline` (`retryPendingWrite`); after 3 retries with no reload showing it, the list is cleared, the file is read again and wins, and `config-unconfirmed` is logged. Replaces "Pending writes settle 2 s after the last one", whose settling reload made the file win whatever it showed.
**Why.** The host updates its own copy at once but writes the file asynchronously (`FileView.setText`, atomic). With a write slower than 2 s the settling reload read the old file, dropped the pending entry, and the next write was built from it: lock on, slow write, standby on at 2.4 s wrote `lockEnabled: false` and lock stayed off for good (second Codex review of `fix/settings-write-race`, reproduced with a delayed writer). A reload equal to the baseline is the one case a slow write and an outside edit look the same; keeping the write pending there loses nothing, because the retry makes the file and the service agree. The same holds for a file showing an earlier pending entry again: the later entry is issued again and lands, so an editor that restores the earlier entry while a later write is on its way is overwritten, where the settling reload let it win. The retry is safe to repeat: the write replaces the whole entry, the real host answers false without writing while its copy already holds it, and writes again when its copy was replaced by a reload. 2 s: the host's write and the watcher's reload take milliseconds and the panel's commit pause is 400 ms. 3 retries: the file wins 8 s after a write it never showed, long past any disk write that is going to land; a write that lands even later shows in the next reload, and the service follows the file again.
**Alternative rejected.** A longer settle timeout: a slower write still loses the change. A save acknowledgement from the host: `updateEntryInline` returns before the file is written and the host offers no write signal to plugins.

## 2026-12-04 · Stage timeouts end at 24 h
**Decision.** `IdleModel.MAX_TIMEOUT_SECONDS` is 86400 (24 h). The IPC `timeout` call and the panel refuse more (`stageTimeoutBounds` always has it as the upper end, so the IPC answer is "invalid timeout (10 s to 86400 s)"), and a larger value in `shell.json` reads as 24 h (`timeoutFromConfig`).
**Why.** Timeout properties and `Timer.interval` are signed 32-bit: `timeout lock 4294967296` was accepted and read back as 0, and seconds times 1000 overflowed past about 24.8 days. Found by the Codex review of `fix/settings-write-race`, also on main. 24 h is the panel's existing 1440-minute limit, longer than any sensible idle stage, and 86 400 000 ms is 4% of the int32 range.
**Alternative rejected.** Scheduling long waits in chunks: complexity for timeouts nobody sets. A file value above the limit falling back to the default: a 30-hour hibernate would become 1 h; clamping keeps it the latest stage and keeps the group order.

## 2026-12-04 · A running cycle keeps its deadlines through config changes
**Decision.** Screensaver and lock of a running cycle are timed from `awaySince`, like standby, suspend and hibernate (`scheduleCycleStages`). Any change of their switches or times reschedules them; a deadline already past fires on the next tick. A re-armed cycle monitor no longer ends the cycle or the away state while the user is away; only the cycle going off (both stages off, stay awake) or nothing armed ends them. Replaces the cycle-monitor part of "A standby or suspend change keeps the away state".
**Why.** Turning lock on during a cycle never scheduled it: the desktop stayed unlocked past the lock time while status said on (Codex review of `fix/settings-write-race`, also on main). Firing a past deadline at once is what the stage promised: the user has been idle all along, since the watch monitor ends the away state on any input. With the user present no cycle runs, so a panel change starts nothing.
**Alternative rejected.** Restarting the timers from the moment of the change: a lock turned on after 20 idle minutes would wait its full time again. Ending the cycle when the cycle monitor is re-armed (the old rule, from before the watch monitor): it put the lock back by a full cycle and stopped standby and suspend.

## 2026-12-04 · DPMS steps run one at a time, the last request wins
**Decision.** Standby is two steps, the screensaver cleanup and then the DPMS off, each its own run of `standbyOffProcess`; wake is one DPMS on step in `standbyOnProcess`. Only one step is in flight (`displaysStep`). A request while it runs records the state wanted (`displaysWanted`); when the step ends that state is applied, and a cleanup whose off is no longer wanted skips the dispatch.
**Why.** Off ran as cleanup plus dispatch in one shell and on in another, so a wake during the cleanup (up to 3 s) dispatched on first and the old off switched the monitors off after it: dark monitors with `standbyActive` false. Stay awake or switching standby off during the cleanup did the same. Codex review of `fix/settings-write-race`, also on main.
**Alternative rejected.** Killing the cleanup on a wake: the screensaver may be half closed, and its exit is what re-applies monitor state. Running the off and then the on: the monitors blink off for a wake that came before they went dark.

## 2026-12-04 · Every helper has a time limit
**Decision.** `runProcess` runs each command as `timeout -k 2 <limit> bash -lc …` (inside `helperSupervisor` since "A timed-out helper's process group is dead before it counts as ended"), with the limit by label in `helperSeconds` (screensaver launch 30 s, lock 20 s, monitor steps 10 s, wake 30 s, suspend and hibernate 120 s, others 30 s). `timeout` ends the whole process group; the exit (124 or 137) is logged as `process-timeout` and ends the own-action hold on activity. The 1.5 s grace after an own action no longer restarts while a helper runs: the helper's run holds activity off on its own, bounded by its limit, and its exit starts the grace again. `helperSeconds` is the one place to change for a helper meant to stay up (limit 0); such a helper must also leave `ownActionRunning`.
**Why.** A helper that never returned (screensaver launch, its `omarchy-shell lock isLocked` call, standby cleanup, lock) kept every input read as the service's own action, so the user could not end the away state while the lock timer still ran (Codex review of `fix/settings-write-race`, also on main). `timeout` kills the children too (checked under Quickshell: exit 124, no `sleep` left), which a signal from QML to `bash` would not. The limits are several times the real commands: the launcher waits up to 5 s per monitor for its window, the cleanup has its own 1 s and 2 s waits, busctl gives up after 25 s. Omarchy 4.6's launcher will stay up until the screensaver is dismissed; that change is a separate task.
**Alternative rejected.** A QML watchdog timer per process: kills only `bash`, leaves the hung child, and needs a timer per helper. One limit for all: either too short for suspend or too long for the monitor steps.

## 2026-12-04 · An overdue stage waits for the own-action check
**Decision.** `scheduleAwayStage` does not start a stage whose deadline is already past while an own action runs or its 1.5 s grace is pending (`ownActionRecent`): it sets `overdueDeferred` and logs `stage-deferred`. When `ownActionTimer` has run its input check with no helper running, `scheduleDeferredStages` schedules screensaver, lock, standby, suspend and hibernate again: the user's return has ended the away state and they stop, otherwise the overdue ones fire on the next tick. Applies to every stage, cycle or away. Narrows "A running cycle keeps its deadlines through config changes", where a past deadline fired on the next tick unconditionally.
**Why.** Input during an own action's grace is ignored and left for the grace's end check, so `away` can still be true for a user who is back. Turning lock on with its deadline already past then locked them within 1 ms, before the check (second Codex review of `fix/settings-write-race`: screensaver launch, the user keeps moving the mouse, lock switched on inside the grace). The reschedule runs on the next tick after the timer handler, where `ownActionTimer` still counts as running.
**Alternative rejected.** Checking the watch monitor in the stage timers: the watch monitor only reports the step from idle to active, which the grace already swallowed, and its idle state alone does not say whether the activity was the user or the own action. Deferring every stage that comes due during a grace, not only overdue ones at scheduling: changes the timing of normal cycles for a case nobody reported.

## 2026-12-04 · A timed-out helper's process group is dead before it counts as ended
**Decision.** `runProcess` starts `sh -c helperSupervisor sh <limit> <command>`. The POSIX sh wrapper runs `timeout -k 2 <limit> bash -lc <command>` in the background and waits for it. When `timeout` exits 124 or 137, the wrapper polls the group with `kill -0 -- -<pid>` every 0.1 s, and after 2 s sends `kill -KILL -- -<pid>` to whatever is left, then exits with `timeout`'s code. Quickshell reports the helper running until the wrapper exits, so `ownActionRunning` and the process-timeout log follow the cleanup.
**Why.** `timeout` returns as soon as the shell it runs dies: with a descendant that ignores TERM it never reaches its KILL, and the descendant could run a late lock or screensaver after the service took the user's return (second Codex review of `fix/settings-write-race`, reproduced with a TERM-ignoring child writing a file at 4 s). `timeout` leads its own process group (no `--foreground`), so its pid is the group id, and the kernel does not hand that id out again while a member of the group lives; KILL is sent only right after `kill -0` found a member. The 2 s are the same grace `-k 2` gives.
**Alternative rejected.** A separate cleanup `Process` started from the exit handler: the helper would count as ended before the cleanup ran, and the pid has to be kept from the start. A wrapper that is itself the group leader (`setsid`): `kill -KILL 0` would kill the wrapper too, and the exit code would be lost.

## 2026-12-04 · Native screensaver of Omarchy 4.6 beside the terminal one
**Decision.** One release serves 4.5 and 4.6. The service tests `/usr/lib/omarchy-screensaver/omarchy-screensaver` with a one-shot `test -x` (`screensaverModeProbe`, command `nativeScreensaverCheck`) at start and each time the user goes away (`enterAway`); the IPC status shows `screensaverMode` (`unknown` until the first answer, then `terminal` or `native`). A change while a screensaver is up waits for the next probe. Missing or not executable: the terminal path, its window tracking, stop command and launcher limit exactly as before. Native (all gated on `nativeScreensaver`):
- the screensaver is up while its launcher runs (`nativeScreensaverUp`); no window or layer tracking
- the launcher has no time limit (`helperLimit`, the one exemption) and is not in `ownActionRunning`; only the launch's 1.5 s `markOwnAction` grace holds activity off
- the launcher's exit with the user away and the cycle monitor active is the user back (`handleNativeScreensaverExit` calls `userReturned`, even inside the launch grace); an exit with the user still idle changes nothing; an exit after a stop by the service, the lock or a sleep (`screensaverStopExpected`) changes nothing
- stopping it is `omarchy-system-lock`'s own block (`nativeScreensaverStopCommand`: `pkill -f "[/]usr/lib/omarchy-screensaver/omarchy-screensaver"`, 1 s `pidwait`, KILL, cursor restored), used by `stopScreensaver` (which also ends the launcher's shell) and by the standby cleanup step ahead of the DPMS off
- the watch monitor stays armed while it is up, so input the overlay never sees (a media key) closes it, also after Stay Awake
- launch grace end with the cycle monitor active is the user back; a lock deadline inside the grace with the cycle monitor active is the user back, not a lock
Stay Awake does not close the screensaver in either mode ("Cancelling the idle cycle keeps the screensaver tracked"); the next input does, with the native command.
**Why.** On 4.6 the screensaver is a layer surface (namespace `org.omarchy.screensaver`), so window tracking saw nothing, the stop never ran, standby left it up, and the launcher, which now `exec`s the binary and runs until dismissed, held every input as an own action and would have been killed at its 30 s limit. Copied from stock rc3 (`v4.6.0-rc3`): `shell/plugins/services/idle/Service.qml` :155-166 (`userReturned`, `handleScreensaverExited`, from 5c3303b84), :298-303 (lock inside the grace, a87ab405c), :306-313 (grace end, c1e9e5ccc), :322-325 (pkill form); `bin/omarchy-system-lock` (stop block, fdbe182d3); `bin/omarchy-launch-screensaver` (`exec`, fdbe182d3); e3a5298c7 (no window tracking). The cycle monitor stands in for stock's `idleMonitor.isIdle`. Unproven: written and tested headless on 4.5.0 only; it needs a live run on 4.6.0 (`docs/status.md`).
**Alternative rejected.** Detection by Omarchy version: breaks on backports and custom installs. Layer tracking through `openlayer`/`closelayer` events: the events carry only the namespace, one per monitor, and stock rc3 does not use them. A FileView on the binary: reads the whole file and cannot see the executable bit. Closing the screensaver on Stay Awake: rejected on 2026-10-22, and the overlay closes itself on any input.

## 2026-12-05 · Config writes start from shell.json read at the moment of the write
**Decision.** `mutateIdleConfig` and `retryPendingWrite` read `shell.json` synchronously (`readShellConfigNow`: `reload()` then `waitForJob()`, whose load runs `applyShellConfigText` before it returns) and build the entry from it with the keys of the pending writes on top. A pending write is kept as the keys it set (`IdleModel.entryChanges`: `{ changes, before }`) instead of a whole entry. `pendingAfterLoad` works key by key: the newest value shown means the key landed, an earlier value means it is in transit, any other value is an outside edit and the file wins for that key only. Replaces the whole-entry model of "Config writes build on the last entry written" and "A pending write stays until the file shows it, and is issued again" (retry count, 2 s settle and the 3-retry limit stay).
**Why.** Marketplace review of 1.6.2: a lock or sleep change made with `omarchy bar set` and already on disk was overwritten by the next panel write, because the write came from the watcher's cached copy or resent the whole entry first sent. Reproduced on main with the headless harness: the file ended with the old `lockEnabled`.
**Residual.** The host offers plugins only `updateEntryInline(id, settings)`, which replaces the whole entry from its in-memory copy (checked on Omarchy 4.6.0), and writes the file asynchronously (`FileView.setText`). A change the host accepted in memory and has not written yet (milliseconds) is invisible to the read and can still be overwritten. Between the read and the call nothing else runs: both are in one JS turn on the shell's thread.
**Alternative rejected.** Reading the host's `barConfig` snapshot as well: it is fresh at once after `omarchy bar set` (the registry emits `pluginsChanged` again after the change) but lags one write after this plugin's own writes, and nothing says which of snapshot and file is newer. A host API for a per-key write: not offered to plugins.

## 2026-12-05 · The lock stage is done only when the lock is confirmed
**Decision.** The lock helper runs `omarchy-system-lock`, then asks `omarchy-shell lock isLocked` every 0.25 s for up to 5 s and exits 0 only on "true", 4 otherwise (`lockCommand`). `handleLockExit` retries anything but 0 during the same absence after 5, 15 and 30 s (`lockRetrySeconds`, `lockRetryTimer`) while the cycle and lock stage are on; a retry first checks `isLocked`. After the fourth attempt it logs `lock-failed` and sends a notification. The user's return, a new absence, suspend and hibernate stop the retries.
**Why.** Marketplace review of 1.6.2: the stage was marked done (`cycleDoneThisAway`, cycle ended) before the lock was confirmed, so a refusal or timeout left the desktop unlocked for the rest of the absence. `omarchy-system-lock` itself exits 0 when the lock plugin answers "failed" or "missing-pam", so the exit code alone could not tell.
**Sleep stages.** Unchanged: they run `omarchy-system-lock` before the logind call, and Omarchy's `omarchy-sleep-lock.service` locks under a logind delay inhibitor and waits for a secure lock before sleep, so they do not depend on the lock stage.
**Alternative rejected.** Retrying without a limit: a lock plugin that always refuses (no PAM config) would run the lock every few seconds all night. Reading the facade's `sessionLocked`: present in 4.6.0, not known on older hosts; the IPC call is what the screensaver launch already uses.

## 2026-12-23 · Every stage is done only when its helper confirms it
**Decision.** Extends "The lock stage is done only when the lock is confirmed" to the other stages. A stage's fired flag only means started; its retry timer handles an unconfirmed one, during the same absence and with the stage still on. Stages started by hand are not retried. A failure after the last retry is logged, without a notification.
- Standby: the off step reads `/sys/class/drm/*/dpms` for up to 2 s and exits 4 while a connected and enabled connector is on. `standbyActive` and `lastStandbyAt` are set on exit 0. Retries after 5, 15 and 30 s
- Suspend and hibernate: the away state ends on exit 0 (logind accepted) or after a real sleep, not before the call. A refusal runs `lockSystem("lock-retry")`, schedules standby again (the wake ahead of the call undid it) and retries after 1, 5 and 15 min
- Screensaver: the helper exits 4 when the launcher fails or leaves no window. Retries after 5, 15 and 30 s, not when the cycle monitor saw activity
**Why.** Same defect the marketplace review of 1.6.2 found in the lock: a stage marked done first, so a refusal lasted the whole absence.
**Real sleep.** The helper can exit 124 after a resume, so its code alone cannot tell. `sleptSinceCall` compares the wall clock with `sleepClock` (Quickshell `ElapsedTimer`, monotonic, stands still during a sleep): over 1 s apart is a sleep. Checked at the exit, at the retry (a sleep by the menu or the lid) and on input. A wall clock moved forward reads as a sleep, which only costs a retry.
**Own action.** The sleep helper is now in `ownActionRunning`, because the lock screen it brings up reads as input and would end the away state before the refusal. After a real sleep input counts as the user even while the helper runs.
**Not covered.** A sleep logind accepts and the kernel or a driver then aborts counts as done.
**Alternative rejected.** Never retrying after 124: a hung call without a sleep would again last the whole absence. `/sys/power/suspend_stats`: not known to count hibernation. The sleep retry delays of the other stages: what blocks a sleep lasts minutes, and each try lights the monitors. Confirming the screensaver from its windows alone in QML: the native one of Omarchy 4.6 has none.

## 2026-12-23 · An idle suspend or hibernate never allows a password prompt
**Decision.** A sleep call made by an idle stage or its retry runs `busctl --allow-interactive-authorization=no call … Suspend b false` (`sleepCall(label, automatic)`). The panel and IPC calls keep `b true` and busctl's default, so a person asking for it can still authorize it.
**Why.** With a block inhibitor held, logind checks polkit's `suspend-ignore-inhibit`, which needs an admin password. A prompt with nobody at the keyboard waits on a locked screen, and with the retries up to four times per absence. Refused at once, the call exits 1 and `handleSleepExit` tries again after 1, 5 and 15 min, by when the program may have let go.
**Both switches are needed.** logind's `bus_verify_polkit_async_full` (systemd 262, `src/shared/bus-polkit.c`) allows the prompt when either the argument or the message header does, and busctl sets the header by default. `b false` alone changes nothing.
**Not run.** No sleep call was made. Read in the systemd source; the option was only tried on `CanSuspend`.
**Alternative rejected.** `SuspendWithFlags`: same check, and newer than the plain call. Asking `CanSuspend` first: one more call with a gap before the real one.

## 2026-12-23 · The native screensaver launch is confirmed on screen
**Decision.** Joins "Native screensaver of Omarchy 4.6 beside the terminal one" with "Every stage is done only when its helper confirms it".
- Native helper (`nativeScreensaverCommand`, `nativeLaunchWait`): starts the launcher, reads `hyprctl layers` every 0.25 s until the layer is there, then only waits for the launcher. No time limit applies to a screensaver on screen
- Nothing on screen after 15 s: the launcher is ended and the helper exits 4. While hyprctl does not answer, nothing is ended
- Launcher exit other than 0, or 0 with nothing shown, no lock and no other screensaver up: exit 4. The cycle tries again after 5, 15 and 30 s
- Exit with the user active is a dismissal whatever the code, and exit 0 with the user idle changes nothing. Neither is tried again, and `retryScreensaver` does nothing while one is up
- Exit 5 is a helper of the wrong kind (screensaver package installed or removed under a running shell): nothing was launched, and `relaunchInOtherMode` launches in the other mode without using up a retry
- Input also stops a screensaver the cycle found already up (`screensaverStartedThisCycle`), as stock's `userReturned` does
**Why.** The 30 s limit of 1.6.2 killed the native screensaver, and the retries of 1.6.3 would have started it again three times. Without any limit a launcher hung before drawing (its `walker -q` call has no timeout) would have stayed "up" and blocked every later launch.
**Checked against 4.6.2.** The stock idle service, `omarchy-system-lock` and `omarchy-launch-screensaver` are byte for byte those of v4.6.0-rc3. The binary is omarchy-screensaver 1.3.1 (source read): exit 0 when dismissed, on TERM, and when it declines (locked, or any process with its layer namespace on the command line, which is why no helper contains that name); 1 with the toggle off or on an error.
**Not covered.** Headless and with fake launchers only, no live run yet (`docs/status.md`).
**Alternative rejected.** Layer events in QML instead of polling: they carry only the namespace, one per monitor, and the poll ends within a second of a normal start. A long limit instead of none: it would still kill a screensaver left up overnight.

## 2026-12-23 · A retry belongs to its attempt
**Decision.** Extends "Every stage is done only when its helper confirms it". A stage that starts during an absence records its attempt (`beginAttempt`: the absence and both clocks). A failed helper schedules a retry, and a due retry runs, only while that attempt is open (`attemptOpen`): same absence, no real sleep since. `cancelRetries` stops the timers and forgets the attempts, and every transition calls it:
- `userReturned`, stay awake and the cycle going off, through `cancelIdleCycle` and `endAway`
- a new absence, through `enterAway`
- a suspend or hibernate call, for all stages. A refused one starts the lock again from `handleSleepExit`, and the exit of a lock helper from before the call then counts again
- a stage switched off. Its fired flag is cleared too, so on again in the same absence it starts over. The lock, whose cycle runs once per absence, is taken up by its retry timer unless it was confirmed (`lockConfirmedThisAway`)
**Also.** Lock and standby retries due during an own action wait for its activity check, as the sleep retry did (`retryHeldOff`). A sleep call belongs to the absence it was made in (`sleepCallAway`): when it ends in a later one it neither locks nor ends that one. After a real sleep its helper no longer hides input (`sleepHelperOutlived`). A suspend or hibernate due while a sleep call runs is scheduled again after it.
**Why.** Codex review of 1.6.3 (Medium): `sleepSystem` did not stop `lockRetryTimer` and a lock helper from before the call could arm it again, so a resume could be followed by another lock. Four separate lists of timers to stop had made the omission easy.
**Real sleep.** `sleepClock` runs from the service's start, so any attempt can be checked, also for a sleep by the lid or the menu. A wall clock moved forward by more than 1 s drops the retry pending at that moment, the lock's included.
**Alternative rejected.** Only stopping `lockRetryTimer` in `sleepSystem`: leaves the helper in flight and the other stages. An attempt number per stage: says nothing about a sleep the service did not ask for.

## 2026-12-23 · A settings action reads first and writes only its keys
**Decision.** Completes "Config writes start from shell.json read at the moment of the write". Every public settings action (`setStageTimeout`, `setStageEnabled`, `setSuspendThenHibernate`, and the IPC calls that toggle) starts with `readSettingsNow`. Early returns, bounds, the time a stage is moved to and the entry written all come from that one read, and `mutateIdleConfig` does not read again.
- Switching off changes the switch alone. Switching on adds the stage's time only when the group order moves it, and the exclusive stage's switch only when it was on
- The screensaver switch and Stay Awake are flag files: `flagOnDisk` reads them in the same way, except while the service's own writer runs. A second screensaver switch during that write is written after it (`pendingScreensaverOff`)
**Why.** Second Codex review of 1.6.3 (Medium): the fresh read came after the time and the bounds had been taken from the cached settings, so switching lock off wrote back a lock time the CLI had just changed, and a lock time was accepted past a suspend time already lowered on disk.
**Still written beyond the action's keys, on purpose.** The stock `idle` block's keys on the first write, "Hibernate after" off with suspend, and suspend off when both sleep stages were on by hand ("Every config write keeps the stage rules").
**Alternative rejected.** Computing inside `mutateIdleConfig`'s callback after its own read: leaves the early returns and toggles on cached values.

## 2026-12-23 · A stage switched or retimed during an absence starts over
**Decision.** One rule for the five stages (`stageSwitched`, `stageRetimed`, `restartStage`), extending "A retry belongs to its attempt" and "A running cycle keeps its deadlines through config changes":
- Switched off: its attempt is forgotten, a helper in flight included, with the retries it used. On again it starts at `awaySince` plus its time, on the next tick if that has passed, with all its retries
- Moved to a time still to come while its attempt is not confirmed: the same. Moved to a time already past: its retries go on
- The lock, whose cycle runs once per absence, waits on `lockTimer` (`lockRestarted`) instead of a retry delay, and asks first whether the session is locked. A confirmed lock or standby is not repeated
**Re-armed monitor.** A change of the first idle time re-arms the cycle monitor, and a new monitor reads active until its whole timeout has run. During an absence `userActive` reads the watch monitor instead until the new one has gone idle. Before, the screensaver retries were skipped, the launch grace cancelled the cycle with its lock, and a failed native launch ended the absence.
**Why.** Second Codex review of 1.6.3 (two Medium): a lock switched back on locked after 5 s with its new time 13 minutes away, and a screensaver switched off and on kept its used-up retries.
**Residual.** After a re-arm, a native screensaver dismissed inside its 1.5 s launch grace by input that stops at once reads as closed with the user away. The next input ends the absence.
**Alternative rejected.** Checking the time in the helpers' exit handlers: also changes a lock started by a refused sleep, which is confirmed whatever its time.

## 2026-12-23 · An answer older than a request does not replace it
**Decision.** The two flags (screensaver switch, Stay Awake) are written by one process and read by another, so an answer can predate a request.
- While a flag's writer runs, queued request included, the service's state is the one requested last. Nothing read replaces it, and early returns and toggles compare with it
- Each flag has a revision (`screensaverFlag`, `stayAwakeFlag`) that moves with every request, every end of a write and every direct read. A probe's answer counts only if the revision is the one it started at (`flagProbeCurrent`)
- A refresh asked for while a probe runs is made again after it (`again`), so the read after the last write always happens
- `reloadFile` ends a `FileView` load in flight before `reload()`. Quickshell drops a `reload()` during a load, so `readShellConfigNow` could answer with what a watcher's earlier load had read, and a change notice could be lost
**Why.** Third Codex review of 1.6.3 (Medium): screensaver off, an old probe's answer, screensaver on. The second request returned success and the first write left the screensaver off. The dropped `reload()` was found checking the other readers, reproduced with the real `FileView`.
**Other asynchronous readers, checked and left.** `hibernateProbe`: only reports what the system can do, no request sets it. `screensaverModeProbe`: an old answer is corrected by the next helper's exit 5. `screensaverAdoptProbe`: runs once at start, and a window closed meanwhile is forgotten at the next input. Lock, sleep, screensaver and DPMS helpers: their exits are tied to an attempt, an absence or the queued request.
**Residual.** A stage switched off and on again before the host's first write lands, then a read of the old file, clears both pending writes because the file already shows the last value. If another action then reads the file between the two writes landing, it writes the first switch back. In the file alone, our own earlier write and an outside edit to the same value look the same. Keeping those writes pending would overwrite a `bar set` made in the next 2 s instead.
**Alternative rejected.** Ignoring answers only while the writer runs: a probe started during the write can answer after it.

## 2026-12-23 · A cycle switched on or retimed during an absence runs from its start
**Decision.** Completes "A running cycle keeps its deadlines through config changes" for an absence that standby, suspend or hibernate started. When the cycle monitor is armed or re-armed while the user is away and the cycle has not run in that absence, `syncMonitors` starts the cycle (`beginIdleCycle`) and `scheduleCycleStages` times screensaver and lock from `awaySince`. One already past starts on the next tick, or after the activity check of an own action. The user's return cancels them like any cycle.
**Why.** Codex review of 1.6.3 (Medium, also in 1.6.2): with screensaver and lock off and standby at 10 min, a lock of 15 min switched on over IPC at 10 min waited the new monitor's whole 15 min instead of 5. A new lock time during such an absence did the same.
**Not changed.** Switching off the only cycle stage still ends the absence, so on again counts from that moment.
**Alternative rejected.** Calling `startIdleCycle`: it takes the first stage as due now. Starting the cycle whenever an absence starts: changes every absence for a case that only a settings change reaches.

## 2026-12-23 · A wake that was asked for drops an IPC standby still waiting
**Decision.** Extends "DPMS steps run one at a time, the last request wins" to the 500 ms an IPC standby waits for the key release (`ipcStandbyTimer`). `wakeDisplays` stops that timer for the IPC wake, Stay Awake going on, the standby stage going off and a suspend or hibernate call. A wake from input (`byInput`: `userReturned`, `handleActivity`) does not.
**Why.** Codex review of 1.6.3 (Medium, also in 1.6.2): `idle standby` followed within 500 ms by `idle wake` or `idle disable` switched the monitors off after the newer request.
**Alternative rejected.** Stopping the timer on every wake: the press and release of the standby keybind, or the screensaver that key closes, read as the user back and would drop the standby just asked for.

## 2026-12-23 · Changes the host has not saved yet come from the panel
**Decision.** Corrects the **Residual** of "Config writes start from shell.json read at the moment of the write" (2026-12-05), which says a change the host accepted and has not written is invisible to the plugin. It is invisible to the service's own `shell` object only. The bar injects each widget's `settings` from the host's copy, in the same turn as the change and before the save.
- `Panel.qml` hands `settings` to `noteHostEntry` on every injection. The keys that changed since the last one and are not in effect yet join `pendingWrites`, so the next write carries them and `pendingAfterLoad` drops them once the file shows them
- The file read at the start of an action stays. An editor's change is on disk before the host has it, and a key that differs from the host's copy without having changed there is the file's
- `writeHostEntry` marks the service's own call, whose echo comes back before it returns and would be recorded twice
**Why.** Marketplace review of 1.6.3 (#19462): the disk read keeps a CLI change only once it is saved. Checked in the source of Omarchy 4.6.2, paths under `shell/`: `omarchy bar set` patches one key of the host's copy (`services/PluginRegistry.qml:364-407`), the copy is replaced before the save (`shell.qml:130-139`), and the bar passes it on (`plugins/bar/Bar.qml:3169`, `:3184`). 4.0.3 injects it in the same way.
**Residual.** Two cases:
- No bar instance is alive (no monitor connected), so no panel hands anything over. A CLI change and an IPC settings call a few milliseconds apart can still lose the CLI's
- The CLI sets a key back to its previous value while an own write of that key is in transit, and the service reads the file before that write lands. The file already shows the last value, so both count as landed. An action between the two saves landing then writes the plugin's value over the CLI's. It is the residual of "An answer older than a request does not replace it", with the CLI as the second writer
**Alternative rejected.** `shell.barConfig`: still one write behind after the plugin's own writes in 4.6.2. `IpcRegistry` in `qs.Commons` (4.5 and later), which can read the host's whole config and set single keys: not a plugin API, and it goes around the scoping of 4.0.3. One `omarchy bar set` process per key: a switch that sets several keys would pass through states with both sleep stages on. Writing from the host's copy without the file: loses an editor's change the host has not loaded.

## 2026-12-23 · The entry is looked up in the host's six bar sections
**Decision.** `IdleModel.barEntrySettings` walks `BAR_SECTIONS`: `left`, `centerBegin`, `center`, `centerEnd`, `right` and `tray`, the list and order of `shell/Commons/Util.qml:208` in Omarchy 4.6.2. A section the layout lacks is skipped, so the three-section layouts of hosts before 4.5 read as before. No other place in the plugin walks the sections.
**Why.** With the widget beside the clock or in the tray's drawer the lookup answered `{}`: the plugin ran on defaults, and a write of its own was never confirmed. Found while checking the host for the review of 1.6.3.
**Alternative rejected.** Walking every key of `layout`: reads sections the host does not know. `Util.barSections` from `qs.Commons`: missing before 4.5, and the model is tested with node.
**Not covered.** The host's `updateEntryInline` also writes to an entry in `plugins[]` when the layout has none. A widget is enabled into the layout, so only a file edited by hand gets there.

## 2026-12-23 · The host's entry is the base of every write
**Decision.** Replaces two points of "Changes the host has not saved yet come from the panel": the file as the base of a write, and the rejection of writing from the host's copy.
- Every settings action and every retry reads the file, then `adoptHostEntry` puts all that still tells the entry in effect from the host's entry on `pendingWrites`, removed keys included. For the rest of that turn both are the same entry, so bounds, early returns and the write itself go by it
- The host wins over an own write of the same key still pending. The host's entry already contains every own write it accepted, so a difference is a later change
- Outside an action the stages follow the file with the pending keys on top, as before. `noteHostEntry` still queues what the host changes, now with the keys it removed, and logs them as `config-host-change`
- A panel that is destroyed calls `releaseHostEntry`. After the last one the service forgets the host's entry and writes start from the file again
**Why.** Following only the differences between two hand-overs lost three cases (review of `d3f99bd`): a change made before the first panel, a removed key, and a change made before the service first read the file. Without the release, a write after a monitor was unplugged would start from an old entry and undo saved changes.
**Residual.** Two cases:
- An edit made to `shell.json` by hand is overwritten when a settings action runs before the host's file watcher has loaded it, normally milliseconds (reproduced headless, the version before kept it). The host reloads the file on change (`shell/shell.qml:164-173` in 4.6.2). The host saves its whole config on any other write too, so an edit to other parts of the file has the same window without this plugin
- With no bar on screen, a CLI change and an IPC settings call a few milliseconds apart can still lose the CLI's
**Alternative rejected.** Telling a newer file from an older one by the values the host has held: the values from before the first panel are unknown, so it can write back a key the host has changed.

## 2026-12-23 · A change of the host's is followed, never retried
**Decision.** Completes "The host's entry is the base of every write".
- Changes that come from the host carry `host: true` in `pendingWrites` (`addHostChange`). The stages and the next write follow them until the file shows them. When only such changes are left at the settle time (2 s), nothing is sent and the file wins (`config-host-unsaved`)
- When the last panel goes, the host's changes are dropped, and so is an own key the host changed later (`IdleModel.pendingAfterRelease`)
- Own keys the host did not change stay in effect for the next write, marked as the host's to save. They are not issued again
**Why.** Review of `5e0808f`: lock 300, `bar set` 1200, the last panel gone, `bar set` 300. The file already shows 300, which looks like a save still on its way, and the retry wrote 1200 to the host. An own write set back the same way did the same. The panel's echo has shown that the host holds an own write, so its save needs no retry from here.
**Residual.** Without a panel the service sees only the file:
- An own write, the last panel gone and a CLI change back to the old value before the host has saved: a settings action within the next 2 s writes the own value again
- An own write made with no bar on screen is still retried, so the same CLI change back is undone by the retry
**Alternative rejected.** Dropping own writes too when the last panel goes: a second settings action before the host has saved would undo the first.
