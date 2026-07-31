const bcrypt = require('bcrypt');

// bcrypt hashing/comparison costs ~70-80ms of pure CPU. The sync variants block
// the single Node thread, which stalls every in-flight video stream served by
// the same process, so both go through the promise API (work happens on the
// libuv threadpool).
async function createUser(db, { username, password, role }) {
  const passwordHash = await bcrypt.hash(password, 10);
  const info = db
    .prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
    .run(username, passwordHash, role);
  return { id: info.lastInsertRowid, username, role };
}

function findByUsername(db, username) {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username);
}

function findById(db, id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id);
}

function listUsers(db) {
  return db.prepare('SELECT id, username, role, created_at FROM users').all();
}

function deleteUser(db, id) {
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
}

function countUsers(db) {
  return db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
}

function verifyPassword(user, plainPassword) {
  return bcrypt.compare(plainPassword, user.password_hash);
}

module.exports = {
  createUser,
  findByUsername,
  findById,
  listUsers,
  deleteUser,
  countUsers,
  verifyPassword,
};
