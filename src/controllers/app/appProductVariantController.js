const { poolPromise, sql } = require('../../config/db');

const TABLES = {
  products: '[TwistedToppings_app].[Products]',
  variants: '[TwistedToppings_app].[ProductVariants]',
};

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const getProductVariants = async (req, res) => {
  try {
    const productId = positiveInt(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const pool = await poolPromise;

    const productResult = await pool
      .request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT
          ProductId,
          Name,
          IsAvailable
        FROM ${TABLES.products}
        WHERE ProductId = @ProductId
      `);

    const product = productResult.recordset[0];

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    if (product.IsAvailable !== null && !Boolean(product.IsAvailable)) {
      return res.status(409).json({
        success: false,
        message: 'This product is currently unavailable.',
      });
    }

    const variantsResult = await pool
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
          SortOrder
        FROM ${TABLES.variants}
        WHERE ProductId = @ProductId
        ORDER BY
          CASE WHEN IsDefault = 1 THEN 0 ELSE 1 END,
          SortOrder ASC,
          VariantId ASC
      `);

    return res.status(200).json({
      success: true,
      productId,
      data: variantsResult.recordset.map((variant) => ({
        VariantId: variant.VariantId,
        ProductId: variant.ProductId,
        VariantName: variant.VariantName,
        Price: variant.Price,
        IsDefault: Boolean(variant.IsDefault),
        IsAvailable: Boolean(variant.IsAvailable),
        SortOrder: variant.SortOrder,
      })),
    });
  } catch (error) {
    console.error('Mobile product variants error:', error);

    if (
      error &&
      typeof error.message === 'string' &&
      error.message.includes("Invalid object name 'TwistedToppings_app.ProductVariants'")
    ) {
      return res.status(500).json({
        success: false,
        message:
          'Product variants table is missing. Run the ProductVariants SQL migration first.',
      });
    }

    return res.status(500).json({
      success: false,
      message: 'Failed to load product variants.',
    });
  }
};

module.exports = {
  getProductVariants,
};
