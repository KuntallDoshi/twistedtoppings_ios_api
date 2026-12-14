const { poolPromise, sql } = require('../../config/db');

const {
  sendContactEnquiryMail,
} = require('../../services/contactMailService');


// ============================================================
// POST /api/v1/public/contact
// ============================================================

const submitContactEnquiry = async (
  req,
  res
) => {
  try {
    const name =
      String(req.body.name || '').trim();

    const phone =
      String(req.body.phone || '').trim();

    const email =
      String(req.body.email || '').trim();

    const message =
      String(req.body.message || '').trim();


    // ========================================================
    // VALIDATION
    // ========================================================

    if (name.length < 2) {
      return res.status(400).json({
        success: false,
        message:
          'Please enter at least 2 characters for name.',
      });
    }


    if (
      !/^[0-9+\-\s()]{10,20}$/.test(phone)
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Please enter a valid phone number.',
      });
    }


    const emailRegex =
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    if (!emailRegex.test(email)) {
      return res.status(400).json({
        success: false,
        message:
          'Please enter a valid email address.',
      });
    }


    if (message.length < 10) {
      return res.status(400).json({
        success: false,
        message:
          'Please enter at least 10 characters in message.',
      });
    }


    if (name.length > 100) {
      return res.status(400).json({
        success: false,
        message:
          'Name is too long.',
      });
    }


    if (email.length > 150) {
      return res.status(400).json({
        success: false,
        message:
          'Email is too long.',
      });
    }


    // ========================================================
    // SAVE TO DATABASE FIRST
    // ========================================================

    const pool =
      await poolPromise;

    const insertResult =
      await pool
        .request()

        .input(
          'Name',
          sql.NVarChar(100),
          name
        )

        .input(
          'Phone',
          sql.NVarChar(20),
          phone
        )

        .input(
          'Email',
          sql.NVarChar(150),
          email
        )

        .input(
          'Message',
          sql.NVarChar(sql.MAX),
          message
        )

        .query(`
          INSERT INTO
            [TwistedToppings_app].[WebsiteContactEnquiries]
          (
            Name,
            Phone,
            Email,
            Message,
            IsEmailSent
          )

          OUTPUT
            INSERTED.ContactId,
            INSERTED.CreatedAt

          VALUES
          (
            @Name,
            @Phone,
            @Email,
            @Message,
            0
          );
        `);


    const inserted =
      insertResult.recordset[0];


    // ========================================================
    // SEND EMAIL
    // ========================================================

    let emailSent = false;

    try {
      await sendContactEnquiryMail({
        name,
        phone,
        email,
        message,
      });

      emailSent = true;

      await pool
        .request()

        .input(
          'ContactId',
          sql.Int,
          inserted.ContactId
        )

        .query(`
          UPDATE
            [TwistedToppings_app].[WebsiteContactEnquiries]

          SET
            IsEmailSent = 1

          WHERE
            ContactId = @ContactId;
        `);
    } catch (mailError) {
      console.error(
        'CONTACT EMAIL ERROR:',
        mailError
      );

      // Do not delete enquiry.
      // DB save already succeeded.
    }


    // ========================================================
    // RESPONSE
    // ========================================================

    return res.status(201).json({
      success: true,

      message:
        'Thank you. Your enquiry has been submitted successfully.',

      data: {
        contactId:
          inserted.ContactId,

        emailSent,
      },
    });
  } catch (error) {
    console.error(
      'SUBMIT CONTACT ENQUIRY ERROR:',
      error
    );

    return res.status(500).json({
      success: false,
      message:
        'Unable to submit your enquiry. Please try again.',
    });
  }
};


module.exports = {
  submitContactEnquiry,
};