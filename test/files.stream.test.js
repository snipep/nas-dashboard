const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const request = require('supertest');
const { streamFile } = require('../server/lib/streaming');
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
    const user = await createUser(db, { username: 'student', password: 'pw', role: 'user' });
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

  test('an unparseable Range header is ignored and the full file is served', async () => {
    const res = await agent
      .get('/api/files/stream')
      .query({ path: 'CatCourse/lecture.mp4' })
      .set('Range', 'bytes=abc-def');
    expect(res.status).toBe(200);
    expect(res.body.length).toBe(100);
  });

  test('a permitted but nonexistent path returns 404, not 500', async () => {
    const res = await agent.get('/api/files/stream').query({ path: 'CatCourse/does-not-exist.mp4' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
  });

  test('downloading a non-ASCII filename succeeds with an RFC 5987 header', async () => {
    const rawName = 'café ☕.txt';
    fs.writeFileSync(path.join(root, 'CatCourse', rawName), 'accented');

    const res = await agent.get('/api/files/download').query({ path: `CatCourse/${rawName}` });
    expect(res.status).toBe(200);

    const disposition = res.headers['content-disposition'];
    expect(disposition).toContain('attachment');
    // ASCII fallback must be pure printable ASCII so Node's header validator accepts it.
    const fallback = /filename="([^"]*)"/.exec(disposition)[1];
    expect(fallback).toMatch(/^[\x20-\x7E]*$/);
    // ...and the real name must still survive, UTF-8 percent-encoded.
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(rawName)}`);
  });

  test('a filename containing a double quote does not break header quoting', async () => {
    const rawName = 'quo"te.txt';
    fs.writeFileSync(path.join(root, 'CatCourse', rawName), 'quoted');

    const res = await agent.get('/api/files/download').query({ path: `CatCourse/${rawName}` });
    expect(res.status).toBe(200);
    expect(/filename="([^"]*)"/.exec(res.headers['content-disposition'])[1]).toBe("quo'te.txt");
  });
});

describe('streamFile client-disconnect cleanup', () => {
  // Supertest gives no clean handle on an aborted socket, so this drives
  // streamFile directly with a fake response and asserts the fd-releasing
  // destroy() is wired to the response's 'close' event.
  function fakeResponse() {
    const res = new EventEmitter();
    res.headersSent = false;
    res.setHeader = jest.fn();
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.end = jest.fn(() => res);
    return res;
  }

  function fakeStream() {
    const stream = new EventEmitter();
    stream.pipe = jest.fn();
    stream.destroy = jest.fn();
    return stream;
  }

  let root, filePath;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-abort-'));
    filePath = path.join(root, 'lecture.mp4');
    fs.writeFileSync(filePath, Buffer.alloc(100));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('destroys the read stream when a non-ranged request is aborted', () => {
    const stream = fakeStream();
    jest.spyOn(fs, 'createReadStream').mockReturnValue(stream);
    const res = fakeResponse();

    streamFile({ headers: {} }, res, filePath, {});
    expect(stream.pipe).toHaveBeenCalledWith(res);
    expect(stream.destroy).not.toHaveBeenCalled();

    res.emit('close');
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });

  test('destroys the read stream when a ranged request is aborted', () => {
    const stream = fakeStream();
    jest.spyOn(fs, 'createReadStream').mockReturnValue(stream);
    const res = fakeResponse();

    streamFile({ headers: { range: 'bytes=0-9' } }, res, filePath, {});
    expect(fs.createReadStream).toHaveBeenCalledWith(filePath, { start: 0, end: 9 });
    expect(stream.pipe).toHaveBeenCalledWith(res);

    res.emit('close');
    expect(stream.destroy).toHaveBeenCalledTimes(1);
  });
});
