'use strict';
// The send form's rules, kept apart from the window so they can be tested.
const { MAX_FILES } = require('./files');

const NETWORKS = {
  x: 'X',
  linkedin: 'LinkedIn',
  threads: 'Threads',
  bluesky: 'Bluesky',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  facebook: 'Facebook Page',
};

/** The accounts of a social set that the API can post to. */
function postableSocials(set) {
  return ((set && set.socials) || []).filter((s) => NETWORKS[s.network] && s.api_can_post !== false);
}

/** Why the form can't be sent yet, or '' when it can. */
function formProblem(form, now = Date.now()) {
  if (!form.files.length) return 'Select images or videos in Eagle, then press Reload.';
  if (form.files.length > MAX_FILES) return `Select up to ${MAX_FILES} files.`;
  if (form.files.some((f) => f.problem)) return 'Remove the files that can\u2019t be sent.';
  if (!form.socialSetId) return 'Pick a social set.';
  if (!form.networks.length) return 'Pick at least one network.';
  if (!form.caption.trim()) return 'Write a caption.';
  if (form.caption.length > 25000) return 'The caption is over 25,000 characters.';
  if (form.mode === 'time') {
    const at = Date.parse(form.time);
    if (Number.isNaN(at)) return 'Pick a date and time.';
    if (at <= now) return 'Pick a time in the future.';
    if (at > now + 365 * 24 * 3600 * 1000) return 'Pick a time within a year.';
  }
  if (form.mode !== 'draft' && form.networks.includes('tiktok')) {
    if (!form.tiktokPrivacy) return 'Choose who can see the TikTok post.';
    if (!form.tiktokConsent) return "Agree to TikTok's Music Usage Confirmation.";
  }
  return '';
}

/** The endpoint and JSON body. Never sends post_now. */
function buildRequest(form, mediaId) {
  const body = {
    text: form.caption.trim(),
    networks: form.networks,
    social_set: form.socialSetId,
    media_ids: [mediaId],
  };
  if (form.mode === 'draft') return { draft: true, body };
  if (form.mode === 'next') body.next_slot = true;
  else if (form.mode === 'time') body.scheduled_at = new Date(form.time).toISOString();
  else throw new Error('Unknown send option.');
  if (form.networks.includes('tiktok')) {
    body.tiktok = { privacy: form.tiktokPrivacy, music_consent: form.tiktokConsent === true };
  }
  return { draft: false, body };
}

/** Lines to show after a successful send. */
function resultNotes(result) {
  const name = (n) => NETWORKS[n] || n;
  const cross = result.cross_post || {};
  return [...(result.warnings || []), ...(cross.skipped || []), ...(cross.warnings || [])].map((w) =>
    typeof w === 'string' ? w : `${name(w.network)}: ${w.reason || w.message}`,
  );
}

/** Uploads the files, then saves a draft or schedules. */
async function send(client, form, onProgress = () => {}) {
  const problem = formProblem(form);
  if (problem) throw new Error(problem);
  const mediaId = await client.uploadMedia(form.files, onProgress);
  const { draft, body } = buildRequest(form, mediaId);
  onProgress(draft ? 'Saving the draft' : 'Scheduling');
  const result = draft ? await client.createDraft(body) : await client.createPost(body);
  return { draft, id: result.id, scheduledAt: result.scheduled_at || null, notes: resultNotes(result) };
}

module.exports = { NETWORKS, postableSocials, formProblem, buildRequest, resultNotes, send };
