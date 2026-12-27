'use strict';
const express = require('express');
const jwt = require('jsonwebtoken');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const derive = require('node:util').promisify(crypto.scrypt);
const rules = require('../src/rules');
const focus = require('../src/focus-core');
const random = () => crypto.randomBytes(32).toString('hex');

function createApp(dir = path.join(__dirname, 'data'), clock = Date.now) {
  fs.mkdirSync(dir, { recursive: true });
  const keyFile = path.join(dir, 'jwt.key');
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, random(), { flag: 'wx', mode: 0o600 });
  const secret = fs.readFileSync(keyFile);
  const db = new DatabaseSync(path.join(dir, 'star.sqlite'));
  db.exec(fs.readFileSync(path.join(__dirname, 'sqlite.sql'), 'utf8'));
  const app = express();
  app.locals.close = () => db.close();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    next();
  });
  app.use(express.static(path.resolve(__dirname, '../src'), { index: 'index.html' }));
  const api = express.Router();
  app.use('/api/v1', api);
  api.use(express.json({ limit: '256kb' }));
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  const attempts = new Map();
  const account = db.prepare('SELECT * FROM accounts WHERE id=?');
  const findName = db.prepare('SELECT * FROM accounts WHERE name=?');
  function view(row) {
    const state = JSON.parse(row.snapshot);
    rules.refresh(state);
    return { serverTime: clock(), account: row.id, name: row.name, revision: row.revision, state };
  }

  api.post(['/register', '/login'], async (req, res) => {
    const now = Date.now();
    for (const [k, v] of attempts) if (now > v.until) attempts.delete(k);
    const limit = attempts.get(req.ip) || { count: 0, until: now + 60000 };
    attempts.set(req.ip, limit);
    if (++limit.count > 30) return res.status(429).json({ error: '访问频繁，请稍后重试' });
    const { name, password } = req.body || {};
    if (
      typeof name !== 'string' ||
      !/^[\p{L}\p{N}_-]{2,24}$/u.test(name) ||
      typeof password !== 'string' ||
      password.length < 8 ||
      password.length > 128
    ) {
      return res
        .status(400)
        .json({ error: '用户名需 2–24 位字母、数字、汉字、下划线或短横线，密码需 8–128 位' });
    }
    const register = req.path === '/register';
    let row = findName.get(name);
    const salt = row?.salt || random();
    const digest = await derive(password, salt, 64);
    if (register) {
      const id = crypto.randomUUID();
      const result = db
        .prepare('INSERT OR IGNORE INTO accounts(id,name,salt,digest,snapshot) VALUES(?,?,?,?,?)')
        .run(id, name, salt, digest.toString('hex'), JSON.stringify(rules.initial(name)));
      if (!result.changes) return res.status(409).json({ error: '用户名已注册' });
      row = account.get(id);
    } else if (!row || !crypto.timingSafeEqual(digest, Buffer.from(row.digest, 'hex'))) {
      return res.status(401).json({ error: '用户名或密码错误' });
    }
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(now);
    const session = random();
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(session, row.id, now + 7 * 86400000);
    const token = jwt.sign({ sub: row.id, jti: session }, secret, {
      expiresIn: '7d',
      algorithm: 'HS256',
    });
    res.json({ ...view(row), token });
  });

  api.use((req, res, next) => {
    try {
      const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1];
      const { sub, jti } = jwt.verify(token, secret, { algorithms: ['HS256'] });
      const session = db
        .prepare('SELECT * FROM sessions WHERE id=? AND account=? AND expires>?')
        .get(jti, sub, Date.now());
      if (!session) throw Error('expired');
      req.session = session;
    } catch {
      return res.status(401).json({ error: '登录已过期，请重新登录' });
    }
    next();
  });
  api.post('/logout', (req, res) => {
    db.prepare('DELETE FROM sessions WHERE id=?').run(req.session.id);
    res.sendStatus(204);
  });
  api.get('/state', (req, res) => res.json(view(account.get(req.session.account))));
  // Timer transitions require a live connection. The server never trusts a client duration elapsed.
  api.post('/focus', (req, res) => {
    const id = req.session.account;
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = account.get(id);
      const state = JSON.parse(row.snapshot);
      const reason = focus.transition(state, req.body || {}, clock(), random(), rules);
      if (!reason) {
        row.revision++;
        row.snapshot = JSON.stringify(state);
        db.prepare('UPDATE accounts SET snapshot=?, revision=? WHERE id=?').run(
          row.snapshot,
          row.revision,
          id,
        );
      }
      db.exec('COMMIT');
      res.status(reason ? 409 : 200).json({ ...view(row), error: reason });
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  });

  api.post('/sync', (req, res) => {
    const { ops, revision } = req.body || {};
    if (
      !Array.isArray(ops) ||
      ops.length > 50 ||
      ops.some((op) => typeof op?.key !== 'string' || !/^[a-f0-9]{32}$/.test(op.key))
    ) {
      return res.status(400).json({ error: '操作格式错误或单批超过 50 条' });
    }
    const id = req.session.account;
    const errors = [];
    // Keep deduplication and the state update in the same write transaction.
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = account.get(id);
      const state = JSON.parse(row.snapshot);
      rules.refresh(state);
      const previous = db.prepare('SELECT reason FROM receipts WHERE account=? AND operation=?');
      const record = db.prepare('INSERT INTO receipts VALUES(?,?,?)');
      let version = row.revision;
      for (const op of ops) {
        const seen = previous.get(id, op.key);
        const reason = seen ? seen.reason : rules.apply(state, op);
        if (!seen) {
          record.run(id, op.key, reason);
          if (!reason) version++;
        }
        if (reason) errors.push({ key: op.key, reason });
      }
      if (version !== row.revision) {
        db.prepare('UPDATE accounts SET snapshot=?, revision=? WHERE id=?').run(
          JSON.stringify(state),
          version,
          id,
        );
      }
      db.exec('COMMIT');
      rules.refresh(state);
      res.json({
        serverTime: clock(),
        revision: version,
        errors,
        state: ops.length || version !== revision ? state : undefined,
      });
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  });
  app.use((err, req, res, next) => {
    if (err.status === 400 || err.status === 413)
      return res.status(err.status).json({ error: '请求格式或大小错误' });
    console.error(err.message);
    res.status(500).json({ error: '服务器暂时不可用' });
  });
  return app;
}
module.exports = { createApp };
if (require.main === module) {
  const port = Number(process.env.PORT || 8081);
  const host = process.env.HOST || '127.0.0.1';
  createApp().listen(port, host, () => {
    console.log('星之契约 http://localhost:' + port);
    if (host === '0.0.0.0') {
      for (const net of Object.values(require('node:os').networkInterfaces()).flat()) {
        if (net.family === 'IPv4' && !net.internal)
          console.log('局域网 http://' + net.address + ':' + port);
      }
    }
  });
}
