/** Bumped after task mutations so the tasks page can refetch without a full SSR payload. */
let epoch = $state(0);

export function taskListEpoch() {
	return epoch;
}

export function bumpTaskList() {
	epoch += 1;
}
