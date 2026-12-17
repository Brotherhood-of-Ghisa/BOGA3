# scripts/dev/ — human-convenience tools

Interactive developer tools for a human at the keyboard. **No gate, agent
workflow, or CI depends on anything in this directory** — agents normally have
no reason to run these.

Both Atlas launchers require a private `~/.config/boga/atlas-test/hosts.json`
(mode 600) with just the hostnames `lan`, `public` and `standby`. Use a LAN IPv4
address, a Funnel hostname and a Supabase hostname. The launchers install
these pins only for synthetic Metro sessions. Tests use reserved examples.

- `dev-atlas.sh` starts Metro for the private Atlas iPhone test from a linked
  worktree. Put the Atlas publishable key in
  `~/.config/boga/atlas-test/publishable-key`. Open the printed URL manually
  in BoGa Dev or Preview on the home LAN or through WireGuard. Confirm Atlas
  on the sign-in screen. Use synthetic credentials and workouts only over HTTP.
  The launcher keeps the ordinary environment files untouched.
- `dev-atlas-recovery.sh` starts the paired synthetic HTTPS client in a
  linked worktree. Use `--check` to validate the private operator file
  `~/.config/boga/atlas-test/recovery.json` without running Metro.
- `dev-lan.sh` — one-stop local dev for a physical phone on the same Wi-Fi:
  boots this slot's Supabase, points `apps/mobile/.env.local` at the Mac's LAN
  IP, starts Expo/Metro over LAN.
- `use-local-mobile-lan-env.sh` — just the env half of the above (also
  `./boga env lan`).
- `use-local-mobile-dev-env.sh` — point the mobile app at the local dev stack
  (`BOGA-dev`, port 65431) after running the dev baseline (also `./boga env dev`).
  Note: per spec 12, `BOGA-dev` is strictly reserved for slot 0 (the main
  checkout); linked worktrees (slot > 0) must use their own isolated slot
  stack (`./boga db up`).
- `use-hosted-mobile-env.sh` — point the mobile app at hosted Supabase using
  credentials from `supabase/.env.hosted` (also `./boga env hosted`).
- `tag-dev-ios.sh` / `tag-preview-ios.sh` — manually read an IPA's version/build,
  tag current `HEAD`, and push to `origin`. Only the dev helper validates the
  bundle ID; neither verifies which commit produced the IPA. Usage:
  `./scripts/dev/tag-dev-ios.sh <path.ipa>`. For the full release sequence with
  optional tagging of an explicit commit SHA, load `docs/procedures/ios-release.md`.
