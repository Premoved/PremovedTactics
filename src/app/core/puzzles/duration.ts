/** 0:42, 12:05, 3h 07m: a time spent solving, as History and the leaderboard show it. */
export function formatDuration(ms: number): string {
	const seconds = Math.round(ms / 1000);
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = seconds % 60;
	if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
	return `${minutes}:${String(rest).padStart(2, '0')}`;
}
