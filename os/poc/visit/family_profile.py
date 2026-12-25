"""Validate owner-supplied TV profiles before review or installation."""

from datetime import datetime, timezone
from ipaddress import IPv4Address
import json
import re
import time


_LABEL = r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
_HOST = rf'{_LABEL}(?:\.{_LABEL})*'
_PORT = r'[1-9][0-9]{0,4}'
_ORIGIN = re.compile(rf'https://({_HOST})(?::({_PORT}))?')
_RELAY = re.compile(rf'turns:((?:{_LABEL}\.)+[A-Za-z]{{2,63}}):({_PORT})')


def _require(valid):
    if not valid:
        raise ValueError


def _unique(pairs):
    result = {}
    for key, value in pairs:
        _require(key not in result)
        result[key] = value
    return result


def _meeting(profile):
    # Mirror tvMeetingOptions. Neither Qt nor the owner may see a different
    # host through URL normalization, integer addresses or shorthand IPv4.
    fields = {'origin', 'token'}
    if 'discovery' in profile:
        fields.add('discovery')
    paired = 'signingKey' in profile or 'peerKey' in profile
    if paired:
        fields.update(('signingKey', 'peerKey'))
    _require(profile.keys() == fields)
    _require(re.fullmatch(r'[a-zA-Z0-9_-]{43,128}', profile['token']))
    match = _ORIGIN.fullmatch(profile['origin'])
    _require(match)
    host, port = match.groups()
    _require(len(host) <= 253 and host == host.lower())
    if all(re.fullmatch(r'(?:[0-9]+|0x[0-9a-f]*)', part) for part in host.split('.')):
        _require(str(IPv4Address(host)) == host)
    if port:
        _require(int(port) <= 65535 and port != '443')
    summary = profile['origin']
    if 'discovery' in profile:
        discovery = profile['discovery']
        address = re.fullmatch(rf'stun:({_HOST}):({_PORT})', discovery)
        _require(address and address[1] == host and int(address[2]) <= 65535)
        summary += ' ' + discovery
    _require(profile['token'].lower() not in summary.lower())
    if paired:
        keys = (profile['signingKey'], profile['peerKey'])
        _require(all(re.fullmatch(r'[0-9a-f]{64}', key) and key != '0' * 64 for key in keys))
        _require(len({*keys, profile['token'].lower()}) == 3)
        _require(all(key not in summary.lower() for key in keys))
    return summary


def paired_tv(data: bytes) -> bool:
    canonical, _ = parse_profile('meeting', data)
    return 'peerKey' in json.loads(canonical)


def _relay(profile):
    # Mirror tvRelayPass. A server-side record and a test-only loopback
    # grant must never be accepted as an installed TV pass.
    _require(profile.keys() == {'format', 'address', 'user', 'credential', 'expires'})
    _require(profile['format'] == 'crux-family-relay-1')
    _require(re.fullmatch(r'[0-9a-f]{32}', profile['user']))
    _require(re.fullmatch(r'[0-9a-f]{64}', profile['credential']))
    match = _RELAY.fullmatch(profile['address'])
    _require(match and len(match[1]) <= 253 and int(match[2]) <= 65535)
    now = int(time.time())
    expiry = profile['expires']
    _require(type(expiry) is int and now < expiry <= now + 90 * 86400)
    stamp = datetime.fromtimestamp(expiry, timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    summary = f"{profile['address']} expires {stamp}"
    _require(all(profile[key] not in summary.lower() for key in ('user', 'credential')))
    return summary


def parse_profile(kind: str, data: bytes) -> tuple[bytes, str]:
    """Return canonical file bytes and a single public line safe for the owner."""
    try:
        _require(kind in ('meeting', 'relay') and isinstance(data, bytes) and 0 < len(data) <= 4096)
        profile = json.loads(data.decode('utf-8'), object_pairs_hook=_unique)
        _require(isinstance(profile, dict))
        summary = _meeting(profile) if kind == 'meeting' else _relay(profile)
        canonical = json.dumps(profile, sort_keys=True, separators=(',', ':')) + '\n'
        return canonical.encode('ascii'), summary
    except (TypeError, ValueError, RecursionError):
        # JSON and address exceptions can include excerpts of the private file.
        pass
    raise ValueError('Invalid TV family profile.')
