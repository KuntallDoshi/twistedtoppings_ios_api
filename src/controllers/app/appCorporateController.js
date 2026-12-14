const { poolPromise, sql } = require('../../config/db');

const cleanText = (value) =>
  typeof value === 'string' ? value.trim() : '';

const positiveInt = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const normalizeDate = (value) => {
  const text = cleanText(value);

  if (!text) return null;

  // Flutter sends YYYY-MM-DD.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return undefined;
  }

  const date = new Date(`${text}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  return date;
};

/**
 * Mobile App
 * GET /api/v1/app/corporate/offers
 *
 * Returns only active offers published by the existing Admin Corporate screen.
 */
const getActiveCorporateOffers = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        OfferId,
        Title,
        DiscountPercentage,
        BannerUrl,
        TermsAndConditions,
        IsActive,
        CreatedAt
      FROM CorporateOffers
      WHERE IsActive = 1
      ORDER BY CreatedAt DESC, OfferId DESC
    `);

    return res.status(200).json({
      success: true,
      count: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error('Mobile corporate offers error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to load corporate offers.',
    });
  }
};

/**
 * Mobile App
 * POST /api/v1/app/corporate/inquiries
 *
 * Body:
 * {
 *   userId: 1,
 *   companyName: "ABC Pvt Ltd",
 *   estimatedQuantity: 50,
 *   eventDate: "2026-09-10" | null,
 *   message: "Need assorted veg pizzas..." | null,
 *   offerId: 2 | null
 * }
 *
 * ContactPerson and MobileNo are always re-read from Users using userId.
 */
const createCorporateInquiry = async (req, res) => {
  try {
    const userId = positiveInt(req.body.userId);
    const companyName = cleanText(req.body.companyName);
    const estimatedQuantity = positiveInt(req.body.estimatedQuantity);
    const message = cleanText(req.body.message);
    const offerId = positiveInt(req.body.offerId);
    const eventDate = normalizeDate(req.body.eventDate);

    if (!userId) {
      return res.status(400).json({
        success: false,
        message: 'Valid logged-in user is required.',
      });
    }

    if (!companyName) {
      return res.status(400).json({
        success: false,
        message: 'Company name is required.',
      });
    }

    if (companyName.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Company name cannot exceed 100 characters.',
      });
    }

    if (!estimatedQuantity || estimatedQuantity > 100000) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid estimated quantity.',
      });
    }

    if (message.length > 1800) {
      return res.status(400).json({
        success: false,
        message: 'Requirements cannot exceed 1800 characters.',
      });
    }

    if (eventDate === undefined) {
      return res.status(400).json({
        success: false,
        message: 'Event date must be in YYYY-MM-DD format.',
      });
    }

    const pool = await poolPromise;

    // Do not trust Flutter for identity. Always use the registered Users row.
    const userResult = await pool.request()
      .input('UserId', sql.Int, userId)
      .query(`
        SELECT TOP 1
          UserId,
          Name,
          MobileNo
        FROM Users
        WHERE UserId = @UserId
      `);

    const user = userResult.recordset[0];

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Customer account was not found. Please login again.',
      });
    }

    let selectedOffer = null;

    if (offerId) {
      const offerResult = await pool.request()
        .input('OfferId', sql.Int, offerId)
        .query(`
          SELECT TOP 1
            OfferId,
            Title,
            DiscountPercentage
          FROM CorporateOffers
          WHERE OfferId = @OfferId
            AND IsActive = 1
        `);

      selectedOffer = offerResult.recordset[0] || null;

      if (!selectedOffer) {
        return res.status(409).json({
          success: false,
          message: 'The selected corporate offer is no longer active.',
        });
      }
    }

    // The current CorporateInquiries table has no OfferId column.
    // Preserve selected-offer context inside Message so Admin sees it without
    // requiring a schema migration.
    const messageParts = [];

    if (selectedOffer) {
      const discount = Number(selectedOffer.DiscountPercentage || 0);

      messageParts.push(
        `[Selected Corporate Offer: ${selectedOffer.Title}` +
          `${discount > 0 ? ` | ${discount}% OFF` : ''}]`
      );
    }

    if (message) {
      messageParts.push(message);
    }

    const storedMessage = messageParts.length > 0
      ? messageParts.join('\n\n').slice(0, 2000)
      : null;

    const insertResult = await pool.request()
      .input('CompanyName', sql.NVarChar(100), companyName)
      .input('ContactPerson', sql.NVarChar(100), user.Name || '')
      // Users currently has no email field; preserve compatibility with the
      // existing CorporateInquiries.Email column using an empty value.
      .input('Email', sql.NVarChar(150), '')
      .input('MobileNo', sql.NVarChar(15), user.MobileNo || '')
      .input('EstimatedQuantity', sql.Int, estimatedQuantity)
      .input('EventDate', sql.Date, eventDate)
      .input('Message', sql.NVarChar(2000), storedMessage)
      .input('Status', sql.NVarChar(20), 'Pending')
      .query(`
        INSERT INTO CorporateInquiries
        (
          CompanyName,
          ContactPerson,
          Email,
          MobileNo,
          EstimatedQuantity,
          EventDate,
          Message,
          Status,
          CreatedAt
        )
        OUTPUT
          INSERTED.InquiryId,
          INSERTED.CompanyName,
          INSERTED.ContactPerson,
          INSERTED.MobileNo,
          INSERTED.EstimatedQuantity,
          INSERTED.EventDate,
          INSERTED.Message,
          INSERTED.Status,
          INSERTED.CreatedAt
        VALUES
        (
          @CompanyName,
          @ContactPerson,
          @Email,
          @MobileNo,
          @EstimatedQuantity,
          @EventDate,
          @Message,
          @Status,
          GETDATE()
        )
      `);

    return res.status(201).json({
      success: true,
      message: 'Corporate inquiry submitted successfully.',
      data: {
        ...insertResult.recordset[0],
        SelectedOffer: selectedOffer
          ? {
              OfferId: selectedOffer.OfferId,
              Title: selectedOffer.Title,
              DiscountPercentage: Number(
                selectedOffer.DiscountPercentage || 0
              ),
            }
          : null,
      },
    });
  } catch (error) {
    console.error('Create mobile corporate inquiry error:', error);

    return res.status(500).json({
      success: false,
      message: 'Failed to submit corporate inquiry.',
    });
  }
};

module.exports = {
  getActiveCorporateOffers,
  createCorporateInquiry,
};
