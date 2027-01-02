/** How the interface is coloured; `auto` follows the device. */
export type Appearance = "auto" | "light" | "dark";

/** The part of a select that offers the three choices. */
export interface AppearanceControl {
	value: string;
	addEventListener(type: "change", listener: () => void): void;
}

/** The part of the page root that styling reads the choice from. */
export interface AppearanceRoot {
	setAttribute(name: string, value: string): void;
	removeAttribute(name: string): void;
}

/** Remembers a choice on the device. Either call may throw. */
export interface AppearanceStore {
	read(): string | null;
	write(value: Appearance): void;
}

/** Keeps nothing, for places that may not store a choice. */
export const FORGETFUL_STORE: AppearanceStore = {
	read: () => null,
	write: () => {},
};

function parse(value: string | null): Appearance {
	return value === "light" || value === "dark" ? value : "auto";
}

/**
 * Let a person choose light or dark colours, or follow the device.
 *
 * Nothing is stored until a choice is made. When the device refuses storage,
 * the choice still applies until the page is closed.
 *
 * @param control - Select with the values `auto`, `light` and `dark`.
 * @param root - Element whose `data-theme` attribute styling reads.
 * @param store - Where the choice is remembered.
 */
export function mountAppearance(
	control: AppearanceControl,
	root: AppearanceRoot,
	store: AppearanceStore,
): void {
	const apply = (choice: Appearance) => {
		control.value = choice;
		if (choice === "auto") root.removeAttribute("data-theme");
		else root.setAttribute("data-theme", choice);
	};
	let remembered: string | null = null;
	try {
		remembered = store.read();
	} catch {
		// Storage is blocked; the device setting applies.
	}
	apply(parse(remembered));
	control.addEventListener("change", () => {
		const choice = parse(control.value);
		apply(choice);
		try {
			store.write(choice);
		} catch {
			// Storage is blocked or full; the choice lasts for this visit.
		}
	});
}
