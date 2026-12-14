import { invalidateAll } from '$app/navigation';
import { toast } from 'svelte-sonner';
import { celebration } from './celebration.svelte';
import type { TaskStatus } from './constants';
import { bumpTaskList, patchTaskList } from './list-sync.svelte';

async function readErrorMessage(res: Response) {
	const data = await res.json().catch(() => ({}));
	return (data as { message?: string }).message;
}

/** Ghost rows (soft-refresh leftovers) look like real tasks but mutations 404/403. */
function dropGoneTask(taskId: string) {
	patchTaskList({ type: 'remove', id: taskId });
}

async function patchTask(taskId: string, fields: Record<string, unknown>) {
	const res = await fetch(`/api/tasks/${taskId}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(fields)
	});

	if (!res.ok) {
		const message = await readErrorMessage(res);
		toast.error(message ?? 'Não foi possível atualizar a tarefa.');
		if (res.status === 403 || res.status === 404) dropGoneTask(taskId);
		return false;
	}

	await invalidateAll();
	bumpTaskList();
	if (fields.status === 'done') celebration.celebrate(taskId);
	return true;
}

export async function setTaskStatus(taskId: string, status: TaskStatus) {
	// Patch list only — bump/invalidate races kanban soft-refresh and duplicated cards.
	const res = await fetch(`/api/tasks/${taskId}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ status })
	});

	if (!res.ok) {
		const message = await readErrorMessage(res);
		toast.error(message ?? 'Não foi possível atualizar a tarefa.');
		if (res.status === 403 || res.status === 404) dropGoneTask(taskId);
		return false;
	}

	patchTaskList({ type: 'update', id: taskId, fields: { status } });
	if (status === 'done') celebration.celebrate(taskId);
	toast.success('Status atualizado.');
	return true;
}

export async function setTaskOwner(taskId: string, ownerId: string | null) {
	const ok = await patchTask(taskId, { ownerId });
	if (ok) toast.success(ownerId ? 'Responsável atualizado.' : 'Responsável removido.');
	return ok;
}

export async function removeTask(taskId: string) {
	const res = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });

	if (!res.ok) {
		const message = await readErrorMessage(res);
		toast.error(message ?? 'Não foi possível excluir a tarefa.');
		if (res.status === 403 || res.status === 404) dropGoneTask(taskId);
		return;
	}

	dropGoneTask(taskId);
	await invalidateAll();
	bumpTaskList();
	toast.success('Tarefa excluída.');
}

export interface TaskFormValues {
	title: string;
	description: string;
	status: string;
	priority: string;
	type: string;
	kind: string;
	dueDate: string;
	ownerId: string;
	projectId: string;
	projectVersionId: string;
}

export async function saveTask(taskId: string, values: TaskFormValues) {
	const ok = await patchTask(taskId, {
		title: values.title,
		description: values.description || null,
		status: values.status,
		priority: values.priority,
		type: values.type,
		kind: values.kind,
		dueDate: values.dueDate || null,
		ownerId: values.ownerId || null,
		projectId: values.projectId,
		projectVersionId: values.projectVersionId
	});
	if (ok) toast.success('Tarefa atualizada.');
	return ok;
}

/**
 * Persist only the description (e.g. toggling markdown todos).
 * Quiet on purpose: no invalidateAll / bumpTaskList — the dialog keeps the
 * optimistic text; realtime publish (or poll fallback) catches the list up.
 */
export async function saveTaskDescription(taskId: string, description: string) {
	const res = await fetch(`/api/tasks/${taskId}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ description: description || null })
	});

	if (!res.ok) {
		const message = await readErrorMessage(res);
		toast.error(message ?? 'Não foi possível atualizar a descrição.');
		if (res.status === 403 || res.status === 404) dropGoneTask(taskId);
		return false;
	}
	return true;
}

export interface CreateTaskValues {
	title: string;
	description: string;
	projectId: string;
	projectVersionId: string;
	priority: string;
	type: string;
	kind: string;
	dueDate: string;
	ownerId: string;
}

export async function createTask(values: CreateTaskValues) {
	const res = await fetch('/api/tasks', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			title: values.title,
			description: values.description || undefined,
			projectId: values.projectId,
			projectVersionId: values.projectVersionId,
			priority: values.priority,
			type: values.type,
			kind: values.kind,
			dueDate: values.dueDate || undefined,
			ownerId: values.ownerId || undefined
		})
	});
	await invalidateAll();
	bumpTaskList();

	if (!res.ok) {
		const message = await readErrorMessage(res);
		toast.error(message ?? 'Não foi possível criar a tarefa.');
	} else {
		toast.success('Tarefa criada.');
	}
	return res;
}
