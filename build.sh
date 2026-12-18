#!/bin/bash
# Packages the add-on.
#
#   bash build.sh            A build for this computer: dist/nested-folders.xpi
#   bash build.sh release    A build to share: dist/release/nested-folders-<version>.xpi
#
# A build for this computer gets its own version number (the version in
# manifest.json plus a build stamp, like 0.4.0.97512345) and records where it
# was written (build-info.json). Once it's installed, it watches that file and
# installs newer builds by itself, so running this script is all an update
# takes. Don't share these builds: build-info.json contains the file's full
# path on this computer, which includes your user name.
#
# A release build has the plain version from manifest.json and no
# build-info.json. To let the people you share it with get updates
# automatically, host the releases on GitHub and pass the repository:
#
#   GITHUB_REPO=owner/repo bash build.sh release
#
# The package then tells Firefox to check
#   https://github.com/owner/repo/releases/latest/download/updates.json
# and the script writes that updates.json next to the package. Upload both
# files to a GitHub release tagged v<version>. (Any https host works: set
# UPDATE_URL to where updates.json will live and DOWNLOAD_BASE to the folder
# the .xpi files will be in, instead of GITHUB_REPO.)
#
# .github/workflows/release.yml does all of this on GitHub: push a tag like
# v0.6.0 and it builds the release and publishes both files.
set -e
cd "$(dirname "$0")"
FILES=(manifest.json icons.js background.js folder-icons.js live.js calendar.js calendar-content.js sync.js update.js options.html options.js options.css setup.html setup.js folder.html folder.js theme.css experiment)
mode="${1:-dev}"

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
cp -R "${FILES[@]}" "$stage/"

base_version="$(sed -nE 's/.*"version": *"([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' manifest.json)"
addon_id="$(sed -nE 's/.*"id": *"([^"]+)".*/\1/p' manifest.json)"
min_version="$(sed -nE 's/.*"strict_min_version": *"([^"]+)".*/\1/p' manifest.json)"
# Edit a file with sed in a way that works with both macOS's and Linux's sed
# (their -i options differ): edit_file <file> <sed arguments...>
edit_file() {
  local file="$1"
  shift
  sed "$@" "$file" > "$file.tmp" && mv "$file.tmp" "$file"
}
set_version() {
  edit_file "$stage/manifest.json" -E "s/(\"version\": *\")[0-9]+\.[0-9]+\.[0-9]+\"/\1$1\"/"
}

if [ "$mode" = "release" ]; then
  version="$base_version"
  if [ -n "$GITHUB_REPO" ]; then
    UPDATE_URL="https://github.com/$GITHUB_REPO/releases/latest/download/updates.json"
    DOWNLOAD_BASE="https://github.com/$GITHUB_REPO/releases/download/v$version"
  fi
  if [ -n "$UPDATE_URL" ]; then
    case "$UPDATE_URL $DOWNLOAD_BASE" in
      *http:*) echo "UPDATE_URL and DOWNLOAD_BASE must be https addresses." >&2; exit 1 ;;
    esac
    [ -n "$DOWNLOAD_BASE" ] || { echo "Set DOWNLOAD_BASE too." >&2; exit 1; }
    # Tell Firefox where to look for updates.
    edit_file "$stage/manifest.json" -E "s#(\"id\": *\"[^\"]+\")#\1,\\
      \"update_url\": \"$UPDATE_URL\"#"
  fi
  set_version "$version"

  name="nested-folders-$version.xpi"
  mkdir -p dist/release
  out="$PWD/dist/release/$name"
  rm -f "$out"
  (cd "$stage" && zip -q -r "$out" "${FILES[@]}")
  echo "Built dist/release/$name (version $version)"

  if [ -n "$UPDATE_URL" ]; then
    hash="sha256:$(shasum -a 256 "$out" | cut -d' ' -f1)"
    cat > dist/release/updates.json <<JSON
{
  "addons": {
    "$addon_id": {
      "updates": [
        {
          "version": "$version",
          "update_link": "$DOWNLOAD_BASE/$name",
          "update_hash": "$hash",
          "applications": { "gecko": { "strict_min_version": "$min_version" } }
        }
      ]
    }
  }
}
JSON
    echo "Wrote dist/release/updates.json. Upload both files to the release, so they're at:"
    echo "  $DOWNLOAD_BASE/$name"
    echo "  $UPDATE_URL"
  else
    rm -f dist/release/updates.json
    echo "No update address set, so people install new releases by hand."
  fi
  exit 0
fi

# Seconds since late 2023: always increasing, and small enough for Firefox's
# version numbers for decades.
version="$base_version.$(( $(date +%s) - 1700000000 ))"
set_version "$version"

out="$PWD/dist/nested-folders.xpi"
printf '{\n  "path": "%s",\n  "version": "%s"\n}\n' "$out" "$version" > "$stage/build-info.json"

# Write next to the old package, then swap it in, so an installed copy
# checking for updates never sees a half-written file.
mkdir -p dist
(cd "$stage" && zip -q -r "$out.partial" "${FILES[@]}" build-info.json)
mv -f "$out.partial" "$out"
echo "Built dist/nested-folders.xpi (version $version)"
