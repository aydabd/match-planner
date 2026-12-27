# MatchPlanner · Basketball

The local coach pilot supports four national Easy Basket profiles for U8–U12, with a Swedish interface. Orange U11 is initially selected.
It is not publicly released. Follow the [local launch instructions](ARCHITECTURE.md#local-workflow)
to explore it with fictional player numbers or names.

1. On **Start**, choose the applicable profile. Adjust the numbered roster or select named players and add, edit or remove names individually. Confirm the roster (**Bekräfta trupp och fortsätt**) to open the match with its proposed starting lineup. Names are local display labels only and the number distinguishes duplicate names. The roster and profile are locked after match start.
2. On **Match**, start the match and use the visible clock action to pause, resume or explicitly end the period. The large timer shows total observed match time; the remaining time and progress show the current period.
3. The court schematic follows the confirmed match profile. Optionally enable **Planera placeringar**, choose areas relative to the upper basket or use **Föreslå placeringar** to fill an editable draft, then explicitly confirm. Assigned players appear as numbered badges with names (when enabled) and the confirmed location label. Other players on court remain selectable in the clearly labelled unassigned group. Full player labels are visible in the list next to the court. These are planned placements, not tracked positions or recommended formations. Choose an on-court player and then a player on the bench to record a substitution, or cancel the selection; the incoming player remains unassigned until you confirm a placement.
4. Enable **Visa bytesförslag** for suggestions based on recorded playing time, with a preliminary preview during the final running minute before a non-final period ends. Suggestions can only be confirmed during an explicit period pause. The separate **Ut** and **In** lists distinguish outgoing and incoming players. Confirm the suggestion or make your own changes; disable it at any time before match completion.
5. On **Matchrapport**, review recorded substitutions, playing/rest time, participation counts and the measured spread in playing time. Partial reports show only observations so far.
6. On **Om**, find rules for the confirmed match profile, Swedish development guidance and international experience.

The clock is a coach's aid, not the official timekeeper. Confirm local event
rules; the Skåne U10 Cup format and other local variations are not supported. Local recovery is optional on **Start**. Saving stores confirmed numeric match data, not player names; reloading loses unsaved changes. Preview and local test storage is limited to the tab.
