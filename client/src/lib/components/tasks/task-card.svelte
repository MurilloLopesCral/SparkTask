<script lang="ts">
	import { Card } from '$lib/components/ui/card/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import * as ContextMenu from '$lib/components/ui/context-menu/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import { mergeProps } from 'bits-ui';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import MarkdownDescription from './markdown-description.svelte';
	import {
		Delete02Icon,
		Edit02Icon,
		CheckmarkCircle02Icon,
		Calendar03Icon,
		Attachment01Icon,
		PlayIcon,
		PauseIcon
	} from '@hugeicons/core-free-icons';
	import { cn } from '$lib/utils.js';
	import StatusBadge from './status-badge.svelte';
	import KindBadge from './kind-badge.svelte';
	import TaskDetailsDialog from './task-details-dialog.svelte';
	import TaskConfettiBurst from './task-confetti-burst.svelte';
	import ProjectIcon from '$lib/components/projects/project-icon.svelte';
	import TaskOwnerSelect from './task-owner-select.svelte';
	import { TASK_STATUSES, TASK_PRIORITY_META, TASK_TYPE_META } from '$lib/tasks/constants';
	import { formatDate, dueDateStatusClass } from '$lib/tasks/format';
	import { setTaskStatus, removeTask } from '$lib/tasks/api';
	import {
		finishTaskExecution,
		pauseTaskExecution,
		startTaskExecution
	} from '$lib/tasks/execution-api';
	import type { FileUploadConfig } from '$lib/tasks/files-api';
	import type { TaskProjectOption } from '$lib/tasks/project-option';
	import type { VisibleTask } from '$lib/server/tasks';

	let {
		task,
		projects,
		groupMembers,
		fileUploadConfig,
		ondragstart,
		ondragend,
		draggable = false
	}: {
		task: VisibleTask;
		projects: TaskProjectOption[];
		groupMembers: { groupId: string; id: string; name: string | null; email: string }[];
		fileUploadConfig: FileUploadConfig;
		ondragstart?: (taskId: string) => void;
		ondragend?: () => void;
		draggable?: boolean;
	} = $props();

	let detailsOpen = $state(false);
	let startEditing = $state(false);
	let busyAction = $state<'start' | 'pause' | 'finish' | null>(null);

	const dueDate = $derived(formatDate(task.dueDate));
	const dueDateClass = $derived(dueDateStatusClass(task.dueDate));
	const finishedDate = $derived(formatDate(task.finishedAt));
	const dateLabel = $derived(task.status === 'done' ? finishedDate : dueDate);
	const dateClass = $derived(task.status === 'done' ? 'text-tint-sage' : dueDateClass);
	const canExecute = $derived(task.status !== 'done' && task.status !== 'cancelled');
	const activeExecution = $derived(task.executions[0] ?? null);
	const isRunning = $derived(Boolean(activeExecution));
	const ownerMembers = $derived(groupMembers.filter((m) => m.groupId === task.project.groupId));

	function openDetails() {
		startEditing = false;
		detailsOpen = true;
	}

	function openForEditing() {
		startEditing = true;
		detailsOpen = true;
	}

	async function runExecution(action: 'start' | 'pause' | 'finish') {
		if (busyAction) return;
		busyAction = action;
		try {
			if (action === 'start') await startTaskExecution(task.id);
			else if (action === 'pause') await pauseTaskExecution(task.id);
			else await finishTaskExecution(task.id);
		} finally {
			busyAction = null;
		}
	}
</script>

<div class="relative">
	<ContextMenu.Root>
		<Tooltip.Root>
			<Tooltip.Trigger>
				{#snippet child({ props: tooltipProps })}
					<ContextMenu.Trigger>
						{#snippet child({ props: contextMenuProps })}
							{@const mergedProps = mergeProps(contextMenuProps, tooltipProps)}
							<Card
								{...mergedProps}
								draggable={draggable}
								ondragstart={draggable ? () => ondragstart?.(task.id) : undefined}
								ondragend={draggable ? () => ondragend?.() : undefined}
								onclick={openDetails}
								class={cn(
									'task-card group/task-card gap-sm p-md',
									draggable
										? 'cursor-grab transition-[transform,box-shadow] duration-150 hover:z-10 hover:scale-[1.02] hover:shadow-[4px_4px_0_var(--frame)] active:cursor-grabbing active:scale-100 active:shadow-none'
										: 'cursor-pointer',
									mergedProps.class as string | undefined
								)}
							>
								<div class="flex items-center justify-between gap-sm">
									<div class="flex min-w-0 items-center gap-xs">
										{#if task.project.image}
											<ProjectIcon src={task.project.image} alt="" size="sm" />
										{/if}
										<Badge variant="outline" class="badge-sticker w-fit max-w-full truncate"
											>{task.project.name}</Badge
										>
										{#if task.version}
											<Badge
												variant="secondary"
												class="badge-sticker w-fit max-w-[8rem] truncate"
												title={task.version.title
													? `${task.version.label} · ${task.version.title}`
													: task.version.label}
											>
												{task.version.label}
											</Badge>
										{/if}
									</div>
									<KindBadge kind={task.kind} />
								</div>

								<p class="font-sans text-h3 uppercase text-pretty">{task.title}</p>

								{#if task.description}
									<div
										class="task-card-description markdown-body max-h-20 overflow-hidden font-serif text-body-sm text-muted-foreground"
									>
										<MarkdownDescription source={task.description} />
									</div>
								{/if}

								<div class="flex flex-wrap items-center gap-xs">
									<StatusBadge status={task.status} />
									<Badge variant="outline" class="badge-sticker"
										>{TASK_PRIORITY_META[task.priority].label}</Badge
									>
									<Badge variant="outline" class="badge-sticker"
										>{TASK_TYPE_META[task.type].label}</Badge
									>
									{#if isRunning}
										<span
											class="border border-frame bg-sticker-yellow px-xs py-xxs font-sans text-[10px] font-bold tracking-wide text-ink uppercase"
										>
											Em execução
										</span>
									{/if}
								</div>

								{#if canExecute}
									<div
										role="presentation"
										onclick={(e) => e.stopPropagation()}
										class="flex flex-wrap items-center gap-xs border-t border-frame/20 pt-sm"
									>
										{#if !isRunning}
											<Button
												size="sm"
												disabled={busyAction !== null}
												onclick={() => runExecution('start')}
											>
												<HugeiconsIcon
													icon={PlayIcon}
													strokeWidth={2}
													data-icon="inline-start"
												/>
												{busyAction === 'start' ? 'Iniciando…' : 'Iniciar'}
											</Button>
										{:else}
											<Button
												size="sm"
												variant="outline"
												disabled={busyAction !== null}
												onclick={() => runExecution('pause')}
											>
												<HugeiconsIcon
													icon={PauseIcon}
													strokeWidth={2}
													data-icon="inline-start"
												/>
												{busyAction === 'pause' ? 'Pausando…' : 'Pausar'}
											</Button>
											<Button
												size="sm"
												disabled={busyAction !== null}
												onclick={() => runExecution('finish')}
											>
												<HugeiconsIcon
													icon={CheckmarkCircle02Icon}
													strokeWidth={2}
													data-icon="inline-start"
												/>
												{busyAction === 'finish' ? 'Finalizando…' : 'Finalizar'}
											</Button>
										{/if}
									</div>
								{/if}

								<div
									class="flex items-end justify-between gap-sm font-serif text-caption text-muted-foreground"
								>
									<div class="min-w-0 flex-1">
										<TaskOwnerSelect
											taskId={task.id}
											ownerId={task.ownerId}
											owner={task.owner}
											members={ownerMembers}
											compact
										/>
									</div>
									<div class="flex shrink-0 flex-col items-end gap-xxs">
										{#if task.files.length > 0}
											<span class="flex items-center gap-xxs">
												<HugeiconsIcon
													icon={Attachment01Icon}
													strokeWidth={2}
													class="size-3"
												/>
												{task.files.length}
											</span>
										{/if}
										{#if dateLabel}
											<span class="flex items-center gap-xxs font-medium {dateClass}">
												<HugeiconsIcon
													icon={Calendar03Icon}
													strokeWidth={2}
													class="size-3"
												/>
												<span class="sr-only">
													{task.status === 'done' ? 'Concluída em' : 'Prazo'}
												</span>
												{dateLabel}
											</span>
										{/if}
									</div>
								</div>
							</Card>
						{/snippet}
					</ContextMenu.Trigger>
				{/snippet}
			</Tooltip.Trigger>
			<Tooltip.Content>Botão direito para opções</Tooltip.Content>
		</Tooltip.Root>
		<ContextMenu.Content>
			<ContextMenu.Item onSelect={openForEditing}>
				<HugeiconsIcon icon={Edit02Icon} strokeWidth={2} />
				Editar
			</ContextMenu.Item>
			<ContextMenu.Sub>
				<ContextMenu.SubTrigger>
					<HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} />
					Mudar status
				</ContextMenu.SubTrigger>
				<ContextMenu.SubContent>
					{#each TASK_STATUSES as option (option.value)}
						<ContextMenu.Item
							disabled={option.value === task.status}
							onSelect={() => setTaskStatus(task.id, option.value)}
						>
							{option.label}
						</ContextMenu.Item>
					{/each}
				</ContextMenu.SubContent>
			</ContextMenu.Sub>
			<ContextMenu.Separator />
			<ContextMenu.Item variant="destructive" onSelect={() => removeTask(task.id)}>
				<HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
				Excluir
			</ContextMenu.Item>
		</ContextMenu.Content>
	</ContextMenu.Root>
	<TaskConfettiBurst taskId={task.id} />
</div>

<TaskDetailsDialog
	{task}
	{projects}
	{groupMembers}
	{fileUploadConfig}
	bind:open={detailsOpen}
	initialEditing={startEditing}
/>
