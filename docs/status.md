# Status

Current state only. The next session starts here. History: `docs/history/status-journal.md`.
Budget 15 KB.

## Where things stand, 2026-12-04

| Thing | State |
|---|---|
| Released | 1.6.0 (`8be2ffe`), verified on the marketplace (#12622, approved 2026-10-26) |
| In review | 1.6.2 (tag `v1.6.2`), `[Verify]` #15657 retargeted on 2026-12-04 after the reviewer's finding on 1.6.1 (a second settings change undid the first). Push nothing until it is approved |
| `main` on GitHub | 1.6.2, tag `v1.6.2` |
| Installed copy | 1.6.0 plus the 1.6.1 working files (`AccentSwitch.qml`, `Panel.qml`) copied in; `omarchy plugin update` after approval |
| Not checked live | 1.6.2 ran only in the headless service tests (44) and the review reproductions. The screen was locked during the release, so the shell was not restarted. Live check steps: two quick IPC timeout writes on stages that are off, both must reach `shell.json` |

## Pending

1. No real hibernate or suspend-then-hibernate tested yet: it writes RAM to the swapfile on the NVMe,
   only with Kike's go-ahead after closing what is open. A short delay needs a root drop-in
   (`HibernateDelaySec=`). The logind command branch was checked dry.
2. Check what logind does when another program holds a sleep lock: the suspend call is
   interactive and polkit allows ignoring a lock with an admin password, so it may prompt
   instead of being refused. The README claim was removed until this is tested (needs a real
   suspend; mind the short-suspend NVMe issue).
3. `IdleModel.timespanSeconds` does not know `month`, `y` or `infinity`; such a `HibernateDelaySec`
   shows as the 2 h default.

## Standing facts

- The unlock-screen blank delay is in the cloned lock plugin `~/.config/omarchy/plugins/kike.lock`, not here.
- A monitor that reconnects after DPMS off is the MSI OSD "Auto Scan" option, not the plugin.
- Only the keyboard wakes the PC from suspend (kernel USB wakeup, udev rule), not the plugin.

## Done

- **2026-12-04.** Config writes close together keep every change (marketplace review of 1.6.1, branch
  `fix/settings-write-race`, not merged): `mutateIdleConfig` builds on the last entry it wrote until
  the file reload shows it (`pendingEntries`, `IdleModel.entryInEffect`, `pendingAfterLoad`). Node tests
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
