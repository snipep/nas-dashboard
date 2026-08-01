const fs = require('fs');
const os = require('os');
const path = require('path');
const { Writable } = require('stream');
const pino = require('pino');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('POST /api/files/upload', () => {
  let db, app, root, agent;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-upload-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    fs.mkdirSync(path.join(root, 'Vishdocs'));

    db = initDb(':memory:');
    const user = await createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    grantPermission(db, { userId: user.id, folderPath: 'Vishdocs', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('uploads a file to a write-granted folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('lecture notes content'), 'notes.txt');

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('notes.txt');
    const written = fs.readFileSync(path.join(root, 'CatCourse', 'notes.txt'), 'utf8');
    expect(written).toBe('lecture notes content');
  });

  test('preserves a UTF-8 filename instead of storing it as latin1 mojibake', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('résumé content'), 'café-tëst.txt');

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('café-tëst.txt');
    // The mojibake failure mode writes "cafÃ©-tÃ«st.txt" to disk, so assert on
    // the real directory entry rather than trusting the response alone.
    expect(fs.readdirSync(path.join(root, 'CatCourse'))).toContain('café-tëst.txt');
  });

  test('rejects upload to a read-only folder', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'Vishdocs' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect(res.status).toBe(403);
  });

  test('rejects upload with a path-traversal target', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: '../../etc' })
      .attach('file', Buffer.from('x'), 'x.txt');
    expect([400, 403]).toContain(res.status);
  });

  test('dot-segment path confusion cannot bypass write-access check', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse/../Vishdocs' })
      .attach('file', Buffer.from('x'), 'sneaky.txt');
    expect(res.status).toBe(403);
    expect(fs.existsSync(path.join(root, 'Vishdocs', 'sneaky.txt'))).toBe(false);
  });

  test('malicious filename cannot escape the target directory', async () => {
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('evil'), '../../evil.txt');
    // path.basename('../../evil.txt') === 'evil.txt' -- a valid filename, so
    // the sanitized upload succeeds (200), but it must land safely inside
    // the write-granted destination, never at/above root.
    expect(res.status).toBe(200);
    expect(res.body.name).toBe('evil.txt');
    expect(fs.existsSync(path.join(root, 'CatCourse', 'evil.txt'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'evil.txt'))).toBe(false);
    expect(fs.existsSync(path.join(path.dirname(root), 'evil.txt'))).toBe(false);
  });

  test('rejects a file larger than the configured upload limit with 413', async () => {
    const limitedApp = createApp(
      {
        rootDir: root,
        sessionSecret: 'test-secret',
        dbPath: ':memory:',
        maxUploadSizeBytes: 64,
      },
      db
    );
    const limitedAgent = request.agent(limitedApp);
    await limitedAgent.post('/api/auth/login').send({ username: 'student', password: 'pw' });

    const res = await limitedAgent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.alloc(1024, 'x'), 'huge.bin');

    expect(res.status).toBe(413);
    expect(res.body).toEqual({ error: 'File exceeds maximum upload size' });
  });

  test('a file at or under the limit still uploads', async () => {
    const limitedApp = createApp(
      { rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:', maxUploadSizeBytes: 1024 },
      db
    );
    const limitedAgent = request.agent(limitedApp);
    await limitedAgent.post('/api/auth/login').send({ username: 'student', password: 'pw' });

    const res = await limitedAgent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.alloc(64, 'x'), 'small.bin');

    expect(res.status).toBe(200);
  });
});

describe('file operation audit logging', () => {
  let db, root;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-audit-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    db = initDb(':memory:');
    const user = await createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('a successful upload emits an audit line naming the user and path', async () => {
    let output = '';
    const sink = new Writable({
      write(chunk, encoding, callback) {
        output += chunk.toString();
        callback();
      },
    });
    const app = createApp(
      { rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' },
      db,
      pino({ level: 'info' }, sink)
    );

    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
    const res = await agent
      .post('/api/files/upload')
      .query({ path: 'CatCourse' })
      .attach('file', Buffer.from('notes'), 'notes.txt');
    expect(res.status).toBe(200);

    const auditLine = output
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .find((entry) => entry.msg === 'File operation: upload');

    expect(auditLine).toBeDefined();
    expect(auditLine.username).toBe('student');
    expect(auditLine.operation).toBe('upload');
    expect(auditLine.path).toBe(path.join('CatCourse', 'notes.txt'));
  });

  test('login success and failure are both logged, never with the password', async () => {
    let output = '';
    const sink = new Writable({
      write(chunk, encoding, callback) {
        output += chunk.toString();
        callback();
      },
    });
    const app = createApp(
      { rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' },
      db,
      pino({ level: 'info' }, sink)
    );

    await request(app).post('/api/auth/login').send({ username: 'student', password: 'pw' });
    await request(app).post('/api/auth/login').send({ username: 'student', password: 'wrongpass' });

    expect(output).toContain('Login succeeded');
    expect(output).toContain('Login failed');
    expect(output).not.toContain('wrongpass');
  });
});
