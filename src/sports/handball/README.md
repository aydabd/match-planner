# MatchPlanner · Handball

The local coach pilot supports HF Syd full-court series play for the 2026–27 season,
with a Swedish interface. Only the explicit [registered profiles](policy.ts)
are supported.
It is not publicly released. Follow the [local launch instructions](ARCHITECTURE.md#local-workflow)
to explore it with fictional players only.

1. In **Planera**, choose the match profile and numbered or named roster explicitly.
   Confirm with **Skapa lag**. Select players directly on the court or bench to
   plan who will attend and choose a keeper. Suggest a lineup or place players
   manually, then **Tillämpa plan** to accept it. Planned attendance is not the
   observed attendance: confirm actual player status separately, including the
   remaining unknown players together. Cancel unaccepted edits without changing
   history. To replace a member before kickoff, select their number and **Ersätt i truppen**;
   the replacement receives a new number and unknown status. Apply the revised plan
   before starting. The profile and roster are locked after kickoff.
2. Start a half to run the estimated match clock. If availability is uncertain
   or conflicts with the lineup, acknowledge the actual observation before start.
   Enter the timekeeper’s elapsed
   time before each event; **Registrera tid** synchronizes the estimate.
   Record stops, corrections and observed education timeouts as needed.
   Optionally enable **Bytespåminnelser** and select a review interval.
   A proposal appears up to one minute before review based on registered
   official time (half the interval when shorter than two minutes). This is
   your chosen reminder, not a rule or automatic substitution. Register an
   actual observed substitution, ignore the reminder, or change players manually.
   **Uppskattad nedräkning** is a separate opt-in warning based on the latest
   explicitly registered time and elapsed device time. It does not update the
   official clock or suggest a swap. Register official time to sync it, including
   after returning to Match; stops pause it and the referee's time always governs.
3. Fill vacant positions, record substitutions and update the goalkeeper.
   Update a player's availability at confirmed official time; return does not
   automatically put a player back on court. Actual observed changes can still
   be recorded when availability is unknown or conflicts with the observation.
   The app does not decide eligibility or referee sanctions.
   Record optional substitution observations only when observed.
   Optionally suggest, assign, swap or clear attacking roles on the schematic;
   these are plans, not observations. Select a numbered shirt on the court or a player in the separate
   unassigned group, then select a player outside the court to substitute. The role code and
   adjacent role list identify planned positions. Names, when enabled, are shown
   on the shirt badge and in full in the role list or goalkeeper status.
   Before kickoff, Apply accepts the draft roles together with the lineup. During play,
   completed position edits create planned tactical revisions.
   A compatible last edit can be reversed under **Fler positionsval**, recording
   a linked correction. Deactivation clears the roles, not the lineup or
   accepted history.
4. Open **Matchrapport** to review recorded events, measured playing and
   goalkeeper time, separate measured time outside the court by availability,
   and whether measurement is incomplete. History retains only total measured
   nonplaying time, not an availability assessment. The report
   describes measured playing-time differences and actual observed substitution
   evidence; it does not grade rule compliance. Planned revisions and unknown
   earlier history are shown separately, without creating observed time or
   positional facts. Switching views keeps the current match.
5. Open **Regler och råd** for scoped match rules, sources and coaching guidance.
   **Om** describes the product.

The official timekeeper and referee determine time and rules. Only registered
observations count as match facts. Local match saving is optional under Planera;
it retains the bounded plan history and accepted observations for the same match
without retaining names. After reopening a live match, verify current availability
again; previously measured intervals are not relabelled. Saved ready matches with a
verified legacy identity require an explicit applied plan before kickoff. Deleting a
saved active match leaves current in-memory observations incomplete, and does not
recreate the deleted record.

Player numbers are the default. To use names, choose **Namn och spelarnummer**
and add one player at a time (1–40 characters per name) before **Skapa lag**. Duplicate names
are allowed; the number always identifies the player. The app does not persist or
transmit names; reloading discards them. Device keyboards and browser
extensions may handle entered text separately.
