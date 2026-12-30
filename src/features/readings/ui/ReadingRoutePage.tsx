"use client";

import { TopBar } from "@/components/top-bar";
import { Link, useRouter } from "@/components/navigation";
import { ArrowLeftIcon, BookOpenIcon } from "@/components/icons";
import { ReadingDetailView } from "./ReadingDetailView.tsx";

export function ReadingRoutePage({ id }: { id: string }) {
	const router = useRouter();

	return (
		<div className="flex h-dvh min-w-0 flex-col bg-background">
			<TopBar>
				<div className="flex min-w-0 flex-1 items-center gap-2">
					<Link
						href="/readings"
						className="inline-flex items-center gap-1 rounded-md px-2 py-1 font-ui text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<ArrowLeftIcon className="size-3.5" />
						Readings
					</Link>
					<span className="text-muted-foreground">/</span>
					<BookOpenIcon className="size-4 shrink-0 text-muted-foreground" />
					<h1 className="truncate font-serif text-base font-medium text-foreground">Reading</h1>
				</div>
			</TopBar>

			<ReadingDetailView
				readingId={id}
				onDeleted={() => router.push("/readings")}
			/>
		</div>
	);
}
