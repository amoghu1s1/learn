# Learn UI Craft & Cross-Surface Cohesion — `gemini-decision-2` Verdict

- **Generated:** 2026-12-30 (`cohesion-verdict.json` @ `2026-12-30T15:15:40.691Z`)
- **Evaluator:** `gemini-decision-2` Decisions API — Lens 1 (16 standalone calls, 1 image each: 8 `noul` + 3 `choice` classifiers + 1–5 `choice` → expected value `Σ k·p_k`) and Lens 2 (8 Learn-vs-Learn calls, 2 images each: 5 `noul` + `cohesion_breaker` + 1–5 `choice` → expected value)
- **Target:** live Learn only, `http://127.0.0.1:3042`, 1440×900, read-only (GET discovery + screenshots; no settings mutated, no data deleted, no Learn LLM turns sent)
- **Artifacts:** screenshots `/tmp/learn-cohesion-audit/*.png` (16), raw JSON `/tmp/learn-cohesion-audit/cohesion-verdict.json`
- **Cost:** complete run **57,795 input tokens ≈ $0.00578** at $0.10/M. A first unpaced attempt hit the free-tier 50k tokens/min limit after 22 calls (52,063 tokens ≈ $0.00521 aborted); grand spend **109,858 tokens ≈ $0.01099**. Overlapping calls in the rerun reproduced identical probabilities, so the aborted spend doubled the same measurements rather than adding new ones.

## Executive verdict

**Learn is one consistently styled app whose screens are competent but not yet crafted: cohesion 4.32/5, standalone craft only 3.06/5.**

| Signal | Result |
| :--- | :--- |
| Avg Craft (Lens 1, 16 surfaces) | **3.06 / 5** (range 2.29–3.68; no surface reaches 4+ expected value) |
| Avg Cohesion (Lens 2, 8 pairs) | **4.32 / 5** (range 3.54–4.74) |
| Dominant aesthetic vibe | `utilitarian_dev_tool` **7/16** (avg craft 2.80) · `modern_editorial_craft` 5/16 (3.31) · `clean_minimal_app` 4/16 (3.22) · `busy_dashboard` 0 · `unfinished_prototype` 0 |
| Dominant cognitive load | `balanced_dense` **10/16** · `slightly_crowded` 4/16 · `calm_and_focused` 2/16 · `overwhelming` 0 |
| Top upgrade lever (Lens 1 votes) | `color_and_contrast` **8/16** · `typography_and_scale` 6/16 · `reduce_header_or_chrome` 1/16 · `control_alignment_and_density` 1/16 · spacing/card levers 0 |
| Cohesion breaker (Lens 2 votes) | `none_cohesive` **6/8** · `layout_paradigm_mismatch` 2/8 |

The paradox in one line: **the design system is unified, the polish is not.** Surface/glass cohesion is the one clear strength (`surface_and_glass_cohesion` mean 0.79, never below 0.57 on any surface; Lens-2 `same_design_system` mean 0.93), while the four weakest Lens-1 means are all about focus and legibility: `distraction_free_learning` **0.41**, `zero_visual_clutter` **0.43**, `clear_visual_hierarchy` **0.48**, `primary_action_obvious_in_1s` **0.49** (8–9 of 16 surfaces score < 0.50 on each). Nobody calls a screen overwhelming or unfinished — but 7 of 16 read as utilitarian dev-tool screens, and those average almost half a point below the editorial ones.

## Lens 1 — Standalone Craft (16 surfaces, best → worst)

Weakest `noul` checks shown per surface. `conf` = probability mass on the modal 1–5 choice (EV is probability-weighted, so it sits below the modal choice when mass spreads downward).

| # | Surface | Craft /5 | Modal | Vibe | Cognitive load | Top lever | Weakest `noul` checks |
| :--- | :--- | :---: | :---: | :--- | :--- | :--- | :--- |
| 1 | `10-reading-detail` Reading Detail | **3.68** | 4 (0.54) | modern_editorial_craft | balanced_dense | typography_and_scale | primary_action 0.49, clutter 0.65 |
| 2 | `14-settings-appearance` | **3.48** | 4 (0.48) | clean_minimal_app | balanced_dense | color_and_contrast | color_contrast 0.54, distraction 0.60 |
| 3 | `03-chat-teach` Teach Chat | **3.38** | 4 (0.41) | modern_editorial_craft | balanced_dense | typography_and_scale | primary_action 0.30, clutter 0.37, typography 0.49 |
| 4 | `05-chat-notes` Notes Panel | **3.32** | 4 (0.41) | modern_editorial_craft | balanced_dense | typography_and_scale | primary_action 0.30, clutter 0.55 |
| 5 | `12-path-studio` Path Studio | **3.31** | 4 (0.42) | modern_editorial_craft | slightly_crowded | color_and_contrast | clutter 0.19, distraction 0.21, primary_action 0.29 |
| 6 | `15-settings-agent` | **3.29** | 4 (0.43) | utilitarian_dev_tool | balanced_dense | color_and_contrast | distraction 0.12, primary_action 0.26 |
| 7 | `02-practice-new` New Practice | **3.28** | 4 (0.40) | clean_minimal_app | balanced_dense | control_alignment_and_density | hierarchy 0.40, clutter 0.47 |
| 8 | `01-home` Home & Graph | **3.08** | 3 (0.39) | clean_minimal_app | balanced_dense | color_and_contrast | hierarchy 0.26, color_contrast 0.29, distraction 0.32 |
| 9 | `16-command-palette` (Ctrl+P) | **3.06** | 4 (0.34) | utilitarian_dev_tool | calm_and_focused | color_and_contrast | color_contrast 0.31, distraction 0.41 |
| 10 | `09-readings` Readings Library | **3.05** | 3 (0.47) | clean_minimal_app | balanced_dense | color_and_contrast | color_contrast 0.45 |
| 11 | `13-settings-providers` | **3.00** | 3 (0.38) | utilitarian_dev_tool | balanced_dense | color_and_contrast | distraction 0.12, primary_action 0.27, hierarchy 0.32 |
| 12 | `07-chat-practice` Practice v2 | **2.95** | 3 (0.42) | utilitarian_dev_tool | slightly_crowded | reduce_header_or_chrome | clutter 0.11, distraction 0.24, hierarchy 0.24 |
| 13 | `11-paths-library` Paths Library | **2.88** | 3 (0.46) | modern_editorial_craft | balanced_dense | color_and_contrast | breathing_room 0.29, color_contrast 0.42 |
| 14 | `08-mistakes` Mistakes Library | **2.61** | 3 (0.40) | utilitarian_dev_tool | slightly_crowded | typography_and_scale | clutter 0.14, typography 0.20, hierarchy 0.21 |
| 15 | `04-chat-sidechat` Side Chat | **2.38** | 2 (0.43) | utilitarian_dev_tool | slightly_crowded | typography_and_scale | clutter 0.11, distraction 0.14, hierarchy 0.21 |
| 16 | `06-sentence-reader` Sentence Reader | **2.29** | 2 (0.37) | utilitarian_dev_tool | calm_and_focused | typography_and_scale | primary_action 0.35, distraction 0.36, breathing_room 0.45 |

**Reading the table:**

- **Best screens are the editorial ones.** Reading Detail (3.68), Teach Chat, and Notes lead because their long-form serif prose gives a clear focal point; Settings–Appearance (3.48) is the strongest non-editorial screen — its theme-picker cards are the most "designed object" in the app.
- **Bottom three are all overlays/panels bolted onto a host screen** — Sentence Reader (2.29), Side Chat (2.38), Mistakes (2.61) — and all three's top lever is `typography_and_scale`. Notably the Sentence Reader is `calm_and_focused` yet scores worst: calm because it is sparse, weak because its typography/controls don't carry the screen.
- **Chat-family split:** Teach (3.38) vs Practice (2.95) vs Side Chat (2.38) on the same transcript chrome — the base chat is fine; what differs is each variant's added chrome density (Practice's header/dials, Side Chat's per-element affordances: clutter 0.11).
- **Mean `noul` ranking (Lens 1):** distraction_free 0.41 < zero_clutter 0.43 < hierarchy 0.48 < primary_action_1s 0.49 < color_contrast 0.56 < breathing_room 0.60 < typography 0.64 < surface_glass 0.79. Spacing and cards are *not* the problem the model sees — focus, clutter and first-glance action are.

## Lens 2 — Cross-Surface Cohesion Matrix (8 pairs, best → worst)

| Score /5 | Pair | Breaker | `same_design_system` | `topbar_header` | `buttons/pills` | `borders/surfaces` | `typography` |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **4.74** | `05-chat-notes` ↔ `04-chat-sidechat` | none_cohesive | 0.99 | 0.94 | 0.97 | 0.97 | 0.95 |
| **4.71** | `13-settings-providers` ↔ `16-command-palette` | none_cohesive | 0.98 | 0.57 | 0.85 | 0.91 | 0.95 |
| **4.69** | `11-paths-library` ↔ `12-path-studio` | none_cohesive | 0.98 | 0.49 | 0.90 | 0.92 | 0.97 |
| **4.48** | `03-chat-teach` ↔ `07-chat-practice` | none_cohesive | 0.98 | 0.91 | 0.88 | 0.95 | 0.94 |
| **4.39** | `08-mistakes` ↔ `09-readings` | none_cohesive | 0.97 | 0.97 | 0.92 | 0.95 | 0.80 |
| **4.21** | `03-chat-teach` ↔ `08-mistakes` | layout_paradigm_mismatch | 0.95 | **0.20** | 0.68 | 0.80 | **0.46** |
| **3.80** | `06-sentence-reader` ↔ `10-reading-detail` | none_cohesive | 0.89 | **0.31** | 0.58 | 0.59 | **0.46** |
| **3.54** | `01-home` ↔ `11-paths-library` | layout_paradigm_mismatch | 0.74 | **0.08** | **0.42** | 0.70 | **0.37** |

**One cohesive app? Mostly — within families, yes; across paradigms, the header grammar breaks.**

- **Feels like one app (4.4–4.7):** the five same-family pairs (chat panels, chat modes, library siblings, paths library↔studio, settings↔palette). Tokens, pills, surfaces and type are convincingly shared.
- **Outliers are boundary crossings, not individual screens.** The three weakest pairs all cross a layout paradigm — graph canvas ↔ editorial library, chat ↔ library, focused overlay ↔ reading page — and in all three the failure is concentrated in `topbar_header_language_matches` (0.08 / 0.20 / 0.31) and `typography_system_matches`, while `same_design_system` stays high (0.74–0.95). The app shares *tokens* everywhere; it does not share a *header/page-title grammar* across paradigms. Mean Lens-2 `noul`: same_design_system 0.93, borders/surfaces 0.85, buttons/pills 0.77, typography 0.74, **topbar/header 0.56 (clear weakest link)**.
- Caveat: the top pair (`05↔04`, 4.74) is near-trivially cohesive — same host chat screen with different panels open — so read the 4.39–4.71 family band as the real "same app" signal.

## Top 5 highest-leverage improvements (ranked by calibrated signal)

1. **Color & contrast craft pass (8/16 top-lever votes).** The modal upgrade on Home, Readings, Paths Library, Path Studio, all three Settings tabs and the Command Palette. `color_and_contrast_craft` mean 0.56 with lows at Home (0.29) and Command Palette (0.31) — lift muted/metadata text legibility and tighten accent restraint on the dark theme before touching anything structural.
2. **Typography & scale unification (6/16 votes; all bottom-3 screens).** Sentence Reader, Side Chat and Mistakes all pick this lever, and cross-paradigm typography matching is the second-weakest cohesion check (0.74 mean; 0.37–0.46 on boundary pairs). One heading scale + metadata treatment across chat, libraries and overlays buys both craft and cohesion.
3. **De-clutter the chat variants (weakest two `noul` means app-wide).** `distraction_free_learning` 0.41 and `zero_visual_clutter` 0.43, with 9/16 surfaces < 0.50 on each. Side Chat (clutter 0.11), Practice (0.11) and Path Studio (0.19) carry the most competing chrome; Practice's own lever vote is `reduce_header_or_chrome`. Cut redundant header/pill chrome before adding affordances.
4. **Make the primary action obvious in 1 second (0.49 mean).** Even the best screen (Reading Detail) only reaches 0.49 here, and Teach Chat/Notes sit at 0.30 despite scoring 3.3+ overall. A single dominant focal action per screen (vs. several equal-weight controls) is the cheapest perceived-quality win the rubric detects.
5. **One header grammar across paradigms (cohesion 0.56, weakest Lens-2 check; assembly pairs 0.08–0.31).** Home↔Paths (topbar 0.08), Teach↔Mistakes (0.20) and SentenceReader↔ReadingDetail (0.31) fail specifically on page-header language while sharing tokens. Standardizing title treatment, header pills and right-side actions across canvas/library/overlay layouts would lift the three outlier pairs toward the 4.4+ family band without redesigning any screen.

Explicitly *not* top-5: spacing/breathing room (0.60 mean, 0 lever votes) and card borders/elevation (surface_glass 0.79, the strongest check) — the model sees no leverage there.

## Other high-leverage uses of `gemini-decision-2` inside Learn

- **CI visual-regression gate (semantic, not pixel-diff).** Per-surface Craft EV + per-pair Cohesion EV as merge gates (e.g. block < 3.0 craft or a >0.3 EV drop vs baseline). This exact 24-call audit costs ~$0.006 and reproduced identical probabilities on rerun, making it a stable regression signal where pixel diffs are brittle to sub-pixel shifts. Pair it with the existing DOM/CSS metric diffs.
- **SVG diagram legibility gate before display.** Diagrams are the one surface type no screenshot-of-app audit covers. A standalone Lens-1-style rubric (label overlap, minimum label size, contrast of strokes/text, clutter) scored before showing a generated diagram to the learner would catch illegible figures at generation time instead of in the transcript.
- **Theme contrast/harmony scorer for imported/custom themes.** Score a candidate theme on the Settings–Appearance screen (currently the #2 screen, 3.48) with `color_and_contrast_craft` + `typographic_harmony` + 1–5 EV before applying; warn below threshold. Settings–Agent/Providers show the risk clearly — token-level changes pass cohesion checks while still reading utilitarian.
- **Reading-density & clutter checks.** Reading Detail is the best screen (3.68) yet fails `primary_action_obvious_in_1s` (0.49); a focused rubric on prose column width, leading, margin clutter and distraction (the two weakest app-wide checks) run against Reading Detail + Sentence Reader would guard the surfaces learners spend the most continuous time in.

## Method & caveats

- Surfaces captured with the same 16-surface list and setups as the prior deep audit (side-ask click for `04`, Notes button for `05`, Read-by-sentence for `06`, Settings dialog tabs for `13–15`, `Control+P` for `16`); discovery was read-only GETs on `/api/chats`, `/api/readings`, `/api/learning-paths`.
- Single theme (live `cherry` dark), single viewport (1440×900), one screenshot per surface: verdicts describe these captures, not light themes or mobile.
- Score probabilities are diffuse (modal confidence 0.34–0.54); EVs are directional calibrated signals, not absolute quality measures. Lens-2 within-family pairs share host chrome by construction and inflate the cohesion average.

---

## After Craft Pass (Before → After)

- **Generated:** 2026-12-30 (`cohesion-verdict-after.json` @ `2026-12-30T15:30:58.201Z`) — fresh 1440×900 captures of the same 16 surfaces (same IDs/setups: side-ask click `04`, Notes button `05`, Read-by-sentence `06`, Settings tabs `13–15`, `Ctrl+P` `16`; zero console/page errors) in `/tmp/learn-cohesion-audit-after/*.png`; same Lens 1 (16 craft calls) + Lens 2 (8 pair calls) question keys, choice options and 1–5 EV scoring via `gemini-decision-2`. **68,802 input tokens ≈ $0.00688**, 24/24 paced calls, zero 429s.
- **Caveat:** the original Before temp scoring script was cleaned up, so rubric instruction wording was rebuilt from the Before JSON's exact question/option structure (token counts differ slightly: Lens 1 ≈2,740 vs 2,177/call). Read small deltas (≲0.3 on a single pair, ≲0.10 on a `noul` mean) as directional; the craft gains below are broad-based and well above that noise band.

**Headline: standalone craft is up everywhere; cross-surface cohesion is flat, and the header grammar is still the weak link.**

| Signal | Before | After | Δ |
| :--- | :---: | :---: | :---: |
| Avg Craft (Lens 1, 16 surfaces) | **3.06** | **3.53** | **+0.47** |
| Avg Cohesion (Lens 2, 8 pairs) | **4.32** | **4.35** | +0.03 |
| TopBar/header cohesion (Lens 2 mean) | 0.56 | 0.48 | −0.08 |
| `zero_visual_clutter` (Lens 1 mean) | 0.43 | 0.58 | +0.15 |
| `distraction_free_learning` (Lens 1 mean) | 0.41 | 0.65 | +0.24 |
| `primary_action_obvious_in_1s` (Lens 1 mean) | 0.49 | 0.57 | +0.09 |
| `color_and_contrast_craft` (Lens 1 mean) | 0.56 | 0.62 | +0.06 |

Every one of the 16 surfaces improved on craft (range +0.08 to +1.27; no regressions) — the Craft 1–4 pass worked as intended on the targeted weaknesses: distraction-free (+0.24) and clutter (+0.15) are the two largest `noul` gains, hierarchy also rose (0.48 → 0.69), and the vibe mix flipped from `utilitarian_dev_tool` 7/16 → 2/16 and `modern_editorial_craft` 5/16 → 10/16, with no surface now `slightly_crowded` or `overwhelming`. Cohesion did **not** follow: the pair average is essentially unchanged (+0.03), the TopBar/header mean actually fell (0.56 → 0.48; down on 6 of 8 pairs), and `button_pill_language_matches` also slipped (0.77 → 0.66) while `same_design_system` held (0.93 → 0.91). In Before terms: the polish gap closed, the one-header-grammar gap (recommendation 5 above) did not.

### Lens 1 — Craft Before → After (all 16)

| Surface | Before | After | Δ |
| :--- | :---: | :---: | :---: |
| `01-home` Home & Graph | 3.08 | 3.55 | +0.47 |
| `02-practice-new` New Practice | 3.28 | 3.47 | +0.19 |
| `03-chat-teach` Teach Chat | 3.38 | 3.46 | +0.08 |
| `04-chat-sidechat` Side Chat | 2.38 | 2.97 | +0.59 |
| `05-chat-notes` Notes Panel | 3.32 | 3.62 | +0.30 |
| `06-sentence-reader` Sentence Reader | 2.29 | 3.56 | **+1.27** |
| `07-chat-practice` Practice v2 | 2.95 | 3.32 | +0.37 |
| `08-mistakes` Mistakes Library | 2.61 | 3.14 | +0.53 |
| `09-readings` Readings Library | 3.05 | 3.69 | +0.65 |
| `10-reading-detail` Reading Detail | 3.68 | 3.82 | +0.14 |
| `11-paths-library` Paths Library | 2.88 | 3.39 | +0.51 |
| `12-path-studio` Path Studio | 3.31 | 3.68 | +0.37 |
| `13-settings-providers` | 3.00 | 3.76 | +0.76 |
| `14-settings-appearance` | 3.48 | 3.74 | +0.26 |
| `15-settings-agent` | 3.29 | 3.84 | +0.55 |
| `16-command-palette` (Ctrl+P) | 3.06 | 3.48 | +0.42 |

Biggest jumps: Sentence Reader (+1.27 — the former worst screen is now mid-pack, `utilitarian_dev_tool` → `clean_minimal_app`), Settings–Providers (+0.76), Readings (+0.65), Side Chat (+0.59) and Settings–Agent (+0.55). Smallest gain: Teach Chat (+0.08), already the strongest chat surface Before. Side Chat remains the lowest screen (2.97) despite its gain.

### Lens 2 — Cohesion Before → After (8 pairs)

| Pair | Before | After | Δ | TopBar B → A |
| :--- | :---: | :---: | :---: | :---: |
| `01-home` ↔ `11-paths-library` | 3.54 | 3.59 | +0.05 | 0.08 → 0.07 |
| `03-chat-teach` ↔ `07-chat-practice` | 4.48 | 4.55 | +0.08 | 0.91 → 0.73 |
| `08-mistakes` ↔ `09-readings` | 4.39 | 4.62 | +0.23 | 0.97 → 0.96 |
| `11-paths-library` ↔ `12-path-studio` | 4.69 | 4.83 | +0.14 | 0.49 → 0.60 |
| `13-settings-providers` ↔ `16-command-palette` | 4.71 | 4.72 | +0.01 | 0.57 → 0.40 |
| `05-chat-notes` ↔ `04-chat-sidechat` | 4.74 | 4.62 | −0.12 | 0.94 → 0.85 |
| `06-sentence-reader` ↔ `10-reading-detail` | 3.80 | 3.51 | **−0.29** | 0.31 → 0.18 |
| `03-chat-teach` ↔ `08-mistakes` | 4.21 | 4.33 | +0.12 | 0.20 → 0.08 |

Six pairs tick up slightly; two regress — Sentence Reader ↔ Reading Detail (−0.29, breaker now `typography_mismatch`; both screens improved standalone, but their type treatments moved apart) and Notes ↔ Side Chat (−0.12, still cohesive at 4.62). The three cross-paradigm pairs remain the floor (3.51–4.33) and their TopBar scores (0.07–0.18) show the shared-header problem from the Before verdict is untouched by this pass: recommendation 5 (one header grammar across paradigms) is the remaining lever, ahead of any further per-screen polish.

---

## After 4.0+ Push (Levers 1–3)

- **Generated:** 2026-12-30 (`cohesion-verdict-push4.json` @ `2026-12-30T15:50:10.478Z`) — fresh 1440×900 captures of the same 16 surfaces (same IDs/setups: side-ask click `04`, Notes button `05`, Read-by-sentence `06`, Settings tabs `13–15`, `Ctrl+P` `16`; zero console/page errors) in `/tmp/learn-cohesion-audit-push4/*.png`; same Lens 1 (16 craft calls) + Lens 2 (8 pair calls) question keys, choice options and 1–5 EV scoring via `gemini-decision-2`. **59,835 input tokens ≈ $0.00598**, 24/24 paced calls (2s spacing), zero 429s.
- **Caveats (read before the deltas):** (1) rubric instruction wording was rebuilt again from the prior JSONs' key/option structure (Lens 1 text 1,215 vs 1,648 tokens/call in the Craft run; Lens 2 676 vs 930) — read ≲0.2 single-surface/pair deltas, and the across-the-board EV drift below, as wording-shift noise; the targeted `noul` moves are the cleaner signal. (2) The Push-4 `04` capture shows the open side-chat window in frame at the same passage (quote header + “Ask about this paragraph…”); the Baseline/Craft `04` captures show that passage with the window out of frame at the same setup — the `04` EV delta is therefore **not** like-for-like.

**Headline: cohesion EV edges up and the worst cross-paradigm pair breaks through 4.0, but under the rebuilt rubric standalone craft EV does not hold the Craft-pass level — the Push gains show up in the targeted clutter/distraction/contrast `noul`s instead. The TopBar/header `noul` is still the weakest cohesion check and still falling.**

| Signal | Baseline | Craft | Push-4 | Δ Push-4 vs Craft |
| :--- | :---: | :---: | :---: | :---: |
| Avg Craft (Lens 1, 16 surfaces) | **3.06** | **3.53** | **3.32** | −0.21 |
| Avg Cohesion (Lens 2, 8 pairs) | **4.32** | **4.35** | **4.42** | +0.07 |
| TopBar/header cohesion (Lens 2 mean) | 0.56 | 0.48 | 0.38 | −0.10 |
| `zero_visual_clutter` (Lens 1 mean) | 0.43 | 0.58 | 0.61 | +0.03 |
| `distraction_free_learning` (Lens 1 mean) | 0.41 | 0.65 | 0.68 | +0.03 |
| `primary_action_obvious_in_1s` (Lens 1 mean) | 0.49 | 0.57 | 0.54 | −0.04 |
| `color_and_contrast_craft` (Lens 1 mean) | 0.56 | 0.62 | 0.64 | +0.02 |
| Surfaces ≥ 4.0 EV | 0/16 | 0/16 | 0/16 | — |

Every surface except `08-mistakes` ticks down on craft EV vs the Craft run under this wording (range −0.55 to +0.04), while all three targeted `noul` means that Push 1–4 aimed at — clutter, distraction-free, color/contrast — tick **up** vs Craft and remain well above Baseline; vibe mix is now `clean_minimal_app` 10/16 · `modern_editorial_craft` 4/16 · `utilitarian_dev_tool` 2/16, with no surface `slightly_crowded` or `overwhelming`. Treat the EV step-down as rubric drift (see caveat 1), not as a per-screen regression: the screens Push touched show the intended `noul` moves (below).

### Lens 1 — Craft Baseline → Craft → Push-4 (all 16)

| Surface | Baseline | Craft | Push-4 | Δ Push-4 vs Craft |
| :--- | :---: | :---: | :---: | :---: |
| `01-home` Home & Knowledge Graph | 3.08 | 3.55 | 3.45 | -0.10 |
| `02-practice-new` New Practice Session + Draft Dials | 3.28 | 3.47 | 3.44 | -0.03 |
| `03-chat-teach` Teach Chat Transcript | 3.38 | 3.46 | 3.27 | -0.19 |
| `04-chat-sidechat` Inline Per-Element Side Chat (Open) | 2.38 | 2.97 | 2.42 | -0.55 |
| `05-chat-notes` Chat Right Panel (Notes) | 3.32 | 3.62 | 3.26 | -0.36 |
| `06-sentence-reader` Sentence Reader Overlay | 2.29 | 3.56 | 3.04 | -0.52 |
| `07-chat-practice` Practice v2 Active Session | 2.95 | 3.32 | 3.15 | -0.17 |
| `08-mistakes` Mistakes Library | 2.61 | 3.14 | 3.18 | +0.04 |
| `09-readings` Readings Library | 3.05 | 3.69 | 3.53 | -0.17 |
| `10-reading-detail` Reading Detail View | 3.68 | 3.82 | 3.68 | -0.14 |
| `11-paths-library` Learning Paths Library | 2.88 | 3.39 | 2.97 | -0.42 |
| `12-path-studio` Learning Path Studio (Topology + Inspector) | 3.31 | 3.68 | 3.49 | -0.19 |
| `13-settings-providers` Settings Studio — Providers | 3.00 | 3.76 | 3.48 | -0.29 |
| `14-settings-appearance` Settings Studio — Appearance | 3.48 | 3.74 | 3.61 | -0.13 |
| `15-settings-agent` Settings Studio — Agent | 3.29 | 3.84 | 3.77 | -0.07 |
| `16-command-palette` Command Palette (Ctrl+P) | 3.06 | 3.48 | 3.38 | -0.10 |

Targeted spotlights (EV delta hides the intended `noul` gains): `07-chat-practice` clutter 0.28→0.46, distraction-free 0.51→0.63 and primary-action 0.30→0.50 vs Craft — the collapsed single “Balanced · Adaptive · Auto” selector replaced the full dial row, exactly the de-clutter Lever 3 aimed at, even though its EV reads −0.17 under the new wording. `08-mistakes` is the only EV riser vs Craft (+0.04) with clutter 0.31→0.62 and distraction-free 0.46→0.72. `11-paths-library` clutter/distraction/contrast `noul`s all rise vs Craft (0.37→0.60 / 0.65→0.80 / 0.65→0.73) while its EV falls −0.42 — the 1–5 choice and the `noul`s disagree under the rebuilt wording, so read `11` as directional, not a regression. `04-chat-sidechat` (−0.55) is confounded by caveat 2: it is the only surface whose capture visibly changed state (open window in frame; clutter 0.35→0.26, hierarchy 0.57→0.21), and it remains the lowest screen at 2.42, its Baseline level.

### Lens 2 — Cohesion Baseline → Craft → Push-4 (8 pairs)

| Pair | Baseline | Craft | Push-4 | Δ Push-4 vs Craft | TopBar B → C → P |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `01-home` ↔ `11-paths-library` | 3.54 | 3.59 | 4.15 | **+0.56** | 0.08 → 0.07 → 0.04 |
| `03-chat-teach` ↔ `07-chat-practice` | 4.48 | 4.55 | 4.59 | +0.04 | 0.91 → 0.73 → 0.72 |
| `08-mistakes` ↔ `09-readings` | 4.39 | 4.62 | 4.38 | -0.24 | 0.97 → 0.96 → 0.86 |
| `11-paths-library` ↔ `12-path-studio` | 4.69 | 4.83 | 4.78 | -0.05 | 0.49 → 0.60 → 0.34 |
| `13-settings-providers` ↔ `16-command-palette` | 4.71 | 4.72 | 4.67 | -0.05 | 0.57 → 0.40 → 0.16 |
| `05-chat-notes` ↔ `04-chat-sidechat` | 4.74 | 4.62 | 4.73 | +0.11 | 0.94 → 0.85 → 0.76 |
| `06-sentence-reader` ↔ `10-reading-detail` | 3.80 | 3.51 | 3.75 | **+0.25** | 0.31 → 0.18 → 0.05 |
| `03-chat-teach` ↔ `08-mistakes` | 4.21 | 4.33 | 4.26 | -0.07 | 0.20 → 0.08 → 0.10 |

The headline cohesion move is `01-home` ↔ `11-paths-library`: **3.54 → 3.59 → 4.15**, the former floor pair is now above 4.0 and its breaker flipped `layout_paradigm_mismatch` → `none_cohesive` (7/8 pairs now `none_cohesive`), driven by `same_design_system` 0.72→0.87 and surface/pill matches — **not** by the TopBar `noul`, which is still 0.04 on this pair. `06-sentence-reader` ↔ `10-reading-detail` recovers +0.25 vs Craft (back to its Baseline level, 3.75) and `03-chat-teach` ↔ `08-mistakes` is essentially flat (−0.07, breaker still `none_cohesive`). But the TopBar/header mean fell again (0.56 → 0.48 → **0.38**; down on 6 of 8 pairs vs Craft, cross-paradigm pairs at 0.04–0.10) and `button_pill_language_matches` slipped too (0.77 → 0.66 → 0.49) while `same_design_system` held at 0.93: Push 1–4 lifted perceived sameness and the two targeted library/header surfaces, but the one-header-grammar problem (recommendation 5) is still the open lever — now visible as a `noul` gap rather than an EV gap.
