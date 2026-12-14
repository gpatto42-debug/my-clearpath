'use strict';

const http = require('node:http');
const config = require('./src/config');
const { db } = require('./src/db');
const { handle } = require('./src/app');

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error('[clearpath] Unhandled request error:', error);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Server error');
  });
});

server.requestTimeout = 30_000;
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;

server.listen(config.PORT, config.HOST, () => {
  const address = server.address();
  const port = address && typeof address === 'object' ? address.port : config.PORT;
  const host = config.HOST === '0.0.0.0' || config.HOST === '::' ? '127.0.0.1' : config.HOST;
  console.log(`[clearpath] listening on http://${host}:${port}`);
  if (config.DEMO_MODE) {
    console.log('[clearpath] Sandbox demo mode is ON. No real money moves and no real documents should be uploaded.');
  } else {
    console.log(`[clearpath] Environment: ${config.NODE_ENV}`);
  }
});

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[clearpath] ${signal} received, shutting down.`);
  server.close(() => {
    try {
      db.close();
    } catch {
      // The database may already be closed.
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 8_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

module.exports = server;
