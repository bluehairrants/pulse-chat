# Vercel file-deploy pipeline

The Vercel deployment is created from **four small files** transmitted through the
API (`package.json`, `vercel.json`, `fetch-src.cjs`, `blobs.json`) — not from the
full source tree. Hand-transmitting ~150 KB of base64 repeatedly produced
truncated/stubbed payloads and broken builds, so the transport is kept tiny.

At build time `fetch-src.cjs`:

1. downloads **one** pinned tarball,
   `codeload.github.com/bluehairrants/pulse-chat/tar.gz/<commit>`;
2. extracts it with a dependency-free ustar reader;
3. verifies every file against its **git blob SHA-1** from `blobs.json`;
4. writes the tree into the build directory.

If any file's hash does not match, the build fails loudly. The deployed app is
therefore byte-for-byte the audited commit — there is no second copy of the
source that can drift.

## Regenerating `blobs.json`

Run after committing source changes, then bump `COMMIT` in `fetch-src.cjs`:

```bash
git ls-tree -r HEAD | awk '{print $3, $4}' | node -e '
  let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
    const o={};for(const l of s.trim().split("\n")){const [sha,...p]=l.split(" ");o[p.join(" ")]=sha;}
    require("fs").writeFileSync("blobs.json",JSON.stringify(o,null,2)+"\n");
    console.log(Object.keys(o).length,"entries");
  });'
```

## Local development

Unaffected. The repository already contains the full source tree, so
`npm run dev` and `npm run build` work offline with no fetch step.
`fetch-src.cjs` skips files that are transmitted locally and is only exercised
by the Vercel build.
