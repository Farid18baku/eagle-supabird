'use strict';
// Live check against the real API with a key file: read-only calls and one saved draft. Never schedules.
// Usage: node test/live.js <keyfile> <image> [video]
const fs = require('fs');
const path = require('path');
const { SupaBirdClient, describeError } = require('../plugin/js/api');
const { describeItem } = require('../plugin/js/files');
const { send, postableSocials } = require('../plugin/js/send');

(async () => {
  const [keyFile, ...media] = process.argv.slice(2);
  const client = new SupaBirdClient({ apiKey: fs.readFileSync(keyFile, 'utf8').trim() });
  const me = await client.me();
  console.log('me: ok, plan', me.plan);
  const sets = await client.socialSets();
  console.log('social sets:', sets.length, 'networks:', sets.map((s) => postableSocials(s).map((n) => n.network).join(',')).join(' | '));
  const files = media.map((p) => {
    const ext = path.extname(p).slice(1);
    const file = describeItem({ name: path.basename(p, path.extname(p)), ext, filePath: p, size: fs.statSync(p).size });
    // The window reads this from the video itself; here the test clip is 3 seconds long.
    return file.isVideo ? { ...file, durationSec: 3 } : file;
  });
  const set = sets.find((s) => s.is_default) || sets[0];
  const result = await send(
    client,
    { files, caption: 'Eagle plugin test draft', socialSetId: set.id, networks: ['x'], mode: 'draft' },
    (step) => console.log('  ', step),
  );
  console.log('draft saved:', result.draft, !!result.id, 'notes:', result.notes.length);
  await new SupaBirdClient({ apiKey: 'sb_live_wrongwrongwrong' }).me().catch((e) => console.log('bad key:', e.status, e.code, '->', describeError(e)));
})().catch((e) => {
  console.error('FAILED', e.status, e.code, e.message);
  process.exit(1);
});
