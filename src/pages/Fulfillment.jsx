
import { useState } from 'react';
import { supabase } from '../supabase';

export default function Fulfillment({
  orders,
  setOrders,
  ordersLoading,
  ordersError,
  currentBrand,
  formatPrice,
}) {
  const [savingOrderId, setSavingOrderId] = useState(null);
  const [saveErrors, setSaveErrors] = useState({});
  const [saveMessages, setSaveMessages] = useState({});
  const [statusFilter, setStatusFilter] = useState('all');
  const [savingItemId, setSavingItemId] = useState(null);
  const [readinessErrors, setReadinessErrors] = useState({});

  function getItemCount(order) {
    return (order.items || []).reduce(
      (total, item) => total + (Number(item.quantity) || 0),
      0
    );
  }

  function getCustomerName(address) {
    if (!address) return 'Customer';

    const fullName = [
      address.first_name,
      address.last_name,
    ].filter(Boolean).join(' ');

    return fullName || address.name || 'Customer';
  }

  function getShippingAddress(address) {
    if (!address || typeof address !== 'object') return [];

    return [
      address.company,
      address.address1,
      address.address2,
      [address.city, address.province, address.zip]
        .filter(Boolean)
        .join(', '),
      address.country,
    ].filter(Boolean);
  }

  function getStatusLabel(status) {
    if (!status) return 'New';

    return status.replace(/_/g, ' ');
  }

  function getStatusClass(status) {
    return (status || 'new')
      .toLowerCase()
      .replace(/\s+/g, '-');
  }

  function getInitialDraft(order) {
    return {
      vendor_status: order.vendor_status || 'new',
      shipping_carrier: order.shipping_carrier || '',
      tracking_number: order.tracking_number || '',
    };
  }

  const [drafts, setDrafts] = useState(() => {
    const initial = {};

    orders.forEach((order) => {
      initial[order.id] = getInitialDraft(order);
    });

    return initial;
  });

  function updateDraft(order, field, value) {
    setDrafts((previous) => ({
      ...previous,
      [order.id]: {
        ...(previous[order.id] || getInitialDraft(order)),
        [field]: value,
      },
    }));

    setSaveErrors((previous) => ({
      ...previous,
      [order.id]: '',
    }));

    setSaveMessages((previous) => ({
      ...previous,
      [order.id]: '',
    }));
  }

  async function saveOrder(order) {
    const draft = drafts[order.id] || getInitialDraft(order);

    setSavingOrderId(order.id);

    setSaveErrors((previous) => ({
      ...previous,
      [order.id]: '',
    }));

    setSaveMessages((previous) => ({
      ...previous,
      [order.id]: '',
    }));

    const { error } = await supabase
      .from('brand_orders')
      .update({
        vendor_status: draft.vendor_status,
        shipping_carrier: draft.shipping_carrier.trim() || null,
        tracking_number: draft.tracking_number.trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', order.id);

    if (error) {
      setSaveErrors((previous) => ({
        ...previous,
        [order.id]: error.message,
      }));

      setSavingOrderId(null);
      return;
    }

    setOrders((previousOrders) =>
      previousOrders.map((existingOrder) =>
        existingOrder.id === order.id
          ? {
              ...existingOrder,
              vendor_status: draft.vendor_status,
              shipping_carrier: draft.shipping_carrier.trim() || null,
              tracking_number: draft.tracking_number.trim() || null,
            }
          : existingOrder
      )
    );

    setSaveMessages((previous) => ({
      ...previous,
      [order.id]: 'Changes saved successfully.',
    }));

    setSavingOrderId(null);
  }

  async function updateItemReadiness(item, isReady) {
    setSavingItemId(item.id);

    setReadinessErrors((previous) => ({
      ...previous,
      [item.id]: '',
    }));

    const { error } = await supabase.rpc(
      'set_order_item_readiness',
      {
        p_item_id: item.id,
        p_is_ready: isReady,
      }
    );

    if (error) {
      setReadinessErrors((previous) => ({
        ...previous,
        [item.id]: error.message,
      }));

      setSavingItemId(null);
      return;
    }

    setOrders((previousOrders) =>
      previousOrders.map((order) => ({
        ...order,
        items: (order.items || []).map((existingItem) =>
          existingItem.id === item.id
            ? {
                ...existingItem,
                is_ready_to_ship: isReady,
              }
            : existingItem
        ),
      }))
    );

    setSavingItemId(null);
  }
  
const awaitingShipment = orders.filter(
  (order) => order.vendor_status !== 'shipped'
);

const shippedOrders = orders.filter(
  (order) => order.vendor_status === 'shipped'
);
  
const filteredOrders = orders.filter((order) => {
  if (statusFilter === 'awaiting') {
    return order.vendor_status !== 'shipped';
  }

  if (statusFilter === 'shipped') {
    return order.vendor_status === 'shipped';
  }

  return true;
});

  return (
    <section className="fulfillment-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">DELIVERY</p>
          <h1>Fulfillment</h1>
          <p className="page-description">
            Prepare, process and ship orders for {currentBrand}.
          </p>
        </div>
      </div>

      <div className="product-summary-grid">
        <div className="dashboard-card">
          <span className="card-label">Total orders</span>
          <strong>{orders.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Awaiting shipment</span>
          <strong>{awaitingShipment.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Shipped</span>
          <strong>{shippedOrders.length}</strong>
        </div>
      </div>

      {ordersError && (
        <p className="error-message">{ordersError}</p>
      )}

      {ordersLoading ? (
        <div className="empty-state">Loading orders...</div>
      ) : orders.length === 0 ? (
        <div className="empty-state">
          <h3>No orders to fulfill</h3>
          <p>
            Orders containing {currentBrand} products will appear here.
          </p>
        </div>
      ) : (
        <>
        <div className="fulfillment-filters">
  <button
    type="button"
    className={statusFilter === 'all' ? 'active' : ''}
    onClick={() => setStatusFilter('all')}
  >
    All <span>{orders.length}</span>
  </button>

  <button
    type="button"
    className={statusFilter === 'awaiting' ? 'active' : ''}
    onClick={() => setStatusFilter('awaiting')}
  >
    Awaiting shipment <span>{awaitingShipment.length}</span>
  </button>

  <button
    type="button"
    className={statusFilter === 'shipped' ? 'active' : ''}
    onClick={() => setStatusFilter('shipped')}
  >
    Shipped <span>{shippedOrders.length}</span>
  </button>
</div>

<div className="fulfillment-order-list">
  {filteredOrders.length === 0 && (
    <div className="empty-state">
      No orders in this category.
    </div>
  )}

  {filteredOrders.map((order) => {
            const draft = drafts[order.id] || getInitialDraft(order);
            const addressLines = getShippingAddress(
              order.shipping_address
            );

            return (
              <div
                className="content-panel fulfillment-order-card"
                key={order.id}
              >
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">ORDER</p>
                    <h3>
                      {order.order_number || order.id}
                    </h3>
                    <p className="page-description">
                      {getCustomerName(order.shipping_address)}
                    </p>
                  </div>

                  <span
                    className={`status-label status-${getStatusClass(
                      order.vendor_status
                    )}`}
                  >
                    {getStatusLabel(order.vendor_status)}
                  </span>
                </div>

                <div className="product-information-list">
                  <p>
                    <strong>Items</strong>
                    <span>{getItemCount(order)}</span>
                  </p>

                  <p>
                    <strong>Subtotal</strong>
                    <span>
                      {formatPrice(
                        order.subtotal,
                        order.currency || 'JPY'
                      )}
                    </span>
                  </p>
                </div>

                <div className="product-variants-panel">
                  <h3>Products</h3>

                  {!order.items || order.items.length === 0 ? (
                    <p>No item details available.</p>
                  ) : (
                    <div className="products-table-wrapper">
                      <table className="products-table">
                        <thead>
                          <tr>
                            <th>Product</th>
                            <th>Variant</th>
                            <th>SKU</th>
                            <th>Qty</th>
                            <th>Ready to ship</th>
                          </tr>
                        </thead>

                        <tbody>
                         {order.items.map((item) => (
  <tr key={item.id}>
    <td>{item.product_title || '—'}</td>
    <td>{item.variant_title || '—'}</td>
    <td>{item.sku || '—'}</td>
    <td>{item.quantity ?? 0}</td>
    <td>
      <label>
        <input
          type="checkbox"
          checked={Boolean(item.is_ready_to_ship)}
          disabled={savingItemId === item.id}
          onChange={(event) =>
            updateItemReadiness(item, event.target.checked)
          }
        />
        {savingItemId === item.id
          ? 'Saving...'
          : item.is_ready_to_ship
            ? 'Ready'
            : 'Not ready'}
      </label>

      {readinessErrors[item.id] && (
        <p className="error-message">
          {readinessErrors[item.id]}
        </p>
      )}
    </td>
  </tr>
))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="product-detail-grid">
                  <div>
                    <h3>Shipping address</h3>

                    {addressLines.length > 0 ? (
                      <div className="order-address">
                        {addressLines.map((line, index) => (
                          <p key={index}>{line}</p>
                        ))}
                      </div>
                    ) : (
                      <p>No shipping address available.</p>
                    )}
                  </div>

                  <div>
                    <h3>Shipping details</h3>

                    <div className="fulfillment-form">
                      <label htmlFor={`status-${order.id}`}>
                        Order status
                      </label>

                      <select
                        id={`status-${order.id}`}
                        value={draft.vendor_status}
                        onChange={(event) =>
                          updateDraft(
                            order,
                            'vendor_status',
                            event.target.value
                          )
                        }
                      >
                        <option value="new">New</option>
                        <option value="processing">Processing</option>
                        <option value="shipped">Shipped</option>
                      </select>

                      <label htmlFor={`carrier-${order.id}`}>
                        Shipping carrier
                      </label>

                      <input
                        id={`carrier-${order.id}`}
                        type="text"
                        value={draft.shipping_carrier}
                        onChange={(event) =>
                          updateDraft(
                            order,
                            'shipping_carrier',
                            event.target.value
                          )
                        }
                        placeholder="e.g. Yamato, Sagawa, Japan Post"
                      />

                      <label htmlFor={`tracking-${order.id}`}>
                        Tracking number
                      </label>

                      <input
                        id={`tracking-${order.id}`}
                        type="text"
                        value={draft.tracking_number}
                        onChange={(event) =>
                          updateDraft(
                            order,
                            'tracking_number',
                            event.target.value
                          )
                        }
                        placeholder="Enter tracking number"
                      />

                      <button
                        type="button"
                        onClick={() => saveOrder(order)}
                        disabled={savingOrderId === order.id}
                      >
                        {savingOrderId === order.id
                          ? 'Saving...'
                          : 'Save shipping details'}
                      </button>

                      {saveErrors[order.id] && (
                        <p className="error-message">
                          {saveErrors[order.id]}
                        </p>
                      )}

                      {saveMessages[order.id] && (
                        <p className="success-message">
                          {saveMessages[order.id]}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
            </>
      )}
    </section>
  );
}
