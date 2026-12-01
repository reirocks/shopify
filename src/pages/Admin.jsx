  
import { useEffect, useState } from 'react';

const API_BASE = 'https://multi-brand-platform.rei-12e.workers.dev';

const EMPTY_FORM = {
  name: '',
  slug: '',
  introduced_by: '',
  contact_email: '',
  subdomain: '',
  is_active: true
};

export default function Admin({ session }) {
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [invitingVendorId, setInvitingVendorId] = useState(null);
  const [resettingVendorId, setResettingVendorId] = useState(null);
  const [inviteMessage, setInviteMessage] = useState('');
  const [inviteError, setInviteError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingVendorId, setEditingVendorId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  async function loadVendors() {
    setLoading(true);
    setError('');

    try {
      const response = await fetch(`${API_BASE}/api/admin/vendors`, {
        headers: {
          Authorization: `Bearer ${session.access_token}`
        }
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to load vendors');
      }

      setVendors(data.vendors || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (session?.access_token) {
      loadVendors();
    } else {
      setError('Please sign in again.');
      setLoading(false);
    }
  }, [session?.access_token]);

  function openNewVendorForm() {
    setEditingVendorId(null);
    setForm(EMPTY_FORM);
    setSaveError('');
    setSaveSuccess('');
    setShowForm(true);
  }

  function openEditVendorForm(vendor) {
    setEditingVendorId(vendor.id);
    setForm({
      name: vendor.name || '',
      slug: vendor.slug || '',
      contact_email: vendor.contact_email || '',
      introduced_by: vendor.introduced_by || '',
      subdomain: vendor.subdomain || '',
      is_active: vendor.is_active
    });
    setSaveError('');
    setSaveSuccess('');
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingVendorId(null);
    setForm(EMPTY_FORM);
    setSaveError('');
  }

  function updateField(field, value) {
    setForm(current => ({
      ...current,
      [field]: value
    }));
  }

  async function saveVendor(event) {
    event.preventDefault();

    setSaving(true);
    setSaveError('');
    setSaveSuccess('');

    try {
      const response = await fetch(`${API_BASE}/api/admin/vendors-save`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          ...(editingVendorId ? { id: editingVendorId } : {}),
          ...form
        })
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to save vendor');
      }

      setSaveSuccess(
        editingVendorId
          ? 'Vendor updated successfully.'
          : 'Vendor created successfully.'
      );

      setShowForm(false);
      setEditingVendorId(null);
      setForm(EMPTY_FORM);

      await loadVendors();
    } catch (err) {
      setSaveError(err.message);
    } finally {
      setSaving(false);
    }
  }


  async function createVendorLogin(vendor) {
    if (!vendor.contact_email) {
      setInviteError('Please add a contact email first.');
      setInviteMessage('');
      return;
    }

    const confirmed = window.confirm(
      `Create a login account for ${vendor.contact_email}?`
    );

    if (!confirmed) return;

    setInvitingVendorId(vendor.id);
    setInviteMessage('');
    setInviteError('');

    try {
      const response = await fetch(
        `${API_BASE}/api/admin/vendors-create-login`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            vendorId: vendor.id
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to create vendor login');
      }

      setInviteMessage(
        `Login created for ${data.vendor}. Email: ${data.email}. Temporary password: ${data.temporaryPassword}`
      );

      const credentialsText =
  `Portal: ${data.loginUrl}\n` +
  `Email: ${data.email}\n` +
  `Temporary password: ${data.temporaryPassword}`;

window.prompt(
  'Vendor login created successfully. Copy the credentials below:',
  credentialsText
);

    } catch (err) {
      setInviteError(err.message);
    } finally {
      setInvitingVendorId(null);
    }
  }
  async function resetVendorPassword(vendor) {
    const confirmed = window.confirm(
      `Reset the temporary password for ${vendor.name} (${vendor.contact_email})?`
    );

    if (!confirmed) return;

    setResettingVendorId(vendor.id);
    setInviteMessage('');
    setInviteError('');

    try {
      const response = await fetch(
        `${API_BASE}/api/admin/vendors-reset-password`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            vendorId: vendor.id
          })
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || 'Failed to reset vendor password');
      }

      const credentialsText =
        `Portal: ${data.loginUrl}\n` +
        `Email: ${data.email}\n` +
        `Temporary password: ${data.temporaryPassword}`;

      window.prompt(
        'Temporary password reset successfully. Copy the credentials below:',
        credentialsText
      );

      setInviteMessage(`Temporary password reset for ${vendor.name}.`);

    } catch (err) {
      setInviteError(err.message);
    } finally {
      setResettingVendorId(null);
    }
  }

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div>
          <p className="eyebrow">PLATFORM MANAGEMENT</p>
          <h1>Vendor Management</h1>
          <p>Manage vendors and their storefront settings.</p>
        </div>

        <div className="admin-vendor-count">
          <strong>{vendors.length}</strong>
          <span>Registered vendors</span>
        </div>
      </div>

      <div className="admin-toolbar">
        <button
          type="button"
          className="admin-primary-button"
          onClick={openNewVendorForm}
        >
          Add Vendor
        </button>
      </div>

      {saveSuccess && (
        <p className="admin-success-message">{saveSuccess}</p>
      )}

      {saveError && (
        <p className="error-message">{saveError}</p>
      )}

      {inviteMessage && (
        <p className="admin-success-message">{inviteMessage}</p>
      )}

      {inviteError && (
        <p className="error-message">{inviteError}</p>
      )}
      
      {showForm && (
        <form className="admin-vendor-form" onSubmit={saveVendor}>
          <div className="admin-form-header">
            <h2>{editingVendorId ? 'Edit Vendor' : 'Add Vendor'}</h2>
            <button type="button" onClick={closeForm}>
              Cancel
            </button>
          </div>

          <label>
            Vendor Name
            <input
              type="text"
              value={form.name}
              onChange={event => updateField('name', event.target.value)}
              required
            />
          </label>

          <label>
            Slug
            <input
              type="text"
              value={form.slug}
              onChange={event => updateField('slug', event.target.value)}
              placeholder="vendor-name"
              required
            />
          </label>
          <label>
  Primary Contact Email
  <input
    type="email"
    value={form.contact_email}
    onChange={event => updateField('contact_email', event.target.value)}
    placeholder="vendor@example.com"
  />
</label>

          <label>
            Introduced By
            <input
              type="text"
              value={form.introduced_by}
              onChange={event => updateField('introduced_by', event.target.value)}
              placeholder="Agent or referrer name"
            />
          </label>

          <label>
            Subdomain
            <input
              type="text"
              value={form.subdomain}
              onChange={event => updateField('subdomain', event.target.value)}
              placeholder="vendor-name"
            />
          </label>

          <label className="admin-toggle-label">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={event => updateField('is_active', event.target.checked)}
            />
            Storefront ON
          </label>

          <div className="admin-form-actions">
            <button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Vendor'}
            </button>
            <button type="button" onClick={closeForm} disabled={saving}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {loading && <p>Loading vendors...</p>}

      {error && <p className="error-message">{error}</p>}

      {!loading && !error && (
        <div className="admin-vendor-list">
          {vendors.length === 0 ? (
            <p>No vendors registered yet.</p>
          ) : (
            vendors.map(vendor => (
              <div className="admin-vendor-card" key={vendor.id}>
                <div className="admin-vendor-main">
                  <h3>{vendor.name}</h3>
                  <span>{vendor.slug}</span>
                </div>

                <div className="admin-vendor-status">
                  <span>Online Store</span>
                  <strong>{vendor.is_active ? 'ON' : 'OFF'}</strong>
                </div>

                <div className="admin-vendor-details">
                  <p>
                    <span>Contact Email</span>
                    {vendor.contact_email || '—'}
                  </p>
                    <p>
    <span>Login Account</span>
    {vendor.login_account_status === 'created'
      ? 'Created'
      : vendor.login_account_status === 'not_created'
        ? 'Not Created'
        : vendor.login_account_status === 'multiple'
          ? 'Multiple Accounts'
          : 'Needs Attention'}
  </p>

  <p>
    <span>Login Email</span>
    {vendor.login_email || '—'}
  </p>
                  <p>
                    <span>Introduced by</span>
                    {vendor.introduced_by || '—'}
                  </p>

                  <p>
                    <span>Subdomain</span>
                    {vendor.subdomain || 'Not configured'}
                  </p>
                </div>

                <div className="admin-vendor-actions">
                  <button
                    type="button"
                    className="admin-edit-button"
                    onClick={() => openEditVendorForm(vendor)}
                  >
                    Edit Vendor
                  </button>

                  <button
                    type="button"
                    className="admin-edit-button"
                    onClick={() => createVendorLogin(vendor)}
                    disabled={
                      !vendor.contact_email ||
                      vendor.login_membership_exists ||
                      invitingVendorId !== null
                    }
                  >
                    {invitingVendorId === vendor.id
                      ? 'Creating...'
                      : vendor.login_membership_exists
                        ? 'Login Already Created'
                        : 'Create Vendor Login'}
                  </button>
                  <button
  type="button"
  className="admin-edit-button"
  onClick={() => resetVendorPassword(vendor)}
  disabled={resettingVendorId !== null || invitingVendorId !== null}
>
  {resettingVendorId === vendor.id
    ? 'Resetting...'
    : 'Reset Temporary Password'}
</button>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}


