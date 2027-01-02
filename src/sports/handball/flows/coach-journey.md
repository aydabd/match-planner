# Coach journey

Current behavior follows the linked source. These sequences cover the local
coach journey from roster confirmation to match history, not planned backend
endpoints. Player labels remain in memory. Practice is a separate preview journey.

## Prepare the match

```mermaid
sequenceDiagram
    actor C as Coach
    participant U as Match UI (entrypoint.ts)
    participant D as matchSession.ts
    participant J as Recovery journal

    C->>U: H01 Select profile and confirm roster
    alt Invalid profile, roster or pending name
        U-->>C: Stay on Matchplan, show validation when applicable
    else Existing local saving prevents new roster
        U-->>C: Pause or delete saving first
    else Valid new roster
        U->>D: createHandballSession with numeric player slots
        D-->>U: Ready session, unknown availability
        U->>J: beginHandballJournal
        U-->>C: Match view, confirm availability
    else Roster unchanged
        U-->>C: Match view preserves existing preparation
    end
    C->>U: H02 Confirm player status or remaining unknown players
    U->>D: availabilityObservation
    D-->>U: Captured action
    U->>U: Apply and render availability (H05)
    alt Coach requests starting proposal (optional)
        C->>U: Select available keeper and request proposal
        U->>D: suggestStartingLineup
        D-->>U: Proposed players and keeper
        U->>U: Project startingAttackPlan and courtDisplay without writes
        U-->>C: Show planned board, lock actual lineup edits and kickoff until apply or cancel
        alt Coach accepts current proposal
            U->>D: applyHandballAction(set-lineup)
            D-->>U: Committed ready lineup, no match event
        else Cancelled or stale proposal
            U-->>C: Restore current board, no proposal applied
        end
    else Coach chooses or edits lineup manually
        C->>U: Select players and keeper
        U->>D: applyHandballAction(set-lineup)
        D-->>U: Accepted ready lineup or rejected input
    end
    C->>U: Start half
    U->>D: assessAvailability of actual lineup
    alt Unknown or conflicting availability
        U-->>C: Request factual acknowledgement
        alt Coach confirms
            U->>D: applyHandballAction(start-half)
            D-->>U: Accepted start or rejected observation
        else Coach cancels
            U-->>C: Stay ready
        end
    else Confirmed availability
        U->>D: applyHandballAction(start-half)
        D-->>U: Accepted start or rejected observation
    end
    U-->>C: Show actual state and lock confirmed profile and roster after kickoff
```

## Record official time and substitutions

```mermaid
sequenceDiagram
    actor C as Coach
    participant U as Match UI (entrypoint.ts)
    participant D as matchSession.ts
    participant R as reviewReminder.ts
    participant V as matchView.ts
    participant T as tacticalRevisions.ts

    C->>U: H03 Register official time, stop, resume, correct or finish half
    U->>U: Parse observed official time for selected profile
    alt Invalid time
        U-->>C: Show error, preserve recorded facts
    else Valid input
        U->>D: applyHandballAction(clock action)
        alt Invalid domain transition
            D-->>U: Refusal
            U-->>C: Show error, preserve recorded facts
        else Accepted observation
            D-->>U: Updated measured intervals and actual state
            U->>V: Project recorded state
            V-->>U: Recorded view
            U-->>C: Actual clock, status and separate estimate
        end
    end
    opt Local estimated clock active
        U->>U: Advance display only from device time
        Note over U,D: No official observation or measured play created by timer
    end
    opt H04 Coach enables advisory review and chooses interval
        C->>U: Enable review, select interval
        U->>R: reviewReminder(recorded state, schedule)
        alt Evidence or eligible players insufficient, or no active review
            R-->>U: Non-actionable state
            U-->>C: Reason or registered countdown
        else Preparation or due with confirmed eligible players
            R-->>U: Advisory outgoing and incoming pair
            U-->>C: Show review and registered countdown
            alt Confirm current review at matching registered time
                C->>U: Apply proposal
                U->>D: applyHandballAction(set-lineup)
            else Explicit ignore at matching registered time
                C->>U: Ignore review
                U->>R: ignoreReview
                Note over U,D: No actual lineup or event changed by ignore
            end
        end
    end
    opt H04 Coach records actual manual swap, vacancy or goalkeeper with or without review
        alt Selected outgoing player and eligible bench player
            C->>U: Select outgoing and then incoming player on board
            U->>U: Revalidate current membership and eligibility
        else Waiting player or vacancy to fill
            C->>U: Select outside player on board
            U-->>C: Contextual status and explicit observed entry if lineup permits
            alt Coach chooses observed entry
                C->>U: Register entry or observed deviation
            else Selection cancelled or no permitted entry
                U-->>C: No lineup action
            end
        else Explicit removal or keeper change
            C->>U: Remove selected player or choose actual keeper
            U->>U: Keep keeper explicit, mark unknown when removed
        end
        opt Actual lineup action requested
            U->>U: updateLineup checks official time input and current state
            alt Invalid time
                U-->>C: Show error, preserve recorded facts
            else Incoming availability not confirmed during play
                U-->>C: Confirm actual observation or cancel
                alt Coach confirms observation
                    U->>D: applyHandballAction(set-lineup)
                else Coach refuses
                    U-->>C: No lineup action
                end
            else Acknowledged actual input
                U->>D: applyHandballAction(set-lineup)
            end
        end
    end
    Note over U,D: Observed substitutions and optional observations are distinct from advice and planned roles
    U->>V: Project accepted facts or keep prior state on error
    V-->>U: Recorded view
    U-->>C: Recorded view and measured participation
    opt Coach edits optional planned attacking roles
        C->>U: Assign, swap, clear, suggest or reverse role edit
        U->>T: Commit or reverse tactical revision
        T-->>U: Accepted plan or rejected edit
        Note over U,T: Accept only within current bounds. No measured play or actual substitution created.
        U-->>C: Updated plan or rejection
    end
```

## Availability and local persistence

```mermaid
sequenceDiagram
    actor C as Coach
    participant U as Match UI (entrypoint.ts)
    participant D as matchSession.ts
    participant J as recoveryJournal.ts
    participant S as recoverySnapshot.ts
    participant L as Local recovery lease

    alt H05 Before kickoff
        C->>U: Select player status or confirm remaining unknown players
    else During active half or half pause
        opt Coach uses availability shortcut
            C->>U: Activate shortcut
            U->>U: Disarm pending pair or context and clear observations if selected
            U-->>C: Focus eligible bench first, then waiting or on-court player
        end
        C->>U: Select on-court or waiting player, or eligible bench with no outgoing selection
        U-->>C: Show selected player status and cancel beside court, keyboard selection from bench opens actions directly
        C->>U: Choose actual availability action
    end
    opt Running clock or removal from court
        U-->>C: Confirm observed time or removal as applicable
    end
    alt Cancelled or invalid time
        U-->>C: No accepted action
    else Accepted input
        U->>D: applyHandballAction(observe-availability)
        alt Stale or invalid observation
            D-->>U: Refusal
            U-->>C: Error, existing facts retained
        else Valid candidate
            D-->>U: Prospective actual state
            opt Local saving enabled
                U->>J: appendHandballJournal (prospective)
                U->>S: encodeHandballSnapshot with reconciled plan
                S-->>U: Candidate bytes or failure
                alt Encoding succeeds
                    U->>L: write candidate bytes
                    L-->>U: Written or failure result
                end
            end
            alt Write unacknowledged (unavailable)
                U->>L: Release lease
                U-->>C: Saving paused, explicitly reopen to reconcile uncertain stored result
                Note over U,D: Existing status and lineup retained in memory
            else Encoding or other write failure
                U-->>C: Error, existing status and lineup retained
            else Saving inactive or candidate acknowledged
                U->>U: Commit state, record action and reconcile plan
                opt Active half or half pause
                    U->>U: Clear pending pair and observation controls, keep selected player ID
                    U-->>C: Focus cancel in the updated player context without jumping to another group
                end
                U-->>C: Updated actual status and measured participation
            end
        end
    end
    Note over C,U: Returning player does not enter court automatically
    Note over U,L: Ordinary actual clock and lineup actions commit in memory before optional saveRecovery. Unavailable saving pauses saving, not actual action. Other save failures remain visible.
    C->>U: H06 Open local saving explicitly
    U->>L: openBrowserRecovery
    alt Lease unavailable or contended
        U-->>C: Saving unavailable
    else Lease ready
        U->>L: read
        alt Empty
            U-->>C: Enable saving after confirmed roster
            C->>U: Enable local saving
            U->>S: Encode confirmed snapshot
            U->>L: write if encoding succeeds
            U-->>C: Show save result
        else Oversized record
            U-->>C: Explicit discard required before new save
        else Read unavailable
            U->>L: release
            U-->>C: Saving could not be read
        else Saved record
            U->>S: readHandballSnapshot (journal replay)
            alt Invalid or unsupported snapshot
                U-->>C: Preserve record until explicit discard
            else Valid snapshot
                U-->>C: Resume or discard, no automatic replacement
                C->>U: Resume
                U->>D: markHandballSessionRecovered
                D-->>U: Restore facts, mark live availability unknown and sync pending
                U->>U: Restore numeric roster, plan and review preferences
                U->>L: Save restored snapshot if encoded
                U-->>C: Show save result
                alt Restored active half or half pause
                    U-->>C: Confirm time, half, phase, clock, keeper and lineup
                    C->>U: Register official synchronization
                    U->>D: applyHandballAction(recover-sync)
                    D-->>U: Accept observed facts or reject invalid sync
                    Note over U,D: Missing interval never credited as measured play
                else Ready or finished match
                    U-->>C: Restore without live synchronization
                end
            end
        end
    end
    opt Explicit discard of saved record
        C->>U: Discard
        U->>L: remove
        alt Deletion acknowledged
            U-->>C: Saved record removed, saving off
        else Deletion unacknowledged (unavailable)
            U->>L: Release lease
            U-->>C: Saving paused, explicitly reopen to reconcile uncertain stored result
            Note over U,L: Further match actions do not recreate record automatically
        else Other deletion failure
            U-->>C: Error, existing recovery state retained
        end
    end
    opt H07 Page hide and persisted return
        U->>L: Save if enabled, then release lease
        U->>U: On return, clear estimated clock anchors
        opt Saving was enabled before departure
            U->>D: markHandballSessionRecovered
            U-->>C: Saving paused, retain failure notice if save failed
        end
        Note over U,L: No automatic lease reopening or unobserved elapsed time credited
    end
```

## Review and retain match facts

```mermaid
sequenceDiagram
    actor C as Coach
    participant U as Match UI (entrypoint.ts)
    participant R as handballReport.ts
    participant H as historyFlow.ts
    participant E as historyEnvelope.ts
    participant L as Local history lease

    C->>U: H08 Open Matchanalys
    U->>R: Project recorded match observations
    R-->>U: Measured play, nonplaying buckets and coverage
    U-->>C: Show report
    Note over U,R: Planned role revisions stay separate from observed match facts
    opt Coach wants season history
        C->>U: Open Matcharkiv and local history
        U->>H: open
        H->>L: Acquire lease and read archive
        alt Unable to open valid archive
            H-->>U: Unable to open archive
            U-->>C: Show unavailable or invalid state
        else Ready
            opt Explicit creation of missing scope
                C->>U: Create team, season or profile
                U->>H: Create scoped archive entry
                H->>E: Validate candidate scope
                H->>L: write if valid
                H-->>U: Acknowledged or refused
            end
            opt History remains ready after scope creation
                C->>U: Choose team, season, profile, date and coverage
                U->>H: save(scope, session, identity, date, coverage)
                alt Identity, terminal state or profile invalid
                    H-->>U: Refuse save
                else Candidate facts
                    H->>E: Validate and update scoped archive
                    alt Exact retry
                        H-->>U: Unchanged, no write
                    else Conflict or invalid input
                        H-->>U: Refuse, previous archive retained
                    else Valid new archive
                        H->>L: write
                        L-->>H: Written or failure
                        Note over H,L: Replace in-memory archive only on acknowledgement
                    end
                end
                opt Explicit whole-history deletion while lease is held
                    C->>U: Confirm deletion
                    U->>H: deleteAll
                    H->>L: remove
                    L-->>H: Deleted or failure
                end
            end
            alt Any create, edit, save or delete returns unavailable
                H->>H: Clear cached raw and archive
                H->>L: Release lease
                H-->>U: Unavailable, stored result uncertain
                U-->>C: Reopen history explicitly before further edits
            else Other result
                U-->>C: Report outcome and scoped statistics
            end
        end
    end
```

## Source and verification

| Step | Implementation                                                                                                                                                                                                 | Test evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H01  | [mount and roster submit](../entrypoint.ts), [createHandballSession](../matchSession.ts), [roster labels](../rosterLabels.ts)                                                                                  | [Match E2E](../../../../e2e/handball/match.spec.ts): explicit profile, named roster and confirmed roster preservation. [Session tests](../../../../tests/handball/handballMatchSession.test.ts): missing or unsupported profiles; [roster labels](../../../../tests/handball/rosterLabels.test.ts).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| H02  | [registerAvailability, starting proposal and start](../entrypoint.ts), [availabilityObservation, suggestStartingLineup and assessAvailability](../matchSession.ts)                                             | [Match E2E](../../../../e2e/handball/match.spec.ts): starting proposal, late arrival and withdrawal, conflicting entry, unknown/conflicting kickoff. [Eligibility](../../../../tests/handball/eligibility.test.ts) and [starting lineup](../../../../tests/handball/startingLineup.test.ts): explicit available keeper, stale observations and numeric roster ordering.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H03  | [clockAction, observedTime, apply](../entrypoint.ts), [official observations](../matchSession.ts), [match view](../matchView.ts)                                                                               | [Match E2E](../../../../e2e/handball/match.spec.ts): explicit education stoppage, correction, rejected time, distinct estimated/official clocks and interruption. [Session tests](../../../../tests/handball/handballMatchSession.test.ts): conservation, stopped time, invalid transitions, missing time and corrections.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H04  | [reviewReminder and ignoreReview](../reviewReminder.ts), [renderReview, playerButton, selectedEntry, updateLineup and attacking plan controls](../entrypoint.ts), [planned revisions](../tacticalRevisions.ts) | [Review tests](../../../../tests/handball/reviewReminder.test.ts): explicit interval, measured play, ignore and suppression. [Match E2E](../../../../e2e/handball/match.spec.ts): optional reviews, countdown and explicit ignore, manual changes, no reminder without eligible players or complete time, observed swap facts and accepted attack edits/correction. [Tactical revisions](../../../../tests/handball/tacticalRevisions.test.ts): accepted plan does not change actual facts, rejects stale, full or incompatible edits. Candidate scenario changes, not executed: [Match E2E](../../../../e2e/handball/match.spec.ts), “observed conflicting entry remains factual and never becomes a recommendation” and “keeper withdrawal leaves vacancy and halftime return is not an insertion”.                                                                                                                                                                                                                                                                                                                                                                               |
| H05  | [renderAvailability, registerAvailability, availabilityShortcut, apply and saveRecovery](../entrypoint.ts), [journal](../recoveryJournal.ts), [snapshot](../recoverySnapshot.ts)                               | [Eligibility tests](../../../../tests/handball/eligibility.test.ts): stale membership/time/status, exact prior bytes at envelope cap, measured buckets. [Recovery E2E](../../../../e2e/handball/recovery.spec.ts): near-cap damaged audit refuses status mutation while allowing actual time. “Unacknowledged availability write pauses saving but not actual match timing” verifies the unavailable branch; [shared storage tests](../../../../tests/recoveryStorage.test.ts): ignored writes quarantine mutations until reopen, unconfirmed writes do not roll back actual stored bytes. Candidate scenario changes, not executed: [Match E2E](../../../../e2e/handball/match.spec.ts), “late arrival and withdrawal affect confirmed eligibility without inventing play”, “keeper withdrawal leaves vacancy and halftime return is not an insertion”, “availability shortcut disarms a selected outgoing player before keyboard entry”, “accepted non-removing availability clears a pending pair and its observations”, and added open-context keyboard/touch, 320×640 and 390×844 reflow and axe assertions in “named roster uses explicit local labels and numeric identity”. |
| H06  | [recovery-open, recovery-resume, recovery-sync-apply](../entrypoint.ts), [journal](../recoveryJournal.ts), [snapshot](../recoverySnapshot.ts), [recovery transition](../matchSession.ts)                       | [Recovery E2E](../../../../e2e/handball/recovery.spec.ts): numeric recovery, competing lease or invalid record, legacy and damaged audit, canonical production persistence, “ignored recovery deletion cannot recreate the record on further match actions”. [Shared storage tests](../../../../tests/recoveryStorage.test.ts): deletion requires empty readback. [Journal](../../../../tests/handball/recoveryJournal.test.ts), [snapshot](../../../../tests/handball/recoverySnapshot.test.ts) and [sync](../../../../tests/handball/recoverySync.test.ts) tests: exact replay, bounds, explicit sync, unknown availability and preserved measured time.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| H07  | [pagehide and persisted pageshow handlers](../entrypoint.ts)                                                                                                                                                   | [Recovery E2E](../../../../e2e/handball/recovery.spec.ts): return without opt-in never enables saving, failed pagehide save remains visible after official sync. [Sync tests](../../../../tests/handball/recoverySync.test.ts): no missing-time credit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| H08  | [handballReport](../handballReport.ts), [mountHandballHistory](../entrypoint.ts), [history flow](../historyFlow.ts), [history envelope](../historyEnvelope.ts)                                                 | [Match E2E](../../../../e2e/handball/match.spec.ts): actual measured play and narrow observed substitution evidence. [History E2E](../../../../e2e/handball/history.spec.ts): scoped filters, exact retries, contended/corrupt archive. [Report](../../../../tests/handball/handballReport.test.ts), [history flow](../../../../tests/handball/historyFlow.test.ts), [envelope](../../../../tests/handball/historyEnvelope.test.ts): coverage, identity, invalid input, conflicts, failed writes and “requires fresh history reconciliation after an unacknowledged mutation”.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

Historical protected verification: [PR #499 run 52968630318](https://github.com/aydabd/match-planner/actions/runs/52968630318), tested head `be886f864b182397c684c0bda217778cf4768a13`, actual merged commit `d4379f61ad5609df4fde08c5ea10e4ff6cfd780d`. The [Handball browser job](https://github.com/aydabd/match-planner/actions/runs/52968630318/job/163998973157) executed 83 passing and three conditionally skipped tests across phone/tablet. The 61 sport-owned source, unit and browser file blobs at that merged commit match those at `01cdb5ed85c99e47bbdcd97a23acd1cc0afda303`. This is historical evidence, not fresh execution or manual device acceptance.

Subsequent protected storage verification: [PR #519 run 53095216145](https://github.com/aydabd/match-planner/actions/runs/53095216145), tested head `aeaec4ca6680a69c37c1572f8f309b2f8a808caf`, actual merged commit `67bab1055728d0a39c9247c423f548e9ad643ced`. The [Handball browser job](https://github.com/aydabd/match-planner/actions/runs/53095216145/job/164415726458) executed 87 passing and three conditionally skipped tests across phone/tablet, including both new recovery scenarios on both devices. Acknowledgement failure does not establish which bytes ultimately remain stored.

Update the diagram and evidence row in the owning behavior change. A diagram is not itself proof of a tested branch, transactional storage, or a backend capability.
