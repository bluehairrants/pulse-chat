// Pulse Chat — source fetcher for Vercel file deploys.
//
// Only this script, package.json, vercel.json and api/index.js are transmitted
// to Vercel. At build time it downloads ONE pinned tarball of the public repo
// and verifies the whole extracted tree against a single aggregate SHA-256, so
// the built app is exactly the audited commit. One constant replaces a
// 32-entry manifest: fewer bytes to carry, and a whole-tree check rather than
// per-file spot checks.
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const https = require('node:https');

const REPO = process.env.PULSE_REPO || 'bluehairrants/pulse-chat';
const COMMIT = process.env.PULSE_COMMIT || '249809a';

// SHA-256 over the sorted "path<space>git-blob-sha1\n" listing of the commit's
// tree, excluding the files this deployment transmits itself.
const TREE_SHA256 = 'bba886994473936c98e2d7182ca282b5ea5246e310ddd12dc718d0a53104966e';

// Transmitted with the deployment; tarball copies of these are ignored.
const LOCAL = new Set(['package.json', 'vercel.json', 'fetch-src.cjs', 'blobs.json']);

function get(url, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('too many redirects'));
    https.get(url, { headers: { 'user-agent': 'pulse-chat-build' } }, (res) => {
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
    }).on('error', reject);
  });
}

// Git hashes blobs as "blob <len>\0" + content, which is what lets a content
// hash be compared directly against the commit's recorded blob ids.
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
  let tgz;
  if (process.env.PULSE_TARBALL) {
    tgz = await fsp.readFile(process.env.PULSE_TARBALL);
  } else {
    tgz = null;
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

  const files = untar(zlib.gunzipSync(tgz));
  const root = files[0] ? files[0].name.split('/')[0] + '/' : '';

  const entries = [];
  const writes = [];
  for (const { name, data } of files) {
    const rel = name.startsWith(root) ? name.slice(root.length) : name;
    if (!rel || LOCAL.has(rel)) continue;
    entries.push(`${rel} ${blobSha(data)}`);
    const dest = path.resolve(__dirname, rel);
    writes.push(
      fsp.mkdir(path.dirname(dest), { recursive: true }).then(() => fsp.writeFile(dest, data))
    );
  }

  entries.sort();
  const tree = crypto.createHash('sha256').update(`${entries.join('\n')}\n`).digest('hex');
  if (tree !== TREE_SHA256) {
    throw new Error(`tree mismatch: expected ${TREE_SHA256} got ${tree} (${entries.length} files)`);
  }

  await Promise.all(writes);
  console.log(`[fetch-src] ${entries.length} files verified against ${REPO}@${COMMIT} (tree ${tree.slice(0, 12)})`);
}

main().catch((err) => {
  console.error('[fetch-src] FAILED:', err.message);
  process.exit(1);
});
