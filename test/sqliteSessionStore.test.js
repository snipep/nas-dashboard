const { initDb } = require('../server/db');
const { SQLiteSessionStore } = require('../server/lib/sqliteSessionStore');

describe('SQLiteSessionStore', () => {
  let db, store;

  beforeEach(() => {
    db = initDb(':memory:');
    store = new SQLiteSessionStore(db);
  });

  afterEach(() => db.close());

  test('set then get returns the same session data', (done) => {
    const sessionData = { userId: 1, cookie: { maxAge: 60000 } };
    store.set('sid-1', sessionData, (err) => {
      expect(err).toBeNull();
      store.get('sid-1', (err, result) => {
        expect(err).toBeNull();
        expect(result).toEqual(sessionData);
        done();
      });
    });
  });

  test('get on unknown sid returns null', (done) => {
    store.get('nonexistent', (err, result) => {
      expect(err).toBeNull();
      expect(result).toBeNull();
      done();
    });
  });

  test('destroy removes the session', (done) => {
    store.set('sid-2', { cookie: {} }, () => {
      store.destroy('sid-2', (err) => {
        expect(err).toBeNull();
        store.get('sid-2', (err, result) => {
          expect(result).toBeNull();
          done();
        });
      });
    });
  });

  test('get on an expired session returns null and deletes the row', (done) => {
    store.set('sid-3', { cookie: { maxAge: -1000 } }, () => {
      store.get('sid-3', (err, result) => {
        expect(result).toBeNull();
        const row = db.prepare('SELECT * FROM sessions WHERE sid = ?').get('sid-3');
        expect(row).toBeUndefined();
        done();
      });
    });
  });

  test('set() sweeps other expired rows even without being asked for them', (done) => {
    store.set('sid-expired', { cookie: { maxAge: -1000 } }, () => {
      store.set('sid-fresh', { cookie: { maxAge: 60000 } }, (err) => {
        expect(err).toBeNull();
        const row = db.prepare('SELECT * FROM sessions WHERE sid = ?').get('sid-expired');
        expect(row).toBeUndefined();
        done();
      });
    });
  });
});
