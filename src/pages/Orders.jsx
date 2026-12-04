
import { useState } from 'react';

export default function Orders({
  orders,
  ordersLoading,
  ordersError,
  currentBrand,
  formatPrice,
}) {
  const [selectedOrderId, setSelectedOrderId] = useState(null);
  const [statusFilter, setStatusFilter] = useState('all');

  const selectedOrder = orders.find(
    (order) => order.id === selectedOrderId
  );

  function formatDate(value) {
    if (!value) return '—';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) return '—';

    return new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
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
      address.phone ? `Phone: ${address.phone}` : null,
    ].filter(Boolean);
  }


function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[character]));
}

function printPackingSlip(order) {
  const printWindow = window.open('', '_blank', 'width=900,height=700');

  if (!printWindow) {
    window.alert('Please allow pop-ups to print packing slips.');
    return;
  }

  const orderNumber = order.order_number || order.id;

  const addressHtml = getShippingAddress(order.shipping_address)
    .map((line) => `<div>${escapeHtml(line)}</div>`)
    .join('');

  const itemRows = (order.items || []).map((item) => `
    <tr>
      <td>
        <strong>${escapeHtml(item.product_title || '—')}</strong>
        <div class="variant">${escapeHtml(item.variant_title || '')}</div>
      </td>
      <td>${escapeHtml(item.sku || '—')}</td>
      <td class="quantity">${escapeHtml(item.quantity ?? 0)}</td>
    </tr>
  `).join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="UTF-8">
      <title>Packing Slip - ${escapeHtml(orderNumber)}</title>
      <style>
        * { box-sizing: border-box; }

        body {
          font-family: Arial, sans-serif;
          color: #222;
          margin: 0;
          padding: 40px;
          font-size: 13px;
        }

        .header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          border-bottom: 2px solid #222;
          padding-bottom: 20px;
          margin-bottom: 30px;
        }

        h1 {
          font-size: 25px;
          margin: 0 0 6px;
          letter-spacing: 1px;
        }

        h2 {
          font-size: 15px;
          margin: 0 0 12px;
        }

        .muted {
          color: #777;
          font-size: 12px;
        }

        .order-number {
          text-align: right;
          font-size: 14px;
          font-weight: bold;
        }

        .details {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 35px;
          margin-bottom: 40px;
        }

        .address div {
          margin-bottom: 5px;
        }

        table {
          width: 100%;
          border-collapse: collapse;
          margin-top: 15px;
        }

        th {
          text-align: left;
          background: #f3f3f3;
          padding: 11px 10px;
          font-size: 11px;
          text-transform: uppercase;
        }

        td {
          padding: 13px 10px;
          border-bottom: 1px solid #ddd;
          vertical-align: top;
        }

        .variant {
          color: #777;
          margin-top: 5px;
        }

        .quantity {
          text-align: center;
          width: 90px;
          font-weight: bold;
        }

        .footer {
          margin-top: 50px;
          padding-top: 15px;
          border-top: 1px solid #ddd;
          color: #777;
          font-size: 11px;
        }

        @page {
          size: A4;
          margin: 0;
        }

        @media print {
          body { padding: 18mm; }
        }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <h1>${escapeHtml(currentBrand)}</h1>
          <div class="muted">PACKING SLIP</div>
        </div>
        <div class="order-number">
          ORDER #${escapeHtml(orderNumber)}
          <div class="muted">${escapeHtml(formatDate(order.ordered_at))}</div>
        </div>
      </div>

      <div class="details">
        <div>
          <h2>SHIP TO</h2>
          <strong>${escapeHtml(getCustomerName(order.shipping_address))}</strong>
          <div class="address">${addressHtml}</div>
        </div>

        <div>
          <h2>ORDER INFORMATION</h2>
          <div>Order: #${escapeHtml(orderNumber)}</div>
          <div>Date: ${escapeHtml(formatDate(order.ordered_at))}</div>
          <div>Items: ${getItemCount(order)}</div>
        </div>
      </div>

      <h2>ORDERED PRODUCTS</h2>

      <table>
        <thead>
          <tr>
            <th>Product</th>
            <th>SKU</th>
            <th class="quantity">Quantity</th>
          </tr>
        </thead>
        <tbody>
          ${itemRows}
        </tbody>
      </table>

      <div class="footer">
        ${escapeHtml(currentBrand)} — Thank you.
      </div>

      <script>
        window.onload = function () {
          window.focus();
          window.print();
        };
      <\/script>
    </body>
    </html>
  `;

  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
}

  
  function getItemCount(order) {
    return (order.items || []).reduce(
      (total, item) => total + (Number(item.quantity) || 0),
      0
    );
  }

  function getStatusLabel(status) {
    if (!status) return 'New';

    return status.replace(/_/g, ' ');
  }

const newOrders = orders.filter((order) =>
  ['new', 'pending', 'unfulfilled'].includes(
    (order.vendor_status || 'new').toLowerCase()
  )
);

const processingOrders = orders.filter(
  (order) => order.vendor_status === 'processing'
);

const shippedOrders = orders.filter(
  (order) => order.vendor_status === 'shipped'
);

const filteredOrders =
  statusFilter === 'new'
    ? newOrders
    : statusFilter === 'processing'
      ? processingOrders
      : statusFilter === 'shipped'
        ? shippedOrders
        : orders;
  
  return (
    <section className="orders-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">SALES</p>
          <h1>Orders</h1>
          <p className="page-description">
            Orders containing {currentBrand} products.
          </p>
        </div>
      </div>

      <div className="product-summary-grid">
        <div className="dashboard-card">
          <span className="card-label">Total orders</span>
          <strong>{orders.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Items ordered</span>
          <strong>
            {orders.reduce(
              (total, order) => total + getItemCount(order),
              0
            )}
          </strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Awaiting processing</span>
          <strong>
            {orders.filter(
              (order) =>
                !order.vendor_status ||
                ['new', 'pending', 'unfulfilled'].includes(
                  order.vendor_status.toLowerCase()
                )
            ).length}
          </strong>
        </div>
      </div>

      {ordersError && (
        <p className="error-message">{ordersError}</p>
      )}

      {ordersLoading ? (
        <div className="empty-state">Loading orders...</div>
      ) : orders.length === 0 ? (
        <div className="empty-state">
          <h3>No orders yet</h3>
          <p>
            Orders containing {currentBrand} products will appear here.
          </p>
        </div>
      ) : (
        <>
         <div className="orders-filters">
  <button
    type="button"
    className={statusFilter === 'all' ? 'active' : ''}
    onClick={() => setStatusFilter('all')}
  >
    All orders <span>{orders.length}</span>
  </button>

  <button
    type="button"
    className={statusFilter === 'new' ? 'active' : ''}
    onClick={() => setStatusFilter('new')}
  >
    New <span>{newOrders.length}</span>
  </button>

  <button
    type="button"
    className={statusFilter === 'processing' ? 'active' : ''}
    onClick={() => setStatusFilter('processing')}
  >
    Processing <span>{processingOrders.length}</span>
  </button>

  <button
    type="button"
    className={statusFilter === 'shipped' ? 'active' : ''}
    onClick={() => setStatusFilter('shipped')}
  >
    Shipped <span>{shippedOrders.length}</span>
  </button>
</div>
          <div className="content-panel">
            <div className="section-heading">
              <div>
                <p className="eyebrow">ORDER MANAGEMENT</p>
                <h3>Recent orders</h3>
              </div>
              <span>{filteredOrders.length} orders</span>
            </div>

            <div className="products-table-wrapper">
              <table className="products-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Date</th>
                    <th>Items</th>
                    <th>Total</th>
                    <th>Status</th>
                    <th></th>
                  </tr>
                </thead>

                <tbody>
                  {filteredOrders.length === 0 ? (
                    <tr>
                        <td colSpan={6}>No orders in this category.</td>
                     </tr>
                      ) : (
                        filteredOrders.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <strong>
                          {order.order_number || order.id}
                        </strong>
                      </td>

                      <td>{formatDate(order.ordered_at)}</td>

                      <td>{getItemCount(order)}</td>

                      <td>
                        {formatPrice(
                          order.subtotal,
                          order.currency || 'JPY'
                        )}
                      </td>

                      <td>
                        <span className="status-label">
                          {getStatusLabel(order.vendor_status)}
                        </span>
                      </td>

                      <td>
                        <button
                          className="back-button"
                          onClick={() =>
                            setSelectedOrderId(
                              selectedOrderId === order.id
                                ? null
                                : order.id
                            )
                          }
                        >
                          {selectedOrderId === order.id
                            ? 'Close'
                            : 'View'}
                        </button>
                      </td>
                    </tr>
                  ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {selectedOrder && (
            <div className="content-panel order-detail-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">ORDER DETAILS</p>
                  <h3>
                    Order {selectedOrder.order_number || selectedOrder.id}
                  </h3>
                </div>

               <>
  <button
    type="button"
    className="back-button"
    onClick={() => printPackingSlip(selectedOrder)}
  >
    Print packing slip
  </button>

  <button
    type="button"
    className="back-button"
    onClick={() => setSelectedOrderId(null)}
  >
    Close details
  </button>
</>
              </div>

              <div className="product-detail-grid">
                <div>
                  <h3>Customer</h3>
                  <p>
                    <strong>
                      {getCustomerName(selectedOrder.shipping_address)}
                    </strong>
                  </p>

                  <h3>Shipping address</h3>

                  {getShippingAddress(
                    selectedOrder.shipping_address
                  ).length > 0 ? (
                    <div className="order-address">
                      {getShippingAddress(
                        selectedOrder.shipping_address
                      ).map((line, index) => (
                        <p key={index}>{line}</p>
                      ))}
                    </div>
                  ) : (
                    <p>No shipping address available.</p>
                  )}
                </div>

                <div>
                  <h3>Order information</h3>

                  <div className="product-information-list">
                    <p>
                      <strong>Order date</strong>
                      <span>{formatDate(selectedOrder.ordered_at)}</span>
                    </p>

                    <p>
                      <strong>Vendor status</strong>
                      <span>
                        {getStatusLabel(selectedOrder.vendor_status)}
                      </span>
                    </p>

                    <p>
                      <strong>Subtotal</strong>
                      <span>
                        {formatPrice(
                          selectedOrder.subtotal,
                          selectedOrder.currency || 'JPY'
                        )}
                      </span>
                    </p>

                    <p>
                      <strong>Shipping carrier</strong>
                      <span>
                        {selectedOrder.shipping_carrier || 'Not assigned'}
                      </span>
                    </p>

                    <p>
                      <strong>Tracking number</strong>
                      <span>
                        {selectedOrder.tracking_number || 'Not assigned'}
                      </span>
                    </p>
                  </div>
                </div>
              </div>

              <div className="product-variants-panel">
                <div className="section-heading">
                  <div>
                    <p className="eyebrow">PURCHASE</p>
                    <h3>Ordered products</h3>
                  </div>
                  <span>
                    {getItemCount(selectedOrder)} items
                  </span>
                </div>

                {!selectedOrder.items ||
                selectedOrder.items.length === 0 ? (
                  <div className="empty-state">
                    No product details are available for this order.
                  </div>
                ) : (
                  <div className="products-table-wrapper">
                    <table className="products-table">
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>Variant</th>
                          <th>SKU</th>
                          <th>Quantity</th>
                          <th>Unit price</th>
                          <th>Total</th>
                        </tr>
                      </thead>

                      <tbody>
                        {selectedOrder.items.map((item) => (
                          <tr key={item.id}>
                            <td>{item.product_title || '—'}</td>
                            <td>{item.variant_title || '—'}</td>
                            <td>{item.sku || '—'}</td>
                            <td>{item.quantity ?? 0}</td>
                            <td>
                              {formatPrice(
                                item.unit_price,
                                selectedOrder.currency || 'JPY'
                              )}
                            </td>
                            <td>
                              {formatPrice(
                                item.total_price,
                                selectedOrder.currency || 'JPY'
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
