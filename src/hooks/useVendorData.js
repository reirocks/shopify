
import { useEffect, useState } from 'react';
import { supabase } from '../supabase';

export function useVendorData({ session, setError, setSelectedProduct }) {
  const [profile, setProfile] = useState(null);
  const [memberships, setMemberships] = useState([]);

  // Products
  const [products, setProducts] = useState([]);
  const [variants, setVariants] = useState([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState('');

  // Orders
  const [orders, setOrders] = useState([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [ordersError, setOrdersError] = useState('');

  function resetVendorData() {
    setProfile(null);
    setMemberships([]);

    setProducts([]);
    setVariants([]);
    setSelectedProduct(null);
    setProductsError('');
    setProductsLoading(false);

    setOrders([]);
    setOrdersError('');
    setOrdersLoading(false);
  }

  // =========================================
  // LOAD / REFRESH BRAND PRODUCTS
  // =========================================

  async function loadProducts(brandIds) {
    setProductsLoading(true);
    setProductsError('');

    if (!brandIds || brandIds.length === 0) {
      setProducts([]);
      setVariants([]);
      setProductsLoading(false);
      return [];
    }

    const { data: productData, error: productError } = await supabase
      .from('products')
      .select(`
        id,
        title,
        handle,
        sales_channel,
        status,
        created_at,
        description,
        vendor,
        product_type,
        tags,
        featured_image_url,
        images,
        shopify_updated_at
      `)
      .in('brand_id', brandIds)
      .order('created_at', { ascending: false });

    if (productError) {
      setProductsError(productError.message);
      setProducts([]);
      setVariants([]);
      setProductsLoading(false);
      return [];
    }

    const loadedProducts = productData ?? [];
    setProducts(loadedProducts);

    const productIds = loadedProducts.map((product) => product.id);

    let loadedVariants = [];

    if (productIds.length > 0) {
      const { data: variantData, error: variantError } = await supabase
        .from('product_variants')
        .select(`
          id,
          product_id,
          shopify_variant_id,
          title,
          sku,
          barcode,
          price,
          compare_at_price,
          currency_code,
          options,
          inventory_quantity,
          inventory_tracked,
          inventory_policy,
          is_ready_to_pack
        `)
        .in('product_id', productIds);

      if (variantError) {
        setProductsError(
          `Products loaded, but variant information could not be loaded: ${variantError.message}`
        );
        setVariants([]);
        setProductsLoading(false);
        return [];
      }

      loadedVariants = variantData ?? [];
    }

    setVariants(loadedVariants);
    setProductsLoading(false);

    return loadedVariants;
  }

  function applyOrderReadiness(orderList, loadedVariants) {
    const variantsById = new Map(
      loadedVariants.map((variant) => [variant.id, variant])
    );

    return orderList.map((order) => {
      const items = order.items || [];

      const allItemsReady =
        items.length > 0 &&
        items.every((item) => {
          if (!item.product_variant_id) return false;

          const variant = variantsById.get(item.product_variant_id);

          return variant?.is_ready_to_pack === true;
        });

      return {
        ...order,
        readiness_status: allItemsReady
          ? 'ready_to_pack'
          : 'waiting_for_products',
      };
    });
  }


  // =========================================
  // LOAD / REFRESH BRAND ORDERS
  // =========================================

  async function loadOrders(brandIds, loadedVariants) {
    setOrders([]);
    setOrdersError('');
    setOrdersLoading(true);

    if (!brandIds || brandIds.length === 0) {
      setOrdersLoading(false);
      return;
    }

    const { data: brandOrderData, error: brandOrderError } =
      await supabase
        .from('brand_orders')
        .select(`
          id,
          order_id,
          brand_id,
          order_number,
          ordered_at,
          vendor_status,
          subtotal,
          currency,
          shipping_address,
          tracking_number,
          shipping_carrier
        `)
        .in('brand_id', brandIds)
        .order('ordered_at', { ascending: false });

    if (brandOrderError) {
      setOrdersError(brandOrderError.message);
      setOrders([]);
      setOrdersLoading(false);
      return;
    }

    const loadedBrandOrders = brandOrderData ?? [];

    const orderIds = [
      ...new Set(loadedBrandOrders.map((order) => order.order_id)),
    ];

    if (orderIds.length === 0) {
      setOrders([]);
      setOrdersLoading(false);
      return;
    }

    const { data: itemData, error: itemError } = await supabase
      .from('order_items')
      .select(`
        id,
        order_id,
        brand_id,
        product_title,
        variant_title,
        sku,
        quantity,
        unit_price,
        total_price,
        product_variant_id,
        is_ready_to_ship
      `)
      .in('order_id', orderIds)
      .in('brand_id', brandIds);

    if (itemError) {
      setOrdersError(itemError.message);

      setOrders(
        applyOrderReadiness(
          loadedBrandOrders.map((order) => ({
            ...order,
            items: [],
          })),
          loadedVariants
        )
      );
    } else {
      const loadedItems = itemData ?? [];

      const ordersWithItems = loadedBrandOrders.map((order) => ({
        ...order,
        items: loadedItems.filter(
          (item) =>
            item.order_id === order.order_id &&
            item.brand_id === order.brand_id
        ),
      }));

      setOrders(
        applyOrderReadiness(ordersWithItems, loadedVariants)
      );
    }

    setOrdersLoading(false);
  }

  
  // Refresh products using the currently loaded vendor memberships
  async function refreshProducts() {
    const brandIds = memberships.map(
      (membership) => membership.brand_id
    );

    const loadedVariants = await loadProducts(brandIds);

    setOrders((previousOrders) =>
      applyOrderReadiness(previousOrders, loadedVariants)
    );
  }


  // Refresh orders after a Shopify sync
  async function refreshOrders() {
    const brandIds = memberships.map(
      (membership) => membership.brand_id
    );

    await loadOrders(brandIds, variants);
  }

  
  useEffect(() => {
    async function loadAccount() {
      if (!session?.user) {
        resetVendorData();
        return;
      }

      const userId = session.user.id;

      setError('');

      setProducts([]);
      setVariants([]);
      setProductsError('');
      setProductsLoading(true);

      setOrders([]);
      setOrdersError('');
      setOrdersLoading(false);

      // Load profile
      const { data: profileData, error: profileError } = await supabase
        .from('profiles')
        .select('display_name, platform_role')
        .eq('id', userId)
        .single();

      if (profileError) {
        setError(profileError.message);
        setProductsLoading(false);
        return;
      }

      // Load brand memberships
      const { data: membershipData, error: membershipError } = await supabase
        .from('brand_memberships')
        .select('brand_id, role, brands(name, slug)')
        .eq('user_id', userId);

      if (membershipError) {
        setError(membershipError.message);
        setProductsLoading(false);
        return;
      }

      setProfile(profileData);
      setMemberships(membershipData ?? []);

      const brandIds = (membershipData ?? []).map(
        (membership) => membership.brand_id
      );

      // =========================================
      // LOAD BRAND PRODUCTS
      // =========================================

      const loadedVariants = await loadProducts(brandIds);

      // =========================================
      // LOAD BRAND ORDERS
      // =========================================

      await loadOrders(brandIds, loadedVariants);

      setError('');
    }

    loadAccount();
  }, [session, setError, setSelectedProduct]);

  return {
    profile,
    memberships,
    products,
    variants,
    productsLoading,
    productsError,
    orders,
    setOrders,
    ordersLoading,
    ordersError,
    resetVendorData,
    refreshProducts,
    refreshOrders,
  };
}
