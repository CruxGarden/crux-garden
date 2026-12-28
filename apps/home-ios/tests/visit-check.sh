#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/../trial"
scratch="$(mktemp -d)"
trap 'rm -f "$scratch/check" "$scratch/exchange"; rmdir "$scratch"' EXIT
swiftc VisitRoute.swift VisitTLS.swift ../tests/VisitCheck.swift -o "$scratch/check"
"$scratch/check"
swiftc VisitRoute.swift VisitTLS.swift VisitMeeting.swift VisitExchange.swift ../tests/VisitExchangeCheck.swift -o "$scratch/exchange"
"$scratch/exchange"
