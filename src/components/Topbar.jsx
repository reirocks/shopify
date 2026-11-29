export default function Topbar({ currentBrand, profile }) {
  return (
    <header className="topbar">
      <span>{currentBrand} Workspace</span>

      <span className="topbar-role">
        {profile?.platform_role || 'Vendor'}
      </span>
    </header>
  );
}
