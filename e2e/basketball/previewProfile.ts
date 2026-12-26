const port = 4174;
export function basketballBrowserTarget(previewBasePath: string | undefined) {
	const preview = `npm run preview:basketball -- --port ${port} --strictPort`;
	if (previewBasePath === undefined) {
		return {
			url: `http://localhost:${port}/`,
			command: `npm run build:basketball && ${preview}`,
		};
	}
	const mount =
		/^\/[A-Za-z0-9_-](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?\/pulls\/[1-9][0-9]*\/commits\/sha-[a-f0-9]{40}\/basketball\/$/;
	if (mount.exec(previewBasePath)?.[0] !== previewBasePath) {
		throw new Error("Invalid basketball preview mount");
	}
	return {
		url: `http://localhost:${port}${previewBasePath}`,
		command: `${preview} --base ${previewBasePath}`,
	};
}
