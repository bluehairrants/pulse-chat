// Pulse Chat — source fetcher for Vercel file deploys.
//
// Only this script, package.json, vercel.json and blobs.json are transmitted to
// Vercel. At build time it downloads ONE pinned tarball of the public repo and
// verifies every extracted file against its git blob SHA-1, so the deployed app
// is byte-for-byte the audited commit — no hand-copied code that can drift.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const https = require('node:https');

const REPO = process.env.PULSE_REPO || 'bluehairrants/pulse-chat';
const COMMIT = process.env.PULSE_COMMIT || 'a1320560151c92a149d6fdf6b4729ccfe695c61f';
const BLOBS = require('./blobs.json'); // path -> git blob sha1

// Files we transmit ourselves; the tarball copies of these are ignored.
const LOCAL = new Set(['package.json', 'vercel.json', 'blobs.json', 'fetch-src.cjs']);

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('too many redirects'));
    https
      .get(url, { headers: { 'user-agent': 'pulse-chat-build' } }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return resolve(get(res.headers.location, redirects + 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`GET ${url} -> ${res.statusCode}`));
        }
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', reject);
      })
      .on('error', reject);
  });
}

function blobSha(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

// Minimal ustar reader: yields { name, data } for regular files.
function untar(buf) {
  const out = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/, '');
    if (!name) break;
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/, '');
    const sizeField = header.subarray(124, 136).toString('utf8').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeField, 8) || 0;
    const type = header.subarray(156, 157).toString('utf8');
    const dataStart = off + 512;
    if (type === '0' || type === '') {
      out.push({ name: prefix ? `${prefix}/${name}` : name, data: buf.subarray(dataStart, dataStart + size) });
    }
    off = dataStart + Math.ceil(size / 512) * 512;
  }
  return out;
}

async function main() {
  const url = `https://codeload.github.com/${REPO}/tar.gz/${COMMIT}`;
  if (process.env.PULSE_TARBALL) {
    var tgz = await fsp.readFile(process.env.PULSE_TARBALL);
  } else {
    var tgz = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        tgz = await get(url);
        break;
      } catch (err) {
        console.error(`[fetch-src] attempt ${attempt} failed: ${err.message}`);
        if (attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  const tar = zlib.gunzipSync(tgz);
  const files = untar(tar);
  const root = files[0] ? files[0].name.split('/')[0] + '/' : '';

  let written = 0;
  let verified = 0;
  for (const { name, data } of files) {
    const rel = name.startsWith(root) ? name.slice(root.length) : name;
    if (!rel || LOCAL.has(rel)) continue;
    const want = BLOBS[rel];
    if (!want) continue; // ignore anything not in the audited manifest
    const got = blobSha(data);
    if (got !== want) throw new Error(`blob mismatch for ${rel}: want ${want} got ${got}`);
    const dest = path.resolve(__dirname, rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, data);
    written += 1;
    verified += 1;
  }

  const missing = Object.keys(BLOBS).filter((f) => !LOCAL.has(f) && !fs.existsSync(path.resolve(__dirname, f)));
  if (missing.length) throw new Error(`missing files after extract: ${missing.join(', ')}`);

  console.log(`[fetch-src] ${written} files verified against ${REPO}@${COMMIT.slice(0, 7)} (${verified} sha1 ok)`);
}

main().catch((err) => {
  console.error('[fetch-src] FAILED:', err.message);
  process.exit(1);
});
