# shellcheck shell=bash
[[ -z "${COMMITS_FAIL:-}" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
origin_git() { git --git-dir="${GH_ORIGIN:-/nonexistent}" "$@"; }
not_found() { echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
github_commit_files_limit=3000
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
