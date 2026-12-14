import { createClient, type PubSubClient, type TokenRequest } from '@ably/pubsub-device';
import { bumpTaskList, patchTaskList } from './list-sync.svelte';
import type { VisibleTask } from '$lib/server/tasks';

type TaskRealtimeEvent =
	| {
			type: 'upsert';
			actorId: string;
			taskId: string;
			task: VisibleTask;
			updatedAt: string;
	  }
	| {
			type: 'remove';
			actorId: string;
			taskId: string;
			updatedAt: string;
	  };

function tasksChannelName(groupId: string) {
	return `group:${groupId}:tasks`;
}

async function fetchRealtimeToken() {
	const res = await fetch('/api/realtime/token', { method: 'POST' });
	if (res.status === 503) return null;
	if (!res.ok) throw new Error('Falha ao autenticar realtime.');
	return (await res.json()) as {
		enabled: boolean;
		tokenRequest: TokenRequest;
		groupIds: string[];
	};
}

function applyEvent(event: TaskRealtimeEvent) {
	if (event.type === 'remove') {
		patchTaskList({ type: 'remove', id: event.taskId });
		return;
	}
	if (event.type === 'upsert' && event.task) {
		patchTaskList({ type: 'upsert', task: event.task });
	}
}

/**
 * Push sync for the tasks board. No-op when Ably is not configured (503).
 * Returns a disposer for the page effect cleanup.
 */
export function connectTaskRealtime() {
	let closed = false;
	let realtime: PubSubClient | null = null;
	let sawConnected = false;

	void (async () => {
		let boot: Awaited<ReturnType<typeof fetchRealtimeToken>>;
		try {
			boot = await fetchRealtimeToken();
		} catch {
			return;
		}
		if (closed || !boot?.enabled || !boot.tokenRequest) return;

		const groupIds = boot.groupIds;
		const clientId = boot.tokenRequest.clientId;
		if (!clientId) return;

		realtime = createClient({
			clientId,
			authCallback: (_tokenParams, callback) => {
				fetchRealtimeToken()
					.then((data) => {
						if (!data?.tokenRequest) {
							callback('Realtime indisponível.', null);
							return;
						}
						callback(null, data.tokenRequest);
					})
					.catch((err) =>
						callback(err instanceof Error ? err.message : String(err), null)
					);
			}
		});

		for (const groupId of groupIds) {
			const channel = realtime.channels.get(tasksChannelName(groupId));
			channel.subscribe('task', (message) => {
				const event = message.data as TaskRealtimeEvent | undefined;
				if (!event?.type || !event.taskId) return;
				applyEvent(event);
			});
		}

		realtime.connection.on('connected', () => {
			if (!sawConnected) {
				sawConnected = true;
				return;
			}
			// Reconnect backfill — soft poll path.
			bumpTaskList();
		});
	})();

	return () => {
		closed = true;
		realtime?.close();
		realtime = null;
	};
}
