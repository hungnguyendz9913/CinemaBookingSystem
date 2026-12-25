#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

usage() {
  cat <<'HELP'
Usage: deploy-azure.sh --project-name NAME (--branch NAME | --tag NAME | --commit SHA)
                       [--env-file PATH] [--remote NAME] [--wait-timeout SECONDS] [--sudo]

Run inside the VM checkout. Pass the existing production Compose project name.
The default private environment file is .env at the checkout root.
HELP
}

fail() {
  printf 'Deployment failed: %s\n' "$1" >&2
  if [[ -n ${attempt:-} ]]; then
    printf 'Attempted SHA: %s\nLast healthy SHA: %s\n' "$attempt" "${previous:-unrecorded}" >&2
  fi
  exit 1
}

project= selector= value= env_file=.env remote=origin wait_timeout=180 sudo_mode=false
while (( $# )); do
  case "$1" in
    --help|-h) usage; exit 0 ;;
    --sudo) sudo_mode=true; shift; continue ;;
    --branch|--tag|--commit)
      [[ -z $selector && $# -ge 2 && -n $2 ]] || fail "Specify exactly one revision selector"
      selector=$1 value=$2
      ;;
    --project-name|--env-file|--remote|--wait-timeout)
      [[ $# -ge 2 && -n $2 && $2 != --* ]] || fail "Missing option value"
      case "$1" in
        --project-name) project=$2 ;;
        --env-file) env_file=$2 ;;
        --remote) remote=$2 ;;
        --wait-timeout) wait_timeout=$2 ;;
      esac
      ;;
    *) fail "Unknown option or revision selector" ;;
  esac
  shift 2
done
[[ -n $selector ]] || fail "Specify one revision selector"
[[ $project =~ ^[a-z0-9][a-z0-9_-]*$ ]] || fail "Specify the existing Compose project name"
[[ $remote =~ ^[a-zA-Z0-9][a-zA-Z0-9._/-]*$ ]] || fail "Invalid Git remote name"
[[ $wait_timeout =~ ^[1-9][0-9]{0,5}$ ]] || fail "Wait timeout must be positive seconds"

stage=prerequisites
trap 'fail "Unexpected error during $stage"' ERR
for command in git docker python3 flock realpath stat; do
  command -v "$command" >/dev/null || fail "Missing prerequisite: $command"
done

root=$(git rev-parse --show-toplevel 2>/dev/null) || fail "Run inside a Git checkout"
cd -- "$root"
root=$(pwd -P)
git_dir=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || fail "Cannot locate Git lock directory"
exec 8>"$git_dir/cinema-azure-deploy.lock"
flock -n 8 || fail "A deployment is already in progress for this checkout"

state_root=$(realpath -m -- "${XDG_STATE_HOME:-$HOME/.local/state}/cinema-azure-deploy")
[[ $state_root != "$root" && $state_root != "$root/"* ]] || fail "Deployment state directory must be outside the checkout"
state_dir="$state_root/$project"
mkdir -p -m 700 -- "$state_root"
install -d -m 700 -- "$state_dir"
exec 9>"$state_dir/deploy.lock"
flock -n 9 || fail "A deployment is already in progress for this Compose project"
record="$state_dir/last-healthy"
if [[ -r $record ]]; then
  read -r previous_line < "$record" || fail "Cannot read the previous deployment record"
  [[ $previous_line =~ ^sha=([a-f0-9]{40}|[a-f0-9]{64})$ ]] || fail "Invalid previous deployment record"
  previous=${BASH_REMATCH[1]}
fi

check_checkout() {
  local operation path status
  for operation in MERGE_HEAD CHERRY_PICK_HEAD REVERT_HEAD rebase-apply rebase-merge sequencer BISECT_LOG; do
    path=$(git rev-parse --git-path "$operation" 2>/dev/null)
    [[ ! -e $path ]] || fail "An in-progress Git operation must be resolved first"
  done
  status=$(git status --porcelain --untracked-files=normal 2>/dev/null) || fail "Cannot read checkout status"
  [[ -z $status ]] || fail "Resolve local changes in the checkout before deploying"
}

check_checkout
git remote get-url "$remote" >/dev/null 2>&1 || fail "The configured Git remote is unavailable"
case "$selector" in
  --branch) ref="refs/heads/$value" ;;
  --tag) ref="refs/tags/$value" ;;
  --commit)
    [[ $value =~ ^([a-fA-F0-9]{40}|[a-fA-F0-9]{64})$ ]] || fail "Commit selector requires a full SHA"
    ref=$value
    ;;
esac
if [[ $selector != --commit ]]; then
  git check-ref-format "$ref" >/dev/null 2>&1 || fail "Invalid branch or tag selector"
fi
git fetch --no-tags -- "$remote" "$ref" >/dev/null 2>&1 || fail "Could not fetch the selected revision"
attempt=$(git rev-parse --verify 'FETCH_HEAD^{commit}' 2>/dev/null) || fail "Selected revision does not resolve to a commit"
printf 'Selected commit: %s\n' "$attempt"

env_file=$(realpath -e -- "$env_file" 2>/dev/null) || fail "The private environment file is missing"
[[ -f $env_file && -r $env_file ]] || fail "The private environment file is unreadable"
mode=$(stat -c '%a' -- "$env_file")
(( (8#$mode & 077) == 0 )) || fail "The private environment file must use owner-only permissions"
if [[ $env_file == "$root/"* ]]; then
  env_relative=${env_file#"$root/"}
  [[ ${env_relative##*/} == .env* ]] ||
    fail "Private environment files inside the checkout must use a .env name excluded from Docker builds"
  git check-ignore -q -- "$env_relative" || fail "The private environment file must be ignored or outside the checkout"
  if git cat-file -e "$attempt:$env_relative" 2>/dev/null; then
    fail "Target checkout tracks the private environment file"
  fi
fi
for file in docker-compose.yml services/docker-compose.prod.yml; do
  [[ $(git cat-file -t "$attempt:$file" 2>/dev/null) == blob ]] || fail "Target revision is missing a production Compose file"
done

docker_cmd=(env -i "PATH=$PATH" "HOME=$HOME" docker)
if [[ $sudo_mode == true ]]; then
  command -v sudo >/dev/null || fail "Missing prerequisite: sudo"
  docker_cmd=(env -i "PATH=$PATH" "HOME=$HOME" sudo -n docker)
fi
docker_run() { "${docker_cmd[@]}" "$@"; }
compose() { docker_run compose --project-name "$project" --env-file "$env_file" -f docker-compose.yml -f services/docker-compose.prod.yml "$@"; }
docker_run info >/dev/null 2>&1 || fail "Docker engine is unavailable with the selected access mode"
compose_help=$(docker_run compose up --help 2>/dev/null) || fail "Docker Compose plugin is unavailable"
[[ $compose_help == *--wait-timeout* ]] || fail "Docker Compose must support --wait-timeout"

stage=checkout
check_checkout
git checkout --no-overwrite-ignore --detach "$attempt" >/dev/null 2>&1 ||
  fail "Could not switch checkout safely. Check for conflicting ignored or untracked files"
if [[ -n ${env_relative:-} ]]; then
  git check-ignore -q -- "$env_relative" || fail "Selected revision must ignore the private environment file"
fi

stage=configuration
services=(postgres core payment notification web mailpit)
volume="${project}_pgdata"
# Compose renders private values. Only validated image references leave this pipe.
image_refs=$(compose config --format json 2>/dev/null | python3 -I -c '
import json, re, sys
from urllib.parse import urlsplit

project, volume, *services = sys.argv[1:]
config = json.load(sys.stdin)
assert config["name"] == project
entries = config["services"]
assert config["volumes"]["pgdata"]["name"] == volume
assert any(
    mount.get("type") == "volume" and mount.get("source") == "pgdata"
    and mount.get("target") == "/var/lib/postgresql/data"
    for mount in entries["postgres"]["volumes"]
)
core = entries["core"]["environment"]
assert core.get("NODE_ENV") == "production" and core.get("COOKIE_SECURE") == "true"
origin = urlsplit(core["APP_ORIGIN"])
assert core.get("DEMO_SEED_ENABLED") == "false" and origin.scheme == "https" and origin.hostname
for service in ("core", "payment", "notification"):
    db = urlsplit(entries[service]["environment"][service.upper() + "_DATABASE_URL"])
    assert db.scheme == "postgresql" and db.username == service + "_role"
    assert db.hostname == "postgres" and db.path == "/" + service + "_db"
for service in services:
    definition = entries[service]
    health = definition["healthcheck"]
    assert health["test"] and health["test"][0] != "NONE" and not health.get("disable")
    assert not definition.get("profiles")
    assert definition.get("network_mode") != "host"
    for port in definition.get("ports", []):
        assert service in ("core", "web", "mailpit") and port.get("host_ip") in ("127.0.0.1", "::1")
    assert bool(definition.get("build")) == (service != "mailpit")
    image = definition.get("image") or project + "-" + service
    assert re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_./:@-]*", image)
    print(image)
' "$project" "$volume" "${services[@]}" 2>/dev/null) ||
  fail "Target production configuration failed validation for health, secure settings, ports, database roles or volume"
mapfile -t images <<< "$image_refs"

labels=$(docker_run volume inspect --format '{{json .Labels}}' "$volume" 2>/dev/null) ||
  fail "Existing database volume is unavailable for this Compose project"
printf '%s' "$labels" | python3 -I -c '
import json, sys
labels = json.load(sys.stdin)
assert labels.get("com.docker.compose.project") == sys.argv[1]
assert labels.get("com.docker.compose.volume") == "pgdata"
' "$project" 2>/dev/null || fail "Database volume does not belong to the selected project"

check_postgres_mount() {
  local container metadata
  container=$1
  metadata=$(docker_run inspect --type container --format \
    '{"project":{{json (index .Config.Labels "com.docker.compose.project")}},"mount":{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{json .Name}}{{end}}{{end}}}' \
    "$container" 2>/dev/null) || return 1
  printf '%s' "$metadata" | python3 -I -c '
import json, sys
actual = json.load(sys.stdin)
assert actual == {"project": sys.argv[1], "mount": sys.argv[2]}
' "$project" "$volume" 2>/dev/null
}

for label in "com.docker.compose.project=$project" "com.docker.compose.project.working_dir=$root"; do
  database_ids=$(docker_run ps --all --quiet --filter "label=$label" \
    --filter label=com.docker.compose.service=postgres 2>/dev/null) || fail "Cannot inspect existing Compose project"
  [[ -n $database_ids ]] || continue
  [[ $database_ids != *$'\n'* ]] || fail "Multiple database containers match the selected project or checkout"
  check_postgres_mount "$database_ids" || fail "Existing database container belongs to a different project or volume"
done

# With the containerd image store, an image ID names an index that includes
# build attestations. A cached rebuild can change it while the platform image
# stays the same, and Compose then keeps the running container. Compare the
# platform manifest in that case. Engines without this metadata use image IDs.
platform=$(docker_run version --format '{{.Server.Os}}/{{.Server.Arch}}' 2>/dev/null) || platform=
image_manifest() {
  docker_run image inspect --platform "$platform" --format '{{.Id}}' "$1" 2>/dev/null || true
}
runs_prepared_manifest() {
  local actual
  [[ $2 =~ ^sha256:[a-f0-9]{64}$ ]] || return 1
  actual=$(docker_run inspect --type container \
    --format '{{with .ImageManifestDescriptor}}{{.Digest}}{{end}}' "$1" 2>/dev/null) || return 1
  [[ $actual == "$2" ]]
}

stage=image-preparation
compose pull --policy missing mailpit >/dev/null 2>&1 || fail "Image preparation failed for mailpit"
declare -a expected expected_manifests
for index in "${!services[@]}"; do
  service=${services[index]}
  [[ $service != mailpit ]] || continue
  printf 'Building %s\n' "$service"
  compose build "$service" >/dev/null 2>&1 || fail "Image build failed for $service"
  image_id=$(docker_run image inspect --format '{{.Id}}' "${images[index]}" 2>/dev/null) ||
    fail "Cannot identify the prepared image for $service"
  [[ $image_id =~ ^sha256:[a-f0-9]{64}$ ]] || fail "Invalid prepared image ID for $service"
  expected[index]=$image_id
  expected_manifests[index]=$(image_manifest "$image_id")
done

stage=readiness
check_checkout
[[ $(git rev-parse HEAD 2>/dev/null) == "$attempt" ]] || fail "Selected checkout changed during image preparation"
started=true
compose up --detach --no-build --pull never --wait --wait-timeout "$wait_timeout" "${services[@]}" \
  >/dev/null 2>&1 || started=false

ready_images=() problems=()
for index in "${!services[@]}"; do
  service=${services[index]}
  if ! container=$(compose ps --all --quiet "$service" 2>/dev/null) ||
    [[ -z $container || $container == *$'\n'* ]]; then
    problems+=("$service (missing or ambiguous container)")
    continue
  fi
  if ! status=$(docker_run inspect --type container --format '{{.Image}} {{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$container" 2>/dev/null); then
    problems+=("$service (inspection failed)")
    continue
  fi
  read -r running_image container_health <<< "$status"
  if [[ ! $running_image =~ ^sha256:[a-f0-9]{64}$ || $container_health != healthy ]]; then
    problems+=("$service (unhealthy or unexpected image)")
    continue
  fi
  if [[ $service != mailpit && $running_image != "${expected[index]}" ]] &&
    ! runs_prepared_manifest "$container" "${expected_manifests[index]}"; then
    problems+=("$service (unhealthy or unexpected image)")
    continue
  fi
  if [[ $service == postgres ]] && ! check_postgres_mount "$container"; then
    problems+=("$service (unexpected volume)")
    continue
  fi
  ready_images[index]=$running_image
done
if [[ $started != true || ${#problems[@]} -gt 0 ]]; then
  if (( ${#problems[@]} )); then printf 'Readiness problem: %s\n' "${problems[@]}" >&2; fi
  fail "Startup or readiness failed. Services may be partially updated. See doc/deployment-azure.md for diagnostics"
fi

stage=evidence
next_record=$(mktemp "$state_dir/.healthy.XXXXXX")
{
  printf 'sha=%s\nproject=%s\nvolume=%s\nverified_at=%s\n' "$attempt" "$project" "$volume" "$(date -u +%FT%TZ)"
  for index in "${!services[@]}"; do
    printf '%s=%s\n' "${services[index]}" "${ready_images[index]}"
  done
} > "$next_record"
mv -f -- "$next_record" "$record"
cat -- "$record"
printf 'Deployment healthy. Record: %s\n' "$record"
