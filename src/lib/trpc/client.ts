import type { Router } from '$lib/trpc/router';
import { httpLink } from '@trpc/client';
import { createTRPCClient, type TRPCClientInit } from 'trpc-sveltekit';
import transformer from 'trpc-transformer';

let browserClient: ReturnType<typeof createTRPCClient<Router>>;

export function trpc(init?: TRPCClientInit) {
	const isBrowser = typeof window !== 'undefined';
	if (isBrowser && browserClient) return browserClient;
	const client = createTRPCClient<Router>({ init, transformer });
	if (isBrowser) browserClient = client;
	return client;
}

let browserSoloClient: ReturnType<typeof createTRPCClient<Router>>;

/**
 * Browser-only client that sends each call as its own request. The default client groups calls made in the same
 * moment into one request, so a slow call would hold back a fast one; use this for a slow call that shares a page
 * with fast ones.
 */
export function trpcSolo() {
	browserSoloClient ??= createTRPCClient<Router>({
		transformer,
		links: [httpLink({ url: `${location.origin}/trpc` })]
	});
	return browserSoloClient;
}
