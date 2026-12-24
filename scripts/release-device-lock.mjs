import pg from 'pg';

const DATABASE_URL = process.env.DATABASE_URL;
const GUARD = process.env.ETHIO_ESCROW_RELEASE_DEVICE_LOCK;
const DRY_RUN = process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');
const CLEAR_SEED_ACCOUNTS = process.env.CLEAR_SEED_ACCOUNTS === '1';
const TARGET_USER_ID = process.env.TARGET_USER_ID || '';
const TARGET_DEVICE_HASH = process.env.TARGET_DEVICE_HASH || '';
const TARGET_DEVICE_DNA_HASH = process.env.TARGET_DEVICE_DNA_HASH || '';

if (GUARD !== '1') {
  console.error('Refusing to run: set ETHIO_ESCROW_RELEASE_DEVICE_LOCK=1 to enable this cleanup script.');
  process.exit(1);
}
if (!DATABASE_URL) {
  console.error('Refusing to run: DATABASE_URL is not set.');
  process.exit(1);
}
if (!CLEAR_SEED_ACCOUNTS && !TARGET_USER_ID && !TARGET_DEVICE_HASH && !TARGET_DEVICE_DNA_HASH) {
  console.error('Refusing to run: specify CLEAR_SEED_ACCOUNTS=1, TARGET_USER_ID, TARGET_DEVICE_HASH, or TARGET_DEVICE_DNA_HASH.');
  process.exit(1);
}

const SEED_IDS = ['usr_client_selam', 'usr_merchant_addisfx', 'usr_arb_council'];

const client = new pg.Client({ connectionString: DATABASE_URL });
await client.connect();

try {
  const res = await client.query(
    'SELECT data, updated_at::text AS updated_at_raw FROM ethio_escrow_state WHERE id = $1',
    ['main']
  );
  if (res.rows.length === 0) {
    console.log('No ethio_escrow_state row with id=main found.');
    process.exit(0);
  }

  const state = res.rows[0].data;
  const updatedAtRaw = res.rows[0].updated_at_raw;
  const users = state.users || {};
  let changed = 0;
  const cleared = [];

  for (const [uid, user] of Object.entries(users)) {
    const isSeed = SEED_IDS.includes(uid);
    const matchesSelector =
      (CLEAR_SEED_ACCOUNTS && isSeed) ||
      (TARGET_USER_ID && TARGET_USER_ID.split(',').map(s => s.trim()).includes(uid)) ||
      (TARGET_DEVICE_HASH && user.registeredDeviceHash === TARGET_DEVICE_HASH) ||
      (TARGET_DEVICE_DNA_HASH && user.deviceDnaHash === TARGET_DEVICE_DNA_HASH);

    if (!matchesSelector) continue;

    const hadDevice = Boolean(user.registeredDeviceHash);
    const hadDna = Boolean(user.deviceDnaHash);
    if (!hadDevice && !hadDna) continue;

    cleared.push({ uid, hadDevice, hadDna });
    if (!DRY_RUN) {
      delete user.registeredDeviceHash;
      delete user.deviceDnaHash;
      user.tokenVersion = (user.tokenVersion || 1) + 1;
      user.deviceResetCount = (user.deviceResetCount || 0) + 1;
      if (!Array.isArray(user.activityLog)) user.activityLog = [];
      user.activityLog.unshift({
        id: 'act_' + crypto.randomUUID().slice(0, 10),
        action: 'ADMIN_DEVICE_RESET',
        details: 'Stale device lock cleared by release-device-lock.mjs script.',
        createdAt: new Date().toISOString(),
      });
    }
    changed += 1;
  }

  if (changed === 0) {
    console.log('No matching device bindings found. Nothing to do.');
    process.exit(0);
  }

  console.log(`${DRY_RUN ? '[DRY RUN] ' : ''}Found ${changed} account(s) with device bindings:`);
  for (const c of cleared) {
    console.log(`  - ${c.uid} (deviceHash=${c.hadDevice}, deviceDnaHash=${c.hadDna})`);
  }

  if (DRY_RUN) {
    console.log('Dry run complete. No writes performed.');
    process.exit(0);
  }

  const update = await client.query(
    `UPDATE ethio_escrow_state
     SET data = $1::jsonb, updated_at = NOW()
     WHERE id = $2 AND updated_at = $3::timestamptz
     RETURNING updated_at`,
    [JSON.stringify(state), 'main', updatedAtRaw]
  );

  if (update.rows.length === 0) {
    console.error('Concurrent modification detected. Re-run the script.');
    process.exit(1);
  }

  console.log(`Successfully cleared device bindings on ${changed} account(s).`);
} finally {
  await client.end();
}