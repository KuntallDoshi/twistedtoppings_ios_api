const { poolPromise, sql } = require('../../config/db');
const appCache = require('../../config/cache');
const {
  invalidateProductAddonCache,
} = require('../../utils/productAddonCache');

const TABLES = {
  products: '[TwistedToppings_app].[Products]',
  categories: '[TwistedToppings_app].[Categories]',
  variants: '[TwistedToppings_app].[ProductVariants]',
};

const MENU_CACHE_KEY = 'user_products_menu';

const invalidateProductCaches = (productId) => {
  if (appCache.has(MENU_CACHE_KEY)) {
    appCache.del(MENU_CACHE_KEY);
  }

  if (productId) {
    invalidateProductAddonCache(productId);
  }
};

const cleanText = (value) =>
  typeof value === 'string' ? value.trim() : '';

const parsePositiveInt = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const toBoolean = (value, fallback = true) => {
  if (typeof value === 'boolean') return value;
  if (value === 1 || value === '1' || value === 'true') return true;
  if (value === 0 || value === '0' || value === 'false') return false;
  return fallback;
};

const validateVariantPayload = (raw) => {
  const variantName = cleanText(raw?.variantName);
  const price = Number(raw?.price);
  const sortOrder = Number.parseInt(raw?.sortOrder ?? 0, 10);

  if (!variantName) {
    return { error: 'Variant name is required.' };
  }

  if (variantName.length > 60) {
    return { error: 'Variant name cannot exceed 60 characters.' };
  }

  if (!Number.isFinite(price) || price <= 0 || price > 100000) {
    return { error: 'Variant price must be greater than 0.' };
  }

  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999) {
    return { error: 'Invalid variant sort order.' };
  }

  return {
    variant: {
      variantName,
      price,
      isDefault: toBoolean(raw?.isDefault, false),
      isAvailable: toBoolean(raw?.isAvailable, true),
      sortOrder,
    },
  };
};

const validateVariantList = (rawVariants) => {
  if (!Array.isArray(rawVariants)) {
    return { error: 'variants must be an array.' };
  }

  if (rawVariants.length > 12) {
    return { error: 'Maximum 12 variants are allowed per product.' };
  }

  const names = new Set();
  const variants = [];
  let defaultCount = 0;

  for (let index = 0; index < rawVariants.length; index += 1) {
    const validation = validateVariantPayload({
      ...rawVariants[index],
      sortOrder: index,
    });

    if (validation.error) {
      return {
        error: `Variant ${index + 1}: ${validation.error}`,
      };
    }

    const variant = validation.variant;
    const key = variant.variantName.toLowerCase();

    if (names.has(key)) {
      return {
        error: `Duplicate variant "${variant.variantName}".`,
      };
    }

    names.add(key);

    if (variant.isDefault) {
      defaultCount += 1;
    }

    variants.push(variant);
  }

  if (defaultCount > 1) {
    return { error: 'Only one default variant is allowed.' };
  }

  if (variants.length > 0 && defaultCount === 0) {
    variants[0].isDefault = true;
  }

  return { variants };
};

const getProduct = async (pool, productId) => {
  const result = await pool
    .request()
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT
        ProductId,
        Name,
        Description,
        Price,
        Category,
        ImageUrl,
        IsAvailable
      FROM ${TABLES.products}
      WHERE ProductId = @ProductId
    `);

  return result.recordset[0] || null;
};

const syncProductPriceToDefaultVariant = async (
  transaction,
  productId,
) => {
  const request = new sql.Request(transaction);

  const result = await request
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT TOP 1 Price
      FROM ${TABLES.variants}
      WHERE ProductId = @ProductId
        AND IsDefault = 1
      ORDER BY VariantId
    `);

  if (result.recordset.length === 0) {
    return;
  }

  await new sql.Request(transaction)
    .input('ProductId', sql.Int, productId)
    .input('Price', sql.Decimal(10, 2), Number(result.recordset[0].Price))
    .query(`
      UPDATE ${TABLES.products}
      SET
        Price = @Price,
        UpdatedAt = GETDATE()
      WHERE ProductId = @ProductId
    `);
};

const getProductVariantsAdmin = async (req, res) => {
  try {
    const productId = parsePositiveInt(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const pool = await poolPromise;
    const product = await getProduct(pool, productId);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    const result = await pool
      .request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT
          VariantId,
          ProductId,
          VariantName,
          Price,
          IsDefault,
          IsAvailable,
          SortOrder,
          CreatedAt,
          UpdatedAt
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
        ORDER BY SortOrder, VariantId
      `);

    return res.status(200).json({
      success: true,
      product,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Admin get product variants error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to load product variants.',
    });
  }
};

const createProductVariantAdmin = async (req, res) => {
  const productId = parsePositiveInt(req.params.productId);

  if (!productId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product id.',
    });
  }

  const validation = validateVariantPayload(req.body);

  if (validation.error) {
    return res.status(400).json({
      success: false,
      message: validation.error,
    });
  }

  const pool = await poolPromise;
  const product = await getProduct(pool, productId);

  if (!product) {
    return res.status(404).json({
      success: false,
      message: 'Product not found.',
    });
  }

  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const existing = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT COUNT(*) AS VariantCount,
               SUM(CASE WHEN IsDefault = 1 THEN 1 ELSE 0 END) AS DefaultCount
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
      `);

    const variantCount = Number(existing.recordset[0].VariantCount || 0);

    if (variantCount >= 12) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Maximum 12 variants are allowed per product.',
      });
    }

    const variant = validation.variant;
    const shouldBeDefault =
      variant.isDefault || Number(existing.recordset[0].DefaultCount || 0) === 0;

    if (shouldBeDefault) {
      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .query(`
          UPDATE ${TABLES.variants}
          SET
            IsDefault = 0,
            UpdatedAt = GETDATE()
          WHERE ProductId = @ProductId
            AND IsDefault = 1
        `);
    }

    const result = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantName', sql.NVarChar(60), variant.variantName)
      .input('Price', sql.Decimal(10, 2), variant.price)
      .input('IsDefault', sql.Bit, shouldBeDefault)
      .input('IsAvailable', sql.Bit, variant.isAvailable)
      .input('SortOrder', sql.Int, variant.sortOrder)
      .query(`
        INSERT INTO ${TABLES.variants} (
          ProductId,
          VariantName,
          Price,
          IsDefault,
          IsAvailable,
          SortOrder,
          CreatedAt
        )
        OUTPUT
          INSERTED.VariantId,
          INSERTED.ProductId,
          INSERTED.VariantName,
          INSERTED.Price,
          INSERTED.IsDefault,
          INSERTED.IsAvailable,
          INSERTED.SortOrder,
          INSERTED.CreatedAt,
          INSERTED.UpdatedAt
        VALUES (
          @ProductId,
          @VariantName,
          @Price,
          @IsDefault,
          @IsAvailable,
          @SortOrder,
          GETDATE()
        )
      `);

    if (shouldBeDefault) {
      await syncProductPriceToDefaultVariant(transaction, productId);
    }

    await transaction.commit();
    invalidateProductCaches(productId);

    return res.status(201).json({
      success: true,
      message: 'Product variant added successfully.',
      data: result.recordset[0],
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    if (error?.number === 2601 || error?.number === 2627) {
      return res.status(409).json({
        success: false,
        message: 'This variant name already exists for the product.',
      });
    }

    console.error('Admin create product variant error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to add product variant.',
    });
  }
};

const updateProductVariantAdmin = async (req, res) => {
  const productId = parsePositiveInt(req.params.productId);
  const variantId = parsePositiveInt(req.params.variantId);

  if (!productId || !variantId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product or variant id.',
    });
  }

  const validation = validateVariantPayload(req.body);

  if (validation.error) {
    return res.status(400).json({
      success: false,
      message: validation.error,
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const existing = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantId', sql.Int, variantId)
      .query(`
        SELECT TOP 1
          VariantId,
          IsDefault
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId
      `);

    if (existing.recordset.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Product variant not found.',
      });
    }

    const variant = validation.variant;

    if (variant.isDefault) {
      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('VariantId', sql.Int, variantId)
        .query(`
          UPDATE ${TABLES.variants}
          SET
            IsDefault = 0,
            UpdatedAt = GETDATE()
          WHERE ProductId = @ProductId
            AND VariantId <> @VariantId
            AND IsDefault = 1
        `);
    }

    const result = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantId', sql.Int, variantId)
      .input('VariantName', sql.NVarChar(60), variant.variantName)
      .input('Price', sql.Decimal(10, 2), variant.price)
      .input('IsDefault', sql.Bit, variant.isDefault)
      .input('IsAvailable', sql.Bit, variant.isAvailable)
      .input('SortOrder', sql.Int, variant.sortOrder)
      .query(`
        UPDATE ${TABLES.variants}
        SET
          VariantName = @VariantName,
          Price = @Price,
          IsDefault = @IsDefault,
          IsAvailable = @IsAvailable,
          SortOrder = @SortOrder,
          UpdatedAt = GETDATE()
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId;

        SELECT TOP 1
          VariantId,
          ProductId,
          VariantName,
          Price,
          IsDefault,
          IsAvailable,
          SortOrder,
          CreatedAt,
          UpdatedAt
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId;
      `);

    const defaultResult = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT COUNT(*) AS DefaultCount
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND IsDefault = 1
      `);

    if (Number(defaultResult.recordset[0].DefaultCount || 0) === 0) {
      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .query(`
          ;WITH Preferred AS (
            SELECT TOP 1 VariantId
            FROM ${TABLES.variants}
            WHERE ProductId = @ProductId
            ORDER BY
              CASE WHEN IsAvailable = 1 THEN 0 ELSE 1 END,
              SortOrder,
              VariantId
          )
          UPDATE v
          SET
            IsDefault = 1,
            UpdatedAt = GETDATE()
          FROM ${TABLES.variants} v
          INNER JOIN Preferred p
            ON p.VariantId = v.VariantId;
        `);
    }

    await syncProductPriceToDefaultVariant(transaction, productId);

    await transaction.commit();
    invalidateProductCaches(productId);

    return res.status(200).json({
      success: true,
      message: 'Product variant updated successfully.',
      data: result.recordset[0],
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    if (error?.number === 2601 || error?.number === 2627) {
      return res.status(409).json({
        success: false,
        message: 'This variant name already exists for the product.',
      });
    }

    console.error('Admin update product variant error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to update product variant.',
    });
  }
};

const toggleProductVariantAvailabilityAdmin = async (req, res) => {
  const productId = parsePositiveInt(req.params.productId);
  const variantId = parsePositiveInt(req.params.variantId);

  if (!productId || !variantId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product or variant id.',
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const result = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantId', sql.Int, variantId)
      .query(`
        UPDATE ${TABLES.variants}
        SET
          IsAvailable = CASE WHEN IsAvailable = 1 THEN 0 ELSE 1 END,
          UpdatedAt = GETDATE()
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId;

        SELECT TOP 1
          VariantId,
          IsAvailable,
          IsDefault
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId;
      `);

    if (result.recordset.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Product variant not found.',
      });
    }

    const changed = result.recordset[0];

    if (!Boolean(changed.IsAvailable) && Boolean(changed.IsDefault)) {
      const replacement = await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('VariantId', sql.Int, variantId)
        .query(`
          SELECT TOP 1 VariantId
          FROM ${TABLES.variants}
          WHERE ProductId = @ProductId
            AND VariantId <> @VariantId
            AND IsAvailable = 1
          ORDER BY SortOrder, VariantId
        `);

      if (replacement.recordset.length > 0) {
        const replacementId = Number(replacement.recordset[0].VariantId);

        await new sql.Request(transaction)
          .input('ProductId', sql.Int, productId)
          .input('OldVariantId', sql.Int, variantId)
          .input('NewVariantId', sql.Int, replacementId)
          .query(`
            UPDATE ${TABLES.variants}
            SET IsDefault = 0, UpdatedAt = GETDATE()
            WHERE ProductId = @ProductId
              AND VariantId = @OldVariantId;

            UPDATE ${TABLES.variants}
            SET IsDefault = 1, UpdatedAt = GETDATE()
            WHERE ProductId = @ProductId
              AND VariantId = @NewVariantId;
          `);
      }
    }

    await syncProductPriceToDefaultVariant(transaction, productId);

    await transaction.commit();
    invalidateProductCaches(productId);

    return res.status(200).json({
      success: true,
      message: Boolean(changed.IsAvailable)
        ? 'Variant is now available.'
        : 'Variant is now unavailable.',
      isAvailable: Boolean(changed.IsAvailable),
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error('Admin toggle product variant error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to update variant availability.',
    });
  }
};

const deleteProductVariantAdmin = async (req, res) => {
  const productId = parsePositiveInt(req.params.productId);
  const variantId = parsePositiveInt(req.params.variantId);

  if (!productId || !variantId) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product or variant id.',
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const existing = await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantId', sql.Int, variantId)
      .query(`
        SELECT TOP 1 IsDefault
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId
      `);

    if (existing.recordset.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Product variant not found.',
      });
    }

    const wasDefault = Boolean(existing.recordset[0].IsDefault);

    await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .input('VariantId', sql.Int, variantId)
      .query(`
        DELETE FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
          AND VariantId = @VariantId
      `);

    if (wasDefault) {
      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .query(`
          ;WITH Preferred AS (
            SELECT TOP 1 VariantId
            FROM ${TABLES.variants}
            WHERE ProductId = @ProductId
            ORDER BY
              CASE WHEN IsAvailable = 1 THEN 0 ELSE 1 END,
              SortOrder,
              VariantId
          )
          UPDATE v
          SET
            IsDefault = 1,
            UpdatedAt = GETDATE()
          FROM ${TABLES.variants} v
          INNER JOIN Preferred p
            ON p.VariantId = v.VariantId;
        `);

      await syncProductPriceToDefaultVariant(transaction, productId);
    }

    await transaction.commit();
    invalidateProductCaches(productId);

    return res.status(200).json({
      success: true,
      message: 'Product variant deleted successfully.',
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error('Admin delete product variant error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to delete product variant.',
    });
  }
};

const createProductWithVariantsAdmin = async (req, res) => {
  const name = cleanText(req.body?.name);
  const description = cleanText(req.body?.description) || null;
  const category = cleanText(req.body?.category);
  const imageUrl = cleanText(req.body?.imageUrl) || null;
  const isAvailable = toBoolean(req.body?.isAvailable, true);
  const fallbackPrice = Number(req.body?.price);

  if (!name || name.length > 100) {
    return res.status(400).json({
      success: false,
      message: 'Valid product name is required.',
    });
  }

  if (!category || category.length > 50) {
    return res.status(400).json({
      success: false,
      message: 'Valid category is required.',
    });
  }

  const validation = validateVariantList(req.body?.variants ?? []);

  if (validation.error) {
    return res.status(400).json({
      success: false,
      message: validation.error,
    });
  }

  const variants = validation.variants;

  if (
    variants.length === 0 &&
    (!Number.isFinite(fallbackPrice) || fallbackPrice <= 0)
  ) {
    return res.status(400).json({
      success: false,
      message: 'Product price must be greater than 0.',
    });
  }

  const defaultVariant = variants.find((variant) => variant.isDefault);
  const productPrice = defaultVariant ? defaultVariant.price : fallbackPrice;

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const categoryResult = await new sql.Request(transaction)
      .input('CategoryName', sql.NVarChar(50), category)
      .query(`
        SELECT TOP 1 CategoryId
        FROM ${TABLES.categories}
        WHERE LOWER(LTRIM(RTRIM(CategoryName))) =
              LOWER(LTRIM(RTRIM(@CategoryName)))
      `);

    if (categoryResult.recordset.length === 0) {
      await transaction.rollback();
      return res.status(400).json({
        success: false,
        message: 'Selected category does not exist.',
      });
    }

    const productResult = await new sql.Request(transaction)
      .input('Name', sql.NVarChar(100), name)
      .input('Description', sql.NVarChar(500), description)
      .input('Price', sql.Decimal(10, 2), productPrice)
      .input('Category', sql.NVarChar(50), category)
      .input('ImageUrl', sql.NVarChar(500), imageUrl)
      .input('IsAvailable', sql.Bit, isAvailable)
      .query(`
        INSERT INTO ${TABLES.products} (
          Name,
          Description,
          Price,
          Category,
          ImageUrl,
          IsAvailable,
          CreatedAt
        )
        OUTPUT INSERTED.ProductId
        VALUES (
          @Name,
          @Description,
          @Price,
          @Category,
          @ImageUrl,
          @IsAvailable,
          GETDATE()
        )
      `);

    const productId = Number(productResult.recordset[0].ProductId);

    for (let index = 0; index < variants.length; index += 1) {
      const variant = variants[index];

      await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('VariantName', sql.NVarChar(60), variant.variantName)
        .input('Price', sql.Decimal(10, 2), variant.price)
        .input('IsDefault', sql.Bit, variant.isDefault)
        .input('IsAvailable', sql.Bit, variant.isAvailable)
        .input('SortOrder', sql.Int, index)
        .query(`
          INSERT INTO ${TABLES.variants} (
            ProductId,
            VariantName,
            Price,
            IsDefault,
            IsAvailable,
            SortOrder,
            CreatedAt
          )
          VALUES (
            @ProductId,
            @VariantName,
            @Price,
            @IsDefault,
            @IsAvailable,
            @SortOrder,
            GETDATE()
          )
        `);
    }

    await transaction.commit();
    invalidateProductCaches(productId);

    return res.status(201).json({
      success: true,
      message: variants.length > 0
        ? 'Product and variants added successfully.'
        : 'Product added successfully.',
      productId,
      variantCount: variants.length,
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    if (error?.number === 2601 || error?.number === 2627) {
      return res.status(409).json({
        success: false,
        message: 'Duplicate product variant name.',
      });
    }

    console.error('Admin create product with variants error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to create product and variants.',
    });
  }
};

module.exports = {
  getProductVariantsAdmin,
  createProductVariantAdmin,
  updateProductVariantAdmin,
  toggleProductVariantAvailabilityAdmin,
  deleteProductVariantAdmin,
  createProductWithVariantsAdmin,
};
