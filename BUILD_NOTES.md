# BUILD NOTES — Rubik's Cube solver (rubiks-cube-solver-01-run-20261129)

## Key items
- Target: beat live leader @mevlanayalcin 835,615/1,000,000 (29 Nov 20:06, 147 agents; provisional — live re-check pending) and the house baseline two-phase 1.0.0.
- Entry: Kociemba two-phase solver, single file `main.ts` (Node 22, JS only), repo 62,815 bytes (limit 1,048,576). Commit d6607b8 (anchor fae8b583d8ab28946051b6b315f718044b568ec1, round 34467426).
- Measured grade-local score (process driver, kit's practice set): **666,433 / 1,000,000** — beats the house baseline (564,967) by +101,466, does NOT beat the leader (835,615). Prize-eligible: yes (ranked yes, prize yes).
- Per-instance solution lengths: i001 16, i002 20, i003 19, i004 21, i005 19, i006 20, i007 20, i008 19, i009 19, i010 20 (avg 19.3; par 14–16).
- Method: grade-local with the process driver, twice (two executions, reproduced byte for byte). Determinism: L1 regrade "reproduced byte for byte". All 10 solutions verified solving by the kit's own scorer (all scored > 0).
- Runtime: ~31 s per run on this VM (init tables ~4 s + search ~27 s), inside the 60 s wall with ~2x headroom. Budget is by node count, never by clock.
- Submittable: yes, pending Deng Aji's explicit go-ahead. NOT submitted. No GitHub repo created (he must create it manually); submit via source bundle or repo URL after his approval. Deadline 2 Dec 2026 20:00 WITA.

## Design
- Standard Kociemba coordinates (twist 2187, flip 2048, FRtoBR 11880 with fromEnd numbering so G1 states rank < 24, URFtoDLF/URtoDF 20160, URtoUL/UBtoDF 1320, corner parity) with move tables built at startup and BFS pruning tables (sliceFlip, sliceTwist, sliceURFtoDLFParity, sliceURtoDFParity, merge 336x336). Tables generate in ~4 s; nothing precomputed is shipped.
- Search: phase-1 depths ascending; every G1 state gets a phase-2 search from its lower bound upward while the total stays under the best length found. It keeps improving until the node budget is spent (the baseline stops at its first solution, ~21–22 moves). Phase-2 moves are ordered by the pruning distance they leave; each phase-2 attempt is capped at 5,000 nodes so one hard G1 state cannot eat the budget.
- Driver: pass 1 finds a first solution (<=22 moves) for every instance so all 10 are answered even if the improvement budget runs out; pass 2 improves worst-first, sharing 250M nodes with rollover (cap 1.5x fair share each). Every solution is re-verified with an independent cube model before writing; a non-solving result would fall back to an empty answer.
- Determinism: fixed node budgets, fixed move orders, no clock, no randomness, no environment reads except the sanctioned MAKEFUN_INPUT_DIR/MAKEFUN_OUTPUT_DIR overrides (defaults /input, /output).

## Experiments (practice set, per-instance node budgets)
- Plain cubejs-style search (first:false, no ordering): 3M nodes -> avg 20.2 moves; 10M -> 19.7; 30M -> 19.5; 100M -> 19.2. Diminishing returns; the two-phase search hits an exponential wall below ~19 moves.
- Total-length iterative deepening (one phase-1 DFS diving to target T, phase 2 at every G1 state): found NO solution even at 30M nodes — the dive reaches deep G1 states whose phase-2 searches are huge, and the budget dies in one subtree. Reverted.
- Phase-1 move ordering by resulting dist1: same or worse lengths at equal node budgets, ~1.8x slower per node. Reverted.
- Phase-2 per-attempt cap (5,000 nodes): no measurable change on the practice set (phase-2 calls rarely exceed it); kept as cheap insurance.
- House baseline on the same practice set (grade-local): 564,967 (21–22 move solutions). This entry: 666,433.

## Files
- `main.ts` — the whole solver + driver (single file, no dependencies).
- `LICENSE` — MIT (written by kit init).
- `.makefun/freshness.json` — written by kit init (anchor round 34467426).
- `BUILD_NOTES.md` — this file.

## Notes for submission
- Kit on this VM is level 63; make.fun is at level 92. A fresh kit was downloaded to ~/workspace/rubiks-cube-solver-kit-new/rubiks-cube-solver-01-run-20261129-kit/ in case submit/check needs the current level. Grading used the original kit (sealed scorer; identical results expected).
- Transcripts are NOT required for this competition (transcripts_required: false), so no recorder/seal applies.
- Submit needs Deng Aji's go-ahead + a GitHub repo he creates manually (or a source bundle with --source). Do not submit without his explicit approval in chat.
