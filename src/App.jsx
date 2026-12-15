
import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { useAuth } from './hooks/useAuth';
import { useVendorData } from './hooks/useVendorData';
import './style.css';
import Dashboard from './pages/Dashboard';
import Products from './pages/Products';
import Orders from './pages/Orders';
import Fulfillment from './pages/Fulfillment';
import Account from './pages/Account';
import Sidebar from './components/Sidebar';
import Topbar from './components/Topbar';
import Admin from './pages/Admin';

function App() {
  const NAVIGATION_STORAGE_KEY = 'vendorPortalNavigation';

const VALID_PAGES = [
  'Dashboard',
  'Products',
  'Orders',
  'Fulfillment',
  'Account',
];

function readSavedNavigation() {
  try {
    return JSON.parse(
      localStorage.getItem(NAVIGATION_STORAGE_KEY)
    );
  } catch {
    return null;
  }
}
  const {
    session,
    email,
    setEmail,
    password,
    setPassword,
    loading,
    error,
    setError,
    handleLogin,
    handleLogout: authLogout,
  } = useAuth();
  
  // Page-specific state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedProduct, setSelectedProduct] = useState(null);
  // Mandatory password setup
  const [setupPassword, setSetupPassword] = useState('');
  const [confirmSetupPassword, setConfirmSetupPassword] = useState('');
  const [passwordSetupSaving, setPasswordSetupSaving] = useState(false);
  const [passwordSetupError, setPasswordSetupError] = useState('');
  
  const [navigationRestored, setNavigationRestored] = useState(false);

  const [isPlatformAdmin, setIsPlatformAdmin] = useState(false);
  const [adminCheckLoading, setAdminCheckLoading] = useState(true);

  const [activePage, setActivePage] = useState(() => {
    const saved = readSavedNavigation();

    return VALID_PAGES.includes(saved?.activePage)
      ? saved.activePage
      : 'Dashboard';
  });

  // Vendor data
  const {
    profile,
    memberships,
    products,
    variants,
    productsLoading,
    productsError,
    refreshProducts,
    refreshOrders,
    orders,
    setOrders,
    ordersLoading,
    ordersError,
    resetVendorData,
  } = useVendorData({
    session,
    setError,
    setSelectedProduct,
  });
  // =========================================
  // RESTORE LAST VISITED PAGE
  // =========================================

  useEffect(() => {
    if (
      !session?.user?.id ||
      !profile ||
      productsLoading ||
      navigationRestored
    ) {
      return;
    }

    const saved = readSavedNavigation();

    if (saved?.userId === session.user.id) {
      if (VALID_PAGES.includes(saved.activePage)) {
        setActivePage(saved.activePage);
      }

      const savedProduct = saved.selectedProductId
        ? products.find(
            (product) => product.id === saved.selectedProductId
          )
        : null;

      setSelectedProduct(savedProduct || null);
    } else {
      setActivePage('Dashboard');
      setSelectedProduct(null);
    }

    setNavigationRestored(true);
  }, [
    session?.user?.id,
    profile,
    productsLoading,
    products,
    navigationRestored,
  ]);

  
  // =========================================
  // CHECK PLATFORM ADMIN PERMISSIONS
  // =========================================

  useEffect(() => {
    let cancelled = false;

    async function checkPlatformAdmin() {
      if (!session?.access_token) {
        setIsPlatformAdmin(false);
        setAdminCheckLoading(false);
        return;
      }

      setAdminCheckLoading(true);

      try {
        const response = await fetch(
          'https://multi-brand-platform.rei-12e.workers.dev/api/admin/me',
          {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${session.access_token}`
            }
          }
        );

        if (!response.ok) {
          if (!cancelled) setIsPlatformAdmin(false);
          return;
        }

        const data = await response.json();

        if (!cancelled) {
          setIsPlatformAdmin(data.isAdmin === true);
        }
      } catch (error) {
        console.error('Admin permission check failed:', error);

        if (!cancelled) setIsPlatformAdmin(false);
      } finally {
        if (!cancelled) setAdminCheckLoading(false);
      }
    }

    checkPlatformAdmin();

    return () => {
      cancelled = true;
    };
  }, [session?.access_token]);


  // =========================================
  // KEEP OPEN PRODUCT DETAIL SYNCED WITH REFRESHED DATA
  // =========================================

  useEffect(() => {
    if (!selectedProduct?.id) return;

    const updatedProduct = products.find(
      (product) => product.id === selectedProduct.id
    );

    if (updatedProduct) {
      setSelectedProduct(updatedProduct);
    }
  }, [products, selectedProduct?.id]);

  // =========================================
  // SAVE LAST VISITED PAGE
  // =========================================

  useEffect(() => {
    if (
      !session?.user?.id ||
      !profile ||
      !navigationRestored ||
      productsLoading
    ) {
      return;
    }

    localStorage.setItem(
      NAVIGATION_STORAGE_KEY,
      JSON.stringify({
        userId: session.user.id,
        activePage,
        selectedProductId: selectedProduct?.id || null,
      })
    );
  }, [
    session?.user?.id,
    profile,
    navigationRestored,
    productsLoading,
    activePage,
    selectedProduct?.id,
  ]);

// =========================================
// LOGOUT
// =========================================

async function handleLogout() {
  await authLogout();

  localStorage.removeItem(NAVIGATION_STORAGE_KEY);

  setNavigationRestored(false);
  setSelectedProduct(null);

  resetVendorData();

  setPassword('');
  setSearchTerm('');
  setStatusFilter('all');
  setActivePage('Dashboard');
  setError('');
}
  // =========================================
// COMPLETE MANDATORY PASSWORD SETUP
// =========================================

async function handlePasswordSetup(event) {
  event.preventDefault();

  setPasswordSetupError('');

  if (setupPassword.length < 12) {
    setPasswordSetupError(
      'Your new password must be at least 12 characters long.'
    );
    return;
  }

  if (setupPassword !== confirmSetupPassword) {
    setPasswordSetupError('The passwords do not match.');
    return;
  }

  if (!session?.access_token) {
    setPasswordSetupError('Your session has expired. Please sign in again.');
    return;
  }

  setPasswordSetupSaving(true);

  try {
    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/account/complete-password-setup',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          newPassword: setupPassword
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Could not update your password.');
    }

    // Refresh the Supabase session to obtain updated app metadata.
    const { data: refreshData, error: refreshError } =
      await supabase.auth.refreshSession();

    if (refreshError) {
      throw new Error(
        'Your password was saved, but your session could not be refreshed. Please sign out and sign in again.'
      );
    }

    if (
      refreshData.session?.user?.app_metadata?.must_change_password === true
    ) {
      throw new Error(
        'Your password was saved, but the account still requires password setup. Please sign out and sign in again.'
      );
    }

    setSetupPassword('');
    setConfirmSetupPassword('');

  } catch (err) {
    setPasswordSetupError(err.message);
  } finally {
    setPasswordSetupSaving(false);
  }
}
      
  // =========================================
  // LOADING SCREEN
  // =========================================

  if (loading) {
    return <main className="app"><p>Loading...</p></main>;
  }

  // =========================================
  // LOGIN SCREEN
  // =========================================

  if (!session) {
    return (
      <main className="app">
        <section className="login-panel">
          <p className="eyebrow">MULTI-BRAND PLATFORM</p>
          <h1>Vendor Portal</h1>
          <p className="intro">
            Sign in to access your brand management portal.
          </p>

          <form onSubmit={handleLogin}>
            <label htmlFor="email">Email address</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="username"
              required
            />

            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
            />

            {error && <p className="error-message">{error}</p>}

            <button type="submit" disabled={loading}>
              {loading ? 'Signing in...' : 'Sign in'}
            </button>
          </form>

          <p className="footer-note">Private vendor access</p>
        </section>
      </main>
    );
  }

  // =========================================
  // MANDATORY PASSWORD SETUP
  // =========================================

  if (session.user?.app_metadata?.must_change_password === true) {
    return (
      <main className="app">
        <section className="login-panel">
          <p className="eyebrow">MULTI-BRAND PLATFORM</p>

          <h1>Create Your Password</h1>

          <p className="intro">
            Before accessing your vendor portal, please create a new password.
          </p>

          <form onSubmit={handlePasswordSetup}>
            <label htmlFor="new-setup-password">
              New password
            </label>

            <input
              id="new-setup-password"
              type="password"
              value={setupPassword}
              onChange={(event) => setSetupPassword(event.target.value)}
              placeholder="At least 12 characters"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />

            <label htmlFor="confirm-setup-password">
              Confirm new password
            </label>

            <input
              id="confirm-setup-password"
              type="password"
              value={confirmSetupPassword}
              onChange={(event) => setConfirmSetupPassword(event.target.value)}
              placeholder="Enter your new password again"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              required
            />

            {passwordSetupError && (
              <p className="error-message">
                {passwordSetupError}
              </p>
            )}

            <button
              type="submit"
              disabled={passwordSetupSaving}
            >
              {passwordSetupSaving
                ? 'Saving password...'
                : 'Save New Password'}
            </button>
          </form>

          <button
            type="button"
            className="secondary-button"
            onClick={handleLogout}
            disabled={passwordSetupSaving}
          >
            Sign out
          </button>

          <p className="footer-note">
            Your new password must contain at least 12 characters.
          </p>
        </section>
      </main>
    );
  }
  
  // =========================================
  // BRAND INFORMATION
  // =========================================

  const brandNames = memberships
  .map((membership) => membership.brands?.name)
  .filter(Boolean);

const currentMembership = memberships[0] || null;

const currentBrand = currentMembership?.brands?.name || 'Your Brand';
const currentBrandId = currentMembership?.brand_id || null;

  // =========================================
  // PRODUCT SUMMARY
  // =========================================

  const totalProducts = products.length;

  const activeProducts = products.filter(
    (product) => product.status === 'active'
  ).length;

  const draftProducts = products.filter(
    (product) => product.status === 'draft'
  ).length;

  const archivedProducts = products.filter(
    (product) => product.status === 'archived'
  ).length;

  const filteredProducts = products.filter((product) => {
    const matchesSearch =
      product.title?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      product.handle?.toLowerCase().includes(searchTerm.toLowerCase()) ||
      product.product_type?.toLowerCase().includes(searchTerm.toLowerCase());

    const matchesStatus =
      statusFilter === 'all' || product.status === statusFilter;

    return matchesSearch && matchesStatus;
  });

  // =========================================
  // PRODUCT HELPERS
  // =========================================

  function getProductVariants(productId) {
    return variants.filter(
      (variant) => variant.product_id === productId
    );
  }

  function formatPrice(value, currency = 'USD') {
    if (value === null || value === undefined || value === '') {
      return '—';
    }

    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format(Number(value));
  }

  function getProductImage(product) {
    if (product.featured_image_url) {
      return product.featured_image_url;
    }

    if (Array.isArray(product.images) && product.images.length > 0) {
      return product.images[0]?.url || '';
    }

    return '';
  }

  function getProductPrice(product) {
    const productVariants = getProductVariants(product.id);

    const prices = productVariants
      .map((variant) => Number(variant.price))
      .filter((price) => Number.isFinite(price));

    if (prices.length === 0) return '—';

    const currency = productVariants.find(
      (variant) => variant.currency_code
    )?.currency_code || 'USD';

    const lowest = Math.min(...prices);
    const highest = Math.max(...prices);

    if (lowest === highest) {
      return formatPrice(lowest, currency);
    }

    return `${formatPrice(lowest, currency)} – ${formatPrice(highest, currency)}`;
  }

  function getProductInventory(product) {
    const productVariants = getProductVariants(product.id);

    const trackedVariants = productVariants.filter(
      (variant) => variant.inventory_tracked
    );

    if (trackedVariants.length === 0) return '—';

    return trackedVariants.reduce(
      (total, variant) =>
        total + (Number(variant.inventory_quantity) || 0),
      0
    );
  }

  // =========================================
  // PAGE RENDERING
  // =========================================

  function renderPage() {
    switch (activePage) {

      // =========================================
      // DASHBOARD
      // =========================================

case 'Dashboard':
  return (
    <Dashboard
      profile={profile}
      currentBrand={currentBrand}
      totalProducts={totalProducts}
      activeProducts={activeProducts}
      draftProducts={draftProducts}
      archivedProducts={archivedProducts}
    />
  );
case 'Admin':
  if (!isPlatformAdmin) {
    return (
      <div>
        <h1>Access denied</h1>
        <p>You do not have platform administrator permissions.</p>
      </div>
    );
  }

  return <Admin session={session} />;
      // =========================================
      // PRODUCTS
      // =========================================

     case 'Products':
        return (
          <Products
            session={session}
            currentBrandId={currentBrandId}
            products={products}
            currentBrand={currentBrand}
            selectedProduct={selectedProduct}
            setSelectedProduct={setSelectedProduct}
            productsLoading={productsLoading}
            productsError={productsError}
            refreshProducts={refreshProducts}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            filteredProducts={filteredProducts}
            getProductVariants={getProductVariants}
            getProductImage={getProductImage}
            getProductPrice={getProductPrice}
            getProductInventory={getProductInventory}
            formatPrice={formatPrice}
          />
        );

      // =========================================
      // ORDERS
      // =========================================

      case 'Orders':
        return (
          <Orders
            orders={orders}
            ordersLoading={ordersLoading}
            ordersError={ordersError}
            currentBrand={currentBrand}
            formatPrice={formatPrice}
          />
        );

      // =========================================
      // FULFILLMENT
      // =========================================

      case 'Fulfillment':
        return (
          <Fulfillment
            orders={orders}
            setOrders={setOrders}
            ordersLoading={ordersLoading}
            ordersError={ordersError}
            currentBrand={currentBrand}
            formatPrice={formatPrice}
            refreshOrders={refreshOrders}
          />
        );

      // =========================================
      // ACCOUNT
      // =========================================

      case 'Account':
        return (
          <Account
            profile={profile}
            session={session}
            brandNames={brandNames}
            handleLogout={handleLogout}
          />
        );
      default:
        return null;
    }
  }
  
  // =========================================
  // NAVIGATION
  // =========================================

  const navigation = [
    'Dashboard',
    'Products',
    'Orders',
    'Fulfillment',
    'Account',
  ];

  return (
    <div className="dashboard-layout">
<Sidebar
  currentBrand={currentBrand}
  profile={profile}
  navigation={navigation}
  activePage={activePage}
  setActivePage={setActivePage}
  handleLogout={handleLogout}
  isPlatformAdmin={isPlatformAdmin}
/>

      <main className="dashboard-main">
        <Topbar
  currentBrand={currentBrand}
  profile={profile}
/>

        <div className="page-content">
          {error && <p className="error-message">{error}</p>}
          {renderPage()}
        </div>
      </main>
    </div>
  );
}

export default App;
