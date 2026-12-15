#!/usr/bin/env bash
# Sourced by sync-push-contract.sh: current kg-only readings, the private
# calculation preference, the synced muscle targets and contribution fields
# share the normal sync v3 LWW contract. Reuse the parent lane's isolated
# owners, helpers and cleanup.

echo "[sync-push] optional bodyweight sync v3 round-trip and owner isolation"
BW_SETTING_ID="settings"
BW_ID="push-weight-${RUN_TAG}"
BW_SESSION_ID="push-session-bodyweight-${RUN_TAG}"
BW_DEF_ID="push-exdef-bodyweight-${RUN_TAG}"
BW_SX_ID="push-sx-bodyweight-${RUN_TAG}"
BW_SET_ID="push-set-bodyweight-${RUN_TAG}"
# The preceding backend suites share this fixture owner. This scenario owns
# and cleans its settings row, so remove their choices before testing an insert.
service_delete user_settings "owner_user_id=eq.${USER_A_UUID}&id=eq.settings"
assert_status 204 "fresh settings reset"
# A fresh bodyweight-only insert omits the counting fields. The new Sets
# default is false, while the unknown Volume choice remains null for adoption.
sync_push "${USER_A_TOKEN}" "$(jq -nc --argjson ts "$((BASE_MS - 1))" '
  {entities: [{type: "user_settings", id: "settings", client_updated_at_ms: $ts,
    fields: {bodyweight_calculations_enabled: true, created_at: $ts, updated_at: $ts, deleted_at: null}}]}')"
assert_status 200 "fresh bodyweight-only settings"
user_select user_settings "id=eq.settings&select=count_secondary_muscles,volume_primary_only" "${USER_A_TOKEN}"
assert_json_expr '.[0] == {count_secondary_muscles: false, volume_primary_only: null}' \
  "a fresh insert uses direct Sets without inventing a Volume choice"
BW_BODY="$(jq -nc --arg reading "${BW_ID}" --arg session "${BW_SESSION_ID}" \
  --arg def "${BW_DEF_ID}" --arg sx "${BW_SX_ID}" --arg set "${BW_SET_ID}" --argjson ts "${BASE_MS}" '
  {entities: [
    {type: "user_settings", id: "settings", client_updated_at_ms: $ts,
     fields: {bodyweight_calculations_enabled: true, weekly_working_set_target: 10, muscle_target_mode: "per_muscle",
              muscle_target_overrides: "{\"broad\": {\"chest\": 12}}", count_secondary_muscles: false, volume_primary_only: true,
              muscle_targets: "{\"cm_chest\": 12}",
              combined_muscles: "[{\"key\": \"cm_chest\", \"name\": \"Chest\", \"family\": \"Chest\"}]",
              created_at: $ts, updated_at: $ts, deleted_at: null}},
    {type: "body_weight_measurements", id: $reading, client_updated_at_ms: $ts,
     fields: {weight_kg: 79.83225712, measured_at: $ts, source: "manual", external_id: null, ignored: false,
              created_at: $ts, updated_at: $ts, deleted_at: null}},
    {type: "sessions", id: $session, client_updated_at_ms: $ts,
     fields: {gym_id: null, source_plan_id: null, status: "completed", started_at: $ts, completed_at: ($ts+60000), duration_sec: 60,
              created_at: $ts, updated_at: $ts, deleted_at: null}},
    {type: "exercise_definitions", id: $def, client_updated_at_ms: $ts,
     fields: {name: "Pull-Up", recording_mode: "reps", load_input_mode: "total_load", bodyweight_contribution: 1,
              split_by_gym: false, rest_timer_sec: 90, sprite_animation: "squat", created_at: $ts, updated_at: $ts, deleted_at: null}},
    {type: "session_exercises", id: $sx, client_updated_at_ms: $ts,
     fields: {session_id: $session, exercise_definition_id: $def, source_plan_exercise_id: null,
              name: "Pull-Up", machine_name: null,
              order_index: 0, created_at: $ts, updated_at: $ts, deleted_at: null}},
    {type: "exercise_sets", id: $set, client_updated_at_ms: $ts,
     fields: {session_exercise_id: $sx, source_plan_set_id: null, order_index: 0, weight_value: "20", reps_value: "8", set_type: null,
              recording_mode: "reps", duration_sec: null,
              planned_weight_value: "10", planned_reps_value: "10", planned_set_type: null,
              performance_status: null, created_at: $ts, updated_at: $ts, deleted_at: null}}
  ]}')"
sync_push "${USER_A_TOKEN}" "${BW_BODY}"
assert_status 200 "optional bodyweight initial push"
assert_json_expr '.ok == true' "optional bodyweight initial ack"

# Drain each layer because the shared fixture account can contain seeded rows.
# Only THIS run's six rows matter, so every page is filtered to those ids
# before being appended; otherwise a full 200-row page blows the OS argument
# limit (ARG_MAX) when the accumulator is passed back through jq argv.
bw_pull_layer() {
  local layer="$1" cursor=null accumulated='[]' guard=0 selected file
  file="$(mktemp)"
  while (( guard < 1000 )); do
    guard=$((guard + 1))
    http_request POST "${API_URL}/rest/v1/rpc/sync_pull" "${USER_A_TOKEN}" "${ANON_KEY}" app_public \
      "$(jq -nc --argjson layer "${layer}" --argjson cursor "${cursor}" '{layer:$layer,limit:200,cursor:$cursor}')"
    assert_status 200 "bodyweight pull layer ${layer}"
    assert_json_expr '.entities | type == "array"' "bodyweight valid pull page"
    printf '%s' "${REQUEST_BODY}" > "${file}"
    selected="$(jq -c --arg setting "${BW_SETTING_ID}" --arg reading "${BW_ID}" \
      --arg session "${BW_SESSION_ID}" --arg def "${BW_DEF_ID}" --arg sx "${BW_SX_ID}" --arg set "${BW_SET_ID}" '
      [.entities[] | select(
        (.type == "user_settings" and .id == $setting)
        or (.type == "body_weight_measurements" and .id == $reading)
        or (.type == "sessions" and .id == $session)
        or (.type == "exercise_definitions" and .id == $def)
        or (.type == "session_exercises" and .id == $sx)
        or (.type == "exercise_sets" and .id == $set))]' "${file}")"
    accumulated="$(jq -nc --argjson a "${accumulated}" --argjson b "${selected}" '$a + $b')"
    if [[ "$(jq -r '.has_more' "${file}")" == false ]]; then
      break
    fi
    cursor="$(jq -c '.next_cursor' "${file}")"
  done
  rm -f "${file}"
  if (( guard >= 1000 )); then
    echo '[fail] bodyweight pull drain exceeded page guard' >&2
    exit 1
  fi
  # The layer's own rows were selected out; the round-trip assertion compares
  # each expected seed row against this filtered set.
  REQUEST_BODY="$(jq -nc --argjson entities "${accumulated}" '{entities: ($entities | unique_by(.type, .id))}')"
}

for bw_layer in 0 1 2 3 4 5; do
  bw_pull_layer "${bw_layer}"
  bw_expected_types='[]'
  case "${bw_layer}" in
    0) bw_expected_types='["user_settings","exercise_definitions"]' ;;
    1) bw_expected_types='[]' ;;
    3) bw_expected_types='["sessions"]' ;;
    4) bw_expected_types='["session_exercises"]' ;;
    5) bw_expected_types='["exercise_sets","body_weight_measurements"]' ;;
  esac
  assert_json_expr --argjson expected "${BW_BODY}" --argjson types "${bw_expected_types}" \
    '.entities as $rows | all($expected.entities[] | select(.type as $t | $types | index($t));
      . as $e | ($e.fields + (if $e.type == "session_exercises" then {exclude_from_groups:false,share_incognito_name:false} else {} end) + (if (["sessions","session_exercises","exercise_sets","session_exercise_tags"] | index($e.type)) then {merge_revision:0} else {} end) + (if (["sessions","session_exercises","exercise_sets"] | index($e.type)) then {source_plan_use_id:null} else {} end) + (if $e.type == "sessions" then {logging_client_id:null,logging_granted_at:null} else {} end)) as $fields | any($rows[]; .id == $e.id and .type == $e.type and .fields == $fields))' \
    "all current bodyweight fields round-trip layer ${bw_layer}"
done

# Preference and readings both obey LWW and remain owner-private.
BW_SETTINGS_NEW="$(printf '%s' "${BW_BODY}" | jq '
  {entities: [.entities[] | select(.type=="user_settings") |
    .client_updated_at_ms += 100 | .fields.bodyweight_calculations_enabled = false |
    .fields.updated_at = .client_updated_at_ms]}')"
sync_push "${USER_A_TOKEN}" "${BW_SETTINGS_NEW}"
assert_status 200 "preference update"
user_select user_settings "id=eq.settings&select=bodyweight_calculations_enabled" "${USER_A_TOKEN}"
assert_json_expr '.[0].bodyweight_calculations_enabled == false' "preference update persisted"
sync_push "${USER_A_TOKEN}" "$(printf '%s' "${BW_BODY}" | jq '{entities:[.entities[]|select(.type=="user_settings")]}')"
assert_status 200 "stale preference acknowledged"
user_select user_settings "id=eq.settings&select=bodyweight_calculations_enabled" "${USER_A_TOKEN}"
assert_json_expr '.[0].bodyweight_calculations_enabled == false' "stale preference cannot overwrite"

# Synced muscle targets: a push that omits the keys (an app predating them) or
# carries null (a device that has not adopted them yet) keeps the stored
# values; the overrides must have the shape the app validates.
bw_push_settings() {
  local at="$1" fields="$2"
  sync_push "${USER_A_TOKEN}" "$(jq -nc --argjson at "${at}" --argjson extra "${fields}" '
    {entities: [{type: "user_settings", id: "settings", client_updated_at_ms: $at,
      fields: ({bodyweight_calculations_enabled: true, created_at: $at, updated_at: $at, deleted_at: null} + $extra)}]}')"
}
bw_targets_unchanged() {
  user_select user_settings "id=eq.settings&select=bodyweight_calculations_enabled,weekly_working_set_target,muscle_target_mode,muscle_target_overrides,muscle_targets,combined_muscles,count_secondary_muscles,volume_primary_only" "${USER_A_TOKEN}"
  assert_json_expr '.[0] == {bodyweight_calculations_enabled: true, weekly_working_set_target: 10,
    muscle_target_mode: "per_muscle", muscle_target_overrides: {broad: {chest: 12}}, muscle_targets: {cm_chest: 12},
    combined_muscles: [{key: "cm_chest", name: "Chest", family: "Chest"}],
    count_secondary_muscles: false, volume_primary_only: true}' "$1"
}
bw_push_settings "$((BASE_MS + 300))" '{}'
assert_status 200 "old-shape settings push"
bw_targets_unchanged "a push without the target keys keeps the stored targets"
bw_push_settings "$((BASE_MS + 310))" '{"weekly_working_set_target": null, "muscle_target_mode": null, "muscle_target_overrides": null, "muscle_targets": null, "combined_muscles": null, "count_secondary_muscles": null, "volume_primary_only": null}'
assert_status 200 "null-target settings push"
bw_targets_unchanged "a push with null targets keeps the stored targets"
for bw_invalid in '{"broad": {"chest": 0}}' '{"broad": {"chest": 1.5}}' '{"region": {"chest": 8}}' \
  '{"custom": {" ": 8}}' '{"detailed": []}' '[]' '"text"' '{broken'; do
  bw_push_settings "$((BASE_MS + 320))" "$(jq -nc --arg overrides "${bw_invalid}" '{muscle_target_overrides: $overrides}')"
  assert_non_2xx "invalid overrides ${bw_invalid} rejected"
done
# The single map and the combined-muscle definitions take the shapes the app validates.
for bw_invalid in '{"chest": 0}' '{"chest": 1.5}' '{"chest": "8"}' '{" ": 8}' '{"detailed": {"chest": 8}}' '[]' '{broken'; do
  bw_push_settings "$((BASE_MS + 321))" "$(jq -nc --arg targets "${bw_invalid}" '{muscle_targets: $targets}')"
  assert_non_2xx "invalid target map ${bw_invalid} rejected"
done
for bw_invalid in '{}' '[1]' '[{"key": "chest", "name": "Chest", "family": "Chest"}]' \
  '[{"key": "cm_Chest", "name": "Chest", "family": "Chest"}]' '[{"key": "cm_chest", "name": " ", "family": "Chest"}]' \
  '[{"key": "cm_chest", "name": "Chest"}]' '[{"key": "cm_chest", "name": "Chest", "family": ""}]' \
  "[{\"key\": \"cm_chest\", \"name\": \"$(printf 'x%.0s' {1..61})\", \"family\": \"Chest\"}]" \
  '[{"key": "cm_chest", "name": "Chest", "family": "Chest"}, {"key": "cm_chest", "name": "Pecs", "family": "Chest"}]'; do
  bw_push_settings "$((BASE_MS + 322))" "$(jq -nc --arg definitions "${bw_invalid}" '{combined_muscles: $definitions}')"
  assert_non_2xx "invalid combined muscles ${bw_invalid} rejected"
done
bw_targets_unchanged "a rejected push leaves the stored targets"
# The largest target the app accepts (a safe integer) is stored, not rejected.
bw_push_settings "$((BASE_MS + 325))" '{"weekly_working_set_target": 9007199254740991}'
assert_status 200 "settings push with the largest safe target"
user_select user_settings "id=eq.settings&select=weekly_working_set_target" "${USER_A_TOKEN}"
assert_json_expr '.[0].weekly_working_set_target == 9007199254740991' "the largest safe target round-trips"
bw_push_settings "$((BASE_MS + 330))" '{"weekly_working_set_target": 14, "muscle_target_mode": "single", "muscle_target_overrides": "{}", "muscle_targets": "{}", "combined_muscles": "[]", "count_secondary_muscles": true}'
assert_status 200 "settings push with new targets"
user_select user_settings "id=eq.settings&select=weekly_working_set_target,muscle_target_mode,muscle_target_overrides,muscle_targets,combined_muscles,count_secondary_muscles,volume_primary_only" "${USER_A_TOKEN}"
assert_json_expr '.[0] == {weekly_working_set_target: 14, muscle_target_mode: "single", muscle_target_overrides: {}, muscle_targets: {}, combined_muscles: [], count_secondary_muscles: true, volume_primary_only: true}' \
  "a newer push replaces the targets"
bw_push_settings "$((BASE_MS + 335))" '{"volume_primary_only": false}'
assert_status 200 "independent Volume settings push"
user_select user_settings "id=eq.settings&select=weekly_working_set_target,count_secondary_muscles,volume_primary_only" "${USER_A_TOKEN}"
assert_json_expr '.[0] == {weekly_working_set_target: 14, count_secondary_muscles: true, volume_primary_only: false}' \
  "changing Volume leaves Sets and target values unchanged"

BW_READING_NEW="$(printf '%s' "${BW_BODY}" | jq '
  {entities: [.entities[] | select(.type=="body_weight_measurements") |
    .client_updated_at_ms += 200 | .fields.weight_kg = 90 |
    .fields.updated_at = .client_updated_at_ms | .fields.deleted_at = .client_updated_at_ms]}')"
sync_push "${USER_A_TOKEN}" "${BW_READING_NEW}"
assert_status 200 "reading tombstone"
user_select body_weight_measurements "id=eq.${BW_ID}&select=weight_kg,deleted_at" "${USER_A_TOKEN}"
assert_json_expr '.[0].weight_kg == 90 and .[0].deleted_at != null' "reading tombstone retained"

for bw_table in user_settings body_weight_measurements; do
  user_select "${bw_table}" "select=id" "${USER_B_TOKEN}"
  assert_status 200 "${bw_table} cross-owner select"
  assert_json_expr 'length == 0' "${bw_table} cross-owner rows hidden"
done

# The live schema and pull payload contain only the final fields.
for projection in \
  'exercise_definitions?select=bodyweight_coefficient' \
  'exercise_sets?select=weight_unit' \
  'body_weight_measurements?select=weight_value'; do
  http_request GET "${API_URL}/rest/v1/${projection}" "${USER_A_TOKEN}" "${ANON_KEY}" app_public
  assert_non_2xx "superseded column ${projection} is absent"
done

# Protocol 8 is the shipping contract. Older clients (including 7) fail
# before rows move.
for old_protocol in "" 1 2 3 4 5 6 7 invalid; do
  BOGA_TEST_SYNC_PROTOCOL="${old_protocol}" sync_push "${USER_A_TOKEN}" "${BW_BODY}"
  assert_non_2xx 'old client push rejected'
  assert_json_expr '.message | startswith("UPDATE_REQUIRED:")' 'actionable update-required push error'
  BOGA_TEST_SYNC_PROTOCOL="${old_protocol}" http_request POST "${API_URL}/rest/v1/rpc/sync_pull" \
    "${USER_A_TOKEN}" "${ANON_KEY}" app_public '{"layer":0,"limit":10}'
  assert_non_2xx 'old client pull rejected'
  assert_json_expr '.message | startswith("UPDATE_REQUIRED:")' 'actionable update-required pull error'
done

service_delete user_settings "owner_user_id=eq.${USER_A_UUID}&id=eq.settings"
assert_status 204 "settings cleanup"
service_delete body_weight_measurements "owner_user_id=eq.${USER_A_UUID}&id=eq.${BW_ID}"
assert_status 204 "reading cleanup"

echo "[sync-push] optional bodyweight sync v3 contract passed"
