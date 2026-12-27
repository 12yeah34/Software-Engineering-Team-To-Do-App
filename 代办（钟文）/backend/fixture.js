const { createApp } = require('./server');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
exports.fixture = async (t, clock) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'star-test-'));
  const app = createApp(dir, clock);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    server.close();
    app.locals.close();
  }
  t.after(() => {
    close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  return { url, dir, close };
};
