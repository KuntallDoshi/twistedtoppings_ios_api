const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const adminAuthHandler = require('../../../middlewares/adminAuthHandler');

// Ensure 'uploads' directory exists
const uploadDir = path.join(__dirname, '../../../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure Multer Storage
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, 'uploads/'); // Saves files to the /uploads folder in your root directory
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    // Renames file to: pizza-1786179667-123456789.jpg
    cb(null, 'pizza-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ storage: storage });

// Protect route with admin token
router.use(adminAuthHandler);

// POST: /api/v1/admin/upload
router.post('/', upload.single('image'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No image file provided' });
    }
    
    // Construct the public URL for the Flutter app to access
    const imageUrl = `http://localhost:5000/uploads/${req.file.filename}`;
    
    return res.status(200).json({ 
      success: true, 
      imageUrl: imageUrl 
    });
  } catch (error) {
    console.error('Upload Error:', error);
    return res.status(500).json({ success: false, message: 'Image upload failed on server' });
  }
});

module.exports = router;