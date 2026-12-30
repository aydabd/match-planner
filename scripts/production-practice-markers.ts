export function hasPreviewPracticeMarker(content: string): boolean {
	return /Starta fiktiv övning|Ladda fiktiva exempelmatcher|Till periodslut|Till nästa byteskontroll|Fiktiva exempelmatcher|Avsluta övning|Öva med fiktiva spelare|Övningsläge – fiktiva spelare|Till halvleksslut/.test(
		content,
	);
}
