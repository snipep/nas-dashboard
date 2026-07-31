const session = require('express-session');

class SQLiteSessionStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        sid TEXT PRIMARY KEY,
        session TEXT NOT NULL,
        expires INTEGER NOT NULL
      )
    `);
  }

  get(sid, callback) {
    try {
      const row = this.db.prepare('SELECT session, expires FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expires < Date.now()) {
        this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.session));
    } catch (err) {
      callback(err);
    }
  }

  set(sid, sessionData, callback) {
    try {
      this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
      const maxAge = (sessionData.cookie && sessionData.cookie.maxAge) || 86400000;
      const expires = Date.now() + maxAge;
      this.db
        .prepare(
          `INSERT INTO sessions (sid, session, expires) VALUES (?, ?, ?)
           ON CONFLICT(sid) DO UPDATE SET session = excluded.session, expires = excluded.expires`
        )
        .run(sid, JSON.stringify(sessionData), expires);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  destroy(sid, callback) {
    try {
      this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      callback(null);
    } catch (err) {
      callback(err);
    }
  }

  touch(sid, sessionData, callback) {
    this.set(sid, sessionData, callback);
  }
}

module.exports = { SQLiteSessionStore };
