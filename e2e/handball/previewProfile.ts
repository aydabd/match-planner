const port = 4175;
const preview = `npm run preview:handball -- --port ${port} --strictPort`;
const previewMount =
	/^\/[A-Za-z0-9_-](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?\/pulls\/[1-9][0-9]*\/commits\/sha-[a-f0-9]{40}\/handball\/$/;

export function handballPreviewProfile(mount: string | undefined) {
	if (mount !== undefined && previewMount.exec(mount)?.[0] !== mount)
		throw new Error("Invalid handball preview mount");
	return {
		url: `http://localhost:${port}${mount ?? "/"}`,
		command:
			mount === undefined
				? `npm run build:handball && ${preview}`
				: `${preview} --base ${mount}`,
	};
}
