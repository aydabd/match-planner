import { describe, expect, it } from "vitest";

import {
	type AppearanceStore,
	FORGETFUL_STORE,
	mountAppearance,
} from "../src/shared/board/appearance.js";
import { deviceAppearanceStore } from "../src/shared/board/appearanceStore.js";

function open(store: AppearanceStore) {
	let theme: string | null = null;
	let change = () => {};
	const control = {
		value: "",
		addEventListener: (_type: "change", listener: () => void) => {
			change = listener;
		},
	};
	mountAppearance(
		control,
		{
			setAttribute: (_name, value) => {
				theme = value;
			},
			removeAttribute: () => {
				theme = null;
			},
		},
		store,
	);
	return {
		shown: () => [control.value, theme],
		choose: (value: string) => {
			control.value = value;
			change();
		},
	};
}

function memory(initial: string | null = null) {
	const written: string[] = [];
	return {
		written,
		read: () => initial,
		write: (v: string) => written.push(v),
	};
}

describe("appearance", () => {
	it("follows the device and stores nothing until a choice is made", () => {
		const store = memory();
		expect(open(store).shown()).toEqual(["auto", null]);
		expect(store.written).toEqual([]);
	});

	it.each(["light", "dark"])("restores a remembered %s choice", (choice) => {
		expect(open(memory(choice)).shown()).toEqual([choice, choice]);
	});

	it("ignores an unknown remembered value", () => {
		expect(open(memory("sepia")).shown()).toEqual(["auto", null]);
	});

	it("applies and remembers a choice, and can return to the device", () => {
		const store = memory();
		const page = open(store);
		page.choose("light");
		expect(page.shown()).toEqual(["light", "light"]);
		page.choose("auto");
		expect(page.shown()).toEqual(["auto", null]);
		expect(store.written).toEqual(["light", "auto"]);
	});

	it("still applies a choice when the device refuses storage", () => {
		const refuse = () => {
			throw new Error("blocked");
		};
		const page = open({ read: refuse, write: refuse });
		page.choose("dark");
		expect(page.shown()).toEqual(["dark", "dark"]);
	});

	it("can run without remembering anything", () => {
		const page = open(FORGETFUL_STORE);
		page.choose("dark");
		expect(page.shown()).toEqual(["dark", "dark"]);
	});

	it("uses only its own key on the device", () => {
		const device = new Map([["other", "kept"]]);
		const store = deviceAppearanceStore("sport:appearance", {
			localStorage: {
				getItem: (key) => device.get(key) ?? null,
				setItem: (key, value) => device.set(key, value),
			},
		});
		expect(store.read()).toBeNull();
		store.write("light");
		expect(store.read()).toBe("light");
		expect([...device]).toEqual([
			["other", "kept"],
			["sport:appearance", "light"],
		]);
	});
});
