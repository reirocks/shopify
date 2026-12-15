
import { useState } from 'react';
import { supabase } from '../supabase';

export default function Fulfillment({
  orders,
  setOrders,
  ordersLoading,
  ordersError,
  currentBrand,
  formatPrice,
  refreshOrders,
}) {
  const [savingOrderId, setSavingOrderId] = useState(null);
  const [saveErrors, setSaveErrors] = useState({});
  const [saveMessages, setSaveMessages] = useState({});
  const [statusFilter, setStatusFilter] = useState('ready');
    // Shopify order sync
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [syncMessage, setSyncMessage] = useState('');

    // null means all ready-to-pack orders are selected by default.
  const [selectedOrderIdsOverride, setSelectedOrderIdsOverride] =
    useState(null);


  // =========================================
  // UPDATE ORDERS FROM SHOPIFY
  // =========================================

  async function handleUpdateOrders() {
    setSyncingOrders(true);
    setSyncError('');
    setSyncMessage('');

    try {
      // Get the current vendor's Supabase session.
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();

      if (sessionError || !session?.access_token) {
        throw new Error('Your session has expired. Please sign in again.');
      }

      // Trigger a confirmed Shopify order sync.
      const response = await fetch(
        'https://multi-brand-platform.rei-12e.workers.dev/api/orders-sync?confirm=true',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${session.access_token}`,
          },
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data.error || 'Could not update orders from Shopify.');
      }

      // Reload orders and recalculate product readiness.
      await refreshOrders();

      // Include newly ready orders in the default selection.
      setSelectedOrderIdsOverride(null);

      setSyncMessage(
        `Order update complete. ${data.syncedBrandOrders ?? 0} vendor orders synchronized.`
      );
    } catch (error) {
      setSyncError(error.message || 'An error occurred while updating orders.');
    } finally {
      setSyncingOrders(false);
    }
  }

  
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

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (character) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[character]);
  }

  function printSelectedPackingSlips() {
    if (selectedReadyOrders.length === 0) return;

    const printWindow = window.open(
      '',
      '_blank',
      'width=900,height=700'
    );

    if (!printWindow) {
      alert('Please allow pop-ups to print packing slips.');
      return;
    }

    const slips = selectedReadyOrders.map((order, index) => {
      const addressLines = getShippingAddress(order.shipping_address);

      const addressHtml = addressLines
        .map((line) => `<p>${escapeHtml(line)}</p>`)
        .join('');

      const itemsHtml = (order.items || []).map((item) => `
        <tr>
          <td>${escapeHtml(item.product_title || '—')}</td>
          <td>${escapeHtml(item.variant_title || '—')}</td>
          <td>${escapeHtml(item.sku || '—')}</td>
          <td class="quantity">${escapeHtml(item.quantity ?? 0)}</td>
        </tr>
      `).join('');

      return `
        <section class="packing-slip ${index < selectedReadyOrders.length - 1 ? 'page-break' : ''}">
          <header>
            <div>
              <h1>${escapeHtml(currentBrand || 'Packing Slip')}</h1>
              <p>PACKING SLIP</p>
            </div>
            <div class="order-number">
              <strong>Order</strong>
              <h2>${escapeHtml(order.order_number || order.id)}</h2>
              <p>${escapeHtml(
                order.created_at
                  ? new Date(order.created_at).toLocaleDateString('ja-JP')
                  : ''
              )}</p>
            </div>
          </header>

          <div class="customer">
            <h3>Ship to</h3>
            <strong>${escapeHtml(getCustomerName(order.shipping_address))}</strong>
            ${addressHtml}
            <p>${escapeHtml(order.shipping_address?.phone || '')}</p>
          </div>

          <h3>Items</h3>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Variant</th>
                <th>SKU</th>
                <th>Qty</th>
              </tr>
            </thead>
            <tbody>${itemsHtml}</tbody>
          </table>
        </section>
      `;
    }).join('');

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <meta charset="UTF-8">
          <title>Packing Slips</title>
          <style>
            body {
              font-family: Arial, sans-serif;
              color: #222;
              margin: 0;
            }
            .packing-slip {
              padding: 24px;
              box-sizing: border-box;
            }
            .page-break {
              page-break-after: always;
              break-after: page;
            }
            header {
              display: flex;
              justify-content: space-between;
              border-bottom: 2px solid #222;
              padding-bottom: 16px;
              margin-bottom: 28px;
            }
            h1 { font-size: 24px; margin: 0 0 6px; }
            h2 { font-size: 20px; margin: 6px 0; }
            h3 { font-size: 15px; margin: 24px 0 10px; }
            p { margin: 4px 0; }
            header p, .order-number p { color: #666; font-size: 12px; }
            .order-number { text-align: right; }
            .customer { margin-bottom: 28px; }
            table { width: 100%; border-collapse: collapse; }
            th, td {
              text-align: left;
              padding: 10px 8px;
              border-bottom: 1px solid #ddd;
              font-size: 13px;
            }
            th { background: #f3f3f3; }
            .quantity { text-align: center; }
            @media print {
              .packing-slip { padding: 12mm; }
            }
          </style>
        </head>
        <body>
          ${slips}
        </body>
      </html>
    `);

    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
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

  const readyOrders = orders.filter(
    (order) =>
      order.readiness_status === 'ready_to_pack' &&
      order.vendor_status !== 'shipped'
  );

  const waitingOrders = orders.filter(
    (order) =>
      order.readiness_status !== 'ready_to_pack' &&
      order.vendor_status !== 'shipped'
  );

  const shippedOrders = orders.filter(
    (order) => order.vendor_status === 'shipped'
  );

  const selectedOrderIds =
    selectedOrderIdsOverride ?? readyOrders.map((order) => order.id);

  const selectedReadyOrders = readyOrders.filter((order) =>
    selectedOrderIds.includes(order.id)
  );

  function updateOrderSelection(orderId, checked) {
    setSelectedOrderIdsOverride((previous) => {
      const current =
        previous ?? readyOrders.map((order) => order.id);

      return checked
        ? [...new Set([...current, orderId])]
        : current.filter((id) => id !== orderId);
    });
  }

  function selectAllReadyOrders() {
    setSelectedOrderIdsOverride(
      readyOrders.map((order) => order.id)
    );
  }

  function clearOrderSelection() {
    setSelectedOrderIdsOverride([]);
  }
  
  const filteredOrders = orders.filter((order) => {
    if (statusFilter === 'ready') {
      return (
        order.readiness_status === 'ready_to_pack' &&
        order.vendor_status !== 'shipped'
      );
    }

    if (statusFilter === 'waiting') {
      return (
        order.readiness_status !== 'ready_to_pack' &&
        order.vendor_status !== 'shipped'
      );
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

        <button
          type="button"
          onClick={handleUpdateOrders}
          disabled={syncingOrders || ordersLoading}
        >
          {syncingOrders ? 'Updating orders...' : 'Update orders'}
        </button>
      </div>


       <div className="product-summary-grid">
        <div className="dashboard-card">
          <span className="card-label">Ready to pack</span>
          <strong>{readyOrders.length}</strong>
        </div>

      {syncError && (
        <p className="error-message">{syncError}</p>
      )}

      {syncMessage && (
        <p className="success-message">{syncMessage}</p>
      )}
         
        <div className="dashboard-card">
          <span className="card-label">Waiting for products</span>
          <strong>{waitingOrders.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Shipped</span>
          <strong>{shippedOrders.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Total orders</span>
          <strong>{orders.length}</strong>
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
            className={statusFilter === 'ready' ? 'active' : ''}
            onClick={() => setStatusFilter('ready')}
          >
            Ready to pack <span>{readyOrders.length}</span>
          </button>

          <button
            type="button"
            className={statusFilter === 'waiting' ? 'active' : ''}
            onClick={() => setStatusFilter('waiting')}
          >
            Waiting for products <span>{waitingOrders.length}</span>
          </button>

          <button
            type="button"
            className={statusFilter === 'shipped' ? 'active' : ''}
            onClick={() => setStatusFilter('shipped')}
          >
            Shipped <span>{shippedOrders.length}</span>
          </button>

          <button
            type="button"
            className={statusFilter === 'all' ? 'active' : ''}
            onClick={() => setStatusFilter('all')}
          >
            All <span>{orders.length}</span>
          </button>
        </div>
          
        <div className="content-panel fulfillment-selection-panel">
          <div className="section-heading">
            <div>
              <h3>Prepare shipments</h3>
              <p className="page-description">
                {selectedReadyOrders.length} of {readyOrders.length} ready orders selected
              </p>
            </div>

            <div className="fulfillment-selection-actions">
              <button
                type="button"
                onClick={selectAllReadyOrders}
                disabled={readyOrders.length === 0}
              >
                Select all
              </button>

              <button
                type="button"
                onClick={clearOrderSelection}
                disabled={selectedReadyOrders.length === 0}
              >
                Clear selection
              </button>

              <button
                type="button"
                onClick={printSelectedPackingSlips}
                disabled={selectedReadyOrders.length === 0}
              >
                Print packing slips ({selectedReadyOrders.length})
              </button>
            </div>
          </div>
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
                                      {order.readiness_status === 'ready_to_pack' &&
                      order.vendor_status !== 'shipped' && (
                        <label className="fulfillment-order-select">
                          <input
                            type="checkbox"
                            checked={selectedOrderIds.includes(order.id)}
                            onChange={(event) =>
                              updateOrderSelection(
                                order.id,
                                event.target.checked
                              )
                            }
                          />
                          Select for shipment
                        </label>
                      )}


                    
                  </div>

                                    <div>
                    <span
                      className={`status-label status-${getStatusClass(
                        order.vendor_status
                      )}`}
                    >
                      {getStatusLabel(order.vendor_status)}
                    </span>

                    {order.vendor_status !== 'shipped' && (
                      <p className="page-description">
                        {order.readiness_status === 'ready_to_pack'
                          ? 'Ready to pack'
                          : 'Waiting for products'}
                      </p>
                    )}
                  </div>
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

                          </tr>
                        </thead>

                        <tbody>
                         {order.items.map((item) => (
  <tr key={item.id}>
    <td>{item.product_title || '—'}</td>
    <td>{item.variant_title || '—'}</td>
    <td>{item.sku || '—'}</td>
    <td>{item.quantity ?? 0}</td>
  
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
