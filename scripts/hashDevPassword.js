// Run: npm run dev-login:hash -- "the password you want"
// Prints a bcrypt hash to paste into server/.env as DEV_LOGIN_PASSWORD_HASH, so the developer
// login's real password never has to sit in .env as plain text. (See .env.example and
// services/devAuth.service.js.)
import bcrypt from 'bcryptjs'

const password = process.argv[2]
if (!password) {
  console.error('Usage: npm run dev-login:hash -- "your password"')
  process.exit(1)
}

const hash = bcrypt.hashSync(password, 10)
console.log('\nAdd this line to server/.env:\n')
console.log(`DEV_LOGIN_PASSWORD_HASH=${hash}\n`)
console.log('(and remove/leave unset DEV_LOGIN_PASSWORD — the hash takes priority when both are set)')
