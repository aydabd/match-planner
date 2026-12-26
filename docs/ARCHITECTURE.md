# MatchPlanner architecture

This document describes code ownership, data boundaries and intended technical
direction. The [product README](../README.md) is for users. Changes and acceptance
criteria are tracked in [roadmap #173](https://github.com/aydabd/match-planner/issues/173).

## Current implementation

MatchPlanner uses a static progressive web application with vanilla TypeScript,
Vite, browser APIs and no npm runtime dependencies. A framework or server is not
needed for the current offline experience. Keep technology choices proportional
to the problem, not to an anticipated scale.

| Area                                                                              | Responsibility                                                                                              |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [Football](../src/sports/football/)                                               | Sport-owned format catalogue, policy, entrypoints, route inventory, storage namespace and service worker.   |
| [Basketball](../src/sports/basketball/)                                           | Local coach pilot, participation and independent build; not publicly released.                              |
| [Handball](../src/sports/handball/)                                               | Local coach pilot, official match observations, participation and independent build; not publicly released. |
| [Core](../src/core/) and [UI](../src/ui/)                                         | Existing football domain logic and DOM interaction respectively; not a shared cross-sport library.          |
| [Application](../src/application/)                                                | Football record ports, identity and facts/metrics projections.                                              |
| [Device adapters](../src/adapters/device/) and [composition](../src/composition/) | Connect record ports to existing device storage. No remote persistence or sync receipt.                     |
| [Build tooling](../scripts/)                                                      | Selected-sport build profile, canonical artifact inventory/verifier, CI and release guards.                 |

The intended import boundaries and engineering rules are defined in
[AGENTS.md](../AGENTS.md#rules-for-the-code) and enforced by
[sport boundary tests](../tests/sportBoundaries.test.ts). No sport imports another.
Legacy football code remains football-owned until deliberately extracted. Share
only proven sport-neutral contracts and tooling, not sport-specific behavior.
Module boundaries are not authorization or runtime isolation.

A football scheduling proposal uses the current recorded playing time and zone
history; see [scheduler.ts](../src/core/scheduler.ts). The algorithm and the
coach's actual actions are different evidence. Model impossible assignments
explicitly instead of silently breaking constraints or inventing observations.

## Rules and evidence

Published rules and recommendations have an authoritative external source;
locally interpreted profiles retain source references and applicability in their
own sport file. Do not copy external rules, numeric values or citation lists
into prose. Review the original sources before changing a profile.

- Football: [rules and applicability](../src/sports/football/policy.ts), [source catalogue](../src/sports/football/policySources.ts). The policy page is generated from these records.
- Basketball: [profiles](../src/sports/basketball/policy.ts), [source catalogue](../src/sports/basketball/policySources.ts).
- Handball: [profiles](../src/sports/handball/policy.ts), [source catalogue](../src/sports/handball/policySources.ts). Its [match session](../src/sports/handball/matchSession.ts) records official clock observations; its local pilot is not publicly released.

Match facts and measurements are separate from opinion, presentation and
authorization. Missing or unsupported evidence is unassessed. Do not make up
universal minimum playing time, infer causes from a single match or automatically
determine sanctions. Football source quotations can be rechecked with the
policy command in [CONTRIBUTING.md](../CONTRIBUTING.md).

## Data and trust boundaries

Today the browser holds local records. Import and export are validated; encrypted
exports and optional Drive flows are application features, not a server-side
identity system. Review [football storage](../src/sports/football/appStorage.ts),
[secure package handling](../src/core/securePackage.ts) and
[device records](../src/adapters/device/) rather than assuming that a static app
has no security risks. Person-related data is still personal data; pseudonymous
identifiers do not automatically make it anonymous.

[Football](../vite.football.config.ts), [basketball](../vite.basketball.config.ts) and
[handball](../vite.handball.config.ts) have explicit build configurations. The
[football build profile](../scripts/football-build.ts) owns the football route and worker inputs.
The other sport builds use in-memory sessions with no storage or service worker. The
[artifact manifest](../scripts/sport-artifact.ts) and
[raw file verifier](../scripts/sport-verify-artifact.ts) bind a stable
pre-extracted site to explicit sport/version/commit/base identity and exact
content. Content integrity does not establish trusted build provenance,
safe archive extraction, authorization or atomic publishing. Existing release
evidence and publishing are described in [repository operations](REPOSITORY_SETUP.md).

## Direction, not current functionality

The roadmap records the incremental plan for standalone sport experiences,
independent tests/builds/releases and sport-scoped rollout/rollback. Do not deploy
another sport until its routes, offline behavior, rules and release isolation are
verified. Sport-specific features may be enabled or disabled under the
[feature-control requirements](https://github.com/aydabd/match-planner/issues/276);
authorization and integrity are not optional.

Any future backend must preserve the local-first workflow and introduce only
the persistent data needed for club operations. Use a neutral, versioned
[identity and membership contract](https://github.com/aydabd/match-planner/issues/223)
for SSO, tenant scope, multiple roles, RBAC/ABAC and adapter-based integration.
Do not couple to another repository's internal names or models. Cloud
infrastructure, identity, synchronization and payments are separate decisions;
no such hosted application service is implemented by this repository today.

For security-critical design, prefer a small, verifiable change, minimal pinned
dependencies and evidence-backed acceptance criteria. The architecture evolves
through reviewed issues rather than keeping a second implementation plan here.
