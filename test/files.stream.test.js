const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const { grantPermission } = require('../server/lib/permissionModel');
const { createApp } = require('../server/app');

describe('file streaming', () => {
  let db, app, root, agent, videoPath;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-stream-'));
    fs.mkdirSync(path.join(root, 'CatCourse'));
    const content = Buffer.from('0123456789'.repeat(10)); // 100 bytes
    videoPath = path.join(root, 'CatCourse', 'lecture.mp4');
    fs.writeFileSync(videoPath, content);

    db = initDb(':memory:');
    const user = createUser(db, { username: 'student', password: 'pw', role: 'user' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });

    app = createApp({ rootDir: root, sessionSecret: 'test-secret', dbPath: ':memory:' }, db);
    agent = request.agent(app);
    await agent.post('/api/auth/login').send({ username: 'student', password: 'pw' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('full request without Range returns 200 with full content', async () => {
    const res = await agent.get('/api/files/stream').query({ path: 'CatCourse/lecture.mp4' });
    expect(res.status).toBe(200);
    expect(res.headers['accept-ranges']).toBe('bytes');
    expect(res.body.length).toBe(100);
  });

  test('ranged request returns 206 with correct byte slice', async () => {
    const res = await agent
      .get('/api/files/stream')
      .query({ path: 'CatCourse/lecture.mp4' })
      .set('Range', 'bytes=10-19');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 10-19/100');
    expect(res.headers['content-length']).toBe('10');
    expect(res.body.toString()).toBe('0123456789'.repeat(10).slice(10, 20));
  });

  test('download forces Content-Disposition attachment', async () => {
    const res = await agent.get('/api/files/download').query({ path: 'CatCourse/lecture.mp4' });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
  });

  test('unauthorized folder returns 404 before touching the file', async () => {
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.writeFileSync(path.join(root, 'Vishdocs', 'private.pdf'), 'secret');
    const res = await agent.get('/api/files/stream').query({ path: 'Vishdocs/private.pdf' });
    expect(res.status).toBe(404);
  });

  test('dot-segment path confusion cannot bypass permission check', async () => {
    fs.mkdirSync(path.join(root, 'Vishdocs'));
    fs.writeFileSync(path.join(root, 'Vishdocs', 'secret.pdf'), 'private');
    const res = await agent.get('/api/files/stream').query({ path: 'CatCourse/../Vishdocs/secret.pdf' });
    expect(res.status).toBe(404);
  });

  test('directory path to /stream returns 400 instead of crashing', async () => {
    const res = await agent.get('/api/files/stream').query({ path: 'CatCourse' });
    expect(res.status).toBe(400);
  });

  test('suffix range request serves the last N bytes', async () => {
    const res = await agent
      .get('/api/files/stream')
      .query({ path: 'CatCourse/lecture.mp4' })
      .set('Range', 'bytes=-20');
    expect(res.status).toBe(206);
    expect(res.headers['content-range']).toBe('bytes 80-99/100');
    expect(res.body.toString()).toBe('0123456789'.repeat(10).slice(80, 100));
  });
});
