
export default function Account({
  profile,
  session,
  brandNames,
  handleLogout,
}) {
  return (
    <section className="content-panel">
      <p className="eyebrow">PROFILE</p>
      <h1>Account</h1>

      <div className="account-details">
        <p>
          <strong>Name</strong>
          <span>{profile?.display_name || 'Not assigned'}</span>
        </p>
        <p>
          <strong>Email</strong>
          <span>{session.user.email}</span>
        </p>
        <p>
          <strong>Platform role</strong>
          <span>{profile?.platform_role || 'Not assigned'}</span>
        </p>
        <p>
          <strong>Brand</strong>
          <span>{brandNames.join(', ') || 'Not assigned'}</span>
        </p>
      </div>

      <button className="logout-button" onClick={handleLogout}>
        Sign out
      </button>
    </section>
  );
}
