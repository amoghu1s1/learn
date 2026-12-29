import { batchTranscriptionPost } from "../../../../index.ts";


export async function POST(request: Request, ctx: { params: Promise<{ engine: string }> }) {
	return batchTranscriptionPost(request, (await ctx.params).engine);
}
