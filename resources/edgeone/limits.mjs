const policies = { admin: [60, 60], vote: [60, 180], text: [6, 30], media: [4, 16] };
const encoder = new TextEncoder();
async function hash(value) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
export async function limitWrites(store, request, session, group, clientIp) {
  const now = Date.now(),
    minute = Math.floor(now / 60000);
  const ip = clientIp || request.headers.get('eo-connecting-ip')?.trim() || 'shared';
  const address = await hash(`${new URL(request.url).host}\0${ip}`);
  const scopes = [{ id: `ip-${address}`, max: policies[group][1] }];
  if (session.id) scopes.push({ id: `user-${session.id}`, max: policies[group][0] });
  for (const scope of scopes) {
    const prefix = `limits/${minute}/${group}/${scope.id}/`;
    const { blobs } = await store.list({ prefix, paginate: false, limit: scope.max, consistency: 'strong' });
    if (blobs.length >= scope.max)
      throw Object.assign(new Error('操作太频繁，请稍后再试'), {
        status: 429,
        retryAfter: 60 - (Math.floor(now / 1000) % 60),
      });
  }
  const suffix = `${now}-${crypto.randomUUID()}`;
  await Promise.all(
    scopes.map((scope) =>
      store.setJSON(
        `limits/${minute}/${group}/${scope.id}/${suffix}`,
        { at: now },
        { cacheControl: 'no-store' },
      ),
    ),
  );
  if (crypto.getRandomValues(new Uint8Array(1))[0] < 13) {
    const { blobs } = await store.list({
      prefix: 'limits/',
      paginate: false,
      limit: 80,
      consistency: 'strong',
    });
    await Promise.all(
      blobs.filter(({ key }) => Number(key.split('/')[1]) < minute - 1).map(({ key }) => store.delete(key)),
    );
  }
}
