const bcrypt = require('bcrypt');

function createUser(db, { username, password, role }) {
  const passwordHash = bcrypt.hashSync(password, 10);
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
  return bcrypt.compareSync(plainPassword, user.password_hash);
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
