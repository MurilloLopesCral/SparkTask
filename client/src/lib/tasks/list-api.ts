import type { VisibleTask } from '$lib/server/tasks';
import type { TaskStatus } from './constants';

export const TABLE_PAGE_SIZE = 30;
export const KANBAN_PAGE_SIZE = 12;

export type TaskListCounts = Record<TaskStatus, number>;

export type TaskListQuery = {
	status?: TaskStatus[];
	projectId?: string;
	ownerId?: string;
	creatorId?: string;
	search?: string;
	dueAfter?: string;
	dueBefore?: string;
	finishedFrom?: string;
	finishedTo?: string;
	priority?: string;
	type?: string;
	kind?: string;
	cursor?: string | null;
	limit?: number;
	counts?: boolean;
};

export type TaskListPage = {
	tasks: VisibleTask[];
	nextCursor: string | null;
	counts?: TaskListCounts;
};

function append(params: URLSearchParams, key: string, value: string | undefined) {
	if (value) params.set(key, value);
}

export function buildTaskListSearchParams(query: TaskListQuery) {
	const params = new URLSearchParams();
	for (const status of query.status ?? []) params.append('status', status);
	append(params, 'projectId', query.projectId);
	append(params, 'ownerId', query.ownerId);
	append(params, 'creatorId', query.creatorId);
	append(params, 'search', query.search);
	append(params, 'dueAfter', query.dueAfter);
	append(params, 'dueBefore', query.dueBefore);
	append(params, 'finishedFrom', query.finishedFrom);
	append(params, 'finishedTo', query.finishedTo);
	if (query.priority && query.priority !== 'all') params.set('priority', query.priority);
	if (query.type && query.type !== 'all') params.set('type', query.type);
	if (query.kind && query.kind !== 'all') params.append('kind', query.kind);
	append(params, 'cursor', query.cursor ?? undefined);
	params.set('limit', String(query.limit ?? TABLE_PAGE_SIZE));
	if (query.counts) params.set('counts', '1');
	return params;
}

export async function fetchTaskPage(
	query: TaskListQuery,
	signal?: AbortSignal
): Promise<TaskListPage> {
	const res = await fetch(`/api/tasks?${buildTaskListSearchParams(query)}`, { signal });
	if (!res.ok) {
		throw new Error('Não foi possível carregar as tarefas.');
	}
	const data = (await res.json()) as {
		tasks?: VisibleTask[];
		nextCursor?: string | null;
		counts?: TaskListCounts;
	};
	return {
		tasks: data.tasks ?? [],
		nextCursor: data.nextCursor ?? null,
		counts: data.counts
	};
}

/** Poll/refresh: incoming is the newest page — update matches and keep older rows below. */
export function prependTaskPage(current: VisibleTask[], incoming: VisibleTask[]) {
	if (incoming.length === 0) return current;
	const incomingIds = new Set(incoming.map((task) => task.id));
	return [...incoming, ...current.filter((task) => !incomingIds.has(task.id))];
}

/** Infinite scroll: append older rows, skip ids already on screen. */
export function appendTaskPage(current: VisibleTask[], incoming: VisibleTask[]) {
	if (incoming.length === 0) return current;
	const seen = new Set(current.map((task) => task.id));
	return [...current, ...incoming.filter((task) => !seen.has(task.id))];
}
