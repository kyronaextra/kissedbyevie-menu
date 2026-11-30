(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.NSJoinCore = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
 'use strict';
 function signupRole(value) {
  if (!['model','client','guest'].includes(value)) throw new Error('Choose an account type.');
  return value;
 }
 function normalizeUsername(input) {
  const v = String(input || '').trim().replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{3,30}$/.test(v)) throw new Error('Username: 3–30 letters, numbers, or underscores.');
  return v;
 }
 function validatePassword(v) {
  if (typeof v !== 'string' || v.length < 8 || v.length > 72) throw new Error('Use a password between 8 and 72 characters.');
  return true;
 }
 function validateBio(v) {
  if (typeof v !== 'string' || v.length > 2000) throw new Error('Bio must be 2,000 characters or fewer.');
  return v;
 }
 function allowedImage(file) {
  return Boolean(file && ['image/jpeg','image/png','image/webp'].includes(file.type) && file.size > 0 && file.size <= 5 * 1024 * 1024);
 }
 return { signupRole, normalizeUsername, validatePassword, validateBio, allowedImage };
});