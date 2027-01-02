#!/bin/sh
# Bundle the actual downloaded crate texts as well as the full lock inventory.
# Do not emit build-host paths or execute anything from dependency packages.
set -eu
while IFS="$(printf '\t')" read -r scope package version license; do
    [ "$scope" = cargo ] || continue
    for root in "$CARGO_HOME"/registry/src/*/"$package-$version"; do
        [ -d "$root" ] || continue
        printf '\n## %s %s (%s)\n' "$package" "$version" "$license"
        for text in "$root"/LICENSE* "$root"/LICENSES/* "$root"/COPYING* "$root"/NOTICE* "$root"/LICENCE*; do
            [ -f "$text" ] && [ ! -L "$text" ] || continue
            printf '\n### %s\n' "${text##*/}"
            cat "$text"
        done
    done
done <LICENSES/dependencies.tsv
