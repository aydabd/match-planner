/** Coach-facing labels of the one-court match view. */
export const ONE_COURT_TEXT = {
	enter: "Visa allt på planen",
	leave: "Visa hela matchvyn",
} as const;

/** The part of a button that the view toggle needs. */
export interface ToggleControl {
	textContent: string | null;
	addEventListener(type: "click", listener: () => void): void;
}

/** The part of the page root that records the chosen view. */
export interface ViewRoot {
	toggleAttribute(name: string, force?: boolean): boolean;
}

/**
 * Let a coach switch the match view to the court, clock and bench only.
 *
 * The choice is presentation only: it records no match fact, is not saved and
 * starts switched off. Styling decides what the one-court view shows.
 *
 * @param control - Button that switches the view.
 * @param root - Element whose `data-one-court` attribute styling reads.
 */
export function mountOneCourtView(
	control: ToggleControl,
	root: ViewRoot,
): void {
	let enabled = false;
	const paint = () => {
		control.textContent = enabled ? ONE_COURT_TEXT.leave : ONE_COURT_TEXT.enter;
		root.toggleAttribute("data-one-court", enabled);
	};
	control.addEventListener("click", () => {
		enabled = !enabled;
		paint();
	});
	paint();
}
