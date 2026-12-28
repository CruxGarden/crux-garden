#!/usr/bin/env bash
# The Android signing implementation against an independent JDK TV peer.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -f "$work/meeting.jar" "$work/tink.jar"; rmdir "$work"' EXIT
trial/visit-tink "$work/tink.jar"
compiler=(kotlinc)
if [[ -n ${KOTLINC:-} ]]; then compiler=(bash "$KOTLINC"); fi
"${compiler[@]}" trial/VisitWire.kt trial/VisitMeeting.kt tests/MeetingCheck.kt \
  -cp "$work/tink.jar" -include-runtime -d "$work/meeting.jar"
"$JAVA_HOME/bin/java" -cp "$work/meeting.jar:$work/tink.jar" garden.crux.home.MeetingCheckKt
