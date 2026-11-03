// Data-source layer for users.
function createUserRepo(pool) {
  return {
    async findByEmail(email) {
      const { rows } = await pool.query(
        `SELECT id, building_id, email, name, password_hash, role
           FROM users WHERE lower(email) = lower($1)`,
        [email],
      );
      return rows[0] || null;
    },
  };
}

module.exports = { createUserRepo };
