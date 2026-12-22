import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { nameKey } from '../shared/constants.ts';
import { hashPassword } from './auth.ts';
import { loadConfig } from './config.ts';
import { Db } from './db.ts';

// Sem e-mail não existe "esqueci a senha". Quem tem acesso ao servidor gera uma nova: npm run senha -- "Nome"
const name = process.argv.slice(2).join(' ');
if (!name) {
  console.error('Diga o nome: npm run senha -- "Nome da pessoa"');
  process.exit(1);
}
const db = new Db(path.join(loadConfig().dataDir, 'glcord.db'));
const user = db.get<{ id: string; name: string }>('SELECT id, name FROM users WHERE name_key = ?', nameKey(name));
if (!user) {
  console.error(`Não achei ninguém com o nome "${name}".`);
  process.exit(1);
}
const password = randomBytes(9).toString('base64url');
db.run('UPDATE users SET password_hash = ? WHERE id = ?', await hashPassword(password), user.id);
db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
db.close();
console.log(`Nova senha de ${user.name}: ${password}`);
