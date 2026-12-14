import { error, json } from '@sveltejs/kit';
import { z } from 'zod';
import {
	taskKindEnum,
	taskPriorityEnum,
	taskStatusEnum,
	taskTypeEnum
} from '$lib/server/db/schema';
import { autoCloseOpenExecutions } from '$lib/server/executions';
import { versionBelongsToProject } from '$lib/server/projects';
import {
	deleteTaskById,
	getTaskProjectAndOwner,
	updateTaskFields,
	userCanAccessProject,
	userCanAccessTask,
	userIsMemberOfProjectGroup
} from '$lib/server/tasks';
import type { RequestHandler } from './$types';

const patchTaskSchema = z
	.object({
		title: z.string().min(1).max(255),
		description: z.string().nullable(),
		status: z.enum(taskStatusEnum.enumValues),
		priority: z.enum(taskPriorityEnum.enumValues),
		type: z.enum(taskTypeEnum.enumValues),
		kind: z.enum(taskKindEnum.enumValues),
		dueDate: z.string().nullable(),
		ownerId: z.string().uuid().nullable(),
		projectId: z.string().uuid(),
		projectVersionId: z.string().uuid()
	})
	.partial();

/** PATCH /api/tasks/:id — partial update, single endpoint for every editable field. */
export const PATCH: RequestHandler = async ({ params, request, locals }) => {
	if (!locals.user) error(401, 'Não autenticado.');

	const current = await getTaskProjectAndOwner(params.id);
	if (!current) error(404, 'Tarefa não encontrada.');
	if (!(await userCanAccessTask(locals.user.id, params.id)))
		error(403, 'Sem acesso a esta tarefa.');

	const parsed = patchTaskSchema.safeParse(await request.json());
	if (!parsed.success) {
		return json({ message: 'Dados inválidos.', issues: parsed.error.issues }, { status: 400 });
	}
	if (Object.keys(parsed.data).length === 0) {
		return json({ message: 'Nada para atualizar.' }, { status: 400 });
	}

	const fields = { ...parsed.data };

	if (fields.projectId && !(await userCanAccessProject(locals.user.id, fields.projectId))) {
		return json({ message: 'Você não tem acesso a este projeto.' }, { status: 403 });
	}

	const targetProjectId = fields.projectId ?? current.projectId;
	const targetOwnerId = fields.ownerId !== undefined ? fields.ownerId : current.ownerId;

	if (targetOwnerId) {
		const ownerOk = await userIsMemberOfProjectGroup(targetOwnerId, targetProjectId);
		if (!ownerOk) {
			if (fields.ownerId !== undefined) {
				return json(
					{ message: 'O responsável não pertence ao grupo do projeto.' },
					{ status: 400 }
				);
			}
			// Project moved; drop an owner that no longer belongs to the new group.
			fields.ownerId = null;
		}
	}

	if (fields.projectVersionId) {
		const versionOk = await versionBelongsToProject(fields.projectVersionId, targetProjectId);
		if (!versionOk) {
			return json({ message: 'Versão inválida para este projeto.' }, { status: 400 });
		}
	} else if (fields.projectId) {
		// Project changed without version — refuse rather than guess.
		return json({ message: 'Informe a versão ao trocar de projeto.' }, { status: 400 });
	}

	await updateTaskFields(params.id, fields, locals.user.id);

	// Terminal / no-execution statuses must close running timers.
	if (
		fields.status === 'done' ||
		fields.status === 'cancelled' ||
		fields.status === 'pending_validation'
	) {
		await autoCloseOpenExecutions(params.id);
	}

	return json({ success: true });
};

export const DELETE: RequestHandler = async ({ params, locals }) => {
	if (!locals.user) error(401, 'Não autenticado.');

	const current = await getTaskProjectAndOwner(params.id);
	if (!current) error(404, 'Tarefa não encontrada.');
	if (!(await userCanAccessTask(locals.user.id, params.id)))
		error(403, 'Sem acesso a esta tarefa.');

	await deleteTaskById(params.id, locals.user.id);
	return json({ success: true });
};
