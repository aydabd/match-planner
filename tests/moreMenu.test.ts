import { describe, expect, it } from "vitest";

import { type MoreEvent, mountMoreMenu } from "../src/shared/board/moreMenu.js";

function fake() {
	const listeners = new Map<string, (event: MoreEvent) => void>();
	const attributes = new Map<string, string>();
	const inside = {};
	let open = false;
	let focused = 0;
	const control = {
		setAttribute: (name: string, value: string) => {
			attributes.set(name, value);
		},
		focus: () => {
			focused += 1;
		},
		addEventListener: (_type: "click", listener: () => void) => {
			listeners.set("control", listener);
		},
	};
	const container = {
		toggleAttribute: (_name: string, force?: boolean) => {
			open = force ?? !open;
			return open;
		},
		contains: (node: unknown) => node === inside,
		addEventListener: (type: string, listener: (e: MoreEvent) => void) => {
			listeners.set(type, listener);
		},
	};
	const destinations = {
		addEventListener: (type: string, listener: (e: MoreEvent) => void) => {
			listeners.set(`destinations ${type}`, listener);
		},
	};
	const items = ["false", "true"].map((selected) => ({
		tabIndex: 5,
		getAttribute: () => selected,
	}));
	mountMoreMenu(control, container, destinations, items);
	const emit = (name: string, event: MoreEvent) => listeners.get(name)?.(event);
	return {
		state: () => [open, attributes.get("aria-expanded")],
		tabStops: () => items.map((item) => item.tabIndex),
		focused: () => focused,
		toggle: () => emit("control", { target: control }),
		choose: () => emit("destinations click", { target: inside }),
		press: (key: string) => {
			emit("destinations keydown", { target: inside, key });
			emit("keydown", { target: inside, key });
		},
		focusTo: (relatedTarget: unknown) =>
			emit("focusout", { target: inside, relatedTarget }),
		inside,
	};
}

describe("more menu", () => {
	it("starts closed with only the open destination in the tab order", () => {
		const menu = fake();
		expect(menu.state()).toEqual([false, "false"]);
		expect(menu.tabStops()).toEqual([-1, 0]);
	});

	it("puts every destination in the tab order while open", () => {
		const menu = fake();
		menu.toggle();
		expect(menu.state()).toEqual([true, "true"]);
		expect(menu.tabStops()).toEqual([0, 0]);
		menu.toggle();
		expect(menu.tabStops()).toEqual([-1, 0]);
	});

	it("closes after a destination is chosen", () => {
		const menu = fake();
		menu.toggle();
		menu.choose();
		expect(menu.state()).toEqual([false, "false"]);
	});

	it("closes on Escape and returns focus to its button", () => {
		const menu = fake();
		menu.press("Escape");
		expect(menu.focused()).toBe(0);
		menu.toggle();
		expect(menu.focused()).toBe(1);
		menu.press("Tab");
		expect(menu.state()).toEqual([true, "true"]);
		menu.press("Escape");
		expect(menu.state()).toEqual([false, "false"]);
		expect(menu.focused()).toBe(2);
	});

	it("closes when an arrow key has chosen another destination", () => {
		const menu = fake();
		menu.toggle();
		menu.press("ArrowRight");
		expect(menu.state()).toEqual([false, "false"]);
		expect(menu.tabStops()).toEqual([-1, 0]);
	});

	it("closes only when focus is known to have left", () => {
		const menu = fake();
		menu.focusTo({});
		menu.toggle();
		menu.focusTo(null);
		menu.focusTo(menu.inside);
		expect(menu.state()).toEqual([true, "true"]);
		menu.focusTo({});
		expect(menu.state()).toEqual([false, "false"]);
	});
});
