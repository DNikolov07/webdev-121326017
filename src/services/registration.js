const messages = {
  displayName: 'Enter a single-line display name of 1–80 characters without @.',
  email: 'Enter a valid email address.',
  password: 'Use at least 15 characters and at most 72 UTF-8 bytes, including a non-space character.',
  passwordConfirmation: 'Passwords must match.',
};

class RegistrationError extends Error {
  constructor(code, message, field) {
    super(message);
    this.code = code;
    this.field = field;
  }
}

function validName(value) {
  const name = value.trim();
  return !/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}@]/u.test(value) &&
    /[\p{L}\p{N}\p{P}\p{S}]/u.test(name) && [...name].length <= 80;
}

function validEmail(value) {
  const email = value.trim();
  if (/\p{Cc}/u.test(value) || email.length > 254) return false;
  const parts = email.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  const labels = domain.split('.');
  return local.length <= 64 && local.split('.').every(atom => /^[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+$/.test(atom)) &&
    labels.length >= 2 && labels.every(label => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

function validPassword(value) {
  return !/[\r\n]/.test(value) && /\S/.test(value) &&
    [...value].length >= 15 && Buffer.byteLength(value) <= 72;
}

async function register(input, { users, hash }) {
  const rules = { displayName: validName, email: validEmail, password: validPassword,
    passwordConfirmation: value => value === input.password };
  const fields = Object.keys(rules);
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).length !== fields.length || !fields.every(key => Object.hasOwn(input, key))) {
    throw new RegistrationError('shape', 'Send exactly the four registration fields.');
  }
  for (const field of fields) {
    const value = input[field];
    if (typeof value !== 'string' || !value.isWellFormed() || value.includes('\0') || !rules[field](value)) {
      throw new RegistrationError('invalid', messages[field], field);
    }
  }
  const user = await users.insertPasswordUser({
    displayName: input.displayName.trim(),
    email: input.email.trim().toLowerCase(),
    passwordHash: await hash(input.password, 10),
  });
  if (!user) throw new RegistrationError('duplicate', 'Unable to create this account. Try signing in.');
  return user;
}

module.exports = { register, RegistrationError, validName, validEmail, messages };
