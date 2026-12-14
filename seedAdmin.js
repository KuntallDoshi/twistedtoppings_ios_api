const bcrypt = require('bcryptjs');
const { poolPromise, sql } = require('./src/config/db');
require('dotenv').config();

const createAdmin = async () => {
  try {
    const email = 'admin@twistedtoppings.com';
    const plainPassword = 'TwistedAdmin2026!'; // Your login password

    console.log('⏳ Hashing password...');
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(plainPassword, salt);

    const pool = await poolPromise;
    
    console.log('⏳ Inserting admin into database...');
    await pool.request()
      .input('Email', sql.VarChar(100), email)
      .input('PasswordHash', sql.VarChar(255), passwordHash)
      .input('Role', sql.VarChar(50), 'SuperAdmin')
      .query(`
        IF NOT EXISTS (SELECT * FROM Admins WHERE Email = @Email)
        BEGIN
            INSERT INTO Admins (Email, PasswordHash, Role)
            VALUES (@Email, @PasswordHash, @Role)
        END
      `);

    console.log('\n✅ SUPER ADMIN CREATED SUCCESSFULLY!');
    console.log('====================================');
    console.log(`📧 Email:    ${email}`);
    console.log(`🔑 Password: ${plainPassword}`);
    console.log('====================================\n');
    process.exit(0);
  } catch (error) {
    console.error('❌ Error creating admin:', error);
    process.exit(1);
  }
};

createAdmin();