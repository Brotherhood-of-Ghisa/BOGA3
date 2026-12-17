# Connectivity

### connectivity.shared-status · principle · accepted

During normal app use, give general connection problems one shared status. Distinguish the device's connection from a failed Groups read and keep cached content visible.

Settings → Data & sync integrates the network state, its last observed change, the age of the latest error and access to the shared event log. Each completed or failed sync attempt reports its outcome, duration, and entity envelopes acknowledged on push and received on pull, including transfer before failure. The app holds the 100 most recent diagnostic events for the current account in this app session.

For paired backends, Settings shows the confirmed writer until permission expires, then awaits verification. Flavour identifies the build. The log records interruptions, resumptions, writer changes and recovered workouts without credentials.

Why: users can see which connection failed and reach diagnostics from a familiar place.
Code: `apps/mobile/components/connectivity/connection-status.tsx`.
