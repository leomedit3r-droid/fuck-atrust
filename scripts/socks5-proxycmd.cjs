'use strict';
// OpenSSH ProxyCommand over local SOCKS5 (127.0.0.1:1080)
// Properly handles TCP chunks where the SSH banner coalesces with the SOCKS5 reply.
const net = require('node:net');

const host = process.argv[2];
const port = Number(process.argv[3]);
const socksHost = process.env.SOCKS5_HOST || '127.0.0.1';
const socksPort = Number(process.env.SOCKS5_PORT || '1080');

if (!host || !Number.isInteger(port)) process.exit(1);

const s = net.connect(socksPort, socksHost, () => {
  s.write(Buffer.from([5, 1, 0]));
  let stage = 0;
  let buf = Buffer.alloc(0);

  const onData = (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    if (stage === 0) {
      if (buf.length < 2) return;
      if (buf[0] !== 5 || buf[1] !== 0) process.exit(2);
      buf = buf.subarray(2);
      stage = 1;
      const ip = host.split('.').map(Number);
      if (ip.length === 4 && ip.every((n) => n >= 0 && n <= 255)) {
        s.write(Buffer.from([5, 1, 0, 1, ip[0], ip[1], ip[2], ip[3], (port >> 8) & 255, port & 255]));
      } else {
        const hb = Buffer.from(host, 'utf8');
        s.write(Buffer.concat([
          Buffer.from([5, 1, 0, 3, hb.length]),
          hb,
          Buffer.from([(port >> 8) & 255, port & 255]),
        ]));
      }
      if (buf.length === 0) return;
    }
    if (stage === 1) {
      if (buf.length < 4) return;
      if (buf[0] !== 5 || buf[1] !== 0) process.exit(3);
      let need = 4;
      if (buf[3] === 1) need = 10;
      else if (buf[3] === 4) need = 22;
      else if (buf[3] === 3) {
        if (buf.length < 5) return;
        need = 5 + buf[4] + 2;
      }
      if (buf.length < need) return;
      const rest = buf.subarray(need);
      s.removeListener('data', onData);
      if (rest.length > 0) process.stdout.write(rest);
      process.stdin.pipe(s);
      s.pipe(process.stdout);
    }
  };

  s.on('data', onData);
});

s.on('error', () => process.exit(4));
process.stdin.on('error', () => process.exit(0));
process.stdout.on('error', () => process.exit(0));
