# Status

Current state only. The next session starts here. History: `docs/history/status-journal.md`.
Budget 15 KB.

## Where things stand, 2026-12-23

| Thing | State |
|---|---|
| Released | 1.6.0 (`8be2ffe`), verified on the marketplace (#12622, approved 2026-10-26) |
| In review | 1.6.3 (tag `v1.6.3`), `[Verify]` #19462 filed on 2026-12-23, reviewed with one finding (a `bar set` the host has not saved yet is overwritten), answered in 1.6.4. #15657 (1.6.2) was closed on 2026-12-12 with two Medium findings open (writes over a CLI change, lock marked done before it is confirmed), both answered in 1.6.3, with the same defect fixed in standby, suspend, hibernate and screensaver, and the native screensaver of Omarchy 4.6. Push nothing until it is approved |
| Branch `fix/host-entry-merge` | 1.6.4, local, not pushed. Answers the review of 1.6.3 on #19462: a write starts from the entry the host holds in memory, so it keeps a `bar set` the host has accepted and not saved. Also reads the entry in the bar sections added in Omarchy 4.5. One live check owed, below |
| `main` on GitHub | 1.6.3, tag `v1.6.3` |
| Installed copy | 1.6.3, the released commit |
| Branch `feat/native-screensaver-46` | Superseded: both commits are in the 1.6.3 branch, changed there. Can be deleted |
| Not checked live | 1.6.2 ran only in the headless service tests (44) and the review reproductions. The screen was locked during the release, so the shell was not restarted. Live check steps: two quick IPC timeout writes on stages that are off, both must reach `~/.config/omarchy/shell.json` |

## Live check of 1.6.4

Done on 2026-12-23 with `d117b8e` in the plugin clone and the shell restarted (new `service-ready` seen), Omarchy 4.6.2, two monitors:

1. `omarchy bar set io.github.selfcrypto.power-saving lock 1200` followed at once by `omarchy-shell idle stage standby off`:
   `~/.config/omarchy/shell.json` had both, and the log had `config-host-change: lock` before `config: standby off`
2. The same back to 300 and on: both kept
3. `bar set` to 1200 and back to 300 with no plugin action, 5 s wait: two `config-host-change: lock` lines, no retry, the file kept 300

A restart asked for while the session is locked is refused, and copied files then only hot-reload, which keeps the old service.
Check the restart's exit code and a new `service-ready` line before any live check.

The save takes about 10 ms and two commands typed one after the other are slower, so 1 can pass without the fix. 2 is the
proof of the panel's part. A `bar set` of the value already in effect logs nothing.

## Live check of 1.6.3 on Omarchy 4.6 (this desktop has 4.6.2)

Done on 2026-12-23 with the branch copied into the plugin clone, Kike at the desk and no timeout, retry, unconfirmed or refused event in the log: 1 (`native`), 2, 3, 4 (lock at 180 s, `lock-confirmed` 123 ms later), 5 (standby at 120 s, `standby-confirmed` 0.6 s later, monitors dark 4 minutes until input, then the lock at 300 s with the monitors off, `lock-confirmed` in 72 ms), 6 (the screensaver stayed up 25 s after `idle disable`; the script switched idle back on 4 s before the volume key, which closed it with `screensaver-stop: activity (native)`, so the key press with idle still off was not seen), 7 (79 s up after `idle screensaver`, kept across the cycle start at 60 s, closed by input) and 9. Not done: 8 (real suspend). All with Kike at the desk. Copy the branch into the plugin clone, `omarchy restart shell` with no
screensaver up (`docs/runbooks/testing.md`). Stay Awake off, screensaver 60 s, lock 180 s, standby and
suspend off, old values noted first. No open terminal, editor or agent may have the screensaver's layer
namespace on its command line: the binary then declines to start (`screensaver-unconfirmed` in the log).
1. `omarchy-shell idle status | jq .screensaverMode` is `"native"`.
2. Leave it 100 s: the screensaver comes up and stays past 30 s of its own time. No `process-timeout`,
   `screensaver-unconfirmed` or `screensaver-retry-scheduled` in the log.
3. Mouse move: it closes, `user-returned` in the log, `"away": false`, and it does not come back within a minute.
4. Leave it again: the lock comes at 180 s, `lock-confirmed`, no screensaver after the unlock, cursor visible.
5. Standby on at 120 s: the screensaver closes, `standby-confirmed`, the monitors stay dark, cursor visible after the wake.
6. Screensaver up, then `omarchy-shell idle disable` over SSH: it stays up. A volume key closes it (`screensaver-stop: activity (native)`).
7. `omarchy-shell idle screensaver`, 60 s without touching anything: still up.
8. Suspend on, with `systemd-inhibit --what=sleep --mode=block sleep 600` running: no password prompt, `suspend-refused`,
   `suspend-retry-scheduled: 1 in 60 s`. End the inhibitor and the machine must really suspend within the minute,
   then `suspend-confirmed` and no retry after the resume.

9. `omarchy bar set io.github.selfcrypto.power-saving lock 1200` and at once `omarchy-shell idle stage standby on`:
   `~/.config/omarchy/shell.json` has both.

On an Omarchy before 4.6 the same build shows `"terminal"` and behaves as 1.6.2. No such machine is left here.

## Pending

1. No real hibernate or suspend-then-hibernate tested yet: it writes RAM to the swapfile on the NVMe,
   only with Kike's go-ahead after closing what is open. A short delay needs a root drop-in
   (`HibernateDelaySec=`). The logind command branch was checked dry.
2. While another program holds a sleep lock, logind answers `inhibited` instead of `yes` to `CanHibernate`, and
   `applyHibernateProbe` takes it for "cannot": a shell started or a panel opened then has no Hibernate stage
   until the panel is opened again without the lock. `CanSuspendThenHibernate` gives the same answer.
3. `IdleModel.timespanSeconds` does not know `month`, `y` or `infinity`; such a `HibernateDelaySec`
   shows as the 2 h default.
4. On Omarchy 4.6 the stock idle service also owns `org.freedesktop.ScreenSaver`, through which
   browsers and players hold off idle. With this plugin in its place nobody owns it. Wayland idle
   inhibitors still work.

## Standing facts

- The unlock-screen blank delay is in the cloned lock plugin `~/.config/omarchy/plugins/kike.lock`, not here.
- A monitor that reconnects after DPMS off is the MSI OSD "Auto Scan" option, not the plugin.
- Only the keyboard wakes the PC from suspend (kernel USB wakeup, udev rule), not the plugin.

## Done

- **2026-12-23.** 1.6.4 on branch `fix/host-entry-merge`: changes the host has not saved come from the panel (decision
  "Changes the host has not saved yet come from the panel"), and the entry is looked up in the host's six bar sections.
  316 node tests pass.
- **2026-12-23.** 1.6.3, same branch: the two Medium findings of the fourth Codex review. `idle wake`, Stay Awake or the
  standby stage going off drops an `idle standby` still inside its 500 ms delay (decision "A wake that was asked for
  drops an IPC standby still waiting"). A screensaver or lock switched
  on or retimed during an absence that another stage started keeps its time from `awaySince` (decision "A cycle switched
  on or retimed during an absence runs from its start"). 298 node tests pass.

- **2026-12-23.** 1.6.3, same branch: the Medium finding of the third Codex review. A probe of the screensaver or Stay
  Awake flag that is older than a request no longer replaces it, and a file read "now" no longer answers with an
  earlier load (decision "An answer older than a request does not replace it"). 284 node tests pass.

- **2026-12-23.** 1.6.3, same branch: the three Medium findings of the second Codex review. Settings actions decide and
  write from the settings on disk (decision "A settings action reads first and writes only its keys"), and a stage
  switched or retimed during an absence starts over at its time with all its retries (decision "A stage switched or
  retimed during an absence starts over"). Found on the way: a cycle monitor re-armed during the absence was taken for
  the user back (`userActive`), and a second screensaver switch during the first one's write was lost. 273 node tests pass.

- **2026-12-23.** 1.6.3, same branch: the Codex review found lock retries surviving a suspend or hibernate call.
  Every retry now ends through `cancelRetries` and counts only while its attempt is open (`attemptOpen`), decision
  "A retry belongs to its attempt". The test matrix (stage, retry pending or helper in flight, transition) also
  found: a late lock failure retried in the next absence, retries running on after a sleep by the lid or the menu,
  a stage switched off and on again never firing again, a sleep helper of an earlier absence ending the next one,
  and an IPC standby landing after a suspend call. 198 node tests pass.

- **2026-12-23.** 1.6.3, same branch: native screensaver of Omarchy 4.6 (decisions "Native screensaver of Omarchy 4.6
  beside the terminal one" and "The native screensaver launch is confirmed on screen"), and an idle suspend or
  hibernate never allows a password prompt (`sleepCall`). 98 node tests pass.

- **2026-12-23.** 1.6.3, same branch: standby, suspend, hibernate and screensaver count as done only when
  confirmed (decision "Every stage is done only when its helper confirms it"). Standby reads the monitors
  off (`standbyOffCommand`) and is tried again after 5, 15 and 30 s; a refused suspend or hibernate keeps the
  away state, confirms the lock, lets standby fire again and is tried again after 1, 5 and 15 min, never
  after a real sleep (`sleptSinceCall`); a screensaver that did not start is tried again after 5, 15 and
  30 s. 76 node tests pass.

- **2026-12-05.** 1.6.3 on branch `fix/fresh-entry-and-lock-confirm` (marketplace review of 1.6.2, two Medium
  findings, both reproduced on main): every config write and retry reads `shell.json` synchronously
  (`readShellConfigNow`) and pending writes are kept key by key (`pendingWrites`, `IdleModel.entryChanges`),
  so a key changed with `omarchy bar set` is kept; the lock helper confirms the lock with
  `omarchy-shell lock isLocked` and an unconfirmed lock is tried again after 5, 15 and 30 s during the
  absence (`handleLockExit`, `lockRetryTimer`), then a notification. 54 node tests pass. Live check
  pending: lock with the lock plugin refusing (`lock-unconfirmed` in the log), and an `omarchy bar set`
  followed by a panel change.

- **2026-12-04.** Config writes close together keep every change (marketplace review of 1.6.1, branch
  `fix/settings-write-race`, not merged): `mutateIdleConfig` builds on the last entry it wrote until
  the file reload shows it (then `pendingEntries`, `IdleModel.entryInEffect`, `pendingAfterLoad`). Node tests
  pass; live check in the shell pending. Codex review of the branch: "moved to" notice restored
  (`setGatedStage` reads the old time before writing), headless service tests added; pending
  entries stay until the file shows them, a reload still showing the entry from before keeps them, and
  the newest is issued again every 2 s, three times, before the file wins (`pendingBaseline`,
  `retryPendingWrite`); stage timeouts
  end at 24 h in IPC, panel and config (they overflowed the 32-bit timer values); screensaver and
  lock of a running cycle are timed from `awaySince`, so a lock turned on mid-cycle fires at its time
  (`scheduleCycleStages`), and one already overdue during an own action waits for its activity check
  (`overdueDeferred`); DPMS requests run one step at a time and the last wins, so a wake during
  the standby cleanup no longer ends with dark monitors (`requestDisplays`); every helper runs under a
  time limit through coreutils `timeout` (`helperSeconds`), so a hung one cannot keep input ignored,
  and a sh wrapper kills what is left of its process group before it counts as ended
  (`helperSupervisor`).

- **2026-11-22.** 1.6.1: switches have an accent track when on, own component `AccentSwitch.qml` in place of
  the shell's `ToggleSwitch`; `preview.png` shows it (switches redrawn in place). Lint and node tests
  pass, loaded in the shell without errors.

- **2026-10-24.** 1.6.0: Hibernate stage, suspend and hibernate exclusive, "Hibernate after" with
  systemd's delay, information in the panel, new preview. Tested live through IPC (every switch
  path, bounds, hand-edited config) and on screen. Review fixes: every config write keeps the
  stage rules (`exclusiveSettings`), hibernate counts as off where it cannot run, "Hibernate after"
  on with suspend off turns suspend on, IPC answers with the state asked for, the panel is no
  longer capped at 640 px (its footer was cut), the "then hibernate" note is no longer elided.

- **2026-10-23.** "Then hibernate" and suspend move together (found by Kike twice): switching it on
  switches suspend on; switching suspend off, by its switch or by hibernate going on, switches it off.
  One config write each way.

- **2026-10-23.** A screensaver open when the service starts is adopted, so input closes it.

- **2026-10-23.** Lock fired on an active user: a suspend switch during an idle cycle ended the away
  state but left the lock timer running, so input only closed the screensaver. Now the away state
  is kept and standby/suspend rescheduled (on branch `suspend-then-hibernate`).

- **2026-10-22.** 1.5.0: schedule panel, one-line rows with key caps and −/+ steppers, stage
  order within a group, new preview, em dashes removed, node tests, repo-docs layout.
- **2026-10-22.** Marketplace rejected the first push: `AGENTS.md` was a symlink. Now a file.
- **2026-10-22.** Fable review fixes: a refused stepper write puts the saved value back; steppers
  always include the value they show (times that are not whole minutes); "moved to" only after a
  successful write; the 10 s minimum wins over a neighbour's time set below it by hand.
- **2026-10-22.** Screensaver left on screen after stay awake cancelled the idle cycle: its windows
  were forgotten, so mouse movement did not close it. Windows now stay tracked until they close.
