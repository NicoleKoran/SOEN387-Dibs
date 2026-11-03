// Domain layer: signing in and checking tokens.
//
// A token carries three claims the rest of the service relies on:
//   sub = user id, role = resident | staff | manager, building = building id.
// It is signed with HS256 and a secret from the environment, so a caller who
// edits any claim breaks the signature and is rejected.
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { unauthorized } = require('./errors');

const ALGORITHM = 'HS256';
// Compared against when the email is unknown, so a wrong email takes as long
// as a wrong password and the response does not reveal which accounts exist.
const DUMMY_HASH = bcrypt.hashSync('dibs-dummy-password', 10);

function createAuthService({ users, jwtSecret, tokenTtlSeconds = 3600 }) {
  if (!jwtSecret) throw new Error('jwtSecret is required');

  async function signIn(email, password) {
    const user = await users.findByEmail(email);
    const ok = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !ok) throw unauthorized('Email or password is incorrect.');

    const accessToken = jwt.sign({ role: user.role, building: user.building_id }, jwtSecret, {
      algorithm: ALGORITHM,
      subject: user.id,
      expiresIn: tokenTtlSeconds,
    });
    return { accessToken, tokenType: 'Bearer', expiresIn: tokenTtlSeconds };
  }

  /** Returns { id, role, buildingId } or throws a 401 DomainError. */
  function verifyToken(token) {
    let claims;
    try {
      // Pinning the algorithm rejects `alg: none` and algorithm-swap tricks.
      claims = jwt.verify(token, jwtSecret, { algorithms: [ALGORITHM] });
    } catch (err) {
      throw unauthorized(
        err.name === 'TokenExpiredError' ? 'Token has expired.' : 'Token is invalid.',
      );
    }
    const roles = ['resident', 'staff', 'manager'];
    if (!claims.sub || !claims.building || !roles.includes(claims.role)) {
      throw unauthorized('Token is missing required claims.');
    }
    return { id: claims.sub, role: claims.role, buildingId: claims.building };
  }

  return { signIn, verifyToken };
}

module.exports = { createAuthService };
