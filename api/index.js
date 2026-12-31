import handler from '../dist-server/index.js';

// Disable Vercel's default body parser so Express handles raw-body
// HMAC webhook verification (/api/v1/webhooks/github) and JSON payloads.
export const config = {
  api: {
    bodyParser: false,
  },
};

export default handler;
