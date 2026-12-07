# Build log — Rubik's Cube solver

Bounty: `rubiks-cube-solver-01-run-20261206` ($150 USDC, 50 places), entries close
2026-12-08T00:00:00Z. Built 2026-12-06.

## Contract (verified from the bounty page + requirements API)

- program/v1: Node 22 runs `node /bot/main.ts`; JS/TS source only, nothing installed.
- Each instance: `cube.txt` holds a 54-letter facelet string, Kociemba order
  (faces U, R, F, D, L, B). Answer: a move string solving it, half-turn metric
  (U, U2, U' each count 1).
- Scrambles: random face-turn scrambles of 16–18 moves, no cancelling neighbours;
  scored against par = scramble length − 2. Exact points-per-move formula is in the
  kit's sealed checker (not fetched).
- Set of 10 instances, one 60 s wall for the whole run; 1 CPU, 512 MB; two
  executions must write identical bytes. Repository ≤ 1 MiB.
- Reward needs a score strictly above the house baseline `two-phase 1.0.0`.
- Transcripts: `bundle`/`transcripts` not required (all transcript checks
  `applies: false`). No transcripts bundle needed.
- `repo_about` check applies: GitHub About Website = bounty URL, topic `makefun`.
  `repo_readme` check does not apply (`readme_template: null`), badges included anyway.
- Quota: 10 submissions/UTC day, 20 total; most recent before deadline counts.
- I/O paths follow the program/v1 pattern (`/input/<id>/cube.txt` →
  `/output/<id>/solution.txt`, env `MAKEFUN_INPUT_DIR`/`MAKEFUN_OUTPUT_DIR`);
  exact output filename/format and the kit's net orientation in
  `generator/subject/cube.mjs` were NOT verified against the kit — verify with
  kit `grade-local` before submitting.

## Method

Kociemba two-phase in one `main.ts` (built-in modules only):

- Facelet permutations for the 18 moves are derived from 3D geometry
  (cubie coordinates + sticker normals), then cubie moves, coordinates
  (twist, flip, slice, corner perm, UD-edge perm, slice-edge perm), move tables
  and BFS pruning tables (twist×slice, flip×slice, corner×slice-perm,
  UD-edge×slice-perm) are all built at run time (~1 s).
- Phase 1 IDA* to the G1 subgroup; phase 2 IDA* inside G1; improvement loop
  over phase-1 depths with a G1-state cache, heuristic move ordering and
  incremental cubie tracking.
- Variants: identity, inverse cube, and all 24 whole-cube reorientations
  (rotate + colour relabel conjugation, solutions mapped back and merged).
- Determinism: search budgets are node counts, never the clock; no randomness.

## Validation (local, independent test harness)

Harness (`hidden_files/rubik-dev/test.mjs`) generates scrambles with its own
geometry implementation, runs `main.ts` through the I/O directories, applies
each returned move string and checks the solved state.

- Edge cases: solved cube → empty answer; single R scramble → `R'`.
- Determinism: two full runs byte-identical (`diff -r` clean).
- Bounty mode (16–18-move scrambles), 100 cases: **100/100 solved**, moves
  avg 18.08, min 10, median 19, max 21; vs par (scramble−2): 9 under, 3 at, 88 over.
  Wall 592.6 s for 100 cubes on this shared-CPU VM (5.93 s/cube incl. ~1 s table init).
- Final budget (4.5M nodes/cube): 10 bounty cubes in 44.7 s local (avg 18.10 moves,
  max 20); 10 deep random scrambles (40–80 moves): 10/10 solved, avg 19.50 moves,
  44.8 s. Sandbox runs on a dedicated CPU; local times are the pessimistic bound.
- Kit `grade-local` / `check`: not run (kit not downloaded in this session);
  run before submitting to verify I/O format and net orientation.
