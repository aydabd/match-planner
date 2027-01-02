/** The part of the bottom bar whose height pages must keep free. */
export interface MeasuredBar {
	readonly offsetHeight: number;
}

/** The part of the page root that carries the reserved height to styling. */
export interface SpaceRoot {
	readonly style: { setProperty(name: string, value: string): void };
}

/**
 * Keep as much room under the page as the bottom bar really takes.
 *
 * Labels wrap on narrow phones and with larger text, so the height is measured
 * instead of assumed. Styling reads it as `--bar-space`.
 *
 * @param bar - Bar that lies over the bottom of the page.
 * @param root - Element that receives `--bar-space`.
 * @param observe - Calls the listener now and whenever the bar changes size.
 */
export function reserveBarSpace(
	bar: MeasuredBar,
	root: SpaceRoot,
	observe: (listener: () => void) => void,
): void {
	observe(() =>
		root.style.setProperty("--bar-space", `${String(bar.offsetHeight)}px`),
	);
}
