const express = require('express');
const router = express.Router();

const adminAuthHandler = require('../../../middlewares/adminAuthHandler');
const {
  getCategories,
  createCategory,
  updateCategory,
  deleteCategory,
} = require('../../../controllers/admin/adminCategoryController');

router.use(adminAuthHandler);

router.get('/', getCategories);
router.post('/', createCategory);
router.put('/:id', updateCategory);
router.delete('/:id', deleteCategory);

module.exports = router;
