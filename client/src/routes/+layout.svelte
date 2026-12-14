<script lang="ts">
	import { onMount } from 'svelte';
	import './layout.css';
	import * as Tooltip from '$lib/components/ui/tooltip/index.js';
	import { Toaster } from 'svelte-sonner';
	import { pwaInfo } from 'virtual:pwa-info';

	let { children } = $props();

	const webManifest = $derived(pwaInfo ? pwaInfo.webManifest.linkTag : '');

	onMount(async () => {
		if (!pwaInfo) return;
		const { toast } = await import('svelte-sonner');
		const { registerSW } = await import('virtual:pwa-register');

		const updateSW = registerSW({
			immediate: true,
			onNeedRefresh() {
				toast.message('Atualização disponível', {
					description: 'Há uma nova versão do Spark. Atualize para carregar as mudanças.',
					duration: Infinity,
					action: {
						label: 'Atualizar',
						onClick: () => {
							// Ctrl+Shift+R-ish: wipe Cache Storage, activate waiting SW, reload.
							void (async () => {
								try {
									if ('caches' in window) {
										const keys = await caches.keys();
										await Promise.all(keys.map((key) => caches.delete(key)));
									}
								} catch {
									/* still update */
								}
								await updateSW(true);
							})();
						}
					}
				});
			}
		});
	});
</script>

<svelte:head>
	<link rel="icon" href="/assets/sparktask.ico" type="image/x-icon" />
	<link rel="apple-touch-icon" href="/assets/sparktask_180.png" />
	{#if webManifest}
		{@html webManifest}
	{/if}
</svelte:head>

<Tooltip.Provider>
	{@render children()}
</Tooltip.Provider>
<Toaster
	position="bottom-right"
	toastOptions={{
		unstyled: true,
		classes: {
			toast:
				'flex flex-wrap items-start gap-sm border border-frame bg-canvas p-md w-full shadow-[3px_3px_0_var(--frame)]',
			title: 'font-sans text-ui-label uppercase text-ink',
			description: 'font-serif text-body-sm text-muted-foreground',
			actionButton:
				'ml-auto shrink-0 border border-frame bg-ink px-sm py-xs font-sans text-ui-label uppercase text-canvas',
			error: 'border-l-4 border-l-dell-red',
			success: 'border-l-4 border-l-tint-sage'
		}
	}}
/>
