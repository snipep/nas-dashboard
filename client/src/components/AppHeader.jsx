import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function AppHeader() {
  const { user, logout } = useAuth();
  const [error, setError] = useState(null);

  if (!user) return null;

  async function handleLogout() {
    setError(null);
    try {
      await logout();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <header className="app-header">
      <nav>
        <Link to="/">Files</Link>
        {user.role === 'admin' && <Link to="/admin">Admin</Link>}
      </nav>
      <span className="signed-in-as">Signed in as {user.username}</span>
      <button onClick={handleLogout}>Logout</button>
      {error && <p role="alert">{error}</p>}
    </header>
  );
}
