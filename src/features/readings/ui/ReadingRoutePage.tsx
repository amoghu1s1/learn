"use client";

import { useCallback, useState } from "react";
import { TopBar } from "@/components/top-bar";
import { Link, useRouter } from "@/components/navigation";
import { BookOpenIcon } from "@/components/icons";
import { ReadingDetailView } from "./ReadingDetailView.tsx";

export function ReadingRoutePage({ id }: { id: string }) {
	const router = useRouter();
	const [crumbTitle, setCrumbTitle] = useState("Reading");
	const handleTitleResolved = useCallback((title: string) => {
		setCrumbTitle(title);
	}, []);

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center gap-2">
					<Link
						href="/readings"
						className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-ui text-sm font-medium text-foreground transition-colors hover:bg-accent/60"
					>
						<BookOpenIcon className="size-4 shrink-0 text-primary" />
						Readings
					</Link>
					<span aria-hidden="true" className="text-foreground/70">/</span>
					<span className="truncate font-ui text-sm font-medium text-foreground">{crumbTitle}</span>
				</div>
			</TopBar>

			<ReadingDetailView
				readingId={id}
				onTitleResolved={handleTitleResolved}
				onDeleted={() => router.push("/readings")}
			/>
		</div>
	);
}
