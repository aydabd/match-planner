import { createBasketballController } from "./clockController.js";
import type { BasketballAction } from "./matchSession.js";
import { basketballView } from "./matchView.js";
import { EASY_BASKET_ORANGE_U11 as profile } from "./policy.js";

function mount() {
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing basketball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
	const maxParticipants = 20; // UI capacity, not a competition rule.
	count.min = String(profile.onCourt);
	count.max = String(maxParticipants);
	count.value = String(profile.onCourt * 2);
	element("format").textContent =
		`${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter`;
	const form = element<HTMLFormElement>("roster");
	const setup = element<HTMLFieldSetElement>("setup");
	const rosterNotice = element("roster-notice");
	const elapsed = element("elapsed");
	const remaining = element("remaining");
	const period = element("period");
	const status = element("status");
	const selection = element("selection");
	const lastEvent = element("last-event");
	const court = element("on-court");
	const bench = element("bench");
	const participation = element("participation");
	const substitutions = element("substitutions");
	const start = element<HTMLButtonElement>("start");
	const stop = element<HTMLButtonElement>("stop");
	const resume = element<HTMLButtonElement>("resume");
	const end = element<HTMLButtonElement>("end");

	function newController(size: number) {
		const roster = Array.from({ length: size }, (_, i) => i + 1);
		return createBasketballController(
			roster,
			roster.slice(0, profile.onCourt),
			() => performance.now(),
			profile.id,
		);
	}
	let controller = newController(count.valueAsNumber);
	let outgoing: number | undefined;
	let lastElapsed = "";

	function setText(node: HTMLElement, value: string) {
		if (node.textContent !== value) node.textContent = value;
	}
	function paintClock(force = false) {
		const view = basketballView(controller.read(), count.valueAsNumber);
		setText(elapsed, view.elapsed);
		setText(remaining, view.remaining);
		setText(period, view.period);
		setText(status, view.status);
		start.disabled = !view.canStart;
		stop.disabled = !view.canStop;
		resume.disabled = !view.canResume;
		end.disabled = !view.canEnd;
		setup.disabled = !view.canSetup;
		setText(
			rosterNotice,
			view.rosterPending
				? "Bekräfta antalet spelare med Skapa lag före matchstart."
				: "",
		);
		if (force || view.elapsed !== lastElapsed) {
			participation.replaceChildren(
				...view.players.map((player) => {
					const row = document.createElement("tr");
					const name = document.createElement("th");
					name.scope = "row";
					name.textContent = `Spelare ${player.id}`;
					const played = document.createElement("td");
					played.textContent = player.played;
					const rest = document.createElement("td");
					rest.textContent = player.rest;
					row.append(name, played, rest);
					return row;
				}),
			);
			lastElapsed = view.elapsed;
		}
	}
	function paintLineup(focusId?: number) {
		const state = controller.read();
		const view = basketballView(state);
		const current = state.lineup;
		function playerButton(id: number, onCourt: boolean) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = `Spelare ${id}`;
			button.setAttribute(
				"aria-label",
				`Spelare ${id} på ${onCourt ? "plan" : "bänk"}`,
			);
			if (onCourt) button.setAttribute("aria-pressed", String(outgoing === id));
			button.disabled = !view.canEdit || (!onCourt && outgoing === undefined);
			button.addEventListener("click", () => {
				if (onCourt) {
					outgoing = outgoing === id ? undefined : id;
					paintLineup(id);
				} else if (outgoing !== undefined) {
					const lineup = current.map((player) =>
						player === outgoing ? id : player,
					);
					dispatch({ type: "set-lineup", lineup }, id);
				}
			});
			return [id, button] as const;
		}
		const courtButtons = current.map((id) => playerButton(id, true));
		const benchButtons = state.players
			.filter((p) => !current.includes(p.id))
			.map((p) => playerButton(p.id, false));
		court.replaceChildren(...courtButtons.map(([, button]) => button));
		bench.replaceChildren(...benchButtons.map(([, button]) => button));
		setText(
			selection,
			!view.canEdit
				? "Laguppställningen är låst."
				: outgoing === undefined
					? "Välj en spelare på plan."
					: `Spelare ${outgoing} vald. Välj en avbytare.`,
		);
		if (focusId !== undefined)
			[...courtButtons, ...benchButtons]
				.find(([id]) => id === focusId)?.[1]
				.focus();
		setText(lastEvent, view.events[view.events.length - 1] ?? "");
		substitutions.replaceChildren(
			...view.events.map((event) => {
				const li = document.createElement("li");
				li.textContent = event;
				return li;
			}),
		);
		paintClock(true);
	}
	function showError() {
		setText(status, "Matchen kunde inte uppdateras. Kontrollera matchtiden.");
	}
	function dispatch(
		action: Exclude<BasketballAction, { type: "advance-clock" }>,
		focusId?: number,
	) {
		try {
			if (
				action.type === "start-period" &&
				!basketballView(controller.read(), count.valueAsNumber).canStart
			)
				return;
			controller.dispatch(action);
			outgoing = undefined;
			paintLineup(focusId);
		} catch {
			showError();
		}
	}
	form.addEventListener("submit", (event) => {
		event.preventDefault();
		const size = count.valueAsNumber;
		if (
			!basketballView(controller.read()).canSetup ||
			!Number.isInteger(size) ||
			size < profile.onCourt ||
			size > maxParticipants
		)
			return;
		controller = newController(size);
		outgoing = undefined;
		paintLineup();
	});
	count.addEventListener("input", () => paintClock());
	start.addEventListener("click", () => dispatch({ type: "start-period" }));
	stop.addEventListener("click", () => dispatch({ type: "stop-clock" }));
	resume.addEventListener("click", () => dispatch({ type: "resume-clock" }));
	end.addEventListener("click", () => dispatch({ type: "end-period" }));
	paintLineup();
	window.setInterval(() => {
		try {
			paintClock();
		} catch {
			showError();
		}
	}, 250);
}

mount();
