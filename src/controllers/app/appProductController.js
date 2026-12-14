
const { poolPromise, sql } = require('../../config/db');
const {
  getProductAddonCache,
  setProductAddonCache,
} = require('../../utils/productAddonCache');

const TABLES = {
  products: '[TwistedToppings_app].[Products]',
  groups: '[TwistedToppings_app].[ProductAddonGroups]',
  items: '[TwistedToppings_app].[ProductAddonItems]',
};

const parsePositiveInt = (value) => {
  const id = Number.parseInt(value, 10);
  return Number.isInteger(id) && id > 0 ? id : null;
};

const getProductAddons = async (req, res) => {
  try {
    const productId = parsePositiveInt(req.params.productId);

    if (!productId) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product id.',
      });
    }

    const cached = getProductAddonCache(productId);
    if (cached) {
      return res.status(200).json({
        success: true,
        cached: true,
        productId,
        data: cached,
      });
    }

    const pool = await poolPromise;

    const productResult = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT ProductId, Name, IsAvailable
        FROM ${TABLES.products}
        WHERE ProductId = @ProductId
      `);

    if (productResult.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    const product = productResult.recordset[0];
    if (product.IsAvailable !== null && !Boolean(product.IsAvailable)) {
      return res.status(409).json({
        success: false,
        message: 'This product is currently unavailable.',
      });
    }

    const groupsResult = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT AddonGroupId, ProductId, GroupName, MinSelect, MaxSelect,
               IsRequired, SortOrder
        FROM ${TABLES.groups}
        WHERE ProductId = @ProductId
          AND IsActive = 1
        ORDER BY SortOrder, AddonGroupId
      `);

    if (groupsResult.recordset.length === 0) {
      setProductAddonCache(productId, []);
      return res.status(200).json({
        success: true,
        productId,
        data: [],
      });
    }

    const itemsResult = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT i.AddonItemId, i.AddonGroupId, i.Name, i.Price,
               i.ImageUrl, i.SortOrder
        FROM ${TABLES.items} i
        INNER JOIN ${TABLES.groups} g
          ON g.AddonGroupId = i.AddonGroupId
        WHERE g.ProductId = @ProductId
          AND g.IsActive = 1
          AND i.IsAvailable = 1
        ORDER BY g.SortOrder, i.SortOrder, i.AddonItemId
      `);

    const itemMap = new Map();

    for (const item of itemsResult.recordset) {
      const groupId = Number(item.AddonGroupId);
      if (!itemMap.has(groupId)) itemMap.set(groupId, []);

      itemMap.get(groupId).push({
        AddonItemId: item.AddonItemId,
        AddonGroupId: item.AddonGroupId,
        Name: item.Name,
        Price: item.Price,
        ImageUrl: item.ImageUrl,
        SortOrder: item.SortOrder,
      });
    }

    const groups = groupsResult.recordset
      .map((group) => ({
        AddonGroupId: group.AddonGroupId,
        ProductId: group.ProductId,
        GroupName: group.GroupName,
        MinSelect: group.MinSelect,
        MaxSelect: group.MaxSelect,
        IsRequired: Boolean(group.IsRequired),
        SortOrder: group.SortOrder,
        Items: itemMap.get(Number(group.AddonGroupId)) || [],
      }))
      .filter((group) => group.Items.length > 0);

    setProductAddonCache(productId, groups);

    return res.status(200).json({
      success: true,
      productId,
      data: groups,
    });
  } catch (error) {
    console.error('Mobile product add-ons error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load product add-ons.',
    });
  }
};

module.exports = { getProductAddons };
