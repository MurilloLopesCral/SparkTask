import type { VisibleTask } from '$lib/server/tasks';

/** Bumped after task mutations so the tasks page can refetch without a full SSR payload. */
let epoch = $state(0);

/** In-place list edits applied before/without waiting for the soft refresh. */
let patches = $state<TaskListPatch[]>([]);

export type TaskListPatch =
	| { type: 'update'; id: string; fields: Partial<VisibleTask> }
	| { type: 'upsert'; task: VisibleTask }
	| { type: 'remove'; id: string };

export function taskListEpoch() {
	return epoch;
}

export function bumpTaskList() {
	epoch += 1;
}

export function patchTaskList(patch: TaskListPatch) {
	patches = [...patches, patch];
}

export function taskListPatches() {
	return patches;
}

export function takeTaskListPatches() {
	const pending = patches;
	patches = [];
	return pending;
}
