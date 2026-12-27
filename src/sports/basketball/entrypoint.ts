import { createBasketballController } from "./clockController.js";
import type { BasketballAction } from "./matchSession.js";
import { basketballProfileView, basketballView } from "./matchView.js";
import {
	BASKETBALL_PROFILES,
	type BasketballProfile,
	basketballProfile,
	EASY_BASKET_ORANGE_U11,
} from "./policy.js";
import { playerLabel, rosterLabels } from "./rosterLabels.js";

import {
	applySchematicDraft,
	disabledSchematicPlan,
	enableSchematicPlan,
	reconcileSchematicPlan,
	type SchematicPlan,
	schematicSpots,
} from "./schematicPlan.js";

function mount() {
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing basketball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
	const labelMode = element<HTMLSelectElement>("roster-label-mode");
	const nameFields = element("roster-names");
	labelMode.value = "numbered";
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
	const unassignedPlayers = element("unassigned-players");
	const unassignedPanel = element("unassigned-panel");
	const courtEnclosure = element("court-enclosure");
	const courtMarkings = element("court-markings");
	const attackDirection = element("attack-direction");
	const courtFormat = element("court-format");
	const bench = element("bench");
	const courtPurpose = element("court-purpose");
	const planToggle = element<HTMLButtonElement>("plan-toggle");
	const planRuleSource = element("plan-rule-source");
	const planDetails = element("plan-details");
	const planMarkers = element("plan-markers");
	const planList = element("plan-list");
	const planForm = element<HTMLFormElement>("plan-form");
	const planDraft = element<HTMLFieldSetElement>("plan-draft");
	const planApply = element<HTMLButtonElement>("plan-apply");
	const planStatus = element("plan-status");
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
	let plan: SchematicPlan = disabledSchematicPlan;
	let draftBase: SchematicPlan = plan;
	let draftControls: readonly { player: number; select: HTMLSelectElement }[] =
		[];
	let planLocked = false;
	let lastElapsed = "";
	let confirmedLabels: ReadonlyMap<number, string> = new Map();
	let nameInputs: HTMLInputElement[] = [];

	function label(id: number) {
		return playerLabel(confirmedLabels, id);
	}
	function eventLabel(id: number) {
		return confirmedLabels.size === 0 ? String(id) : label(id);
	}
	function draftLabels() {
		return rosterLabels(
			labelMode.value,
			count.valueAsNumber,
			nameInputs.map((input) => input.value),
		);
	}
	function labelsPending(next = draftLabels()) {
		if (controller.read().phase !== "ready") return false;
		return (
			!next ||
			next.size !== confirmedLabels.size ||
			[...next].some(([id, name]) => confirmedLabels.get(id) !== name)
		);
	}
	function paintNameInputs() {
		const named = labelMode.value === "named";
		nameFields.hidden = !named;
		if (!named) {
			nameInputs = [];
			nameFields.replaceChildren();
			return;
		}
		const size = count.valueAsNumber;
		if (!Number.isInteger(size) || size < 1 || size > maxParticipants) return;
		while (nameInputs.length > size) {
			nameInputs.pop()?.parentElement?.remove();
		}
		for (let index = nameInputs.length; index < size; index++) {
			const id = index + 1;
			const field = document.createElement("div");
			const label = document.createElement("label");
			const input = document.createElement("input");
			input.type = "text";
			input.id = `roster-name-${id}`;
			input.required = true;
			input.maxLength = 40;
			input.autocomplete = "off";
			input.spellcheck = false;
			input.setAttribute("autocorrect", "off");
			input.setAttribute("autocapitalize", "none");
			label.htmlFor = input.id;
			label.textContent = `Namn för spelare ${id}`;
			input.addEventListener("input", () => paintClock());
			field.append(label, input);
			nameFields.append(field);
			nameInputs.push(input);
		}
	}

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
		const rules = profile.sources.easyBasketRules;
		const ruleLink = document.createElement("a");
		ruleLink.href = rules.url;
		ruleLink.target = "_blank";
		ruleLink.rel = "noopener noreferrer";
		ruleLink.textContent = `SBBF:s Easy Basket-regler: ${rules.defenceQuotation}`;
		planRuleSource.replaceChildren(ruleLink);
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
		const nextLabels = draftLabels();
		const pendingLabels = labelsPending(nextLabels);
		start.disabled = !view.canStart || pendingLabels;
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
		} else if (view.rosterPending && !count.validity.valid) {
			notice = "Bekräfta antalet spelare med Skapa lag före matchstart.";
		} else if (pendingLabels && !nextLabels) {
			notice = "Ange ett namn med 1–40 tecken för varje spelare.";
		} else if (view.rosterPending) {
			notice = "Bekräfta antalet spelare med Skapa lag före matchstart.";
		} else if (pendingLabels) {
			notice = "Bekräfta spelarnamnen med Skapa lag före matchstart.";
		}
		setText(rosterNotice, notice);
		if (force || view.elapsed !== lastElapsed) {
			participation.replaceChildren(
				...view.players.map((player) => {
					const row = document.createElement("tr");
					const name = document.createElement("th");
					name.scope = "row";
					name.textContent = label(player.id);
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
	function paintPlan() {
		const locked = controller.read().phase === "complete";
		planToggle.disabled = locked;
		if (draftBase === plan && planLocked === locked) return;
		planLocked = locked;
		draftBase = plan;
		planToggle.setAttribute("aria-pressed", String(plan.enabled));
		planDetails.hidden = !plan.enabled;
		courtEnclosure.dataset.plan = String(plan.enabled);
		attackDirection.hidden = !plan.enabled;
		planDraft.disabled = locked;
		planApply.disabled = locked;
		setText(
			courtPurpose,
			plan.enabled
				? "Anfall mot korgen upptill. Placeringarna är tränarens egen planering, inte faktiska positioner."
				: "Visar vilka som spelar, inte deras positioner. Välj spelare i gruppen på planen.",
		);
		planDraft.replaceChildren();
		draftControls = [];
		if (!plan.enabled) return;
		const placements = plan.placements;
		draftControls = plan.lineup.map((player) => {
			const placement = placements.find((item) => item.player === player);
			const field = document.createElement("div");
			const fieldLabel = document.createElement("label");
			fieldLabel.textContent =
				confirmedLabels.size === 0
					? `Placering för spelare ${player}`
					: `Placering för ${label(player)}`;
			const select = document.createElement("select");
			select.id = `plan-position-${player}`;
			fieldLabel.htmlFor = select.id;
			select.add(new Option("Ej placerad", ""));
			for (const [spot, name] of Object.entries(schematicSpots))
				select.add(new Option(name, spot));
			select.value = placement?.spot ?? "";
			field.append(fieldLabel, select);
			planDraft.append(field);
			return { player, select };
		});
	}
	planToggle.addEventListener("click", () => {
		const state = controller.read();
		if (state.phase === "complete") return;
		plan = plan.enabled
			? disabledSchematicPlan
			: enableSchematicPlan(state.lineup);
		setText(
			planStatus,
			plan.enabled
				? "Placeringar aktiverade."
				: "Placeringar avstängda och rensade.",
		);
		paintPlan();
		paintLineup();
	});
	planForm.addEventListener("submit", (event) => {
		event.preventDefault();
		if (controller.read().phase === "complete") return;
		try {
			plan = applySchematicDraft(
				plan,
				draftBase,
				draftControls
					.filter(({ select }) => select.value !== "")
					.map(({ player, select }) => ({ player, spot: select.value })),
			);
			setText(planStatus, "Placeringar bekräftade.");
			paintPlan();
			paintLineup();
		} catch {
			setText(
				planStatus,
				"Placeringarna kunde inte bekräftas. Välj högst en spelare per plats.",
			);
		}
	});
	function paintLineup(focusId?: number) {
		const state = controller.read();
		const view = basketballView(state, null, eventLabel);
		const current = state.lineup;
		function playerButton(id: number, onCourt: boolean) {
			const button = document.createElement("button");
			button.type = "button";
			const name = confirmedLabels.get(id);
			const badge = document.createElement("span");
			badge.className = "player-badge";
			badge.setAttribute("aria-hidden", "true");
			badge.textContent = String(id);
			button.append(badge);
			if (name !== undefined) {
				const caption = document.createElement("span");
				caption.className = "player-name";
				caption.textContent = name;
				// Flex spacing alone does not separate text tokens in the DOM.
				button.append(" ", caption);
			}
			button.setAttribute(
				"aria-label",
				name !== undefined
					? `Spelare ${id}: ${name} på ${onCourt ? "plan" : "bänk"}`
					: `${label(id)} på ${onCourt ? "plan" : "bänk"}`,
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
		const assigned: HTMLButtonElement[] = [];
		const unassigned: HTMLButtonElement[] = [];
		// Render only committed placements for actual on-court identities.
		for (const spot of Object.keys(schematicSpots)) {
			const placement = plan.enabled
				? plan.placements.find((item) => item.spot === spot)
				: undefined;
			const player = courtButtons.find(([id]) => id === placement?.player);
			if (!player || !placement) continue;
			const [id, button] = player;
			button.dataset.spot = placement.spot;
			const location = schematicSpots[placement.spot];
			const name = confirmedLabels.get(id);
			button.setAttribute(
				"aria-label",
				name === undefined
					? `Spelare ${id} ${location} på plan`
					: `Spelare ${id}: ${name} ${location} på plan`,
			);
			const position = document.createElement("span");
			position.className = "player-position";
			// The same full location is included in the accessible name.
			position.setAttribute("aria-hidden", "true");
			position.textContent = location;
			button.append(" ", position);
			assigned.push(button);
		}
		const showLegend = plan.enabled || confirmedLabels.size > 0;
		const legend: HTMLLIElement[] = [];
		for (const [id, button] of courtButtons) {
			if (!button.dataset.spot) {
				unassigned.push(button);
			}
			if (showLegend) {
				const placement = plan.enabled
					? plan.placements.find((item) => item.player === id)
					: undefined;
				const text = document.createElement("li");
				text.id = `plan-entry-${id}`;
				text.textContent = `${label(id)}: ${placement ? schematicSpots[placement.spot] : "Ej placerad"}`;
				button.setAttribute("aria-describedby", text.id);
				legend.push(text);
			}
		}
		planList.hidden = !showLegend;
		planList.setAttribute(
			"aria-label",
			plan.enabled ? "Bekräftade placeringar" : "Spelare på plan",
		);
		planList.replaceChildren(...legend);
		unassignedPanel.hidden = unassigned.length === 0;
		planMarkers.replaceChildren(...assigned);
		unassignedPlayers.replaceChildren(...unassigned);
		bench.replaceChildren(...benchButtons.map(([, button]) => button));
		setText(
			selection,
			!view.canEdit
				? "Laguppställningen är låst."
				: outgoing === undefined
					? "Välj en spelare på plan."
					: `${label(outgoing)} vald. Välj en avbytare.`,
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
				(!basketballView(controller.read(), proposal()).canStart ||
					labelsPending())
			)
				return;
			const next = controller.dispatch(action);
			const reconciled = reconcileSchematicPlan(plan, next.lineup);
			if (reconciled !== plan) {
				plan = reconciled;
				setText(
					planStatus,
					"Laguppställningen ändrades. Bekräftade placeringar för kvarvarande spelare behölls; övriga ändringar rensades.",
				);
			}
			paintPlan();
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
		const nextLabels = draftLabels();
		if (
			!basketballView(controller.read(), null).canSetup ||
			!profile ||
			!nextLabels ||
			!Number.isInteger(size) ||
			size < profile.onCourt ||
			size > maxParticipants
		)
			return;
		controller = newController(size, profile);
		confirmedLabels = nextLabels;
		plan = disabledSchematicPlan;
		setText(planStatus, "");
		paintPlan();
		outgoing = undefined;
		paintSetup();
		paintLineup();
	});
	profileChoice.addEventListener("change", () => {
		paintSetup();
		paintClock();
	});
	count.addEventListener("input", () => {
		paintNameInputs();
		paintClock();
	});
	labelMode.addEventListener("change", () => {
		paintNameInputs();
		paintClock();
	});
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
