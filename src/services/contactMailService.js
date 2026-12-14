const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',

  port: Number(process.env.SMTP_PORT || 587),

  secure:
    String(process.env.SMTP_SECURE)
      .toLowerCase() === 'true',

  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

const sendContactEnquiryMail = async ({
  name,
  phone,
  email,
  message,
}) => {
  const receiver =
    process.env.CONTACT_RECEIVER_EMAIL ||
    'infomaulikevents@gmail.com';

  const subject =
    `New Website Contact Enquiry - ${name}`;

  const html = `
    <div
      style="
        font-family: Arial, sans-serif;
        max-width: 650px;
        margin: 0 auto;
        color: #222;
      "
    >
      <div
        style="
          background: #D32714;
          color: white;
          padding: 18px 22px;
          border-radius: 10px 10px 0 0;
        "
      >
        <h2 style="margin: 0;">
          New Website Contact Enquiry
        </h2>
      </div>

      <div
        style="
          border: 1px solid #eee;
          padding: 22px;
          border-radius: 0 0 10px 10px;
        "
      >
        <p>
          A new enquiry has been submitted
          from the website.
        </p>

        <table
          style="
            width: 100%;
            border-collapse: collapse;
          "
        >
          <tr>
            <td
              style="
                padding: 10px 0;
                font-weight: bold;
                width: 140px;
              "
            >
              Name
            </td>

            <td style="padding: 10px 0;">
              ${escapeHtml(name)}
            </td>
          </tr>

          <tr>
            <td
              style="
                padding: 10px 0;
                font-weight: bold;
              "
            >
              Phone
            </td>

            <td style="padding: 10px 0;">
              ${escapeHtml(phone)}
            </td>
          </tr>

          <tr>
            <td
              style="
                padding: 10px 0;
                font-weight: bold;
              "
            >
              Email
            </td>

            <td style="padding: 10px 0;">
              ${escapeHtml(email)}
            </td>
          </tr>

          <tr>
            <td
              style="
                padding: 10px 0;
                font-weight: bold;
                vertical-align: top;
              "
            >
              Message
            </td>

            <td
              style="
                padding: 10px 0;
                white-space: pre-wrap;
              "
            >
              ${escapeHtml(message)}
            </td>
          </tr>
        </table>
      </div>
    </div>
  `;

  return transporter.sendMail({
    from: `"Website Contact" <${process.env.SMTP_USER}>`,

    to: receiver,

    replyTo: email,

    subject,

    html,
  });
};

const escapeHtml = (value = '') => {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
};

module.exports = {
  sendContactEnquiryMail,
};