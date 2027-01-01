# Match start and recovery

Implemented behavior reviewed at [d3d865d0](https://github.com/aydabd/match-planner/commit/d3d865d0fb8a148f5017a5eed63a21d7d196d505). Team-scoped app storage uses localStorage in production and namespaced sessionStorage in previews. These sequences contain no backend calls. The setup diagram covers normal start intent and saved-session redirection; practice-fixture initialization is a separate journey.

## Setup and start intent

```mermaid
sequenceDiagram
    actor C as Coach
    participant B as Browser
    participant S as setupPage / roster view
    participant P as initPage
    participant D as sessionStorage.ts
    participant I as appStorage.ts
    participant L as Team-scoped app storage
    participant T as Tab sessionStorage

    C->>B: F01 Open Start
    B->>S: setupPage()
    S->>P: initPage(start)
    alt Denied preview route
        P-->>C: Alert, then return false
        S->>S: Return before accessing match storage
    else Inactive practice route
        P-->>C: Show practice invitation, then return false
        S->>S: Return before accessing match storage
    else Route allowed
        S->>I: clearMatchStartIntent(teamId)
        S->>D: hasSavedSession()
        D->>D: captureSavedSession()
        D->>I: readItem(team-scoped session)
        I->>L: Read raw session
        alt Saved raw record exists
            S->>B: Navigate to Match without start token
        else No saved raw record
            opt Browser restores Start from back-forward cache
                B->>S: pageshow (persisted)
                S->>I: clearMatchStartIntent(teamId)
                S->>D: hasSavedSession()
                opt Saved raw record now exists
                    S->>B: Navigate to Match
                end
            end
            C->>S: F02 Start selected roster and setup
            S->>D: hasSavedSession()
            alt Saved raw record now exists
                S->>B: Navigate to Match (callback returns false)
            else 11v11
                alt Active team has changed
                    S-->>C: Stay on Start (callback false)
                else Active team unchanged
                    S->>I: readMatchStartSnapshot(teamId)
                    alt Draft/setup does not match
                        S-->>C: Stay on Start (callback false)
                    else Exact saved draft and setup
                        S->>I: issueMatchStartIntent(teamId, snapshot)
                        I->>L: Clear old marker and compare snapshot
                        I->>I: Generate random token and snapshot digest
                        I->>L: Recheck snapshot and marker absence
                        I->>T: Write token plus digest
                        I->>L: Write opaque token, then verify both markers and snapshot
                        alt Token confirmed and team unchanged
                            I-->>S: Token
                            S->>B: Navigate to Match?start=token
                        else Failed or mismatched
                            I-->>S: null (or team changed)
                            S->>I: clearMatchStartIntent(teamId)
                            S-->>C: Stay on Start (callback false)
                        end
                    end
                end
            else Other format
                S->>B: Navigate to Match?start=1
            end
        end
    end
```

## Match route, recovery and guarded discard

```mermaid
sequenceDiagram
    actor C as Coach
    participant B as Browser
    participant M as matchPage
    participant P as initPage
    participant D as sessionStorage.ts
    participant I as appStorage.ts
    participant V as createMatchView

    B->>M: F03 Load /match/ with optional start query
    M->>P: initPage(match)
    alt Denied preview route
        P-->>C: Alert, then return false
        M->>M: Return before capture or draft reads
    else Inactive practice route
        P-->>C: Show practice invitation, then return false
        M->>M: Return before capture or draft reads
    else Route allowed
        M->>D: captureSavedSession()
        D->>I: readItem(active-team raw session)
        D-->>M: Captured team and raw record
        M->>D: loadSession(selection)
        D->>D: decodeSavedSession(raw), then validate actual assignment
        D-->>M: Decoded session or null
        M->>I: readMatchStartSnapshot(teamId)
        Note over M: Parse draft only with start. 11v11 parses captured setup. Other formats call loadMatchSetup()
        M->>I: consumeMatchStartIntent(teamId, start, snapshot)
        I->>I: Read and consume matching markers, then verify removal, token, snapshot and digest
        I-->>M: Boolean confirmation
        Note over M: Confirmed start also requires unchanged active team
        M->>D: isCurrentSavedSession(selection)
        alt Captured team or raw record changed
            M->>B: Reload and classify again
        else Selection unchanged or absent
            opt Start present and not literal 1
                M->>B: history.replaceState removes start query
            end
            alt Raw record exists but cannot be decoded
                M-->>C: F04 Block match, preserve raw record and show discard control
                C->>M: First discard tap
                M-->>C: confirmWithSecondTap requests confirmation
                C->>M: Second confirmation tap
                M->>D: discardSavedSession(captured)
                alt Captured raw record exists and team/raw still match
                    D->>I: clearMatchStartIntent(teamId)
                    D->>I: removeItem(team-scoped session)
                    D->>I: readItem(team-scoped session)
                    alt readItem returns null
                        D-->>M: true
                        M->>B: Navigate to Start
                    else readItem returns a record
                        D-->>M: false
                        M-->>C: Show changed-record message and remain blocked
                    end
                else Captured record stale or absent
                    D-->>M: false
                    M-->>C: Show changed-record message and remain blocked
                end
            else Valid session exists
                M->>V: F05 resume(session, selection)
                V->>D: Check captured team/raw (loadLive rechecks before persistence)
                alt Cannot load current selection
                    V-->>M: false
                    M->>B: Reload
                else Loaded
                    V->>V: continueRunningClock(session)
                    alt Not saved running, not playing or invalid actual assignment
                        V->>V: Return without counting away time
                    else Invalid or future wall-clock anchor
                        V-->>C: Show unknown elapsed notice, then return
                    else Active practice
                        V->>V: Set away to zero, reanchor clock and start timer
                    else Ordinary route
                        V->>V: Start timer and count elapsed seconds within match limits
                    end
                    V-->>C: Restore actual match
                end
            else No saved record, valid draft/setup and permitted start
                M->>V: F06 start(draft, setup, selection)
                V->>D: Verify current empty selection (loadLive rechecks after async preparation)
                alt Selection changed
                    V-->>M: false
                    M->>B: Reload
                else Loaded
                    V-->>C: Prepared lineup, await kickoff
                end
            else No eligible match
                M-->>C: F07 Empty state / Back to Start
            end
        end
    end
```

## Source and verification

| Step | Implementation                                                                                                                                                                                     | Test evidence                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| F01  | [initPage](../../../ui/page.ts), [setupPage](../entrypoints/setup.ts), [hasSavedSession](../../../ui/sessionStorage.ts)                                                                            | [Cross-page journeys](../../../../e2e/specs/cross-page-journeys.spec.ts); [resume](../../../../e2e/specs/resume.spec.ts). Persisted Start pageshow and early preview route guard are source-derived; no dedicated branch verification identified.                                                                                                                                                                                          |
| F02  | [setupPage.onStartMatch](../entrypoints/setup.ts), [issueMatchStartIntent and snapshotDigest](../appStorage.ts)                                                                                    | [Intent tests](../../../../tests/football/matchStartIntent.test.ts): “consumes only a fresh token from this team and tab, exactly once”; “does not issue if the saved pair changes while its digest is being computed”. [Setup E2E](../../../../e2e/specs/setup.spec.ts): unconfirmed, stale, changed and imported squad; rejected storage write; different saved duration.                                                                |
| F03  | [initPage](../../../ui/page.ts), [matchPage](../entrypoints/match.ts), [consumeMatchStartIntent](../appStorage.ts), [captureSavedSession and isCurrentSavedSession](../../../ui/sessionStorage.ts) | [Intent tests](../../../../tests/football/matchStartIntent.test.ts): “does not consume if the captured pair changes during asynchronous verification”. [Resume E2E](../../../../e2e/specs/resume.spec.ts): initial replacement of valid and invalid records.                                                                                                                                                                               |
| F04  | [matchPage](../entrypoints/match.ts), [discardSavedSession and decodeSavedSession](../../../ui/sessionStorage.ts), [readItem and removeItem](../appStorage.ts)                                     | [Session tests](../../../../tests/football/sessionStorage.test.ts): discard refuses same-team replacement and team switch; corrupt actual assignments preserve raw bytes. [Resume E2E](../../../../e2e/specs/resume.spec.ts): blocked recovery discard refuses replacement after first confirmation. **Gap:** dedicated discard removal/read-failure verification is missing ([#392](https://github.com/aydabd/match-planner/issues/392)). |
| F05  | [matchPage](../entrypoints/match.ts), [createMatchView.resume, loadLive and continueRunningClock](../../../ui/match.ts)                                                                            | [Resume E2E](../../../../e2e/specs/resume.spec.ts): running, paused, away-time accounting, invalid actual assignment, stale rest metadata, unknown wall-clock anchor. Active-practice zero-away behavior is source-derived; no dedicated branch verification identified.                                                                                                                                                                   |
| F06  | [createMatchView.start and loadLive](../../../ui/match.ts)                                                                                                                                         | [Setup E2E](../../../../e2e/specs/setup.spec.ts): explicit 11v11 duration; start shows format and swap interval; kickoff remains coach-controlled. [Cross-page journeys](../../../../e2e/specs/cross-page-journeys.spec.ts) verify non-11v11 navigation; exact start=1 query is source-derived.                                                                                                                                            |
| F07  | [matchPage](../entrypoints/match.ts)                                                                                                                                                               | [Match page E2E](../../../../e2e/specs/match-page.spec.ts): no active match shows empty state and return link. [Setup E2E](../../../../e2e/specs/setup.spec.ts): stale/unconfirmed kickoff cannot start a match.                                                                                                                                                                                                                           |

The linked implementation and tests were inspected at the stated source revision; they were not re-executed for this document. Historical protected verification: [PR #500 run 52957639481](https://github.com/aydabd/match-planner/actions/runs/52957639481), tested commit `20eae07366b5b6f69b5148c775c13409a78b6392`, tree `f368934df85cb86d6118c53770984b0b109a95d3`, with Check and phone/tablet browser jobs passing. This is historical evidence, not a new verification of `d3d865d0`.

A null read in F04 can also indicate unavailable storage; it is not proof of durable deletion. Update these sequences and their evidence mapping in the same owning change whenever the behavior changes.
