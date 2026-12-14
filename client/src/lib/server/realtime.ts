import { createHttpClient, type PubSubHttpClient, type TokenRequest } from '@ably/pubsub-server';
import { env } from '$env/dynamic/private';

export type TaskRealtimeEvent =
	| {
			type: 'upsert';
			actorId: string;
			taskId: string;
			task: unknown;
			updatedAt: string;
	  }
	| {
			type: 'remove';
			actorId: string;
			taskId: string;
			updatedAt: string;
	  };

export type { TokenRequest };

export function tasksChannelName(groupId: string) {
	return `group:${groupId}:tasks`;
}

function apiKey() {
	return env.ABLY_API_KEY?.trim() || null;
}

export function realtimeEnabled() {
	return Boolean(apiKey());
}

let http: PubSubHttpClient | null = null;

function getHttp() {
	const key = apiKey();
	if (!key) return null;
	if (!http) http = createHttpClient({ key });
	return http;
}

/** Fan-out after DB commit. No-op when ABLY_API_KEY is unset. */
export async function publishTaskEvent(groupId: string, event: TaskRealtimeEvent) {
	const client = getHttp();
	if (!client) return;
	try {
		await client.channels.get(tasksChannelName(groupId)).publish('task', event);
	} catch (err) {
		console.error('[realtime] publish failed', err);
	}
}

/** Short-lived subscribe token for the caller's group channels. */
export async function createRealtimeTokenRequest(userId: string, groupIds: string[]) {
	const client = getHttp();
	if (!client) return null;

	const capability: Record<string, ['subscribe']> = {};
	for (const groupId of groupIds) {
		capability[tasksChannelName(groupId)] = ['subscribe'];
	}
	if (Object.keys(capability).length === 0) {
		// Ably requires at least one channel — empty memberships get an inert channel.
		capability['group:none:tasks'] = ['subscribe'];
	}

	return client.auth.createTokenRequest({
		clientId: userId,
		capability,
		ttl: 60 * 60 * 1000
	});
}
