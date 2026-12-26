import { describe, expect, it, vi } from "vitest";
import {
	clearAppData,
	readItem,
	STORAGE_KEYS,
	writeItem,
} from "../../src/sports/football/appStorage.js";
import { deviceId } from "../../src/ui/deviceStorage.js";
import { useMemoryStorage } from "../support/memoryStorage.js";

describe("deviceStorage", () => {
	useMemoryStorage();

	it("makes an id on first use and keeps returning the same one", () => {
		const id = deviceId();
		expect(id).not.toBe("");
		expect(deviceId()).toBe(id);
	});

	it("generates secure UUID v4 without randomUUID and never writes an insecure id", () => {
		const native = globalThis.crypto;
		vi.stubGlobal("crypto", {
			getRandomValues: native.getRandomValues.bind(native),
		});
		try {
			expect(deviceId()).toMatch(
				/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
			);
			clearAppData([]);
			vi.stubGlobal("crypto", undefined);
			expect(() => deviceId()).toThrow();
			expect(readItem(STORAGE_KEYS.deviceId)).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("preserves previously saved device IDs without generating a replacement", () => {
		writeItem(STORAGE_KEYS.deviceId, "legacy-device-id");
		vi.stubGlobal("crypto", undefined);
		try {
			expect(deviceId()).toBe("legacy-device-id");
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("is the same for every team on the device, since it names the device", () => {
		expect(readItem(STORAGE_KEYS.deviceId)).toBeNull();
		const id = deviceId();
		expect(readItem(STORAGE_KEYS.deviceId)).toBe(id);
	});

	it("is removed with the rest of the app's data, and then a fresh one is made", () => {
		const id = deviceId();
		clearAppData([]);
		expect(readItem(STORAGE_KEYS.deviceId)).toBeNull();
		expect(deviceId()).not.toBe(id);
	});
});
