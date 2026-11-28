import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import auth, {hasOutletSession} from './outletAuth.js';
import {createOutletHandler} from './onlineOutlet.js';
const response = () => ({setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn()});
beforeEach(() => {vi.stubEnv('RESULTFLOW_OUTLET_KEY', 'signing-secret'); vi.stubEnv('RESULTFLOW_OUTLET_PASSWORD', 'test-password');});
afterEach(() => {vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers();});
function login(password = 'test-password') {
  const res = response(); auth({method: 'POST', headers: {}, body: {password}}, res);
  return res;
}
function cookie(res) {return res.setHeader.mock.calls.find(([name]) => name === 'Set-Cookie')?.[1].split(';')[0];}
it('rejects wrong passwords without setting a cookie or revealing secrets', () => {
  const res = login('wrong');
  expect(res.status).toHaveBeenCalledWith(401); expect(cookie(res)).toBeUndefined();
  expect(JSON.stringify(res.json.mock.calls)).not.toContain('test-password');
});
it('remembers login through a protected cookie and allows cloud LMS access', async () => {
  const res = login(); const value = cookie(res);
  expect(res.status).toHaveBeenCalledWith(200);
  expect(res.setHeader.mock.calls.find(([name]) => name === 'Set-Cookie')[1]).toContain('HttpOnly; Secure; SameSite=Strict; Max-Age=15552000');
  expect(hasOutletSession({headers: {cookie: value}})).toBe(true);
  vi.stubEnv('CHEMSHIFU_COOKIE', 'admin_manager_session=a; user_session=b');
  const fetch = vi.fn(async url => ({ok: true, status: 200, json: async () => url.includes('/admin/me') ? {manager: {name: 'Teacher'}} : url.includes('/courses') ? {courses: []} : {exams: []}}));
  vi.stubGlobal('fetch', fetch);
  const output = response(); await createOutletHandler('chemshifu')({method: 'GET', headers: {cookie: value}}, output);
  expect(output.status).toHaveBeenCalledWith(200); expect(fetch).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(output.json.mock.calls)).not.toContain('admin_manager_session');
});
it('rejects tampered, expired and password-revoked cookies', () => {
  const value = cookie(login());
  expect(hasOutletSession({headers: {cookie: value + 'x'}})).toBe(false);
  vi.useFakeTimers(); vi.setSystemTime(Date.now() + 181 * 86400000);
  expect(hasOutletSession({headers: {cookie: value}})).toBe(false);
  vi.useRealTimers(); vi.stubEnv('RESULTFLOW_OUTLET_PASSWORD', 'changed');
  expect(hasOutletSession({headers: {cookie: value}})).toBe(false);
});
it('returns saved login status and clears the cookie on logout', () => {
  const res = response(); auth({method: 'GET', headers: {cookie: cookie(login())}}, res);
  expect(res.json).toHaveBeenCalledWith({authenticated: true});
  const out = response(); auth({method: 'DELETE', headers: {}}, out);
  expect(out.setHeader).toHaveBeenCalledWith('Set-Cookie', expect.stringContaining('Max-Age=0'));
});
it('rejects cross-site login and invalid requests', () => {
  const res = response(); auth({method: 'POST', headers: {origin: 'https://other.example', host: 'result.example'}, body: {password: 'test-password'}}, res);
  expect(res.status).toHaveBeenCalledWith(403);
  const invalid = response(); auth({method: 'POST', headers: {}, body: '{'}, invalid);
  expect(invalid.status).toHaveBeenCalledWith(400);
});
