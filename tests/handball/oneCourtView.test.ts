import { expect, it } from "vitest";
import {
	mountOneCourtView,
	ONE_COURT_TEXT,
} from "../../src/sports/handball/oneCourtView";

function fakeView() {
	let click = () => {};
	let oneCourt = false;
	const control = {
		textContent: "",
		addEventListener: (_type: "click", listener: () => void) => {
			click = listener;
		},
	};
	const root = {
		toggleAttribute: (_name: string, force?: boolean) => {
			oneCourt = Boolean(force);
			return oneCourt;
		},
	};
	mountOneCourtView(control, root);
	return {
		state: () => ({ label: control.textContent, oneCourt }),
		click: () => click(),
	};
}

it("starts with the full match view and switches both ways", () => {
	const view = fakeView();
	const full = { label: ONE_COURT_TEXT.enter, oneCourt: false };
	expect(view.state()).toEqual(full);
	view.click();
	expect(view.state()).toEqual({
		label: ONE_COURT_TEXT.leave,
		oneCourt: true,
	});
	view.click();
	expect(view.state()).toEqual(full);
});
