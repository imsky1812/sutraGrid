// Deno entry point for the push-receipts Edge Function. Wiring only; the logic
// and its tests live in handler.ts.
//
// Deploy:  npx supabase functions deploy push-receipts
//
// Called by the database, not by the app: a pg_cron job posts to it every few
// minutes through pg_net (request_push_receipt_check). SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY are provided by the Edge runtime; the service-role
// key is what lets this function read and apply receipts, which no client can.

// @ts-ignore - Deno global is provided by the Supabase Edge runtime.
declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (req: Request) => Promise<Response>): void;
};

import { handler, DEFAULT_RECEIPTS_URL } from './handler.ts';

Deno.serve((req: Request) =>
  handler(req, {
    supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
    serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    receiptsUrl: Deno.env.get('RECEIPTS_URL') ?? DEFAULT_RECEIPTS_URL,
    // Must equal the Vault secret the scheduler sends as the Bearer. Not the anon key.
    internalSecret: Deno.env.get('SUTRA_INTERNAL_SECRET'),
    fetchImpl: fetch,
  }),
);
