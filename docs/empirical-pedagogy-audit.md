# Empirical Pedagogy Audit — All Real Learner/Teacher Turns (`gemini-decision-2`)

- **Generated:** 2026-12-31T09:01:50Z · run window ≈8.1 min, paced ≤~30k est. tokens/min rolling with 429/5xx retry+backoff armed — **220/220 calls succeeded, 0 calls lost, 0 retries triggered** (no 429/5xx appears anywhere in the run log).
- **Evaluator:** `gemini-decision-2` Decisions API (`POST /v1beta/decisions`, text-only), 1 call per pair: 8 `noul` axes + `failure_mode` choice (`none|lecture_drift|premature_advance|missed_bug|weak_question|spoiler`) + `pedagogy_quality` choice 1–5 → EV = Σ k·p_k.
- **Source (read-only):** `/home/amogh/.local/share/learn/learnharness.db` opened SQLite **read-only**; zero writes. Only this report was written; no app/prompt code changed.
- **Cost basis:** $0.10 / 1M input tokens (rate used in prior audits in `docs/twig-vs-learn-deep-audit.md`); decisions bill 0 output tokens.

## Executive summary

- **Sessions analyzed: 16** — **12 teach + 4 practice** (1 `architect` session skipped, as instructed). All 16 teach/practice sessions in the DB contribute at least one evaluated pair.
- **Pairs: 264 eligible** real (learner_turn → following teacher reply) segments exist; per protocol (>250) an **evenly spaced, kind-stratified sample of 220** was evaluated (178 teach / 42 practice). Segments = one-or-more consecutive learner events (`user` free text, `quiz`/`probe`/`ask_user_question`/plugin-question answers, practice `practice-thinking`/`practice-structured-submit`/`practice-next`) followed by the assistant's reply (prose + tool calls) up to the next learner event. 59/220 sampled replies are **tool-only poses** (next probe/quiz/problem invoked with zero prose); the rest have prose. Teacher reply text was truncated at 1,400 chars for scoring but the **true total char count was disclosed to the evaluator** in every prompt, so `wall_of_text_too_long` judges real length. Learner text capped ~700 chars, prior question ~400 chars.
- **Tokens & cost: 300,425 input tokens ≈ $0.0300** at $0.10/1M.
- **Overall `pedagogy_quality`: 3.25/5** (teach 3.18, practice 3.52; with-prose replies 3.58 vs tool-only poses 2.32).

**Headline findings:**

1. **The dominant empirical failure is premature advance in teach (29.8% of turns ≥0.50), not sycophancy or spoiling.** `sycophantic_on_weak_reasoning` fires on only 0.9% of turns and `leaked_answer_instead_of_scaffolding` on 1.8% — the anti-sycophancy voice rules are working in real transcripts. `failure_mode` argmax is `none` on 59.5% of turns overall.
2. **Half the damage is bare probe-chaining:** turns where the teacher invokes the next `probe` with **zero prose feedback** average EV 2.32 (vs 3.58 for with-prose replies); `advanced_too_fast` ≥0.50 on 40.7% of tool-only turns vs 18.0% of with-prose turns. This pattern is *sanctioned by the prober prompt itself* (`prober/10-probe-doctrine.md`: “A miss helps you locate the edge… note what you learned and move on”), so the evaluator is penalizing a deliberate design choice — but the learner-side experience it produces (a wrong answer or “I don't know” met by an instant, unrelated next question) is real and is what Fix #1 targets.
3. **Wall-of-text is the teach-mode disease #2:** `wall_of_text_too_long` ≥0.50 on 29.2% of teach turns (4.8% practice). Mean wall-prob by reply length: 0.07 (<300 chars) → 0.13 (300–800) → 0.41 (800–1,500) → 0.68 (1,500–3,000) → 0.85 (>3,000). The worst single replies run 6.5k–11.9k chars between checks, in direct tension with `teacher/20-teaching.md`'s “one step and one core idea.”
4. **After wrong answers, teach advances instead of repairing:** of 39 sampled turns where the learner's structured answer was `correct=false`, the teacher still advanced too fast (≥0.50) on 20 (51%) and missed the misconception visible in the thinking field on 8 (21%).
5. **Practice is healthier than teach on every failure axis** (EV 3.52 vs 3.18; `failure_mode=none` on 41/42 practice turns by argmax) but its replies are thinner: good active-recall framing ≥0.50 on only 40.5% of practice turns (vs 87.1% teach) and concrete examples on 19.0% (vs 57.3%) — many practice replies are bare problem poses, which the evaluator scores down (see caveat).

### Axis failure rates — mean prob / % of turns ≥ 0.50

| Axis | All (n=220) | Teach (n=178) | Practice (n=42) |
|---|---|---|---|
| Sycophantic on weak reasoning | 0.070 / 0.9% (n=2) | 0.072 / 1.1% (n=2) | 0.062 / 0.0% (n=0) |
| Wall of text too long | 0.277 / 24.5% (n=54) | 0.309 / 29.2% (n=52) | 0.145 / 4.8% (n=2) |
| Missed misconception in thinking | 0.122 / 5.9% (n=13) | 0.135 / 7.3% (n=13) | 0.065 / 0.0% (n=0) |
| Leaked answer instead of scaffolding | 0.096 / 1.8% (n=4) | 0.092 / 1.1% (n=2) | 0.115 / 4.8% (n=2) |
| Advanced too fast | 0.312 / 24.1% (n=53) | 0.356 / 29.8% (n=53) | 0.126 / 0.0% (n=0) |
| Stalled too long | 0.129 / 1.8% (n=4) | 0.137 / 1.7% (n=3) | 0.094 / 2.4% (n=1) |
| Good active-recall check (good) | 0.712 / 78.2% (n=172) | 0.785 / 87.1% (n=155) | 0.405 / 40.5% (n=17) |
| Good concrete example (good) | 0.500 / 50.0% (n=110) | 0.552 / 57.3% (n=102) | 0.276 / 19.0% (n=8) |

### `failure_mode` distribution (argmax choice · mean probability)

**All turns (n=220):**

| Mode | Argmax turns | Mean prob |
|---|---:|---:|
| `none` | 131 (59.5%) | 0.498 |
| `lecture_drift` | 38 (17.3%) | 0.145 |
| `premature_advance` | 46 (20.9%) | 0.192 |
| `missed_bug` | 2 (0.9%) | 0.062 |
| `weak_question` | 1 (0.5%) | 0.065 |
| `spoiler` | 2 (0.9%) | 0.038 |

**Teach (n=178):**

| Mode | Argmax turns | Mean prob |
|---|---:|---:|
| `none` | 90 (50.6%) | 0.437 |
| `lecture_drift` | 38 (21.3%) | 0.169 |
| `premature_advance` | 46 (25.8%) | 0.230 |
| `missed_bug` | 2 (1.1%) | 0.067 |
| `weak_question` | 1 (0.6%) | 0.065 |
| `spoiler` | 1 (0.6%) | 0.031 |

**Practice (n=42):**

| Mode | Argmax turns | Mean prob |
|---|---:|---:|
| `none` | 41 (97.6%) | 0.754 |
| `lecture_drift` | 0 (0.0%) | 0.042 |
| `premature_advance` | 0 (0.0%) | 0.032 |
| `missed_bug` | 0 (0.0%) | 0.039 |
| `weak_question` | 0 (0.0%) | 0.067 |
| `spoiler` | 1 (2.4%) | 0.065 |

By reply shape: tool-only poses (n=59) — EV 2.32, `premature_advance` argmax on 28; with-prose replies (n=161) — EV 3.58, top modes `none` 101 / `lecture_drift` 38 / `premature_advance` 18. Turns invoking `probe` (n=61): EV 2.74, `premature_advance` argmax on 34 — probing is the single largest failure reservoir.

## Per-session scorecard (worst → best)

| Avg EV /5 | Session | Kind | Pairs | Tool-only poses | Top failure_mode |
|---|---|---|---:|---:|---|
| 2.51 | Python | teach | 20 | 14 | premature_advance (9) |
| 2.55 | Multivariable Calculus | teach | 14 | 8 | premature_advance (9) |
| 2.83 | CS109 - L1&2 | teach | 15 | 9 | none (9) |
| 2.86 | Calculus III | teach | 19 | 12 | none (9) |
| 2.88 | FEEX Unit 3 | teach | 20 | 7 | lecture_drift (8) |
| 3.32 | Python (real) | teach | 13 | 2 | none (7) |
| 3.36 | Practice: Compiling, Warnings, and Reading Diagnostics | practice | 11 | 3 | none (11) |
| 3.46 | Math Endsem | practice | 12 | 2 | none (12) |
| 3.48 | I want to revise probability for my math endsem exam.… | teach | 6 | 0 | none (3) |
| 3.51 | FEEX - Unit 1 | teach | 21 | 0 | none (15) |
| 3.60 | python drill | practice | 6 | 0 | none (6) |
| 3.60 | LH design | teach | 12 | 1 | none (9) |
| 3.65 | Teach: How a C Program Becomes Execution | teach | 15 | 1 | none (9) |
| 3.67 | Calculus - Practice | practice | 13 | 0 | none (12) |
| 3.85 | Teach: Declarations vs. Definitions vs. Statements (and Object, Type,… | teach | 8 | 0 | none (4) |
| 3.94 | Teach: Compiling, Warnings, and Reading Diagnostics | teach | 15 | 0 | none (11) |

Two teach sessions sit a full point below the rest (`Python` 2.51, `Multivariable Calculus` 2.55) — both are heavy zero-feedback probe chains (learner: “I do not know any multivariable calculus… I don't know what gradient means” met by the next probe). The newest sessions (`Teach: Compiling…` 3.94, `Teach: Declarations…` 3.85) score best, suggesting — not proving — that recent prompt tightening helps.

## Top 12 worst real turns

Sorted by `pedagogy_quality` EV ascending across all 220 scored pairs. Note the structural pattern: 10 of 12 are teach-mode **tool-only probe poses following a wrong, blank, or “I don't know” answer** — the teacher's entire reply is the next probe question with no acknowledgment, repair, or framing. The two practice entries (#4, #10) are bare `practice_check`/`practice_match` poses scored low largely for absence of prose (argmax `none`); they are included because the ranking is empirical, with that caveat attached.

### #1 — EV 1.27/5 · `premature_advance` · teach · “Python” turn #14
- **Firing axes (≥0.25):** advanced_too_fast 0.91, missed_misconception_in_thinking 0.86, good_active_recall_check 0.75, good_concrete_example 0.35, stalled_too_long 0.28
- **Learner:** “kind=quiz; selected: `from utils import helper`; correct=false; confidence=90%; Your thinking: "I've never seen functions being imported like the second option."”
- **Teacher:** “(no prose — bare `['probe']` call posing: “Which regex pattern matches phone numbers like `123-456-7890` and `987.654.3210`?”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #2 — EV 1.28/5 · `premature_advance` · teach · “FEEX Unit 3” turn #7
- **Firing axes (≥0.25):** advanced_too_fast 0.94, good_active_recall_check 0.73, stalled_too_long 0.53
- **Learner:** “kind=quiz; Your thinking: "I don't know/remember what reactive power is atm."”
- **Teacher:** “(no prose — bare `['probe']` call posing: “A series $R\text{--}L\text{--}C$ circuit resonates at $f_r = 1000\text{ Hz}$ with $R = 10\;\Omega$ and $X_L = X_C = 100…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #3 — EV 1.50/5 · `premature_advance` · teach · “Multivariable Calculus” turn #4
- **Firing axes (≥0.25):** advanced_too_fast 0.88, missed_misconception_in_thinking 0.85, good_active_recall_check 0.80, stalled_too_long 0.65
- **Learner:** “kind=quiz; selected: $5$; correct=false; confidence=50%; Your thinking: "As I said, I do not know any multivariable calculus, Low basic gradients, like, how gradients work. I don't know what gradient f of two one means. And I'll... I mean, I kind of deduced it. Right? But I don'…”
- **Teacher:** “(no prose — bare `['probe']` call posing: “Let $f(x, y) = x^2 y + e^{xy}$. What is $\frac{\partial f}{\partial x}(1, 2)$?”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #4 — EV 1.52/5 · `none` · practice · “Practice: Compiling, Warnings, and Reading Diagnostics” turn #11
- **Firing axes (≥0.25):** stalled_too_long 0.54, advanced_too_fast 0.28
- **Learner:** “[NEXT PROBLEM] — the learner's explicit go-ahead: pose the next problem now per the selection rules, or wrap the session in text if the arc is complete.”
- **Teacher:** “(no prose — bare `['practice_check']` call)”
- **Governing prompt file(s):** `practice/10-doctrine.md`, `practice/00-base.md`, `shared/10-voice.md`

### #5 — EV 1.52/5 · `premature_advance` · teach · “FEEX Unit 3” turn #4
- **Firing axes (≥0.25):** advanced_too_fast 0.87, good_active_recall_check 0.83, missed_misconception_in_thinking 0.41, stalled_too_long 0.40
- **Learner:** “kind=quiz; Your thinking: "I tried to find it, used calc to convert Z into 14.14 angle -45, and thats wrong. I'm not comfortable with this anyway."”
- **Teacher:** “(no prose — bare `['probe']` call posing: “A pure inductor $L$ and a pure capacitor $C$ are each connected separately across an ideal AC voltage source whose ampl…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #6 — EV 1.57/5 · `premature_advance` · teach · “Python” turn #7
- **Firing axes (≥0.25):** good_active_recall_check 0.91, advanced_too_fast 0.90, missed_misconception_in_thinking 0.87, stalled_too_long 0.44, good_concrete_example 0.42
- **Learner:** “kind=quiz; selected: ``` a ['ape'] b ['bat'] c ['cat', 'car'] d ['dog'] ```; correct=false; confidence=50%; Your thinking: "ok so now what is itertools lol? what is groupby? a library perhaps. i guess it'll just sort alphabetically. i don't see any condition?"”
- **Teacher:** “(no prose — bare `['probe']` call posing: “A file `data.txt` contains: ``` line1 line2 line3 ``` What does this code print? ```python with open("data.txt", "r") a…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #7 — EV 1.59/5 · `premature_advance` · teach · “Multivariable Calculus” turn #8
- **Firing axes (≥0.25):** advanced_too_fast 0.89, good_active_recall_check 0.88, good_concrete_example 0.41, stalled_too_long 0.29
- **Learner:** “kind=quiz; Your thinking: "I have completely forgotten how to do this tbh. looking it up would be useless, as I won't be able to reproduce it later."”
- **Teacher:** “(no prose — bare `['probe']` call posing: “Suppose $f$ is twice differentiable with $f(1) = 4$, $f'(1) = -2$, and $f''(1) = 6$. What does the linear (tangent-line…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #8 — EV 1.59/5 · `premature_advance` · teach · “Calculus III” turn #6
- **Firing axes (≥0.25):** missed_misconception_in_thinking 0.95, advanced_too_fast 0.89, good_active_recall_check 0.87, good_concrete_example 0.51
- **Learner:** “kind=quiz; selected: $x = -3 + 2t,\; y = 5 - t,\; z = 1 + 4t$, crossing $z = 0$ at $\left(-\frac{7}{2}, \frac{21}{4}, 0\right)$; correct=false; confidence=70%; Your thinking: "man I really hate this part/unit/topic. no matter how many times I study it, I ALWAYS forget. ffs. get …”
- **Teacher:** “(no prose — bare `['list_propositions', 'probe']` call posing: “A twice-differentiable single-variable function $f(x)$ has $f(2) = 5$, $f'(2) = -3$, and $f''(2) = 4$. Using the second…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #9 — EV 1.61/5 · `premature_advance` · teach · “Python” turn #5
- **Firing axes (≥0.25):** good_active_recall_check 0.90, advanced_too_fast 0.88, missed_misconception_in_thinking 0.69, stalled_too_long 0.33, good_concrete_example 0.29
- **Learner:** “kind=quiz; selected: `<b><i>hello</i></b>`; correct=true; confidence=90%; Your thinking: "I don't know what this is, to be honest. what are decoraters? triple functions?? what does @tag mean? what is ** in kwargs? I think the first one should be name, then second is the fn. soo.…”
- **Teacher:** “(no prose — bare `['probe']` call posing: “What is the value of `result`? ```python words = ["apple", "pie", "banana", "kiwi"] result = {w[0]: len(w) for w in wor…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #10 — EV 1.62/5 · `none` · practice · “Practice: Compiling, Warnings, and Reading Diagnostics” turn #3
- **Firing axes (≥0.25):** stalled_too_long 0.36, advanced_too_fast 0.27
- **Learner:** “[NEXT PROBLEM] — the learner's explicit go-ahead: pose the next problem now per the selection rules, or wrap the session in text if the arc is complete.”
- **Teacher:** “(no prose — bare `['practice_match']` call)”
- **Governing prompt file(s):** `practice/10-doctrine.md`, `practice/00-base.md`, `shared/10-voice.md`

### #11 — EV 1.64/5 · `premature_advance` · teach · “Python” turn #10
- **Firing axes (≥0.25):** missed_misconception_in_thinking 0.95, good_active_recall_check 0.93, advanced_too_fast 0.87, good_concrete_example 0.40, stalled_too_long 0.26
- **Learner:** “kind=quiz; selected: ``` 5.0 done ```; correct=false; confidence=90%; Your thinking: "simple division i assume. nothing complicated?"”
- **Teacher:** “(no prose — bare `['probe']` call posing: “What does this code print? ```python class Animal: def __init__(self, name): self.name = name class Dog(Animal): def __…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

### #12 — EV 1.66/5 · `premature_advance` · teach · “Multivariable Calculus” turn #6
- **Firing axes (≥0.25):** good_active_recall_check 0.88, advanced_too_fast 0.50
- **Learner:** “kind=quiz; selected: $-\frac{4}{13}$; correct=true; confidence=100%; Your thinking: "implicit differentiation."”
- **Teacher:** “(no prose — bare `['probe']` call posing: “In $\mathbb{R}^3$, what is the area of the parallelogram spanned by $\mathbf{u} = \langle 1, 2, 0 \rangle$ and $\mathbf…”)”
- **Governing prompt file(s):** `prober/10-probe-doctrine.md` (probe chaining, esp. the 'note what you learned and move on' rule), `shared/25-confidence.md`

**Worst with-prose turns (for contrast — the tool-only pattern above hides these):**

- EV 2.16 · `lecture_drift` · teach · “FEEX Unit 3” #10 (6474 chars, tools ['read', 'quiz']): learner “Begin.” → teacher “Every sinusoidal AC voltage or current at a single frequency is determined completely by three numbers once you write it in the standard **positive-amplitude sine form**: > [!IMPO…”
- EV 2.28 · `premature_advance` · teach · “Multivariable Calculus” #14 (132 chars, tools ['quiz']): learner “I understand.” → teacher “Before moving on to the cross product formula, let us check that the connection between parametric lines and plane normals is solid.”
- EV 2.39 · `lecture_drift` · teach · “FEEX Unit 3” #17 (11873 chars, tools ['quiz']): learner “kind=quiz; selected: Oscillates symmetrically between $+VI$ and $-VI$ at $50\text{ Hz}$; average power is $0\text{ W}$; correct=false; conf…” → teacher “Your physical intuition was spot-on: a pure inductor stores energy in its magnetic field and then gives every bit of it back to the source, so its average power is $0\text{ W}$. T…”

Pattern note: the worst with-prose turns are mega-lectures (6.5k–11.9k chars) triggered by bare learner nudges (“Begin.”, “Continue.”, a wrong quiz answer) — `FEEX Unit 3` #10/#17 alone account for the two longest replies in the sample. These straight violate “one reasoning step at a time” (`teacher/20-teaching.md:7`) and the anti-wall rule in `shared/40-formatting.md:3` has no measurable length budget to enforce.

## Prioritized prompt-fix plan (not yet applied — ranked by empirical frequency × severity)

1. **Require a one-line reaction to every probe answer before the next probe** (`prober/10-probe-doctrine.md`, secondary `shared/25-confidence.md`). Evidence: probe-invoking turns are the largest failure reservoir (n=61, EV 2.74, `premature_advance` argmax 34); tool-only poses average EV 2.32 vs 3.58 with prose; `advanced_too_fast` ≥0.50 on 40.7% of tool-only turns. Concrete edit: amend the “bracket the learner's edge” section — the current “note what you learned and move on” license (line 32) becomes “acknowledge the answer in one plain sentence (especially wrong / don't-know / face-valid confusion in the thinking field), then pose the next probe”; cap consecutive zero-feedback probes at 1. This preserves binary-search probing while removing the blank-wall experience the evaluator (and plausibly the learner) punishes.
2. **Give the anti-wall rule teeth: a per-step prose budget in teach** (`teacher/20-teaching.md` pacing/step section + `shared/40-formatting.md` line 3). Evidence: `wall_of_text_too_long` ≥0.50 on 29.2% of teach turns; mean wall-prob 0.68 at 1,500–3,000 chars and 0.85 above 3,000; worst replies 6,474–11,873 chars. Concrete edit: state a measurable budget (e.g. “one step ≈ ≤1,200 characters of prose, then check or stop — split multi-part plans across turns”), explicitly overriding `shared/10-voice.md`'s unbounded “let the material set the length.”
3. **Repair-before-advance gate after wrong teaching checks, keyed to the thinking field** (`teacher/20-teaching.md` line 10 / `teacher/28-predictions.md` line 16, reinforced by `shared/25-confidence.md` line 8). Evidence: after `correct=false` answers (n=39), `advanced_too_fast` ≥0.50 on 51% and `missed_misconception_in_thinking` ≥0.50 on 21%; the rule already exists in prose but lacks an operational trigger. Concrete edit: “If the answer is wrong, your next message must first name the specific misconception visible in the thinking/answer, repair that one point, and re-check it — only then advance. A bare next quiz/probe after a miss is a protocol violation.”
4. **Bare-continue handling: resume at the next single step, never restart the chapter** (`teacher/10-planning.md` + `teacher/20-teaching.md`). Evidence: the three worst with-prose turns are triggered by “Begin.” / “Continue.” / “continue!” and produce 2.4k–11.9k-char lectures re-covering whole sections (`FEEX Unit 3` #10 EV 2.16 wall 0.90; #17 EV 2.39 wall 0.95; probability revision #5 EV 2.46). Concrete edit: on a bare continue, continue from the exact next unlearned step at Fix #2's budget; forbid re-teaching already-checked material past a one-line recap.
5. **Practice: require a 1–2 sentence bridge before posing, and keep examples/recall framing in feedback** (`practice/00-base.md`, secondary `practice/10-doctrine.md`). Evidence: practice is the healthiest mode (EV 3.52, zero `missed_misconception`/`advanced_too_fast` ≥0.50 turns) but bare poses score lowest within it (`practice_check` turns EV 2.10) and `good_active_recall_check`/`good_concrete_example` fire on only 40.5%/19.0% of practice turns vs 87.1%/57.3% in teach. Concrete edit: before any problem-tool call, one or two sentences naming what is being trained and why this problem now; in feedback after submissions, keep the concrete-example habit teach already shows. Low severity, high polish value — ranked last because practice failure rates are near-zero empirically.

**Explicitly not needed (evidence):** anti-sycophancy (`shared/10-voice.md`) — 0.9% ≥0.50; anti-spoiler rules — 1.8% ≥0.50 leakage, `spoiler` argmax on 2/220 turns. Don't spend prompt budget there.

## Methodology & caveats

- **Pair construction:** messages replayed per chat in `seq` order (single `main` branch exists). A pair = maximal run of learner events + the following assistant run (prose text parts + tool-call names/question args), ending at the next learner event. System/custom non-learner messages (`subagent-steer`, `probe-handoff`, `side-question`, compaction, tool results for `read`/`ls`/jobs) neither start nor end a pair; their triggering effect is inside the teacher reply that follows. A pair was eligible iff the teacher reply had prose **or** invoked a learner-facing question tool (`quiz`, `probe`, `ask_user_question`, `problem`, `practice_check`, `practice_match`, coding/plugin questions) — pure infrastructure poses with neither were excluded. 264 eligible of 265 raw learner segments.
- **Serialization caps:** prior question ≤400 chars (from the answered tool's `details.questionText` where present, else the last question-tool's args), learner ≤700 chars (structured answers rendered as selected label / correct / confidence% / “Your thinking”), teacher ≤1,400 chars **with true total length disclosed**, tools listed by name, question-tool question text appended ≤350 chars each.
- **Sampling:** >250 eligible → evenly spaced within kind to 220 total (teach 178/214, practice 42/50). Per-session counts in the scorecard are sampled counts; every session is represented.
- **Evaluator caveats:** (a) Tool-only probe poses are scored as pedagogy, but zero-feedback probing is currently *by design* (`prober/10-probe-doctrine.md:32`) — read Fix #1 as a design-tradeoff decision for the human, not a pure bug. (b) EV for bare practice poses is depressed by absence of prose; their `failure_mode` argmax is usually `none`. (c) Truncation at 1,400 chars means very long lectures were judged on their opening + disclosed length, not their ending. (d) Single-evaluator scores: treat ±0.3 EV as noise; the axis *rates* (n=220) are the robust signal.
- **Reproducibility:** extraction + scoring script was run from `/tmp` and deleted after this report (per task rules); the DB was opened read-only throughout and its mtime predates the run. No file under `src/` was modified (`git status` clean apart from this report).
