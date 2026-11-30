const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../join/core.js');
test('role choices allow client model guest but not privilege escalation', () => {
 for (const role of ['client','model','guest']) assert.equal(core.signupRole(role),role);
 assert.throws(() => core.signupRole('admin'));
});
test('usernames match Supabase constraints', () => {
 assert.equal(core.normalizeUsername(' @MY_Model '),'MY_Model');
 assert.throws(() => core.normalizeUsername('two.words'));
 assert.throws(() => core.normalizeUsername('ab'));
});
test('password and bio limits are enforced', () => {
 assert.equal(core.validatePassword('correct horse 123'),true);
 assert.throws(() => core.validatePassword('1234567'));
 assert.throws(() => core.validateBio('a'.repeat(2001)));
});
test('unsafe image formats or large images rejected', () => {
 assert.equal(core.allowedImage({type:'image/webp',size:2000}),true);
 assert.equal(core.allowedImage({type:'image/svg+xml',size:2000}),false);
 assert.equal(core.allowedImage({type:'image/png',size:6*1024*1024}),false);
});