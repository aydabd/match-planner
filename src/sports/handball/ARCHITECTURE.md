# Handball architecture

[Entrypoint](entrypoint.ts) owns the DOM, in-memory view selection and roster
confirmation for the current pilot profile.
[Match session](matchSession.ts) validates official-clock observations and
actions against an in-memory snapshot with opaque numeric player references.
[Local roster labels](rosterLabels.ts) validate optional names held only by
the entrypoint; session, events, policy, and participation calculations remain numeric.
Clock corrections and missing observations preserve measurement uncertainty;
[match view](matchView.ts) projects recorded events and participation. Observed
availability is independent of observed lineup and play;
[review reminders](reviewReminder.ts) use only confirmed available players.
[Recovery journal](recoveryJournal.ts) and [snapshot](recoverySnapshot.ts)
own versioned replay, local saving bounds and restoration of measured facts.

[Profiles](policy.ts) and [source catalogue](policySources.ts) own rules,
section references and applicability. Observations are not referee decisions.
The [offline evidence projector](../../../scripts/handball-policy-inventory.ts)
preserves reference scope and verification status.

The [entry HTML](index.html) depicts a schematic full court (playing rules,
Rule 1 in the source catalogue), not tracked tactical coordinates. The [attacking plan](attackingPlan.ts) is
optional in-memory coach intent, reconciled against committed lineup and
goalkeeper changes independently of participation and events. Native player
buttons use existing role coordinates, rotating the schematic and the controls
together at narrow widths. The [court display](courtLayout.ts) projects only explicitly assigned players and
empty role labels. Unassigned players are in a separate neutral group, not at invented
coordinates.
The page restricts
network connections and workers through
its Content Security Policy. The [build configuration](../../../vite.handball.config.ts)
has an independent site root and no public directory. There is no service worker or remote synchronization adapter.

Match is laid out on the [shared stage](../../shared/board/stage.css): the court
with the bench beside it, the next action below and less frequent controls last.
Until an attacking role is taken, unassigned players stand in a labelled group
over the court, clear of the goalkeeper.

See the [coach journey sequence diagrams](flows/coach-journey.md).

## Local workflow

From the repository root, after [shared setup](../../../CONTRIBUTING.md#local-workflow):

```sh
npm run build:handball
npm run preview:handball
```

Open the URL printed by the preview server. Run the independent browser suite
with `npm run test:e2e:handball`; its
[configuration](../../../playwright.handball.config.ts) owns device and server settings.
