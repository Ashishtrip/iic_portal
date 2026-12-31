import type { Request, Response } from 'express';
import { createApp } from './server';

let appPromise: ReturnType<typeof createApp> | null = null;

function getApp() {
  if (!appPromise) {
    appPromise = createApp({ mountFrontend: false }).catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

export default async function handler(req: Request, res: Response) {
  const { app } = await getApp();
  return app(req, res);
}
