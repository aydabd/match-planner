import { expect, it } from "vitest";

import { reserveBarSpace } from "../src/shared/board/barSpace.js";

it("reserves the measured height again whenever the bar changes size", () => {
	const reserved: string[] = [];
	const bar = { offsetHeight: 64 };
	let resize = () => {};
	reserveBarSpace(
		bar,
		{
			style: {
				setProperty: (name, value) => reserved.push(`${name}: ${value}`),
			},
		},
		(listener) => {
			resize = listener;
		},
	);
	resize();
	bar.offsetHeight = 92;
	resize();
	expect(reserved).toEqual(["--bar-space: 64px", "--bar-space: 92px"]);
});
