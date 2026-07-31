const { countUsers, createUser } = require('./models/users');

async function bootstrapAdmin(db, config, logger) {
  if (countUsers(db) > 0) {
    return;
  }
  if (!config.adminUsername || !config.adminPassword) {
    throw new Error(
      'No users exist and ADMIN_USERNAME/ADMIN_PASSWORD are not set. Refusing to start with no way to log in.'
    );
  }
  await createUser(db, {
    username: config.adminUsername,
    password: config.adminPassword,
    role: 'admin',
  });
  logger.info(`Bootstrapped admin user "${config.adminUsername}"`);
}

module.exports = { bootstrapAdmin };
