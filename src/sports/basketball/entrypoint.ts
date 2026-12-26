import { createBasketballController } from "./clockController.js";
import type { BasketballAction } from "./matchSession.js";
import { basketballProfileView, basketballView } from "./matchView.js";
import {
	BASKETBALL_PROFILES,
	type BasketballProfile,
	basketballProfile,
	EASY_BASKET_ORANGE_U11,
} from "./policy.js";

function mount() {
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing basketball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
	const maxParticipants = 20; // UI capacity, not a competition rule.
	const profileChoice = element<HTMLSelectElement>("profile");
	const profileTitle = element("profile-title");
	const profileFormat = element("format");
	const profileScope = element("profile-scope");
	const profileProposal = element("profile-proposal");
	for (const profile of BASKETBALL_PROFILES) {
		profileChoice.add(
			new Option(basketballProfileView(profile).title, profile.id),
		);
	}
	profileChoice.value = EASY_BASKET_ORANGE_U11.id;
	count.max = String(maxParticipants);
	count.value = String(EASY_BASKET_ORANGE_U11.onCourt * 2);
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
	const courtMarkings = element("court-markings");
	const courtFormat = element("court-format");
	const bench = element("bench");
	const participation = element("participation");
	const substitutions = element("substitutions");
	const start = element<HTMLButtonElement>("start");
	const stop = element<HTMLButtonElement>("stop");
	const resume = element<HTMLButtonElement>("resume");
	const end = element<HTMLButtonElement>("end");
	const clockButtons = [start, stop, resume, end];

	function newController(size: number, profile: BasketballProfile) {
		const roster = Array.from({ length: size }, (_, i) => i + 1);
		return createBasketballController(
			roster,
			roster.slice(0, profile.onCourt),
			() => performance.now(),
			profile.id,
		);
	}
	let controller = newController(count.valueAsNumber, EASY_BASKET_ORANGE_U11);
	let outgoing: number | undefined;
	let lastElapsed = "";

	function setText(node: HTMLElement, value: string) {
		if (node.textContent !== value) node.textContent = value;
	}
	function proposal() {
		return { rosterSize: count.valueAsNumber, profileId: profileChoice.value };
	}
	function proposedProfile() {
		try {
			return basketballProfile(profileChoice.value);
		} catch {
			return undefined;
		}
	}
	function paintSetup() {
		const profile = basketballProfile(controller.read().profileId);
		const display = basketballProfileView(profile);
		setText(profileTitle, display.title);
		setText(profileFormat, display.format);
		setText(profileScope, display.scope);
		courtMarkings.dataset.format = display.courtFormat;
		setText(courtFormat, display.courtLabel);
		const next = proposedProfile();
		if (next) count.min = String(next.onCourt);
		const proposed =
			next && next.id !== profile.id ? basketballProfileView(next) : undefined;
		setText(
			profileProposal,
			proposed
				? `Förslag: ${proposed.title} · ${proposed.format}. ${proposed.scope}`
				: "",
		);
	}
	function paintClock(force = false) {
		const view = basketballView(controller.read(), proposal());
		setText(elapsed, view.elapsed);
		setText(remaining, view.remaining);
		setText(period, view.period);
		setText(status, view.status);
		const focused = document.activeElement;
		start.disabled = !view.canStart;
		stop.disabled = !view.canStop;
		resume.disabled = !view.canResume;
		end.disabled = !view.canEnd;
		setup.disabled = !view.canSetup;
		if (clockButtons.some((button) => button === focused && button.disabled))
			(clockButtons.find((button) => !button.disabled) ?? status).focus();
		let notice = "";
		if (view.profilePending) {
			notice = proposedProfile()
				? "Bekräfta matchprofilen med Skapa lag före matchstart."
				: "Välj en stödd matchprofil.";
		} else if (view.rosterPending) {
			notice = "Bekräfta antalet spelare med Skapa lag före matchstart.";
		}
		setText(rosterNotice, notice);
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
		const view = basketballView(state, null);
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
				!basketballView(controller.read(), proposal()).canStart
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
		const profile = proposedProfile();
		if (
			!basketballView(controller.read(), null).canSetup ||
			!profile ||
			!Number.isInteger(size) ||
			size < profile.onCourt ||
			size > maxParticipants
		)
			return;
		controller = newController(size, profile);
		outgoing = undefined;
		paintSetup();
		paintLineup();
	});
	profileChoice.addEventListener("change", () => {
		paintSetup();
		paintClock();
	});
	count.addEventListener("input", () => paintClock());
	start.addEventListener("click", () => dispatch({ type: "start-period" }));
	stop.addEventListener("click", () => dispatch({ type: "stop-clock" }));
	resume.addEventListener("click", () => dispatch({ type: "resume-clock" }));
	end.addEventListener("click", () => dispatch({ type: "end-period" }));
	paintSetup();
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
