#!/usr/bin/env bash
# Rebuilds the branch gh-pages, from which the page is served on the web.
#
# The branch holds the page as committed on the current branch and nothing else: index.html,
# styles.css, favicon.svg and the scripts under platform/js/. The rest of the repository (runner,
# grids, analysis, results, the PDF files kept with the original copy of the platform) is not served.
# Two small files are added: .nojekyll (the files are served as they are) and platform/index.html,
# which sends the address <site>/platform/ to the site's root.
#
# Usage:  bash publish_page.sh          builds the branch locally
#         git push origin gh-pages      publishes it
set -euo pipefail
cd "$(dirname "$0")"

src=$(git rev-parse --short HEAD)
if ! git diff --quiet HEAD -- platform/index.html platform/styles.css platform/favicon.svg platform/js; then
  echo "platform/ has changes that are not committed; commit them first (the branch is built from HEAD)." >&2
  exit 1
fi

GIT_INDEX_FILE=$(mktemp)
export GIT_INDEX_FILE
rm -f "$GIT_INDEX_FILE"

n=0
while IFS= read -r f; do
  blob=$(git rev-parse "HEAD:$f")
  git update-index --add --cacheinfo "100644,$blob,${f#platform/}"
  n=$((n + 1))
done < <(git ls-tree -r --name-only HEAD platform/index.html platform/styles.css platform/favicon.svg platform/js)

blob=$(printf '' | git hash-object -w --stdin)
git update-index --add --cacheinfo "100644,$blob,.nojekyll"

blob=$(printf '%s\n' '<!DOCTYPE html>' '<html lang="en"><head><meta charset="UTF-8"><title>Virtual Trading Platform</title>' \
  '<meta http-equiv="refresh" content="0; url=../"></head>' \
  '<body><p>The page is at <a href="../">the root of this site</a>.</p></body></html>' | git hash-object -w --stdin)
git update-index --add --cacheinfo "100644,$blob,platform/index.html"

tree=$(git write-tree)
rm -f "$GIT_INDEX_FILE"
unset GIT_INDEX_FILE

parent=$(git rev-parse -q --verify refs/heads/gh-pages || true)
if [ -n "$parent" ] && [ "$(git rev-parse "$parent^{tree}")" = "$tree" ]; then
  echo "gh-pages already holds the page of $src ($n files); nothing to do."
  exit 0
fi
commit=$(git commit-tree "$tree" ${parent:+-p "$parent"} -m "The page as of $src")
git update-ref refs/heads/gh-pages "$commit"
echo "gh-pages -> $commit ($n files of the page, from $src). Publish with: git push origin gh-pages"
