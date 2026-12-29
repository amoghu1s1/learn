import { customSttKeyGet, customSttKeyMutation } from "../../../index.ts";


export function GET(request: Request) {
	return customSttKeyGet(request);
}

export function PUT(request: Request) {
	return customSttKeyMutation(request);
}

export function DELETE(request: Request) {
	return customSttKeyMutation(request);
}
