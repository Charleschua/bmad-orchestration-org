import {
  ingestAnchorLinkFromHttp,
  jsonResponseForIngest,
} from '@/lib/ingestion/pipeline';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return Response.json({ error: 'body_read_error' }, { status: 400 });
  }
  const result = await ingestAnchorLinkFromHttp({ rawBody, headers: req.headers });
  return jsonResponseForIngest(result);
}
