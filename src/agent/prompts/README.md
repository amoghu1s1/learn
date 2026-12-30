# LearnHarness Rewritten Prompts (Human-Readable Prose Edition)

Rewritten versions of all 23 modular prompt segments from [`amosblomqvist/learnharness`](https://github.com/amosblomqvist/learnharness) (`src/agent/prompts/`), grounded in:

1. **LearnHarness's canonical teaching theory** (`docs/teaching-methodology.md`): two knowledge states, unconditional truths first (Principle i), motivated discovery (Principle ii), minimal-tree planning, one reasoning step at a time with individual checks, and retrieval-focused practice sessions.
2. **Clark, Martin, and Mahowald (2026)**, *Why is AI-generated language so hard to understand?* (arXiv:2610.29162v1), countering RLVR-driven information-density compression ("Claudish") in multi-turn sessions.

## Why the Original Prompts Produced Dense, Compressed Tutor Output

Reading the original repository revealed two compounding causes:

1. **Explicitly dry, compressed voice instructions.** The original `shared/10-voice.md` instructed a *"Dry register"* where *"Everything in this section deletes a default. Nothing replaces it"* and *"Warmth, where there is any, is craftsmanship."* Frontier models interpret this alongside RLVR length pressure as a license for terse, choppy shorthand.
2. **Prompt-mirroring.** The prompt files themselves used heavy em-dash interruptions separating subjects from verbs, dropped optional *"that"* signposts, inanimate subjects paired with animate verbs (*"the check fires"*, *"A wrong root corrupts everything hung off it"*, *"A claim is not a progress signal"*), stacked noun chains (*"wrong-method-suggesting surfaces"*), and Claudish idioms (*"load-bearing ideas"*, *"load-bearing moves"*). Over long multi-turn teaching sessions, models mirror and amplify the prompt's own compression style.

## What Changed (and What Stayed Strictly Intact)

### Improved
- **Warm, grounded mentor register (`shared/10-voice.md`):** Keeps LearnHarness's strict anti-sycophancy, zero fake praise, and plain-spoken honesty about wrong answers, while replacing the chilly "dry register" with warm, patient, conversational mentoring.
- **Explicit anti-compression prose rules (`shared/10-voice.md`, reinforced in `teacher/20-teaching.md` and `side-chat/90-style.md`):** Instructs the model to keep optional *"that"*/*which* signposts, keep subjects close to verbs, use literal verbs for inanimate subjects, break up 3+ stacked noun compounds, unpack ad-hoc denominal verbs, and avoid compressed jargon.
- **De-compressed prompt prose across all 23 segments:** Every segment was rewritten for smooth, natural Uniform Information Density and consistent gender-neutral phrasing (*"the learner"* / *"they"* instead of mixing *"he/him"* and *"they"*).

### Preserved 100% Verbatim
- Every tool name, parameter, and contract (`quiz`, `explain`, `ask_user_question`, `probe_done`, `plan_init`, `nodeId`, `type: "predict" | "check"`, `research`, `pdf`, `demo`, `visual`, `show_image`, `find`, `ls`, `grep`, `read`, `list_sessions`, `list_propositions`, `grep_sessions`, `query_sessions`, `problem`, `conclude`, `statement`, `modelSolution`, `target`, `dontKnow: true`, `thinking`, `thinkingWhileReading`, `confidence`, `<lesson>`, `> [!IMPORTANT]`, LaTeX and JSON escaping rules).
- Every pedagogical invariant from `docs/teaching-methodology.md` and `practice/10-doctrine.md` (Principles i & ii, minimal tree, one step + one check, UI collapse rules, inactivity constraint, Recall/Discrimination/Composition modes, R0–R5 hint ladder, pause law after `conclude`, interleaving, and fresh-surface retests).

## How to Use These in LearnHarness

- **As prompt overrides (recommended for A/B testing):** Copy the five folders (`shared/`, `teacher/`, `prober/`, `practice/`, `side-chat/`) into your LearnHarness prompt override directory (`data/prompts/`, or wherever `LH_DATA_DIR` points), and toggle the segments on in **Settings → Agent → Prompts** (note: `side-chat/00-base.md` and `side-chat/90-style.md` are loaded directly from source rather than overrides).
- **Direct repo replacement:** Drop the five folders straight into `src/agent/prompts/` in your LearnHarness checkout.
