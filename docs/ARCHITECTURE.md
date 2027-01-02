# MatchPlanner architecture

This document owns platform boundaries and integration direction.
The [product README](../README.md) is for users. Changes and acceptance
criteria are tracked in [roadmap #173](https://github.com/aydabd/match-planner/issues/173).

## Current implementation

MatchPlanner uses static browser applications with vanilla TypeScript,
Vite, browser APIs and no npm runtime dependencies. Keep technology choices
proportional to the problem rather than an anticipated scale.

Each sport owns its architecture, data, policy and commands:

- [Football](../src/sports/football/ARCHITECTURE.md)
- [Basketball](../src/sports/basketball/ARCHITECTURE.md)
- [Handball](../src/sports/handball/ARCHITECTURE.md)

Import boundaries are defined in [AGENTS.md](../AGENTS.md#rules-for-the-code)
and enforced by [sport boundary tests](../tests/sportBoundaries.test.ts).
Composition and shared tooling may connect explicit sport contracts, not
inherit sport-specific behavior. Module boundaries are not authorization
or runtime isolation.

## Rules and evidence

Published rules and recommendations have an authoritative external source.
Locally interpreted profiles retain source references and applicability.
Do not copy external rules, numeric values or citation lists into prose.

The [neutral evidence inventory contract](../scripts/policy-inventory.ts)
separates document and assertion scope, quotations and verification status.
Run `node scripts/policy-control.ts` for the [offline inventory export](../scripts/policy-control.ts).
Match facts and measurements are separate from opinion, presentation and
authorization. Missing or unsupported evidence is unassessed. Do not invent
minimum playing time, infer causes from a single match or determine sanctions.

## Data and trust boundaries

Person-related data is still personal data; pseudonymous identifiers do not
automatically make it anonymous. Import/export, local storage and offline
behavior are defined by the owning sport. A static site is not a security
boundary, and same-origin paths are not isolated origins.

[Build metadata](../scripts/sport-build-metadata.ts) selects explicit sport
identities. The [artifact manifest](../scripts/sport-artifact.ts) and
[raw file verifier](../scripts/sport-verify-artifact.ts) bind a stable
pre-extracted site to explicit sport/version/commit/base identity and exact
content. Content integrity does not establish trusted build provenance,
safe archive extraction, authorization or atomic publishing. Existing release
evidence and publishing are described in [repository operations](REPOSITORY_SETUP.md).

## Direction, not current functionality

The roadmap records the incremental plan for standalone sport experiences,
independent tests/builds/releases and sport-scoped rollout/rollback. Do not
deploy a sport until its routes, offline behavior, rules and release isolation
are verified. Sport-specific features may be enabled or disabled under the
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

## Shared one-court frame

`src/shared/board/` owns the sport-neutral parts of the one-court interface,
starting with surface tokens, the bottom bar with its secondary menu, and the
stage that places a playing area, its bench and the next action. Sports set
their own colour tokens and supply their own labels; the shared parts hold no
rules, state or text of any sport. The delivery order is tracked in issue #426.
