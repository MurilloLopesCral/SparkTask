<script lang="ts">
	let {
		disabled = false,
		loading = false,
		root = null,
		onvisible
	}: {
		disabled?: boolean;
		loading?: boolean;
		/** Scroll container; omit to use the viewport. */
		root?: Element | null;
		onvisible: () => void;
	} = $props();

	let el = $state<HTMLDivElement | null>(null);

	$effect(() => {
		const node = el;
		if (!node || disabled) return;

		const scrollRoot =
			root ?? node.closest('[data-slot="scroll-area-viewport"]');

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries[0]?.isIntersecting) onvisible();
			},
			{
				root: scrollRoot instanceof Element ? scrollRoot : null,
				rootMargin: '240px'
			}
		);
		observer.observe(node);
		return () => observer.disconnect();
	});
</script>

<div bind:this={el} class="flex min-h-8 items-center justify-center py-sm" aria-hidden={disabled}>
	{#if loading}
		<span class="font-serif text-caption text-muted-foreground">Carregando…</span>
	{/if}
</div>
