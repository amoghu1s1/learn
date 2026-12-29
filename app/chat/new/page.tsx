import { NewSession } from "@/components/new-session";
import { ComposerModelDisplay } from "@/components/model-picker";
import { firstComposerModel, readSettingsRecord } from "@/src/server";
import { slotsConfigured } from "@/src/core";

export const dynamic = "force-dynamic";

export default async function NewSessionPage({
	searchParams,
}: {
	searchParams: Promise<{ mode?: string | string[] }>;
}) {
	const { mode } = await searchParams;
	const record = readSettingsRecord();
	return (
		<ComposerModelDisplay seed={firstComposerModel(record?.models)}>
			<NewSession
				initialConfigured={slotsConfigured(record?.models)}
				mode={mode === "practice" ? "practice" : "teach"}
			/>
		</ComposerModelDisplay>
	);
}
