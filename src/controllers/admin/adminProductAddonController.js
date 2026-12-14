
const { poolPromise, sql } = require('../../config/db');
const {
  invalidateProductAddonCache,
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

const cleanText = (value) =>
  typeof value === 'string' ? value.trim() : '';

const productExists = async (pool, productId) => {
  const result = await pool.request()
    .input('ProductId', sql.Int, productId)
    .query(`
      SELECT ProductId, Name, Category, Price, ImageUrl, IsAvailable
      FROM ${TABLES.products}
      WHERE ProductId = @ProductId
    `);

  return result.recordset[0] || null;
};

const validateGroups = (rawGroups) => {
  if (!Array.isArray(rawGroups)) {
    return { error: 'groups must be an array.' };
  }

  if (rawGroups.length > 12) {
    return { error: 'Maximum 12 add-on groups are allowed per product.' };
  }

  const groups = [];
  const groupNames = new Set();

  for (let g = 0; g < rawGroups.length; g += 1) {
    const raw = rawGroups[g] || {};
    const groupName = cleanText(raw.groupName);

    if (!groupName) {
      return { error: `Group ${g + 1}: groupName is required.` };
    }
    if (groupName.length > 100) {
      return { error: `Group "${groupName}" is too long.` };
    }

    const groupKey = groupName.toLowerCase();
    if (groupNames.has(groupKey)) {
      return { error: `Duplicate group "${groupName}".` };
    }
    groupNames.add(groupKey);

    const minSelect = Number.parseInt(raw.minSelect, 10);
    const maxSelect = Number.parseInt(raw.maxSelect, 10);

    if (!Number.isInteger(minSelect) || minSelect < 0) {
      return { error: `Group "${groupName}": invalid minSelect.` };
    }
    if (!Number.isInteger(maxSelect) || maxSelect < 1 || maxSelect > 20) {
      return { error: `Group "${groupName}": maxSelect must be 1-20.` };
    }
    if (minSelect > maxSelect) {
      return { error: `Group "${groupName}": minSelect cannot exceed maxSelect.` };
    }

    const isRequired =
      typeof raw.isRequired === 'boolean'
        ? raw.isRequired
        : minSelect > 0;

    if (isRequired && minSelect === 0) {
      return { error: `Group "${groupName}": required group needs minSelect >= 1.` };
    }
    if (!isRequired && minSelect > 0) {
      return { error: `Group "${groupName}": minSelect > 0 makes it required.` };
    }

    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      return { error: `Group "${groupName}": add at least one item.` };
    }
    if (raw.items.length > 40) {
      return { error: `Group "${groupName}": maximum 40 items allowed.` };
    }
    if (maxSelect > raw.items.length) {
      return { error: `Group "${groupName}": maxSelect exceeds item count.` };
    }

    const itemNames = new Set();
    const items = [];
    let availableCount = 0;

    for (let i = 0; i < raw.items.length; i += 1) {
      const rawItem = raw.items[i] || {};
      const name = cleanText(rawItem.name);
      const price = Number(rawItem.price);

      if (!name) {
        return { error: `Group "${groupName}", item ${i + 1}: name required.` };
      }
      if (name.length > 100) {
        return { error: `Add-on "${name}" is too long.` };
      }

      const itemKey = name.toLowerCase();
      if (itemNames.has(itemKey)) {
        return { error: `Duplicate item "${name}" inside "${groupName}".` };
      }
      itemNames.add(itemKey);

      if (!Number.isFinite(price) || price < 0 || price > 100000) {
        return { error: `Add-on "${name}": invalid price.` };
      }

      const imageUrl = cleanText(rawItem.imageUrl) || null;
      if (imageUrl && imageUrl.length > 500) {
        return { error: `Add-on "${name}": image URL too long.` };
      }

      const isAvailable =
        typeof rawItem.isAvailable === 'boolean'
          ? rawItem.isAvailable
          : true;

      if (isAvailable) availableCount += 1;

      items.push({
        name,
        price,
        imageUrl,
        isAvailable,
        sortOrder: i,
      });
    }

    const isActive =
      typeof raw.isActive === 'boolean' ? raw.isActive : true;

    if (isActive && minSelect > availableCount) {
      return {
        error:
          `Group "${groupName}" requires ${minSelect} selection(s), but only ${availableCount} item(s) are available.`,
      };
    }

    groups.push({
      groupName,
      minSelect,
      maxSelect,
      isRequired,
      isActive,
      sortOrder: g,
      items,
    });
  }

  return { groups };
};

const combine = (groups, items) => {
  const itemMap = new Map();

  for (const item of items) {
    const id = Number(item.AddonGroupId);
    if (!itemMap.has(id)) itemMap.set(id, []);
    itemMap.get(id).push(item);
  }

  return groups.map((group) => ({
    ...group,
    IsRequired: Boolean(group.IsRequired),
    IsActive: Boolean(group.IsActive),
    Items: itemMap.get(Number(group.AddonGroupId)) || [],
  }));
};

const getProductAddonsAdmin = async (req, res) => {
  try {
    const productId = parsePositiveInt(req.params.productId);
    if (!productId) {
      return res.status(400).json({ success: false, message: 'Invalid product id.' });
    }

    const pool = await poolPromise;
    const product = await productExists(pool, productId);

    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found.' });
    }

    const groups = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT AddonGroupId, ProductId, GroupName, MinSelect, MaxSelect,
               IsRequired, SortOrder, IsActive, CreatedAt, UpdatedAt
        FROM ${TABLES.groups}
        WHERE ProductId = @ProductId
        ORDER BY SortOrder, AddonGroupId
      `);

    const items = await pool.request()
      .input('ProductId', sql.Int, productId)
      .query(`
        SELECT i.AddonItemId, i.AddonGroupId, i.Name, i.Price, i.ImageUrl,
               i.IsAvailable, i.SortOrder, i.CreatedAt, i.UpdatedAt
        FROM ${TABLES.items} i
        INNER JOIN ${TABLES.groups} g
          ON g.AddonGroupId = i.AddonGroupId
        WHERE g.ProductId = @ProductId
        ORDER BY g.SortOrder, i.SortOrder, i.AddonItemId
      `);

    return res.status(200).json({
      success: true,
      product,
      data: combine(groups.recordset, items.recordset),
    });
  } catch (error) {
    console.error('Admin get product add-ons error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load product add-ons.',
    });
  }
};

const saveProductAddonsAdmin = async (req, res) => {
  const productId = parsePositiveInt(req.params.productId);
  if (!productId) {
    return res.status(400).json({ success: false, message: 'Invalid product id.' });
  }

  const validation = validateGroups(req.body.groups);
  if (validation.error) {
    return res.status(400).json({ success: false, message: validation.error });
  }

  const pool = await poolPromise;
  const product = await productExists(pool, productId);

  if (!product) {
    return res.status(404).json({ success: false, message: 'Product not found.' });
  }

  const transaction = new sql.Transaction(pool);

  try {
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    await new sql.Request(transaction)
      .input('ProductId', sql.Int, productId)
      .query(`
        DELETE i
        FROM ${TABLES.items} i
        INNER JOIN ${TABLES.groups} g
          ON g.AddonGroupId = i.AddonGroupId
        WHERE g.ProductId = @ProductId;

        DELETE FROM ${TABLES.groups}
        WHERE ProductId = @ProductId;
      `);

    for (let g = 0; g < validation.groups.length; g += 1) {
      const group = validation.groups[g];

      const groupResult = await new sql.Request(transaction)
        .input('ProductId', sql.Int, productId)
        .input('GroupName', sql.NVarChar(100), group.groupName)
        .input('MinSelect', sql.Int, group.minSelect)
        .input('MaxSelect', sql.Int, group.maxSelect)
        .input('IsRequired', sql.Bit, group.isRequired)
        .input('SortOrder', sql.Int, g)
        .input('IsActive', sql.Bit, group.isActive)
        .query(`
          INSERT INTO ${TABLES.groups}
            (ProductId, GroupName, MinSelect, MaxSelect, IsRequired,
             SortOrder, IsActive, CreatedAt)
          OUTPUT INSERTED.AddonGroupId
          VALUES
            (@ProductId, @GroupName, @MinSelect, @MaxSelect, @IsRequired,
             @SortOrder, @IsActive, GETDATE())
        `);

      const addonGroupId = Number(groupResult.recordset[0].AddonGroupId);

      for (let i = 0; i < group.items.length; i += 1) {
        const item = group.items[i];

        await new sql.Request(transaction)
          .input('AddonGroupId', sql.Int, addonGroupId)
          .input('Name', sql.NVarChar(100), item.name)
          .input('Price', sql.Decimal(10, 2), item.price)
          .input('ImageUrl', sql.NVarChar(500), item.imageUrl)
          .input('IsAvailable', sql.Bit, item.isAvailable)
          .input('SortOrder', sql.Int, i)
          .query(`
            INSERT INTO ${TABLES.items}
              (AddonGroupId, Name, Price, ImageUrl, IsAvailable,
               SortOrder, CreatedAt)
            VALUES
              (@AddonGroupId, @Name, @Price, @ImageUrl, @IsAvailable,
               @SortOrder, GETDATE())
          `);
      }
    }

    await transaction.commit();
    invalidateProductAddonCache(productId);

    return res.status(200).json({
      success: true,
      message: 'Product add-ons saved successfully.',
      groupCount: validation.groups.length,
      itemCount: validation.groups.reduce(
        (sum, group) => sum + group.items.length,
        0
      ),
    });
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {}

    console.error('Admin save product add-ons error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to save product add-ons.',
    });
  }
};

module.exports = {
  getProductAddonsAdmin,
  saveProductAddonsAdmin,
};
