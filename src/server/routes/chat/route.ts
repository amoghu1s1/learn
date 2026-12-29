import { handleChatRequest } from "../../index.ts";

export async function POST(req: Request) {
	return handleChatRequest(req);
}
