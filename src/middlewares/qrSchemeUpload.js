const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const uploadDir = path.join(
  process.cwd(),
  'uploads',
  'qr-schemes'
);

fs.mkdirSync(uploadDir, { recursive: true });

const extensionForMime = (mimeType) => {
  switch (mimeType) {
    case 'image/jpeg':
      return '.jpg';
    case 'image/png':
      return '.png';
    case 'image/webp':
      return '.webp';
    default:
      return '';
  }
};

const storage = multer.diskStorage({
  destination: (_req, _file, callback) => {
    callback(null, uploadDir);
  },
  filename: (_req, file, callback) => {
    const extension = extensionForMime(file.mimetype);
    const uniqueName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
    callback(null, uniqueName);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
  },
  fileFilter: (_req, file, callback) => {
    const allowed = new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
    ]);

    if (!allowed.has(file.mimetype)) {
      return callback(
        new Error(
          'QR scheme banner must be JPG, PNG, or WEBP.'
        )
      );
    }

    return callback(null, true);
  },
});

const qrSchemeBannerUpload = (req, res, next) => {
  upload.single('banner')(req, res, (error) => {
    if (!error) {
      return next();
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'QR scheme banner must be 5 MB or smaller.',
        });
      }

      return res.status(400).json({
        success: false,
        message: `Banner upload failed: ${error.message}`,
      });
    }

    return res.status(400).json({
      success: false,
      message: error.message || 'Invalid banner image.',
    });
  });
};

module.exports = {
  qrSchemeBannerUpload,
};
