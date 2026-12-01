
import { useEffect, useState } from 'react';
import Papa from 'papaparse';

const CSV_HEADERS = [
  'Handle',
  'Title',
  'Description',
  'Product type',
  'Tags',
  'Status',
  'Vendor',
  'SKU',
  'Barcode',
  'Option 1 name',
  'Option 1 value',
  'Option 2 name',
  'Option 2 value',
  'Option 3 name',
  'Option 3 value',
  'Price',
  'Compare at price',
  'Image URL',
];

function downloadCsvTemplate() {
  const csv = Papa.unparse({
    fields: CSV_HEADERS,
    data: [],
  });

  const blob = new Blob([csv], {
    type: 'text/csv;charset=utf-8;',
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');

  link.href = url;
  link.download = 'product-import-template.csv';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}

function getCell(row, column) {
  const key = Object.keys(row).find(
    (header) => header.toLowerCase() === column.toLowerCase()
  );

  return key ? String(row[key] ?? '').trim() : '';
}

function isValidNumber(value) {
  return value !== '' && Number.isFinite(Number(value));
}

function buildImportPreview(
  parsedRows,
  products,
  getProductVariants
) {
  const productByHandle = new Map(
    products
      .filter((product) => product.handle)
      .map((product) => [
        product.handle.trim().toLowerCase(),
        product,
      ])
  );

  const groups = new Map();
  const allRows = [];

  parsedRows.forEach((rawRow, index) => {
    const row = {
      rowNumber: index + 2,
      handle: getCell(rawRow, 'Handle'),
      title: getCell(rawRow, 'Title'),
      description: getCell(rawRow, 'Description'),
      productType: getCell(rawRow, 'Product type'),
      tags: getCell(rawRow, 'Tags'),
      status: getCell(rawRow, 'Status').toLowerCase(),
      vendor: getCell(rawRow, 'Vendor'),
      sku: getCell(rawRow, 'SKU'),
      barcode: getCell(rawRow, 'Barcode'),
      option1Name: getCell(rawRow, 'Option 1 name'),
      option1Value: getCell(rawRow, 'Option 1 value'),
      option2Name: getCell(rawRow, 'Option 2 name'),
      option2Value: getCell(rawRow, 'Option 2 value'),
      option3Name: getCell(rawRow, 'Option 3 name'),
      option3Value: getCell(rawRow, 'Option 3 value'),
      price: getCell(rawRow, 'Price'),
      compareAtPrice: getCell(rawRow, 'Compare at price'),
      imageUrl: getCell(rawRow, 'Image URL'),
      errors: [],
    };

    // Ignore completely empty rows.
    if (!Object.values(rawRow).some(
      (value) => String(value ?? '').trim() !== ''
    )) {
      return;
    }

    if (!row.handle) {
      row.errors.push('Handle is required.');
    }

    if (row.status && !['active', 'draft', 'archived'].includes(row.status)) {
      row.errors.push('Status must be active, draft or archived.');
    }

    if (row.price && (!isValidNumber(row.price) || Number(row.price) < 0)) {
      row.errors.push('Price must be a valid non-negative number.');
    }

    if (
      row.compareAtPrice &&
      (!isValidNumber(row.compareAtPrice) || Number(row.compareAtPrice) < 0)
    ) {
      row.errors.push('Compare at price must be a valid non-negative number.');
    }



    if (row.handle) {
      const handleKey = row.handle.toLowerCase();

      if (!groups.has(handleKey)) {
        groups.set(handleKey, {
          handle: row.handle,
          rows: [],
          errors: [],
          existingProduct: productByHandle.get(handleKey) || null,
        });
      }

      groups.get(handleKey).rows.push(row);
    }

    allRows.push(row);
  });

  // Detect duplicate SKUs in the uploaded file.
  const skuRows = new Map();

  allRows.forEach((row) => {
    if (!row.sku) return;

    const skuKey = row.sku.toLowerCase();

    if (skuRows.has(skuKey)) {
      row.errors.push('Duplicate SKU in this CSV file.');

      skuRows.get(skuKey).errors.push(
        'Duplicate SKU in this CSV file.'
      );
    } else {
      skuRows.set(skuKey, row);
    }
  });

  const previewGroups = Array.from(groups.values()).map((group) => {
    const titles = [
      ...new Set(
        group.rows
          .map((row) => row.title)
          .filter(Boolean)
      ),
    ];

    if (titles.length > 1) {
      group.rows.forEach((row) => {
        row.errors.push(
          'Rows with the same handle must use the same product title.'
        );
      });
    }

    if (!group.existingProduct && !titles.length) {
      group.rows.forEach((row) => {
        row.errors.push('A title is required when creating a new product.');
      });
    }

    const existingVariants = group.existingProduct
      ? getProductVariants(group.existingProduct.id)
      : [];

    const variantRows = group.rows.map((row) => {
      const existingVariant = row.sku
        ? existingVariants.find(
            (variant) =>
              variant.sku &&
              variant.sku.trim().toLowerCase() === row.sku.toLowerCase()
          )
        : null;

      return {
        ...row,
        variantAction: existingVariant ? 'Update variant' : 'New variant',
        existingVariant,
      };
    });

    return {
      ...group,
      rows: variantRows,
      action: group.existingProduct ? 'Update product' : 'New product',
      title:
        titles[0] ||
        group.existingProduct?.title ||
        group.handle,
      errors: group.rows.flatMap((row) => row.errors),
    };
  });

  const rowCount = allRows.length;
  const errorRows = allRows.filter((row) => row.errors.length > 0);

  return {
    groups: previewGroups,
    rowCount,
    productCreateCount: previewGroups.filter(
      (group) => !group.existingProduct
    ).length,
    productUpdateCount: previewGroups.filter(
      (group) => group.existingProduct
    ).length,
    variantCreateCount: previewGroups.reduce(
      (total, group) =>
        total + group.rows.filter(
          (row) => !row.existingVariant
        ).length,
      0
    ),
    variantUpdateCount: previewGroups.reduce(
      (total, group) =>
        total + group.rows.filter(
          (row) => row.existingVariant
        ).length,
      0
    ),
    errorCount: errorRows.length,
    errorRows,
  };
}

export default function Products({
  session,
  currentBrandId,
  products,
  currentBrand,
  selectedProduct,
  setSelectedProduct,
  productsLoading,
  productsError,
  refreshProducts,
  searchTerm,
  setSearchTerm,
  statusFilter,
  setStatusFilter,
  filteredProducts,
  getProductVariants,
  getProductImage,
  getProductPrice,
  getProductInventory,
  formatPrice,
}) {
    // Online Store publication
  const [publicationStatus, setPublicationStatus] = useState(null);
  const [publicationLoading, setPublicationLoading] = useState(false);
  const [publicationActionLoading, setPublicationActionLoading] = useState(false);
  const [publicationError, setPublicationError] = useState('');

// =========================================
// PRODUCT IMAGE MANAGEMENT
// =========================================

const [imageUrlInput, setImageUrlInput] = useState('');
const [imageActionLoading, setImageActionLoading] = useState(false);
const [imageError, setImageError] = useState('');
const [imageSuccess, setImageSuccess] = useState('');
const [draggedImageId, setDraggedImageId] = useState(null);
  
  const [showImporter, setShowImporter] = useState(false);
const [importPreview, setImportPreview] = useState(null);
const [importFileName, setImportFileName] = useState('');
const [importError, setImportError] = useState('');
const [isParsing, setIsParsing] = useState(false);

// =========================================
// PRODUCT DETAIL EDITOR
// =========================================

const [isEditingProduct, setIsEditingProduct] = useState(false);
const [productEditForm, setProductEditForm] = useState(null);
const [productSaveLoading, setProductSaveLoading] = useState(false);
const [productSaveError, setProductSaveError] = useState('');
const [productSaveSuccess, setProductSaveSuccess] = useState('');
  
  // =========================================
// CREATE PRODUCT - FORM STATE
// =========================================

const [showCreateForm, setShowCreateForm] = useState(false);

const [createForm, setCreateForm] = useState({
  title: '',
  handle: '',
  description: '',
  productType: '',
  tags: '',
  status: 'draft',

  option1Name: 'Size',
  option2Name: '',
  option3Name: '',

  variants: [
    {
      option1Value: '',
      option2Value: '',
      option3Value: '',
      sku: '',
      barcode: '',
      price: '',
      compareAtPrice: '',
    },
  ],
});

const [createError, setCreateError] = useState('');
const [createLoading, setCreateLoading] = useState(false);

// =========================================
// CREATE PRODUCT - FORM HELPERS
// =========================================

const handleCreateTitleChange = (value) => {
  const generatedHandle = value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

  setCreateForm((current) => ({
    ...current,
    title: value,
    handle:
      !current.handle || current.handle === current.title
        ? generatedHandle
        : current.handle,
  }));
};

const updateCreateField = (field, value) => {
  setCreateForm((current) => ({
    ...current,
    [field]: value,
  }));
};

const updateCreateVariant = (index, field, value) => {
  setCreateForm((current) => ({
    ...current,
    variants: current.variants.map((variant, i) =>
      i === index
        ? { ...variant, [field]: value }
        : variant
    ),
  }));
};

const addCreateVariant = () => {
  setCreateForm((current) => ({
    ...current,
    variants: [
      ...current.variants,
      {
        option1Value: '',
        option2Value: '',
        option3Value: '',
        sku: '',
        barcode: '',
        price: '',
        compareAtPrice: '',
      },
    ],
  }));
};

const removeCreateVariant = (index) => {
  setCreateForm((current) => ({
    ...current,
    variants: current.variants.filter((_, i) => i !== index),
  }));
};

// =========================================
// CREATE PRODUCT - PREPARE IMPORT PREVIEW
// =========================================

function prepareCreateProduct() {
  setCreateError('');

  const title = createForm.title.trim();
  const handle = createForm.handle.trim().toLowerCase();

  if (!title) {
    setCreateError('Please enter a product title.');
    return;
  }

  if (!handle) {
    setCreateError('Please enter a product handle.');
    return;
  }

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) {
    setCreateError(
      'The handle must contain lowercase letters, numbers and hyphens only.'
    );
    return;
  }

  if (
    products.some(
      (product) => product.handle?.toLowerCase() === handle
    )
  ) {
    setCreateError(
      'A product with this handle already exists in your brand.'
    );
    return;
  }

  if (!createForm.variants.length) {
    setCreateError('Please add at least one variant.');
    return;
  }

  const optionNames = [
    createForm.option1Name.trim(),
    createForm.option2Name.trim(),
    createForm.option3Name.trim(),
  ];

  for (let i = 0; i < createForm.variants.length; i++) {
    const variant = createForm.variants[i];

    if (variant.price === '' || Number(variant.price) < 0) {
      setCreateError(`Please enter a valid price for Variant ${i + 1}.`);
      return;
    }

    for (let optionIndex = 0; optionIndex < 3; optionIndex++) {
      if (
        optionNames[optionIndex] &&
        !variant[`option${optionIndex + 1}Value`].trim()
      ) {
        setCreateError(
          `Please enter ${optionNames[optionIndex]} for Variant ${i + 1}.`
        );
        return;
      }
    }
  }

const rows = createForm.variants.map((variant, index) => ({
  rowNumber: index + 1,
  handle,
  title,
  description: createForm.description,
  productType: createForm.productType,
  tags: createForm.tags,
  status: createForm.status.toUpperCase(),

  sku: variant.sku.trim(),
  barcode: variant.barcode.trim(),
  price: variant.price,
  compareAtPrice: variant.compareAtPrice,

  option1Name: optionNames[0],
  option1Value: variant.option1Value.trim(),
  option2Name: optionNames[1],
  option2Value: variant.option2Value.trim(),
  option3Name: optionNames[2],
  option3Value: variant.option3Value.trim(),

  variantAction: 'New variant',
  errors: [],
}));

  setImportPreview({
  groups: [
    {
      handle,
      title,
      rows,
      action: 'New product',
      errors: [],
    },
  ],
    rowCount: rows.length,
    errorCount: 0,
  });

  setImportFileName(`${title} (New product)`);
  setImportError('');
  setImportValidation(null);
  setValidationError('');
  setLiveImportResult(null);
  setLiveImportError('');

  setShowCreateForm(false);
  setShowImporter(true);
}
  
// =========================================
// CREATE PRODUCT - FORM HANDLERS
// =========================================

function makeProductHandle(value) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function resetCreateForm() {
  setCreateForm({
    title: '',
    handle: '',
    description: '',
    productType: '',
    tags: '',
    status: 'draft',
    option1Name: 'Size',
    option2Name: '',
    option3Name: '',
    variants: [
      {
        option1Value: '',
        option2Value: '',
        option3Value: '',
        sku: '',
        barcode: '',
        price: '',
        compareAtPrice: '',
      },
    ],
  });

  setCreateError('');
  setCreateLoading(false);
}
  
const [authTest, setAuthTest] = useState(null);
const [isTestingAuth, setIsTestingAuth] = useState(false);

    useEffect(() => {
    if (!selectedProduct?.handle || !session?.access_token || !currentBrandId) {
      setPublicationStatus(null);
      setPublicationError('');
      return;
    }

    let cancelled = false;

    async function loadPublicationStatus() {
      setPublicationLoading(true);
      setPublicationError('');
      setPublicationStatus(null);

      try {
        const response = await fetch(
          'https://multi-brand-platform.rei-12e.workers.dev/api/products-publication',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${session.access_token}`,
            },
            body: JSON.stringify({
              brandId: currentBrandId,
              handle: selectedProduct.handle,
              action: 'status',
            }),
          }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error(result.error || 'Could not check publication status');
        }

        if (!cancelled) {
          setPublicationStatus(result.published);
        }
      } catch (error) {
        if (!cancelled) {
          setPublicationError(error.message || 'Publication check failed');
        }
      } finally {
        if (!cancelled) {
          setPublicationLoading(false);
        }
      }
    }

    loadPublicationStatus();

    return () => {
      cancelled = true;
    };
  }, [selectedProduct?.handle, session?.access_token, currentBrandId]);

  // =========================================
  // ONLINE STORE - PUBLISH / UNPUBLISH
  // =========================================

  async function updateProductPublication() {
    if (!selectedProduct?.handle || publicationStatus === null) return;

    const action = publicationStatus ? 'unpublish' : 'publish';

    const confirmed = window.confirm(
      action === 'publish'
        ? `Publish "${selectedProduct.title}" to the Online Store?`
        : `Remove "${selectedProduct.title}" from the Online Store?`
    );

    if (!confirmed) return;

    setPublicationActionLoading(true);
    setPublicationError('');

    try {
      const response = await fetch(
        'https://multi-brand-platform.rei-12e.workers.dev/api/products-publication',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            brandId: currentBrandId,
            handle: selectedProduct.handle,
            action,
          }),
        }
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message ||
          result.error ||
          'Publication update failed'
        );
      }

      setPublicationStatus(result.published);

    } catch (error) {
      setPublicationError(
        error.message || 'Publication update failed'
      );
    } finally {
      setPublicationActionLoading(false);
    }
  }

  // =========================================
// PRODUCT IMAGE MANAGEMENT
// =========================================

async function sendImageAction(formData) {
  if (!session?.access_token || !currentBrandId || !selectedProduct?.id) {
    setImageError('Missing login session or product information.');
    return;
  }

  setImageActionLoading(true);
  setImageError('');
  setImageSuccess('');

  try {
    formData.append('brandId', currentBrandId);
    formData.append('productId', selectedProduct.id);

    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/products-images',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        body: formData,
      }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.error || result.message || 'Image update failed.'
      );
    }

    await refreshProducts();

    setImageSuccess('Product images updated successfully.');
    return true;

  } catch (error) {
    setImageError(error.message || 'Image update failed.');
    return false;

  } finally {
    setImageActionLoading(false);
  }
}

async function uploadProductImage(event) {
  const file = event.target.files?.[0];

  if (!file) return;

  const allowedTypes = [
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
  ];

  if (!allowedTypes.includes(file.type)) {
    setImageError('Please select a JPG, PNG, WebP or GIF image.');
    event.target.value = '';
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    setImageError('The image must be smaller than 10 MB.');
    event.target.value = '';
    return;
  }

  const formData = new FormData();
  formData.append('action', 'add');
  formData.append('file', file);

  const success = await sendImageAction(formData);

  if (success) {
    setImageSuccess('Image uploaded successfully.');
  }

  event.target.value = '';
}

async function addProductImageByUrl() {
  const imageUrl = imageUrlInput.trim();

  if (!imageUrl) {
    setImageError('Please enter an image URL.');
    return;
  }

  const formData = new FormData();
  formData.append('action', 'add');
  formData.append('imageUrl', imageUrl);

  const success = await sendImageAction(formData);

  if (success) {
    setImageUrlInput('');
    setImageSuccess('Image added successfully.');
  }
}

async function removeProductImage(mediaId) {
  const confirmed = window.confirm(
    'Remove this image from the product?'
  );

  if (!confirmed) return;

  const formData = new FormData();
  formData.append('action', 'remove');
  formData.append('mediaId', mediaId);

  await sendImageAction(formData);
}

async function reorderProductImages(images) {
  const formData = new FormData();
  formData.append('action', 'reorder');
  formData.append(
    'mediaOrder',
    JSON.stringify(images.map((image) => image.id))
  );

  await sendImageAction(formData);
}

function handleImageDrop(targetImageId) {
  if (!draggedImageId || draggedImageId === targetImageId) {
    setDraggedImageId(null);
    return;
  }

  const currentImages = Array.isArray(selectedProduct?.images)
    ? selectedProduct.images
    : [];

  const reorderedImages = [...currentImages];

  const draggedIndex = reorderedImages.findIndex(
    (image) => image.id === draggedImageId
  );

  const targetIndex = reorderedImages.findIndex(
    (image) => image.id === targetImageId
  );

  if (draggedIndex === -1 || targetIndex === -1) {
    setDraggedImageId(null);
    return;
  }

  const [draggedImage] = reorderedImages.splice(draggedIndex, 1);
  reorderedImages.splice(targetIndex, 0, draggedImage);

  setDraggedImageId(null);
  reorderProductImages(reorderedImages);
}

function startEditingProduct() {
  const product = selectedProduct;
  const productVariants = getProductVariants(product.id);

  setProductEditForm({
    title: product.title || '',
    description: product.description || '',
    productType: product.product_type || '',
    tags: Array.isArray(product.tags)
      ? product.tags.join(', ')
      : '',
    status: product.status || 'draft',
    variants: productVariants.map((variant) => ({
      id: variant.id,
      shopify_variant_id: variant.shopify_variant_id,
      title: variant.title || '',
      options: variant.options || [],
      sku: variant.sku || '',
      barcode: variant.barcode || '',
      price: variant.price ?? '',
      compareAtPrice: variant.compare_at_price ?? '',
    })),
  });

  setProductSaveError('');
  setProductSaveSuccess('');
  setIsEditingProduct(true);
}


async function saveProductDetails() {
  if (
    !session?.access_token ||
    !currentBrandId ||
    !selectedProduct?.id ||
    !productEditForm
  ) {
    setProductSaveError('Missing login session or product information.');
    return;
  }

  setProductSaveLoading(true);
  setProductSaveError('');
  setProductSaveSuccess('');

  try {
    const payload = {
      brandId: currentBrandId,
      productId: selectedProduct.id,

      product: {
        title: productEditForm.title.trim(),
        description: productEditForm.description,
        productType: productEditForm.productType.trim(),
        tags: productEditForm.tags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        status: productEditForm.status,
      },

      variants: productEditForm.variants.map((variant) => ({
        shopify_variant_id: variant.shopify_variant_id,
        sku: variant.sku,
        barcode: variant.barcode,
        price: variant.price,
        compareAtPrice: variant.compareAtPrice,
      })),
    };

    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/products-update',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.details || result.error || 'Product update failed.'
      );
    }

    await refreshProducts();

    setIsEditingProduct(false);
    setProductEditForm(null);
    setProductSaveSuccess('Product details saved successfully.');

  } catch (error) {
    setProductSaveError(error.message || 'Product update failed.');
  } finally {
    setProductSaveLoading(false);
  }
}

function cancelProductEditing() {
  setIsEditingProduct(false);
  setProductEditForm(null);
  setProductSaveError('');
  setProductSaveSuccess('');
}

  
  // =========================================
// SHOPIFY IMPORT VALIDATION STATE
// =========================================

const [importValidation, setImportValidation] = useState(null);
const [isValidating, setIsValidating] = useState(false);
const [validationError, setValidationError] = useState('');

const [isImporting, setIsImporting] = useState(false);
const [liveImportResult, setLiveImportResult] = useState(null);
const [liveImportError, setLiveImportError] = useState('');
 
// =========================================
// IMPORTER - RESET
// =========================================

function resetImporter() {
  setImportPreview(null);
  setImportFileName('');
  setImportError('');
  setIsParsing(false);

  setImportValidation(null);
  setIsValidating(false);
  setValidationError('');

  setIsImporting(false);
  setLiveImportResult(null);
  setLiveImportError('');
}

async function testImportAuthentication() {
  setIsTestingAuth(true);
  setAuthTest(null);

  try {
    if (!session?.access_token || !currentBrandId) {
      throw new Error('Missing login session or brand information.');
    }

    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/products-import',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          brandId: currentBrandId,
        }),
      }
    );

    const result = await response.json();

    if (!response.ok) {
      throw new Error(
        result.error || `Request failed (${response.status})`
      );
    }

    setAuthTest({
      success: true,
      brandName: result.brandName,
      role: result.role,
      brandId: result.brandId,
    });
  } catch (error) {
    setAuthTest({
      success: false,
      error: error.message || 'Authentication test failed.',
    });
  } finally {
    setIsTestingAuth(false);
  }
}

// =========================================
// IMPORTER - BUILD SHOPIFY PAYLOAD
// =========================================

function buildShopifyImportPayload() {
  return importPreview.groups.map((group) => ({
    handle: group.handle,
    title: group.title,
    description: group.rows.find((row) => row.description)?.description || '',
    productType: group.rows.find((row) => row.productType)?.productType || '',
    tags: group.rows.find((row) => row.tags)?.tags || '',
    status: group.rows.find((row) => row.status)?.status || '',

    variants: group.rows.map((row) => ({
      sku: row.sku,
      barcode: row.barcode,
      price: row.price,
      compareAtPrice: row.compareAtPrice,

      optionValues: [
        { name: row.option1Name, value: row.option1Value },
        { name: row.option2Name, value: row.option2Value },
        { name: row.option3Name, value: row.option3Value },
      ].filter((option) => option.name && option.value),
    })),
  }));
}
  
// =========================================
// IMPORTER - VALIDATE WITH SHOPIFY
// =========================================

async function validateImportWithShopify() {
  setIsValidating(true);
  setImportValidation(null);
  setValidationError('');
  setLiveImportResult(null);
  setLiveImportError('');

  try {
    if (!session?.access_token || !currentBrandId) {
      throw new Error('Missing login session or brand information.');
    }

    if (!importPreview?.groups?.length) {
      throw new Error('Please upload a CSV file first.');
    }

    if (importPreview.errorCount > 0) {
      throw new Error(
        'Please correct the CSV errors before validating with Shopify.'
      );
    }


const payloadProducts = buildShopifyImportPayload();

    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/products-import',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          brandId: currentBrandId,
          mode: 'validate',
          products: payloadProducts,
        }),
      }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error(
        result.error ||
        result.details ||
        `Shopify validation failed (${response.status})`
      );
    }

    setImportValidation(result);

const validationResults = result.results || [];

const productCreateCount = validationResults.filter(
  (product) => product.action === 'New product'
).length;

const productUpdateCount = validationResults.filter(
  (product) => product.action === 'Update product'
).length;

const variantCreateCount = validationResults.reduce(
  (total, product) =>
    total + (product.variants || []).filter(
      (variant) => variant.action === 'New variant'
    ).length,
  0
);

const variantUpdateCount = validationResults.reduce(
  (total, product) =>
    total + (product.variants || []).filter(
      (variant) => variant.action === 'Update variant'
    ).length,
  0
);

const errorCount = validationResults.reduce(
  (total, product) =>
    total +
    (product.action === 'Error' || product.action === 'Blocked' ? 1 : 0) +
    (product.variants || []).filter(
      (variant) => variant.action === 'Error'
    ).length,
  0
);

setImportPreview((previous) => ({
  ...previous,
  productCreateCount,
  productUpdateCount,
  variantCreateCount,
  variantUpdateCount,
  errorCount,
}));

  } catch (error) {
    setValidationError(
      error.message || 'Unable to validate this import with Shopify.'
    );
  } finally {
    setIsValidating(false);
  }
}
// =========================================
// IMPORTER - LIVE SHOPIFY IMPORT
// =========================================

async function importProductsToShopify() {
  setIsImporting(true);
  setLiveImportResult(null);
  setLiveImportError('');

  try {
    if (!session?.access_token || !currentBrandId) {
      throw new Error('Missing login session or brand information.');
    }

    if (!importPreview?.groups?.length) {
      throw new Error('Please upload a CSV file first.');
    }

    if (importPreview.errorCount > 0) {
      throw new Error('Please correct all CSV errors before importing.');
    }

    if (!importValidation?.success || !importValidation.results?.length) {
      throw new Error('Please successfully validate this CSV with Shopify first.');
    }

    if (importValidation.results.length !== importPreview.groups.length) {
      throw new Error('The Shopify validation results do not match this CSV.');
    }

    const hasValidationProblems = importValidation.results.some(
      (result) =>
        ['Blocked', 'Error'].includes(result.action) ||
        result.variants?.some((variant) => variant.action === 'Error')
    );

    if (hasValidationProblems) {
      throw new Error(
        'Shopify validation found problems. Correct them before importing.'
      );
    }

    const confirmed = window.confirm(
      `You are about to import ${importPreview.groups.length} product(s) and ${importPreview.rowCount} variant row(s) into Shopify for ${currentBrand}.\n\nThis will create or update real Shopify products and variants.\n\nDo you want to continue?`
    );

    if (!confirmed) {
      return;
    }

    const payloadProducts = buildShopifyImportPayload();

    const response = await fetch(
      'https://multi-brand-platform.rei-12e.workers.dev/api/products-import',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          brandId: currentBrandId,
          mode: 'import',
          confirm: true,
          products: payloadProducts,
        }),
      }
    );

    const result = await response.json();

    setLiveImportResult(result);

    if (!response.ok || !result.success) {
      throw new Error(
        result.error ||
        result.message ||
        `Shopify import failed (${response.status}).`
      );
    }
    await refreshProducts();
  } catch (error) {
    setLiveImportError(
      error.message || 'Unable to import products into Shopify.'
    );
  } finally {
    setIsImporting(false);
  }
}

  
  function handleCsvFile(event) {
    const file = event.target.files?.[0];

    if (!file) return;

    resetImporter();
    setImportFileName(file.name);
    setIsParsing(true);

    if (!file.name.toLowerCase().endsWith('.csv')) {
      setImportError('Please select a CSV file.');
      setIsParsing(false);
      event.target.value = '';
      return;
    }

    Papa.parse(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (header) =>
        header.replace(/^\uFEFF/, '').trim(),

      complete: (results) => {
        setIsParsing(false);

        if (results.errors.length > 0) {
          setImportError(
            results.errors
              .map((error) => `Row ${error.row + 2}: ${error.message}`)
              .join(' ')
          );
          return;
        }

        if (!results.data.length) {
          setImportError('The CSV file does not contain any product rows.');
          return;
        }

        const preview = buildImportPreview(
          results.data,
          products,
          getProductVariants
        );

        if (preview.groups.length === 0) {
          setImportError('No valid product rows were found in this file.');
          return;
        }

        setImportPreview(preview);
      },

      error: (error) => {
        setIsParsing(false);
        setImportError(error.message || 'Unable to read this CSV file.');
      },
    });
  }

  if (selectedProduct) {
    const product = selectedProduct;
    const productVariants = getProductVariants(product.id);
    const image = getProductImage(product);

    return (
      <section className="products-page">
        <button
          className="back-button"
          onClick={() => setSelectedProduct(null)}
        >
          ← Back to products
        </button>

        <div className="product-detail-header">
          {image ? (
            <img
              src={image}
              alt={product.title}
              className="product-detail-image"
            />
          ) : (
            <div className="product-detail-image product-image-placeholder">
              No image
            </div>
          )}

          <div className="product-detail-info">
            <p className="eyebrow">PRODUCT DETAILS</p>
            <h1>{product.title}</h1>

            <span className={`status-label status-${product.status}`}>
              {product.status}
            </span>

            <p className="product-detail-price">
              {getProductPrice(product)}
            </p>

            <p className="page-description">
              {product.product_type || 'Product type not specified'}
            </p>
            <div className="product-detail-actions">
  {!isEditingProduct && (
    <button
      type="button"
      className="import-primary-button"
      onClick={startEditingProduct}
    >
      Edit product
    </button>
  )}
</div>
          </div>
        </div>


{isEditingProduct && productEditForm && (
  <div className="content-panel product-editor">
    <div className="section-heading">
      <div>
        <p className="eyebrow">PRODUCT MANAGEMENT</p>
        <h3>Edit product details</h3>
        <p>Changes will be saved directly to Shopify.</p>
      </div>
    </div>

    {productSaveError && (
      <p className="error-message">{productSaveError}</p>
    )}

    {productSaveSuccess && (
      <p className="image-success-message">{productSaveSuccess}</p>
    )}

    <div className="import-form-grid">
      <label>
        Product title *
        <input
          type="text"
          value={productEditForm.title}
          onChange={(event) =>
            setProductEditForm((previous) => ({
              ...previous,
              title: event.target.value,
            }))
          }
        />
      </label>

      <label>
        Product type
        <input
          type="text"
          value={productEditForm.productType}
          onChange={(event) =>
            setProductEditForm((previous) => ({
              ...previous,
              productType: event.target.value,
            }))
          }
        />
      </label>

      <label>
        Tags
        <input
          type="text"
          value={productEditForm.tags}
          onChange={(event) =>
            setProductEditForm((previous) => ({
              ...previous,
              tags: event.target.value,
            }))
          }
          placeholder="training, apparel, summer"
        />
      </label>

      <label>
        Product status
        <select
          value={productEditForm.status}
          onChange={(event) =>
            setProductEditForm((previous) => ({
              ...previous,
              status: event.target.value,
            }))
          }
        >
          <option value="draft">Draft</option>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </select>
      </label>
    </div>

    <label className="create-product-full-field">
      Description
      <textarea
        rows={6}
        value={productEditForm.description}
        onChange={(event) =>
          setProductEditForm((previous) => ({
            ...previous,
            description: event.target.value,
          }))
        }
      />
    </label>

    <div className="product-editor-variants">
      <h3>Variant details</h3>
      <p>Option combinations are read-only. Edit SKU, barcode and prices below.</p>

      {productEditForm.variants.map((variant, index) => (
        <div className="create-variant-row" key={variant.shopify_variant_id}>
          <div className="create-variant-heading">
            <strong>{variant.title || `Variant ${index + 1}`}</strong>
          </div>

          {Array.isArray(variant.options) && variant.options.length > 0 && (
            <p className="page-description">
              {variant.options
                .map((option) =>
                  typeof option === 'object'
                    ? `${option.name}: ${option.value}`
                    : option
                )
                .join(' / ')}
            </p>
          )}

          <div className="import-form-grid">
            <label>
              SKU
              <input
                type="text"
                value={variant.sku}
                onChange={(event) =>
                  setProductEditForm((previous) => ({
                    ...previous,
                    variants: previous.variants.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, sku: event.target.value }
                        : item
                    ),
                  }))
                }
              />
            </label>

            <label>
              Barcode
              <input
                type="text"
                value={variant.barcode}
                onChange={(event) =>
                  setProductEditForm((previous) => ({
                    ...previous,
                    variants: previous.variants.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, barcode: event.target.value }
                        : item
                    ),
                  }))
                }
              />
            </label>

            <label>
              Price *
              <input
                type="number"
                min="0"
                step="0.01"
                value={variant.price}
                onChange={(event) =>
                  setProductEditForm((previous) => ({
                    ...previous,
                    variants: previous.variants.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, price: event.target.value }
                        : item
                    ),
                  }))
                }
              />
            </label>

            <label>
              Compare-at price
              <input
                type="number"
                min="0"
                step="0.01"
                value={variant.compareAtPrice}
                onChange={(event) =>
                  setProductEditForm((previous) => ({
                    ...previous,
                    variants: previous.variants.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, compareAtPrice: event.target.value }
                        : item
                    ),
                  }))
                }
              />
            </label>
          </div>
        </div>
      ))}
    </div>

    <div className="create-product-actions">
      <button
        type="button"
        className="import-secondary-button"
        onClick={cancelProductEditing}
        disabled={productSaveLoading}
      >
        Cancel
      </button>

      <button
        type="button"
        className="import-primary-button"
        onClick={saveProductDetails}
        disabled={productSaveLoading || !productEditForm.title.trim()}
      >
        {productSaveLoading ? 'Saving...' : 'Save changes'}
      </button>
    </div>
  </div>
)}

        
{/* =========================================
    PRODUCT IMAGE MANAGER
========================================= */}

<div className="content-panel product-image-manager">
  <div className="section-heading">
    <div>
      <p className="eyebrow">PRODUCT MEDIA</p>
      <h3>Product images</h3>
      <p>Upload, add, remove or drag images to change their order.</p>
    </div>

    <span>
      {Array.isArray(product.images) ? product.images.length : 0} images
    </span>
  </div>

  {imageError && (
    <p className="error-message">{imageError}</p>
  )}

  {imageSuccess && (
    <p className="image-success-message">{imageSuccess}</p>
  )}

  <div className="product-image-upload-actions">
    <label className="import-secondary-button product-image-upload-button">
      {imageActionLoading ? 'Please wait...' : '↑ Upload image'}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        onChange={uploadProductImage}
        disabled={imageActionLoading}
        hidden
      />
    </label>

    <div className="product-image-url-input">
      <input
        type="url"
        value={imageUrlInput}
        onChange={(event) => setImageUrlInput(event.target.value)}
        placeholder="Paste an image URL..."
        disabled={imageActionLoading}
      />

      <button
        type="button"
        className="import-primary-button"
        onClick={addProductImageByUrl}
        disabled={imageActionLoading || !imageUrlInput.trim()}
      >
        Add URL
      </button>
    </div>
  </div>

  {Array.isArray(product.images) && product.images.length > 0 ? (
    <>
      <p className="product-image-instructions">
        Drag images to change their order. The first image is the main product image.
      </p>

      <div className="product-image-gallery">
        {product.images.map((productImage, index) => (
          <div
            key={productImage.id}
            className={`product-image-card ${
              draggedImageId === productImage.id ? 'is-dragging' : ''
            }`}
            draggable={!imageActionLoading}
            onDragStart={() => setDraggedImageId(productImage.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => handleImageDrop(productImage.id)}
            onDragEnd={() => setDraggedImageId(null)}
          >
            <img
              src={productImage.url}
              alt={productImage.altText || product.title}
            />

            <div className="product-image-card-footer">
              <span>
                {index === 0 ? 'Main image' : `Image ${index + 1}`}
              </span>

              <button
                type="button"
                className="import-text-button"
                onClick={() => removeProductImage(productImage.id)}
                disabled={imageActionLoading}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
    </>
  ) : (
    <div className="empty-state">
      No product images yet. Upload an image or add one using a URL.
    </div>
  )}
</div>
        
        <div className="product-detail-grid">
          <div className="content-panel">
            <h3>Product information</h3>

            <div className="product-information-list">
              <p>
                <strong>Vendor</strong>
                <span>{product.vendor || '—'}</span>
              </p>
              <p>
                <strong>Handle</strong>
                <span>{product.handle || '—'}</span>
              </p>
              <p>
                <strong>Sales channel</strong>
                <span>{product.sales_channel || '—'}</span>
              </p>
              <p>
                <strong>Inventory</strong>
                <span>{getProductInventory(product)}</span>
              </p>

              <p>
                <strong>Variants</strong>
                <span>{productVariants.length}</span>
              </p>
            </div>

            {/* ONLINE STORE PUBLICATION CONTROLS */}

            <div className="publication-panel">
              <p className="eyebrow">ONLINE STORE</p>
              <h3>Store publication</h3>

              {publicationLoading ? (
                <p>Checking publication status...</p>
              ) : publicationStatus === null ? (
                <p>Publication status unavailable.</p>
              ) : (
                <>
                  <p>
                    Status:{' '}
                    <strong>
                      {publicationStatus
                        ? 'Published'
                        : 'Not published'}
                    </strong>
                  </p>

                  {String(product.status).toUpperCase() !== 'ACTIVE' &&
                    !publicationStatus && (
                      <p>
                        This product must be Active before it can be
                        published. Change its status in Shopify first.
                      </p>
                    )}

                  <button
                    type="button"
                    className="import-secondary-button"
                    onClick={updateProductPublication}
                    disabled={
                      publicationLoading ||
                      publicationActionLoading ||
                      publicationStatus === null ||
                      (!publicationStatus &&
                        String(product.status).toUpperCase() !== 'ACTIVE')
                    }
                  >
                    {publicationActionLoading
                      ? 'Updating...'
                      : publicationStatus
                        ? 'Unpublish from Online Store'
                        : 'Publish to Online Store'}
                  </button>
                </>
              )}

              {publicationError && (
                <p className="error-message">
                  {publicationError}
                </p>
              )}
            </div>
          </div>

{!isEditingProduct && (
  <div className="content-panel">
    <h3>Description</h3>

    <div className="product-description">
      {product.description ? (
        <div
          dangerouslySetInnerHTML={{
            __html: product.description,
          }}
        />
      ) : (
        <p>No description available.</p>
      )}
    </div>

    {Array.isArray(product.tags) && product.tags.length > 0 && (
      <div className="product-tags">
        {product.tags.map((tag) => (
          <span key={tag}>{tag}</span>
        ))}
      </div>
    )}
  </div>
)}

          {!isEditingProduct && (
        <div className="content-panel product-variants-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">INVENTORY</p>
              <h3>Variants</h3>
            </div>
            <span>{productVariants.length} variants</span>
          </div>

          {productVariants.length === 0 ? (
            <div className="empty-state">
              No variant information is available for this product yet.
            </div>
          ) : (
            <div className="products-table-wrapper">
              <table className="products-table">
                <thead>
                  <tr>
                    <th>Variant</th>
                    <th>SKU</th>
                    <th>Price</th>
                    <th>Compare at</th>
                    <th>Inventory</th>
                  </tr>
                </thead>
                <tbody>
                  {productVariants.map((variant) => (
                    <tr key={variant.id}>
                      <td>{variant.title || 'Default'}</td>
                      <td>{variant.sku || '—'}</td>
                      <td>
                        {formatPrice(
                          variant.price,
                          variant.currency_code || 'USD'
                        )}
                      </td>
                      <td>
                        {formatPrice(
                          variant.compare_at_price,
                          variant.currency_code || 'USD'
                        )}
                      </td>
                      <td>
                        {variant.inventory_tracked
                          ? variant.inventory_quantity ?? 0
                          : 'Not tracked'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        )}
         </div>  
      </section>
    );
  }

  const activeCount = products.filter(
    (product) => product.status === 'active'
  ).length;

  const draftCount = products.filter(
    (product) => product.status === 'draft'
  ).length;

// =========================================
// CREATE PRODUCT FORM
// =========================================

if (showCreateForm) {
  return (
    <div className="products-page">
      <div className="products-header">
        <div>
          <p className="eyebrow">PRODUCT MANAGEMENT</p>
          <h2>Create product</h2>
          <p>Create a new product and its variants for your brand.</p>
        </div>

        <button
          type="button"
          className="import-secondary-button"
          onClick={() => {
            setShowCreateForm(false);
            setCreateError('');
          }}
        >
          ← Back to products
        </button>
      </div>

      {createError && (
  <div className="create-product-error" role="alert">
    {createError}
  </div>
)}

      <div className="content-panel">
        <h3>Product information</h3>

        <div className="import-form-grid">
          <label>
            Product title *
            <input
              type="text"
              value={createForm.title}
              onChange={(event) =>
                handleCreateTitleChange(event.target.value)
              }
              placeholder="e.g. Everyday Training Tee"
            />
          </label>

          <label>
            Product handle *
            <input
              type="text"
              value={createForm.handle}
              onChange={(event) =>
                updateCreateField('handle', event.target.value)
              }
              placeholder="everyday-training-tee"
            />
          </label>

          <label>
            Product type
            <input
              type="text"
              value={createForm.productType}
              onChange={(event) =>
                updateCreateField('productType', event.target.value)
              }
              placeholder="e.g. T-Shirts"
            />
          </label>

          <label>
            Tags
            <input
              type="text"
              value={createForm.tags}
              onChange={(event) =>
                updateCreateField('tags', event.target.value)
              }
              placeholder="training, apparel, summer"
            />
          </label>
        </div>

        <label className="create-product-full-field">
          Description
          <textarea
            value={createForm.description}
            onChange={(event) =>
              updateCreateField('description', event.target.value)
            }
            rows={5}
            placeholder="Product description..."
          />
        </label>

        <label className="create-product-status">
          Product status
          <select
            value={createForm.status}
            onChange={(event) =>
              updateCreateField('status', event.target.value)
            }
          >
            <option value="draft">Draft</option>
            <option value="active">Active</option>
          </select>
          <small>New products are Draft by default and are not automatically published.</small>
        </label>
      </div>

      <div className="content-panel">
        <h3>Product options</h3>
        <p>Set the option names shared by all variants.</p>

        <div className="import-form-grid">
          <label>
            Option 1 name
            <input
              type="text"
              value={createForm.option1Name}
              onChange={(event) =>
                updateCreateField('option1Name', event.target.value)
              }
              placeholder="Size"
            />
          </label>

          <label>
            Option 2 name
            <input
              type="text"
              value={createForm.option2Name}
              onChange={(event) =>
                updateCreateField('option2Name', event.target.value)
              }
              placeholder="Colour"
            />
          </label>

          <label>
            Option 3 name
            <input
              type="text"
              value={createForm.option3Name}
              onChange={(event) =>
                updateCreateField('option3Name', event.target.value)
              }
              placeholder="Material"
            />
          </label>
        </div>
      </div>

      <div className="content-panel">
        <div className="import-section-heading">
          <div>
            <h3>Variants</h3>
            <p>Add one row for each size, colour or other variant combination.</p>
          </div>

          <button
            type="button"
            className="import-secondary-button"
            onClick={addCreateVariant}
          >
            + Add variant
          </button>
        </div>

        {createForm.variants.map((variant, index) => (
          <div className="create-variant-row" key={index}>
            <div className="create-variant-heading">
              <strong>Variant {index + 1}</strong>

              {createForm.variants.length > 1 && (
                <button
                  type="button"
                  className="import-text-button"
                  onClick={() => removeCreateVariant(index)}
                >
                  Remove
                </button>
              )}
            </div>

            <div className="import-form-grid">
              {createForm.option1Name.trim() && (
                <label>
                  {createForm.option1Name}
                  <input
                    type="text"
                    value={variant.option1Value}
                    onChange={(event) =>
                      updateCreateVariant(index, 'option1Value', event.target.value)
                    }
                    placeholder="e.g. Small"
                  />
                </label>
              )}

              {createForm.option2Name.trim() && (
                <label>
                  {createForm.option2Name}
                  <input
                    type="text"
                    value={variant.option2Value}
                    onChange={(event) =>
                      updateCreateVariant(index, 'option2Value', event.target.value)
                    }
                    placeholder="e.g. Black"
                  />
                </label>
              )}

              {createForm.option3Name.trim() && (
                <label>
                  {createForm.option3Name}
                  <input
                    type="text"
                    value={variant.option3Value}
                    onChange={(event) =>
                      updateCreateVariant(index, 'option3Value', event.target.value)
                    }
                    placeholder="e.g. Cotton"
                  />
                </label>
              )}

              <label>
                SKU
                <input
                  type="text"
                  value={variant.sku}
                  onChange={(event) =>
                    updateCreateVariant(index, 'sku', event.target.value)
                  }
                  placeholder="Optional"
                />
              </label>

              <label>
                Barcode
                <input
                  type="text"
                  value={variant.barcode}
                  onChange={(event) =>
                    updateCreateVariant(index, 'barcode', event.target.value)
                  }
                  placeholder="Optional"
                />
              </label>

              <label>
                Price *
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={variant.price}
                  onChange={(event) =>
                    updateCreateVariant(index, 'price', event.target.value)
                  }
                  placeholder="8000"
                />
              </label>

              <label>
                Compare-at price
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={variant.compareAtPrice}
                  onChange={(event) =>
                    updateCreateVariant(index, 'compareAtPrice', event.target.value)
                  }
                  placeholder="Optional"
                />
              </label>
            </div>
          </div>
        ))}

        <p className="create-product-note">
          Inventory tracking will be disabled. Products will not be published automatically.
        </p>
      </div>

      <div className="create-product-actions">
        <button
          type="button"
          className="import-secondary-button"
          onClick={() => setShowCreateForm(false)}
        >
          Cancel
        </button>

        <button
          type="button"
          className="import-primary-button"
          disabled={createLoading}
          onClick={prepareCreateProduct}
        >
          Review product
        </button>
      </div>
    </div>
  );
}
  
  if (showImporter) {
    return (
      <section className="products-page">
        <button
          className="back-button"
          onClick={() => {
            setShowImporter(false);
            resetImporter();
          }}
        >
          ← Back to products
        </button>

        <div className="page-heading">
          <div>
            <p className="eyebrow">CATALOGUE MANAGEMENT</p>
            <h1>Import products</h1>
            <p className="page-description">
              Upload a CSV spreadsheet to preview new products and updates
              for {currentBrand}.
            </p>
          </div>
        </div>

        <div className="content-panel import-panel">
          <div className="import-section-heading">
  <div>
    <p className="eyebrow">SECURE CONNECTION</p>
    <h3>Vendor authentication</h3>
    <p>
      Check that your account can securely connect to the product
      import service.
    </p>
  </div>

  <button
    type="button"
    className="import-secondary-button"
    onClick={testImportAuthentication}
    disabled={isTestingAuth}
  >
    {isTestingAuth ? 'Testing...' : 'Test connection'}
  </button>
</div>

{authTest && (
  <div className="import-help">
    {authTest.success ? (
      <>
        <strong>Connection successful</strong>
        <p>Authenticated brand: {authTest.brandName}</p>
        <p>Role: {authTest.role}</p>
        <p>Brand ID: {authTest.brandId}</p>
      </>
    ) : (
      <>
        <strong>Connection failed</strong>
        <p>{authTest.error}</p>
      </>
    )}
  </div>
)}
          <div className="import-section-heading">
            <div>
              <p className="eyebrow">STEP 01</p>
              <h3>Download the CSV template</h3>
              <p>
                Use this template in Google Sheets, Excel or Numbers.
                Export or save your completed spreadsheet as a CSV file.
              </p>
            </div>

            <button
              type="button"
              className="import-secondary-button"
              onClick={downloadCsvTemplate}
            >
              Download template
            </button>
          </div>

          <div className="import-help">
            <strong>How the spreadsheet works</strong>
            <ul>
              <li>Use one row for each product variant.</li>
              <li>Use the same Handle for all variants of one product.</li>
              <li>Use an existing product Handle to update that product.</li>
              <li>Use an existing SKU to update that variant.</li>
              <li>Use a new SKU to add a variant.</li>
              <li>Leave existing fields blank when you want to preserve them.</li>
              <li>Variants omitted from the CSV will not be deleted.</li>
            </ul>
          </div>

          <div className="import-section-heading import-upload-section">
            <div>
              <p className="eyebrow">STEP 02</p>
              <h3>Upload your CSV file</h3>
              <p>
                Select the completed CSV file from your computer.
              </p>
            </div>
          </div>

          <label className="import-file-label">
            <span className="import-file-icon">↑</span>
            <strong>Select CSV file</strong>
            <span>CSV files only</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFile}
            />
          </label>

          {importFileName && (
            <p className="import-file-name">
              Selected file: <strong>{importFileName}</strong>
            </p>
          )}

          {isParsing && (
            <div className="empty-state">
              Reading and checking your CSV file...
            </div>
          )}

          {importError && (
            <p className="error-message import-error">
              {importError}
            </p>
          )}
        </div>


{importPreview && (
  <div className="import-preview">

    {/* =========================================
        STEP 03 - IMPORT PREVIEW
    ========================================= */}

    <div className="page-heading import-preview-heading">
      <div>
        <p className="eyebrow">STEP 03</p>
        <h2>Import preview</h2>
        <p className="page-description">
          Review the changes detected in your spreadsheet.
          Nothing has been changed yet.
        </p>
      </div>
    </div>

    {/* =========================================
        STEP 04 - SHOPIFY VALIDATION
    ========================================= */}

    <div className="content-panel">
      <div className="import-section-heading">
        <div>
          <p className="eyebrow">STEP 04</p>
          <h3>Check against Shopify</h3>
          <p>
            Verify product ownership, handles and variant SKUs
            against the live Shopify catalogue.
          </p>
        </div>

        <button
          type="button"
          className="import-primary-button"
          onClick={validateImportWithShopify}
          disabled={
            isValidating ||
            isImporting ||
            importPreview.errorCount > 0
          }
        >
          {isValidating ? 'Checking Shopify...' : 'Validate with Shopify'}
        </button>
      </div>

      {importPreview.errorCount > 0 && (
        <p className="error-message">
          Correct the CSV errors above before validating.
        </p>
      )}

      {validationError && (
        <p className="error-message">{validationError}</p>
      )}

      {importValidation && (
        <div className="import-help">
          <strong>Shopify validation completed</strong>

          <p>Brand: {importValidation.brandName}</p>
          <p>Products checked: {importValidation.productsChecked}</p>
          <p>No Shopify products have been changed.</p>

          {importValidation.results.map((result, index) => (
            <div key={`${result.handle}-${index}`}>
              <p>
                <strong>
                  {result.title || result.handle || 'Unknown product'}
                </strong>
                {' — '}
                {result.action}
              </p>

              {result.error && (
                <p className="error-message">{result.error}</p>
              )}

              {result.variants?.map((variant, variantIndex) => (
                <p key={`${variant.sku}-${variantIndex}`}>
                  SKU: {variant.sku || 'No SKU'}
                  {' — '}
                  {variant.action}
                  {variant.error ? ` — ${variant.error}` : ''}
                </p>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* LIVE IMPORT BUTTON AND RESULTS */}

      {importValidation?.success && (
        <div className="import-live-action">
          <button
            type="button"
            className="import-primary-button"
            onClick={importProductsToShopify}
            disabled={
              isImporting ||
              isValidating ||
              importPreview.errorCount > 0 ||
              importValidation.results?.some(
                (result) =>
                  ['Blocked', 'Error'].includes(result.action) ||
                  result.variants?.some(
                    (variant) => variant.action === 'Error'
                  )
              )
            }
          >
            {isImporting ? 'Importing products...' : 'Import to Shopify'}
          </button>

          <p>
            This will make real changes to your Shopify catalogue.
            You will be asked to confirm before importing.
          </p>
        </div>
      )}

      {liveImportError && (
        <p className="error-message">{liveImportError}</p>
      )}

      {liveImportResult && (
        <div className="import-help">
          <strong>
            {liveImportResult.success
              ? 'Shopify import completed'
              : 'Shopify import finished with errors'}
          </strong>

          <p>Products created: {liveImportResult.productsCreated ?? 0}</p>
          <p>Products updated: {liveImportResult.productsUpdated ?? 0}</p>
          <p>Variants created: {liveImportResult.variantsCreated ?? 0}</p>
          <p>Variants updated: {liveImportResult.variantsUpdated ?? 0}</p>
          <p>Products failed: {liveImportResult.productsFailed ?? 0}</p>

          {liveImportResult.failedProducts?.map((item, index) => (
            <p key={`${item.handle}-${index}`} className="error-message">
              {item.handle}: {item.error}
            </p>
          ))}
        </div>
      )}
    </div>

      
            <div className="import-summary-grid">
              <div className="dashboard-card">
                <span className="card-label">New products</span>
                <strong>{importPreview.productCreateCount}</strong>
              </div>

              <div className="dashboard-card">
                <span className="card-label">Products to update</span>
                <strong>{importPreview.productUpdateCount}</strong>
              </div>

              <div className="dashboard-card">
                <span className="card-label">New variants</span>
                <strong>{importPreview.variantCreateCount}</strong>
              </div>

              <div className="dashboard-card">
                <span className="card-label">Variants to update</span>
                <strong>{importPreview.variantUpdateCount}</strong>
              </div>

              <div className="dashboard-card">
                <span className="card-label">Rows with errors</span>
                <strong>{importPreview.errorCount}</strong>
              </div>
            </div>

            <div className="content-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">REVIEW</p>
                  <h3>Products detected</h3>
                </div>
                <span>
                  {importPreview.groups.length} products · {importPreview.rowCount} rows
                </span>
              </div>

              <div className="products-table-wrapper">
                <table className="products-table import-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>Handle</th>
                      <th>Action</th>
                      <th>Variants</th>
                      <th>Validation</th>
                    </tr>
                  </thead>

                  <tbody>
                    {importPreview.groups.map((group) => (
                      <tr key={group.handle}>
                        <td className="product-title">{group.title}</td>
                        <td>{group.handle}</td>
                        <td>
                          <span className="channel-label">
                            {group.action}
                          </span>
                        </td>
                        <td>{group.rows.length}</td>
                        <td>
                          {group.errors.length > 0 ? (
                            <span className="import-error-label">
                              {group.errors.length} issue(s)
                            </span>
                          ) : (
                            <span className="import-valid-label">
                              Ready
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="content-panel import-row-panel">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">VARIANT DETAILS</p>
                  <h3>Spreadsheet rows</h3>
                </div>
              </div>

              <div className="products-table-wrapper">
                <table className="products-table import-table">
                  <thead>
                    <tr>
                      <th>CSV row</th>
                      <th>Handle</th>
                      <th>SKU</th>
                      <th>Variant action</th>
                      <th>Validation</th>
                    </tr>
                  </thead>

                  <tbody>
                    {importPreview.groups.flatMap((group) =>
                      group.rows.map((row) => (
                        <tr key={`${group.handle}-${row.rowNumber}`}>
                          <td>{row.rowNumber}</td>
                          <td>{row.handle || '—'}</td>
                          <td>{row.sku || 'No SKU'}</td>
                          <td>{row.variantAction}</td>
                          <td>
                            {row.errors.length > 0 ? (
                              <div className="import-row-errors">
                                {row.errors.map((error, index) => (
                                  <span key={index}>{error}</span>
                                ))}
                              </div>
                            ) : (
                              <span className="import-valid-label">
                                Ready
                              </span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="import-notice">
              <strong>Preview only — no products have been changed.</strong>
              <p>
                You can now validate product handles and variant SKUs
against Shopify. This is a read-only check; no products
have been changed. Actual importing will be enabled
in the next stage.
              </p>
            </div>

            <div className="import-actions">
              <button
                type="button"
                className="import-secondary-button"
                onClick={resetImporter}
              >
                Clear preview
              </button>
            </div>
          </div>
        )}
      </section>
    );
  }

  return (
    <section className="products-page">
      <div className="page-heading products-page-heading">
        <div>
          <p className="eyebrow">CATALOGUE</p>
          <h1>Products</h1>
          <p className="page-description">
            Manage the products belonging to {currentBrand}.
          </p>
        </div>

<div className="product-header-actions">
  <button
    type="button"
    className="import-secondary-button"
    onClick={() => {
      setShowCreateForm(true);
      setCreateError('');
    }}
  >
    + Create product
  </button>

  <button
    type="button"
    className="import-primary-button"
    onClick={() => setShowImporter(true)}
  >
    ↑ Import Products
  </button>
</div>
      </div>

      <div className="product-summary-grid">
        <div className="dashboard-card">
          <span className="card-label">Total products</span>
          <strong>{products.length}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Active</span>
          <strong>{activeCount}</strong>
        </div>

        <div className="dashboard-card">
          <span className="card-label">Draft</span>
          <strong>{draftCount}</strong>
        </div>
      </div>

      <div className="products-toolbar">
        <input
          type="search"
          className="product-search"
          placeholder="Search products..."
          value={searchTerm}
          onChange={(event) => setSearchTerm(event.target.value)}
        />

        <select
          className="product-filter"
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value)}
        >
          <option value="all">All statuses</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>

        <span className="product-result-count">
          {filteredProducts.length} products
        </span>
      </div>

      {productsError && (
        <p className="error-message">{productsError}</p>
      )}

      {productsLoading ? (
        <div className="empty-state">Loading products...</div>
      ) : products.length === 0 ? (
        <div className="empty-state">
          <h3>No products yet</h3>
          <p>
            Products assigned to {currentBrand} will appear here.
          </p>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="empty-state">
          <h3>No matching products</h3>
          <p>Try changing your search or status filter.</p>
        </div>
      ) : (
        <div className="products-table-wrapper">
          <table className="products-table catalogue-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Type</th>
                <th>Variants</th>
                <th>Price</th>
                <th>Inventory</th>
                <th>Status</th>
              </tr>
            </thead>

            <tbody>
              {filteredProducts.map((product) => {
                const image = getProductImage(product);
                const productVariants = getProductVariants(product.id);

                return (
                  <tr
                    key={product.id}
                    className="product-row"
                    onClick={() => setSelectedProduct(product)}
                  >
                    <td>
                      <div className="product-table-item">
                        {image ? (
                          <img
                            src={image}
                            alt=""
                            className="product-thumbnail"
                          />
                        ) : (
                          <div className="product-thumbnail product-image-placeholder">
                            —
                          </div>
                        )}

                        <div>
                          <strong>{product.title}</strong>
                          <span>{product.handle || 'No handle'}</span>
                        </div>
                      </div>
                    </td>

                    <td>{product.product_type || '—'}</td>
                    <td>{productVariants.length}</td>
                    <td>{getProductPrice(product)}</td>
                    <td>{getProductInventory(product)}</td>

                    <td>
                      <span
                        className={`status-label status-${product.status}`}
                      >
                        {product.status}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
