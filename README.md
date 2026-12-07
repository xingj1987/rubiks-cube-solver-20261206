# Rubik's Cube solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/xingj1987/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/xingj1987/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-20261206)

Entry for make.fun's “Build the best Rubik's Cube solver, 6 December 2026” bounty
(`rubiks-cube-solver-01-run-20261206`, $150 USDC).

`main.ts` (Node 22, built-in modules only) reads `/input/<id>/cube.txt` for the
set's 10 instances — each a 54-letter facelet string in Kociemba order
(U, R, F, D, L, B) — and writes `/output/<id>/solution.txt` holding a
space-separated move string in half-turn metric that solves it. Local runs can
point `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` at other directories.

Method: Kociemba's two-phase algorithm. Move tables and BFS pruning tables
(twist/slice, flip/slice, corner/slice-permutation, UD-edge/slice-permutation)
are derived at run time from the cube's 3D geometry; phase 1 IDA* reaches the
G1 subgroup, phase 2 IDA* finishes inside it, and an improvement loop over
phase-1 depths, the inverse cube and all 24 whole-cube reorientations keeps the
shortest solution found. Search is budgeted by node counts, never the clock, so
repeat runs produce identical bytes.
