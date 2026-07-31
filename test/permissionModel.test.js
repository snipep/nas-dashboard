const { initDb } = require('../server/db');
const { createUser } = require('../server/models/users');
const {
  grantPermission,
  listPermissions,
  revokePermission,
  checkAccess,
  getVisibleRootEntries,
} = require('../server/lib/permissionModel');

describe('permissionModel', () => {
  let db, admin, user;

  beforeEach(async () => {
    db = initDb(':memory:');
    admin = await createUser(db, { username: 'admin', password: 'x', role: 'admin' });
    user = await createUser(db, { username: 'student', password: 'x', role: 'user' });
  });

  afterEach(() => db.close());

  test('admin always gets write access', () => {
    expect(checkAccess(db, { ...admin, role: 'admin' }, 'anything/at/all')).toBe('write');
  });

  test('user with no grants gets null', () => {
    expect(checkAccess(db, user, 'CatCourse')).toBeNull();
  });

  test('exact folder grant matches', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'CatCourse')).toBe('read');
  });

  test('grant covers nested subfolders, including newly created ones', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    expect(checkAccess(db, user, 'CatCourse/DILR Lectures')).toBe('write');
    expect(checkAccess(db, user, 'CatCourse/Quant Lecture/Time Speed Distance')).toBe('write');
    expect(checkAccess(db, user, 'CatCourse/NewBatch2026')).toBe('write');
  });

  test('grant does not leak into a sibling folder with a similar name', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'CatCourseExtra')).toBeNull();
  });

  test('unrelated path outside any grant returns null', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    expect(checkAccess(db, user, 'Vishdocs')).toBeNull();
    expect(checkAccess(db, user, 'images/103')).toBeNull();
  });

  test('revokePermission removes a grant', () => {
    const grant = grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    revokePermission(db, grant.id);
    expect(listPermissions(db, user.id)).toHaveLength(0);
    expect(checkAccess(db, user, 'CatCourse')).toBeNull();
  });

  test('getVisibleRootEntries only returns granted top-level folders', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'read' });
    const visible = getVisibleRootEntries(db, user, ['CatCourse', 'Vishdocs', 'images', 'template', 'dump']);
    expect(visible).toEqual(['CatCourse']);
  });

  test('a more specific grant at a deeper path overrides a broader grant, even read overriding write', () => {
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse', access: 'write' });
    grantPermission(db, { userId: user.id, folderPath: 'CatCourse/Solutions', access: 'read' });
    expect(checkAccess(db, user, 'CatCourse/Solutions/answer-key.pdf')).toBe('read');
    expect(checkAccess(db, user, 'CatCourse/OtherLecture/notes.pdf')).toBe('write');
  });
});
