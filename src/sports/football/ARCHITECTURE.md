# Football architecture

Football is a local-first progressive web app. Its [page inventory](pages.ts),
[formations](formations.ts) and [entrypoints](entrypoints/) are owned here.
The legacy [domain](../../core/) and [DOM UI](../../ui/) are football-owned.

The [scheduler](../../core/scheduler.ts) proposes lineups from recorded playing
time and zone history. Actual coach actions are recorded independently of
proposals. Model impossible assignments explicitly.

[Limits](../../core/limits.ts), [rules and applicability](policy.ts) and the
[source catalogue](policySources.ts) are authoritative for the local policy
implementation; the policy page is generated from these records. The
[offline evidence projector](../../../scripts/football-policy-inventory.ts)
preserves scope and verification status without establishing match compliance.
The decorative pitch follows the national diagrams (`svffPitchMarkings`, pp. 4–7),
not measured coordinates; player controls represent assigned formation lines.

The [application record ports](../../application/ports/), [facts](../../application/facts/)
and [identity](../../application/identity/) describe data contracts.
[Device adapters](../../adapters/device/) and [composition](../../composition/)
connect them to local storage, without remote persistence or sync receipts.
[Storage](appStorage.ts), [service worker](serviceWorker.js) and
[secure package handling](../../core/securePackage.ts) define local data and
offline behavior. The optional Drive flow is not a MatchPlanner identity service.

See the [start and recovery sequence diagrams](flows/start-recovery.md).

## Local workflow

From the repository root, after [shared setup](../../../CONTRIBUTING.md#local-workflow):

```sh
npm run dev:football
npm run build:football
npm run preview:football
```

The [Vite configuration](../../../vite.football.config.ts) and
[build profile](../../../scripts/football-build.ts) own route and worker inputs.
See the [football E2E guide](../../../e2e/README.md) for browser verification.
Recheck quoted policy sources online with `npm run check:policy`.
