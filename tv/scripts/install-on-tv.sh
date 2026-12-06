#!/usr/bin/env bash
# Builds the app, signs it with a Tizen Studio security profile and installs it
# on a Samsung TV that is in Developer Mode. See tv/README.md for the one-time setup.
set -euo pipefail

usage() {
	echo "usage: $0 <tv-ip> <security-profile-name>" >&2
	exit 2
}

require_tool() {
	local tool=$1
	if [ ! -x "$tool" ]; then
		echo "not found: $tool (set TIZEN_CLI / SDB)" >&2
		exit 1
	fi
}

main() {
	if [ "$#" -ne 2 ]; then
		usage
	fi
	local tv_ip=$1
	local profile=$2
	local tizen=${TIZEN_CLI:-$HOME/tizen-studio/tools/ide/bin/tizen}
	local sdb=${SDB:-$HOME/tizen-studio/tools/sdb}
	local here
	here="$(cd "$(dirname "$0")/.." && pwd)"

	require_tool "$tizen"
	require_tool "$sdb"

	cd "$here"
	npm ci
	npm run build

	rm -f dist/*.wgt
	"$tizen" package --type wgt --sign "$profile" -- "$here/dist"
	local package
	package="$(ls dist/*.wgt)"

	"$sdb" connect "$tv_ip"
	local target
	target="$("$sdb" devices | awk -v ip="$tv_ip" 'index($1, ip) == 1 { print $3 }')"
	if [ -z "$target" ]; then
		echo "TV $tv_ip did not show up in 'sdb devices'" >&2
		exit 1
	fi

	"$tizen" install --name "$(basename "$package")" --target "$target" -- "$here/dist"
	echo "Installed on $target. Find 'SVT Subtitles' under Apps on the TV."
}

main "$@"
