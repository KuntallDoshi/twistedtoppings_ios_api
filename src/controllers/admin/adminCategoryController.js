const { poolPromise, sql } = require('../../config/db');
const appCache = require('../../config/cache');

const MENU_CACHE_KEY = 'user_products_menu';

const invalidateMenuCache = () => {
  if (appCache.has(MENU_CACHE_KEY)) {
    appCache.del(MENU_CACHE_KEY);
  }
};

const cleanCategoryName = (value) => {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ');
};

const getCategories = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        c.CategoryId,
        c.CategoryName,
        c.ImageUrl,
        (
          SELECT COUNT(*)
          FROM Products p
          WHERE p.Category = c.CategoryName
        ) AS ProductCount
      FROM Categories c
      ORDER BY c.CategoryName ASC
    `);

    return res.status(200).json({
      success: true,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Get Categories Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load categories.',
    });
  }
};

const createCategory = async (req, res) => {
  try {
    const categoryName = cleanCategoryName(req.body.categoryName);
    const imageUrl =
      typeof req.body.imageUrl === 'string' && req.body.imageUrl.trim()
        ? req.body.imageUrl.trim()
        : null;

    if (!categoryName) {
      return res.status(400).json({
        success: false,
        message: 'Category name is required.',
      });
    }

    if (categoryName.length > 50) {
      return res.status(400).json({
        success: false,
        message: 'Category name cannot exceed 50 characters.',
      });
    }

    const pool = await poolPromise;

    const duplicate = await pool.request()
      .input('CategoryName', sql.NVarChar(50), categoryName)
      .query(`
        SELECT TOP 1 CategoryId
        FROM Categories
        WHERE LOWER(LTRIM(RTRIM(CategoryName))) =
              LOWER(LTRIM(RTRIM(@CategoryName)))
      `);

    if (duplicate.recordset.length > 0) {
      return res.status(409).json({
        success: false,
        message: 'A category with this name already exists.',
      });
    }

    const result = await pool.request()
      .input('CategoryName', sql.NVarChar(50), categoryName)
      .input('ImageUrl', sql.NVarChar(500), imageUrl)
      .query(`
        INSERT INTO Categories (CategoryName, ImageUrl)
        VALUES (@CategoryName, @ImageUrl);

        SELECT CAST(SCOPE_IDENTITY() AS INT) AS CategoryId;
      `);

    invalidateMenuCache();

    return res.status(201).json({
      success: true,
      message: 'Category added successfully.',
      categoryId: result.recordset[0].CategoryId,
    });
  } catch (error) {
    console.error('Create Category Error:', error);

    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({
        success: false,
        message: 'A category with this name already exists.',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Failed to add category.',
    });
  }
};

const updateCategory = async (req, res) => {
  const categoryId = Number.parseInt(req.params.id, 10);
  const categoryName = cleanCategoryName(req.body.categoryName);
  const imageUrl =
    typeof req.body.imageUrl === 'string' && req.body.imageUrl.trim()
      ? req.body.imageUrl.trim()
      : null;

  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return res.status(400).json({
      success: false,
      message: 'Invalid category id.',
    });
  }

  if (!categoryName) {
    return res.status(400).json({
      success: false,
      message: 'Category name is required.',
    });
  }

  if (categoryName.length > 50) {
    return res.status(400).json({
      success: false,
      message: 'Category name cannot exceed 50 characters.',
    });
  }

  const pool = await poolPromise;
  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin();

    const existingResult = await new sql.Request(transaction)
      .input('CategoryId', sql.Int, categoryId)
      .query(`
        SELECT CategoryId, CategoryName, ImageUrl
        FROM Categories WITH (UPDLOCK, ROWLOCK)
        WHERE CategoryId = @CategoryId
      `);

    if (existingResult.recordset.length === 0) {
      await transaction.rollback();
      return res.status(404).json({
        success: false,
        message: 'Category not found.',
      });
    }

    const existing = existingResult.recordset[0];

    const duplicateResult = await new sql.Request(transaction)
      .input('CategoryId', sql.Int, categoryId)
      .input('CategoryName', sql.NVarChar(50), categoryName)
      .query(`
        SELECT TOP 1 CategoryId
        FROM Categories
        WHERE CategoryId <> @CategoryId
          AND LOWER(LTRIM(RTRIM(CategoryName))) =
              LOWER(LTRIM(RTRIM(@CategoryName)))
      `);

    if (duplicateResult.recordset.length > 0) {
      await transaction.rollback();
      return res.status(409).json({
        success: false,
        message: 'A category with this name already exists.',
      });
    }

    // Products currently store the category name as text.
    // Rename product category values in the SAME transaction so the
    // category/product relationship remains consistent.
    await new sql.Request(transaction)
      .input('OldCategoryName', sql.NVarChar(50), existing.CategoryName)
      .input('NewCategoryName', sql.NVarChar(50), categoryName)
      .query(`
        UPDATE Products
        SET Category = @NewCategoryName,
            UpdatedAt = GETDATE()
        WHERE Category = @OldCategoryName
      `);

    await new sql.Request(transaction)
      .input('CategoryId', sql.Int, categoryId)
      .input('CategoryName', sql.NVarChar(50), categoryName)
      .input('ImageUrl', sql.NVarChar(500), imageUrl)
      .query(`
        UPDATE Categories
        SET CategoryName = @CategoryName,
            ImageUrl = @ImageUrl
        WHERE CategoryId = @CategoryId
      `);

    await transaction.commit();
    invalidateMenuCache();

    return res.status(200).json({
      success: true,
      message: 'Category updated successfully.',
      data: {
        categoryId,
        oldCategoryName: existing.CategoryName,
        categoryName,
        imageUrl,
      },
    });
  } catch (error) {
    try {
      if (transaction._aborted !== true) {
        await transaction.rollback();
      }
    } catch (_) {
      // Ignore rollback errors; original database error is more useful.
    }

    console.error('Update Category Error:', error);

    if (error.number === 2601 || error.number === 2627) {
      return res.status(409).json({
        success: false,
        message: 'A category with this name already exists.',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Failed to update category.',
    });
  }
};

const deleteCategory = async (req, res) => {
  try {
    const categoryId = Number.parseInt(req.params.id, 10);

    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category id.',
      });
    }

    const pool = await poolPromise;

    const categoryResult = await pool.request()
      .input('CategoryId', sql.Int, categoryId)
      .query(`
        SELECT
          c.CategoryId,
          c.CategoryName,
          (
            SELECT COUNT(*)
            FROM Products p
            WHERE p.Category = c.CategoryName
          ) AS ProductCount
        FROM Categories c
        WHERE c.CategoryId = @CategoryId
      `);

    if (categoryResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.',
      });
    }

    const category = categoryResult.recordset[0];
    const productCount = Number(category.ProductCount || 0);

    if (productCount > 0) {
      return res.status(409).json({
        success: false,
        message:
          `Cannot delete "${category.CategoryName}". ` +
          `${productCount} product${productCount === 1 ? '' : 's'} still use this category.`,
        productCount,
      });
    }

    const deleteResult = await pool.request()
      .input('CategoryId', sql.Int, categoryId)
      .query(`
        DELETE FROM Categories
        WHERE CategoryId = @CategoryId
      `);

    if (deleteResult.rowsAffected[0] === 0) {
      return res.status(404).json({
        success: false,
        message: 'Category not found.',
      });
    }

    invalidateMenuCache();

    return res.status(200).json({
      success: true,
      message: 'Category deleted successfully.',
    });
  } catch (error) {
    console.error('Delete Category Error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete category.',
    });
  }
};

module.exports = {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
};
