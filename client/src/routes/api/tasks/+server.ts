import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import {
	taskKindEnum,
	taskPriorityEnum,
	taskStatusEnum,
	taskTypeEnum
} from '$lib/server/db/schema';
import { versionBelongsToProject } from '$lib/server/projects';
import {
	createTask,
	countVisibleTasksByStatus,
	listVisibleTasks,
	TASK_LIST_MAX_LIMIT,
	userCanAccessProject,
	userIsMemberOfProjectGroup
} from '$lib/server/tasks';
import type { RequestHandler } from './$types';

const createTaskSchema = z.object({
	title: z.string().min(1).max(255),
	description: z.string().optional(),
	projectId: z.string().uuid(),
	projectVersionId: z.string().uuid(),
	priority: z.enum(taskPriorityEnum.enumValues),
	type: z.enum(taskTypeEnum.enumValues),
	kind: z.enum(taskKindEnum.enumValues),
	dueDate: z.string().optional(),
	ownerId: z.string().uuid().optional()
});

const dateParam = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

function taskFiltersFromUrl(params: URLSearchParams) {
	const ownerId = params.get('ownerId') ?? undefined;
	const limitRaw = params.get('limit');
	const limit = limitRaw ? Number(limitRaw) : 30;
	return {
		status: params.getAll('status').filter(isEnumValue(taskStatusEnum.enumValues)),
		priority: params.getAll('priority').filter(isEnumValue(taskPriorityEnum.enumValues)),
		type: params.getAll('type').filter(isEnumValue(taskTypeEnum.enumValues)),
		kind: params.getAll('kind').filter(isEnumValue(taskKindEnum.enumValues)),
		projectId: params.get('projectId') ?? undefined,
		ownerId: ownerId === 'unassigned' || ownerId ? ownerId : undefined,
		creatorId: params.get('creatorId') ?? undefined,
		search: params.get('search') ?? undefined,
		dueAfter: params.get('dueAfter') ?? undefined,
		dueBefore: params.get('dueBefore') ?? undefined,
		finishedFrom: params.get('finishedFrom') ?? undefined,
		finishedTo: params.get('finishedTo') ?? undefined,
		cursor: params.get('cursor') ?? undefined,
		limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), TASK_LIST_MAX_LIMIT) : 30
	};
}

/**
 * GET /api/tasks — página de tarefas visíveis ao caller (cursor + limit).
 * Filtros AND: status/priority/type/kind (repetíveis), projectId, ownerId, creatorId,
 * search, dueAfter/dueBefore, finishedFrom/finishedTo, cursor, limit (max 100).
 * `counts=1` inclui totais por status (ignora status/cursor da query).
 */
export const GET: RequestHandler = async ({ url, locals }) => {
	if (!locals.user) error(401, 'Não autenticado.');

	const params = url.searchParams;
	for (const key of ['dueAfter', 'dueBefore', 'finishedFrom', 'finishedTo'] as const) {
		const value = params.get(key);
		if (value && !dateParam.safeParse(value).success) {
			return json({ message: `${key} inválido.` }, { status: 400 });
		}
	}

	const filters = taskFiltersFromUrl(params);
	const [page, counts] = await Promise.all([
		listVisibleTasks(locals.user.id, filters),
		params.get('counts') === '1'
			? countVisibleTasksByStatus(locals.user.id, filters)
			: Promise.resolve(undefined)
	]);

	return json({
		tasks: page.tasks,
		nextCursor: page.nextCursor,
		...(counts ? { counts } : {})
	});
};

export const POST: RequestHandler = async ({ request, locals }) => {
	if (!locals.user) error(401, 'Não autenticado.');

	const parsed = createTaskSchema.safeParse(await request.json());
	if (!parsed.success) {
		return json({ message: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
	}

	if (!(await userCanAccessProject(locals.user.id, parsed.data.projectId))) {
		return json({ message: 'Você não tem acesso a este projeto.' }, { status: 403 });
	}

	if (
		parsed.data.ownerId &&
		!(await userIsMemberOfProjectGroup(parsed.data.ownerId, parsed.data.projectId))
	) {
		return json({ message: 'O responsável não pertence ao grupo do projeto.' }, { status: 400 });
	}

	if (!(await versionBelongsToProject(parsed.data.projectVersionId, parsed.data.projectId))) {
		return json({ message: 'Versão inválida para este projeto.' }, { status: 400 });
	}

	const created = await createTask({
		title: parsed.data.title,
		description: parsed.data.description || null,
		projectId: parsed.data.projectId,
		projectVersionId: parsed.data.projectVersionId,
		priority: parsed.data.priority,
		type: parsed.data.type,
		kind: parsed.data.kind,
		dueDate: parsed.data.dueDate || null,
		ownerId: parsed.data.ownerId || null,
		createdBy: locals.user.id
	});

	return json({ task: created }, { status: 201 });
};

function isEnumValue<T extends readonly string[]>(values: T) {
	return (value: string): value is T[number] => (values as readonly string[]).includes(value);
}
