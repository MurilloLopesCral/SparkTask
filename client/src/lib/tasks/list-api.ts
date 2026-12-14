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

/** createdAt DESC, id DESC — same order as listVisibleTasks. */
function isOlderThanWindowTail(task: VisibleTask, tail: VisibleTask) {
	const taskAt = new Date(task.createdAt).getTime();
	const tailAt = new Date(tail.createdAt).getTime();
	if (taskAt !== tailAt) return taskAt < tailAt;
	return task.id < tail.id;
}

/**
 * Soft refresh after bump/poll: refresh rows that came back, keep scrolled rows,
 * prepend brand-new tasks, and drop first-page ghosts (deleted / no longer visible).
 */
export function softRefreshTasks(
	current: VisibleTask[],
	incoming: VisibleTask[],
	options?: { clearIfEmpty?: boolean }
) {
	if (incoming.length === 0) return options?.clearIfEmpty ? [] : current;

	const byId = new Map(incoming.map((task) => [task.id, task]));
	const currentIds = new Set(current.map((task) => task.id));
	const tail = incoming[incoming.length - 1]!;

	const kept = current.filter((task) => {
		if (byId.has(task.id)) return true;
		// Past the first-page window (loaded via infinite scroll) — keep.
		return isOlderThanWindowTail(task, tail);
	});

	const updated = kept.map((task) => byId.get(task.id) ?? task);
	const fresh = incoming.filter((task) => !currentIds.has(task.id));
	return [...fresh, ...updated];
}

/** Merge a realtime/local upsert into the in-memory list (newest-first for inserts). */
export function upsertListedTask(current: VisibleTask[], incoming: VisibleTask): VisibleTask[] {
	const without = current.filter((task) => task.id !== incoming.id);
	const prev = current.find((task) => task.id === incoming.id);
	const merged = {
		...incoming,
		executions:
			incoming.executions?.length > 0 ? incoming.executions : (prev?.executions ?? incoming.executions)
	} as VisibleTask;
	return [merged, ...without];
}

/**
 * Kanban soft-refresh can briefly yield the same id in two columns (old status
 * kept in one slice + server row in another). One row per id; newer updatedAt wins.
 */
export function dedupeTasksById(tasks: VisibleTask[]): VisibleTask[] {
	const byId = new Map<string, VisibleTask>();
	for (const task of tasks) {
		const prev = byId.get(task.id);
		if (!prev) {
			byId.set(task.id, task);
			continue;
		}
		const prevAt = new Date(prev.updatedAt).getTime();
		const nextAt = new Date(task.updatedAt).getTime();
		byId.set(task.id, nextAt >= prevAt ? task : prev);
	}
	return [...byId.values()].sort((a, b) => {
		const dt = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
		if (dt !== 0) return dt;
		return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
	});
}

/** Drop rows that no longer match the active server filters (e.g. "Somente minhas"). */
export function taskMatchesQuery(task: VisibleTask, query: TaskListQuery) {
	if (query.projectId && task.projectId !== query.projectId) return false;
	if (query.ownerId === 'unassigned') {
		if (task.ownerId) return false;
	} else if (query.ownerId && task.ownerId !== query.ownerId) {
		return false;
	}
	if (query.creatorId && task.createdBy !== query.creatorId) return false;
	if (query.priority && query.priority !== 'all' && task.priority !== query.priority) {
		return false;
	}
	if (query.type && query.type !== 'all' && task.type !== query.type) return false;
	if (query.kind && query.kind !== 'all' && task.kind !== query.kind) return false;
	if (query.status?.length && !query.status.includes(task.status as TaskStatus)) return false;
	if (query.dueAfter && (!task.dueDate || task.dueDate < query.dueAfter)) return false;
	if (query.dueBefore && (!task.dueDate || task.dueDate > query.dueBefore)) return false;
	if (query.search) {
		const needle = query.search.toLocaleLowerCase('pt-BR');
		const hay = `${task.title}\n${task.description ?? ''}`.toLocaleLowerCase('pt-BR');
		if (!hay.includes(needle)) return false;
	}
	return true;
}

/** Infinite scroll: append older rows, skip ids already on screen. */
export function appendTaskPage(current: VisibleTask[], incoming: VisibleTask[]) {
	if (incoming.length === 0) return current;
	const seen = new Set(current.map((task) => task.id));
	return [...current, ...incoming.filter((task) => !seen.has(task.id))];
}
