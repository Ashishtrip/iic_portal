import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApp } from '../server';

// Disable Vercel's default body parser so Express handles both raw-body
// HMAC webhook verification (/api/v1/webhooks/github) and JSON payloads.
export const config = {
  api: {
    bodyParser: false,
  },
};

let appPromise: ReturnType<typeof createApp> | null = null;

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (!appPromise) {
    appPromise = createApp({ mountFrontend: false }).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  const { app } = await appPromise;
  return app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
