export default function Sidebar({
  currentBrand,
  profile,
  navigation,
  activePage,
  setActivePage,
  handleLogout,
  isPlatformAdmin,
}) {
  return (
    <aside className="sidebar">
      <div className="sidebar-brand">
        <p className="eyebrow">MULTI-BRAND PLATFORM</p>
        <h2>Vendor Portal</h2>
      </div>

      <div className="sidebar-workspace">
        <span className="workspace-label">WORKSPACE</span>
        <strong>{currentBrand}</strong>
      </div>

      <nav className="sidebar-nav">
        <span className="nav-label">MENU</span>

        {navigation.map((item) => (
          <button
            key={item}
            className={`nav-item ${activePage === item ? 'active' : ''}`}
            onClick={() => setActivePage(item)}
          >
            {item}
          </button>
        ))}

                {isPlatformAdmin && (
          <button
            className={`nav-item ${activePage === 'Admin' ? 'active' : ''}`}
            onClick={() => setActivePage('Admin')}
          >
            Platform Admin
          </button>
        )}
        
      </nav>

      <div className="sidebar-footer">
        <span>{profile?.display_name || 'Vendor'}</span>
        <button onClick={handleLogout}>Sign out</button>
      </div>
    </aside>
  );
}
