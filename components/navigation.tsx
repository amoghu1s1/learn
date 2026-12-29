import { forwardRef, useMemo, type ComponentProps } from "react";
import { Link as WouterLink, useLocation } from "wouter";

export const ROUTER_REFRESH_EVENT = "lh:router-refresh";

export function usePathname(): string {
	// wouter's default browser location hook reads global `location` even during SSR.
	if (typeof location === "undefined") return "/";
	// eslint-disable-next-line react-hooks/rules-of-hooks
	const [locationValue] = useLocation();
	return locationValue;
}

export function useRouter() {
	if (typeof location === "undefined") {
		return {
			push(_url: string) {},
			replace(_url: string) {},
			back() {},
			forward() {},
			refresh() {},
		};
	}
	// eslint-disable-next-line react-hooks/rules-of-hooks
	const [, setLocation] = useLocation();
	return useMemo(
		() => ({
			push(url: string) {
				setLocation(url);
			},
			replace(url: string) {
				setLocation(url, { replace: true });
			},
			back() {
				window.history.back();
			},
			forward() {
				window.history.forward();
			},
			refresh() {
				window.dispatchEvent(new CustomEvent(ROUTER_REFRESH_EVENT));
			},
		}),
		[setLocation],
	);
}

type WouterLinkProps = Omit<ComponentProps<typeof WouterLink>, "href" | "to" | "asChild"> & {
	asChild?: false;
};

export interface LinkProps extends WouterLinkProps {
	href: string;
	/** Accepted for Next.js Link compatibility; ignored by wouter. */
	scroll?: boolean;
	/** Accepted for Next.js Link compatibility; ignored by wouter. */
	prefetch?: boolean;
}

export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
	{ href, scroll: _scroll, prefetch: _prefetch, ...props },
	ref,
) {
	return <WouterLink ref={ref} href={href} {...props} />;
});
