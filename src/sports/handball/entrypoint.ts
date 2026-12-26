import {
	applyHandballAction,
	createHandballSession,
	type HandballAction,
	type HandballSession,
} from "./matchSession.js";
import { duration, handballView, parseOfficialTime } from "./matchView.js";
import {
	type HandballSubstitutionObservation,
	HF_SYD_U11_2026_27 as profile,
} from "./policy.js";

function mount() {
	function element<T extends HTMLElement>(id: string): T {
		const node = document.querySelector<T>(`#${id}`);
		if (!node) throw new Error(`Missing handball element: ${id}`);
		return node;
	}
	const count = element<HTMLInputElement>("count");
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
	count.min = String(profile.minStartingPlayers);
	count.max = String(profile.maxRoster);
	count.value = String(profile.onCourt * 2);
	element("format").textContent =
		`${profile.onCourt} mot ${profile.onCourt} · ${profile.periods} × ${profile.periodSeconds / 60} minuter`;
	function newSession(size: number) {
		return createHandballSession(
			Array.from({ length: size }, (_, i) => i + 1),
			[],
			"unknown",
			profile.id,
		);
	}
	let state = newSession(count.valueAsNumber);
	let outgoing: number | undefined;
	function showError(message = "") {
		error.textContent = message;
		error.hidden = !message;
		if (message) error.focus();
	}
	function renderControls(view: ReturnType<typeof handballView>) {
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
			? "Bekräfta antalet spelare med Skapa lag."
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
		const view = handballView(state, count.valueAsNumber);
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
				: `Spelare ${outgoing} vald. Välj ersättare eller ta bort.`;
		keeper.replaceChildren(
			new Option("Okänd", "unknown"),
			new Option("Tomt mål", "empty"),
			...state.lineup.map((id) => new Option(`Spelare ${id}`, String(id))),
		);
		keeper.value = String(state.goalkeeper);
		const board = element("on-court");
		const bench = element("bench");
		function playerButton(id: number, onCourt: boolean) {
			const button = document.createElement("button");
			button.type = "button";
			button.textContent = `Spelare ${id}`;
			button.setAttribute(
				"aria-label",
				`Spelare ${id} på ${onCourt ? "plan" : "bänk"}`,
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
		board.replaceChildren(...state.lineup.map((id) => playerButton(id, true)));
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
				name.textContent = `Spelare ${player.id}`;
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
		renderControls(view);
		renderLineupTime();
		if (focusId !== undefined) {
			const button = [
				...board.querySelectorAll("button"),
				...bench.querySelectorAll("button"),
			].find(
				(node) =>
					node.getAttribute("aria-label") === `Spelare ${focusId} på plan` ||
					node.getAttribute("aria-label") === `Spelare ${focusId} på bänk`,
			);
			button?.focus({ preventScroll: true });
		}
	}
	function observedTime(): number | undefined {
		if (state.phase !== "active-half") return state.elapsedSeconds;
		const elapsed = parseOfficialTime(official.value, state.profileId);
		if (elapsed === undefined)
			showError(
				"Ange en giltig officiell tid inom halvleken. Vid tid utanför halvleken, avsluta ofullständig vid senast registrerad tid.",
			);
		return elapsed;
	}
	function apply(action: HandballAction, focusId?: number) {
		try {
			state = applyHandballAction(state, action);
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
		if (!handballView(state, count.valueAsNumber).canEdit) return;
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
	official.addEventListener("input", renderLineupTime);
	count.addEventListener("input", () => render());
	element<HTMLFormElement>("roster").addEventListener("submit", (event) => {
		event.preventDefault();
		if (state.phase !== "ready" || !count.checkValidity()) return;
		state = newSession(count.valueAsNumber);
		outgoing = undefined;
		showError();
		render();
	});
	start.addEventListener("click", () => {
		if (handballView(state, count.valueAsNumber).canStart)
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
