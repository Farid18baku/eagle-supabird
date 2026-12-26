'use strict';
// A small stand-in for the SupaBird API, its upload links and its video storage.
const http = require('http');

async function startMock() {
  const mock = { log: [], overrides: {}, mediaPolls: 0, jobPolls: 0 };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const entry = { method: req.method, path: req.url, headers: req.headers, body };
      mock.log.push(entry);
      const [status, data, headers = {}] = route(entry);
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    });
  });

  function route({ method, path }) {
    const key = `${method} ${path}`;
    const queue = mock.overrides[key];
    if (queue && queue.length) return queue.shift();
    if (key === 'GET /v1/me') return [200, { name: 'Test Account', plan: 'pro' }];
    if (key === 'GET /v1/social-sets') return [200, { data: [] }];
    if (key === 'POST /v1/media') return [201, { id: 'm1', status: 'pending', upload_url: `${mock.url}/up/tok` }];
    if (key === 'POST /up/tok/video-url')
      return [200, { uploadUrl: `${mock.url}/r2/clip`, method: 'PUT', headers: { 'Content-Type': 'video/mp4' }, r2_key: 'k/clip' }];
    if (key === 'PUT /r2/clip') return [200, ''];
    if (key === 'POST /up/tok') return [200, { success: true }];
    if (key === 'GET /v1/media/m1') return [200, { id: 'm1', status: ++mock.mediaPolls > 1 ? 'ready' : 'pending' }];
    if (key === 'POST /v1/drafts') return [201, { id: 'd1', status: 'draft' }];
    if (key === 'POST /v1/posts') return [201, { id: 'p1', status: 'scheduled', scheduled_at: '2027-01-02T10:00:00.000Z' }];
    return [404, { error: 'not_found', message: 'No route' }];
  }

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => new Promise((r) => server.close(r));
  mock.calls = () => mock.log.map((e) => `${e.method} ${e.path}`);
  return mock;
}

module.exports = { startMock };
