import { randomBytes, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';

const input = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
if (input.length < 16 || input.length > 256)
  throw new Error('Use a password from 16 to 256 characters.');
const salt = randomBytes(16);
console.log(
  salt.toString('hex') + ':' + scryptSync(input, salt, 64).toString('hex'),
);
