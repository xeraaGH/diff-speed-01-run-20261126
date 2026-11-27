// A fast drop-in for makefun-diff 1.0.0.
//
// The rule, from the competition's spec (the reference's own header states the
// same): a text is cut into lines after every "\n" (a last line with no "\n" is a
// line too, and a line counts as equal to another only with its newline, or its
// absence, included). The common prefix of lines is kept, then the common suffix
// of what is left. Between them runs Myers's greedy search: for each edit
// distance d and each diagonal k, the furthest point a path of d edits reaches
// is one old line past the furthest (d-1)-point on k-1 (a deletion) or one new
// line past the furthest (d-1)-point on k+1 (an insertion), whichever reaches
// further into the old text, the deletion winning a tie; no step moves past
// either text's end, no edge diagonal is pruned, and from each landing point
// the path follows every run of lines equal in both as far as it goes. The
// first path to reach both ends is the script. The patch is the header line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each hunk:
// "@ os ol ns nl" (os one more than the old lines before the hunk, ol the old
// lines it covers, ns and nl the same in the new text), then one line per line
// it covers ("=" kept, "-" deleted, "+" inserted); each run of changes lists
// its deletions before its insertions and shows up to 3 kept lines before and
// after it, and two runs at most 6 kept lines apart share a hunk. A line that
// ends its text with no newline is written with one and followed by "%".
// Identical texts are the header line alone.
//
// Speed comes from running the reference's exact search on 32-bit line ids
// instead of strings, with one compact frontier per edit distance in a single
// flat Int32Array reused across cases, and recovering the script by walking
// those frontiers backwards (recomputing each step's choice with the
// reference's exact tie-break, so the path is reproduced bit for bit). No
// anchors, no splitting: the whole middle region is solved by one Myers run,
// exactly as the reference does, so there is no second algorithm to certify.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/**
 * Bare last lines take ids from this base, far above any id a line ending in
 * "\n" can take, so a bare line can never be mistaken for the same text with
 * a newline (the two are different lines under the rule above).
 */
const BARE_BASE = 1 << 30;

/**
 * One text's lines interned to 32-bit ids shared by both texts of the case.
 * `parts` is text.split('\n'); line i is parts[i] with its "\n", except the
 * last one when the text does not end in one (then `bare` is true and that
 * line takes its id from the bare map, at BARE_BASE). The id array has one
 * spare slot past the end, for a sentinel the search writes there.
 */
function tokenize(text, map, bareMap) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const n = bare ? parts.length : last;
  const ids = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    if (bare && i === n - 1) {
      let id = bareMap.get(part);
      if (id === undefined) {
        id = BARE_BASE + bareMap.size;
        bareMap.set(part, id);
      }
      ids[i] = id;
    } else {
      let id = map.get(part);
      if (id === undefined) {
        id = map.size;
        map.set(part, id);
      }
      ids[i] = id;
    }
  }
  return { ids, parts, n, bare };
}

/** One scratch frontier buffer, reused across cases (memory only, never answers). */
const scratch = { buf: new Int32Array(0) };

/**
 * The runs of the edit script of A[a0..a0+N) into B[b0..b0+M), in order, by
 * the header's rule. A[a0+N] and B[b0+M] hold sentinels (two different values),
 * so the snake loop needs no bounds checks. Rows of the search live in one
 * flat buffer: row d starts at rowOff(d-1) + d, holding d + 1 entries.
 */
function myersRuns(A, a0, N, B, b0, M) {
  if (N === 0 && M === 0) return [];
  // Views over the segment (sentinels included), so the hot loops index xx /
  // yy directly instead of adding the segment offset on every step.
  A = A.subarray(a0, a0 + N + 1);
  B = B.subarray(b0, b0 + M + 1);
  a0 = 0;
  b0 = 0;
  let V = scratch.buf;
  const grow = (need) => {
    if (need <= V.length) return;
    // Sized for the search's whole frontier at once (a case's D runs to a
    // few thousand, whose rows need a few million entries), so the buffer
    // never grows and copies mid-search; it still doubles past that.
    let cap = V.length === 0 ? 1 << 22 : V.length;
    while (cap < need) cap *= 2;
    const next = new Int32Array(cap);
    next.set(V.subarray(0, need));
    V = next;
    scratch.buf = V;
  };
  grow(1);
  let x = 0;
  let y = 0;
  while (A[a0 + x] === B[b0 + y]) {
    x++;
    y++;
  }
  V[0] = x;
  if (x >= N && y >= M) return x > 0 ? [{ kind: KEEP, count: x }] : [];

  let D = -1;
  let kEnd = 0;
  let prevOff = 0;
  outer: for (let d = 1; d <= N + M; d++) {
    const off = prevOff + d;
    grow(off + d + 1);
    // k = -d: only the insertion from diagonal -d + 1 (row d - 1, index 0).
    {
      const v = V[prevOff];
      if (v >= 0 && v + d - 1 < M) {
        let xx = v;
        let yy = xx + d;
        while (A[a0 + xx] === B[b0 + yy]) {
          xx++;
          yy++;
        }
        V[off] = xx;
        if (xx >= N && yy >= M) {
          D = d;
          kEnd = -d;
          break outer;
        }
      } else V[off] = -1;
    }
    for (let i = 1; i < d; i++) {
      const k = -d + 2 * i;
      const vDel = V[prevOff + i - 1];
      const vIns = V[prevOff + i];
      const canDel = vDel >= 0 && vDel < N;
      const canIns = vIns >= 0 && vIns - k - 1 < M;
      let xs;
      // The reference's tie-break: the deletion when both reach the same
      // point (vDel + 1 >= vIns on the post-step x).
      if (canDel && (!canIns || vDel >= vIns - 1)) xs = vDel + 1;
      else if (canIns) xs = vIns;
      else {
        V[off + i] = -1;
        continue;
      }
      let xx = xs;
      let yy = xs - k;
      while (A[a0 + xx] === B[b0 + yy]) {
        xx++;
        yy++;
      }
      V[off + i] = xx;
      if (xx >= N && yy >= M) {
        D = d;
        kEnd = k;
        break outer;
      }
    }
    // k = d: only the deletion from diagonal d - 1 (row d - 1, index d - 1).
    {
      const v = V[prevOff + d - 1];
      if (v >= 0 && v < N) {
        let xx = v + 1;
        let yy = xx - d;
        while (A[a0 + xx] === B[b0 + yy]) {
          xx++;
          yy++;
        }
        V[off + d] = xx;
        if (xx >= N && yy >= M) {
          D = d;
          kEnd = d;
          break outer;
        }
      } else V[off + d] = -1;
    }
    prevOff = off;
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the frontiers backwards. At (d, k) the post-snake point is (cx, cy);
  // recomputing the forward choice from the previous row gives the step's
  // landing point exactly, so the snake between the two is cx minus that
  // landing x. Row d - 1 starts at (d - 1) * d / 2.
  const rev = [];
  let k = kEnd;
  let cx = N;
  let cy = M;
  for (let d = D; d >= 1; d--) {
    const prev = ((d - 1) * d) / 2;
    const i = (k + d) / 2;
    const vDel = i - 1 >= 0 ? V[prev + i - 1] : -1;
    const vIns = i <= d - 1 ? V[prev + i] : -1;
    const canDel = vDel >= 0 && vDel < N;
    const canIns = vIns >= 0 && vIns - k - 1 < M;
    let del;
    let postX;
    if (canDel && (!canIns || vDel >= vIns - 1)) {
      del = true;
      postX = vDel + 1;
    } else {
      del = false;
      postX = vIns;
    }
    const keep = cx - postX;
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind: del ? DELETE : INSERT, count: 1 });
    if (del) {
      k = k - 1;
      cx = vDel;
      cy = vDel - k;
    } else {
      k = k + 1;
      cx = vIns;
      cy = vIns - k;
    }
  }
  if (cx > 0) rev.push({ kind: KEEP, count: cx });
  rev.reverse();
  const runs = [];
  for (const r of rev) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, parts, idx, n, bare) {
  return idx < n - 1 || !bare ? `${op}${parts[idx]}\n` : `${op}${parts[idx]}\n%\n`;
}

/** make.fun's own patch of input.old into input.new (the header's rule). */
export function diffPatch(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const bareMap = new Map();
  const a = tokenize(input.old, map, bareMap);
  const b = tokenize(input.new, map, bareMap);
  const n = a.n;
  const m = b.n;
  const A = a.ids;
  const B = b.ids;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  // Sentinels just past the middle region (a different one per text).
  A[n - suffix] = -1;
  B[m - suffix] = -2;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a.parts, at, n, a.bare));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a.parts, c.o + i, n, a.bare));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b.parts, c.p + i, m, b.bare));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a.parts, at, n, a.bare));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  return diffPatch(input);
}
