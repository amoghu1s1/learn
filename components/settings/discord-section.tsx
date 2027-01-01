"use client";
/**
 * Settings → Workspace → Discord: live Rich Presence connection status
 * (polled while this section is mounted), a live preview of what
 * Discord is currently displaying, the presence toggles, and the
 * advanced Discord Developer Application ID.
 *
 * The section shape is declared locally (and kept structurally equal to
 * the server's `discord` settings section) so this surface does not
 * depend on when the core settings type lands.
 */

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CommitInput, SettingsCard, SettingsGroup, SettingsRow, Toggle } from "./controls.tsx";

/** Mirrors `UserSettings.discord` (PUT /api/settings/discord). */
export interface DiscordSettings {
	enabled?: boolean;
	applicationId?: string;
	showTitle?: boolean;
	showPhase?: boolean;
	showStats?: boolean;
	showTime?: boolean;
}

export const DEFAULT_DISCORD_APPLICATION_ID = "1588382183138005135";

type DiscordPresenceStatus =
	| "connected"
	| "connecting"
	| "waiting"
	| "disabled"
	| "invalid-id"
	| "rejected";

interface DiscordActivity {
	details?: string;
	state?: string;
	assets?: { large_text?: string; small_text?: string };
}

interface DiscordStatusPayload {
	status: DiscordPresenceStatus;
	activity: DiscordActivity | null;
	lastError: string | null;
}

const STATUS_META: Record<
	DiscordPresenceStatus,
	{ label: string; dotClass: string }
> = {
	connected: { label: "Connected", dotClass: "bg-(--lh-mastered)" },
	connecting: { label: "Connecting…", dotClass: "bg-warning" },
	waiting: { label: "Waiting for Discord…", dotClass: "bg-warning" },
	disabled: { label: "Disabled", dotClass: "bg-muted-foreground" },
	"invalid-id": { label: "Invalid Application ID", dotClass: "bg-destructive" },
	rejected: { label: "Rejected by Discord", dotClass: "bg-destructive" },
};

export function DiscordSection({
	discord,
	onSectionChange,
}: {
	discord: DiscordSettings | undefined;
	onSectionChange: (next: DiscordSettings) => boolean | Promise<boolean>;
}) {
	const [status, setStatus] = useState<DiscordStatusPayload | null>(null);
	const [reconnecting, setReconnecting] = useState(false);
	const [applicationIdError, setApplicationIdError] = useState<string | null>(null);

	const enabled = discord?.enabled ?? true;

	useEffect(() => {
		let alive = true;
		const load = () => {
			fetch("/api/discord-presence/status", { cache: "no-store" })
				.then((r) => (r.ok ? (r.json() as Promise<DiscordStatusPayload>) : null))
				.then((body) => {
					if (alive && body) setStatus(body);
				})
				.catch(() => {
					// Keep the last known status; polling retries shortly.
				});
		};
		load();
		const timer = setInterval(load, 3_000);
		return () => {
			alive = false;
			clearInterval(timer);
		};
	}, []);

	const reconnect = async () => {
		setReconnecting(true);
		try {
			await fetch("/api/discord-presence/reconnect", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({}),
			}).catch(() => null);
			const body = await fetch("/api/discord-presence/status", {
				cache: "no-store",
			})
				.then((r) => (r.ok ? (r.json() as Promise<DiscordStatusPayload>) : null))
				.catch(() => null);
			if (body) setStatus(body);
		} finally {
			setReconnecting(false);
		}
	};

	const meta = status ? STATUS_META[status.status] : null;
	const activity = status?.activity ?? null;

	const commitApplicationId = (value: string) => {
		const next = value.trim();
		if (!/^\d{17,20}$/.test(next)) {
			setApplicationIdError(
				"Enter a 17–20 digit Discord Developer Application ID.",
			);
			return false;
		}
		setApplicationIdError(null);
		return onSectionChange({ ...discord, applicationId: next });
	};

	return (
		<div className="flex flex-col gap-4">
			<SettingsCard testid="discord-status-card">
				<SettingsRow
					label="Status"
					hint={
						status?.lastError &&
						(status.status === "invalid-id" || status.status === "rejected")
							? status.lastError
							: undefined
					}
					testid="discord-status-row"
				>
					<span className="flex items-center gap-2.5">
						<span
							aria-hidden="true"
							data-testid="discord-status-dot"
							className={`size-1.5 shrink-0 rounded-full ${meta?.dotClass ?? "bg-muted-foreground"}`}
						/>
						<span
							data-testid="discord-status-label"
							className="text-xs font-medium text-foreground"
						>
							{meta?.label ?? "Checking…"}
						</span>
						<Button
							type="button"
							variant="outline"
							size="xs"
							data-testid="discord-reconnect"
							disabled={reconnecting || !enabled}
							onClick={() => void reconnect()}
						>
							{reconnecting ? "Reconnecting…" : "Reconnect"}
						</Button>
					</span>
				</SettingsRow>
				{activity && (activity.details || activity.state) && (
					<div className="py-2.5" data-testid="discord-activity-row">
						<p className="mb-1.5 font-ui text-xs font-medium text-muted-foreground">
							Current activity
						</p>
						<div
							data-testid="discord-activity-preview"
							className="lh-surface-sunken rounded-md border border-(--lh-border-subtle) px-3 py-2.5"
						>
							{activity.details && (
								<p
									data-testid="discord-activity-details"
									className="truncate font-ui text-sm font-medium text-foreground"
								>
									{activity.details}
								</p>
							)}
							{activity.state && (
								<p
									data-testid="discord-activity-state"
									className="truncate text-xs text-muted-foreground"
								>
									{activity.state}
								</p>
							)}
							{activity.assets?.large_text && (
								<p className="mt-1 truncate text-xs text-muted-foreground">
									{activity.assets.large_text}
								</p>
							)}
							{activity.assets?.small_text && activity.assets.large_text !== activity.assets.small_text && (
								<p className="truncate text-xs text-muted-foreground">
									{activity.assets.small_text}
								</p>
							)}
						</div>
					</div>
				)}
			</SettingsCard>

			<SettingsGroup label="Presence" card testid="group-discord-presence">
				<SettingsRow label="Enable Discord Rich Presence" testid="discord-row-enabled">
					<Toggle
						checked={enabled}
						label="Enable Discord Rich Presence"
						onChange={(on) => onSectionChange({ ...discord, enabled: on })}
					/>
				</SettingsRow>
				<SettingsRow
					label="Show titles"
					hint="Show session, learning path, and reading titles"
					dimmed={!enabled}
					testid="discord-row-show-title"
				>
					<Toggle
						checked={discord?.showTitle ?? true}
						disabled={!enabled}
						label="Show titles"
						onChange={(on) => onSectionChange({ ...discord, showTitle: on })}
					/>
				</SettingsRow>
				<SettingsRow
					label="Show live phase & progress"
					hint="Show teaching phase, practice status, and message count"
					dimmed={!enabled}
					testid="discord-row-show-phase"
				>
					<Toggle
						checked={discord?.showPhase ?? true}
						disabled={!enabled}
						label="Show live phase & progress"
						onChange={(on) => onSectionChange({ ...discord, showPhase: on })}
					/>
				</SettingsRow>
				<SettingsRow
					label="Show graph stats"
					hint="Show idea and connection counts on Home"
					dimmed={!enabled}
					testid="discord-row-show-stats"
				>
					<Toggle
						checked={discord?.showStats ?? true}
						disabled={!enabled}
						label="Show graph stats"
						onChange={(on) => onSectionChange({ ...discord, showStats: on })}
					/>
				</SettingsRow>
				<SettingsRow
					label="Show elapsed time"
					hint="Show how long you've been studying"
					dimmed={!enabled}
					testid="discord-row-show-time"
				>
					<Toggle
						checked={discord?.showTime ?? true}
						disabled={!enabled}
						label="Show elapsed time"
						onChange={(on) => onSectionChange({ ...discord, showTime: on })}
					/>
				</SettingsRow>
			</SettingsGroup>

			<SettingsGroup label="Advanced" card testid="group-discord-advanced">
				<SettingsRow
					label="Application ID"
					hint="17–20 digit Discord Developer Application ID"
					testid="discord-row-application-id"
				>
					<CommitInput
						value={discord?.applicationId ?? DEFAULT_DISCORD_APPLICATION_ID}
						placeholder={DEFAULT_DISCORD_APPLICATION_ID}
						ariaLabel="Discord Application ID"
						testid="input-discord-application-id"
						className="w-52"
						onCommit={commitApplicationId}
					/>
				</SettingsRow>
				{applicationIdError && (
					<p
						role="alert"
						data-testid="discord-application-id-error"
						className="pb-2 text-xs text-destructive"
					>
						{applicationIdError}
					</p>
				)}
			</SettingsGroup>
		</div>
	);
}
