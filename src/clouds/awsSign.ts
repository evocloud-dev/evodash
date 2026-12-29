/**
 * Signs a request to AWS (Signature Version 4), with the browser's own crypto.
 *
 * AWS takes no token: a request carries proof of the secret key instead, so the
 * secret never leaves the page. Only what checking a key needs is here: a POST
 * to `/` with a form in it.
 */

const bytes = (text: string) => new TextEncoder().encode(text);

const hex = (data: ArrayBuffer) =>
  [...new Uint8Array(data)].map(b => b.toString(16).padStart(2, '0')).join('');

const sha256 = async (text: string) => hex(await crypto.subtle.digest('SHA-256', bytes(text)));

async function hmac(key: BufferSource, text: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', imported, bytes(text));
}

export async function signedHeaders(request: {
  host: string;
  body: string;
  region: string;
  service: string;
  id: string;
  secret: string;
  now?: Date;
}): Promise<Record<string, string>> {
  const { host, body, region, service, id, secret, now = new Date() } = request;
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, '');
  const day = time.slice(0, 8);
  const type = 'application/x-www-form-urlencoded; charset=utf-8';
  const signed = 'content-type;host;x-amz-date';

  const canonical = [
    'POST',
    '/',
    '',
    `content-type:${type}`,
    `host:${host}`,
    `x-amz-date:${time}`,
    '',
    signed,
    await sha256(body),
  ].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', time, scope, await sha256(canonical)].join('\n');

  let key: BufferSource = bytes(`AWS4${secret}`);
  for (const step of [day, region, service, 'aws4_request']) {
    key = await hmac(key, step);
  }
  const signature = hex(await hmac(key, toSign));
  return {
    'Content-Type': type,
    'X-Amz-Date': time,
    Authorization: `AWS4-HMAC-SHA256 Credential=${id}/${scope}, SignedHeaders=${signed}, Signature=${signature}`,
  };
}
