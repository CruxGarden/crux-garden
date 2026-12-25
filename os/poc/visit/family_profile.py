"""Validate owner-supplied TV profiles before review or installation."""

from datetime import datetime, timezone
from ipaddress import IPv4Address
import json
import re
import subprocess
import time


_OPENSSL = '/usr/bin/openssl'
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


def _group_seat(seed, roster):
    # RFC 8410 DER headers for a 32-byte Ed25519 PKCS#8 seed and SPKI.
    # Only the fixed system OpenSSL sees the seed, on a private pipe.
    private = bytes.fromhex('302e020100300506032b657004220420' + seed)
    header = bytes.fromhex('302a300506032b6570032100')
    try:
        result = subprocess.run([_OPENSSL, 'pkey', '-inform', 'DER', '-pubout', '-outform', 'DER'],
                                input=private, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                env={'PATH': '/usr/bin:/bin'}, cwd='/', timeout=5, check=False)
    except (OSError, subprocess.SubprocessError):
        raise ValueError from None
    _require(result.returncode == 0 and result.stdout.startswith(header)
             and len(result.stdout) == len(header) + 32)
    public = result.stdout[len(header):].hex()
    _require(public in roster)
    return roster.index(public) + 1


def _meeting(profile):
    # Mirror tvMeetingOptions. Neither Qt nor the owner may see a different
    # host through URL normalization, integer addresses or shorthand IPv4.
    fields = {'origin', 'token'}
    group = 'groupKeys' in profile
    if group:
        fields.update(('signingKey', 'groupKeys'))
    else:
        if 'discovery' in profile:
            fields.add('discovery')
        if 'signingKey' in profile or 'peerKey' in profile:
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
    if 'signingKey' in profile:
        if group:
            roster = profile['groupKeys']
            _require(type(roster) is list and len(roster) == 3)
        else:
            roster = [profile['peerKey']]
        keys = [profile['signingKey'], *roster]
        _require(all(re.fullmatch(r'[0-9a-f]{64}', key) and key != '0' * 64 for key in keys))
        _require(len({*keys, profile['token'].lower()}) == len(keys) + 1)
        _require(all(key not in summary.lower() for key in keys))
        if group:
            seat = _group_seat(profile['signingKey'], roster)
            summary += f' (group TV {seat} of 3)'
    return summary


def meeting_mode(canonical: bytes) -> str:
    profile = json.loads(canonical)
    if 'groupKeys' in profile:
        return 'group'
    return 'pair' if 'peerKey' in profile else 'manual'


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
