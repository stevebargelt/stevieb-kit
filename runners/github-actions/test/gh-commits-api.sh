# shellcheck shell=bash
[[ -z "${COMMITS_FAIL:-}" ]] || { echo "gh: Server Error (HTTP 500)" >&2; exit 1; }
g() { git --git-dir="${GH_ORIGIN:-/nonexistent}" "$@"; }
nf() { echo '{"message":"Not Found"}'; echo "gh: Not Found (HTTP 404)" >&2; exit 1; }
github_commit_files_limit=3000
u=$2
case "$u" in
  repos/*/git/ref/heads/*)
    b=${u#repos/*/*/git/ref/heads/}; b=$(printf '%b' "${b//%/\\x}")
    g rev-parse -q --verify "refs/heads/$b^{commit}" 2>/dev/null || nf ;;
  repos/*/compare/*)
    r=${u#repos/*/*/compare/}; r=${r%%\?*}
    list=$(g rev-list --parents "${r%%...*}..${r#*...}" 2>/dev/null) || nf
    printf 'T\t%s\n' "$(grep -c . <<<"$list")"
    [[ -z "$list" ]] || while read -r s p; do printf 'C\t%s\t%s\n' "$s" "$p"; done <<<"$list" ;;
  repos/*/commits/*)
    g cat-file -e "${u##*/}^{commit}" 2>/dev/null || nf
    g diff-tree --no-commit-id -r --numstat "${u##*/}" | sed -E 's/^-\t-\t/0\t0\t/' | head -n "$github_commit_files_limit" ;;
  *) echo "gh stub: $*" >&2; exit 1 ;;
esac
