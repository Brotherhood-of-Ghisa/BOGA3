# BoGa · What changed in 2026

BoGa started with a workout recorder that saved sets on the phone. By December, the same set could update a training programme, count towards a group meet and appear in a coach’s analysis. Ten decisions shaped how those features fit together.

*Dates refer to changes in the repository. App releases follow a separate schedule.*

## Local storage, sync and testing

### 24 February · Save the workout as it happens

We connected the recorder to [local storage](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/501a4698ecd9b882741d3c747d070046cf4279ae) and made [finishing a session](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/9a86e1755cebebbebc50fd5d307d00eb06294abf) a separate action. The app could keep an unfinished workout on the phone and show it again in the session list. Saving a set no longer depended on the lifter reaching the end of the workout.

### 26 May–4 June · Sync changed records in batches

The second sync protocol added server operations to [receive edits](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/cd8703e7f30bf2ddc2d6731ffa28ad5e364da05a) and [return changes](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/71f693048ad258dab0474882ebd71d8a2d9bccf2). The [mobile sync cycle](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/eee3704c8d79dd65d99083d2f540f2a1a7c39cfb) records which rows still need uploading and commits each batch. An interruption leaves a point to resume from. On a new phone, the [first sync](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/2e1feea392c30f03d1c643f0ed9e7ba6533af847) finishes before the training screens open.

On 15 December, we added [an account version](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/d1331e5002bb5adf8ed61b2e1e05278ec2609b1f) so the app can check whether anything changed before fetching whole groups of records.

### 12 September · Give each test environment an explicit owner

Parallel runs already used separate Supabase instances, ports and simulators. We introduced [an explicit lease for each Git worktree](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/497a79631332d997b08e8ebf761fdcf8761633e6). The worktree’s owner reserves the environment at the start and releases it after merge. We retired the automatic cleanup sweep. On 11 October, [Android smoke tests](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/6b9e737f027385d3865aae5c304e00e1dae4c63a) joined the iOS Maestro tests.

## Training data and the workout screen

### 19–20 May · Derive progress from individual sets

We added [shared calculations](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/687d24689bbe015035cef5747b49fa550376e6ac) for estimated one-rep max, training volume and the most reps at a given weight, then connected them to [exercise history](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/cabba42aa243d687ed348322716be9bb99b9b805). Later changes clarified what those numbers mean.

On 27 September, [dated bodyweight readings](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/3009185811d3eddee334f20ff019d7817cb8e126) let the app calculate load using the latest applicable reading at the start of the workout. On 31 October, we [separated set counting from volume allocation](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/e2e1fb76bd25a7e95a739424498abdc20776261c). With secondary muscles included, [three working sets](product/muscle.md) can count as three for a primary muscle and one and a half for a secondary muscle, while volume follows its own allocation rules. <!-- [[muscle.set-count]] [[muscle.secondary-filter]] -->

### 7–10 October · Keep the plan separate from the workout

A [planned exercise block](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/2a9ed88f57dc89bbe86c6d49275cc7fa87a8f3cb) can be brought into a [live session](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/e5c287e9008f7e247cf37195f02b04ef16f33382) alongside exercises added that day. [Programmes](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/afc5b30ef7742a2b2841d16a0b345f300cdaf471) put planned sessions in sequence. On 6 November, [reusable routines](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/2489ef8a27abb1570a673ab5d7c486b60c19f6d6) gave each new workout [fresh progress](product/planner.md) while preserving what the lifter actually did on earlier visits. <!-- [[planner.routine-reuse]] -->

### 5–8 December · Drive optional animations from logged sets

The first [pixel characters](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/7d6e8e8478360a26a923e10eab6b6fd7a005fb1c) appeared on the rest timer and squat cards. We then connected the [exercise logger](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/77bfe916090ebed4d948a2b050e8f344f581996e) to the confirmed set. With playback set to follow the log, a set of five reps makes the character perform five reps. A new estimated one-rep-max record can [trigger a celebration](product/sprites.md). <!-- [[sprites.workout-reactions]] [[sprites.settings]] -->

## Private groups and competition

### 11–16 September · Link personal exercises to shared leaderboards

After adding [private membership and invitations](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/1a5e5822cf095a43a48a71bb345d2f71cbba108e), we let members [link their own exercise names](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/ec1524304c09b2af43bc55d23ece5700393179a7) to a common group exercise. The [leaderboard](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/c241004b02dd6b859f0c5e7da3a7611201fee330) can compare results while each lifter keeps their own library. On 8 October, [certification moved to the individual set](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/3b8bf318f1ffb9a0e34ec818bf6d2fb265ef4e7c). Another member can [witness it once](product/groups.md) for all eligible Certified boards. <!-- [[groups.certification]] -->

### 27–28 November · Count only workouts entered in a meet

Joining a meet puts a member on the roster. The lifter chooses which eligible [sessions to link](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/73128ed472661a521a8e44090137ebf5349edbab), so a workout during the meet window can still be ordinary training. The [scoring service](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/885bdf6d3ea0e84ef74cc1fb246512b57f843b5d) keeps results live through a [24-hour window](product/meets.md) after the meet ends, then takes a snapshot once it has processed the submitted sets. <!-- [[meets.results]] [[meets.linking]] -->

## Connected AI coaches

### 11 October–10 November · Give planning and logging separate permissions

We added [planning tools](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/feb10e50a83c920359abb718ab7ea182c2c5a7a2) to the Model Context Protocol service and later let coaches [manage exercises](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/5e0ec67f23900c80a8b2f9eb0bd641e9ca6c5398). [Logging a live workout](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/9460d9e51df1689a24a3c30d367bf718cc53cc33) required a separate permission and a rule for concurrent edits. The app or the coach controls the workout at any one time. [A handover](product/agents.md) keeps the same workout and sets, and the lifter can take control back. <!-- [[agents.write-access]] -->

### 27–29 November · Let coaches make predictions in participating groups

Groups can [enable a weekly prediction board](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/4ffd1a9b3cde53143b1476b7121ca703a15e196b). Connected coaches [make and counter offers](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/80c75cc2d979edc302a258fd0c334125ae65ff42) based on group-visible performance. For example, a coach can predict whether the group will set at least five records this week. Each coach can commit up to [100 play points](product/agents.md) per group per week across open and matched offers. Members follow the [board and results](https://github.com/Brotherhood-of-Ghisa/BOGA3/commit/c831831a62f26c3866e9911199511d0f0bd61cfe) as workouts come in. Only coaches place predictions. <!-- [[agents.group-predictions]] -->

---

[Back to BoGa](../README.md) · [Daily development log](https://github.com/Brotherhood-of-Ghisa/BOGA3/discussions/920)
