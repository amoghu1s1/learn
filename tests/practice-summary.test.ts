import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildPracticeRevisitTitle,
	buildPracticeSeededRequest,
	parsePracticeSummaryInput,
	repairMathForDisplay,
} from "../src/core/index.ts";

describe("practice-summary core helpers", () => {
	it("repairs escaped/malformed math delimiters in practice summary fields", () => {
		const rawSummary = String.raw`Good work on \(\int_0^1 x\,dx\) and \\frac{1}{2}.`;
		assert.equal(repairMathForDisplay(rawSummary).includes("\\frac{1}{2}"), true);

		const parsed = parsePracticeSummaryInput({
			summary: rawSummary,
			solid: [{ area: String.raw`Volume $dV$`, note: String.raw`Evaluated \\int dV cleanly`, targets: ["n1"] }],
			needsPractice: [{ area: "Cosets", note: "Watch left vs right", targets: ["n2"] }],
			remedialTeach: [{ area: "Normality", note: "Revisit $gNg^{-1} = N$", targets: ["n3"] }],
		});
		assert.ok(parsed);
		assert.equal(parsed.solid[0]?.note.includes("\\int"), true);
		assert.equal(parsed.remedialTeach[0]?.note.includes("$gNg^{-1} = N$"), true);
	});

	it("builds revisit titles and seeded requests for remedial teach and follow-up practice", () => {
		const items = [
			{ area: "Cosets", note: "Mixed left and right cosets", targets: ["n1", "missing"] },
			{ area: "Normality", note: "Forgot conjugation check", targets: ["n2"] },
		];
		assert.equal(buildPracticeRevisitTitle(items, "teach"), "Re-learn: Cosets, Normality");
		assert.equal(buildPracticeRevisitTitle(items, "practice"), "Practice again: Cosets, Normality");

		const req = buildPracticeSeededRequest(items, "practice", [
			{ id: "n1", name: "Cosets", statement: "Left/right cosets partition G." },
			{ id: "n2", name: "Normality", statement: "gNg^-1 = N." },
		]);
		assert.equal(req.kind, "practice");
		assert.equal(req.graphContext?.propositions.length, 2);
		assert.match(req.openingPrompt, /fresh surfaces/i);
	});
});
