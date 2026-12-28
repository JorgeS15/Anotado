// Decrypts a backup copied to WebDAV with BACKUP_ENCRYPTION_KEY.
//
//   BACKUP_ENCRYPTION_KEY='…' node src/decrypt-backup.ts anotado-2026-01-01.json.enc > anotado-2026-01-01.json
//   docker exec -i -e BACKUP_ENCRYPTION_KEY='…' anotado node src/decrypt-backup.ts < file.enc > file.json
//
// The result can be imported in the app (Menu → Importar backup).
import { readFileSync } from 'node:fs';
import { decryptBackup } from './backup-crypto.ts';

const passphrase = process.env.BACKUP_ENCRYPTION_KEY;
if (!passphrase) {
  console.error('Set BACKUP_ENCRYPTION_KEY to the key used to encrypt the backup.');
  process.exit(1);
}
const file = process.argv[2];
const data = file && file !== '-' ? readFileSync(file) : readFileSync(0);
try {
  process.stdout.write(decryptBackup(data, passphrase));
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
