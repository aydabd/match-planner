# Basketball architecture

[Entrypoint](entrypoint.ts) owns the DOM and confirms an explicit catalogue profile before match start.
[Match session](matchSession.ts) validates actions and keeps an in-memory
snapshot with opaque numeric player references. [Clock controller](clockController.ts)
adapts a monotonic local clock; [match view](matchView.ts) projects participation
and recorded substitutions. The local clock is not official match time.
[Schematic plan](schematicPlan.ts) is optional immutable presentation state,
reconciled against the confirmed lineup independently of match facts.

[Profiles](policy.ts) and [source catalogue](policySources.ts) own rules,
citations and applicability. An explicit unsupported profile is rejected.
The [offline evidence projector](../../../scripts/basketball-policy-inventory.ts)
preserves source scope and verification status.

The [entry HTML](index.html) restricts network connections and workers through
its Content Security Policy. The [build configuration](../../../vite.basketball.config.ts)
has an independent site root and no public directory. Local recovery and history are explicit opt-in via browser storage leases; names are not persisted. The [standard session](standardSession.ts) records observed stopped-clock facts in a [replay journal](standardRecoveryJournal.ts); the explicitly confirmed profile ID is carried in runtime state and the v3 recovery envelope only, not the v1 journal. Recovery never credits unobserved gaps and the existing archive accepts Easy Basket facts only. There is no service worker or remote synchronization adapter.

## Local workflow

From the repository root, after [shared setup](../../../CONTRIBUTING.md#local-workflow):

```sh
npm run build:basketball
npm run preview:basketball
```

Open the URL printed by the preview server. Run the independent browser suite
with `npm run test:e2e:basketball`; its
[configuration](../../../playwright.basketball.config.ts) owns device and server settings.
