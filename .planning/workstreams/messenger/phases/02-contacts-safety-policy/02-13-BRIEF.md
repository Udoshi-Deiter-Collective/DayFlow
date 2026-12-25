# Brief for gap plan 02-13: a block ends every shared room

Owner's decision, 2026-12-24 (answers "No" on D-45 and on D-30/D-56, then "A"): when someone blocks a person,
the one who blocks leaves the groups they share. It applies to all ages. It replaces D-30, D-45 and the part of
D-38 and D-56 that keeps two people apart inside one group. Record it as D-62.

Rules
1. Block: the room job takes the blocker out of every shared room, direct or group, and declines open invitations
   from the blocked person, and invitations of the blocker to rooms that hold the blocked person.
2. The blocked person is refused nothing in a group of three or more because of the block, also not while the job
   has yet to run. In that time the to-device guard already withholds new keys in both directions.
   Direct rooms and groups of two stay as they are: refused at once, the same as after a removal (D-56, D-60).
3. After the block the blocker may not write in a group that still holds the blocked person. They are leaving it.
4. The two cannot be brought together again: every invitation and join that would do so is refused, whatever the
   ages and whoever invites, without a reason. A third person may notice the refusal: list it as a known limit.
5. An unblock does not bring anyone back into a group.
6. A plain removal of a contact changes nothing in groups of three or more adults, or of minors of the same rule.
   One adult and one minor must be contacts to share a group (PRD 18.6), so when either ends that contact, the
   one who ended it leaves their shared groups, too. No send is refused to the other in a way that shows it.
   (This exception was told to the owner on 2026-12-24.)
7. Check what happens to a group when its creator leaves by a block: somebody must still be able to run it.
   If nobody could, choose the smallest safe rule and record it.
8. Both ways round, several groups, both blocking each other, block during an invite or join, retry after an
   outage, deleted accounts, a job that partly failed.

Also: PRD amendment 18.6, ADR-0015 if it states the old rule, both READMEs, REQUIREMENTS (known limit of MSG-156),
docs/DayFlow-Messenger-Plan.md:163, STATE.md (owner's answers), 02-VERIFICATION follow-up, and the Phase 3 plans and
UI spec that cite D-30, D-45 or D-56 (03-06, 03-08, 03-09, 03-15, 03-32, 03-CONTEXT, 03-UI-SPEC, 03-VALIDATION).
For Phase 4: before confirming a block the client lists the groups that the person will leave.

Also open: merge main (new version notice, 125b2b5) into feature/messenger before 03-03, so that the base sizes of
D-37 include it.
