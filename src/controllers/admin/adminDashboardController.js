const { poolPromise, sql } = require('../../config/db');

const getDashboardStats = async (req, res) => {
  try {
    const pool = await poolPromise;

    // Helper function to safely execute queries without crashing the API
    const safeQuery = async (queryStr) => {
      try {
        const result = await pool.request().query(queryStr);
        return result.recordset[0];
      } catch (err) {
        console.warn(`Query skipped/table missing: ${err.message}`);
        return null;
      }
    };

    const menusRes = await safeQuery('SELECT COUNT(*) AS totalMenus FROM Products');
    const ordersRes = await safeQuery(`
      SELECT 
        COUNT(*) AS totalOrders,
        ISNULL(SUM(CASE WHEN Status = 'Delivered' THEN TotalAmount ELSE 0 END), 0) AS totalRevenue
      FROM Orders
      WHERE UPPER(ISNULL(PaymentMethod, '')) <> 'HDFC'
         OR UPPER(ISNULL(PaymentStatus, '')) = 'PAID'
    `);
    const usersRes = await safeQuery('SELECT COUNT(*) AS totalCustomers FROM Users');

    let statusRes = { recordset: [] };
    try {
      statusRes = await pool.request().query(`
        SELECT Status, COUNT(*) AS count
        FROM Orders
        WHERE UPPER(ISNULL(PaymentMethod, '')) <> 'HDFC'
           OR UPPER(ISNULL(PaymentStatus, '')) = 'PAID'
        GROUP BY Status
      `);
    } catch (e) {
      // Orders table might not exist yet
    }

    let monthlyRes = { recordset: [] };
    try {
      monthlyRes = await pool.request().query(`
        SELECT 
          MONTH(CreatedAt) AS monthNum,
          ISNULL(SUM(TotalAmount), 0) AS monthlyRevenue
        FROM Orders
        WHERE Status = 'Delivered'
          AND YEAR(CreatedAt) = YEAR(GETDATE())
          AND (
            UPPER(ISNULL(PaymentMethod, '')) <> 'HDFC'
            OR UPPER(ISNULL(PaymentStatus, '')) = 'PAID'
          )
        GROUP BY MONTH(CreatedAt)
      `);
    } catch (e) {
      // Orders table might not exist yet
    }

    // Process Status Counts
    const statusCounts = {
      Pending: 0,
      Preparing: 0,
      Dispatched: 0,
      OnWay: 0,
      Delivered: 0,
      Cancelled: 0
    };

    statusRes.recordset.forEach(row => {
      if (statusCounts[row.Status] !== undefined) {
        statusCounts[row.Status] = row.count;
      }
    });

    const onDelivery = statusCounts.Dispatched + statusCounts.OnWay + statusCounts.Preparing;
    const newOrders = statusCounts.Pending;

    // Process Monthly Chart Data (12 Months Array)
    const monthlyRevenueArray = Array(12).fill(0);
    monthlyRes.recordset.forEach(row => {
      monthlyRevenueArray[row.monthNum - 1] = parseFloat(row.monthlyRevenue);
    });

    return res.status(200).json({
      success: true,
      data: {
        totalMenus: menusRes?.totalMenus || 0,
        totalRevenue: parseFloat(ordersRes?.totalRevenue || 0),
        totalOrders: ordersRes?.totalOrders || 0,
        totalCustomers: usersRes?.totalCustomers || 0,
        ordersBreakdown: {
          newOrders,
          onDelivery,
          delivered: statusCounts.Delivered,
          cancelled: statusCounts.Cancelled
        },
        monthlyRevenue: monthlyRevenueArray
      }
    });

  } catch (error) {
    console.error('Error fetching dashboard stats:', error);
    return res.status(500).json({ success: false, message: 'Failed to retrieve dashboard analytics.' });
  }
};

module.exports = {
  getDashboardStats
};
