#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../trial"
scratch="$(mktemp -d)"
trap 'rm -f "$scratch/meeting"; rmdir "$scratch"' EXIT
swiftc VisitRoute.swift VisitTLS.swift VisitMeeting.swift VisitExchange.swift ../tests/VisitMeetingCheck.swift -o "$scratch/meeting"
"$scratch/meeting" --cancel
CG_IOS_MEETING_CHECK="$scratch/meeting" node --test --test-reporter=tap ../tests/visit-meeting.test.cjs |
  sed 's/^# ASSISTED_VISITS /ASSISTED_VISITS /'
