import { error, json } from '@sveltejs/kit';
import { createRealtimeTokenRequest, realtimeEnabled } from '$lib/server/realtime';
import { getVisibleGroupIds } from '$lib/server/tasks';
import type { RequestHandler } from './$types';

/** POST /api/realtime/token — Ably TokenRequest scoped to the caller's groups. */
export const POST: RequestHandler = async ({ locals }) => {
	if (!locals.user) error(401, 'Não autenticado.');
	if (!realtimeEnabled()) {
		return json({ enabled: false }, { status: 503 });
	}

	const groupIds = await getVisibleGroupIds(locals.user.id);
	const tokenRequest = await createRealtimeTokenRequest(locals.user.id, groupIds);
	if (!tokenRequest) {
		return json({ enabled: false }, { status: 503 });
	}

	return json({ enabled: true, tokenRequest, groupIds });
};
