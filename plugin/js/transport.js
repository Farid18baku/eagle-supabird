'use strict';
// HTTP through Node, which Eagle gives its plugins. A desktop app isn't bound by browser CORS rules,
// so video files can go straight to SupaBird's storage link.
const http = require('http');
const https = require('https');
const fs = require('fs');

const IDLE_TIMEOUT_MS = 90000;

/**
 * body: a string, or an array of parts. Each part is a Buffer or {path, size} (a file, streamed from disk).
 * Resolves with {status, headers, text}. Never follows redirects.
 */
function request(url, { method = 'GET', headers = {}, body, onSent } = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const lib = target.protocol === 'http:' ? http : https;
    const parts = body === undefined ? [] : typeof body === 'string' ? [Buffer.from(body)] : body;
    const total = parts.reduce((n, p) => n + (Buffer.isBuffer(p) ? p.length : p.size), 0);
    // A string, not the URL object: in a plugin window `URL` is the browser's class, which Node doesn't accept.
    const req = lib.request(target.href, {
      method,
      headers: body === undefined ? headers : { ...headers, 'Content-Length': total },
    });
    req.setTimeout(IDLE_TIMEOUT_MS, () => req.destroy(new Error('The connection timed out.')));
    req.on('error', reject);
    req.on('response', (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('error', reject);
      res.on('end', () =>
        resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }),
      );
    });
    writeParts(req, parts, total, onSent).then(
      () => req.end(),
      (e) => req.destroy(e),
    );
  });
}

async function writeParts(req, parts, total, onSent) {
  let sent = 0;
  const write = async (chunk) => {
    if (req.destroyed) throw new Error('The connection closed during the upload.');
    if (!req.write(chunk)) {
      await new Promise((resolve) => {
        const done = () => {
          req.off('drain', done);
          req.off('close', done);
          resolve();
        };
        req.on('drain', done);
        req.on('close', done);
      });
    }
    sent += chunk.length;
    if (onSent) onSent(sent, total);
  };
  for (const part of parts) {
    if (Buffer.isBuffer(part)) {
      await write(part);
    } else {
      let read = 0;
      for await (const chunk of fs.createReadStream(part.path)) {
        read += chunk.length;
        await write(chunk);
      }
      if (read !== part.size) throw new Error('A file changed while it was uploading. Try again.');
    }
  }
}

module.exports = { request };
