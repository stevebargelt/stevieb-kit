# shellcheck shell=bash
[[ -z "${COMMITS_FAIL:-}" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
origin_git() { git --git-dir="${GH_ORIGIN:-/nonexistent}" "$@"; }
not_found() { echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
github_commit_files_limit=3000
github_pull_files_limit=3000
github_commit_files_per_page=300
github_compare_commits_unpaged=250
url=$2 jq_filter=. paginate=
shift 2
while (( $# )); do
  case $1 in
    --jq) jq_filter=$2; shift 2 ;;
    --paginate) paginate=1; shift ;;
    *) shift ;;
  esac
done
serve_pages() {
  local json=$1 list=$2 per=$3 total page=0
  total=$(jq --arg l "$list" '.[$l] | length' <<<"$json")
  while :; do
    jq -c --arg l "$list" --argjson p "$page" --argjson n "$per" '.[$l] = .[$l][$p * $n:($p + 1) * $n]' <<<"$json" | jq -r "$jq_filter"
    page=$((page + 1))
    [[ -n "$paginate" ]] && (( page * per < total )) || break
  done
}
case "$url" in
  repos/*/git/ref/heads/*)
    branch=${url#repos/*/*/git/ref/heads/}; branch=$(printf '%b' "${branch//%/\\x}")
    sha=$(origin_git rev-parse -q --verify "refs/heads/$branch^{commit}" 2>/dev/null) || not_found
    jq -n --arg b "$branch" --arg s "$sha" '{ref: "refs/heads/\($b)", object: {sha: $s, type: "commit"}}' | jq -r "$jq_filter" ;;
  repos/*/git/commits/*)
    sha=${url##*/}
    tree=$(origin_git rev-parse -q --verify "$sha^{tree}" 2>/dev/null) || not_found
    jq -n --arg s "$sha" --arg t "$tree" '{sha: $s, tree: {sha: $t}}' | jq -r "$jq_filter" ;;
  repos/*/git/trees/*)
    sha=${url##*/}; sha=${sha%%\?*}
    origin_git cat-file -e "$sha^{tree}" 2>/dev/null || not_found
    origin_git ls-tree -r -z "$sha" | jq -Rs --arg s "$sha" --argjson cut "${TREE_TRUNCATED:-false}" \
      '{sha: $s, truncated: $cut, tree: [split("\u0000")[] | select(length > 0) | split("\t") as [$m, $p] | ($m | split(" ")) as [$mode, $type, $o]
        | {path: $p, mode: $mode, type: $type, sha: $o}]}' | jq -r "$jq_filter" ;;
  repos/*/git/blobs/*)
    sha=${url##*/}
    [[ "$(origin_git cat-file -t "$sha" 2>/dev/null)" == blob ]] || not_found
    jq -n --arg s "$sha" --arg c "$(origin_git cat-file blob "$sha" | base64)" '{sha: $s, encoding: "base64", content: $c}' | jq -r "$jq_filter" ;;
  repos/*/pulls/*/files*)
    [[ -z "${FILES_FAIL:-}" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
    base=$(origin_git rev-parse -q --verify "refs/heads/${PR_BASE:-main}^{commit}" 2>/dev/null) || not_found
    head=$(origin_git rev-parse -q --verify "refs/heads/${PR_HEAD:-feat}^{commit}" 2>/dev/null) || not_found
    origin_git diff -z --name-status -M "$base...$head" | jq -Rs --argjson n "$github_pull_files_limit" \
      '[split("\u0000")[:-1] | foreach .[] as $x ({}; if (.need // 0) > 0 then {f: (.f + [$x]), need: (.need - 1)} else {f: [$x], need: (if $x | test("^[RC]") then 2 else 1 end)} end; select(.need == 0) | .f)
        | if length == 3 then {status: "renamed", previous_filename: .[1], filename: .[2]} else {status: .[0], filename: .[1]} end][:$n]' \
      | jq -r "$jq_filter" ;;
  repos/*/pulls/*)
    head=$(origin_git rev-parse -q --verify "refs/heads/${PR_HEAD:-feat}^{commit}" 2>/dev/null) || not_found
    jq -n --arg h "$head" '{head: {sha: $h}}' | jq -r "$jq_filter" ;;
  repos/*/compare/*)
    range=${url#repos/*/*/compare/}; range=${range%%\?*}
    per=$github_compare_commits_unpaged
    [[ "$url" =~ [?\&]per_page=([0-9]+) ]] && per=${BASH_REMATCH[1]}
    list=$(origin_git rev-list --reverse --parents "${range%%...*}..${range#*...}" 2>/dev/null) || not_found
    json=$(jq -Rn '[inputs | select(length > 0) | split(" ") | {sha: .[0], parents: [.[1:][] | {sha: .}]}] | {total_commits: length, commits: .}' <<<"$list")
    serve_pages "$json" commits "$per" ;;
  repos/*/commits/*)
    sha=${url##*/}; sha=${sha%%\?*}
    origin_git cat-file -e "$sha^{commit}" 2>/dev/null || not_found
    json=$(origin_git diff-tree --no-commit-id -r --numstat "$sha" | head -n "$github_commit_files_limit" \
      | jq -Rn --arg s "$sha" --argjson parents "$(origin_git rev-list --parents -n 1 "$sha" | jq -R 'split(" ")[1:] | map({sha: .})')" \
        '{sha: $s, parents: $parents, files: [inputs | split("\t") | {additions: (.[0] | tonumber? // 0), deletions: (.[1] | tonumber? // 0), filename: .[2]}]}')
    serve_pages "$json" files "$github_commit_files_per_page" ;;
  *) echo "gh stub: $url" >&2; exit 1 ;;
esac
