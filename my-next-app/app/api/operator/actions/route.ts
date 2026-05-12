import {
  jsonResponseForOperatorAction,
  processOperatorActionFromHttp,
} from '@/lib/operator/action-handler';

export const runtime = 'nodejs';

const MAX_BODY_BYTES = 64 * 1024;

export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return Response.json({ error: 'body_read_error' }, { status: 400 });
  }
  if (rawBody.length > MAX_BODY_BYTES) {
    return Response.json({ error: 'payload_too_large' }, { status: 413 });
  }
  const result = await processOperatorActionFromHttp({ rawBody, headers: req.headers });
  return jsonResponseForOperatorAction(result);
}
