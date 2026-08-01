import { useEffect, useState, useCallback } from 'react';
import { apiFetch } from '../api/client';

export default function AdminPage() {
  const [users, setUsers] = useState([]);
  const [permissionsByUser, setPermissionsByUser] = useState({});
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'user' });
  const [grantForm, setGrantForm] = useState({ userId: '', folderPath: '', access: 'read' });
  const [error, setError] = useState(null);

  const loadUsers = useCallback(() => {
    apiFetch('/admin/users').then(setUsers).catch((err) => setError(err.message));
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  async function loadPermissions(userId) {
    const perms = await apiFetch(`/admin/users/${userId}/permissions`);
    setPermissionsByUser((prev) => ({ ...prev, [userId]: perms }));
  }

  async function handleCreateUser(e) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/admin/users', { method: 'POST', body: JSON.stringify(newUser) });
      setNewUser({ username: '', password: '', role: 'user' });
      loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteUser(id) {
    setError(null);
    try {
      await apiFetch(`/admin/users/${id}`, { method: 'DELETE' });
      loadUsers();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleGrant(e) {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch(`/admin/users/${grantForm.userId}/permissions`, {
        method: 'POST',
        body: JSON.stringify({ folderPath: grantForm.folderPath, access: grantForm.access }),
      });
      loadPermissions(grantForm.userId);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleRevoke(userId, permissionId) {
    setError(null);
    try {
      await apiFetch(`/admin/permissions/${permissionId}`, { method: 'DELETE' });
      loadPermissions(userId);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="admin-page">
      <h1>Admin</h1>
      {error && <p role="alert">{error}</p>}

      <section>
        <h2>Users</h2>
        <ul>
          {users.map((user) => (
            <li key={user.id}>
              {user.username} ({user.role}){' '}
              <button onClick={() => handleDeleteUser(user.id)}>Delete</button>
              <button onClick={() => loadPermissions(user.id)}>Show permissions</button>
              <ul>
                {(permissionsByUser[user.id] || []).map((perm) => (
                  <li key={perm.id}>
                    {perm.folder_path} ({perm.access}){' '}
                    <button onClick={() => handleRevoke(user.id, perm.id)}>Revoke</button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Create user</h2>
        <form onSubmit={handleCreateUser}>
          <input
            placeholder="username"
            value={newUser.username}
            onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
          />
          <input
            placeholder="password"
            type="password"
            value={newUser.password}
            onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
          />
          <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}>
            <option value="user">user</option>
            <option value="admin">admin</option>
          </select>
          <button type="submit">Create</button>
        </form>
      </section>

      <section>
        <h2>Grant folder permission</h2>
        <form onSubmit={handleGrant}>
          <select
            value={grantForm.userId}
            onChange={(e) => setGrantForm({ ...grantForm, userId: e.target.value })}
          >
            <option value="">Select user</option>
            {users.map((user) => (
              <option key={user.id} value={user.id}>
                {user.username}
              </option>
            ))}
          </select>
          <input
            placeholder="folder path, e.g. CatCourse"
            value={grantForm.folderPath}
            onChange={(e) => setGrantForm({ ...grantForm, folderPath: e.target.value })}
          />
          <select
            value={grantForm.access}
            onChange={(e) => setGrantForm({ ...grantForm, access: e.target.value })}
          >
            <option value="read">read</option>
            <option value="write">write</option>
          </select>
          <button type="submit">Grant</button>
        </form>
      </section>
    </div>
  );
}
