import { and, count, desc, eq, gte, ilike, inArray, isNull, lt, lte, or, sql, type SQL } from 'drizzle-orm';
import { db } from './db';
import {
	groupMember,
	project,
	task,
	user,
	type taskKindEnum,
	type taskPriorityEnum,
	type taskStatusEnum,
	type taskTypeEnum
} from './db/schema';

const TZ = sql.raw("'America/Sao_Paulo'");

export interface TaskFilters {
	status?: (typeof taskStatusEnum.enumValues)[number][];
	priority?: (typeof taskPriorityEnum.enumValues)[number][];
	type?: (typeof taskTypeEnum.enumValues)[number][];
	kind?: (typeof taskKindEnum.enumValues)[number][];
	projectId?: string;
	/** UUID, or `'unassigned'` for tarefas sem responsável. */
	ownerId?: string;
	creatorId?: string;
	search?: string;
	dueBefore?: string;
	dueAfter?: string;
	finishedFrom?: string;
	finishedTo?: string;
	/** When set, returns at most this many rows (callers that need a page pass this). */
	limit?: number;
	/** Opaque `createdAtISO|id` from the previous page (createdAt DESC). */
	cursor?: string;
}

export const TASK_LIST_MAX_LIMIT = 100;

export async function getVisibleGroupIds(userId: string) {
	const memberships = await db
		.select({ groupId: groupMember.groupId })
		.from(groupMember)
		.where(eq(groupMember.memberId, userId));

	return memberships.map((m) => m.groupId);
}

async function getVisibleProjectIds(userId: string) {
	const groupIds = await getVisibleGroupIds(userId);
	if (groupIds.length === 0) return [];

	const projects = await db
		.select({ id: project.id })
		.from(project)
		.where(inArray(project.groupId, groupIds));
	return projects.map((p) => p.id);
}

function parseTaskCursor(cursor: string | undefined) {
	if (!cursor) return null;
	const sep = cursor.indexOf('|');
	if (sep < 1) return null;
	const createdAt = new Date(cursor.slice(0, sep));
	const id = cursor.slice(sep + 1);
	if (Number.isNaN(createdAt.getTime()) || !id) return null;
	return { createdAt, id };
}

export function encodeTaskCursor(row: { createdAt: Date; id: string }) {
	return `${row.createdAt.toISOString()}|${row.id}`;
}

function buildTaskFilterConditions(projectIds: string[], filters: TaskFilters): SQL[] {
	const conditions: SQL[] = [inArray(task.projectId, projectIds)];

	if (filters.projectId) conditions.push(eq(task.projectId, filters.projectId));
	if (filters.ownerId === 'unassigned') conditions.push(isNull(task.ownerId));
	else if (filters.ownerId) conditions.push(eq(task.ownerId, filters.ownerId));
	if (filters.creatorId) conditions.push(eq(task.createdBy, filters.creatorId));
	if (filters.status?.length) conditions.push(inArray(task.status, filters.status));
	if (filters.priority?.length) conditions.push(inArray(task.priority, filters.priority));
	if (filters.type?.length) conditions.push(inArray(task.type, filters.type));
	if (filters.kind?.length) conditions.push(inArray(task.kind, filters.kind));
	if (filters.search) {
		const term = `%${escapeIlikePattern(filters.search.trim())}%`;
		conditions.push(or(ilike(task.title, term), ilike(task.description, term))!);
	}
	if (filters.dueAfter) conditions.push(gte(task.dueDate, filters.dueAfter));
	if (filters.dueBefore) conditions.push(lte(task.dueDate, filters.dueBefore));
	if (filters.finishedFrom) {
		conditions.push(
			gte(sql`((${task.finishedAt} AT TIME ZONE ${TZ})::date)`, filters.finishedFrom)
		);
	}
	if (filters.finishedTo) {
		conditions.push(
			lte(sql`((${task.finishedAt} AT TIME ZONE ${TZ})::date)`, filters.finishedTo)
		);
	}

	const cursor = parseTaskCursor(filters.cursor);
	if (cursor) {
		conditions.push(
			or(
				lt(task.createdAt, cursor.createdAt),
				and(eq(task.createdAt, cursor.createdAt), lt(task.id, cursor.id))
			)!
		);
	}

	return conditions;
}

/** Every filter provided is combined with AND — callers stack as many as they need. */
export async function getVisibleTasks(userId: string, filters: TaskFilters = {}) {
	const projectIds = await getVisibleProjectIds(userId);
	if (projectIds.length === 0) return [];

	const conditions = buildTaskFilterConditions(projectIds, filters);
	const limit = filters.limit
		? Math.min(Math.max(filters.limit, 1), TASK_LIST_MAX_LIMIT)
		: undefined;

	return db.query.task.findMany({
		where: and(...conditions),
		orderBy: [desc(task.createdAt), desc(task.id)],
		...(limit ? { limit } : {}),
		with: {
			project: { columns: { id: true, name: true, groupId: true, image: true } },
			version: { columns: { id: true, label: true, title: true, sortOrder: true } },
			owner: { columns: { id: true, name: true, email: true, image: true } },
			creator: { columns: { id: true, name: true, email: true, image: true } },
			files: {
				columns: { id: true, name: true, size: true, assetUrl: true, resourceType: true },
				orderBy: (file, { desc: d }) => [d(file.createdAt)]
			},
			executions: {
				where: (execution, { and: a, eq: e, isNull: n }) =>
					a(e(execution.userId, userId), n(execution.endedAt)),
				orderBy: (execution, { desc: d }) => [d(execution.startedAt)],
				limit: 1,
				columns: { id: true, startedAt: true, userId: true }
			}
		}
	});
}

export type VisibleTask = Awaited<ReturnType<typeof getVisibleTasks>>[number];

export async function listVisibleTasks(userId: string, filters: TaskFilters = {}) {
	const limit = Math.min(Math.max(filters.limit ?? 30, 1), TASK_LIST_MAX_LIMIT);
	const rows = await getVisibleTasks(userId, { ...filters, limit: limit + 1 });
	const hasMore = rows.length > limit;
	const tasks = hasMore ? rows.slice(0, limit) : rows;
	const last = tasks.at(-1);
	return {
		tasks,
		nextCursor: hasMore && last ? encodeTaskCursor(last) : null
	};
}

export async function countVisibleTasksByStatus(userId: string, filters: TaskFilters = {}) {
	const projectIds = await getVisibleProjectIds(userId);
	const empty = {
		not_started: 0,
		in_progress: 0,
		stand_by: 0,
		pending_validation: 0,
		done: 0,
		cancelled: 0
	} as Record<(typeof taskStatusEnum.enumValues)[number], number>;
	if (projectIds.length === 0) return empty;

	const { status: _status, limit: _limit, cursor: _cursor, ...rest } = filters;
	const conditions = buildTaskFilterConditions(projectIds, rest);
	const rows = await db
		.select({ status: task.status, n: count() })
		.from(task)
		.where(and(...conditions))
		.groupBy(task.status);

	for (const row of rows) empty[row.status] = Number(row.n);
	return empty;
}

/** Escape `%`, `_` and `\` so user input is matched literally in ILIKE. */
function escapeIlikePattern(value: string) {
	return value.replace(/[\\%_]/g, '\\$&');
}

export async function getVisibleProjects(userId: string) {
	const projectIds = await getVisibleProjectIds(userId);
	if (projectIds.length === 0) return [];

	return db.query.project.findMany({
		where: inArray(project.id, projectIds),
		columns: { id: true, name: true, groupId: true },
		with: {
			versions: {
				columns: { id: true, label: true, sortOrder: true },
				orderBy: (v, { asc }) => [asc(v.sortOrder)]
			}
		}
	});
}

/** Members of every group the caller belongs to — used to populate "responsável" pickers. */
export async function getVisibleGroupMembers(userId: string) {
	const groupIds = await getVisibleGroupIds(userId);
	if (groupIds.length === 0) return [];

	return db
		.select({
			groupId: groupMember.groupId,
			id: user.id,
			name: user.name,
			email: user.email,
			image: user.image
		})
		.from(groupMember)
		.innerJoin(user, eq(user.id, groupMember.memberId))
		.where(inArray(groupMember.groupId, groupIds));
}

/** Guards the "responsável" pick — the chosen owner must belong to the project's group. */
export async function userIsMemberOfProjectGroup(userId: string, projectId: string) {
	const rows = await db
		.select({ groupId: groupMember.groupId })
		.from(project)
		.innerJoin(
			groupMember,
			and(eq(groupMember.groupId, project.groupId), eq(groupMember.memberId, userId))
		)
		.where(eq(project.id, projectId))
		.limit(1);

	return rows.length > 0;
}

/** Guards task mutations — a task is only reachable if the caller belongs to its project's group. */
export async function userCanAccessTask(userId: string, taskId: string) {
	const rows = await db
		.select({ taskId: task.id })
		.from(task)
		.innerJoin(project, eq(project.id, task.projectId))
		.innerJoin(
			groupMember,
			and(eq(groupMember.groupId, project.groupId), eq(groupMember.memberId, userId))
		)
		.where(eq(task.id, taskId))
		.limit(1);

	return rows.length > 0;
}

export async function getTaskProjectId(taskId: string) {
	const row = await getTaskProjectAndOwner(taskId);
	return row?.projectId;
}

export async function getTaskProjectAndOwner(taskId: string) {
	const [row] = await db
		.select({ projectId: task.projectId, ownerId: task.ownerId })
		.from(task)
		.where(eq(task.id, taskId))
		.limit(1);

	return row;
}

/** Guards task creation — the target project must belong to one of the caller's groups. */
export async function userCanAccessProject(userId: string, projectId: string) {
	const rows = await db
		.select({ projectId: project.id })
		.from(project)
		.innerJoin(
			groupMember,
			and(eq(groupMember.groupId, project.groupId), eq(groupMember.memberId, userId))
		)
		.where(eq(project.id, projectId))
		.limit(1);

	return rows.length > 0;
}

export interface CreateTaskInput {
	title: string;
	description: string | null;
	projectId: string;
	projectVersionId: string;
	priority: (typeof taskPriorityEnum.enumValues)[number];
	type: (typeof taskTypeEnum.enumValues)[number];
	kind: (typeof taskKindEnum.enumValues)[number];
	dueDate: string | null;
	ownerId: string | null;
	createdBy: string;
}

export async function createTask(input: CreateTaskInput) {
	const [created] = await db.insert(task).values(input).returning();
	const { syncTaskToPlexusGantt } = await import('./plexus/gantt-sync');
	await syncTaskToPlexusGantt(created.id);
	await notifyTaskRealtime(created.id, input.createdBy);
	return created;
}

export interface TaskUpdateFields {
	title?: string;
	description?: string | null;
	status?: (typeof taskStatusEnum.enumValues)[number];
	priority?: (typeof taskPriorityEnum.enumValues)[number];
	type?: (typeof taskTypeEnum.enumValues)[number];
	kind?: (typeof taskKindEnum.enumValues)[number];
	dueDate?: string | null;
	ownerId?: string | null;
	projectId?: string;
	projectVersionId?: string;
}

export async function updateTaskFields(
	taskId: string,
	fields: TaskUpdateFields,
	actorId?: string
) {
	const patch: TaskUpdateFields & {
		updatedAt: Date;
		finishedAt?: Date | null;
	} = { ...fields, updatedAt: new Date() };

	if (fields.status === 'done') {
		const [current] = await db
			.select({ finishedAt: task.finishedAt })
			.from(task)
			.where(eq(task.id, taskId))
			.limit(1);
		if (!current?.finishedAt) patch.finishedAt = new Date();
	} else if (fields.status !== undefined) {
		patch.finishedAt = null;
	}

	await db.update(task).set(patch).where(eq(task.id, taskId));

	const { syncTaskToPlexusGantt } = await import('./plexus/gantt-sync');
	await syncTaskToPlexusGantt(taskId);
	if (actorId) await notifyTaskRealtime(taskId, actorId);
}

export async function deleteTaskById(taskId: string, actorId?: string) {
	const meta = await getTaskGroupId(taskId);
	const { deleteTaskGanttFromPlexus } = await import('./plexus/gantt-sync');
	await deleteTaskGanttFromPlexus(taskId);
	await db.delete(task).where(eq(task.id, taskId));
	if (meta && actorId) {
		const { publishTaskEvent } = await import('./realtime');
		await publishTaskEvent(meta.groupId, {
			type: 'remove',
			actorId,
			taskId,
			updatedAt: new Date().toISOString()
		});
	}
}

async function getTaskGroupId(taskId: string) {
	const [row] = await db
		.select({ groupId: project.groupId })
		.from(task)
		.innerJoin(project, eq(project.id, task.projectId))
		.where(eq(task.id, taskId))
		.limit(1);
	return row ?? null;
}

/** Board snapshot for Ably upsert — executions left empty (per-viewer). */
export async function getTaskRealtimeSnapshot(taskId: string) {
	const row = await db.query.task.findFirst({
		where: eq(task.id, taskId),
		with: {
			project: { columns: { id: true, name: true, groupId: true, image: true } },
			version: { columns: { id: true, label: true, title: true, sortOrder: true } },
			owner: { columns: { id: true, name: true, email: true, image: true } },
			creator: { columns: { id: true, name: true, email: true, image: true } },
			files: {
				columns: { id: true, name: true, size: true, assetUrl: true, resourceType: true },
				orderBy: (file, { desc: d }) => [d(file.createdAt)]
			}
		}
	});
	if (!row) return null;
	return { ...row, executions: [] as VisibleTask['executions'] };
}

/** Broadcast board snapshot (HTTP, MCP, or execution status side-effects). */
export async function notifyTaskRealtime(taskId: string, actorId: string) {
	const snapshot = await getTaskRealtimeSnapshot(taskId);
	if (!snapshot?.project.groupId) return;
	const { publishTaskEvent } = await import('./realtime');
	await publishTaskEvent(snapshot.project.groupId, {
		type: 'upsert',
		actorId,
		taskId,
		task: snapshot,
		updatedAt: new Date(snapshot.updatedAt).toISOString()
	});
}
