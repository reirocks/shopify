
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

                <button
                  className="back-button"
                  onClick={() => setSelectedOrderId(null)}
                >
                  Close details
                </button>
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
