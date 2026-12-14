const { poolPromise, sql } = require('../../config/db');

/**
 * @route GET /api/v1/admin/corporate/inquiries
 */
const getInquiries = async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT InquiryId, CompanyName, ContactPerson, Email, MobileNo, EstimatedQuantity, EventDate, Message, Status, CreatedAt
      FROM CorporateInquiries
      ORDER BY CreatedAt DESC
    `);
    return res.status(200).json({ success: true, data: result.recordset });
  } catch (error) {
    console.error('Error fetching inquiries:', error);
    return res.status(500).json({ success: false, message: 'Failed to load inquiries' });
  }
};

/**
 * @route PATCH /api/v1/admin/corporate/inquiries/:id/status
 */
const updateInquiryStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    const pool = await poolPromise;
    await pool.request()
      .input('InquiryId', sql.Int, id)
      .input('Status', sql.NVarChar(20), status)
      .query('UPDATE CorporateInquiries SET Status = @Status WHERE InquiryId = @InquiryId');

    return res.status(200).json({ success: true, message: 'Status updated successfully' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to update status' });
  }
};

/**
 * @route GET /api/v1/admin/corporate/offers
 */
const getCorporateOffers = async (req, res) => {
  try {
    const pool = await poolPromise;
    const result = await pool.request().query(`
      SELECT OfferId, Title, DiscountPercentage, BannerUrl, TermsAndConditions, IsActive, CreatedAt
      FROM CorporateOffers
      ORDER BY CreatedAt DESC
    `);
    return res.status(200).json({ success: true, data: result.recordset });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to load offers' });
  }
};

/**
 * @route POST /api/v1/admin/corporate/offers
 */
const createCorporateOffer = async (req, res) => {
  try {
    const { title, discountPercentage, bannerUrl, termsAndConditions } = req.body;

    const pool = await poolPromise;
    await pool.request()
      .input('Title', sql.NVarChar(100), title)
      .input('DiscountPercentage', sql.Decimal(5,2), discountPercentage || 0)
      .input('BannerUrl', sql.NVarChar(500), bannerUrl || null)
      .input('TermsAndConditions', sql.NVarChar(2000), termsAndConditions || null)
      .query(`
        INSERT INTO CorporateOffers (Title, DiscountPercentage, BannerUrl, TermsAndConditions)
        VALUES (@Title, @DiscountPercentage, @BannerUrl, @TermsAndConditions)
      `);

    return res.status(201).json({ success: true, message: 'Corporate Offer published successfully' });
  } catch (error) {
    console.error('Error creating offer:', error);
    return res.status(500).json({ success: false, message: 'Failed to create offer' });
  }
};

/**
 * @route PATCH /api/v1/admin/corporate/offers/:id/toggle
 */
const toggleOfferStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const pool = await poolPromise;
    await pool.request()
      .input('OfferId', sql.Int, id)
      .query('UPDATE CorporateOffers SET IsActive = CASE WHEN IsActive = 1 THEN 0 ELSE 1 END WHERE OfferId = @OfferId');

    return res.status(200).json({ success: true, message: 'Offer status toggled' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to toggle offer' });
  }
};

module.exports = {
  getInquiries,
  updateInquiryStatus,
  getCorporateOffers,
  createCorporateOffer,
  toggleOfferStatus
};
