const { poolPromise, sql } = require('../../config/db');
const appCache = require('../../config/cache');
const {
  invalidateProductAddonCache,
} = require('../../utils/productAddonCache');

const MENU_CACHE_KEY = 'user_products_menu';

const invalidateMenuCache = () => {
  if (appCache.has(MENU_CACHE_KEY)) {
    appCache.del(MENU_CACHE_KEY);
  }
};

const cleanText = (value) =>
  typeof value === 'string' ? value.trim() : '';

const parseProductId = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const validateProductPayload = ({ name, price, category }) => {
  const cleanName = cleanText(name);
  const cleanCategory = cleanText(category);
  const numericPrice = Number(price);

  if (!cleanName) return 'Product name is required.';
  if (cleanName.length > 100) return 'Product name cannot exceed 100 characters.';
  if (!cleanCategory) return 'Category is required.';
  if (cleanCategory.length > 50) return 'Category cannot exceed 50 characters.';
  if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
    return 'Price must be greater than 0.';
  }

  return null;
};

const ensureCategoryExists = async (pool, categoryName) => {
  const result = await pool.request()
    .input('CategoryName', sql.NVarChar(50), categoryName)
    .query(`
      SELECT TOP 1 CategoryId
      FROM Categories
      WHERE LOWER(LTRIM(RTRIM(CategoryName))) =
            LOWER(LTRIM(RTRIM(@CategoryName)))
    `);

  return result.recordset.length > 0;
};

const getAdminProducts = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        ProductId,
        Name,
        Description,
        Price,
        Category,
        ImageUrl,
        IsAvailable,
        CreatedAt,
        UpdatedAt
      FROM Products
      ORDER BY Category ASC, Name ASC
    `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Error fetching admin products:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve products.',
    });
  }
};

const addProduct = async (req, res) => {
  try {
    const {
      name,
      description,
      price,
      category,
      imageUrl,
      isAvailable,
    } = req.body;

    const validationError = validateProductPayload({
      name,
      price,
      category,
    });

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const cleanName = cleanText(name);
    const cleanCategory = cleanText(category);
    const cleanDescription = cleanText(description) || null;
    const cleanImageUrl = cleanText(imageUrl) || null;
    const numericPrice = Number(price);

    const pool = await poolPromise;

    if (!(await ensureCategoryExists(pool, cleanCategory))) {
      return res.status(400).json({
        success: false,
        message: 'Selected category does not exist.',
      });
    }

    const result = await pool.request()
      .input('Name', sql.NVarChar(100), cleanName)
      .input('Description', sql.NVarChar(500), cleanDescription)
      .input('Price', sql.Decimal(10, 2), numericPrice)
      .input('Category', sql.NVarChar(50), cleanCategory)
      .input('ImageUrl', sql.NVarChar(500), cleanImageUrl)
      .input(
        'IsAvailable',
        sql.Bit,
        typeof isAvailable === 'boolean' ? isAvailable : true,
      )
      .query(`
        INSERT INTO Products (
          Name,
          Description,
          Price,
          Category,
          ImageUrl,
          IsAvailable,
          CreatedAt
        )
        VALUES (
          @Name,
          @Description,
          @Price,
          @Category,
          @ImageUrl,
          @IsAvailable,
          GETDATE()
        );

        SELECT CAST(SCOPE_IDENTITY() AS INT) AS ProductId;
      `);

    invalidateMenuCache();

    return res.status(201).json({
      success: true,
      message: 'Product added successfully.',
      productId: result.recordset[0].ProductId,
    });
  } catch (error) {
    console.error('Error adding product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add product.',
    });
  }
};

const updateProduct = async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const {
      name,
      description,
      price,
      category,
      imageUrl,
      isAvailable,
    } = req.body;

    const validationError = validateProductPayload({
      name,
      price,
      category,
    });

    if (validationError) {
      return res.status(400).json({
        success: false,
        message: validationError,
      });
    }

    const cleanName = cleanText(name);
    const cleanCategory = cleanText(category);
    const cleanDescription = cleanText(description) || null;
    const cleanImageUrl = cleanText(imageUrl) || null;
    const numericPrice = Number(price);

    if (typeof isAvailable !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'isAvailable must be true or false.',
      });
    }

    const pool = await poolPromise;

    if (!(await ensureCategoryExists(pool, cleanCategory))) {
      return res.status(400).json({
        success: false,
        message: 'Selected category does not exist.',
      });
    }

    const result = await pool.request()
      .input('ProductId', sql.Int, productId)
      .input('Name', sql.NVarChar(100), cleanName)
      .input('Description', sql.NVarChar(500), cleanDescription)
      .input('Price', sql.Decimal(10, 2), numericPrice)
      .input('Category', sql.NVarChar(50), cleanCategory)
      .input('ImageUrl', sql.NVarChar(500), cleanImageUrl)
      .input('IsAvailable', sql.Bit, isAvailable)
      .query(`
        UPDATE Products
        SET
          Name = @Name,
          Description = @Description,
          Price = @Price,
          Category = @Category,
          ImageUrl = @ImageUrl,
          IsAvailable = @IsAvailable,
          UpdatedAt = GETDATE()
        WHERE ProductId = @ProductId
      `);

    if (result.rowsAffected[0] === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    invalidateMenuCache();
    invalidateProductAddonCache(productId);

    return res.status(200).json({
      success: true,
      message: 'Product updated successfully.',
    });
  } catch (error) {
    console.error('Error updating product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update product.',
    });
  }
};

const toggleProductAvailability = async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        UPDATE Products
        SET
          IsAvailable = CASE WHEN ISNULL(IsAvailable, 1) = 1 THEN 0 ELSE 1 END,
          UpdatedAt = GETDATE()
        WHERE ProductId = @ProductId;

        SELECT IsAvailable
        FROM Products
        WHERE ProductId = @ProductId;
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    const newStatus = Boolean(result.recordset[0].IsAvailable);

    invalidateMenuCache();
    invalidateProductAddonCache(productId);

    return res.status(200).json({
      success: true,
      message: `Product is now ${newStatus ? 'Available' : 'Out of Stock'}.`,
      isAvailable: newStatus,
    });
  } catch (error) {
    console.error('Error toggling product status:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to toggle product status.',
    });
  }
};

const deleteProduct = async (req, res) => {
  try {
    const productId = parseProductId(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const pool = await poolPromise;

    const existsResult = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT ProductId
        FROM Products
        WHERE ProductId = @ProductId
      `);

    if (existsResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    // Preserve order history. If a product was used in an order,
    // mark it unavailable instead of deleting the referenced row.
    const usageResult = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT COUNT(*) AS UsageCount
        FROM OrderItems
        WHERE ProductId = @ProductId
      `);

    const usageCount = Number(usageResult.recordset[0]?.UsageCount || 0);

    if (usageCount > 0) {
      await pool.request()
        .input('ProductId', sql.Int, productId)
        .query(`
          UPDATE Products
          SET IsAvailable = 0,
              UpdatedAt = GETDATE()
          WHERE ProductId = @ProductId
        `);

      invalidateMenuCache();
      invalidateProductAddonCache(productId);

      return res.status(200).json({
        success: true,
        archived: true,
        message:
          'Product has order history, so it was archived as Out of Stock.',
      });
    }

    await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        DELETE FROM Products
        WHERE ProductId = @ProductId
      `);

    invalidateMenuCache();
    invalidateProductAddonCache(productId);

    return res.status(200).json({
      success: true,
      archived: false,
      message: 'Product deleted successfully.',
    });
  } catch (error) {
    console.error('Error deleting product:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete product.',
    });
  }
};

module.exports = {
  getAdminProducts,
  addProduct,
  updateProduct,
  toggleProductAvailability,
  deleteProduct,
};
