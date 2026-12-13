
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // =========================================
    // SHOPIFY → SUPABASE PRODUCT SYNCHRONIZATION
    // =========================================

    const syncShopifyProducts = async (internal = false) => {

      // Require POST and a valid shared secret
      if (
  !internal &&
  (
    request.method !== "POST" ||
    request.headers.get("Authorization") !== `Bearer ${env.SYNC_SECRET}`
  )
) {
        return Response.json(
          { error: "Unauthorized" },
          { status: 401 }
        );
      }

      try {

        // =====================================
        // 1. AUTHENTICATE WITH SHOPIFY
        // =====================================

        const tokenResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Accept: "application/json"
            },
            body: new URLSearchParams({
              grant_type: "client_credentials",
              client_id: env.SHOPIFY_CLIENT_ID,
              client_secret: env.SHOPIFY_CLIENT_SECRET
            })
          }
        );

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok) {
          return Response.json(
            { error: "Shopify authentication failed" },
            { status: 502 }
          );
        }

        const shopifyHeaders = {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": tokenData.access_token
        };

        // =====================================
        // 2. RETRIEVE BRANDS FROM SUPABASE
        // =====================================

        const brandsResponse = await fetch(
          `${env.SUPABASE_URL}/rest/v1/brands?select=id,name`,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        const brands = await brandsResponse.json();

        if (!brandsResponse.ok) {
          return Response.json(
            { error: "Failed to retrieve brands", details: brands },
            { status: 502 }
          );
        }

        const brandMap = {};

        for (const brand of brands) {
          brandMap[brand.name.trim().toLowerCase()] = brand.id;
        }

        // =====================================
        // 3. RETRIEVE SHOPIFY PRODUCTS
        // =====================================

        let products = [];
        let cursor = null;
        let hasNextPage = true;
        let shopCurrencyCode = null;

        while (hasNextPage) {

          const graphqlQuery = `
            query GetProducts($cursor: String) {
              shop {
                currencyCode
              }

              products(first: 10, after: $cursor) {
                edges {
                  node {
                    id
                    title
                    handle
                    vendor
                    status
                    descriptionHtml
                    productType
                    tags
                    updatedAt

                    featuredImage {
                      url
                      altText
                    }

                    media(first: 250) {
                      edges {
                        node {
                          id
                          mediaContentType
                          ... on MediaImage {
                            image {
                              url
                              altText
                            }
                          }
                        }
                      }
                    }

                    variants(first: 50) {
                      edges {
                        node {
                          id
                          title
                          sku
                          barcode
                          price
                          compareAtPrice
                          position
                          inventoryQuantity
                          inventoryPolicy

                          selectedOptions {
                            name
                            value
                          }

                          inventoryItem {
                            tracked
                          }
                        }
                      }

                      pageInfo {
                        hasNextPage
                        endCursor
                      }
                    }
                  }
                }

                pageInfo {
                  hasNextPage
                  endCursor
                }
              }
            }
          `;

          const shopifyResponse = await fetch(
            `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
            {
              method: "POST",
              headers: shopifyHeaders,
              body: JSON.stringify({
                query: graphqlQuery,
                variables: { cursor }
              })
            }
          );

          const shopifyData = await shopifyResponse.json();

          if (!shopifyResponse.ok || shopifyData.errors) {
            return Response.json(
              {
                error: "Shopify product retrieval failed",
                details: shopifyData.errors || shopifyData
              },
              { status: 502 }
            );
          }

          shopCurrencyCode =
            shopifyData.data.shop.currencyCode;

          const edges = shopifyData.data.products.edges;

          // Collect products and their initial variants
          for (const edge of edges) {

            const product = edge.node;

            product.allVariants =
              product.variants.edges.map(edge => edge.node);

            let variantCursor =
              product.variants.pageInfo.endCursor;

            let hasMoreVariants =
              product.variants.pageInfo.hasNextPage;

            // Retrieve additional variant pages
            while (hasMoreVariants) {

              const variantQuery = `
                query GetMoreVariants(
                  $productId: ID!,
                  $cursor: String
                ) {
                  node(id: $productId) {
                    ... on Product {
                      variants(first: 250, after: $cursor) {
                        edges {
                          node {
                            id
                            title
                            sku
                            barcode
                            price
                            compareAtPrice
                            position
                            inventoryQuantity
                            inventoryPolicy

                            selectedOptions {
                              name
                              value
                            }

                            inventoryItem {
                              tracked
                            }
                          }
                        }

                        pageInfo {
                          hasNextPage
                          endCursor
                        }
                      }
                    }
                  }
                }
              `;

              const variantResponse = await fetch(
                `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
                {
                  method: "POST",
                  headers: shopifyHeaders,
                  body: JSON.stringify({
                    query: variantQuery,
                    variables: {
                      productId: product.id,
                      cursor: variantCursor
                    }
                  })
                }
              );

              const variantData = await variantResponse.json();

              if (!variantResponse.ok || variantData.errors) {
                return Response.json(
                  {
                    error: "Shopify variant retrieval failed",
                    product: product.title,
                    details: variantData.errors || variantData
                  },
                  { status: 502 }
                );
              }

              const variantConnection =
                variantData.data.node.variants;

              product.allVariants.push(
                ...variantConnection.edges.map(edge => edge.node)
              );

              hasMoreVariants =
                variantConnection.pageInfo.hasNextPage;

              variantCursor =
                variantConnection.pageInfo.endCursor;
            }

            products.push(product);
          }

          hasNextPage =
            shopifyData.data.products.pageInfo.hasNextPage;

          cursor =
            shopifyData.data.products.pageInfo.endCursor;
        }

        // =====================================
        // 4. MATCH PRODUCTS TO BRANDS
        // =====================================

        const matchedProducts = [];
        const skippedProducts = [];

        for (const product of products) {

          const vendorKey = (product.vendor || "")
            .trim()
            .toLowerCase();

          const brandId = brandMap[vendorKey];

          if (!brandId) {
            skippedProducts.push({
              title: product.title,
              vendor: product.vendor
            });

            continue;
          }

          const productImages =
            product.media.edges
              .filter(edge =>
                edge.node.mediaContentType === "IMAGE" &&
                edge.node.image?.url
              )
              .map(edge => ({
                id: edge.node.id,
                url: edge.node.image.url,
                altText: edge.node.image.altText
              }));

          matchedProducts.push({
            brand_id: brandId,
            shopify_product_id: product.id,

            title: product.title,
            handle: product.handle,
            description: product.descriptionHtml,
            vendor: product.vendor,
            product_type: product.productType,

            tags: product.tags,

            featured_image_url:
              product.featuredImage?.url || null,

            images: productImages,

            sales_channel: "both",
            status: product.status.toLowerCase(),

            shopify_updated_at: product.updatedAt,
            updated_at: new Date().toISOString(),

            variants: product.allVariants
          });
        }

        // =====================================
        // 5. SAVE PRODUCTS TO SUPABASE
        // =====================================

        let syncedProductCount = 0;
        let syncedVariantCount = 0;

        const productIdMap = {};

        for (let i = 0; i < matchedProducts.length; i += 100) {

          const batch = matchedProducts.slice(i, i + 100);

          const productRecords = batch.map(product => {
            const { variants, ...record } = product;
            return record;
          });

          const syncResponse = await fetch(
            `${env.SUPABASE_URL}/rest/v1/products?on_conflict=shopify_product_id`,
            {
              method: "POST",
              headers: {
                apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
                "Content-Type": "application/json",
                Prefer: "resolution=merge-duplicates,return=representation"
              },
              body: JSON.stringify(productRecords)
            }
          );

          if (!syncResponse.ok) {
            const syncError = await syncResponse.text();

            return Response.json(
              {
                error: "Supabase product synchronization failed",
                details: syncError,
                successfullyProcessedBeforeFailure: syncedProductCount
              },
              { status: 502 }
            );
          }

          const savedProducts = await syncResponse.json();

          for (const savedProduct of savedProducts) {
            productIdMap[savedProduct.shopify_product_id] =
              savedProduct.id;
          }

          syncedProductCount += savedProducts.length;
        }

        // =====================================
        // 6. PREPARE VARIANT RECORDS
        // =====================================

        const variantRecords = [];

        for (const product of matchedProducts) {

          const internalProductId =
            productIdMap[product.shopify_product_id];

          if (!internalProductId) {
            return Response.json(
              {
                error: "Could not retrieve saved product ID",
                product: product.title
              },
              { status: 502 }
            );
          }

          for (const variant of product.variants) {

            variantRecords.push({
              product_id: internalProductId,

              shopify_variant_id: variant.id,

              title: variant.title,
              sku: variant.sku,
              barcode: variant.barcode,

              price: variant.price,
              compare_at_price: variant.compareAtPrice,
              currency_code: shopCurrencyCode,

              options: variant.selectedOptions,

              position: variant.position,

              inventory_quantity: variant.inventoryQuantity,
              inventory_tracked: variant.inventoryItem?.tracked ?? null,
              inventory_policy:
                variant.inventoryPolicy?.toLowerCase() || null,

              updated_at: new Date().toISOString()
            });
          }
        }

        // =====================================
        // 7. SAVE VARIANTS TO SUPABASE
        // =====================================

        for (let i = 0; i < variantRecords.length; i += 100) {

          const batch = variantRecords.slice(i, i + 100);

          const variantResponse = await fetch(
            `${env.SUPABASE_URL}/rest/v1/product_variants?on_conflict=shopify_variant_id`,
            {
              method: "POST",
              headers: {
                apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
                "Content-Type": "application/json",
                Prefer: "resolution=merge-duplicates,return=minimal"
              },
              body: JSON.stringify(batch)
            }
          );

          if (!variantResponse.ok) {
            const variantError = await variantResponse.text();

            return Response.json(
              {
                error: "Supabase variant synchronization failed",
                details: variantError,
                successfullyProcessedBeforeFailure: syncedVariantCount
              },
              { status: 502 }
            );
          }

          syncedVariantCount += batch.length;
        }

        // =====================================
        // 8. RETURN SYNCHRONIZATION REPORT
        // =====================================

        return Response.json({
          message: "Product and variant synchronization successful!",

          shopifyProductsFound: products.length,
          productsSynced: syncedProductCount,
          productsSkipped: skippedProducts.length,

          variantsSynced: syncedVariantCount,

          currency: shopCurrencyCode,

          skippedProducts
        });

      } catch (error) {

        return Response.json(
          {
            error: "Product synchronization error",
            details: error.message
          },
          { status: 500 }
        );
      }
    };

    if (url.pathname === "/api/products-sync") {
      return await syncShopifyProducts(false);
    }

    // =========================================
    // SHOPIFY ORDERS ACCESS TEST (READ-ONLY)
    // =========================================

    if (url.pathname === "/api/orders-test") {
      if (
        request.method !== "POST" ||
        request.headers.get("Authorization") !== `Bearer ${env.SYNC_SECRET}`
      ) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      try {
        const tokenResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Accept: "application/json"
            },
            body: new URLSearchParams({
              grant_type: "client_credentials",
              client_id: env.SHOPIFY_CLIENT_ID,
              client_secret: env.SHOPIFY_CLIENT_SECRET
            })
          }
        );

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok) {
          return Response.json(
            { error: "Shopify authentication failed", details: tokenData },
            { status: 502 }
          );
        }

        const testQuery = `
          query OrdersAccessTest {
            orders(first: 3, sortKey: CREATED_AT, reverse: true) {
              edges {
                node {
                  id
                  name
                  createdAt
                  displayFinancialStatus
                  displayFulfillmentStatus
                  shippingAddress {
                    name
                    firstName
                    lastName
                    address1
                    address2
                    city
                    province
                    provinceCode
                    zip
                    country
                    countryCodeV2
                    phone
                  }
                  lineItems(first: 10) {
                    edges {
                      node {
                        title
                        quantity
                        sku
                        variant {
                          title
                          product {
                            vendor
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          }
        `;

        const testResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Shopify-Access-Token": tokenData.access_token
            },
            body: JSON.stringify({ query: testQuery })
          }
        );

        const testData = await testResponse.json();

        if (!testResponse.ok || testData.errors) {
          return Response.json(
            {
              error: "Shopify orders access test failed",
              details: testData.errors || testData
            },
            { status: 502 }
          );
        }

        const orders = testData.data.orders.edges.map(({ node }) => ({
          orderName: node.name,
          createdAt: node.createdAt,
          financialStatus: node.displayFinancialStatus,
          fulfillmentStatus: node.displayFulfillmentStatus,
          shippingAddress: node.shippingAddress,
          items: node.lineItems.edges.map(({ node: item }) => ({
            title: item.title,
            quantity: item.quantity,
            sku: item.sku,
            variantTitle: item.variant?.title ?? null,
            vendor: item.variant?.product?.vendor ?? null
          }))
        }));

        return Response.json({
          message: "Shopify orders access test successful",
          ordersReturned: orders.length,
          protectedShippingFieldsIncluded: orders.some(
            order => order.shippingAddress !== null
          ),
          orders
        });

      } catch (error) {
        return Response.json(
          { error: "Orders access test error", details: error.message },
          { status: 500 }
        );
      }
    }


    // =========================================
    // SHOPIFY → SUPABASE BRAND ORDER SYNC
    // Preview by default; add ?confirm=true to save
    // =========================================

    
    if (url.pathname === "/api/orders-sync") {
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed" },
          { status: 405 }
        );
      }

      const authorization = request.headers.get("Authorization");

      // Trusted server-to-server requests can use the existing secret.
      const isTrustedSyncRequest =
        authorization === `Bearer ${env.SYNC_SECRET}`;

      // All other requests must come from a logged-in vendor.
      if (!isTrustedSyncRequest) {
        if (!authorization?.startsWith("Bearer ")) {
          return Response.json(
            { error: "Authentication required" },
            { status: 401 }
          );
        }

        const userToken = authorization.slice(7);

        // Verify the Supabase login session.
        const authResponse = await fetch(
          `${env.SUPABASE_URL}/auth/v1/user`,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${userToken}`
            }
          }
        );

        if (!authResponse.ok) {
          return Response.json(
            { error: "Invalid or expired session" },
            { status: 401 }
          );
        }

        const user = await authResponse.json();

        if (!user?.id) {
          return Response.json(
            { error: "Unable to identify user" },
            { status: 401 }
          );
        }

        // Confirm the user belongs to at least one vendor.
        const membershipResponse = await fetch(
          `${env.SUPABASE_URL}/rest/v1/brand_memberships?select=brand_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!membershipResponse.ok) {
          return Response.json(
            { error: "Could not verify vendor access" },
            { status: 502 }
          );
        }

        const memberships = await membershipResponse.json();

        if (!Array.isArray(memberships) || memberships.length === 0) {
          return Response.json(
            { error: "Vendor access required" },
            { status: 403 }
          );
        }
      }

      const confirmed = url.searchParams.get("confirm") === "true";


      try {
        // 1. Authenticate with Shopify
        const tokenResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              Accept: "application/json"
            },
            body: new URLSearchParams({
              grant_type: "client_credentials",
              client_id: env.SHOPIFY_CLIENT_ID,
              client_secret: env.SHOPIFY_CLIENT_SECRET
            })
          }
        );

        const tokenData = await tokenResponse.json();

        if (!tokenResponse.ok || !tokenData.access_token) {
          return Response.json(
            { error: "Shopify authentication failed" },
            { status: 502 }
          );
        }

        const shopifyHeaders = {
          "Content-Type": "application/json",
          "X-Shopify-Access-Token": tokenData.access_token
        };

        async function shopifyGraphQL(query, variables = {}) {
          const response = await fetch(
            `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
            {
              method: "POST",
              headers: shopifyHeaders,
              body: JSON.stringify({ query, variables })
            }
          );

          const data = await response.json();

          if (!response.ok || data.errors) {
            throw new Error(
              `Shopify GraphQL error: ${JSON.stringify(data.errors || data)}`
            );
          }

          return data.data;
        }

        async function supabaseRequest(path, options = {}) {
          const response = await fetch(`${env.SUPABASE_URL}/rest/v1/${path}`, {
            ...options,
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
              ...(options.headers || {})
            }
          });

          if (!response.ok) {
            const details = await response.text();
            throw new Error(`Supabase request failed (${response.status}): ${details}`);
          }

          if (response.status === 204) return null;

          const text = await response.text();
          return text ? JSON.parse(text) : null;
        }


        // 2. Build Shopify product and variant mappings.
        // Product sync must have run first for products and variants to be recognized.
        const [productRows, variantRows, brandRows] = await Promise.all([
          supabaseRequest(
            "products?select=id,brand_id,shopify_product_id&shopify_product_id=not.is.null&limit=10000"
          ),
          supabaseRequest(
            "product_variants?select=id,product_id,shopify_variant_id&shopify_variant_id=not.is.null&limit=10000"
          ),
          supabaseRequest("brands?select=id,name&limit=1000")
        ]);

        const brandNames = new Map(
          (brandRows || []).map(brand => [brand.id, brand.name])
        );

        const productMap = new Map();

        for (const product of productRows || []) {
          productMap.set(product.shopify_product_id, {
            productId: product.id,
            brandId: product.brand_id,
            brandName: brandNames.get(product.brand_id) || "Unknown brand"
          });
        }

        const variantMap = new Map();

        for (const variant of variantRows || []) {
          variantMap.set(variant.shopify_variant_id, {
            id: variant.id,
            productId: variant.product_id
          });
        }


        // 3. Retrieve Shopify orders from the last 60 days
        const sixtyDaysAgo = new Date(
          Date.now() - 60 * 24 * 60 * 60 * 1000
        ).toISOString().slice(0, 10);

        const searchQuery = `created_at:>=${sixtyDaysAgo}`;

        const previewOrders = [];
        const skippedLineItems = [];
        let shopifyOrdersFound = 0;
        let skippedOrders = 0;

        let cursor = null;
        let hasNextPage = true;

        while (hasNextPage) {
          const orderQuery = `
            query GetOrders($cursor: String, $searchQuery: String!) {
              orders(
                first: 50,
                after: $cursor,
                sortKey: CREATED_AT,
                reverse: true,
                query: $searchQuery
              ) {
                edges {
                  node {
                    id
                    name
                    createdAt
                    displayFinancialStatus
                    displayFulfillmentStatus

                    totalPriceSet {
                      shopMoney {
                        amount
                        currencyCode
                      }
                    }

                    shippingAddress {
                      name
                      firstName
                      lastName
                      address1
                      address2
                      city
                      province
                      provinceCode
                      zip
                      country
                      countryCodeV2
                      phone
                    }

                    lineItems(first: 100) {
                      edges {
                        node {
                          id
                          title
                          quantity
                          sku

                          variant {
                            id
                            title
                            product {
                              id
                            }
                          }

                          discountedTotalSet {
                            shopMoney {
                              amount
                              currencyCode
                            }
                          }

                          originalUnitPriceSet {
                            shopMoney {
                              amount
                              currencyCode
                            }
                          }
                        }
                      }

                      pageInfo {
                        hasNextPage
                      }
                    }
                  }
                }

                pageInfo {
                  hasNextPage
                  endCursor
                }
              }
            }
          `;

          const orderData = await shopifyGraphQL(orderQuery, {
            cursor,
            searchQuery
          });

          const connection = orderData.orders;
          shopifyOrdersFound += connection.edges.length;

          for (const edge of connection.edges) {
            const order = edge.node;

            // Do not silently process an incomplete order.
            if (order.lineItems.pageInfo.hasNextPage) {
              throw new Error(
                `Order ${order.name} has more than 100 line items. ` +
                "It needs additional line-item pagination before syncing."
              );
            }

            // Group this Shopify checkout by its individual brands.
            const brandGroups = new Map();

            for (const edge of order.lineItems.edges) {
              
              const item = edge.node;
              const shopifyProductId = item.variant?.product?.id;
              const matchedProduct = shopifyProductId
                ? productMap.get(shopifyProductId)
                : null;

              const shopifyVariantId = item.variant?.id;
              const matchedVariant = shopifyVariantId
                ? variantMap.get(shopifyVariantId)
                : null;


              if (!matchedProduct) {
                skippedLineItems.push({
                  order: order.name,
                  product: item.title,
                  shopifyProductId: shopifyProductId || null,
                  reason: "Product not found in synced Supabase products"
                });
                continue;
              }


              if (
                !matchedVariant ||
                matchedVariant.productId !== matchedProduct.productId
              ) {
                skippedLineItems.push({
                  order: order.name,
                  product: item.title,
                  shopifyVariantId: shopifyVariantId || null,
                  reason: "Variant not found in synced Supabase product variants"
                });
                continue;
              }

              
              const quantity = Number(item.quantity) || 0;

              const discountedTotal = Number(
                item.discountedTotalSet?.shopMoney?.amount
              );

              const originalUnitPrice = Number(
                item.originalUnitPriceSet?.shopMoney?.amount
              );

              const lineTotal = Number.isFinite(discountedTotal)
                ? discountedTotal
                : originalUnitPrice * quantity;

              const unitPrice = quantity > 0
                ? lineTotal / quantity
                : 0;

              const currency =
                item.discountedTotalSet?.shopMoney?.currencyCode ||
                order.totalPriceSet.shopMoney.currencyCode;

              if (!brandGroups.has(matchedProduct.brandId)) {
                brandGroups.set(matchedProduct.brandId, {
                  brandId: matchedProduct.brandId,
                  brandName: matchedProduct.brandName,
                  subtotal: 0,
                  currency,
                  shippingAddress: order.shippingAddress || null,
                  items: []
                });
              }

              const group = brandGroups.get(matchedProduct.brandId);

              group.subtotal += lineTotal;

              group.items.push({
                shopifyLineItemId: item.id,
                productId: matchedProduct.productId,
                productVariantId: matchedVariant.id,
                productTitle: item.title,
                variantTitle: item.variant?.title || null,
                sku: item.sku || null,
                quantity,
                unitPrice,
                totalPrice: lineTotal
              });
            }

            if (brandGroups.size === 0) {
              skippedOrders++;
              continue;
            }

            previewOrders.push({
              shopifyOrderId: order.id,
              orderNumber: order.name,
              orderedAt: order.createdAt,
              financialStatus: order.displayFinancialStatus,
              fulfillmentStatus: order.displayFulfillmentStatus,
              totalAmount: Number(order.totalPriceSet.shopMoney.amount),
              currency: order.totalPriceSet.shopMoney.currencyCode,
              brandOrders: Array.from(brandGroups.values()).map(group => ({
                ...group,
                subtotal: Number(group.subtotal.toFixed(2))
              }))
            });
          }

          hasNextPage = connection.pageInfo.hasNextPage;
          cursor = connection.pageInfo.endCursor;
        }

        // 4. Build a summary of the proposed brand separation
        const brandOrderCount = previewOrders.reduce(
          (total, order) => total + order.brandOrders.length,
          0
        );

        const orderItemCount = previewOrders.reduce(
          (total, order) =>
            total + order.brandOrders.reduce(
              (count, brandOrder) => count + brandOrder.items.length,
              0
            ),
          0
        );

    
        // 5. Preview mode: return results without writing to Supabase
        if (!confirmed) {
          return Response.json({
            message: "Order synchronization preview successful. No database changes were made.",
            mode: "preview",
            shopifyOrdersFound,
            ordersWithMatchedProducts: previewOrders.length,
            brandOrdersToCreate: brandOrderCount,
            orderItemsToCreate: orderItemCount,
            skippedOrders,
            skippedLineItems,
            orders: previewOrders.map(order => ({
              orderNumber: order.orderNumber,
              orderedAt: order.orderedAt,
              brandOrders: order.brandOrders.map(brandOrder => ({
                brandName: brandOrder.brandName,
                subtotal: brandOrder.subtotal,
                currency: brandOrder.currency,
                itemCount: brandOrder.items.length,
                shippingAddressIncluded: Boolean(
                  brandOrder.shippingAddress
                ),
                items: brandOrder.items.map(item => ({
                  productTitle: item.productTitle,
                  variantTitle: item.variantTitle,
                  sku: item.sku,
                  quantity: item.quantity,
                  unitPrice: item.unitPrice,
                  totalPrice: item.totalPrice
                }))
              }))
            }))
          });
        }

        // 6. Never save incomplete orders
        if (skippedLineItems.length > 0) {
          return Response.json({
            error: "Synchronization stopped. Some Shopify line items could not be matched to Supabase products.",
            message: "Run product synchronization first, then preview the orders again.",
            skippedLineItems,
            databaseChangesMade: false
          }, { status: 409 });
        }

        // 7. Save the parent Shopify orders and separate brand orders
        let syncedOrders = 0;
        let syncedBrandOrders = 0;
        let syncedOrderItems = 0;

        for (const order of previewOrders) {
          // Parent order is for internal reconciliation only.
          // Do not copy customer address or email into this table.
          const savedOrders = await supabaseRequest(
            "orders?on_conflict=shopify_order_id",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Prefer: "resolution=merge-duplicates,return=representation"
              },
              body: JSON.stringify([{
                shopify_order_id: order.shopifyOrderId,
                order_number: order.orderNumber,
                financial_status: order.financialStatus,
                fulfillment_status: order.fulfillmentStatus,
                total_amount: order.totalAmount,
                currency: order.currency,
                ordered_at: order.orderedAt,
                updated_at: new Date().toISOString()
              }])
            }
          );

          const parentOrder = savedOrders?.[0];

          if (!parentOrder?.id) {
            throw new Error(
              `Could not retrieve Supabase order ID for ${order.orderNumber}`
            );
          }

          syncedOrders++;


for (const brandOrder of order.brandOrders) {
  // Omit vendor_status, tracking_number and shipping_carrier.
  // This preserves existing vendor fulfillment data on repeat sync.
  await supabaseRequest(
    "brand_orders?on_conflict=order_id,brand_id",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal"
      },
      body: JSON.stringify([{
        order_id: parentOrder.id,
        brand_id: brandOrder.brandId,
        order_number: order.orderNumber,
        ordered_at: order.orderedAt,
        shipping_address: brandOrder.shippingAddress,
        subtotal: brandOrder.subtotal,
        currency: brandOrder.currency,
        updated_at: new Date().toISOString()
      }])
    }
  );

            syncedBrandOrders++;

            const itemRecords = brandOrder.items.map(item => ({
              order_id: parentOrder.id,
              brand_id: brandOrder.brandId,
              product_id: item.productId,
              product_variant_id: item.productVariantId,
              shopify_line_item_id: item.shopifyLineItemId,
              product_title: item.productTitle,
              variant_title: item.variantTitle,
              sku: item.sku,
              quantity: item.quantity,
              unit_price: item.unitPrice,
              total_price: item.totalPrice
            }));

            // Save line items in batches of 100.
            for (let i = 0; i < itemRecords.length; i += 100) {
              const batch = itemRecords.slice(i, i + 100);

              await supabaseRequest(
                "order_items?on_conflict=shopify_line_item_id",
                {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Prefer: "resolution=merge-duplicates,return=minimal"
                  },
                  body: JSON.stringify(batch)
                }
              );

              syncedOrderItems += batch.length;
            }
          }
        }

        return Response.json({
          message: "Brand-separated order synchronization successful.",
          mode: "saved",
          syncedOrders,
          syncedBrandOrders,
          syncedOrderItems,
          skippedOrders,
          skippedLineItems
        });

      } catch (error) {
        return Response.json({
          error: "Order synchronization failed",
          details: error.message
        }, { status: 500 });
      }
    }


    // =========================================
    // VENDOR PRODUCT IMPORT - AUTHENTICATION & VALIDATION
    // =========================================

// =========================================
// VENDOR PRODUCT PUBLICATION
// =========================================

if (url.pathname === "/api/products-publication") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    // 1. Authenticate the Supabase user
    const authorization = request.headers.get("Authorization");

    if (!authorization?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Missing authentication token" },
        { status: 401 }
      );
    }

    const userToken = authorization.slice(7);

    const authResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${userToken}`
        }
      }
    );

    if (!authResponse.ok) {
      return Response.json(
        { error: "Invalid or expired session" },
        { status: 401 }
      );
    }

    const user = await authResponse.json();

    if (!user?.id) {
      return Response.json(
        { error: "Unable to identify user" },
        { status: 401 }
      );
    }

    // 2. Validate the requested action and product
    const body = await request.json();
    const { brandId, handle, action } = body;

    if (!brandId || !handle || !action) {
      return Response.json(
        { error: "Brand ID, product handle and action are required" },
        { status: 400 }
      );
    }

    if (!["status", "publish", "unpublish"].includes(action)) {
  return Response.json(
    { error: "Unsupported publication action" },
    { status: 400 }
  );
}

    const normalizedHandle = String(handle).trim().toLowerCase();

    if (!/^[a-z0-9][a-z0-9-]*$/.test(normalizedHandle)) {
      return Response.json(
        { error: "Invalid product handle" },
        { status: 400 }
      );
    }

    // 3. Verify brand membership
    const membershipUrl = new URL(
      `${env.SUPABASE_URL}/rest/v1/brand_memberships`
    );

    membershipUrl.searchParams.set("select", "brand_id,role");
    membershipUrl.searchParams.set("user_id", `eq.${user.id}`);
    membershipUrl.searchParams.set("brand_id", `eq.${brandId}`);

    const membershipResponse = await fetch(
      membershipUrl,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!membershipResponse.ok) {
      throw new Error("Could not verify brand membership");
    }

    const memberships = await membershipResponse.json();

    if (!memberships.length) {
      return Response.json(
        { error: "You do not have access to this brand" },
        { status: 403 }
      );
    }

    // 4. Retrieve the verified brand
    const brandUrl = new URL(
      `${env.SUPABASE_URL}/rest/v1/brands`
    );

    brandUrl.searchParams.set("id", `eq.${brandId}`);
    brandUrl.searchParams.set("select", "id,name");

    const brandResponse = await fetch(
      brandUrl,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!brandResponse.ok) {
      throw new Error("Could not retrieve brand");
    }

    const brands = await brandResponse.json();
    const brand = brands[0];

    if (!brand) {
      return Response.json(
        { error: "Brand not found" },
        { status: 404 }
      );
    }

    // 5. Authenticate with Shopify
    const tokenResponse = await fetch(
      `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          grant_type: "client_credentials",
          client_id: env.SHOPIFY_CLIENT_ID,
          client_secret: env.SHOPIFY_CLIENT_SECRET
        })
      }
    );

    if (!tokenResponse.ok) {
      throw new Error("Could not authenticate with Shopify");
    }

    const tokenData = await tokenResponse.json();
    const shopifyToken = tokenData.access_token;

    if (!shopifyToken) {
      throw new Error("Shopify did not return an access token");
    }

    // 6. Verify publication permission
    const grantedScopes = String(tokenData.scope || "")
      .split(",")
      .map(scope => scope.trim())
      .filter(Boolean);

    if (!grantedScopes.includes("write_products")) {
  return Response.json(
    {
      error: "Shopify write_products permission is missing",
      grantedScopes,
      message: "Update the app permissions and approve them in Shopify Admin."
    },
    { status: 403 }
  );
}

if (!grantedScopes.includes("write_publications")) {
  return Response.json(
    {
      error: "Shopify write_publications permission is missing",
      grantedScopes,
      message: "Update the app permissions and approve them in Shopify Admin."
    },
    { status: 403 }
  );
}

    // 7. Shopify GraphQL helper
    const shopifyGraphQL = async (query, variables) => {
      const response = await fetch(
        `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": shopifyToken
          },
          body: JSON.stringify({ query, variables })
        }
      );

      const result = await response.json();

      if (!response.ok || result.errors?.length) {
        throw new Error(
          result.errors?.map(item => item.message).join("; ") ||
          "Shopify request failed"
        );
      }

      return result.data;
    };

    // 8. Find the product and verify brand ownership
    const productQuery = `
      query FindProductForPublication($search: String!) {
        products(first: 10, query: $search) {
          nodes {
            id
            title
            handle
            vendor
            status
          }
        }
      }
    `;

    const productData = await shopifyGraphQL(
      productQuery,
      { search: `handle:${normalizedHandle}` }
    );

    const product = productData.products.nodes.find(
      item => item.handle.toLowerCase() === normalizedHandle
    );

    if (!product) {
      return Response.json(
        { error: "Shopify product not found" },
        { status: 404 }
      );
    }

    if (product.vendor !== brand.name) {
      return Response.json(
        { error: "This product does not belong to your brand" },
        { status: 403 }
      );
    }

    // 9. Find the Online Store publication
    const publicationQuery = `
      query GetOnlineStorePublication {
        publications(first: 50) {
          nodes {
            id
            name
          }
        }
      }
    `;

    const publicationData = await shopifyGraphQL(
      publicationQuery,
      {}
    );

    const onlineStore = publicationData.publications.nodes.find(
      publication =>
        publication.name.trim().toLowerCase() === "online store"
    );

    if (!onlineStore) {
      throw new Error("Shopify Online Store publication was not found");
    }

        // 10. Read the actual Online Store publication status
    const publicationStatusQuery = `
      query GetProductPublicationStatus(
        $id: ID!,
        $publicationId: ID!
      ) {
        product(id: $id) {
          publishedOnPublication(
            publicationId: $publicationId
          )
        }
      }
    `;

    if (action === "status") {
      const statusData = await shopifyGraphQL(
        publicationStatusQuery,
        {
          id: product.id,
          publicationId: onlineStore.id
        }
      );

      if (!statusData.product) {
        throw new Error("Could not retrieve product publication status");
      }

      return Response.json({
        success: true,
        action: "status",
        published: statusData.product.publishedOnPublication,
        product: {
          title: product.title,
          handle: product.handle,
          status: product.status
        },
        publication: onlineStore.name
      });
    }

    // A product must be Active before it can be published.
    if (action === "publish" && product.status !== "ACTIVE") {
      return Response.json(
        {
          error: "Product must be Active before publishing",
          productStatus: product.status,
          message: "Change the product status to Active in Shopify first."
        },
        { status: 409 }
      );
    }
    
    // 10. Publish or unpublish the product
    const publicationMutation = action === "publish"
      ? `
        mutation PublishProduct(
          $id: ID!,
          $input: [PublicationInput!]!
        ) {
          publishablePublish(id: $id, input: $input) {
            userErrors {
              field
              message
            }
          }
        }
      `
      : `
        mutation UnpublishProduct(
          $id: ID!,
          $input: [PublicationInput!]!
        ) {
          publishableUnpublish(id: $id, input: $input) {
            userErrors {
              field
              message
            }
          }
        }
      `;

    const mutationData = await shopifyGraphQL(
      publicationMutation,
      {
        id: product.id,
        input: [{ publicationId: onlineStore.id }]
      }
    );

    const mutationPayload = action === "publish"
      ? mutationData.publishablePublish
      : mutationData.publishableUnpublish;

    if (!mutationPayload) {
      throw new Error("Shopify returned no publication result");
    }

    if (mutationPayload.userErrors?.length) {
      throw new Error(
        mutationPayload.userErrors
          .map(error => error.message)
          .join("; ")
      );
    }

        // 11. Confirm the resulting publication status
    const confirmedStatus = await shopifyGraphQL(
      publicationStatusQuery,
      {
        id: product.id,
        publicationId: onlineStore.id
      }
    );

    const isPublished =
      confirmedStatus.product?.publishedOnPublication;

    if (typeof isPublished !== "boolean") {
      throw new Error("Could not confirm the resulting publication status");
    }

    return Response.json({
      success: true,
      action,
      published: isPublished,
      product: {
        title: product.title,
        handle: product.handle,
        status: product.status
      },
      publication: onlineStore.name,
      message: isPublished
        ? "Product published to Online Store"
        : "Product unpublished from Online Store"
    });
  

  } catch (error) {
    return Response.json(
      {
        error: "Product publication failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}
    
    if (url.pathname === "/api/products-import") {
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed" },
          { status: 405 }
        );
      }

      try {
        // 1. Authenticate the Supabase user
        const authorization = request.headers.get("Authorization");

        if (!authorization?.startsWith("Bearer ")) {
          return Response.json(
            { error: "Missing authentication token" },
            { status: 401 }
          );
        }

        const userToken = authorization.slice(7);

        const authResponse = await fetch(
          `${env.SUPABASE_URL}/auth/v1/user`,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${userToken}`
            }
          }
        );

        if (!authResponse.ok) {
          return Response.json(
            { error: "Invalid or expired session" },
            { status: 401 }
          );
        }

        const user = await authResponse.json();

        if (!user?.id) {
          return Response.json(
            { error: "Unable to identify user" },
            { status: 401 }
          );
        }

        // 2. Read the requested brand and import mode
        const body = await request.json();
        const requestedBrandId = body.brandId;
        const mode = body.mode || "test";

        if (!requestedBrandId) {
          return Response.json(
            { error: "Brand ID is required" },
            { status: 400 }
          );
        }

        if (!["test", "validate", "import"].includes(mode)) {
          return Response.json(
            { error: "Unsupported import mode" },
            { status: 400 }
          );
        }

                if (mode === "import" && body.confirm !== true) {
          return Response.json(
            {
              error: "Import confirmation is required",
              message: "Set confirm to true to create Shopify products."
            },
            { status: 400 }
          );
        }

        // 3. Verify the user's brand membership
        const membershipUrl = new URL(
          `${env.SUPABASE_URL}/rest/v1/brand_memberships`
        );

        membershipUrl.searchParams.set("select", "brand_id,role");
        membershipUrl.searchParams.set("user_id", `eq.${user.id}`);
        membershipUrl.searchParams.set("brand_id", `eq.${requestedBrandId}`);

        const membershipResponse = await fetch(
          membershipUrl,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!membershipResponse.ok) {
          throw new Error("Could not verify brand membership");
        }

        const memberships = await membershipResponse.json();

        if (!memberships.length) {
          return Response.json(
            { error: "You do not have access to this brand" },
            { status: 403 }
          );
        }

        // 4. Retrieve the verified brand
        const brandUrl = new URL(
          `${env.SUPABASE_URL}/rest/v1/brands`
        );

        brandUrl.searchParams.set("id", `eq.${requestedBrandId}`);
        brandUrl.searchParams.set("select", "id,name");

        const brandResponse = await fetch(
          brandUrl,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!brandResponse.ok) {
          throw new Error("Could not retrieve brand");
        }

        const brands = await brandResponse.json();
        const brand = brands[0];

        if (!brand) {
          return Response.json(
            { error: "Brand not found" },
            { status: 404 }
          );
        }

        // 5. Preserve the existing authentication test
        if (mode === "test") {
          return Response.json({
            success: true,
            message: "Vendor authentication successful",
            userId: user.id,
            brandId: brand.id,
            brandName: brand.name,
            role: memberships[0].role
          });
        }

        // 6. Validate the import payload
        if (!Array.isArray(body.products) || body.products.length === 0) {
          return Response.json(
            { error: "No products were supplied for validation" },
            { status: 400 }
          );
        }

        if (body.products.length > 100) {
          return Response.json(
            { error: "A maximum of 100 products can be validated at once" },
            { status: 400 }
          );
        }

        const totalVariants = body.products.reduce(
          (total, product) =>
            total + (Array.isArray(product.variants) ? product.variants.length : 0),
          0
        );

        if (totalVariants > 500) {
          return Response.json(
            { error: "A maximum of 500 variants can be validated at once" },
            { status: 400 }
          );
        }

 
        // 7. Connect to Shopify using private Worker credentials
        const tokenResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              grant_type: "client_credentials",
              client_id: env.SHOPIFY_CLIENT_ID,
              client_secret: env.SHOPIFY_CLIENT_SECRET
            })
          }
        );

        if (!tokenResponse.ok) {
          throw new Error("Could not authenticate with Shopify");
        }

        const tokenData = await tokenResponse.json();
        const shopifyToken = tokenData.access_token;

        if (!shopifyToken) {
          throw new Error("Shopify did not return an access token");
        }

        // 8. Verify Shopify permissions
        const grantedScopes = String(tokenData.scope || "")
          .split(",")
          .map(scope => scope.trim())
          .filter(Boolean);

        if (!grantedScopes.includes("write_products")) {
          return Response.json(
            {
              error: "Shopify write_products permission is missing",
              grantedScopes,
              message: "Update the app permissions and approve them in Shopify Admin."
            },
            { status: 403 }
          );
        }

        // 9. Helper for Shopify GraphQL requests
        const shopifyGraphQL = async (query, variables) => {
          const response = await fetch(
            `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Shopify-Access-Token": shopifyToken
              },
              body: JSON.stringify({ query, variables })
            }
          );

          const result = await response.json();

          if (!response.ok || result.errors?.length) {
            throw new Error(
              result.errors?.map((item) => item.message).join("; ") ||
              "Shopify request failed"
            );
          }

          return result.data;
        };

                // Find the Online Store publication.
        const publicationData = await shopifyGraphQL(
          `
            query GetOnlineStorePublication {
              publications(first: 50) {
                nodes {
                  id
                  name
                }
              }
            }
          `,
          {}
        );

        const onlineStorePublication =
          publicationData.publications.nodes.find(
            publication =>
              publication.name.trim().toLowerCase() === "online store"
          );

        if (!onlineStorePublication) {
          throw new Error("Shopify Online Store publication was not found");
        }

        // Automatically publish or unpublish a product based on its status.
        const setProductPublication = async (productId, status) => {
          const statusData = await shopifyGraphQL(
            `
              query GetProductPublicationStatus(
                $id: ID!,
                $publicationId: ID!
              ) {
                product(id: $id) {
                  publishedOnPublication(
                    publicationId: $publicationId
                  )
                }
              }
            `,
            {
              id: productId,
              publicationId: onlineStorePublication.id
            }
          );

          const isPublished =
            statusData.product?.publishedOnPublication;

          if (typeof isPublished !== "boolean") {
            throw new Error("Could not determine product publication status");
          }

          if (status === "ACTIVE" && !isPublished) {
            const result = await shopifyGraphQL(
              `
                mutation PublishImportedProduct(
                  $id: ID!,
                  $input: [PublicationInput!]!
                ) {
                  publishablePublish(id: $id, input: $input) {
                    userErrors {
                      field
                      message
                    }
                  }
                }
              `,
              {
                id: productId,
                input: [{ publicationId: onlineStorePublication.id }]
              }
            );

            if (result.publishablePublish?.userErrors?.length) {
  throw new Error(
    result.publishablePublish.userErrors
      .map(error => error.message)
      .join("; ")
  );
}
          }

          if (
            ["DRAFT", "ARCHIVED", "UNLISTED"].includes(status) &&
            isPublished
          ) {
            const result = await shopifyGraphQL(
              `
                mutation UnpublishImportedProduct(
                  $id: ID!,
                  $input: [PublicationInput!]!
                ) {
                  publishableUnpublish(id: $id, input: $input) {
                    userErrors {
                      field
                      message
                    }
                  }
                }
              `,
              {
                id: productId,
                input: [{ publicationId: onlineStorePublication.id }]
              }
            );

            if (unpublishData.publishableUnpublish?.userErrors?.length) {
  throw new Error(
    unpublishData.publishableUnpublish.userErrors
      .map(error => error.message)
      .join("; ")
  );
}
          }
        };

        // 9. Validate products against Shopify

        const productQuery = `
          query FindProductByHandle($search: String!) {
            products(first: 10, query: $search) {
              nodes {
                id
                title
                handle
                vendor
                status
                descriptionHtml
                productType
                tags
                options {
                  id
                  name
                  position
                  values
                }
                variants(first: 250) {
                  nodes {
                    id
                    title
                    sku
                    barcode
                    price
                    compareAtPrice
                    selectedOptions {
                      name
                      value
                    }
                    inventoryItem {
                      tracked
                    }
                  }
                }
              }
            }
          }
        `;

        const validationResults = [];
        const seenHandles = new Set();

        for (const product of body.products) {
        const handle = String(product.handle || "").trim();
        const normalizedHandle = handle.toLowerCase();

        const variants = Array.isArray(product.variants)
          ? product.variants
          : [];

          // Check required handle
          if (!handle) {
            validationResults.push({
              handle: null,
              title: product.title || "",
              action: "Error",
              error: "Product handle is required"
            });
            continue;
          }

          // Prevent duplicate handles in the same CSV
          if (seenHandles.has(normalizedHandle)) {
            validationResults.push({
              handle,
              title: product.title || "",
              action: "Error",
              error: "Duplicate product handle in import"
            });
            continue;
          }

          seenHandles.add(normalizedHandle);

          // Find an existing Shopify product by handle
          const searchResults = await shopifyGraphQL(
            productQuery,
            { search: `handle:${normalizedHandle}` }
          );

          const matchingProducts =
            searchResults.products.nodes || [];

          const existingProduct = matchingProducts.find(
            item => String(item.handle || "").toLowerCase() === normalizedHandle
          ) || null;

          // Never allow one vendor to modify another vendor's product
          if (
            existingProduct &&
            existingProduct.vendor !== brand.name
          ) {
            validationResults.push({
              handle,
              title: product.title || existingProduct.title || "",
              action: "Blocked",
              error: "This handle belongs to a different vendor"
            });
            continue;
          }

          const existingVariants =
            existingProduct?.variants.nodes || [];

          
          const seenSkus = new Set();
          const seenOptionCombinations = new Set();
          const variantResults = [];

          const getOptionKey = (options) => {
            const normalized = (options || [])
              .filter(option => option.name && option.value)
              .map(option => ({
                name: String(option.name).trim().toLowerCase(),
                value: String(option.value).trim().toLowerCase()
              }))
              .sort((a, b) => a.name.localeCompare(b.name));

            return normalized.length
              ? JSON.stringify(normalized)
              : null;
          };

          for (const variant of variants) {
            const sku = String(variant.sku || "").trim();
            const optionKey = getOptionKey(variant.optionValues);

            if (sku && seenSkus.has(sku)) {
              variantResults.push({
                sku,
                action: "Error",
                error: "Duplicate SKU in this product"
              });
              continue;
            }

            if (sku) {
              seenSkus.add(sku);
            }

            if (optionKey && seenOptionCombinations.has(optionKey)) {
              variantResults.push({
                sku: sku || null,
                action: "Error",
                error: "Duplicate option combination in this product"
              });
              continue;
            }

            if (optionKey) {
              seenOptionCombinations.add(optionKey);
            }

            const existingVariant = sku
              ? existingVariants.find(
                  item => String(item.sku || "").trim() === sku
                )
              : existingVariants.find(
                  item => getOptionKey(
                    item.selectedOptions
                  ) === optionKey
                );

            variantResults.push({
              sku: sku || null,
              action: existingVariant
                ? "Update variant"
                : "New variant",
              existingVariantId: existingVariant?.id || null
            });
          }


          validationResults.push({
            handle,
            title: product.title || existingProduct?.title || "",
            action: existingProduct
              ? "Update product"
              : "New product",
            shopifyProductId: existingProduct?.id || null,
            variants: variantResults
          });
        }


        // 11. LIVE IMPORT - CREATE AND UPDATE PRODUCTS AND VARIANTS

        if (mode === "import") {
          const createdProducts = [];
          const updatedProducts = [];
          const createdVariants = [];
          const updatedVariants = [];
          const skippedProducts = [];
          const failedProducts = [];

          const normalizeOptions = (options) => {
            const normalized = (options || [])
              .filter(option => option.name && option.value)
              .filter(option => !(
                String(option.name).trim().toLowerCase() === "title" &&
                String(option.value).trim().toLowerCase() === "default title"
              ))
              .map(option => ({
                name: String(option.name).trim(),
                value: String(option.value).trim()
              }));

            return normalized;
          };

          const optionKey = (options) => {
            return JSON.stringify(
              normalizeOptions(options)
                .map(option => ({
                  name: option.name.toLowerCase(),
                  value: option.value.toLowerCase()
                }))
                .sort((a, b) => a.name.localeCompare(b.name))
            );
          };

          const getTags = (value) => {
            if (Array.isArray(value)) return value;

            return String(value || "")
              .split(",")
              .map(tag => tag.trim())
              .filter(Boolean);
          };

          const hasValue = (value) =>
            value !== undefined &&
            value !== null &&
            String(value).trim() !== "";

          const validatePrice = (value) =>
            hasValue(value) &&
            Number.isFinite(Number(value)) &&
            Number(value) >= 0;

          const checkUserErrors = (payload, operation) => {
            if (!payload) {
              throw new Error(`${operation} returned no response`);
            }

            if (payload.userErrors?.length) {
              throw new Error(
                payload.userErrors
                  .map(error => error.message)
                  .join("; ")
              );
            }
          };

          const freshProductQuery = `
            query GetProductForImport($id: ID!) {
              product(id: $id) {
                id
                title
                handle
                vendor
                status
                options {
                  id
                  name
                  position
                  values
                }
                variants(first: 250) {
                  nodes {
                    id
                    sku
                    barcode
                    price
                    compareAtPrice
                    selectedOptions {
                      name
                      value
                    }
                  }
                  pageInfo {
                    hasNextPage
                  }
                }
              }
            }
          `;
          
          const createProductMutation = `
            mutation CreateImportedProduct(
              $product: ProductCreateInput!
            ) {
              productCreate(product: $product) {
                product {
                  id
                  title
                  handle
                  variants(first: 1) {
                    nodes {
                      id
                    }
                  }
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const updateProductMutation = `
            mutation UpdateImportedProduct(
              $product: ProductUpdateInput!
            ) {
              productUpdate(product: $product) {
                product {
                  id
                  title
                  handle
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const updateVariantsMutation = `
            mutation UpdateImportedVariants(
              $productId: ID!,
              $variants: [ProductVariantsBulkInput!]!
            ) {
              productVariantsBulkUpdate(
                productId: $productId,
                variants: $variants
              ) {
                productVariants {
                  id
                  sku
                  barcode
                  price
                  compareAtPrice
                  inventoryPolicy
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const createVariantsMutation = `
            mutation CreateImportedVariants(
              $productId: ID!,
              $variants: [ProductVariantsBulkInput!]!,
              $strategy: ProductVariantsBulkCreateStrategy
            ) {
              productVariantsBulkCreate(
                productId: $productId,
                variants: $variants,
                strategy: $strategy
              ) {
                productVariants {
                  id
                  sku
                  barcode
                  price
                  compareAtPrice
                  inventoryPolicy
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          for (const product of body.products) {
            const handle = String(product.handle || "").trim();
            const normalizedHandle = handle.toLowerCase();

            const validation = validationResults.find(
              result => result.handle === handle
            );

            try {
              if (
                !validation ||
                validation.action === "Blocked" ||
                validation.action === "Error" ||
                validation.variants?.some(
                  variant => variant.action === "Error"
                )
              ) {
                throw new Error("Product did not pass validation");
              }

              const rows = Array.isArray(product.variants)
                ? product.variants
                : [];

              if (!rows.length) {
                throw new Error("Product has no variants");
              }

              if (rows.length > 500) {
                throw new Error("Product exceeds the 500 variant import limit");
              }

              // Every variant must use the same option names.
              const firstOptions = normalizeOptions(
                rows[0].optionValues
              );

              const optionNames = firstOptions.map(
                option => option.name.toLowerCase()
              );

              if (optionNames.length > 3) {
                throw new Error("Shopify supports a maximum of three product options");
              }

              for (const row of rows) {
                const rowOptions = normalizeOptions(row.optionValues);

                const rowNames = rowOptions.map(
                  option => option.name.toLowerCase()
                );

                if (
                  JSON.stringify(rowNames) !==
                  JSON.stringify(optionNames)
                ) {
                  throw new Error(
                    "All variants must use the same option names and order"
                  );
                }

                if (rowOptions.length !== optionNames.length) {
                  throw new Error("A variant is missing an option value");
                }

                if (new Set(rowOptions.map(option => option.value.toLowerCase())).size !== rowOptions.length &&
                    rowOptions.length === 1) {
                  throw new Error("Invalid duplicate option value");
                }
              }

              // Prevent duplicate SKUs and option combinations.
              const importSkus = new Set();
              const importCombinations = new Set();

              for (const row of rows) {
                const sku = String(row.sku || "").trim();
                const key = optionKey(row.optionValues);

                if (sku && importSkus.has(sku)) {
                  throw new Error(`Duplicate SKU in CSV: ${sku}`);
                }

                if (sku) importSkus.add(sku);

                if (importCombinations.has(key)) {
                  throw new Error("Duplicate variant option combination in CSV");
                }

                importCombinations.add(key);
              }

              let shopifyProductId = validation.shopifyProductId;
              let freshProduct = null;
              let isNewProduct = !shopifyProductId;

              // Re-fetch existing products immediately before writing.
              if (!isNewProduct) {
                const freshData = await shopifyGraphQL(
                  freshProductQuery,
                  { id: shopifyProductId }
                );

                freshProduct = freshData.product;

                if (!freshProduct) {
                  throw new Error("Existing Shopify product could not be found");
                }

                if (freshProduct.vendor !== brand.name) {
                  throw new Error("Product vendor no longer matches this brand");
                }

                if (freshProduct.variants.pageInfo.hasNextPage) {
                  throw new Error(
                    "This product has more than 250 variants. Import stopped to avoid an incomplete match."
                  );
                }

                // Existing products must retain their current option schema.
                const existingOptionNames = freshProduct.options
                  .filter(option => option.name.toLowerCase() !== "title")
                  .map(option => option.name.toLowerCase());

                if (
                  JSON.stringify(existingOptionNames) !==
                  JSON.stringify(optionNames)
                ) {
                  throw new Error(
                    "CSV option names do not match the existing Shopify product. Product option restructuring is not supported by this import."
                  );
                }
              }

              // Every new variant needs a price.
              // Existing variants may leave price blank to preserve it.
              for (const row of rows) {
                if (
                  !isNewProduct &&
                  validation.shopifyProductId &&
                  !validatePrice(row.price)
                ) {
                  const sku = String(row.sku || "").trim();

                  const match = sku
                    ? freshProduct.variants.nodes.find(
                        variant => String(variant.sku || "").trim() === sku
                      )
                    : freshProduct.variants.nodes.find(
                        variant =>
                          optionKey(variant.selectedOptions) ===
                          optionKey(row.optionValues)
                      );

                  if (!match) {
                    throw new Error(
                      "A valid price is required for every new variant"
                    );
                  }
                } else if (!validatePrice(row.price)) {
                  throw new Error(
                    "A valid price is required for every new variant"
                  );
                }
              }

              // Create a new product and its option schema.
              if (isNewProduct) {
                const optionDefinitions = firstOptions.map(
                  (option, index) => {
                    const values = [];

                    for (const row of rows) {
                      const matchingOption = normalizeOptions(
                        row.optionValues
                      )[index];

                      if (
                        matchingOption &&
                        !values.some(
                          value =>
                            value.toLowerCase() ===
                            matchingOption.value.toLowerCase()
                        )
                      ) {
                        values.push(matchingOption.value);
                      }
                    }

                    return {
                      name: option.name,
                      position: index + 1,
                      values: values.map(name => ({ name }))
                    };
                  }
                );

                const allowedStatuses = [
                  "ACTIVE",
                  "DRAFT",
                  "ARCHIVED",
                  "UNLISTED"
                ];

                const requestedStatus = String(
                  product.status || "DRAFT"
                ).toUpperCase();

                const status = allowedStatuses.includes(requestedStatus)
                  ? requestedStatus
                  : "DRAFT";

                const createData = await shopifyGraphQL(
                  createProductMutation,
                  {
                    product: {
                      title: product.title,
                      handle,
                      vendor: brand.name,
                      status,
                      ...(hasValue(product.description)
                        ? { descriptionHtml: product.description }
                        : {}),
                      ...(hasValue(product.productType)
                        ? { productType: product.productType }
                        : {}),
                      ...(getTags(product.tags).length
                        ? { tags: getTags(product.tags) }
                        : {}),
                      ...(optionDefinitions.length
                        ? { productOptions: optionDefinitions }
                        : {})
                    }
                  }
                );

                const createPayload = createData.productCreate;
                checkUserErrors(createPayload, "Product creation");

                const createdProduct = createPayload.product;
                const initialVariantId =
                  createdProduct?.variants?.nodes?.[0]?.id;

                if (!createdProduct?.id || !initialVariantId) {
                  throw new Error(
                    "Shopify did not return the new product and initial variant IDs"
                  );
                }

                shopifyProductId = createdProduct.id;

                createdProducts.push({
                  title: createdProduct.title,
                  handle: createdProduct.handle,
                  shopifyProductId
                });

                // Configure Shopify's initial variant using the first CSV row.
                const firstRow = rows[0];

                const initialVariantInput = {
                  id: initialVariantId,
                  price: String(firstRow.price),
                  inventoryPolicy: "CONTINUE",
                  inventoryItem: {
                    tracked: false,
                    ...(hasValue(firstRow.sku)
                      ? { sku: String(firstRow.sku).trim() }
                      : {})
                  },
                  ...(hasValue(firstRow.barcode)
                    ? { barcode: String(firstRow.barcode).trim() }
                    : {}),
                  ...(hasValue(firstRow.compareAtPrice)
                    ? { compareAtPrice: String(firstRow.compareAtPrice) }
                    : {})
                };

                const initialUpdate = await shopifyGraphQL(
                  updateVariantsMutation,
                  {
                    productId: shopifyProductId,
                    variants: [initialVariantInput]
                  }
                );

                const initialPayload =
                  initialUpdate.productVariantsBulkUpdate;

                checkUserErrors(
                  initialPayload,
                  "Initial variant configuration"
                );

                createdVariants.push({
                  handle,
                  sku: firstRow.sku || null
                });

                // Create the remaining variants without deleting the initial one.
                const remainingRows = rows.slice(1);

                if (remainingRows.length) {
                  const variantInputs = remainingRows.map(row => ({
                    price: String(row.price),
                    inventoryPolicy: "CONTINUE",
                    optionValues: normalizeOptions(
                      row.optionValues
                    ).map(option => ({
                      optionName: option.name,
                      name: option.value
                    })),
                    inventoryItem: {
                      tracked: false,
                      ...(hasValue(row.sku)
                        ? { sku: String(row.sku).trim() }
                        : {})
                    },
                    ...(hasValue(row.barcode)
                      ? { barcode: String(row.barcode).trim() }
                      : {}),
                    ...(hasValue(row.compareAtPrice)
                      ? { compareAtPrice: String(row.compareAtPrice) }
                      : {})
                  }));

                  const bulkCreateData = await shopifyGraphQL(
                    createVariantsMutation,
                    {
                      productId: shopifyProductId,
                      variants: variantInputs,
                      strategy: "PRESERVE_STANDALONE_VARIANT"
                    }
                  );

                  const bulkCreatePayload =
                    bulkCreateData.productVariantsBulkCreate;

                  checkUserErrors(
                    bulkCreatePayload,
                    "Additional variant creation"
                  );

                  for (const row of remainingRows) {
                    createdVariants.push({
                      handle,
                      sku: row.sku || null
                    });
                  }
                }

                // Publish or unpublish according to the imported status.
                await setProductPublication(
                  shopifyProductId,
                  status
                );

                continue;
              }

              // Update existing product details.
              const productUpdateInput = {
                id: shopifyProductId,
                vendor: brand.name
              };

              if (hasValue(product.title)) {
                productUpdateInput.title = product.title;
              }

              if (hasValue(product.description)) {
                productUpdateInput.descriptionHtml = product.description;
              }

              if (hasValue(product.productType)) {
                productUpdateInput.productType = product.productType;
              }

              if (getTags(product.tags).length) {
                productUpdateInput.tags = getTags(product.tags);
              }

              if (hasValue(product.status)) {
                const requestedStatus = String(product.status).toUpperCase();

                if (
                  !["ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"].includes(
                    requestedStatus
                  )
                ) {
                  throw new Error("Invalid product status");
                }

                productUpdateInput.status = requestedStatus;
              }

              const productUpdateData = await shopifyGraphQL(
                updateProductMutation,
                { product: productUpdateInput }
              );

              checkUserErrors(
                productUpdateData.productUpdate,
                "Product update"
              );

              updatedProducts.push({
                title: product.title || freshProduct.title,
                handle,
                shopifyProductId
              });

              // Match variants again using the freshly retrieved Shopify data.
              const variantsToUpdate = [];
              const variantsToCreate = [];

              for (const row of rows) {
                const sku = String(row.sku || "").trim();
                const key = optionKey(row.optionValues);

                const skuMatch = sku
                  ? freshProduct.variants.nodes.find(
                      variant =>
                        String(variant.sku || "").trim() === sku
                    )
                  : null;

                const optionMatch = freshProduct.variants.nodes.find(
                  variant =>
                    optionKey(variant.selectedOptions) === key
                );

                if (skuMatch && optionMatch && skuMatch.id !== optionMatch.id) {
                  throw new Error(
                    `SKU ${sku} and option combination identify different existing variants`
                  );
                }

                const existingVariant = skuMatch || (
                  !sku ? optionMatch : null
                );

                if (existingVariant) {
                  const input = {
                    id: existingVariant.id,
                    inventoryPolicy: "CONTINUE"
                  };

                  if (validatePrice(row.price)) {
                    input.price = String(row.price);
                  }

                  if (hasValue(row.barcode)) {
                    input.barcode = String(row.barcode).trim();
                  }

                  if (hasValue(row.compareAtPrice)) {
                    input.compareAtPrice = String(row.compareAtPrice);
                  }

                  variantsToUpdate.push(input);
                  updatedVariants.push({
                    handle,
                    sku: sku || null
                  });
                } else {
                  if (!validatePrice(row.price)) {
                    throw new Error(
                      "A valid price is required for every new variant"
                    );
                  }

                  if (!optionNames.length) {
                    throw new Error(
                      "A new variant needs product option values"
                    );
                  }

                  variantsToCreate.push({
                    price: String(row.price),
                    inventoryPolicy: "CONTINUE",
                    optionValues: normalizeOptions(
                      row.optionValues
                    ).map(option => ({
                      optionName: option.name,
                      name: option.value
                    })),
                    inventoryItem: {
                      tracked: false,
                      ...(sku ? { sku } : {})
                    },
                    ...(hasValue(row.barcode)
                      ? { barcode: String(row.barcode).trim() }
                      : {}),
                    ...(hasValue(row.compareAtPrice)
                      ? { compareAtPrice: String(row.compareAtPrice) }
                      : {})
                  });
                }
              }

              if (variantsToUpdate.length) {
                const updateData = await shopifyGraphQL(
                  updateVariantsMutation,
                  {
                    productId: shopifyProductId,
                    variants: variantsToUpdate
                  }
                );

                checkUserErrors(
                  updateData.productVariantsBulkUpdate,
                  "Existing variant update"
                );
              }

              if (variantsToCreate.length) {
                const createData = await shopifyGraphQL(
                  createVariantsMutation,
                  {
                    productId: shopifyProductId,
                    variants: variantsToCreate,
                    strategy: "DEFAULT"
                  }
                );

                checkUserErrors(
                  createData.productVariantsBulkCreate,
                  "New variant creation"
                );

                for (const variant of variantsToCreate) {
                  createdVariants.push({
                    handle,
                    sku: variant.inventoryItem?.sku || null
                  });
                }
              }

              // Publish or unpublish according to the imported status.
              const finalStatus = hasValue(product.status)
                ? String(product.status).toUpperCase()
                : freshProduct.status;

              await setProductPublication(
                shopifyProductId,
                finalStatus
              );
              
            } catch (error) {
              failedProducts.push({
                handle,
                error: error.message
              });
            }
          }

          // =========================================
          // AUTOMATIC SHOPIFY → SUPABASE SYNC
          // =========================================

          let syncResult = null;

          if (createdProducts.length > 0 || updatedProducts.length > 0) {
            const syncResponse = await syncShopifyProducts(true);
            syncResult = await syncResponse.json();

            if (!syncResponse.ok) {
              return Response.json(
                {
                  error: "Shopify import succeeded, but Supabase product synchronization failed",
                  details: syncResult,
                  importResults: {
                    createdProducts,
                    updatedProducts,
                    createdVariants,
                    updatedVariants,
                    skippedProducts,
                    failedProducts
                  }
                },
                { status: 502 }
              );
            }
          }

          // =========================================
          // FINAL IMPORT RESPONSE
          // =========================================

          return Response.json({
            success: failedProducts.length === 0,
            mode: "import",
            message: "Product import completed",
            brandName: brand.name,
            productsCreated: createdProducts.length,
            productsUpdated: updatedProducts.length,
            variantsCreated: createdVariants.length,
            variantsUpdated: updatedVariants.length,
            productsSkipped: skippedProducts.length,
            productsFailed: failedProducts.length,
            createdProducts,
            updatedProducts,
            createdVariants,
            updatedVariants,
            skippedProducts,
            failedProducts,
            syncResult
          });
        }

        // 12. Return validation results without changing Shopify
        return Response.json({
          success: true,
          mode: "validate",
          message: "Shopify validation completed. No products were changed.",
          brandId: brand.id,
          brandName: brand.name,
          productsChecked: validationResults.length,
          results: validationResults
        });

   } catch (error) {
        return Response.json(
          {
            error: "Product import failed",
            details: error.message
          },
          { status: 500 }
        );
      }
    }

    
  // =========================================
  // PLATFORM ADMIN AUTHENTICATION
  // =========================================

  if (url.pathname === "/api/admin/me") {
    if (request.method !== "GET") {
      return Response.json(
        { error: "Method not allowed" },
        { status: 405 }
      );
    }

    try {
      const authHeader = request.headers.get("Authorization");

      if (!authHeader?.startsWith("Bearer ")) {
        return Response.json(
          { error: "Authentication required" },
          { status: 401 }
        );
      }

      const accessToken = authHeader.slice(7);

      // Verify Supabase login session.
      const userResponse = await fetch(
        `${env.SUPABASE_URL}/auth/v1/user`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${accessToken}`
          }
        }
      );

      if (!userResponse.ok) {
        return Response.json(
          { error: "Invalid session" },
          { status: 401 }
        );
      }

      const user = await userResponse.json();

      // Check whether this user is a platform administrator.
      const adminResponse = await fetch(
        `${env.SUPABASE_URL}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      if (!adminResponse.ok) {
        return Response.json(
          { error: "Failed to verify administrator permissions" },
          { status: 502 }
        );
      }

      const adminRecords = await adminResponse.json();

      if (!Array.isArray(adminRecords) || adminRecords.length === 0) {
        return Response.json(
          { error: "Platform administrator access required" },
          { status: 403 }
        );
      }

      return Response.json({
        success: true,
        isAdmin: true,
        email: user.email
      });

    } catch (error) {
      return Response.json(
        {
          error: "Platform administrator verification failed",
          details: error.message
        },
        { status: 500 }
      );
    }
  }


  // =========================================
  // PLATFORM ADMIN VENDOR DIRECTORY
  // =========================================

  if (url.pathname === "/api/admin/vendors") {
    if (request.method !== "GET") {
      return Response.json(
        { error: "Method not allowed" },
        { status: 405 }
      );
    }

    try {
      const authHeader = request.headers.get("Authorization");

      if (!authHeader?.startsWith("Bearer ")) {
        return Response.json(
          { error: "Authentication required" },
          { status: 401 }
        );
      }

      const accessToken = authHeader.slice(7);

      // Verify the user's Supabase session.
      const userResponse = await fetch(
        `${env.SUPABASE_URL}/auth/v1/user`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${accessToken}`
          }
        }
      );

      if (!userResponse.ok) {
        return Response.json(
          { error: "Invalid session" },
          { status: 401 }
        );
      }

      const user = await userResponse.json();

      // Verify platform administrator permissions.
      const adminResponse = await fetch(
        `${env.SUPABASE_URL}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      if (!adminResponse.ok) {
        return Response.json(
          { error: "Failed to verify administrator permissions" },
          { status: 502 }
        );
      }

      const adminRecords = await adminResponse.json();

      if (!Array.isArray(adminRecords) || adminRecords.length === 0) {
        return Response.json(
          { error: "Platform administrator access required" },
          { status: 403 }
        );
      }

      // Retrieve all vendor records.
      const vendorsResponse = await fetch(
        `${env.SUPABASE_URL}/rest/v1/brands?select=id,name,slug,contact_email,is_active,created_at,introduced_by,subdomain&order=name.asc`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      if (!vendorsResponse.ok) {
        return Response.json(
          { error: "Failed to retrieve vendors" },
          { status: 502 }
        );
      }

      const vendors = await vendorsResponse.json();
      
      // Retrieve vendor login memberships.
      const membershipsResponse = await fetch(
        `${env.SUPABASE_URL}/rest/v1/brand_memberships?select=brand_id,user_id`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      if (!membershipsResponse.ok) {
        return Response.json(
          { error: "Failed to retrieve vendor login memberships" },
          { status: 502 }
        );
      }

      const memberships = await membershipsResponse.json();

      // Retrieve Supabase Auth users so we can match membership IDs to emails.
      const authUsersResponse = await fetch(
        `${env.SUPABASE_URL}/auth/v1/admin/users?page=1&per_page=1000`,
        {
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      if (!authUsersResponse.ok) {
        return Response.json(
          { error: "Failed to retrieve vendor login accounts" },
          { status: 502 }
        );
      }

      const authUsersData = await authUsersResponse.json();
      const authUsers = authUsersData.users || [];

      // Attach login-account information to each vendor.
      const vendorsWithAccounts = vendors.map(vendor => {
        const vendorMemberships = memberships.filter(
          membership => membership.brand_id === vendor.id
        );

        const vendorUsers = vendorMemberships
          .map(membership =>
            authUsers.find(user => user.id === membership.user_id)
          )
          .filter(Boolean);

        let loginAccountStatus = 'not_created';

        if (vendorMemberships.length > 0 && vendorUsers.length === 0) {
          loginAccountStatus = 'needs_attention';
        } else if (vendorUsers.length > 1) {
          loginAccountStatus = 'multiple';
        } else if (vendorUsers.length === 1) {
          loginAccountStatus = 'created';
        }

        return {
          ...vendor,
          login_account_status: loginAccountStatus,
          login_account_count: vendorUsers.length,
          login_membership_exists: vendorMemberships.length > 0,
          login_email: vendorUsers[0]?.email || null
        };
      });

      return Response.json({
        success: true,
        vendors: vendorsWithAccounts
      });

    } catch (error) {
      return Response.json(
        {
          error: "Vendor directory request failed",
          details: error.message
        },
        { status: 500 }
      );
    }
  }
      
// =========================================
// PLATFORM ADMIN SAVE VENDOR
// =========================================

if (url.pathname === "/api/admin/vendors-save") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Verify the user's Supabase session.
    const userResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!userResponse.ok) {
      return Response.json(
        { error: "Invalid session" },
        { status: 401 }
      );
    }

    const user = await userResponse.json();

    // Verify platform administrator permissions.
    const adminResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!adminResponse.ok) {
      return Response.json(
        { error: "Failed to verify administrator permissions" },
        { status: 502 }
      );
    }

    const adminRecords = await adminResponse.json();

    if (!Array.isArray(adminRecords) || adminRecords.length === 0) {
      return Response.json(
        { error: "Platform administrator access required" },
        { status: 403 }
      );
    }

    const body = await request.json();

    const vendorId = body.id || null;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    const introducedBy = typeof body.introduced_by === "string"
      ? body.introduced_by.trim()
      : "";
    const contactEmail = typeof body.contact_email === "string"
  ? body.contact_email.trim().toLowerCase()
  : "";
    const subdomain = typeof body.subdomain === "string"
      ? body.subdomain.trim().toLowerCase()
      : "";
    const isActive = body.is_active;

    if (!name || !slug) {
      return Response.json(
        { error: "Vendor name and slug are required" },
        { status: 400 }
      );
    }

    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
      return Response.json(
        { error: "Slug must contain lowercase letters, numbers, and hyphens only" },
        { status: 400 }
      );
    }

    if (
      subdomain &&
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(subdomain)
    ) {
      return Response.json(
        { error: "Subdomain must contain lowercase letters, numbers, and hyphens only" },
        { status: 400 }
      );
    }

    if (typeof isActive !== "boolean") {
      return Response.json(
        { error: "Storefront status must be ON or OFF" },
        { status: 400 }
      );
    }

    const vendorData = {
      name,
      slug,
      contact_email: contactEmail || null,
      introduced_by: introducedBy || null,
      subdomain: subdomain || null,
      is_active: isActive
    };

    let saveUrl;
    let saveMethod;

    if (vendorId) {
      saveUrl =
        `${env.SUPABASE_URL}/rest/v1/brands?id=eq.${encodeURIComponent(vendorId)}`;
      saveMethod = "PATCH";
    } else {
      saveUrl = `${env.SUPABASE_URL}/rest/v1/brands`;
      saveMethod = "POST";
    }

    const saveResponse = await fetch(saveUrl, {
      method: saveMethod,
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=representation"
      },
      body: JSON.stringify(vendorData)
    });

    const savedVendors = await saveResponse.json();

    if (!saveResponse.ok) {
      return Response.json(
        {
          error: "Failed to save vendor",
          details: savedVendors.message || savedVendors.details || "Database request failed"
        },
        { status: 400 }
      );
    }

    if (!Array.isArray(savedVendors) || savedVendors.length === 0) {
      return Response.json(
        { error: "No vendor record was returned after saving" },
        { status: 500 }
      );
    }

    return Response.json({
      success: true,
      vendor: savedVendors[0]
    });

  } catch (error) {
    return Response.json(
      {
        error: "Vendor save request failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}

  

// =========================================
// PLATFORM ADMIN CREATE VENDOR LOGIN
// =========================================

if (url.pathname === "/api/admin/vendors-create-login") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Verify the administrator's Supabase session.
    const userResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!userResponse.ok) {
      return Response.json(
        { error: "Invalid session" },
        { status: 401 }
      );
    }

    const user = await userResponse.json();

    // Verify platform administrator permissions.
    const adminResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!adminResponse.ok) {
      return Response.json(
        { error: "Failed to verify administrator permissions" },
        { status: 502 }
      );
    }

    const adminRecords = await adminResponse.json();

    if (!Array.isArray(adminRecords) || adminRecords.length === 0) {
      return Response.json(
        { error: "Platform administrator access required" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const vendorId = body.vendorId;

    if (
      typeof vendorId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vendorId)
    ) {
      return Response.json(
        { error: "A valid vendor ID is required" },
        { status: 400 }
      );
    }

    // Retrieve vendor information.
    const vendorResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/brands?select=id,name,contact_email&id=eq.${encodeURIComponent(vendorId)}&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!vendorResponse.ok) {
      return Response.json(
        { error: "Failed to retrieve vendor" },
        { status: 502 }
      );
    }

    const vendorRecords = await vendorResponse.json();

    if (!Array.isArray(vendorRecords) || vendorRecords.length === 0) {
      return Response.json(
        { error: "Vendor not found" },
        { status: 404 }
      );
    }

    const vendor = vendorRecords[0];
    const email = vendor.contact_email?.trim().toLowerCase();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return Response.json(
        { error: "Please add a valid contact email to this vendor first" },
        { status: 400 }
      );
    }

    // Generate a cryptographically random temporary password.
    const passwordChars =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";

    const randomBytes = crypto.getRandomValues(new Uint8Array(24));

    const temporaryPassword = Array.from(
      randomBytes,
      byte => passwordChars[byte % passwordChars.length]
    ).join("");

    // Create the Supabase account.
    const createUserResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/admin/users`,
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email,
          password: temporaryPassword,
          email_confirm: true,
          user_metadata: {
            brand_id: vendor.id,
            brand_name: vendor.name,
            role: "vendor"
          },
          app_metadata: {
            must_change_password: true
          }
        })
      }
    );

    const createdUser = await createUserResponse.json();

    if (!createUserResponse.ok || !createdUser.id) {
      const createError =
        createdUser.msg ||
        createdUser.message ||
        createdUser.error_description ||
        "Could not create vendor account";

      return Response.json(
        {
          error: createError
        },
        { status: 400 }
      );
    }

    // Assign the new account to the vendor.
    const membershipResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/brand_memberships`,
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          user_id: createdUser.id,
          brand_id: vendor.id,
          role: "vendor"
        })
      }
    );

    if (!membershipResponse.ok) {
      const membershipError = await membershipResponse.json();

      // Remove the newly created account if membership assignment fails.
      await fetch(
        `${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(createdUser.id)}`,
        {
          method: "DELETE",
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      return Response.json(
        {
          error: "Vendor account was created but membership assignment failed. The new account was rolled back.",
          details:
            membershipError.message ||
            membershipError.details ||
            "Membership creation failed"
        },
        { status: 502 }
      );
    }

    // Create the vendor's profile.
    const profileResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/profiles`,
      {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json",
          Prefer: "return=representation"
        },
        body: JSON.stringify({
          id: createdUser.id,
          platform_role: "vendor"
        })
      }
    );

    if (!profileResponse.ok) {
      const profileError = await profileResponse.json();

      // Remove the membership and authentication account if profile creation fails.
      await fetch(
        `${env.SUPABASE_URL}/rest/v1/brand_memberships?user_id=eq.${encodeURIComponent(createdUser.id)}`,
        {
          method: "DELETE",
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      await fetch(
        `${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(createdUser.id)}`,
        {
          method: "DELETE",
          headers: {
            apikey: env.SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
          }
        }
      );

      return Response.json(
        {
          error: "Vendor profile creation failed. The new account and membership were rolled back.",
          details:
            profileError.message ||
            profileError.details ||
            "Profile creation failed"
        },
        { status: 502 }
      );
    }

    
    return Response.json({
      success: true,
      message: "Vendor login created successfully.",
      vendor: vendor.name,
      email,
      loginUrl: "https://multi-brand-platform.rei-12e.workers.dev/",
      temporaryPassword
    });

  } catch (error) {
    return Response.json(
      {
        error: "Vendor account creation failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}

// =========================================
// PLATFORM ADMIN RESET VENDOR PASSWORD
// =========================================

if (url.pathname === "/api/admin/vendors-reset-password") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Verify administrator session.
    const userResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!userResponse.ok) {
      return Response.json(
        { error: "Invalid session" },
        { status: 401 }
      );
    }

    const user = await userResponse.json();

    // Verify platform administrator permissions.
    const adminResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!adminResponse.ok) {
      return Response.json(
        { error: "Failed to verify administrator permissions" },
        { status: 502 }
      );
    }

    const adminRecords = await adminResponse.json();

    if (!Array.isArray(adminRecords) || adminRecords.length === 0) {
      return Response.json(
        { error: "Platform administrator access required" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const vendorId = body.vendorId;

    if (
      typeof vendorId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vendorId)
    ) {
      return Response.json(
        { error: "A valid vendor ID is required" },
        { status: 400 }
      );
    }

    // Find the vendor membership and existing account.
    const membershipResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/brand_memberships?select=user_id,brand_id&brand_id=eq.${encodeURIComponent(vendorId)}&limit=2`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    if (!membershipResponse.ok) {
      return Response.json(
        { error: "Failed to retrieve vendor membership" },
        { status: 502 }
      );
    }

    const memberships = await membershipResponse.json();

    if (!Array.isArray(memberships) || memberships.length !== 1) {
      return Response.json(
        {
          error: memberships.length === 0
            ? "No login account is assigned to this vendor"
            : "Multiple accounts are assigned to this vendor. Password reset stopped for safety."
        },
        { status: 409 }
      );
    }

    const vendorUserId = memberships[0].user_id;

    // Generate a new secure temporary password.
    const passwordChars =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%";

    const randomBytes = crypto.getRandomValues(new Uint8Array(24));

    const temporaryPassword = Array.from(
      randomBytes,
      byte => passwordChars[byte % passwordChars.length]
    ).join("");

    // Update the existing account and require a password change.
    const updateResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(vendorUserId)}`,
      {
        method: "PUT",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          password: temporaryPassword,
          app_metadata: {
            must_change_password: true
          }
        })
      }
    );

    const updatedUser = await updateResponse.json();

    if (!updateResponse.ok) {
      return Response.json(
        {
          error: "Could not reset vendor password",
          details: updatedUser.message || updatedUser.msg || "Password update failed"
        },
        { status: 502 }
      );
    }

    return Response.json({
      success: true,
      message: "Temporary password reset successfully.",
      email: updatedUser.email,
      loginUrl: "https://multi-brand-platform.rei-12e.workers.dev/",
      temporaryPassword
    });

  } catch (error) {
    return Response.json(
      {
        error: "Vendor password reset failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}


// =========================================
// VENDOR COMPLETE INITIAL PASSWORD SETUP
// =========================================

if (url.pathname === "/api/account/complete-password-setup") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    // Verify the currently signed-in user.
    const userResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!userResponse.ok) {
      return Response.json(
        { error: "Invalid session" },
        { status: 401 }
      );
    }

    const user = await userResponse.json();

    // Only accounts requiring initial password setup may use this endpoint.
    if (user.app_metadata?.must_change_password !== true) {
      return Response.json(
        { error: "No password change is currently required" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const newPassword = body.newPassword;

    if (
      typeof newPassword !== "string" ||
      newPassword.length < 12 ||
      newPassword.length > 128
    ) {
      return Response.json(
        { error: "Password must be between 12 and 128 characters" },
        { status: 400 }
      );
    }

    // Update the password and clear the mandatory-change flag.
    const updateResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/admin/users/${encodeURIComponent(user.id)}`,
      {
        method: "PUT",
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          password: newPassword,
          app_metadata: {
            ...(user.app_metadata || {}),
            must_change_password: false
          }
        })
      }
    );

    const updatedUser = await updateResponse.json();

    if (!updateResponse.ok) {
      return Response.json(
        {
          error: "Could not update password",
          details:
            updatedUser.message ||
            updatedUser.msg ||
            "Password update failed"
        },
        { status: 502 }
      );
    }

    return Response.json({
      success: true,
      message: "Password updated successfully."
    });

  } catch (error) {
    return Response.json(
      {
        error: "Password setup failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}

    
// =========================================
// VENDOR PRODUCT DETAIL UPDATE
// =========================================

if (url.pathname === "/api/products-update") {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405 }
    );
  }

  try {
    const authHeader = request.headers.get("Authorization");

    if (!authHeader?.startsWith("Bearer ")) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const accessToken = authHeader.slice(7);

    const userResponse = await fetch(
      `${env.SUPABASE_URL}/auth/v1/user`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${accessToken}`
        }
      }
    );

    if (!userResponse.ok) {
      return Response.json(
        { error: "Invalid session" },
        { status: 401 }
      );
    }

    const user = await userResponse.json();
    const body = await request.json();

    const { brandId, productId, product, variants } = body;

    if (
      !brandId ||
      !productId ||
      !product ||
      !Array.isArray(variants)
    ) {
      return Response.json(
        { error: "Brand, product and variant details are required" },
        { status: 400 }
      );
    }

    if (variants.length > 250) {
      return Response.json(
        { error: "Products with more than 250 variants are not supported" },
        { status: 400 }
      );
    }

    // Verify vendor membership.
    const membershipResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/brand_memberships?user_id=eq.${encodeURIComponent(user.id)}&brand_id=eq.${encodeURIComponent(brandId)}&select=id`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    const memberships = await membershipResponse.json();

    if (!membershipResponse.ok || !memberships.length) {
      return Response.json(
        { error: "You do not have access to this brand" },
        { status: 403 }
      );
    }

    // Retrieve the brand.
    const brandResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/brands?id=eq.${encodeURIComponent(brandId)}&select=id,name`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    const brands = await brandResponse.json();
    const brand = brands[0];

    if (!brandResponse.ok || !brand) {
      return Response.json(
        { error: "Brand could not be found" },
        { status: 404 }
      );
    }

    // Retrieve the product from this vendor's catalogue.
    const productResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/products?id=eq.${encodeURIComponent(productId)}&brand_id=eq.${encodeURIComponent(brandId)}&select=id,shopify_product_id,vendor`,
      {
        headers: {
          apikey: env.SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
        }
      }
    );

    const dbProducts = await productResponse.json();
    const dbProduct = dbProducts[0];

    if (!productResponse.ok || !dbProduct?.shopify_product_id) {
      return Response.json(
        { error: "Product could not be found for this brand" },
        { status: 404 }
      );
    }

    // Shopify authentication.
    const tokenResponse = await fetch(
      `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          grant_type: "client_credentials",
          client_id: env.SHOPIFY_CLIENT_ID,
          client_secret: env.SHOPIFY_CLIENT_SECRET
        })
      }
    );

    const tokenData = await tokenResponse.json();

    if (!tokenResponse.ok || !tokenData.access_token) {
      throw new Error("Shopify authentication failed");
    }

    const shopifyToken = tokenData.access_token;

    // Check required Shopify permissions.
    const shopResponse = await fetch(
      `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_scopes.json`,
      {
        headers: {
          "X-Shopify-Access-Token": shopifyToken
        }
      }
    );

    const shopData = await shopResponse.json();
    const scopes = (shopData.access_scopes || []).map(
      scope => scope.handle
    );

    if (!scopes.includes("write_products")) {
  throw new Error("Shopify write_products permission is required");
}

if (!scopes.includes("write_publications")) {
  throw new Error("Shopify write_publications permission is required for automatic publishing");
}

    const shopifyGraphQL = async (query, variables = {}) => {
      const response = await fetch(
        `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Shopify-Access-Token": shopifyToken
          },
          body: JSON.stringify({ query, variables })
        }
      );

      const result = await response.json();

      if (!response.ok || result.errors?.length) {
        throw new Error(
          result.errors?.map(error => error.message).join("; ") ||
          "Shopify GraphQL request failed"
        );
      }

      return result.data;
    };

    const checkUserErrors = (payload, label) => {
      if (payload?.userErrors?.length) {
        throw new Error(
          `${label}: ${payload.userErrors.map(error => error.message).join("; ")}`
        );
      }
    };

    // Re-fetch the Shopify product and verify ownership.
    const productQuery = `
      query ProductForDetailUpdate($id: ID!) {
        product(id: $id) {
          id
          title
          vendor
          variants(first: 250) {
            nodes {
              id
              sku
              barcode
              price
              compareAtPrice
            }
            pageInfo {
              hasNextPage
            }
          }
        }
      }
    `;

    const shopifyProductId = dbProduct.shopify_product_id.startsWith("gid://")
      ? dbProduct.shopify_product_id
      : `gid://shopify/Product/${dbProduct.shopify_product_id}`;

    const productData = await shopifyGraphQL(
      productQuery,
      { id: shopifyProductId }
    );

    const existingProduct = productData.product;

    if (!existingProduct) {
      return Response.json(
        { error: "Shopify product could not be found" },
        { status: 404 }
      );
    }

    if (existingProduct.vendor !== brand.name) {
      return Response.json(
        { error: "Product vendor does not match this brand" },
        { status: 403 }
      );
    }

    if (existingProduct.variants.pageInfo.hasNextPage) {
      throw new Error(
        "This product has more than 250 variants and cannot be edited here"
      );
    }

    const allowedStatuses = [
      "ACTIVE",
      "DRAFT",
      "ARCHIVED",
      "UNLISTED"
    ];

    const status = String(product.status || "").toUpperCase();

    if (!allowedStatuses.includes(status)) {
      throw new Error("Invalid product status");
    }

    if (!String(product.title || "").trim()) {
      throw new Error("Product title is required");
    }

    if (
      !Array.isArray(product.tags) ||
      product.tags.some(tag => typeof tag !== "string")
    ) {
      throw new Error("Product tags must be an array of text values");
    }


    // Prepare and validate all variant updates before saving anything.
    const existingVariantIds = new Set(
      existingProduct.variants.nodes.map(variant => variant.id)
    );

    const updatedVariantIds = new Set();

    const variantInputs = variants.map(variant => {
      const shopifyVariantId = variant.shopify_variant_id;

      if (
        !shopifyVariantId ||
        !existingVariantIds.has(shopifyVariantId)
      ) {
        throw new Error(
          "A submitted Shopify variant does not belong to this product"
        );
      }

      if (updatedVariantIds.has(shopifyVariantId)) {
        throw new Error("Duplicate variant submitted");
      }

      updatedVariantIds.add(shopifyVariantId);

      const price = Number(variant.price);

      if (!Number.isFinite(price) || price < 0) {
        throw new Error("Every variant must have a valid price");
      }

      const compareAtPrice =
        variant.compareAtPrice === "" ||
        variant.compareAtPrice == null
          ? null
          : String(variant.compareAtPrice);

      if (
        compareAtPrice !== null &&
        (!Number.isFinite(Number(compareAtPrice)) ||
          Number(compareAtPrice) < 0)
      ) {
        throw new Error("Compare-at price must be a valid non-negative number");
      }

            return {
        id: shopifyVariantId,
        price: String(price),
        inventoryPolicy: "CONTINUE",
        compareAtPrice,
        inventoryItem: {
          sku: String(variant.sku ?? "").trim()
        }
      };
    });

    // Update product details.
    const productMutation = `
      mutation UpdateVendorProduct($product: ProductUpdateInput!) {
        productUpdate(product: $product) {
          product {
            id
            title
          }
          userErrors {
            field
            message
          }
        }
      }
    `;

    const productUpdateData = await shopifyGraphQL(
      productMutation,
      {
        product: {
          id: shopifyProductId,
          vendor: brand.name,
          title: String(product.title).trim(),
          descriptionHtml: String(product.description ?? ""),
          productType: String(product.productType ?? ""),
          tags: [...new Set(product.tags.map(tag => tag.trim()).filter(Boolean))],
          status
        }
      }
    );

    checkUserErrors(
      productUpdateData.productUpdate,
      "Product update"
    );

    // Update existing variants only. No variants are created or deleted.
    if (variantInputs.length) {
      const variantMutation = `
        mutation UpdateVendorVariants(
          $productId: ID!,
          $variants: [ProductVariantsBulkInput!]!
        ) {
          productVariantsBulkUpdate(
            productId: $productId,
            variants: $variants
          ) {
            product {
              id
            }
            userErrors {
              field
              message
            }
          }
        }
      `;

      const variantData = await shopifyGraphQL(
        variantMutation,
        {
          productId: shopifyProductId,
          variants: variantInputs
        }
      );

      checkUserErrors(
        variantData.productVariantsBulkUpdate,
        "Variant update"
      );
    }

    // Automatically publish or unpublish based on product status.
    const publicationQuery = `
      query GetOnlineStorePublication {
        publications(first: 50) {
          nodes {
            id
            name
          }
        }
      }
    `;

    const publicationData = await shopifyGraphQL(
      publicationQuery,
      {}
    );

    const onlineStore = publicationData.publications.nodes.find(
      publication =>
        publication.name.trim().toLowerCase() === "online store"
    );

    if (!onlineStore) {
      throw new Error("Shopify Online Store publication was not found");
    }

    const publicationStatusQuery = `
      query GetProductPublicationStatus(
        $id: ID!,
        $publicationId: ID!
      ) {
        product(id: $id) {
          publishedOnPublication(
            publicationId: $publicationId
          )
        }
      }
    `;

    const currentPublicationData = await shopifyGraphQL(
      publicationStatusQuery,
      {
        id: shopifyProductId,
        publicationId: onlineStore.id
      }
    );

    const isCurrentlyPublished =
      currentPublicationData.product?.publishedOnPublication;

    if (typeof isCurrentlyPublished !== "boolean") {
      throw new Error("Could not determine current publication status");
    }

    if (status === "ACTIVE" && !isCurrentlyPublished) {
      const publishMutation = `
        mutation PublishProduct(
          $id: ID!,
          $input: [PublicationInput!]!
        ) {
          publishablePublish(id: $id, input: $input) {
            userErrors {
              field
              message
            }
          }
        }
      `;

      const publishData = await shopifyGraphQL(
        publishMutation,
        {
          id: shopifyProductId,
          input: [{ publicationId: onlineStore.id }]
        }
      );

      checkUserErrors(
        publishData.publishablePublish,
        "Product publication"
      );
    }

    if (status === "DRAFT" && isCurrentlyPublished) {
      const unpublishMutation = `
        mutation UnpublishProduct(
          $id: ID!,
          $input: [PublicationInput!]!
        ) {
          publishableUnpublish(id: $id, input: $input) {
            userErrors {
              field
              message
            }
          }
        }
      `;

      const unpublishData = await shopifyGraphQL(
        unpublishMutation,
        {
          id: shopifyProductId,
          input: [{ publicationId: onlineStore.id }]
        }
      );

      if (unpublishData.publishableUnpublish?.userErrors?.length) {
        throw new Error(
          unpublishData.publishableUnpublish.userErrors
            .map(error => error.message)
            .join("; ")
        );
      }
    }
    

    // Synchronise Shopify changes back to Supabase.
    const syncResponse = await syncShopifyProducts(true);
    const syncResult = await syncResponse.json();

    if (!syncResponse.ok) {
      return Response.json(
        {
          error: "Shopify was updated, but Supabase synchronization failed",
          details: syncResult
        },
        { status: 502 }
      );
    }

    return Response.json({
      success: true,
      message: "Product details updated successfully",
      sync: syncResult
    });

  } catch (error) {
    return Response.json(
      {
        error: "Product update failed",
        details: error.message
      },
      { status: 500 }
    );
  }
}

    
    // =========================================
    // VENDOR PRODUCT IMAGE MANAGEMENT
    // =========================================

    if (url.pathname === "/api/products-images") {
      if (request.method !== "POST") {
        return Response.json(
          { error: "Method not allowed" },
          { status: 405 }
        );
      }

      try {
        // 1. Authenticate the Supabase user
        const authorization = request.headers.get("Authorization");

        if (!authorization?.startsWith("Bearer ")) {
          return Response.json(
            { error: "Missing authentication token" },
            { status: 401 }
          );
        }

        const userToken = authorization.slice(7);

        const authResponse = await fetch(
          `${env.SUPABASE_URL}/auth/v1/user`,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${userToken}`
            }
          }
        );

        if (!authResponse.ok) {
          return Response.json(
            { error: "Invalid or expired session" },
            { status: 401 }
          );
        }

        const user = await authResponse.json();

        if (!user?.id) {
          return Response.json(
            { error: "Unable to identify user" },
            { status: 401 }
          );
        }

        // 2. Read the request
        const isMultipart = (
          request.headers.get("Content-Type") || ""
        ).includes("multipart/form-data");

        let body;
        let uploadedFile = null;

        if (isMultipart) {
          const formData = await request.formData();

          body = {
            brandId: formData.get("brandId"),
            productId: formData.get("productId"),
            action: formData.get("action"),
            imageUrl: formData.get("imageUrl"),
            mediaId: formData.get("mediaId"),
            mediaOrder: formData.get("mediaOrder")
              ? JSON.parse(formData.get("mediaOrder"))
              : null
          };

          uploadedFile = formData.get("file");
        } else {
          body = await request.json();
        }

        const {
          brandId,
          productId,
          action
        } = body;

        if (!brandId || !productId || !action) {
          return Response.json(
            { error: "Brand ID, product ID and action are required" },
            { status: 400 }
          );
        }

        if (!["add", "remove", "reorder"].includes(action)) {
          return Response.json(
            { error: "Unsupported image action" },
            { status: 400 }
          );
        }

        // 3. Verify brand membership
        const membershipUrl = new URL(
          `${env.SUPABASE_URL}/rest/v1/brand_memberships`
        );

        membershipUrl.searchParams.set("select", "brand_id,role");
        membershipUrl.searchParams.set("user_id", `eq.${user.id}`);
        membershipUrl.searchParams.set("brand_id", `eq.${brandId}`);

        const membershipResponse = await fetch(
          membershipUrl,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!membershipResponse.ok) {
          throw new Error("Could not verify brand membership");
        }

        const memberships = await membershipResponse.json();

        if (!memberships.length) {
          return Response.json(
            { error: "You do not have access to this brand" },
            { status: 403 }
          );
        }

        // 4. Retrieve the verified product
        const productUrl = new URL(
          `${env.SUPABASE_URL}/rest/v1/products`
        );

        productUrl.searchParams.set(
          "select",
          "id,brand_id,shopify_product_id,title"
        );
        productUrl.searchParams.set("id", `eq.${productId}`);
        productUrl.searchParams.set("brand_id", `eq.${brandId}`);

        const productResponse = await fetch(
          productUrl,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!productResponse.ok) {
          throw new Error("Could not retrieve product");
        }

        const productRows = await productResponse.json();
        const productRecord = productRows[0];

        if (!productRecord || !productRecord.shopify_product_id) {
          return Response.json(
            { error: "Shopify product not found for this brand" },
            { status: 404 }
          );
        }

        // 5. Retrieve the verified brand
        const brandUrl = new URL(
          `${env.SUPABASE_URL}/rest/v1/brands`
        );

        brandUrl.searchParams.set("select", "id,name");
        brandUrl.searchParams.set("id", `eq.${brandId}`);

        const brandResponse = await fetch(
          brandUrl,
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`
            }
          }
        );

        if (!brandResponse.ok) {
          throw new Error("Could not retrieve brand");
        }

        const brands = await brandResponse.json();
        const brand = brands[0];

        if (!brand) {
          return Response.json(
            { error: "Brand not found" },
            { status: 404 }
          );
        }

        // 6. Authenticate with Shopify
        const tokenResponse = await fetch(
          `https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              grant_type: "client_credentials",
              client_id: env.SHOPIFY_CLIENT_ID,
              client_secret: env.SHOPIFY_CLIENT_SECRET
            })
          }
        );

        if (!tokenResponse.ok) {
          throw new Error("Could not authenticate with Shopify");
        }

        const tokenData = await tokenResponse.json();
        const shopifyToken = tokenData.access_token;

        if (!shopifyToken) {
          throw new Error("Shopify did not return an access token");
        }

        // 7. Verify required Shopify permissions
        const grantedScopes = String(tokenData.scope || "")
          .split(",")
          .map(scope => scope.trim())
          .filter(Boolean);

        if (
          !grantedScopes.includes("write_products") ||
          !grantedScopes.includes("write_files")
        ) {
          return Response.json(
            {
              error: "Required Shopify image permissions are missing",
              grantedScopes
            },
            { status: 403 }
          );
        }

        // 8. Shopify GraphQL helper
        const shopifyGraphQL = async (query, variables = {}) => {
          const response = await fetch(
            `https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/2026-10/graphql.json`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Shopify-Access-Token": shopifyToken
              },
              body: JSON.stringify({ query, variables })
            }
          );

          const result = await response.json();

          if (!response.ok || result.errors?.length) {
            throw new Error(
              result.errors?.map(item => item.message).join("; ") ||
              "Shopify request failed"
            );
          }

          return result.data;
        };

        // 9. Verify Shopify product ownership and retrieve its media
        const productMediaQuery = `
          query GetProductMedia($id: ID!) {
            product(id: $id) {
              id
              title
              vendor
              media(first: 250) {
                nodes {
                  id
                  mediaContentType
                  ... on MediaImage {
                    image {
                      url
                      altText
                    }
                  }
                }
              }
            }
          }
        `;

        const mediaData = await shopifyGraphQL(
          productMediaQuery,
          { id: productRecord.shopify_product_id }
        );

        const shopifyProduct = mediaData.product;

        if (!shopifyProduct) {
          return Response.json(
            { error: "Shopify product could not be found" },
            { status: 404 }
          );
        }

        if (shopifyProduct.vendor !== brand.name) {
          return Response.json(
            { error: "This product does not belong to your brand" },
            { status: 403 }
          );
        }

        // 10. Add an image
        if (action === "add") {
          let imageUrl = null;
          let altText = "";

          if (uploadedFile) {
            // Local file upload
            const allowedTypes = [
              "image/jpeg",
              "image/png",
              "image/webp",
              "image/gif"
            ];

            if (!allowedTypes.includes(uploadedFile.type)) {
              return Response.json(
                { error: "Unsupported image format" },
                { status: 400 }
              );
            }

            if (uploadedFile.size > 10 * 1024 * 1024) {
              return Response.json(
                { error: "Image must be 10 MB or smaller" },
                { status: 400 }
              );
            }

            const extension = {
              "image/jpeg": "jpg",
              "image/png": "png",
              "image/webp": "webp",
              "image/gif": "gif"
            }[uploadedFile.type];

            const storagePath =
              `${brandId}/${productId}/${crypto.randomUUID()}.${extension}`;

            const storageResponse = await fetch(
              `${env.SUPABASE_URL}/storage/v1/object/product-images/${storagePath}`,
              {
                method: "POST",
                headers: {
                  apikey: env.SUPABASE_SERVICE_ROLE_KEY,
                  Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
                  "Content-Type": uploadedFile.type,
                  "x-upsert": "false"
                },
                body: await uploadedFile.arrayBuffer()
              }
            );

            if (!storageResponse.ok) {
              throw new Error(
                `Supabase image upload failed: ${await storageResponse.text()}`
              );
            }

            imageUrl =
              `${env.SUPABASE_URL}/storage/v1/object/public/product-images/${storagePath}`;

            altText = uploadedFile.name || productRecord.title;
          } else {
            // Image supplied by URL
            imageUrl = String(body.imageUrl || "").trim();

            if (!imageUrl) {
              return Response.json(
                { error: "An image URL or uploaded file is required" },
                { status: 400 }
              );
            }

            let parsedUrl;

            try {
              parsedUrl = new URL(imageUrl);
            } catch {
              return Response.json(
                { error: "Invalid image URL" },
                { status: 400 }
              );
            }

            if (parsedUrl.protocol !== "https:") {
              return Response.json(
                { error: "Image URLs must use HTTPS" },
                { status: 400 }
              );
            }

            altText = productRecord.title;
          }

          // Register the image in Shopify's file library
          const createFileMutation = `
            mutation CreateProductImage($files: [FileCreateInput!]!) {
              fileCreate(files: $files) {
                files {
                  id
                  fileStatus
                  alt
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const createData = await shopifyGraphQL(
            createFileMutation,
            {
              files: [{
                originalSource: imageUrl,
                contentType: "IMAGE",
                alt: altText
              }]
            }
          );

          const createPayload = createData.fileCreate;

          if (createPayload.userErrors?.length) {
            throw new Error(
              createPayload.userErrors.map(item => item.message).join("; ")
            );
          }

          const createdFile = createPayload.files?.[0];

          if (!createdFile?.id) {
            throw new Error("Shopify did not return the image file ID");
          }

          // Wait for Shopify to finish processing the image
          let fileStatus = createdFile.fileStatus;
          let attempts = 0;

          while (fileStatus !== "READY" && attempts < 15) {
            if (fileStatus === "FAILED") {
              throw new Error("Shopify image processing failed");
            }

            await new Promise(resolve => setTimeout(resolve, 1000));

            const statusData = await shopifyGraphQL(
              `
                query CheckImageStatus($id: ID!) {
                  node(id: $id) {
                    ... on File {
                      fileStatus
                    }
                  }
                }
              `,
              { id: createdFile.id }
            );

            fileStatus = statusData.node?.fileStatus;
            attempts++;
          }

          if (fileStatus !== "READY") {
            throw new Error(
              "Shopify image is still processing. Please try again shortly."
            );
          }

          // Attach the ready file to the verified product
          const attachMutation = `
            mutation AttachImage($files: [FileUpdateInput!]!) {
              fileUpdate(files: $files) {
                files {
                  id
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const attachData = await shopifyGraphQL(
            attachMutation,
            {
              files: [{
                id: createdFile.id,
                referencesToAdd: [shopifyProduct.id]
              }]
            }
          );

          const attachPayload = attachData.fileUpdate;

          if (attachPayload.userErrors?.length) {
            throw new Error(
              attachPayload.userErrors.map(item => item.message).join("; ")
            );
          }
        }

        // 11. Remove an image from this product only
        if (action === "remove") {
          const mediaId = String(body.mediaId || "");

          const matchingImage = shopifyProduct.media.nodes.find(
            item =>
              item.id === mediaId &&
              item.mediaContentType === "IMAGE"
          );

          if (!matchingImage) {
            return Response.json(
              { error: "Image not found on this product" },
              { status: 404 }
            );
          }

          const removeMutation = `
            mutation RemoveProductImage($files: [FileUpdateInput!]!) {
              fileUpdate(files: $files) {
                files {
                  id
                }
                userErrors {
                  field
                  message
                }
              }
            }
          `;

          const removeData = await shopifyGraphQL(
            removeMutation,
            {
              files: [{
                id: mediaId,
                referencesToRemove: [shopifyProduct.id]
              }]
            }
          );

          const removePayload = removeData.fileUpdate;

          if (removePayload.userErrors?.length) {
            throw new Error(
              removePayload.userErrors.map(item => item.message).join("; ")
            );
          }
        }

        // 12. Reorder product images
        if (action === "reorder") {
          const requestedOrder = body.mediaOrder;

          if (
            !Array.isArray(requestedOrder) ||
            requestedOrder.length === 0
          ) {
            return Response.json(
              { error: "A valid image order is required" },
              { status: 400 }
            );
          }

          const currentImages = shopifyProduct.media.nodes.filter(
            item => item.mediaContentType === "IMAGE"
          );

          const currentIds = currentImages.map(item => item.id);

          if (
            requestedOrder.length !== currentIds.length ||
            new Set(requestedOrder).size !== currentIds.length ||
            requestedOrder.some(id => !currentIds.includes(id))
          ) {
            return Response.json(
              { error: "The requested image order does not match this product's gallery" },
              { status: 400 }
            );
          }

          const moves = requestedOrder
            .map((id, index) => ({
              id,
              newPosition: String(index)
            }))
            .filter(move =>
              currentIds.indexOf(move.id) !== Number(move.newPosition)
            );

          if (moves.length) {
            const reorderMutation = `
              mutation ReorderProductImages(
                $id: ID!,
                $moves: [MoveInput!]!
              ) {
                productReorderMedia(id: $id, moves: $moves) {
                  job {
                    id
                  }
                  mediaUserErrors {
                    field
                    message
                  }
                }
              }
            `;

            const reorderData = await shopifyGraphQL(
              reorderMutation,
              {
                id: shopifyProduct.id,
                moves
              }
            );

            const reorderPayload = reorderData.productReorderMedia;

            if (reorderPayload.mediaUserErrors?.length) {
              throw new Error(
                reorderPayload.mediaUserErrors
                  .map(item => item.message)
                  .join("; ")
              );
            }


            // Wait for Shopify's asynchronous reorder job
            const jobId = reorderPayload.job?.id;

            if (!jobId) {
              throw new Error(
                "Shopify did not return a reorder job ID."
              );
            }

            let jobDone = false;
            let attempts = 0;
            const maxAttempts = 30;

            while (!jobDone && attempts < maxAttempts) {
              await new Promise(resolve =>
                setTimeout(resolve, 1000)
              );

              const jobData = await shopifyGraphQL(
                `
                  query CheckReorderJob($id: ID!) {
                    node(id: $id) {
                      ... on Job {
                        done
                      }
                    }
                  }
                `,
                { id: jobId }
              );

              jobDone = jobData.node?.done === true;
              attempts++;
            }

            if (!jobDone) {
              throw new Error(
                "Shopify is taking too long to reorder the images. Please wait a moment and refresh the product before trying again."
              );
            }

            // Verify Shopify has actually applied the requested order
            let orderVerified = false;

            for (let check = 0; check < 5; check++) {
              const verifyData = await shopifyGraphQL(
                `
                  query VerifyProductImageOrder($id: ID!) {
                    product(id: $id) {
                      media(first: 250) {
                        nodes {
                          id
                          mediaContentType
                        }
                      }
                    }
                  }
                `,
                { id: shopifyProduct.id }
              );

              const verifiedOrder =
                verifyData.product?.media?.nodes
                  ?.filter(item =>
                    item.mediaContentType === "IMAGE"
                  )
                  .map(item => item.id) || [];

              if (
                JSON.stringify(verifiedOrder) ===
                JSON.stringify(requestedOrder)
              ) {
                orderVerified = true;
                break;
              }

              await new Promise(resolve =>
                setTimeout(resolve, 1000)
              );
            }

            if (!orderVerified) {
              throw new Error(
                "Shopify finished processing, but the new image order could not be confirmed. Please refresh the product before trying again."
              );
            }
          }
        }
        // 13. Synchronize the updated Shopify gallery to Supabase
        const syncResponse = await syncShopifyProducts(true);
        const syncResult = await syncResponse.json();

        if (!syncResponse.ok) {
          return Response.json(
            {
              error: "Shopify image operation succeeded, but Supabase synchronization failed",
              details: syncResult
            },
            { status: 502 }
          );
        }

        return Response.json({
          success: true,
          action,
          message: "Product images updated successfully",
          syncResult
        });

      } catch (error) {
        return Response.json(
          {
            error: "Product image operation failed",
            details: error.message
          },
          { status: 500 }
        );
      }
    }

    
    // =========================================
    // UNKNOWN API ROUTES
    // =========================================

    if (url.pathname.startsWith("/api/")) {
      return Response.json(
        { error: "API endpoint not found" },
        { status: 404 }
      );
    }
    // =========================================
    // SERVE REACT APPLICATION
    // =========================================

    return env.ASSETS.fetch(request);
  }
};
