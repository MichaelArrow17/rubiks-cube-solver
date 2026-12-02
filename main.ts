// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
//
// Kociemba two-phase, written from scratch for this entry (own code; the
// coordinate/table structure is the standard published Kociemba scheme).
// Phase 1 drives the cube into G1 = <U,D,R2,F2,L2,B2> (edge/corner
// orientation + E-slice solved); phase 2 solves inside G1. Coordinates are
// tracked with move tables, distances with BFS pruning tables.
//
// What makes this stronger than the house baseline (two-phase 1.0.0):
//   - the baseline stops at its FIRST solution (<=22 moves); this solver
//     keeps searching for shorter solutions until a fixed WORK budget
//     (node count) is spent, so it typically lands several moves shorter;
//   - move ordering inside phase 2 by the pruning heuristic, so short
//     completions are found early and the bound tightens fast;
//   - the work budget is spent across all 10 instances (worst first),
//     with a cheap first-solution pass so every instance is answered even
//     if the improvement budget runs out.
// Determinism: the budget is counted in search nodes, never in wall-clock
// time; there is no randomness and no clock read anywhere, so two runs on
// the same set write byte-identical outputs.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U,R,F,D,L,B. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7);
// edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). A face turn is a
// cubie permutation plus orientation deltas (Kociemba's standard data).

const FACES = 'URFDLB';
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

// Facelet indices (0-based) of each cubie in Kociemba's 54-letter string.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  cornerMultiply(m) {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeMultiply(m) {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Move number m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves) {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------- combinatorics
const Cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) s = (s * i) / j;
  return s;
};
const factorial = (n) => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};

// Lehmer code of `pieces` (values lo..lo+k-1, in order of appearance):
// b = sum over positions of (unused smaller pieces) in factorial base.
function lehmerRank(pieces, lo) {
  const k = pieces.length;
  const used = new Array(k).fill(false);
  let b = 0;
  for (let i = 0; i < k; i++) {
    let smaller = 0;
    for (let v = 0; v < pieces[i] - lo; v++) if (!used[v]) smaller++;
    used[pieces[i] - lo] = true;
    b = b * (k - i) + smaller;
  }
  return b;
}
function lehmerUnrank(b, lo, k) {
  const avail = [];
  for (let v = 0; v < k; v++) avail.push(lo + v);
  const out = new Array(k);
  for (let i = 0; i < k; i++) {
    const f = factorial(k - 1 - i);
    const idx = (b / f) | 0;
    b %= f;
    out[i] = avail[idx];
    avail.splice(idx, 1);
  }
  return out;
}

// Co-lex combination rank of sorted `positions` (k of nPos). With fromEnd
// the rank counts positions from the far end instead, which makes the
// E-slice-solved states rank 0 -- the numbering the phase-2 tables need.
function comboRank(positions, nPos, fromEnd) {
  const k = positions.length;
  let a = 0;
  if (fromEnd) {
    for (let i = 0; i < k; i++) a += Cnk(nPos - 1 - positions[k - 1 - i], i + 1);
  } else {
    for (let i = 0; i < k; i++) a += Cnk(positions[i], i + 1);
  }
  return a;
}
function comboUnrank(a, k, nPos, fromEnd) {
  // Unrank as plain co-lex, then mirror the positions when fromEnd.
  const rev = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i; // smallest p with C(p, i+1) > a is at least i
    while (Cnk(p + 1, i + 1) <= a) p++;
    rev[i] = p;
    a -= Cnk(p, i + 1);
  }
  if (!fromEnd) return rev;
  const out = new Array(k);
  for (let i = 0; i < k; i++) out[i] = nPos - 1 - rev[k - 1 - i];
  return out;
}

// ---------------------------------------------------------------- coordinates
// A permutation coordinate tracks pieces lo..hi among nPos positions:
// index = comboRank * k! + lehmerRank. `size` is the table size; for
// URtoDF the full combination range is larger (edges 0..5 can sit in the
// E-slice too) but only indices < 20160 occur on G1 states, which is all
// the phase-2 tables ever read.
function makePermCoord(isCorner, lo, hi, fromEnd, size) {
  const k = hi - lo + 1;
  const nPos = isCorner ? 8 : 12;
  const maxB = factorial(k);
  const name = isCorner ? 'cp' : 'ep';
  return {
    size,
    get(cube) {
      const perm = cube[name];
      const positions = [];
      const pieces = [];
      for (let j = 0; j < nPos; j++) {
        if (perm[j] >= lo && perm[j] <= hi) {
          positions.push(j);
          pieces.push(perm[j]);
        }
      }
      return comboRank(positions, nPos, fromEnd) * maxB + lehmerRank(pieces, lo);
    },
    set(cube, index) {
      const b = index % maxB;
      const a = (index / maxB) | 0;
      const pieces = lehmerUnrank(b, lo, k);
      const positions = comboUnrank(a, k, nPos, fromEnd);
      const perm = cube[name];
      for (let i = 0; i < nPos; i++) perm[i] = -1;
      for (let i = 0; i < k; i++) perm[positions[i]] = pieces[i];
      return cube;
    },
  };
}

const TWIST = {
  size: 2187,
  get(cube) {
    let v = 0;
    for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
    return v;
  },
  set(cube, twist) {
    let parity = 0;
    for (let i = 6; i >= 0; i--) {
      const ori = twist % 3;
      twist = (twist / 3) | 0;
      cube.co[i] = ori;
      parity += ori;
    }
    cube.co[7] = (3 - (parity % 3)) % 3;
    return cube;
  },
};
const FLIP = {
  size: 2048,
  get(cube) {
    let v = 0;
    for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
    return v;
  },
  set(cube, flip) {
    let parity = 0;
    for (let i = 10; i >= 0; i--) {
      const ori = flip % 2;
      flip = (flip / 2) | 0;
      cube.eo[i] = ori;
      parity += ori;
    }
    cube.eo[11] = (2 - (parity % 2)) % 2;
    return cube;
  },
};
const COORD = {
  twist: TWIST,
  flip: FLIP,
  URFtoDLF: makePermCoord(true, 0, 5, false, 20160),
  URtoUL: makePermCoord(false, 0, 2, false, 1320),
  UBtoDF: makePermCoord(false, 3, 5, false, 1320),
  URtoDF: makePermCoord(false, 0, 5, false, 20160),
  FRtoBR: makePermCoord(false, 8, 11, true, 11880),
};

const cornerParity = (cube) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;

const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16]; // U,U2,U',R2,F2,D,D2,D',L2,B2
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// Moves allowed after a move of face f (no face twice running, opposite
// faces only in the order U D, R L, F B, so UD and DU are not both tried).
const NEXT1 = [];
const NEXT2 = [];
for (let last = 0; last < 7; last++) {
  const a1 = [];
  for (let f = 0; f < 6; f++) if (last === 6 || (f !== last && f !== last - 3)) for (let p = 0; p < 3; p++) a1.push(f * 3 + p);
  NEXT1.push(a1);
  NEXT2.push(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));
}

const T = {};

function moveTable(isCorner, coord, size) {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = isCorner ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = coord.get(cube);
      }
      cube[apply](BASIC[j]); // fourth turn restores the coordinate
    }
  }
  return table;
}

// Breadth-first pruning table: table[i] = fewest `moves` to reach 0.
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (let k = 0; k < moves.length; k++) {
      const j = next(i, moves[k]);
      if (table[j] === 255) {
        table[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

export function initTables() {
  if (T.ready) return T;
  T.twist = moveTable(true, COORD.twist, N_TWIST);
  T.flip = moveTable(false, COORD.flip, N_FLIP);
  T.FRtoBR = moveTable(false, COORD.FRtoBR, N_FRtoBR);
  T.URFtoDLF = moveTable(true, COORD.URFtoDLF, N_URFtoDLF);
  T.URtoDF = moveTable(false, COORD.URtoDF, N_URtoDF);
  T.URtoUL = moveTable(false, COORD.URtoUL, 1320);
  T.UBtoDF = moveTable(false, COORD.UBtoDF, 1320);
  // Merge URtoUL x UBtoDF into URtoDF (valid on G1 states, where both
  // coordinates are < 336: the tracked edges all sit in UD positions).
  T.merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + (parity ^ (m % 3 === 1 ? 0 : 1));
  });
  T.ready = true;
  return T;
}

// ---------------------------------------------------------------- search
// Two-phase search for one cube. Returns {moves, nodes}: the best solution
// found of at most maxLength moves within `nodes` search nodes (moves null
// when none fits). With `first` it stops at the first solution found;
// otherwise it keeps improving until the node budget is spent.
//
// Structure: phase-1 depths ascending; every phase-1 solution reaching G1
// gets a phase-2 search from its lower bound upward while the total stays
// under the best length found. Two things make this stronger than the
// house baseline (which stops at its first solution): the search keeps
// improving, and each phase-2 attempt is capped in nodes (PHASE2_CALL_CAP)
// so one hard G1 state cannot eat the budget that should try many G1
// states -- the short solutions live at G1 states whose phase 2 is easy.
// Phase-2 moves are ordered by the pruning distance they leave, so short
// completions surface first and tighten the bound.
const PHASE2_CALL_CAP = 5000;

export function solve(cube, { maxLength = 22, nodes = Infinity, first = false } = {}) {
  initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;
  let callNodes = 0; // nodes spent inside the current phase-2 attempt
  let callCapped = false;

  const dist1 = (flip, twist, slice) => {
    const a = T.sliceFlip[N_SLICE1 * flip + slice];
    const b = T.sliceTwist[N_SLICE1 * twist + slice];
    return a > b ? a : b;
  };
  const dist2 = (urtodf, urftodlf, frtobr, parity) => {
    const a = T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity];
    const b = T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity];
    return a > b ? a : b;
  };
  // Scratch per depth for phase-2 move ordering (ordered by the pruning
  // distance the move leaves, so short completions surface first).
  const ordMove = [];
  const ordH = [];
  for (let d = 0; d < 24; d++) {
    ordMove.push(new Int8Array(10));
    ordH.push(new Int8Array(10));
  }

  function phase2(depth, togo, urtodf, urftodlf, frtobr, parity, last) {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (++callNodes > PHASE2_CALL_CAP) {
      callCapped = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const cand = NEXT2[last];
    const om = ordMove[depth];
    const oh = ordH[depth];
    let n = 0;
    for (let k = 0; k < cand.length; k++) {
      const m = cand[k];
      const h = dist2(
        T.URtoDF[urtodf * 18 + m],
        T.URFtoDLF[urftodlf * 18 + m],
        T.FRtoBR[frtobr * 18 + m],
        parity ^ (m % 3 === 1 ? 0 : 1),
      );
      let p = n++;
      while (p > 0 && oh[p - 1] > h) {
        om[p] = om[p - 1];
        oh[p] = oh[p - 1];
        p--;
      }
      om[p] = m;
      oh[p] = h;
    }
    for (let k = 0; k < n; k++) {
      const m = om[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], parity ^ (m % 3 === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop || callCapped) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity ^= m % 3 === 1 ? 0 : 1;
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return; // inconsistent merge; cannot happen on G1 states
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    callNodes = 0;
    callCapped = false;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop || callCapped) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- driver
// Work budget for the whole set, in search nodes. Table generation is
// one-off (~seconds); the search below is sized to finish well inside the
// 60 s wall on one CPU with margin for a slower grading container.
const PASS1_NODES = 500000;
const TOTAL_IMPROVE_NODES = 250000000;

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  const ids = readdirSync(I).sort();
  const items = [];
  for (const id of ids) {
    const cube = Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    items.push({ id, cube, moves: null, len: 99 });
  }
  // Pass 1: a first solution for every instance, so all 10 are answered
  // even if the improvement budget runs out.
  let spentTotal = 0;
  for (const it of items) {
    let cap = PASS1_NODES;
    let r = solve(it.cube, { maxLength: 22, nodes: cap, first: true });
    while (r.moves === null && cap < PASS1_NODES * 100) {
      cap *= 10;
      r = solve(it.cube, { maxLength: 22, nodes: cap, first: true });
    }
    spentTotal += r.nodes;
    if (r.moves !== null) {
      it.moves = r.moves;
      it.len = r.moves.length;
    }
  }
  // Pass 2: improve, worst solutions first, sharing the remaining budget.
  const order = items.slice().sort((a, b) => b.len - a.len || (a.id < b.id ? -1 : 1));
  let remaining = TOTAL_IMPROVE_NODES;
  for (let i = 0; i < order.length && remaining > 0; i++) {
    const it = order[i];
    const left = order.length - i;
    const cap = Math.min(remaining, Math.floor((remaining / left) * 1.5));
    if (it.len <= 14 || cap <= 0) continue;
    const r = solve(it.cube, { maxLength: it.len - 1, nodes: cap, first: false });
    remaining -= r.nodes;
    if (r.moves !== null && r.moves.length < it.len) {
      it.moves = r.moves;
      it.len = r.moves.length;
    }
  }
  // Write every answer, verifying it solves the cube first (a wrong
  // solution and an empty one both score 0; the check guards the format).
  for (const it of items) {
    let text = '\n';
    if (it.moves !== null) {
      const check = new Cube(it.cube);
      check.apply(it.moves);
      if (check.isSolved()) text = it.moves.map(moveName).join(' ') + '\n';
    }
    mkdirSync(join(O, it.id), { recursive: true });
    writeFileSync(join(O, it.id, 'solution.txt'), text);
  }
}

// Run the driver only when executed as the entry (node /bot/main.ts);
// importing this file (tests) must not run it.
if (process.argv[1] && process.argv[1].endsWith('main.ts')) main();
