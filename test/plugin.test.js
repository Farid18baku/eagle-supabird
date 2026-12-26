'use strict';
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SupaBirdClient, SupaBirdError, describeError } = require('../plugin/js/api');
const { describeItem, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } = require('../plugin/js/files');
const { send, formProblem, buildRequest, postableSocials, resultNotes } = require('../plugin/js/send');
const { startMock } = require('./mock');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eagle-test-'));
const write = (name, bytes) => {
  const p = path.join(dir, name);
  fs.writeFileSync(p, bytes);
  return p;
};
const item = (name, ext, bytes = Buffer.from(`${name}-bytes`), size = bytes.length) =>
  describeItem({ name, ext, size, filePath: write(`${name}.${ext}`, bytes) });
const form = (extra = {}) => ({
  files: [item('a', 'png')],
  caption: ' Hello ',
  socialSetId: 's1',
  networks: ['x'],
  mode: 'draft',
  time: '',
  tiktokPrivacy: '',
  tiktokConsent: false,
  ...extra,
});
const future = () => new Date(Date.now() + 86400000).toISOString();

let mock;
let waits;
let client;
beforeEach(async () => {
  mock = await startMock();
  waits = [];
  client = new SupaBirdClient({ apiKey: ' sb_live_testtest ', baseUrl: mock.url, pollMs: 0, sleep: async (ms) => waits.push(ms) });
});
afterEach(() => mock.close());

const fail = (status, error, message = error, headers) => [status, { error, message }, headers];
const rejects = (promise, status, code, text) =>
  assert.rejects(promise, (e) => {
    assert.ok(e instanceof SupaBirdError, e.message);
    assert.equal(e.status, status);
    assert.equal(e.code, code);
    if (text) assert.match(describeError(e), text);
    return true;
  });

test('connection test sends the key to GET /v1/me', async () => {
  assert.equal((await client.me()).name, 'Test Account');
  assert.equal(mock.log[0].headers.authorization, 'Bearer sb_live_testtest');
});

test('image upload: media, multipart to upload_url without the key, poll until ready, draft', async () => {
  const result = await send(client, form({ files: [item('a', 'png'), item('b', 'jpg')] }));
  assert.deepEqual(result, { draft: true, id: 'd1', scheduledAt: null, notes: [] });
  assert.deepEqual(mock.calls(), ['POST /v1/media', 'POST /up/tok', 'GET /v1/media/m1', 'GET /v1/media/m1', 'POST /v1/drafts']);
  const upload = mock.log[1];
  assert.equal(upload.headers.authorization, undefined);
  assert.equal(Number(upload.headers['content-length']), upload.body.length);
  const text = upload.body.toString();
  assert.match(text, /name="images"; filename="a\.png"\r\nContent-Type: image\/png\r\n\r\na-bytes\r\n/);
  assert.match(text, /name="images"; filename="b\.jpg"\r\nContent-Type: image\/jpeg\r\n\r\nb-bytes\r\n/);
  assert.deepEqual(JSON.parse(mock.log[4].body), { text: 'Hello', networks: ['x'], social_set: 's1', media_ids: ['m1'] });
});

test('video upload: video-url, PUT to storage without the key, finalize with r2 key', async () => {
  const clip = { ...item('clip', 'mp4', Buffer.alloc(300000, 7)), durationSec: 4.5 };
  const steps = [];
  await send(client, form({ files: [clip, item('a', 'png')] }), (s) => steps.push(s));
  assert.deepEqual(mock.calls().slice(0, 4), ['POST /v1/media', 'POST /up/tok/video-url', 'PUT /r2/clip', 'POST /up/tok']);
  assert.equal(JSON.parse(mock.log[0].body).type, 'video');
  assert.deepEqual(JSON.parse(mock.log[1].body), { filename: 'clip.mp4', mimeType: 'video/mp4', size: 300000, duration: 4.5 });
  assert.equal(mock.log[2].body.length, 300000);
  for (const i of [1, 2, 3]) assert.equal(mock.log[i].headers.authorization, undefined);
  assert.match(mock.log[3].body.toString(), /name="video_r2_key"\r\n\r\nk\/clip\r\n/);
  assert.ok(steps.some((s) => s.includes('100%')));
});

test('a failed storage PUT stops before the draft', async () => {
  mock.overrides['PUT /r2/clip'] = [[403, '<Error/>']];
  await rejects(send(client, form({ files: [item('clip', 'mp4')] })), 403, 'storage_error', /video upload failed/);
  assert.ok(!mock.calls().includes('POST /v1/drafts'));
});

test('upload link errors show the server sentence', async () => {
  mock.overrides['POST /up/tok'] = [[400, { success: false, error: 'Each image must be under 15MB.' }]];
  await rejects(send(client, form()), 400, 'error', /under 15MB/);
});

test('an http upload link from a non-local server is refused', async () => {
  mock.overrides['POST /v1/media'] = [[201, { id: 'm1', upload_url: 'http://evil.example/up' }]];
  await assert.rejects(client.uploadMedia([item('a', 'png')]), /unsafe upload link/);
  assert.equal(mock.log.length, 1);
});

test('an upload that never gets ready gives up', async () => {
  mock.overrides['GET /v1/media/m1'] = Array(200).fill([200, { status: 'pending' }]);
  await assert.rejects(client.uploadMedia([item('a', 'png')]), /did not finish in time/);
});

for (const [status, code, shown] of [
  [401, 'invalid_api_key', /not valid/],
  [401, 'missing_credentials', /not valid/],
  [402, 'plan_required', /free trial; there is no free plan/],
  [402, 'credits_exhausted', /credits/],
  [409, 'social_set_required', /Pick one/],
  [400, 'social_set_not_found', /no longer exists/],
  [409, 'social_set_paused', /paused/],
  [409, 'no_free_slot', /No free posting slot/],
  [422, 'media_expired', /expired/],
  [422, 'media_too_many', /up to 20/],
  [413, 'payload_too_large', /too large/],
  [500, 'server_error', /had a problem/],
  [503, 'unavailable', /had a problem/],
  [422, 'media_not_supported', /X can't take these files/],
  [422, 'request_failed', /A network refused/],
  [404, 'media_not_found', /No upload/],
  [400, 'invalid_request', /Missing text/],
]) {
  test(`API error ${status} ${code}`, async () => {
    const message = { media_not_supported: "X can't take these files.", request_failed: 'A network refused.', media_not_found: 'No upload with that id.', invalid_request: 'Missing text.' }[code] || code;
    mock.overrides['POST /v1/posts'] = [fail(status, code, message)];
    await rejects(client.createPost({}), status, code, shown);
  });
}

test('429 waits for Retry-After and retries', async () => {
  mock.overrides['POST /v1/drafts'] = [fail(429, 'rate_limited', 'slow', { 'Retry-After': '7' })];
  assert.equal((await client.createDraft({})).id, 'd1');
  assert.deepEqual(waits, [7000]);
});

test('429 gives up after two retries, and at once on a long wait', async () => {
  const limited = fail(429, 'rate_limited', 'slow', { 'Retry-After': '3' });
  mock.overrides['GET /v1/me'] = [limited, limited, limited];
  await rejects(client.me(), 429, 'rate_limited', /3 seconds/);
  assert.equal(mock.log.length, 3);
  mock.overrides['GET /v1/me'] = [fail(429, 'rate_limited', 'slow', { 'Retry-After': '600' })];
  await rejects(client.me(), 429, 'rate_limited', /600 seconds/);
  assert.equal(mock.log.length, 4);
});

test('202: polls the job and returns its result', async () => {
  mock.overrides['POST /v1/posts'] = [[202, { job_id: 'j1' }]];
  mock.overrides['GET /v1/jobs/j1'] = [
    [200, { status: 'running' }],
    [200, { status: 'completed', http_status: 201, result: { id: 'p9', status: 'scheduled' } }],
  ];
  assert.equal((await client.createPost({})).id, 'p9');
  assert.equal(mock.calls().filter((c) => c === 'GET /v1/jobs/j1').length, 2);
});

test('202: a failed job throws its error', async () => {
  mock.overrides['POST /v1/posts'] = [[202, { job_id: 'j1' }]];
  mock.overrides['GET /v1/jobs/j1'] = [[200, { status: 'failed', http_status: 422, result: { error: 'request_failed', message: 'LinkedIn said no.' } }]];
  await rejects(client.createPost({}), 422, 'request_failed', /LinkedIn said no/);
});

test('202: a job that never ends says to check SupaBird', async () => {
  mock.overrides['POST /v1/posts'] = [[202, { job_id: 'j1' }]];
  mock.overrides['GET /v1/jobs/j1'] = Array(200).fill([200, { status: 'running' }]);
  await rejects(client.createPost({}), 504, 'job_timeout', /Check SupaBird/);
});

test('a non-JSON error and a non-JSON success are handled', async () => {
  mock.overrides['GET /v1/me'] = [[502, '<html>'], [200, '<html>']];
  await rejects(client.me(), 502, 'error', /had a problem/);
  await rejects(client.me(), 200, 'bad_response');
});

test('no network gives a clear message', async () => {
  const offline = new SupaBirdClient({ apiKey: 'sb_live_x', baseUrl: 'http://127.0.0.1:1' });
  await assert.rejects(offline.me(), (e) => /Could not reach SupaBird/.test(describeError(e)));
});

test('file types and sizes', () => {
  for (const ext of ['png', 'JPG', 'jpeg', 'gif', 'webp', 'mp4', 'mov']) assert.equal(item('ok', ext).problem, '', ext);
  for (const ext of ['psd', 'svg', 'heic', 'webm', 'pdf']) assert.match(item('no', ext).problem, /aren't accepted/, ext);
  const sized = (ext, size) => describeItem({ name: 'n', ext, size, filePath: '/x' }).problem;
  assert.match(sized('png', MAX_IMAGE_BYTES), /under 15 MB/);
  assert.equal(sized('png', MAX_IMAGE_BYTES - 1), '');
  assert.equal(sized('mp4', MAX_VIDEO_BYTES), '');
  assert.match(sized('mp4', MAX_VIDEO_BYTES + 1), /512 MB/);
  assert.equal(describeItem({ name: 'a"b\r\n/c', ext: 'png', size: 1, filePath: '/x' }).filename, 'a_b___c.png');
});

test('form rules', () => {
  assert.equal(formProblem(form()), '');
  assert.match(formProblem(form({ files: [] })), /Select images or videos/);
  assert.match(formProblem(form({ files: Array(21).fill(item('a', 'png')) })), /up to 20/);
  assert.match(formProblem(form({ files: [item('a', 'psd')] })), /Remove the files/);
  assert.match(formProblem(form({ socialSetId: '' })), /social set/);
  assert.match(formProblem(form({ networks: [] })), /network/);
  assert.match(formProblem(form({ caption: '  ' })), /caption/);
  assert.match(formProblem(form({ mode: 'time' })), /date and time/);
  assert.match(formProblem(form({ mode: 'time', time: '2020-01-01T10:00' })), /future/);
  assert.match(formProblem(form({ mode: 'time', time: '2099-01-01T10:00' })), /within a year/);
  assert.match(formProblem(form({ mode: 'next', networks: ['tiktok'] })), /who can see/);
  assert.match(formProblem(form({ mode: 'next', networks: ['tiktok'], tiktokPrivacy: 'SELF_ONLY' })), /Music Usage/);
  assert.equal(formProblem(form({ networks: ['tiktok'] })), '');
});

test('request bodies: draft has no time, never post_now', () => {
  assert.deepEqual(Object.keys(buildRequest(form(), 'm').body), ['text', 'networks', 'social_set', 'media_ids']);
  assert.equal(buildRequest(form({ mode: 'next' }), 'm').body.next_slot, true);
  const at = future();
  const timed = buildRequest(form({ mode: 'time', time: at, networks: ['tiktok'], tiktokPrivacy: 'SELF_ONLY', tiktokConsent: true }), 'm');
  assert.equal(timed.body.scheduled_at, at);
  assert.deepEqual(timed.body.tiktok, { privacy: 'SELF_ONLY', music_consent: true });
  for (const mode of ['draft', 'next']) assert.ok(!('post_now' in buildRequest(form({ mode }), 'm').body));
});

test('scheduling goes to /v1/posts and reports skipped networks', async () => {
  mock.overrides['POST /v1/posts'] = [[201, { id: 'p1', scheduled_at: '2027-01-02T10:00:00.000Z', cross_post: { skipped: [{ network: 'bluesky', reason: 'Too long.' }], warnings: [] } }]];
  const result = await send(client, form({ mode: 'next' }));
  assert.equal(result.draft, false);
  assert.deepEqual(result.notes, ['Bluesky: Too long.']);
  assert.deepEqual(resultNotes({ warnings: [{ network: 'x', message: 'No.' }] }), ['X: No.']);
});

test('an incomplete form sends nothing', async () => {
  await assert.rejects(send(client, form({ caption: '' })), /caption/);
  assert.equal(mock.log.length, 0);
});

test('only accounts the API can post to are offered', () => {
  const set = { socials: [{ network: 'x', api_can_post: true }, { network: 'youtube' }, { network: 'linkedin', api_can_post: false }] };
  assert.deepEqual(postableSocials(set).map((s) => s.network), ['x']);
  assert.deepEqual(postableSocials(undefined), []);
});
