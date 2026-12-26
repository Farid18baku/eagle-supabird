'use strict';
// SupaBird REST API client. Docs: https://api.supabird.io/v1/docs
// The API key goes only to the API itself, never to an upload or storage link.
const fs = require('fs');
const { request } = require('./transport');

const API_BASE = 'https://api.supabird.io';

class SupaBirdError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message);
    this.name = 'SupaBirdError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Plain-language message for a failed call. */
function describeError(e) {
  if (!(e instanceof SupaBirdError)) {
    const net = e && /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|timed out|socket/i.test(`${e.code} ${e.message}`);
    return net ? 'Could not reach SupaBird. Check your internet connection and try again.' : (e && e.message) || String(e);
  }
  switch (e.code) {
    case 'invalid_api_key':
    case 'missing_credentials':
      return 'This API key is not valid. Create a new key in SupaBird under Profile, API & Apps.';
    case 'plan_required':
      return 'SupaBird Pro or a trial is needed. SupaBird is a paid app with a free trial; there is no free plan.';
    case 'credits_exhausted':
      return 'Your SupaBird credits are used up.';
    case 'rate_limited':
      return `Too many requests. Try again in ${e.retryAfter || 60} seconds.`;
    case 'social_set_required':
      return 'Your account has several social sets. Pick one and send again.';
    case 'social_set_not_found':
      return "That social set no longer exists. Reload and pick another.";
    case 'social_set_paused':
      return 'This social set is paused. Reactivate it in SupaBird, or save a draft.';
    case 'no_free_slot':
      return 'No free posting slot in the next 8 days. Pick a date and time, or save a draft.';
    case 'media_expired':
      return 'The upload expired. Send again.';
    case 'media_too_many':
      return 'A post can hold up to 20 files.';
    case 'job_timeout':
      return e.message;
    case 'payload_too_large':
      return 'This is too large for SupaBird. Try smaller files or shorter text.';
    default:
      if (e.status === 413) return 'A file is too large for SupaBird. Export a smaller copy and try again.';
      if (e.status === 415) return "SupaBird doesn't accept this file type.";
      if (e.status >= 500) return 'SupaBird had a problem. Try again in a moment.';
      return e.message || `SupaBird returned an error (${e.status}).`;
  }
}

function toError(res) {
  let data = null;
  try {
    data = JSON.parse(res.text);
  } catch {
    // not JSON
  }
  // API errors are {"error": "<code>", "message": "..."}; upload links answer {"success": false, "error": "<sentence>"}.
  const raw = data && typeof data.error === 'string' ? data.error : '';
  const isCode = /^[a-z0-9_]+$/.test(raw);
  const message = (data && data.message) || (!isCode && raw) || `HTTP ${res.status}`;
  const retry = Number(res.headers['retry-after']);
  return new SupaBirdError(res.status, isCode ? raw : 'error', message, retry > 0 ? retry : undefined);
}

function parse(res) {
  if (res.status < 200 || res.status > 299) throw toError(res);
  if (!res.text) return {};
  try {
    return JSON.parse(res.text);
  } catch {
    throw new SupaBirdError(res.status, 'bad_response', 'SupaBird sent an answer the plugin could not read.');
  }
}

class SupaBirdClient {
  constructor({ apiKey, baseUrl = API_BASE, pollMs = 2000, sleep, onWait } = {}) {
    this.apiKey = String(apiKey || '').trim();
    this.base = baseUrl;
    this.pollMs = pollMs;
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.onWait = onWait || (() => {});
  }

  /** One API call. A 429 is retried (the server did nothing), after Retry-After, at most twice. */
  async call(method, path, body) {
    for (let attempt = 0; ; attempt++) {
      const res = await request(`${this.base}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status === 429 && attempt < 2) {
        const wait = Number(res.headers['retry-after']) || 5;
        if (wait <= 65) {
          this.onWait(wait);
          await this.sleep(wait * 1000);
          continue;
        }
      }
      const data = parse(res);
      return res.status === 202 && data.job_id ? this.waitForJob(data.job_id) : data;
    }
  }

  /** A slow call answers 202 with a job: poll it and return what the call would have answered. */
  async waitForJob(jobId) {
    for (let i = 0; i < 150; i++) {
      await this.sleep(this.pollMs);
      const job = await this.call('GET', `/v1/jobs/${encodeURIComponent(jobId)}`);
      if (job.status === 'running') continue;
      const result = job.result || {};
      if (job.status === 'completed' && !(job.http_status >= 300)) return result;
      throw new SupaBirdError(
        job.http_status || 422,
        /^[a-z0-9_]+$/.test(result.error) ? result.error : 'request_failed',
        result.message || job.error || 'SupaBird could not finish the request.',
      );
    }
    throw new SupaBirdError(504, 'job_timeout', 'SupaBird is still working on it. Check SupaBird before sending again.');
  }

  me() {
    return this.call('GET', '/v1/me');
  }

  async socialSets() {
    return (await this.call('GET', '/v1/social-sets')).data || [];
  }

  createDraft(body) {
    return this.call('POST', '/v1/drafts', body);
  }

  createPost(body) {
    return this.call('POST', '/v1/posts', body);
  }

  /** Upload and storage links must be https (http only for a local test server). */
  checkLink(url) {
    const u = new URL(url);
    const localTest = this.base.startsWith('http://127.0.0.1') && u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !localTest) throw new Error('SupaBird gave an unsafe upload link.');
    return url;
  }

  /**
   * Uploads files (from describeItem, videos with durationSec) as one upload and returns its id
   * once SupaBird reports it ready.
   */
  async uploadMedia(files, onProgress = () => {}) {
    const videos = files.filter((f) => f.isVideo);
    const images = files.filter((f) => !f.isVideo);
    // Sizes are read from disk, as Eagle's stored size can be out of date.
    const sizes = new Map(files.map((f) => [f, fs.statSync(f.path).size]));
    const first = videos[0] || images[0];
    const upload = await this.call('POST', '/v1/media', {
      type: videos.length ? 'video' : 'image',
      filename: first.filename.slice(-200),
      content_type: first.contentType,
    });
    if (!upload.upload_url) throw new Error('SupaBird gave no upload link.');
    const uploadUrl = this.checkLink(upload.upload_url);

    const fields = [];
    for (const [index, video] of videos.entries()) {
      const label = `Uploading video ${index + 1} of ${videos.length}`;
      onProgress(label);
      const target = parse(
        await request(`${uploadUrl}/video-url`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            filename: video.filename,
            mimeType: video.contentType,
            size: sizes.get(video),
            duration: video.durationSec || 0,
          }),
        }),
      );
      const put = await request(this.checkLink(target.uploadUrl), {
        method: target.method || 'PUT',
        headers: target.headers || { 'Content-Type': video.contentType },
        body: [{ path: video.path, size: sizes.get(video) }],
        onSent: (sent, total) => onProgress(`${label} (${Math.floor((sent / total) * 100)}%)`),
      });
      if (put.status < 200 || put.status > 299) {
        throw new SupaBirdError(put.status, 'storage_error', `The video upload failed (HTTP ${put.status}).`);
      }
      fields.push({ name: 'video_r2_key', value: target.r2_key });
    }

    const boundary = `----supabird${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
    const parts = [];
    for (const f of fields) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"\r\n\r\n${f.value}\r\n`));
    }
    for (const f of images) {
      parts.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="images"; filename="${f.filename}"\r\nContent-Type: ${f.contentType}\r\n\r\n`,
        ),
        { path: f.path, size: sizes.get(f) },
        Buffer.from('\r\n'),
      );
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    if (images.length) onProgress(`Uploading ${images.length === 1 ? 'the image' : `${images.length} images`}`);
    parse(
      await request(uploadUrl, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': `multipart/form-data; boundary=${boundary}` },
        body: parts,
      }),
    );

    onProgress('SupaBird is processing the files');
    for (let i = 0; i < 150; i++) {
      const state = await this.call('GET', `/v1/media/${encodeURIComponent(upload.id)}`);
      if (state.status === 'ready') return upload.id;
      await this.sleep(this.pollMs);
    }
    throw new Error('The upload did not finish in time. Try again.');
  }
}

module.exports = { API_BASE, SupaBirdClient, SupaBirdError, describeError };
