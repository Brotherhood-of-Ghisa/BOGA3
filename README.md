# BoGa

## The app

**BoGa is a strength-training log for iOS and Android.** Lifters record sets on their phone, follow a training programme and compare results over time. After the first sync, they can log workouts offline and sync changes when they reconnect.

- **Workout logging.** A session can combine planned exercises with sets added on the day. Each exercise can have its own [rest timer](docs/product/timer.md), load settings and training history. <!-- [[timer.rest-default]] -->
- **Training plans.** A standalone plan can become a [reusable routine](docs/product/planner.md). Programmes arrange sessions in sequence and distinguish completed work from skipped blocks. <!-- [[planner.routine-reuse]] [[planner.progress-outcomes]] -->
- **Progress.** Exercise history tracks volume, personal records and [estimated one-rep max](docs/product/1rm.md). Muscle views show how working sets are distributed across the week. <!-- [[1rm.formula]] [[muscle.set-count]] -->
- **Private groups.** Members link their exercises to a shared list, compare results on leaderboards, [certify sets they witnessed](docs/product/groups.md) and enter group meets. <!-- [[groups.certification]] [[meets.linking]] -->

## The technology

The mobile app uses Expo, React Native and TypeScript. Drizzle manages the SQLite database on the phone. Supabase provides authentication, data synchronisation and group services.

- **Local storage and sync.** The recorder saves edits as they happen. The sync client tracks changed rows and server versions so an interrupted transfer can resume from the last committed batch.
- **Training calculations.** Shared rules define [which sets count](docs/product/set.md), how per-side loads and bodyweight affect the figures, and how to allocate work across muscles. <!-- [[set.eligibility]] [[muscle.set-count]] -->
- **AI coaching.** A Model Context Protocol (MCP) service lets a connected coach read synced training history. [Separate permissions](docs/product/agents.md) govern planning and workout logging. Only one participant can edit a live workout at a time. <!-- [[agents.write-access]] -->
- **Testing.** Jest covers application logic, local Supabase tests exercise the backend, and Maestro runs workflows on iOS simulators and Android emulators. Each development worktree gets its own test environment.

## Links

[What changed in 2026](docs/what-changed-2026.md)

[Runbook](RUNBOOK.md) · [Architecture](docs/specs/03-technical-architecture.md) · [Training metrics](docs/specs/tech/training-metrics-contract.md) · [Connected coaches](docs/product/agents.md) · [Test guide](docs/specs/02-quality-and-test-gates.md)

[Screenshots](docs/screenshots) · [Daily development log](https://github.com/Brotherhood-of-Ghisa/BOGA3/discussions/920)
