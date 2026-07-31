function normalizeFolderPath(folderPath) {
  return folderPath.replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
}

function grantPermission(db, { userId, folderPath, access }) {
  const normalized = normalizeFolderPath(folderPath);
  const info = db
    .prepare('INSERT INTO folder_permissions (user_id, folder_path, access) VALUES (?, ?, ?)')
    .run(userId, normalized, access);
  return { id: info.lastInsertRowid, userId, folderPath: normalized, access };
}

function listPermissions(db, userId) {
  return db.prepare('SELECT * FROM folder_permissions WHERE user_id = ?').all(userId);
}

function revokePermission(db, permissionId) {
  db.prepare('DELETE FROM folder_permissions WHERE id = ?').run(permissionId);
}

function checkAccess(db, user, relativePath) {
  if (user.role === 'admin') {
    return 'write';
  }

  const normalizedPath = normalizeFolderPath(relativePath);
  const grants = listPermissions(db, user.id);

  let bestAccess = null;
  let bestDepth = -1;

  for (const grant of grants) {
    const grantPath = grant.folder_path;
    const isMatch = normalizedPath === grantPath || normalizedPath.startsWith(`${grantPath}/`);
    if (!isMatch) continue;

    const grantDepth = grantPath.length;

    // If this grant is deeper than the current best, it replaces the best entirely
    if (grantDepth > bestDepth) {
      bestDepth = grantDepth;
      bestAccess = grant.access;
    }
    // If this grant is at the same depth as the current best, prefer 'write' over 'read'
    else if (grantDepth === bestDepth && grant.access === 'write' && bestAccess === 'read') {
      bestAccess = 'write';
    }
  }

  return bestAccess;
}

function getVisibleRootEntries(db, user, allRootEntryNames) {
  const grants = listPermissions(db, user.id);
  const grantedTopSegments = new Set(grants.map((grant) => grant.folder_path.split('/')[0]));
  return allRootEntryNames.filter((name) => grantedTopSegments.has(name));
}

module.exports = {
  normalizeFolderPath,
  grantPermission,
  listPermissions,
  revokePermission,
  checkAccess,
  getVisibleRootEntries,
};
