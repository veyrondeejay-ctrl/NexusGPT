import assert from 'node:assert/strict';
import net from 'node:net';
import { EventEmitter } from 'node:events';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off';
const { createServer, isClientDisconnect, installProcessGuards } = await import('../tools/devserver.mjs');
let logs = 0;
const fakeProcess = new EventEmitter();
const removeGuard = installProcessGuards(fakeProcess);
assert.equal(isClientDisconnect(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })), true);
assert.equal(isClientDisconnect(Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })), true);
const oldWarn = console.warn; console.warn = () => { logs++; };
fakeProcess.emit('unhandledRejection', Object.assign(new Error('aborted'), { code: 'ECONNRESET' }));
console.warn = oldWarn; removeGuard();
assert.equal(logs, 1, 'ECONNRESET unhandled rejection is handled without rethrowing');

const server = createServer();
let epipeDestroyed = false, epipeEnded = false, epipeWarnings = 0;
const warnBeforeEpipe = console.warn; console.warn = () => { epipeWarnings++; };
server.emit('clientError', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }), {
  writable: true, destroy() { epipeDestroyed = true; }, end() { epipeEnded = true; },
});
console.warn = warnBeforeEpipe;
assert.equal(epipeDestroyed, true, 'a broken client socket is destroyed without writing a second response');
assert.equal(epipeEnded, false);
assert.equal(epipeWarnings, 0, 'client EPIPE is not logged as a server error');
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const disconnected = new Promise((resolve, reject) => {
  const socket = net.connect(address.port, '127.0.0.1', () => {
    socket.write('POST /api/sync/lease HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1000\r\nConnection: close\r\n\r\n{"partial":');
    setTimeout(() => { socket.destroy(); resolve(); }, 30);
  });
  socket.on('error', (e) => { if (e.code === 'ECONNRESET') resolve(); else reject(e); });
});
await disconnected;
await new Promise((r) => setTimeout(r, 80));
const response = await fetch(`http://127.0.0.1:${address.port}/api/sync/ready`, { headers: { 'X-Nexus': '1' } });
assert.equal(response.status, 200, 'server continues handling requests after a dropped socket');
await new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve()));
console.log('devserver resilience tests passed');
