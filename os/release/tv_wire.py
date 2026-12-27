"""A closed two-port Ethernet fixture for the two installed TV VMs.

QEMU's framed sockets are private Unix socketpairs. No IP sockets, host
interface, forwarding service, DNS, STUN, TURN, internet or published ports.
"""
import contextlib
import socket
import struct
import threading

# Synthetic addresses used only on the disconnected wire. The installed
# app rejects private addresses for an across-homes invitation.
TV = (bytes([192, 31, 196, 10]), bytes([192, 31, 196, 14]))
GATEWAY = (TV[0][:3] + b'\x09', TV[1][:3] + b'\x0d')
MAC = (bytes.fromhex('525400ef0001'), bytes.fromhex('525400ef0002'))
ROUTER = bytes.fromhex('525400ef0003')
BROADCAST = b'\xff' * 6


def lease(index, request):
    """Only handle DHCP discover/request from the two fixed virtual NICs."""
    if (len(request) < 244 or request[:3] != b'\x01\x01\x06'
            or request[28:34] != MAC[index] or request[236:240] != b'\x63\x82\x53\x63'):
        return
    options = request[240:]
    while options and options[0] != 255:
        if options[0] == 0:
            options = options[1:]
        elif len(options) < 2:
            return
        elif options[:3] in (b'\x35\x01\x01', b'\x35\x01\x03'):
            break
        else:
            options = options[2 + options[1]:]
    else:
        return
    host, gateway = TV[index], GATEWAY[index]
    reply = (b'\x02\x01\x06\x00' + request[4:8] + b'\x00\x00\x80\x00' + bytes(4)
             + host + gateway + bytes(4) + MAC[index] + bytes(202) + request[236:240]
             + b'\x35\x01' + (b'\x02' if options[2] == 1 else b'\x05')
             + b'\x36\x04' + gateway + b'\x33\x04\x00\x00\x0e\x10'
             + b'\x01\x04\xff\xff\xff\xfc\x03\x04' + gateway + b'\xff').ljust(300, b'\0')
    udp = struct.pack('!4H', 67, 68, 8 + len(reply), 0) + reply
    header = struct.pack('!BBHHHBBH', 0x45, 0, len(udp)+20, 0, 0, 64, 17, 0) + gateway + b'\xff'*4
    total = sum(struct.unpack('!10H', header))
    while total > 65535:
        total = (total >> 16) + (total & 65535)
    return BROADCAST + ROUTER + b'\x08\x00' + header[:10] + struct.pack('!H', 65535-total) + header[12:] + udp


def forward(index, frame):
    if len(frame) < 42 or frame[6:12] != MAC[index]:
        return
    if frame[12:22] == b'\x08\x06\x00\x01\x08\x00\x06\x04\x00\x01':
        if frame[38:42] == GATEWAY[index]:
            return index, (MAC[index] + ROUTER + frame[12:20] + b'\0\x02'
                           + ROUTER + GATEWAY[index] + MAC[index] + frame[28:32])
        return
    if frame[12:15] != b'\x08\x00\x45' or frame[23] not in (6, 17):
        return
    if frame[23] == 17 and frame[34:38] == b'\0D\0C':
        response = lease(index, frame[42:])
        if response:
            return index, response
        return
    other = 1 - index
    if (frame[:6] == ROUTER and frame[26:34] == TV[index] + TV[other]
            and min(struct.unpack('!HH', frame[34:38])) >= 1024):
        return other, MAC[other] + ROUTER + frame[12:]


def receive(port):
    with port.makefile('rb') as stream:
        while True:
            prefix = stream.read(4)
            if len(prefix) != 4:
                return
            length, = struct.unpack('!I', prefix)
            if not 14 <= length <= 65536:
                return
            frame = stream.read(length)
            if len(frame) != length:
                return
            yield frame


def link_stage(index, frame, result):
    """Only fixed events. Never print frames, endpoints or guest identifiers."""
    if len(frame) < 42 or frame[6:12] != MAC[index]:
        return
    if frame[12:14] == b'\x08\x06' and frame[28:32] == TV[index]:
        return 'address in use'
    if frame[12:15] != b'\x08\x00\x45':
        return
    if frame[23] == 17 and frame[34:38] == b'\0D\0C' and result:
        return 'lease acknowledged' if result[1][284] == 5 else 'lease offered'
    if frame[26:30] == TV[index]:
        if result and result[0] != index:
            return 'direct signaling' if frame[23] == 6 else 'direct datagram'
        return 'address in use'


@contextlib.contextmanager
def cable(report=None):
    with contextlib.ExitStack() as stack:
        ends = [socket.socketpair(socket.AF_UNIX, socket.SOCK_STREAM) for _ in TV]
        for pair in ends:
            for end in pair:
                stack.enter_context(end)
        locks = [threading.Lock() for _ in TV]

        def pump(index):
            try:
                seen = set()
                for frame in receive(ends[index][0]):
                    result = forward(index, frame)
                    if report:
                        stage = link_stage(index, frame, result)
                        if stage and stage not in seen:
                            seen.add(stage)
                            report(index, stage)
                    if result:
                        target, body = result
                        with locks[target]:
                            ends[target][0].sendall(struct.pack('!I', len(body)) + body)
            except OSError:
                return

        workers = [threading.Thread(target=pump, args=(i,), daemon=True) for i in range(2)]
        for worker in workers:
            worker.start()
        try:
            yield [p[1] for p in ends]
        finally:
            for port, _ in ends:
                with contextlib.suppress(OSError):
                    port.shutdown(socket.SHUT_RDWR)
            for worker in workers:
                worker.join(3)
