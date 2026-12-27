import {
	ATTACK_ROLES,
	assignRole,
	clearRole,
	createPlan,
	eligiblePlayers,
	isAttackRole,
	reconcilePlan,
} from "./attackingPlan.js";
import { courtCoordinate, courtDisplay } from "./courtLayout.js";
import {
	applyHandballAction,
	createHandballSession,
	type HandballAction,
	type HandballSession,
} from "./matchSession.js";
import { duration, handballView, parseOfficialTime } from "./matchView.js";
import {
	getHandballProfile,
	HANDBALL_PROFILES,
	type HandballProfile,
	type HandballProfileId,
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27,
} from "./policy.js";
import { HANDBALL_POLICY_SOURCES } from "./policySources.js";
import { playerLabel, playerName, rosterNames } from "./rosterLabels.js";

function attackingPlanControls(
	element: <T extends HTMLElement>(id: string) => T,
	getState: () => HandballSession,
	canEdit: () => boolean,
	label: (id: number) => string,
	placementsChanged: () => void,
) {
	let plan = createPlan(false);
	let signature = "";
	const toggle = element<HTMLButtonElement>("attack-toggle");
	const panel = element("attack-plan");
	const source = document.createElement("a");
	source.id = "attack-source";
	source.href = HANDBALL_POLICY_SOURCES.attackingBackground.url;
	source.target = "_blank";
	source.rel = "noopener noreferrer";
	source.textContent = "Bakgrund till anfallsroller (IHF, ny flik)";
	element("attack-source-mount").append(source);
	const player = element<HTMLSelectElement>("attack-player");
	const role = element<HTMLSelectElement>("attack-role");
	const assign = element<HTMLButtonElement>("attack-apply");
	const clear = element<HTMLButtonElement>("attack-clear");
	const message = element("attack-message");
	const roles = Object.keys(ATTACK_ROLES).filter(isAttackRole);
	role.replaceChildren(
		new Option("Välj roll", ""),
		...roles.map((id) => new Option(ATTACK_ROLES[id].label, id)),
	);
	function render() {
		const state = getState();
		const editable = canEdit();
		const eligible = eligiblePlayers(state);
		const nextSignature = JSON.stringify([
			state.lineup,
			state.goalkeeper,
			eligible.map(label),
		]);
		if (signature !== nextSignature) {
			signature = nextSignature;
			player.replaceChildren(
				new Option("Välj spelare", ""),
				...eligible.map((id) => new Option(label(id), String(id))),
			);
			role.value = "";
			message.textContent = plan.enabled
				? "Laguppställningen ändrades. Välj spelare och roll på nytt."
				: "";
		}
		toggle.textContent = plan.enabled
			? "Avaktivera och rensa anfallsplan"
			: "Aktivera anfallsplan";
		toggle.setAttribute("aria-expanded", String(plan.enabled));
		panel.hidden = !plan.enabled;
		toggle.disabled = !editable;
		player.disabled = role.disabled = !editable;
		assign.disabled = !editable || player.value === "" || role.value === "";
		clear.disabled = !editable || player.value === "";
		const assigned = new Set(Object.values(plan.placements));
		element("attack-legend").hidden = !plan.enabled;
		element("attack-roles").replaceChildren(
			...roles.map((id) => {
				const li = document.createElement("li");
				const placement = plan.placements[id];
				li.id = `court-role-${id}`;
				li.textContent = `${ATTACK_ROLES[id].label}: ${placement === undefined ? "Ej tilldelad" : label(placement)}`;
				return li;
			}),
		);
		const unassigned = eligible.filter((id) => !assigned.has(id));
		element("attack-unassigned").hidden = unassigned.length === 0;
		element("attack-unassigned").textContent =
			`Utan tilldelad position: ${unassigned.map(label).join(", ")}`;
	}
	toggle.addEventListener("click", () => {
		if (!canEdit()) return;
		plan = createPlan(!plan.enabled);
		player.value = role.value = "";
		message.textContent = "";
		placementsChanged();
	});
	player.addEventListener("change", () => {
		message.textContent = "";
		render();
	});
	role.addEventListener("change", () => {
		message.textContent = "";
		render();
	});
	assign.addEventListener("click", () => {
		if (
			!canEdit() ||
			!plan.enabled ||
			!isAttackRole(role.value) ||
			!player.value
		)
			return;
		try {
			plan = assignRole(plan, getState(), Number(player.value), role.value);
			message.textContent = "Anfallsrollen tilldelad.";
		} catch {
			message.textContent =
				"Rollen är upptagen eller spelaren är inte tillgänglig. Rensa en upptagen roll först.";
		}
		placementsChanged();
	});
	clear.addEventListener("click", () => {
		if (!canEdit() || !plan.enabled || !player.value) return;
		plan = clearRole(plan, Number(player.value));
		message.textContent = "Spelarens anfallsroll rensad.";
		placementsChanged();
	});
	return {
		render,
		layout() {
			return courtDisplay(getState(), plan);
		},
		reconcile() {
			plan = reconcilePlan(plan, getState());
		},
		reset() {
			plan = createPlan(false);
			signature = "";
			player.value = role.value = "";
			message.textContent = "";
		},
	};
}

function mount() {
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing handball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
	const rosterMode = element<HTMLSelectElement>("roster-mode");
	const nameFieldset = element<HTMLFieldSetElement>("roster-names");
	const nameFields = element("name-fields");
	let names: readonly string[] = [];
	const draft: string[] = [];
	const label = (id: number) => playerLabel(id, names);
	function renderNameFields() {
		const named = rosterMode.value === "named";
		nameFieldset.hidden = !named;
		nameFieldset.disabled = !named;
		const size = count.checkValidity() ? count.valueAsNumber : 0;
		nameFields.replaceChildren(
			...Array.from({ length: named ? size : 0 }, (_, index) => {
				const row = document.createElement("div");
				const caption = document.createElement("label");
				const input = document.createElement("input");
				input.id = `roster-name-${index + 1}`;
				caption.htmlFor = input.id;
				caption.textContent = `Namn för spelare ${index + 1}`;
				input.type = "text";
				input.autocomplete = "off";
				input.spellcheck = false;
				input.setAttribute("autocorrect", "off");
				input.autocapitalize = "none";
				input.required = true;
				input.maxLength = 40;
				input.value = draft[index] ?? "";
				input.addEventListener("input", () => {
					draft[index] = input.value;
					render();
				});
				row.append(caption, input);
				return row;
			}),
		);
	}
	function proposedNames() {
		return rosterNames(
			rosterMode.value,
			count.valueAsNumber,
			Array.from(
				{ length: count.checkValidity() ? count.valueAsNumber : 0 },
				(_, index) => draft[index] ?? "",
			),
		);
	}
	function namesPending() {
		try {
			return JSON.stringify(proposedNames()) !== JSON.stringify(names);
		} catch {
			return true;
		}
	}
	const profileChoice = element<HTMLSelectElement>("match-profile");
	const official = element<HTMLInputElement>("official-time");
	const keeper = element<HTMLSelectElement>("keeper");
	const possession = element<HTMLSelectElement>("possession");
	const exitOrder = element<HTMLSelectElement>("exit-order");
	const exception = element<HTMLSelectElement>("exception");
	const setup = element<HTMLFieldSetElement>("setup");
	const error = element("error");
	const start = element<HTMLButtonElement>("start");
	const remove = element<HTMLButtonElement>("remove");
	const controls = {
		observe: element<HTMLButtonElement>("observe"),
		stop: element<HTMLButtonElement>("stop"),
		resume: element<HTMLButtonElement>("resume"),
		education: element<HTMLButtonElement>("education"),
		correct: element<HTMLButtonElement>("correct"),
		end: element<HTMLButtonElement>("end"),
		abandon: element<HTMLButtonElement>("abandon"),
	};
	profileChoice.replaceChildren(
		...HANDBALL_PROFILES.map(
			(profile) => new Option(profile.applicability.ageClass, profile.id),
		),
	);
	profileChoice.value = HF_SYD_U11_2026_27.id;
	function setRosterBounds(profile: HandballProfile) {
		count.min = String(profile.minStartingPlayers);
		count.max = String(profile.maxRoster);
	}
	setRosterBounds(HF_SYD_U11_2026_27);
	count.value = String(HF_SYD_U11_2026_27.onCourt * 2);
	function newSession(size: number, profileId: HandballProfileId) {
		return createHandballSession(
			Array.from({ length: size }, (_, i) => i + 1),
			[],
			"unknown",
			profileId,
		);
	}
	let state = newSession(count.valueAsNumber, HF_SYD_U11_2026_27.id);
	function currentView() {
		return handballView(
			state,
			namesPending() ? Number.NaN : count.valueAsNumber,
			profileChoice.value,
		);
	}
	const attack = attackingPlanControls(
		element,
		() => state,
		() => currentView().canEdit,
		label,
		() => render(),
	);
	let outgoing: number | undefined;
	function showError(message = "", invalidOfficialTime = false) {
		if (invalidOfficialTime) official.setAttribute("aria-invalid", "true");
		else official.removeAttribute("aria-invalid");
		official.setAttribute(
			"aria-describedby",
			invalidOfficialTime ? "clock-note error" : "clock-note",
		);
		error.textContent = message;
		error.hidden = !message;
		if (message) error.focus();
	}
	function renderControls(
		view: ReturnType<typeof handballView>,
		profile: HandballProfile,
	) {
		start.disabled = !view.canStart;
		setup.disabled = !view.canSetup;
		official.disabled = !view.canObserve;
		controls.observe.disabled = !view.canStop;
		controls.stop.disabled = !view.canStop;
		controls.resume.disabled = !view.canResume;
		controls.education.disabled = !view.canEducation;
		controls.correct.disabled = !view.canObserve;
		controls.end.disabled = !view.canObserve;
		controls.abandon.disabled = !view.canAbandon;
		remove.disabled = !view.canEdit || outgoing === undefined;
		keeper.disabled = !view.canEdit;
		for (const select of [possession, exitOrder, exception])
			select.disabled = !view.canObserve;
		element("roster-notice").textContent = view.rosterPending
			? "Bekräfta matchprofil och antal spelare med Skapa lag."
			: view.canSetup && !view.canStart
				? `Välj minst ${profile.minStartingPlayers} spelare och en målvakt för matchstart.`
				: "";
	}
	function renderLineupTime() {
		const elapsed =
			state.phase === "active-half"
				? parseOfficialTime(official.value, state.profileId)
				: state.elapsedSeconds;
		element("lineup-time").textContent =
			state.phase === "active-half"
				? elapsed === undefined
					? "Ange giltig officiell tid före lagändring."
					: `Tid för lagändring: ${duration(elapsed)}`
				: "";
	}
	function render(focusId?: number) {
		const focused = document.activeElement;
		const view = currentView();
		const profile = getHandballProfile(state.profileId);
		const { district, ageClass, season, court, competition } =
			profile.applicability;
		const courtLabels = { full: "Fullstor plan" } as const;
		const competitionLabels = { "series-play": "Seriespel" } as const;
		element("profile-title").textContent = `${district} ${ageClass}`;
		element("profile-scope").textContent =
			`${competitionLabels[competition]} · ${courtLabels[court]} · ${season}`;
		element("format").textContent =
			`${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter`;
		element("half").textContent = view.half;
		element("elapsed").textContent = view.elapsed;
		element("remaining").textContent = view.remaining;
		element("status").textContent = view.status;
		element("education-tip").hidden = !view.educationDue;
		element("measured").textContent = view.measured;
		element("unknown-keeper").textContent = view.unknownGoalkeeper;
		element("quality").textContent = view.partial
			? "Delvis mätt"
			: "Mätta intervall";
		element("last-event").textContent = view.events.slice(-1)[0] ?? "";
		element("selection").textContent =
			outgoing === undefined
				? ""
				: `${label(outgoing)} vald. Välj ersättare eller ta bort.`;
		keeper.replaceChildren(
			new Option("Okänd", "unknown"),
			new Option("Tomt mål", "empty"),
			...state.lineup.map((id) => new Option(label(id), String(id))),
		);
		keeper.value = String(state.goalkeeper);
		element("keeper-status").textContent =
			`Målvakt: ${view.goalkeeperLabel}${typeof state.goalkeeper === "number" && names.length ? ` · ${names[state.goalkeeper - 1]}` : ""}`;
		const board = element("on-court");
		const bench = element("bench");
		function playerButton(id: number, onCourt: boolean) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = label(id);
			button.dataset.playerId = String(id);
			button.setAttribute(
				"aria-label",
				`${label(id)} på ${onCourt ? "plan" : "bänk"}`,
			);
			if (onCourt) button.setAttribute("aria-pressed", String(outgoing === id));
			button.disabled =
				!view.canEdit ||
				(!onCourt &&
					outgoing === undefined &&
					state.lineup.length >= profile.onCourt);
			button.addEventListener("click", () => {
				if (onCourt) {
					outgoing = outgoing === id ? undefined : id;
					render(id);
				} else {
					const lineup = state.lineup.filter((player) => player !== outgoing);
					updateLineup([...lineup, id], state.goalkeeper, id);
				}
			});
			return button;
		}
		const layout = attack.layout();
		function place(
			marker: HTMLElement,
			position: Parameters<typeof courtCoordinate>[0],
		) {
			const { x, y } = courtCoordinate(position);
			marker.dataset.position = position;
			marker.style.setProperty("--court-x", `${x}%`);
			marker.style.setProperty("--court-y", `${y}%`);
			return marker;
		}
		element("court-players").replaceChildren(
			...layout.positioned.map(({ id, position, role }) => {
				const button = playerButton(id, true);
				button.setAttribute(
					"aria-describedby",
					position === "keeper" ? "keeper-status" : `court-role-${position}`,
				);
				const number = document.createElement("span");
				number.className = "marker-number";
				number.textContent = String(id);
				const roleBadge = document.createElement("span");
				roleBadge.className = "marker-role";
				roleBadge.textContent = role;
				// Keep text tokens separated for accessible label matching, even in a grid.
				button.replaceChildren(number, " ", roleBadge);
				const name = playerName(id, names);
				button.setAttribute(
					"aria-label",
					`Spelare ${id} ${role}${name === undefined ? "" : ` ${name}`} på plan`,
				);
				if (name !== undefined) {
					const nameBadge = document.createElement("span");
					nameBadge.className = "marker-name";
					nameBadge.textContent = name;
					button.classList.add("named-marker");
					button.append(" ", nameBadge);
				}
				return place(button, position);
			}),
			...layout.emptyRoles.map((position) => {
				const marker = document.createElement("span");
				marker.className = "empty-role";
				marker.textContent = position;
				marker.setAttribute("aria-hidden", "true");
				return place(marker, position);
			}),
		);
		element("unassigned-players").replaceChildren(
			...layout.unassigned.map((id) => {
				const button = playerButton(id, true);
				button.textContent = String(id);
				return button;
			}),
		);
		element("unassigned-zone").hidden = layout.unassigned.length === 0;

		bench.replaceChildren(
			...state.players
				.filter(({ id }) => !state.lineup.includes(id))
				.map(({ id }) => playerButton(id, false)),
		);
		element("participation").replaceChildren(
			...view.players.map((player) => {
				const row = document.createElement("tr");
				const name = document.createElement("th");
				name.scope = "row";
				name.textContent = label(player.id);
				row.append(
					name,
					...[player.played, player.rest, player.goalkeeper].map((text) => {
						const cell = document.createElement("td");
						cell.textContent = text;
						return cell;
					}),
				);
				return row;
			}),
		);
		element("events").replaceChildren(
			...view.events.map((text) => {
				const li = document.createElement("li");
				li.textContent = text;
				return li;
			}),
		);
		renderControls(view, profile);
		attack.render();
		renderLineupTime();
		if (focusId !== undefined) {
			const button = [
				...board.querySelectorAll("button"),
				...bench.querySelectorAll("button"),
			].find((node) => node.dataset.playerId === String(focusId));
			if (button && !button.disabled) button.focus();
			else if (!keeper.disabled) keeper.focus();
		} else if (focused instanceof HTMLButtonElement && focused.disabled) {
			if (focused === controls.stop || focused === controls.education) {
				if (!controls.resume.disabled) controls.resume.focus();
				else element("status").focus();
			} else if (!start.disabled) start.focus();
			else if (!official.disabled) official.focus();
			else element("status").focus();
		}
	}
	function observedTime(): number | undefined {
		if (state.phase !== "active-half") return state.elapsedSeconds;
		const elapsed = parseOfficialTime(official.value, state.profileId);
		if (elapsed === undefined)
			showError(
				"Ange en giltig officiell tid inom halvleken. Vid tid utanför halvleken, avsluta ofullständig vid senast registrerad tid.",
				true,
			);
		return elapsed;
	}
	function apply(action: HandballAction, focusId?: number) {
		try {
			state = applyHandballAction(state, action);
			attack.reconcile();
		} catch {
			showError(
				"Händelsen kunde inte registreras. Kontrollera aktuell tid, laguppställning och klockstatus. Använd Korrigera klockan vid en avvikande tid.",
			);
			keeper.value = String(state.goalkeeper);
			return;
		}
		outgoing = undefined;
		showError();
		official.value = duration(state.elapsedSeconds);
		for (const select of [possession, exitOrder, exception])
			select.value = "unknown";
		render(focusId);
	}
	function triState(value: string): boolean | "unknown" {
		return value === "true" ? true : value === "false" ? false : "unknown";
	}
	function updateLineup(
		lineup: readonly number[],
		requestedKeeper: HandballSession["goalkeeper"],
		focusId?: number,
	) {
		if (!currentView().canEdit) return;
		const elapsedSeconds = observedTime();
		if (elapsedSeconds === undefined) {
			keeper.value = String(state.goalkeeper);
			return;
		}
		const goalkeeper =
			typeof requestedKeeper === "number" && !lineup.includes(requestedKeeper)
				? "unknown"
				: requestedKeeper;
		const observation: HandballSubstitutionObservation = {
			possession:
				possession.value === "own" || possession.value === "opponent"
					? possession.value
					: "unknown",
			replacedPlayerExited: triState(exitOrder.value),
			officialException: triState(exception.value),
		};
		apply(
			{ type: "set-lineup", lineup, goalkeeper, elapsedSeconds, observation },
			focusId,
		);
	}
	official.addEventListener("input", () => {
		if (official.hasAttribute("aria-invalid")) showError();
		renderLineupTime();
	});
	count.addEventListener("input", () => {
		renderNameFields();
		render();
	});
	rosterMode.addEventListener("change", () => {
		renderNameFields();
		render();
	});
	profileChoice.addEventListener("change", () => {
		if (state.phase !== "ready") {
			profileChoice.value = state.profileId;
			return;
		}
		try {
			setRosterBounds(getHandballProfile(profileChoice.value));
			renderNameFields();
			showError();
		} catch {
			showError("Välj en giltig matchprofil.");
		}
		render();
	});
	element<HTMLFormElement>("roster").addEventListener("submit", (event) => {
		event.preventDefault();
		if (
			state.phase !== "ready" ||
			!count.checkValidity() ||
			!profileChoice.checkValidity()
		)
			return;
		try {
			const profile = getHandballProfile(profileChoice.value);
			const nextNames = proposedNames();
			state = newSession(count.valueAsNumber, profile.id);
			names = nextNames;
			draft.length = count.valueAsNumber;
			if (names.length === 0) draft.length = 0;
			else
				names.forEach((name, index) => {
					draft[index] = name;
				});
			renderNameFields();
			attack.reset();
		} catch {
			showError(
				"Välj en giltig matchprofil, antal spelare och giltiga namn (1–40 tecken).",
			);
			return;
		}
		outgoing = undefined;
		showError();
		render();
	});
	start.addEventListener("click", () => {
		if (currentView().canStart)
			apply({ type: "start-half", elapsedSeconds: 0 });
	});
	function clockAction(
		type:
			| "advance-clock"
			| "resume-clock"
			| "end-half"
			| "correct-clock"
			| "stop-clock",
		reason: "other" | "education" = "other",
	) {
		const elapsedSeconds = observedTime();
		if (elapsedSeconds === undefined) return;
		apply(
			type === "stop-clock"
				? { type, reason, elapsedSeconds }
				: { type, elapsedSeconds },
		);
	}
	controls.observe.addEventListener("click", () =>
		clockAction("advance-clock"),
	);
	controls.stop.addEventListener("click", () => clockAction("stop-clock"));
	controls.resume.addEventListener("click", () => clockAction("resume-clock"));
	controls.education.addEventListener("click", () =>
		clockAction("stop-clock", "education"),
	);
	controls.correct.addEventListener("click", () =>
		clockAction("correct-clock"),
	);
	controls.end.addEventListener("click", () => clockAction("end-half"));
	controls.abandon.addEventListener("click", () =>
		apply({ type: "abandon", elapsedSeconds: state.elapsedSeconds }),
	);
	remove.addEventListener("click", () => {
		if (outgoing !== undefined)
			updateLineup(
				state.lineup.filter((id) => id !== outgoing),
				state.goalkeeper,
				outgoing,
			);
	});
	keeper.addEventListener("change", () =>
		updateLineup(
			state.lineup,
			keeper.value === "empty" || keeper.value === "unknown"
				? keeper.value
				: Number(keeper.value),
		),
	);
	render();
}
mount();
