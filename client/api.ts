import { useServerEvent as useProviderServerEvent } from "@/components/server-events";
import type { ServerEventType, ServerEvents } from "@/src/core";

/** Typed error thrown by apiFetch for non-OK HTTP responses. */
export class ApiError extends Error {
	readonly status: number;

	constructor(status: number, message: string) {
		super(message);
		this.name = "ApiError";
		this.status = status;
	}
}

async function errorMessage(response: Response): Promise<string> {
	try {
		const body: unknown = await response.json();
		if (body && typeof body === "object") {
			const data = body as { error?: unknown; message?: unknown };
			if (typeof data.error === "string" && data.error) return data.error;
			if (typeof data.message === "string" && data.message) return data.message;
		}
	} catch {
		// Fall back to the HTTP status text below.
	}
	return response.statusText || `HTTP ${response.status}`;
}

/** Fetch JSON from a same-origin API endpoint; non-OK responses throw ApiError. */
export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
	const response = await fetch(url, init);
	if (!response.ok) {
		throw new ApiError(response.status, await errorMessage(response));
	}
	if (response.status === 204) return undefined as T;
	return (await response.json()) as T;
}

/** Subscribe to a typed server event from ServerEventsProvider. */
export function useServerEvent<K extends ServerEventType>(
	eventType: K,
	handler: (payload: ServerEvents[K]) => void,
): void {
	useProviderServerEvent(eventType, handler);
}
