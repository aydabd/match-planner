/** The part of a button that opens and closes the secondary destinations. */
export interface MoreControl {
	setAttribute(name: string, value: string): void;
	focus(): void;
	addEventListener(type: "click", listener: () => void): void;
}

/** A destination that waits inside the menu. */
export interface MoreItem {
	tabIndex: number;
	getAttribute(name: string): string | null;
}

/** Keys that choose another destination at once. */
const MOVES: ReadonlySet<string> = new Set([
	"ArrowLeft",
	"ArrowRight",
	"Home",
	"End",
]);

/** An event as far as the menu reads it. */
export interface MoreEvent {
	readonly target: unknown;
	readonly key?: string;
	readonly relatedTarget?: unknown;
}

/** The part of the navigation container that records and reports the menu. */
export interface MoreContainer {
	toggleAttribute(name: string, force?: boolean): boolean;
	contains(node: never): boolean;
	addEventListener(
		type: "keydown" | "focusout",
		listener: (event: MoreEvent) => void,
	): void;
}

/** The group of destinations, where a choice closes the menu. */
export interface MoreDestinations {
	addEventListener(
		type: "click" | "keydown",
		listener: (event: MoreEvent) => void,
	): void;
}

/**
 * Disclose the navigation destinations that do not fit a phone's bottom bar.
 *
 * While open, its destinations can be reached with Tab. The menu closes when a
 * destination is chosen, Escape is pressed or focus moves elsewhere. It holds
 * presentation state only and knows nothing about the destinations.
 *
 * @param control - Button that opens and closes the menu.
 * @param container - Element whose `data-more` attribute styling reads.
 * @param destinations - Group holding every destination of the bar.
 * @param items - Destinations behind the button, marked with `aria-selected`.
 */
export function mountMoreMenu(
	control: MoreControl,
	container: MoreContainer,
	destinations: MoreDestinations,
	items: readonly MoreItem[],
): void {
	let open = false;
	const paint = (next: boolean) => {
		open = next;
		control.setAttribute("aria-expanded", String(open));
		container.toggleAttribute("data-more", open);
		for (const item of items)
			item.tabIndex =
				open || item.getAttribute("aria-selected") === "true" ? 0 : -1;
	};
	control.addEventListener("click", () => {
		paint(!open);
		// Some browsers leave focus behind on a press; Escape needs it here.
		if (open) control.focus();
	});
	destinations.addEventListener("click", () => paint(false));
	destinations.addEventListener("keydown", (event) => {
		if (MOVES.has(event.key ?? "")) paint(false);
	});
	container.addEventListener("keydown", (event) => {
		if (!open || event.key !== "Escape") return;
		paint(false);
		control.focus();
	});
	container.addEventListener("focusout", ({ relatedTarget }) => {
		// A pointer press may report no new focus; only a known outside one closes.
		if (open && relatedTarget && !container.contains(relatedTarget as never))
			paint(false);
	});
	paint(false);
}
