
import { useEffect, useState } from 'react';

export default function Admin({ session }) {
  const [vendors, setVendors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;

    async function loadVendors() {
      setLoading(true);
      setError('');

      try {
        const response = await fetch(
          'https://multi-brand-platform.rei-12e.workers.dev/api/admin/vendors',
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${session.access_token}`
            }
          }
        );

        const data = await response.json();

        if (!response.ok) {
          throw new Error(data.error || 'Failed to load vendors');
        }

        if (!cancelled) {
          setVendors(data.vendors || []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err.message);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    if (session?.access_token) {
      loadVendors();
    } else {
      setError('Please sign in again.');
      setLoading(false);
    }

    return () => {
      cancelled = true;
    };
  }, [session?.access_token]);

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

      {loading && <p>Loading vendors...</p>}

      {error && (
        <p className="error-message">{error}</p>
      )}

      {!loading && !error && (
        <div className="admin-vendor-list">
          {vendors.length === 0 ? (
            <p>No vendors registered yet.</p>
          ) : (
            vendors.map((vendor) => (
              <div className="admin-vendor-card" key={vendor.id}>
                <div className="admin-vendor-main">
                  <h3>{vendor.name}</h3>
                  <span>{vendor.slug}</span>
                </div>

                <div className="admin-vendor-status">
                  <span>Online Store</span>
                  <strong>
                    {vendor.is_active ? 'ON' : 'OFF'}
                  </strong>
                </div>

                <div className="admin-vendor-details">
                  <p>
                    <span>Introduced by</span>
                    {vendor.introduced_by || '—'}
                  </p>

                  <p>
                    <span>Subdomain</span>
                    {vendor.subdomain || 'Not configured'}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
