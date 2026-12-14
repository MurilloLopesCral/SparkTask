<script lang="ts">
	import { page } from '$app/state';
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { browser } from '$app/environment';
	import { toast } from 'svelte-sonner';
	import { SvelteURLSearchParams, SvelteMap } from 'svelte/reactivity';
	import * as Tabs from '$lib/components/ui/tabs/index.js';
	import * as Select from '$lib/components/ui/select/index.js';
	import * as Popover from '$lib/components/ui/popover/index.js';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import * as Empty from '$lib/components/ui/empty/index.js';
	import { Button } from '$lib/components/ui/button/index.js';
	import { Badge } from '$lib/components/ui/badge/index.js';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		Add01Icon,
		FilterIcon,
		PauseIcon,
		RefreshIcon,
		Search01Icon
	} from '@hugeicons/core-free-icons';
	import * as Field from '$lib/components/ui/field/index.js';
	import TaskTable from '$lib/components/tasks/task-table.svelte';
	import TaskKanban from '$lib/components/tasks/task-kanban.svelte';
	import TaskList from '$lib/components/tasks/task-list.svelte';
	import TaskDetailsDialog from '$lib/components/tasks/task-details-dialog.svelte';
	import {
		TASK_STATUSES,
		TASK_PRIORITIES,
		TASK_TYPES,
		TASK_KINDS,
		type TaskStatus
	} from '$lib/tasks/constants';
	import { pauseAllTaskExecutions } from '$lib/tasks/execution-api';
	import {
		fetchTaskPage,
		appendTaskPage,
		softRefreshTasks,
		upsertListedTask,
		dedupeTasksById,
		taskMatchesQuery,
		KANBAN_PAGE_SIZE,
		TABLE_PAGE_SIZE,
		type TaskListCounts,
		type TaskListQuery
	} from '$lib/tasks/list-api';
	import {
		bumpTaskList,
		taskListEpoch,
		taskListPatches,
		takeTaskListPatches
	} from '$lib/tasks/list-sync.svelte';
	import { connectTaskRealtime } from '$lib/tasks/realtime';
	import { IsMobile } from '$lib/hooks/is-mobile.svelte.js';
	import type { VisibleTask } from '$lib/server/tasks';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let createOpen = $state(false);

	const isMobile = new IsMobile();
	const VIEW_STORAGE_KEY = 'sparktask:tasks-view';
	/** Fallback when Ably misses an event — push is the primary sync. */
	const POLL_INTERVAL_MS = 75_000;
	const SEARCH_DEBOUNCE_MS = 1_000;

	function initialView() {
		const fromUrl = page.url.searchParams.get('view');
		if (fromUrl === 'table' || fromUrl === 'kanban') return fromUrl;
		const stored = browser ? localStorage.getItem(VIEW_STORAGE_KEY) : null;
		return stored === 'kanban' ? 'kanban' : 'table';
	}

	let view = $state(initialView());
	let projectFilter = $state(page.url.searchParams.get('project') ?? 'all');
	let dueFrom = $state(page.url.searchParams.get('dueFrom') ?? '');
	let dueTo = $state(page.url.searchParams.get('dueTo') ?? '');
	let finishedFrom = $state(page.url.searchParams.get('finishedFrom') ?? '');
	let finishedTo = $state(page.url.searchParams.get('finishedTo') ?? '');
	let priorityFilter = $state(page.url.searchParams.get('priority') ?? 'all');
	let typeFilter = $state(page.url.searchParams.get('type') ?? 'all');
	let kindFilter = $state(page.url.searchParams.get('kind') ?? 'all');
	let ownerFilter = $state(page.url.searchParams.get('owner') ?? 'all');
	let creatorFilter = $state(page.url.searchParams.get('creator') ?? 'all');
	let statusFilter = $state(page.url.searchParams.get('status') ?? 'all');
	let mineOnly = $state(page.url.searchParams.get('mine') === '1');
	let searchInput = $state(page.url.searchParams.get('search') ?? '');
	let searchFilter = $state(page.url.searchParams.get('search') ?? '');
	let refreshing = $state(false);
	let pausingAll = $state(false);

	// Debounce search → URL + filter (accumulates with other filters).
	$effect(() => {
		const next = searchInput;
		const timer = setTimeout(() => {
			const trimmed = next.trim();
			if (trimmed === searchFilter) return;
			searchFilter = trimmed;
			updateUrl({ search: trimmed || undefined });
		}, SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	});

	async function handleRefresh() {
		refreshing = true;
		try {
			await invalidateAll();
			bumpTaskList();
			toast.success('Tabela atualizada com sucesso.');
		} finally {
			refreshing = false;
		}
	}

	async function handlePauseAll() {
		if (pausingAll) return;
		pausingAll = true;
		try {
			await pauseAllTaskExecutions();
		} finally {
			pausingAll = false;
		}
	}

	// Soft live updates — Ably push + silent poll fallback while the tab is visible.
	$effect(() => {
		if (!browser) return;

		const stopRealtime = connectTaskRealtime();
		let timer: ReturnType<typeof setInterval> | undefined;

		const tick = () => {
			if (document.visibilityState !== 'visible') return;
			bumpTaskList();
		};

		const start = () => {
			if (timer !== undefined) return;
			timer = setInterval(tick, POLL_INTERVAL_MS);
		};

		const stop = () => {
			if (timer === undefined) return;
			clearInterval(timer);
			timer = undefined;
		};

		const onVisibility = () => {
			if (document.visibilityState === 'visible') start();
			else stop();
		};

		if (document.visibilityState === 'visible') start();
		document.addEventListener('visibilitychange', onVisibility);

		return () => {
			stopRealtime();
			stop();
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});

	function updateUrl(next: Record<string, string | undefined>) {
		const params = new SvelteURLSearchParams(page.url.searchParams);
		for (const [key, value] of Object.entries(next)) {
			if (value === undefined || value === 'all' || value === '') params.delete(key);
			else params.set(key, value);
		}
		goto(resolve(`/tasks?${params.toString()}`), {
			replaceState: true,
			keepFocus: true,
			noScroll: true
		});
	}

	function applyFilters(next: Record<string, string | undefined>) {
		updateUrl(next);
		toast.success('Filtros aplicados.');
	}

	function setView(next: string) {
		view = next;
		if (browser) localStorage.setItem(VIEW_STORAGE_KEY, next);
		updateUrl({ view: next });
	}

	function setProjectFilter(next: string) {
		projectFilter = next;
		updateUrl({ project: next });
	}

	function setMineOnly(pressed: boolean) {
		mineOnly = pressed;
		updateUrl({ mine: pressed ? '1' : undefined });
	}

	function clearFilters() {
		dueFrom = '';
		dueTo = '';
		finishedFrom = '';
		finishedTo = '';
		priorityFilter = 'all';
		typeFilter = 'all';
		kindFilter = 'all';
		ownerFilter = 'all';
		creatorFilter = 'all';
		statusFilter = 'all';
		updateUrl({
			dueFrom: undefined,
			dueTo: undefined,
			finishedFrom: undefined,
			finishedTo: undefined,
			priority: undefined,
			type: undefined,
			kind: undefined,
			owner: undefined,
			creator: undefined,
			status: undefined
		});
	}

	const uniqueMembers = $derived.by(() => {
		const map = new SvelteMap<string, { id: string; name: string | null; email: string }>();
		for (const m of data.groupMembers) if (!map.has(m.id)) map.set(m.id, m);
		return [...map.values()];
	});

	const ownerFilterMembers = $derived(uniqueMembers.filter((m) => m.id !== data.user.id));

	$effect(() => {
		if (ownerFilter === data.user.id) {
			ownerFilter = 'all';
			updateUrl({ owner: undefined });
		}
	});

	const activeFilterCount = $derived(
		[
			dueFrom,
			dueTo,
			finishedFrom,
			finishedTo,
			priorityFilter !== 'all',
			typeFilter !== 'all',
			kindFilter !== 'all',
			ownerFilter !== 'all',
			creatorFilter !== 'all',
			(isMobile.current || view === 'table') && statusFilter !== 'all'
		].filter(Boolean).length
	);

	let listed = $state<VisibleTask[]>([]);
	let tableCursor = $state<string | null>(null);
	let tableHasMore = $state(false);
	let kanbanCursors = $state<Partial<Record<TaskStatus, string | null>>>({});
	let kanbanHasMore = $state<Partial<Record<TaskStatus, boolean>>>({});
	let counts = $state<TaskListCounts | undefined>();
	let listLoading = $state(true);
	let loadingMore = $state(false);
	let loadingMoreStatus = $state<TaskStatus | null>(null);
	let listError = $state<string | null>(null);

	const isBoard = $derived(!isMobile.current && view === 'kanban');

	function baseQuery(): TaskListQuery {
		return {
			projectId: projectFilter === 'all' ? undefined : projectFilter,
			ownerId: mineOnly
				? data.user.id
				: ownerFilter === 'all'
					? undefined
					: ownerFilter,
			creatorId: creatorFilter === 'all' ? undefined : creatorFilter,
			search: searchFilter || undefined,
			dueAfter: dueFrom || undefined,
			dueBefore: dueTo || undefined,
			finishedFrom: finishedFrom || undefined,
			finishedTo: finishedTo || undefined,
			priority: priorityFilter,
			type: typeFilter,
			kind: kindFilter,
			status:
				!isBoard && statusFilter !== 'all' ? [statusFilter as TaskStatus] : undefined
		};
	}

	const filterKey = $derived(
		JSON.stringify({
			...baseQuery(),
			board: isBoard
		})
	);
	let appliedFilterKey = '';

	$effect(() => {
		const pending = taskListPatches();
		if (pending.length === 0) return;
		const applied = takeTaskListPatches();
		let next = listed;
		for (const patch of applied) {
			if (patch.type === 'remove') {
				next = next.filter((task) => task.id !== patch.id);
			} else if (patch.type === 'upsert') {
				next = upsertListedTask(next, patch.task);
			} else {
				next = next.map((task) =>
					task.id === patch.id ? ({ ...task, ...patch.fields } as typeof task) : task
				);
			}
		}
		listed = dedupeTasksById(next.filter((task) => taskMatchesQuery(task, baseQuery())));
	});

	$effect(() => {
		if (!browser) return;
		const key = filterKey;
		taskListEpoch();
		const ac = new AbortController();
		let cancelled = false;
		const reset = key !== appliedFilterKey;
		appliedFilterKey = key;

		void (async () => {
			if (reset) {
				listLoading = true;
				listed = [];
			}
			listError = null;
			try {
				const query = baseQuery();
				if (isBoard) {
					const pages = await Promise.all(
						TASK_STATUSES.map((column, index) =>
							fetchTaskPage(
								{
									...query,
									status: [column.value],
									limit: KANBAN_PAGE_SIZE,
									counts: index === 0
								},
								ac.signal
							)
						)
					);
					if (cancelled) return;
					const nextCursors: Partial<Record<TaskStatus, string | null>> = {};
					const nextHasMore: Partial<Record<TaskStatus, boolean>> = {};
					TASK_STATUSES.forEach((column, index) => {
						nextCursors[column.value] = pages[index].nextCursor;
						nextHasMore[column.value] = Boolean(pages[index].nextCursor);
					});
					// Per-column soft refresh. Ids present in any column page must not
					// stay under an old status in another slice (duplicate cards).
					const incomingIds = new Set(pages.flatMap((page) => page.tasks.map((t) => t.id)));
					listed = dedupeTasksById(
						(reset
							? pages.flatMap((page) => page.tasks)
							: TASK_STATUSES.flatMap((column, index) =>
									softRefreshTasks(
										listed.filter(
											(task) =>
												task.status === column.value && !incomingIds.has(task.id)
										),
										pages[index].tasks,
										{ clearIfEmpty: !pages[index].nextCursor }
									)
								)
						).filter((task) => taskMatchesQuery(task, query))
					);
					kanbanCursors = nextCursors;
					kanbanHasMore = nextHasMore;
					if (pages[0].counts) counts = pages[0].counts;
				} else {
					const page = await fetchTaskPage(
						{ ...query, limit: TABLE_PAGE_SIZE, counts: true },
						ac.signal
					);
					if (cancelled) return;
					listed = (
						reset
							? page.tasks
							: softRefreshTasks(listed, page.tasks, { clearIfEmpty: !page.nextCursor })
					).filter((task) => taskMatchesQuery(task, query));
					tableCursor = page.nextCursor;
					tableHasMore = Boolean(page.nextCursor);
					if (page.counts) counts = page.counts;
				}
			} catch (err) {
				if (cancelled || ac.signal.aborted) return;
				listError = err instanceof Error ? err.message : 'Falha ao carregar tarefas.';
			} finally {
				if (!cancelled) listLoading = false;
			}
		})();

		return () => {
			cancelled = true;
			ac.abort();
		};
	});

	async function loadMoreTable() {
		if (loadingMore || !tableHasMore || !tableCursor) return;
		loadingMore = true;
		try {
			const page = await fetchTaskPage({
				...baseQuery(),
				cursor: tableCursor,
				limit: TABLE_PAGE_SIZE
			});
			listed = appendTaskPage(listed, page.tasks);
			tableCursor = page.nextCursor;
			tableHasMore = Boolean(page.nextCursor);
		} catch {
			toast.error('Não foi possível carregar mais tarefas.');
		} finally {
			loadingMore = false;
		}
	}

	async function loadMoreStatus(status: TaskStatus) {
		if (loadingMoreStatus || !kanbanHasMore[status] || listLoading) return;
		loadingMoreStatus = status;
		try {
			const page = await fetchTaskPage({
				...baseQuery(),
				status: [status],
				cursor: kanbanCursors[status],
				limit: KANBAN_PAGE_SIZE
			});
			listed = appendTaskPage(listed, page.tasks);
			kanbanCursors = { ...kanbanCursors, [status]: page.nextCursor };
			kanbanHasMore = { ...kanbanHasMore, [status]: Boolean(page.nextCursor) };
		} catch {
			toast.error('Não foi possível carregar mais tarefas.');
		} finally {
			loadingMoreStatus = null;
		}
	}

	const selectedProjectName = $derived(
		data.projects.find((p) => p.id === projectFilter)?.name ?? 'Todos os projetos'
	);
</script>

<svelte:head><title>Tarefas — SparkTask</title></svelte:head>

<div
	class={view === 'kanban' && !isMobile.current
		? 'flex h-[calc(100dvh-3.5rem-env(safe-area-inset-top))] flex-col p-md pb-[max(1rem,env(safe-area-inset-bottom))] md:p-lg lg:p-section'
		: 'p-md pb-[max(1rem,env(safe-area-inset-bottom))] md:p-lg lg:p-section'}
>
	<div
		class="mb-lg flex flex-col gap-lg xl:grid xl:grid-cols-[auto_minmax(16rem,1fr)_auto] xl:items-center xl:gap-xl"
	>
		<h1 class="shrink-0 font-display text-h1 text-pretty uppercase">Tarefas</h1>

		<Field.Field orientation="vertical" class="w-full min-w-0 gap-0">
			<Field.Label for="tasks-search" class="sr-only">Buscar tarefas</Field.Label>
			<div class="relative w-full">
				<HugeiconsIcon
					icon={Search01Icon}
					strokeWidth={2}
					class="pointer-events-none absolute top-1/2 left-sm size-4 -translate-y-1/2 text-muted-foreground"
					aria-hidden="true"
				/>
				<input
					id="tasks-search"
					type="search"
					name="search"
					autocomplete="off"
					spellcheck="false"
					placeholder="Buscar por título ou descrição…"
					class="text-input w-full min-h-11 ps-xl"
					bind:value={searchInput}
				/>
			</div>
		</Field.Field>

		<div class="flex w-full flex-wrap items-center gap-sm sm:gap-md xl:w-auto xl:justify-end">
			<Select.Root type="single" value={projectFilter} onValueChange={setProjectFilter}>
				<Select.Trigger class="min-h-11 w-full sm:w-48">{selectedProjectName}</Select.Trigger>
				<Select.Content>
					<Select.Item value="all" label="Todos os projetos" />
					{#each data.projects as p (p.id)}
						<Select.Item value={p.id} label={p.name} />
					{/each}
				</Select.Content>
			</Select.Root>

			<Button
				class="min-h-11 {mineOnly ? 'translate-y-[3px] shadow-none!' : ''}"
				aria-pressed={mineOnly}
				aria-label="Mostrar somente minhas tarefas"
				onclick={() => setMineOnly(!mineOnly)}
			>
				Somente minhas
			</Button>

			<Popover.Root>
				<Popover.Trigger>
					{#snippet child({ props })}
						<Button {...props} class="min-h-11">
							<HugeiconsIcon icon={FilterIcon} strokeWidth={2} />
							Filtros
							{#if activeFilterCount > 0}
								<Badge variant="secondary" class="ml-xxs">{activeFilterCount}</Badge>
							{/if}
						</Button>
					{/snippet}
				</Popover.Trigger>
				<Popover.Content
					class="flex w-[min(calc(100vw-2rem),20rem)] flex-col gap-md"
					align="end"
				>
					<div class="flex items-center justify-between">
						<span class="font-sans text-ui-label uppercase">Filtros</span>
						<button
							type="button"
							class="cursor-pointer font-serif text-caption text-mosaic-link underline"
							onclick={clearFilters}
						>
							Limpar
						</button>
					</div>

					<div class="flex gap-sm">
						<label class="flex flex-1 flex-col gap-xxs">
							<span class="font-sans text-ui-label uppercase">Prazo de</span>
							<input
								type="date"
								class="text-input"
								name="dueFrom"
								autocomplete="off"
								bind:value={dueFrom}
								onchange={() => applyFilters({ dueFrom })}
							/>
						</label>
						<label class="flex flex-1 flex-col gap-xxs">
							<span class="font-sans text-ui-label uppercase">Prazo até</span>
							<input
								type="date"
								class="text-input"
								name="dueTo"
								autocomplete="off"
								bind:value={dueTo}
								onchange={() => applyFilters({ dueTo })}
							/>
						</label>
					</div>

					<div class="flex gap-sm">
						<label class="flex flex-1 flex-col gap-xxs">
							<span class="font-sans text-ui-label uppercase">Concluído de</span>
							<input
								type="date"
								class="text-input"
								name="finishedFrom"
								autocomplete="off"
								bind:value={finishedFrom}
								onchange={() => applyFilters({ finishedFrom })}
							/>
						</label>
						<label class="flex flex-1 flex-col gap-xxs">
							<span class="font-sans text-ui-label uppercase">Concluído até</span>
							<input
								type="date"
								class="text-input"
								name="finishedTo"
								autocomplete="off"
								bind:value={finishedTo}
								onchange={() => applyFilters({ finishedTo })}
							/>
						</label>
					</div>

					<label class="flex flex-col gap-xxs">
						<span class="font-sans text-ui-label uppercase">Prioridade</span>
						<Select.Root
							type="single"
							value={priorityFilter}
							onValueChange={(v) => {
								priorityFilter = v;
								applyFilters({ priority: v });
							}}
						>
							<Select.Trigger class="w-full">
								{priorityFilter === 'all'
									? 'Todas'
									: TASK_PRIORITIES.find((p) => p.value === priorityFilter)?.label}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="all" label="Todas" />
								{#each TASK_PRIORITIES as option (option.value)}
									<Select.Item value={option.value} label={option.label} />
								{/each}
							</Select.Content>
						</Select.Root>
					</label>

					<label class="flex flex-col gap-xxs">
						<span class="font-sans text-ui-label uppercase">Tipo</span>
						<Select.Root
							type="single"
							value={typeFilter}
							onValueChange={(v) => {
								typeFilter = v;
								applyFilters({ type: v });
							}}
						>
							<Select.Trigger class="w-full">
								{typeFilter === 'all'
									? 'Todos'
									: TASK_TYPES.find((t) => t.value === typeFilter)?.label}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="all" label="Todos" />
								{#each TASK_TYPES as option (option.value)}
									<Select.Item value={option.value} label={option.label} />
								{/each}
							</Select.Content>
						</Select.Root>
					</label>

					<label class="flex flex-col gap-xxs">
						<span class="font-sans text-ui-label uppercase">Natureza</span>
						<Select.Root
							type="single"
							value={kindFilter}
							onValueChange={(v) => {
								kindFilter = v;
								applyFilters({ kind: v });
							}}
						>
							<Select.Trigger class="w-full">
								{kindFilter === 'all'
									? 'Todas'
									: TASK_KINDS.find((k) => k.value === kindFilter)?.label}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="all" label="Todas" />
								{#each TASK_KINDS as option (option.value)}
									<Select.Item value={option.value} label={option.label} />
								{/each}
							</Select.Content>
						</Select.Root>
					</label>

					<label class="flex flex-col gap-xxs">
						<span class="font-sans text-ui-label uppercase">Responsável</span>
						<Select.Root
							type="single"
							value={ownerFilter}
							onValueChange={(v) => {
								ownerFilter = v;
								applyFilters({ owner: v });
							}}
						>
							<Select.Trigger class="w-full">
								{ownerFilter === 'all'
									? 'Todos'
									: ownerFilter === 'unassigned'
										? 'Sem responsável'
										: ownerFilterMembers.find((m) => m.id === ownerFilter)?.name ||
											ownerFilterMembers.find((m) => m.id === ownerFilter)?.email}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="all" label="Todos" />
								<Select.Item value="unassigned" label="Sem responsável" />
								{#each ownerFilterMembers as m (m.id)}
									<Select.Item value={m.id} label={m.name || m.email} />
								{/each}
							</Select.Content>
						</Select.Root>
					</label>

					<label class="flex flex-col gap-xxs">
						<span class="font-sans text-ui-label uppercase">Criador</span>
						<Select.Root
							type="single"
							value={creatorFilter}
							onValueChange={(v) => {
								creatorFilter = v;
								applyFilters({ creator: v });
							}}
						>
							<Select.Trigger class="w-full">
								{creatorFilter === 'all'
									? 'Todos'
									: uniqueMembers.find((m) => m.id === creatorFilter)?.name ||
										uniqueMembers.find((m) => m.id === creatorFilter)?.email}
							</Select.Trigger>
							<Select.Content>
								<Select.Item value="all" label="Todos" />
								{#each uniqueMembers as m (m.id)}
									<Select.Item value={m.id} label={m.name || m.email} />
								{/each}
							</Select.Content>
						</Select.Root>
					</label>

					{#if isMobile.current || view === 'table'}
						<label class="flex flex-col gap-xxs">
							<span class="font-sans text-ui-label uppercase">Status</span>
							<Select.Root
								type="single"
								value={statusFilter}
								onValueChange={(v) => {
									statusFilter = v;
									applyFilters({ status: v });
								}}
							>
								<Select.Trigger class="w-full">
									{statusFilter === 'all'
										? 'Todos'
										: TASK_STATUSES.find((s) => s.value === statusFilter)?.label}
								</Select.Trigger>
								<Select.Content>
									<Select.Item value="all" label="Todos" />
									{#each TASK_STATUSES as option (option.value)}
										<Select.Item value={option.value} label={option.label} />
									{/each}
								</Select.Content>
							</Select.Root>
						</label>
					{/if}
				</Popover.Content>
			</Popover.Root>

			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props })}
						<Button
							{...props}
							size="icon"
							class="min-h-11 min-w-11 bg-dell-red text-on-red hover:bg-dell-red/85"
							disabled={pausingAll}
							onclick={handlePauseAll}
						>
							<HugeiconsIcon icon={PauseIcon} strokeWidth={2} />
							<span class="sr-only">Pausar todas as execuções</span>
						</Button>
					{/snippet}
				</Tooltip.Trigger>
				<Tooltip.Content>Pausar todas as execuções</Tooltip.Content>
			</Tooltip.Root>

			<Tooltip.Root>
				<Tooltip.Trigger>
					{#snippet child({ props })}
						<Button
							{...props}
							size="icon"
							class="min-h-11 min-w-11 bg-tint-sage text-ink hover:bg-tint-sage/85"
							disabled={refreshing}
							onclick={handleRefresh}
						>
							<HugeiconsIcon
								icon={RefreshIcon}
								strokeWidth={2}
								class={refreshing ? 'animate-spin' : ''}
							/>
							<span class="sr-only">Atualizar tarefas</span>
						</Button>
					{/snippet}
				</Tooltip.Trigger>
				<Tooltip.Content>Atualizar tarefas</Tooltip.Content>
			</Tooltip.Root>

			<div class="hidden md:block">
				<Tabs.Root value={view} onValueChange={setView}>
					<Tabs.List>
						<Tabs.Trigger value="table">Tabela</Tabs.Trigger>
						<Tabs.Trigger value="kanban">Kanban</Tabs.Trigger>
					</Tabs.List>
				</Tabs.Root>
			</div>

			{#if data.projects.length > 0}
				<Button class="min-h-11" onclick={() => (createOpen = true)}>
					<HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
					Criar tarefa
				</Button>
			{/if}
		</div>
	</div>

	{#if listLoading && listed.length === 0}
		{#if isBoard}
			<div class="flex min-h-0 flex-1 gap-lg overflow-x-auto pb-lg" aria-busy="true">
				{#each TASK_STATUSES as column, colIndex (column.value)}
					<div class="flex h-full w-72 shrink-0 flex-col gap-sm">
						<div class="flex shrink-0 items-center justify-between border-b border-frame pb-xs">
							<span class="h-3 w-24 animate-pulse bg-muted"></span>
							<span class="h-3 w-5 animate-pulse bg-muted"></span>
						</div>
						<div class="flex flex-col gap-sm pr-sm">
							{#each [0, 1, 2].slice(0, Math.max(1, 3 - (colIndex % 3))) as card (card)}
								<div
									class="flex animate-pulse flex-col gap-sm border border-frame bg-canvas p-md"
								>
									<div class="flex items-center justify-between gap-sm">
										<span class="h-5 w-20 bg-muted"></span>
										<span class="h-5 w-14 bg-muted"></span>
									</div>
									<span class="h-4 w-4/5 bg-muted"></span>
									<span class="h-3 w-full bg-muted/70"></span>
									<span class="h-3 w-2/3 bg-muted/70"></span>
									<div class="flex gap-xs pt-xxs">
										<span class="h-5 w-16 bg-muted"></span>
										<span class="h-5 w-12 bg-muted"></span>
									</div>
									<div class="mt-xxs flex items-center justify-between border-t border-frame/20 pt-sm">
										<span class="h-6 w-24 bg-muted"></span>
										<span class="h-3 w-14 bg-muted"></span>
									</div>
								</div>
							{/each}
						</div>
					</div>
				{/each}
			</div>
		{:else}
			<div class="flex flex-col gap-sm" aria-busy="true">
				{#each [0, 1, 2, 3, 4, 5] as row (row)}
					<div class="flex h-14 animate-pulse items-center gap-md border border-frame bg-canvas px-md">
						<span class="h-4 w-2/5 bg-muted"></span>
						<span class="hidden h-4 w-24 bg-muted sm:block"></span>
						<span class="ml-auto h-4 w-16 bg-muted"></span>
						<span class="h-4 w-20 bg-muted"></span>
					</div>
				{/each}
			</div>
		{/if}
	{:else if listError && listed.length === 0}
		<Empty.Root>
			<Empty.Header>
				<Empty.Title>Não foi possível carregar</Empty.Title>
				<Empty.Description>{listError}</Empty.Description>
			</Empty.Header>
		</Empty.Root>
	{:else if listed.length === 0}
		<Empty.Root>
			<Empty.Header>
				<Empty.Title>
					{activeFilterCount > 0 || searchFilter || mineOnly || projectFilter !== 'all'
						? 'Nenhuma tarefa encontrada'
						: 'Nenhuma tarefa ainda'}
				</Empty.Title>
				<Empty.Description>
					{activeFilterCount > 0 || searchFilter || mineOnly || projectFilter !== 'all'
						? 'Ajuste os filtros para ver outras tarefas.'
						: 'As tarefas dos seus grupos vão aparecer aqui.'}
				</Empty.Description>
			</Empty.Header>
			<Empty.Content>
				{#if data.projects.length > 0 && !(activeFilterCount > 0 || searchFilter || mineOnly || projectFilter !== 'all')}
					<Button class="min-h-11" onclick={() => (createOpen = true)}>
						<HugeiconsIcon icon={Add01Icon} strokeWidth={2} />
						Criar tarefa
					</Button>
				{/if}
			</Empty.Content>
		</Empty.Root>
	{:else if isMobile.current}
		<TaskList
			tasks={listed}
			projects={data.projects}
			groupMembers={data.groupMembers}
			fileUploadConfig={data.fileUploadConfig}
			hasMore={tableHasMore}
			{loadingMore}
			onloadmore={loadMoreTable}
		/>
	{:else if view === 'kanban'}
		<div class="min-h-0 flex-1">
			<TaskKanban
				tasks={listed}
				projects={data.projects}
				groupMembers={data.groupMembers}
				fileUploadConfig={data.fileUploadConfig}
				statusCounts={counts}
				hasMoreByStatus={kanbanHasMore}
				{loadingMoreStatus}
				onloadmore={loadMoreStatus}
			/>
		</div>
	{:else}
		<TaskTable
			tasks={listed}
			projects={data.projects}
			groupMembers={data.groupMembers}
			fileUploadConfig={data.fileUploadConfig}
			hasMore={tableHasMore}
			{loadingMore}
			onloadmore={loadMoreTable}
		/>
	{/if}
</div>

{#if data.projects.length > 0}
	<TaskDetailsDialog
		task={null}
		projects={data.projects}
		groupMembers={data.groupMembers}
		fileUploadConfig={data.fileUploadConfig}
		initialProjectId={projectFilter === 'all' ? '' : projectFilter}
		bind:open={createOpen}
	/>
{/if}
