// Rubik's Cube solver for make.fun "Build the best Rubik's Cube solver, 6 December 2026".
// Kociemba two-phase algorithm (HTM) with an improvement loop over phase-1 depths,
// the inverse cube, and the three choices of U/D axis. Move and pruning tables are
// derived at run time from the cube's geometry; nothing is precomputed on disk.
// Search is budgeted by node counts, never the clock, so two runs write identical bytes.
// I/O (program/v1): reads /input/<id>/cube.txt (54-letter facelet string, Kociemba
// order U,R,F,D,L,B) and writes /output/<id>/solution.txt (space-separated moves).
// Local runs: MAKEFUN_INPUT_DIR=<dir> MAKEFUN_OUTPUT_DIR=<dir> node main.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// ---------- geometry: facelets, moves ----------
const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
// facelet coord/normal per index (Kociemba order: U1..U9 R1..R9 F1..F9 D1..D9 L1..L9 B1..B9)
const FL_C = [], FL_N = [];
{
  const defs = [
    // face, normal, coord(row,col)
    [0, [0, 1, 0], (r, c) => [c - 1, 1, r - 1]],        // U: row0 = B side
    [1, [1, 0, 0], (r, c) => [1, 1 - r, 1 - c]],        // R: col0 = F side
    [2, [0, 0, 1], (r, c) => [c - 1, 1 - r, 1]],        // F
    [3, [0, -1, 0], (r, c) => [c - 1, -1, 1 - r]],      // D: row0 = F side
    [4, [-1, 0, 0], (r, c) => [-1, 1 - r, c - 1]],      // L: col0 = B side
    [5, [0, 0, -1], (r, c) => [1 - c, 1 - r, -1]],      // B: col0 = R side
  ];
  for (const [f, n, fn] of defs) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    FL_C[f * 9 + r * 3 + c] = fn(r, c); FL_N[f * 9 + r * 3 + c] = n;
  }
}
const flIndex = new Map();
for (let i = 0; i < 54; i++) flIndex.set(FL_C[i].join(',') + '|' + FL_N[i].join(','), i);
// clockwise quarter turn of a face, seen from outside: rotation of its layer
const ROT = [
  ([x, y, z]) => [-z, y, x],   // U
  ([x, y, z]) => [x, z, -y],   // R
  ([x, y, z]) => [y, -x, z],   // F
  ([x, y, z]) => [z, y, -x],   // D
  ([x, y, z]) => [x, -z, y],   // L
  ([x, y, z]) => [-y, x, z],   // B
];
const NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPerm(face, power) { // power 1..3 quarter turns CW; returns perm with newF[dest]=oldF[perm[dest]]
  const perm = new Int32Array(54);
  const n = NORMALS[face];
  for (let i = 0; i < 54; i++) {
    let c = FL_C[i], nv = FL_N[i];
    if (c[0] * n[0] + c[1] * n[1] + c[2] * n[2] === 1) {
      for (let k = 0; k < power; k++) { c = ROT[face](c); nv = ROT[face](nv); }
    }
    perm[flIndex.get(c.join(',') + '|' + nv.join(','))] = i;
  }
  return perm;
}
function applyPerm(f, perm) { const o = new Array(54); for (let i = 0; i < 54; i++) o[i] = f[perm[i]]; return o; }
const SOLVED_F = [];
for (let f = 0; f < 6; f++) for (let i = 0; i < 9; i++) SOLVED_F.push(f);

// ---------- cubies ----------
const CORNER_FL = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const CORNER_COL = [[0, 1, 2], [0, 2, 4], [0, 4, 5], [0, 5, 1], [3, 2, 1], [3, 4, 2], [3, 5, 4], [3, 1, 5]];
const EDGE_FL = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const EDGE_COL = [[0, 1], [0, 2], [0, 4], [0, 5], [3, 1], [3, 2], [3, 4], [3, 5], [2, 1], [2, 4], [5, 4], [5, 1]];
function faceletsToCubie(f) {
  const cp = new Int32Array(8), co = new Int32Array(8), ep = new Int32Array(12), eo = new Int32Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = [f[CORNER_FL[i][0]], f[CORNER_FL[i][1]], f[CORNER_FL[i][2]]];
    let cub = -1;
    for (let k = 0; k < 8; k++) {
      const cc = CORNER_COL[k];
      if (cc.includes(cols[0]) && cc.includes(cols[1]) && cc.includes(cols[2])) { cub = k; break; }
    }
    if (cub < 0) return null;
    cp[i] = cub;
    co[i] = cols[0] === 0 || cols[0] === 3 ? 0 : (cols[1] === 0 || cols[1] === 3 ? 1 : 2);
  }
  for (let i = 0; i < 12; i++) {
    const cols = [f[EDGE_FL[i][0]], f[EDGE_FL[i][1]]];
    let cub = -1;
    for (let k = 0; k < 12; k++) {
      const cc = EDGE_COL[k];
      if ((cc[0] === cols[0] && cc[1] === cols[1]) || (cc[0] === cols[1] && cc[1] === cols[0])) { cub = k; break; }
    }
    if (cub < 0) return null;
    ep[i] = cub;
    eo[i] = cols[0] === EDGE_COL[cub][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}
// cubie moves: apply each facelet perm to the solved cube
const MOVE_CUBIE = []; // 18 moves: face*3 + (power-1), power 1=CW 2=half 3=CCW
for (let face = 0; face < 6; face++) for (let p = 1; p <= 3; p++) {
  MOVE_CUBIE.push(faceletsToCubie(applyPerm(SOLVED_F, faceletPerm(face, p))));
}
function applyMoveInto(s, m, out) {
  const mv = MOVE_CUBIE[m];
  for (let i = 0; i < 8; i++) { const src = mv.cp[i]; out.cp[i] = s.cp[src]; out.co[i] = (s.co[src] + mv.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const src = mv.ep[i]; out.ep[i] = s.ep[src]; out.eo[i] = (s.eo[src] + mv.eo[i]) & 1; }
  return out;
}
function applyMoveCubie(s, m) {
  return applyMoveInto(s, m, { cp: new Int32Array(8), co: new Int32Array(8), ep: new Int32Array(12), eo: new Int32Array(12) });
}
function inverseCubie(s) {
  const cp = new Int32Array(8), co = new Int32Array(8), ep = new Int32Array(12), eo = new Int32Array(12);
  for (let i = 0; i < 8; i++) { cp[s.cp[i]] = i; co[s.cp[i]] = (3 - s.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[s.ep[i]] = i; eo[s.ep[i]] = s.eo[i]; }
  return { cp, co, ep, eo };
}
function isSolvedCubie(s) {
  for (let i = 0; i < 8; i++) if (s.cp[i] !== i || s.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (s.ep[i] !== i || s.eo[i] !== 0) return false;
  return true;
}

// ---------- coordinates ----------
const C = [];
for (let n = 0; n <= 12; n++) { C.push(new Int32Array(13)); C[n][0] = 1; for (let k = 1; k <= n; k++) C[n][k] = (C[n - 1]?.[k - 1] || 0) + (C[n - 1]?.[k] || 0); }
function twistCoord(s) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + s.co[i]; return t; }
function flipCoord(s) { let t = 0; for (let i = 10; i >= 0; i--) t = t * 2 + s.eo[i]; return t; }
function sliceCoord(s) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (s.ep[i] >= 8) pos.push(11 - i);
  pos.sort((a, b) => a - b);
  return C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4];
}
const POPCNT = new Uint8Array(256);
for (let i = 1; i < 256; i++) POPCNT[i] = POPCNT[i >> 1] + (i & 1);
function permRank(p, n) {
  let r = 0, used = 0;
  for (let i = 0; i < n - 1; i++) {
    const v = p[i];
    const cnt = v - POPCNT[used & ((1 << v) - 1)];
    r = r * (n - i) + cnt;
    used |= 1 << v;
  }
  return r;
}
function cornerPermCoord(s) { return permRank(s.cp, 8); }
function udEdgePermCoord(s) { return permRank(s.ep.subarray(0, 8), 8); }
function sliceEdgePermCoord(s) { const p = [s.ep[8] - 8, s.ep[9] - 8, s.ep[10] - 8, s.ep[11] - 8]; return permRank(p, 4); }
function identityCubie() {
  return { cp: Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7]), co: new Int32Array(8), ep: Int32Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), eo: new Int32Array(12) };
}
function unrankPerm(r, n) {
  const p = new Int32Array(n), used = new Array(n).fill(false);
  const fact = [1]; for (let i = 1; i <= n; i++) fact[i] = fact[i - 1] * i;
  for (let i = 0; i < n; i++) {
    let k = Math.floor(r / fact[n - 1 - i]); r %= fact[n - 1 - i];
    for (let v = 0; v < n; v++) if (!used[v]) { if (k === 0) { p[i] = v; used[v] = true; break; } k--; }
  }
  return p;
}
function cubieForTwist(t) { const s = identityCubie(); let sum = 0; for (let i = 0; i < 7; i++) { s.co[i] = t % 3; sum += s.co[i]; t = Math.floor(t / 3); } s.co[7] = (3 - (sum % 3)) % 3; return s; }
function cubieForFlip(f) { const s = identityCubie(); let sum = 0; for (let i = 0; i < 11; i++) { s.eo[i] = f & 1; sum += s.eo[i]; f >>= 1; } s.eo[11] = sum & 1; return s; }
function cubieForSlice(sc) {
  const s = identityCubie();
  // unrank: q0<q1<q2<q3 with coord = C(q0,1)+C(q1,2)+C(q2,3)+C(q3,4); positions p = 11-q
  const q = [0, 0, 0, 0]; let rem = sc;
  for (let j = 4; j >= 1; j--) { let v = j - 1; while (C[v + 1][j] <= rem) v++; q[j - 1] = v; rem -= C[v][j]; }
  const posSet = new Set(q.map(v => 11 - v));
  let ud = 0, sl = 8;
  for (let i = 0; i < 12; i++) s.ep[i] = posSet.has(i) ? sl++ : ud++;
  return s;
}
function cubieForCornerPerm(r) { const s = identityCubie(); s.cp = unrankPerm(r, 8); return s; }
function cubieForUdEdgePerm(r) { const s = identityCubie(); const p = unrankPerm(r, 8); for (let i = 0; i < 8; i++) s.ep[i] = p[i]; return s; }
function cubieForSliceEdgePerm(r) { const s = identityCubie(); const p = unrankPerm(r, 4); for (let i = 0; i < 4; i++) s.ep[8 + i] = p[i] + 8; return s; }

// ---------- move tables ----------
function buildMoveTable(size, makeCubie, coordFn) {
  const tab = new Uint16Array(size * 18);
  const tmp = { cp: new Int32Array(8), co: new Int32Array(8), ep: new Int32Array(12), eo: new Int32Array(12) };
  for (let c = 0; c < size; c++) {
    const base = makeCubie(c);
    for (let m = 0; m < 18; m++) tab[c * 18 + m] = coordFn(applyMoveInto(base, m, tmp));
  }
  return tab;
}
const TWIST_MV = buildMoveTable(2187, cubieForTwist, twistCoord);
const FLIP_MV = buildMoveTable(2048, cubieForFlip, flipCoord);
const SLICE_MV = buildMoveTable(495, cubieForSlice, sliceCoord);
const CPERM_MV = buildMoveTable(40320, cubieForCornerPerm, cornerPermCoord);
const UDEPERM_MV = buildMoveTable(40320, cubieForUdEdgePerm, udEdgePermCoord);
const SEPERM_MV = buildMoveTable(24, cubieForSliceEdgePerm, sliceEdgePermCoord);

// ---------- pruning tables (BFS) ----------
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U,U2,U',D,D2,D',R2,F2,L2,B2
function buildPrune(sizeA, sizeB, tabA, tabB, moves) {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  dist[0] = 0;
  let frontier = [0], d = 0;
  while (frontier.length) {
    const next = [];
    for (const idx of frontier) {
      const a = Math.floor(idx / sizeB), b = idx % sizeB;
      for (const m of moves) {
        const ni = tabA[a * 18 + m] * sizeB + tabB[b * 18 + m];
        if (dist[ni] === 255) { dist[ni] = d + 1; next.push(ni); }
      }
    }
    frontier = next; d++;
  }
  return dist;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PRUNE_TWIST_SLICE = buildPrune(2187, 495, TWIST_MV, SLICE_MV, ALL_MOVES);
const PRUNE_FLIP_SLICE = buildPrune(2048, 495, FLIP_MV, SLICE_MV, ALL_MOVES);
const PRUNE_CORNER_SE = buildPrune(40320, 24, CPERM_MV, SEPERM_MV, PHASE2_MOVES);
const PRUNE_UD_SE = buildPrune(40320, 24, UDEPERM_MV, SEPERM_MV, PHASE2_MOVES);

// ---------- search ----------
let nodes = 0, nodeCap = Infinity;
const moveFace = m => Math.floor(m / 3);
const moveAxis = m => moveFace(m) % 3;
function pruneMove(m, prevFace, prevAxis) {
  const f = moveFace(m), ax = f % 3;
  if (f === prevFace) return true;
  if (ax === prevAxis && f < prevFace) return true;
  return false;
}
// phase 2: bounded DFS seeking any solution of length <= maxDepth (heuristic-ordered).
// Scratch buffers are indexed by depth so the search allocates nothing per node.
const K_H = new Int32Array(32 * 18), K_M = new Int32Array(32 * 18);
const K_A = new Int32Array(32 * 18), K_B = new Int32Array(32 * 18), K_C = new Int32Array(32 * 18);
function sortKids(base, n) {
  for (let i = 1; i < n; i++) {
    const h = K_H[base + i], m = K_M[base + i], a = K_A[base + i], b = K_B[base + i], c = K_C[base + i];
    let j = i - 1;
    while (j >= 0 && K_H[base + j] > h) {
      K_H[base + j + 1] = K_H[base + j]; K_M[base + j + 1] = K_M[base + j];
      K_A[base + j + 1] = K_A[base + j]; K_B[base + j + 1] = K_B[base + j]; K_C[base + j + 1] = K_C[base + j];
      j--;
    }
    K_H[base + j + 1] = h; K_M[base + j + 1] = m; K_A[base + j + 1] = a; K_B[base + j + 1] = b; K_C[base + j + 1] = c;
  }
}
function phase2(cperm, udeperm, seperm, maxDepth) {
  const path = [];
  function dfs(cp, ud, se, depth, prevFace, prevAxis) {
    if (cp === 0 && ud === 0 && se === 0) return true;
    if (depth === maxDepth) return false;
    if (++nodes > nodeCap) return false;
    const h = Math.max(PRUNE_CORNER_SE[cp * 24 + se], PRUNE_UD_SE[ud * 24 + se]);
    if (depth + h > maxDepth) return false;
    const base = depth * 18;
    let n = 0;
    for (const m of PHASE2_MOVES) {
      if (pruneMove(m, prevFace, prevAxis)) continue;
      const ncp = CPERM_MV[cp * 18 + m], nud = UDEPERM_MV[ud * 18 + m], nse = SEPERM_MV[se * 18 + m];
      const hh = Math.max(PRUNE_CORNER_SE[ncp * 24 + nse], PRUNE_UD_SE[nud * 24 + nse]);
      if (depth + 1 + hh <= maxDepth) {
        K_H[base + n] = hh; K_M[base + n] = m; K_A[base + n] = ncp; K_B[base + n] = nud; K_C[base + n] = nse; n++;
      }
    }
    sortKids(base, n);
    for (let i = 0; i < n; i++) {
      const m = K_M[base + i];
      path.push(m);
      if (dfs(K_A[base + i], K_B[base + i], K_C[base + i], depth + 1, moveFace(m), moveAxis(m))) return true;
      path.pop();
      if (nodes > nodeCap) return false;
    }
    return false;
  }
  return dfs(cperm, udeperm, seperm, 0, -1, -1) ? path.slice() : null;
}
function phase2Solve(cubie, maxDepth) {
  const cp = cornerPermCoord(cubie), ud = udEdgePermCoord(cubie), se = sliceEdgePermCoord(cubie);
  const h = Math.max(PRUNE_CORNER_SE[cp * 24 + se], PRUNE_UD_SE[ud * 24 + se]);
  // iterative deepening: short phase-2 solutions are found (and proven) fastest
  for (let d = h; d <= maxDepth; d++) {
    const sol = phase2(cp, ud, se, d);
    if (sol) return sol;
    if (nodes > nodeCap) return null;
  }
  return null;
}
// solve one cubie (one orientation variant). Returns move array or null.
function solveVariant(cubie, budget) {
  if (isSolvedCubie(cubie)) return [];
  const twist0 = twistCoord(cubie), flip0 = flipCoord(cubie), slice0 = sliceCoord(cubie);
  const h1 = Math.max(PRUNE_TWIST_SLICE[twist0 * 495 + slice0], PRUNE_FLIP_SLICE[flip0 * 495 + slice0]);
  let best = null, bestLen = Infinity;
  const p1path = [];
  const g1cache = new Map(); // phase2 coords -> {sol, failBound}
  // incremental cubie stack: cstack[d] = cubie after d phase-1 moves
  const cstack = [];
  for (let d = 0; d <= 12; d++) cstack.push({ cp: new Int32Array(8), co: new Int32Array(8), ep: new Int32Array(12), eo: new Int32Array(12) });
  cstack[0].cp.set(cubie.cp); cstack[0].co.set(cubie.co); cstack[0].ep.set(cubie.ep); cstack[0].eo.set(cubie.eo);
  // phase-1 DFS with bound d1; on G1, try phase 2 for a strictly shorter total
  function dfs1(tw, fl, sl, depth, d1, prevFace, prevAxis) {
    if (tw === 0 && fl === 0 && sl === 0) {
      const c = cstack[depth];
      const maxP2 = best === null ? 18 : bestLen - depth - 1;
      if (maxP2 >= 0) {
        const key = (cornerPermCoord(c) * 40320 + udEdgePermCoord(c)) * 24 + sliceEdgePermCoord(c);
        const hit = g1cache.get(key);
        if (hit && hit.sol) {
          if (depth + hit.sol.length < bestLen) { best = p1path.concat(hit.sol); bestLen = best.length; }
        } else if (!hit || hit.failBound < maxP2) {
          const savedCap = nodeCap;
          nodeCap = Math.min(nodeCap, nodes + (best === null ? 500000 : 250000));
          const sol2 = phase2Solve(c, maxP2);
          const capped = nodes > nodeCap;
          nodeCap = savedCap;
          if (sol2) {
            g1cache.set(key, { sol: sol2, failBound: -1 });
            if (depth + sol2.length < bestLen) { best = p1path.concat(sol2); bestLen = best.length; }
          } else if (!capped) {
            g1cache.set(key, { sol: null, failBound: maxP2 });
          }
        }
      }
      return;
    }
    if (depth === d1) return;
    if (++nodes > nodeCap) return;
    const h = Math.max(PRUNE_TWIST_SLICE[tw * 495 + sl], PRUNE_FLIP_SLICE[fl * 495 + sl]);
    if (depth + h > d1) return;
    const base = depth * 18;
    let n = 0;
    for (let m = 0; m < 18; m++) {
      if (pruneMove(m, prevFace, prevAxis)) continue;
      const ntw = TWIST_MV[tw * 18 + m], nfl = FLIP_MV[fl * 18 + m], nsl = SLICE_MV[sl * 18 + m];
      const hh = Math.max(PRUNE_TWIST_SLICE[ntw * 495 + nsl], PRUNE_FLIP_SLICE[nfl * 495 + nsl]);
      if (depth + 1 + hh <= d1) {
        K_H[base + n] = hh; K_M[base + n] = m; K_A[base + n] = ntw; K_B[base + n] = nfl; K_C[base + n] = nsl; n++;
      }
    }
    sortKids(base, n);
    for (let i = 0; i < n; i++) {
      const m = K_M[base + i];
      p1path.push(m);
      applyMoveInto(cstack[depth], m, cstack[depth + 1]);
      dfs1(K_A[base + i], K_B[base + i], K_C[base + i], depth + 1, d1, moveFace(m), moveAxis(m));
      p1path.pop();
      if (nodes > nodeCap) return;
      if (bestLen <= 12) return;
    }
  }
  const startNodes = nodes;
  nodeCap = startNodes + budget;
  for (let d1 = h1; d1 <= 12; d1++) {
    if (best !== null && d1 >= bestLen) break;
    dfs1(twist0, flip0, slice0, 0, d1, -1, -1);
    if (bestLen <= 12) break;
    if (nodes > nodeCap) {
      if (best === null) { nodeCap = nodes + budget * 4; dfs1(twist0, flip0, slice0, 0, d1, -1, -1); }
      else break;
    }
  }
  nodeCap = Infinity;
  return best;
}

// whole-cube rotations: solve rotated copies, map solution faces back.
// All 24 rotation matrices (det +1); the 3 axis choices come first.
function allRotations() {
  const mats = [];
  const axes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const a of axes) for (const b of axes) {
    if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] !== 0) continue;
    const c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    mats.push([a, b, c]); // rows: image of x,y,z axes... applied as v' = [a.v, b.v, c.v] with det +1
  }
  // order: identity, U/D-axis->x, U/D-axis->z first
  const key = m => m.flat().join(',');
  const first = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 0], [0, 0, 1]], [[1, 0, 0], [0, 0, 1], [0, -1, 0]]];
  const seen = new Set(first.map(key));
  return first.concat(mats.filter(m => !seen.has(key(m))));
}
const ROT_MATS = allRotations();
function matApply(m, v) { return [m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2], m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2], m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2]]; }
function matTranspose(m) { return [[m[0][0], m[1][0], m[2][0]], [m[0][1], m[1][1], m[2][1]], [m[0][2], m[1][2], m[2][2]]]; }
function rotationPermMat(m) {
  const perm = new Int32Array(54);
  for (let i = 0; i < 54; i++) {
    perm[flIndex.get(matApply(m, FL_C[i]).join(',') + '|' + matApply(m, FL_N[i]).join(','))] = i;
  }
  return perm;
}
function variantFacelets(f, mat) {
  // rotate the cube, then relabel colors by the same rotation so centers are
  // standard again: a conjugation, whose solutions map back face by face.
  const rot = applyPerm(f, rotationPermMat(mat));
  const relabel = NORMALS.map(n => { const n2 = matApply(mat, n); return NORMALS.findIndex(x => x[0] === n2[0] && x[1] === n2[1] && x[2] === n2[2]); });
  return rot.map(c => relabel[c]);
}
function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    if (out.length && moveFace(out[out.length - 1]) === moveFace(m)) {
      const p = ((out[out.length - 1] % 3) + 1 + (m % 3) + 1) % 4;
      out.pop();
      if (p !== 0) out.push(moveFace(m) * 3 + (p - 1));
    } else out.push(m);
  }
  return out;
}
function solveCubie(cubie) {
  if (isSolvedCubie(cubie)) return [];
  const facelets = cubieToFacelets(cubie);
  let best = null;
  const TOTAL_BUDGET = 3000000; // nodes across all variants of this cube (practice set: 29s wall, avg 19.2 moves; 4.5M gave 44s/19.1 — 3M keeps a safe margin under the 60s set wall)
  const cubeStart = nodes;
  const variants = [];
  variants.push([0, false], [0, true]);
  for (let i = 1; i < ROT_MATS.length; i++) variants.push([i, false]);
  for (let i = 1; i < ROT_MATS.length; i++) variants.push([i, true]);
  for (const [ri, inv] of variants) {
    if (nodes - cubeStart > TOTAL_BUDGET) break;
    if (best !== null && best.length <= 12) break;
    const mat = ROT_MATS[ri];
    const f = ri === 0 ? facelets : variantFacelets(facelets, mat);
    let c = faceletsToCubie(f);
    if (inv) c = inverseCubie(c);
    const perVariant = ri === 0 ? 2000000 : 500000;
    const sol = solveVariant(c, Math.min(perVariant, TOTAL_BUDGET - (nodes - cubeStart)));
    if (!sol) continue;
    let moves = sol;
    if (inv) moves = moves.slice().reverse().map(m => { const fc = moveFace(m), p = m % 3; return fc * 3 + (p === 1 ? 1 : 2 - p); });
    if (ri !== 0) {
      const invMat = matTranspose(mat);
      moves = moves.map(m => {
        const n2 = matApply(invMat, NORMALS[moveFace(m)]);
        const f2 = NORMALS.findIndex(n => n[0] === n2[0] && n[1] === n2[1] && n[2] === n2[2]);
        return f2 * 3 + (m % 3);
      });
    }
    moves = mergeMoves(moves);
    if (best === null || moves.length < best.length) best = moves;
  }
  return best;
}
function cubieToFacelets(s) {
  const f = new Array(54);
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_COL[s.cp[i]];
    // orientation: U/D color sticker sits at position co[i] in the facelet list
    const udIdx = cols[0] === 0 || cols[0] === 3 ? 0 : (cols[1] === 0 || cols[1] === 3 ? 1 : 2);
    for (let j = 0; j < 3; j++) f[CORNER_FL[i][(s.co[i] + j) % 3]] = cols[(udIdx + j) % 3];
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_COL[s.ep[i]];
    f[EDGE_FL[i][s.eo[i]]] = cols[0];
    f[EDGE_FL[i][1 - s.eo[i]]] = cols[1];
  }
  for (let fc = 0; fc < 6; fc++) f[fc * 9 + 4] = fc;
  return f;
}
function moveName(m) { const p = m % 3; return FACES[moveFace(m)] + (p === 0 ? '' : p === 1 ? '2' : "'"); }
function solveFaceletString(str) {
  const letters = str.replace(/[^URFDLB]/g, '');
  if (letters.length !== 54) return null;
  const f = [...letters].map(ch => FACES.indexOf(ch));
  const cubie = faceletsToCubie(f);
  if (!cubie) return null;
  // sanity: centers define color scheme; facelets already in Kociemba order with
  // centers U,R,F,D,L,B by construction of the input format.
  const sol = solveCubie(cubie);
  if (!sol) return null;
  // verify
  let check = f.slice();
  for (const m of sol) check = applyPerm(check, faceletPerm(moveFace(m), (m % 3) + 1));
  for (let i = 0; i < 54; i++) if (check[i] !== SOLVED_F[i]) return null;
  return sol.map(moveName).join(' ');
}

// ---------- I/O ----------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let answer = '';
  try {
    const dir = join(I, id);
    let text = null;
    try { text = readFileSync(join(dir, 'cube.txt'), 'utf8'); } catch {
      for (const name of readdirSync(dir).sort()) {
        const p = join(dir, name);
        if (statSync(p).isFile()) { text = readFileSync(p, 'utf8'); break; }
      }
    }
    if (text !== null) answer = solveFaceletString(text) ?? '';
  } catch { answer = ''; }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), answer + '\n');
}
