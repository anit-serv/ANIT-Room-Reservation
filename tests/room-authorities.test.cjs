const fs = require('node:fs')
const Module = require('node:module')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const { FakeFirestore } = require('./fakeFirestore.cjs')

require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename)

const { ROOM_SETTINGS_PATH, ROOM_TRANSFER_PATH, canAccessSettingsPath } = require('../src/admin/roomRoutes.ts')

test('management settings links follow each role and combine equally ranked roles', () => {
  assert.equal(canAccessSettingsPath('/admin/settings/nobu-room', ['nobu-representative']), true)
  assert.equal(canAccessSettingsPath('/admin/settings/kobu', ['nobu-representative']), false)
  assert.equal(canAccessSettingsPath('/admin/settings/kobu', ['kobu-representative']), true)
  assert.equal(canAccessSettingsPath(ROOM_SETTINGS_PATH, ['kobu-representative']), false)
  assert.equal(canAccessSettingsPath(ROOM_TRANSFER_PATH, ['room']), true)
  assert.equal(canAccessSettingsPath('/admin/settings/nobu-room', ['room']), false)
  assert.equal(canAccessSettingsPath(ROOM_SETTINGS_PATH, ['room', 'nobu-representative']), true)
  assert.equal(canAccessSettingsPath('/admin/settings/nobu-room', ['room', 'nobu-representative']), true)
})

const db = new FakeFirestore({
  'admins/super': { isSuperAdmin: true },
  'admins/admin': { isSuperAdmin: false },
  'settings/room-manager': { userId: 'legacy' },
  'settings/reservation': { availableDays: [0, 1, 2, 3, 4, 5, 6] },
  'users/super': { displayName: 'Super' },
  'users/admin': { displayName: 'Admin' },
  'users/legacy': { displayName: 'Legacy role' },
  'users/representative': { displayName: 'Representative' },
  'users/successor': { displayName: 'Successor' },
})
const collection = db.collection.bind(db)
db.collection = (path) => path === 'auditLogs' ? Object.assign(collection(path), { add: async () => {} }) : collection(path)
db.getAll = (...refs) => Promise.all(refs.map((ref) => ref.get()))

const load = Module._load
let handler
try {
  Module._load = function (request, ...args) {
    if (request === 'firebase-admin') return { apps: [{}], firestore: () => db }
    if (request === './verifyLineToken') return { verifyLineToken: async (userId) => ({ userId }) }
    return load.call(this, request, ...args)
  }
  handler = require('../api/admin.ts').default
} finally {
  Module._load = load
}

async function request(method, path, userId, body, query, headers = {}) {
  const result = {}
  const res = {
    setHeader() {},
    status(code) { result.status = code; return this },
    json(data) { result.data = data },
    redirect(code, url) { result.status = code; result.location = url },
  }
  await handler({ method, headers: { authorization: userId, host: 'test.invalid', ...headers }, query: { _path: path, ...query }, body }, res)
  return result
}

test('representatives can transfer their role, while room settings require the room role or admin access', async () => {
  const response = await request('GET', 'admins', 'super')
  assert.equal(response.status, 200)
  const roles = new Map(response.data.admins.map((person) => [person.userId, person.roomAuthorities]))
  assert.deepEqual(roles.get('super'), ['nobu-representative', 'kobu-representative'])
  assert.deepEqual(roles.get('admin'), [])
  assert.deepEqual(roles.get('legacy'), ['room'])
  assert.equal((await request('GET', 'room/me', 'representative')).status, 403)

  for (const authority of ['nobu-representative', 'kobu-representative']) {
    assert.equal((await request('POST', 'admins/permissions', 'super', {
      userId: 'representative', authority, operation: 'add',
    })).status, 409)
    assert.equal((await request('POST', 'admins/transfer', 'super', {
      userId: 'representative', authority,
    })).status, 200)
    assert.deepEqual(db.rows.get('settings/' + authority).userIds, ['representative'])
  }
  const me = await request('GET', 'room/me', 'representative')
  assert.equal(me.status, 403)
  assert.equal((await request('GET', 'room/day', 'representative', undefined, { date: '2099-01-01' })).status, 403)
  assert.equal((await request('PUT', 'room/day', 'representative', { date: '2099-01-01' })).status, 403)
  assert.equal((await request('POST', 'room/day/unavailable', 'representative', {})).status, 403)
  assert.equal((await request('GET', 'room/day', 'admin', undefined, { date: '2099-01-01' })).status, 200)
  assert.equal((await request('GET', 'room/day', 'legacy', undefined, { date: '2099-01-01' })).status, 200)
  assert.equal((await request('GET', 'room/config', 'representative')).status, 403)
  assert.equal((await request('GET', 'admins', 'representative')).status, 200)
  assert.equal((await request('POST', 'room/transfer-invite', 'representative', { authority: 'room' })).status, 403)

  const link = await request('POST', 'room/transfer-invite', 'representative', { authority: 'kobu-representative' })
  assert.equal(link.status, 201)
  const token = new URL(link.data.url).searchParams.get('token')
  assert.equal(db.rows.get('invitations/' + token).authority, 'kobu-representative')
  assert.equal(db.rows.get('invitations/' + token).roomScope, 'self')

  assert.equal((await request('POST', 'room/transfer', 'representative', {
    userId: 'successor', authority: 'nobu-representative',
  })).status, 200)
  assert.deepEqual(db.rows.get('settings/kobu-representative').userIds, ['representative'])
  assert.equal((await request('GET', 'room/me', 'successor')).status, 403)
  assert.deepEqual((await request('GET', 'room/me', 'legacy')).data.authorities, ['room'])

  assert.equal((await request('PUT', 'users/representative', 'super', { banned: true })).status, 200)
  assert.equal((await request('GET', 'room/me', 'representative')).status, 403)
  assert.deepEqual(db.rows.get('settings/kobu-representative').userIds, [])
  assert.deepEqual(db.rows.get('settings/nobu-representative').userIds, ['successor'])
})

test('restricted roles can read dashboard counts and edit only their facility exceptions', async () => {
  const today = require('../lib/reservationSettings.ts').todayJST()
  const { addDaysJST } = require('../lib/reservationSettings.ts')
  const cutoff = addDaysJST(2)
  const protectedRule = { [cutoff]: [{ label: '昼', value: '12:00-13:00' }] }
  db.rows.set('users/nobu', {})
  db.rows.set('users/kobu', {})
  db.rows.set('settings/nobu-representative', { userIds: ['super', 'nobu', 'admin'] })
  db.rows.set('settings/kobu-representative', { userIds: ['super', 'kobu'] })
  db.rows.set('settings/nobu-room', {
    availableDays: [0, 1, 2, 3, 4, 5, 6],
    immediateDatedSettings: { extraDates: [], excludedDates: [], byDate: protectedRule },
  })

  for (const userId of ['nobu', 'kobu', 'legacy']) {
    const access = await request('GET', 'auth/access', userId)
    assert.equal(access.status, 200)
    assert.equal(access.data.isAdmin, false)
    const dashboard = await request('GET', 'dashboard', userId)
    assert.equal(dashboard.status, 200)
    assert.deepEqual(Object.keys(dashboard.data), ['stats'])
    assert.deepEqual(Object.keys(dashboard.data.stats).sort(), ['kobu', 'nobu', 'nobuRoom'])
    assert.equal((await request('GET', 'users', userId)).status, 403)
    assert.equal((await request('GET', 'admins', userId)).status, 200)
    const operation = { userId: 'successor', authority: 'room', sourceUserId: 'legacy' }
    assert.equal((await request('POST', 'admins/permissions', userId, { ...operation, operation: 'add' })).status, 403)
    assert.equal((await request('POST', 'admins/permissions', userId, { ...operation, operation: 'remove' })).status, 403)
    assert.equal((await request('POST', 'admins/permission-link', userId, operation)).status, 403)
    assert.equal((await request('POST', 'admins/transfer', userId, operation)).status, 403)
    assert.equal((await request('POST', 'admins/transfer-link', userId, operation)).status, 403)
  }
  assert.equal((await request('GET', 'admins', 'successor')).status, 403)
  assert.equal((await request('POST', 'room/transfer', 'nobu', { userId: 'successor', authority: 'room', sourceUserId: 'legacy' })).status, 403)
  assert.equal((await request('GET', 'auth/access', 'admin')).data.isAdmin, true)
  assert.ok((await request('GET', 'dashboard', 'admin')).data.recentLogs)
  assert.equal((await request('GET', 'kobu-settings', 'admin')).status, 200)

  assert.equal((await request('GET', 'nobu-room-settings', 'nobu')).status, 200)
  assert.equal((await request('GET', 'kobu-settings', 'nobu')).status, 403)
  assert.equal((await request('GET', 'kobu-settings', 'kobu')).status, 200)
  assert.equal((await request('GET', 'nobu-room-settings', 'kobu')).status, 403)
  assert.equal((await request('GET', 'nobu-room-settings', 'legacy')).status, 403)
  assert.equal((await request('GET', 'room/me', 'legacy')).status, 200)

  const write = { effectiveFrom: cutoff, extraDates: [], excludedDates: [cutoff], mirrorDateChanges: true }
  assert.equal((await request('PUT', 'nobu-room-settings', 'nobu', { ...write, saveRecurring: true })).status, 403)
  assert.equal((await request('PUT', 'nobu-room-settings', 'nobu', { ...write, perDaySchedule: { byDate: {} } })).status, 403)
  assert.equal((await request('PUT', 'nobu-room-settings', 'nobu', { ...write, excludedDates: [today] })).status, 409)
  assert.equal((await request('PUT', 'nobu-room-settings', 'nobu', { ...write, extraDates: [addDaysJST(3)] })).status, 409)
  assert.equal((await request('PUT', 'nobu-room-settings', 'kobu', write)).status, 403)
  assert.equal((await request('PUT', 'nobu-room-settings', 'nobu', write)).status, 200)
  assert.deepEqual(db.rows.get('settings/nobu-room').immediateDatedSettings, {
    extraDates: [], excludedDates: [cutoff], byDate: protectedRule,
  })
  assert.deepEqual(db.rows.get('settings/reservation').immediateDatedSettings.excludedDates, [cutoff])
  assert.equal(db.rows.has(`settings/nobu-room/versions/${cutoff}`), false)
  assert.equal((await request('PUT', 'kobu-settings', 'kobu', { effectiveFrom: cutoff, extraDates: [], excludedDates: [cutoff] })).status, 200)
})

test('grants enforce independent role limits and recheck invitation capacity during redemption', async (t) => {
  const axios = require('axios')
  const originalPost = axios.post
  axios.post = async (url, body) => url.endsWith('/token')
    ? { data: { id_token: new URLSearchParams(body).get('code') } }
    : { data: { sub: new URLSearchParams(body).get('id_token') } }
  Object.defineProperty(Date.prototype, 'toMillis', { configurable: true, value() { return this.getTime() } })
  t.after(() => {
    axios.post = originalPost
    delete Date.prototype.toMillis
  })
  for (const id of ['candidate-a', 'candidate-b', 'candidate-c', 'invitee']) db.rows.set('users/' + id, {})
  const add = (authority, userId) => request('POST', 'admins/permissions', 'super', { authority, userId, operation: 'add' })
  const makeLink = (authority) => request('POST', 'admins/permission-link', 'super', { authority })
  const redeem = async (link) => {
    assert.equal(link.status, 201)
    const token = new URL(link.data.url).searchParams.get('token')
    const result = await request('GET', 'auth/callback', undefined, undefined,
      { state: 'test-state', code: 'invitee' },
      { cookie: 'admin_oauth_state=test-state; admin_invitation=' + token })
    assert.equal(result.status, 302)
    assert.equal(new URL(result.location).searchParams.get('error'), 'permission_limit')
    assert.equal(db.rows.get('invitations/' + token).used, false)
  }

  const adminLink = await makeLink('admin')
  const results = await Promise.all(['candidate-a', 'candidate-b', 'candidate-c'].map((id) => add('admin', id)))
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 200, 409])
  assert.equal((await request('POST', 'admins/transfer', 'super', { authority: 'super', userId: 'invitee' })).status, 409)
  assert.equal((await makeLink('admin')).status, 409)
  await redeem(adminLink)
  assert.equal(db.rows.has('admins/invitee'), false)

  assert.equal((await add('room', 'invitee')).status, 409)
  assert.equal((await makeLink('room')).status, 409)
  assert.equal((await request('POST', 'admins/permissions', 'super', { authority: 'room', operation: 'remove', userId: 'legacy' })).status, 200)
  const roomLink = await makeLink('room')
  assert.equal((await add('room', 'candidate-a')).status, 200)
  await redeem(roomLink)
  assert.deepEqual(db.rows.get('settings/room-manager').userIds, ['candidate-a'])
})

test('the users list reports the strongest assigned role', async () => {
  db.rows.set('settings/room-manager', { userIds: ['super', 'legacy'] })
  db.rows.set('settings/nobu-representative', { userIds: ['admin', 'legacy', 'nobu'] })
  db.rows.set('settings/kobu-representative', { userIds: ['nobu', 'kobu'] })
  const response = await request('GET', 'users', 'super')
  assert.equal(response.status, 200)
  const roles = new Map(response.data.users.map((user) => [user.userId, user.highestAuthority]))
  assert.equal(roles.get('super'), 'super')
  assert.equal(roles.get('admin'), 'admin')
  assert.equal(roles.get('legacy'), 'room')
  assert.equal(roles.get('nobu'), 'nobu-representative')
  assert.equal(roles.get('kobu'), 'kobu-representative')
  assert.equal(roles.get('invitee'), null)
})

test('user details include every assigned role and prioritize self over admin as the BAN restriction', async () => {
  db.rows.set('settings/room-manager', { userIds: ['super'] })
  db.rows.set('settings/nobu-representative', { userIds: ['super'] })
  db.rows.set('settings/kobu-representative', { userIds: ['super'] })

  const ownDetails = await request('GET', 'users/super', 'super')
  assert.equal(ownDetails.status, 200)
  assert.deepEqual(ownDetails.data.user.authorities, ['super', 'room', 'nobu-representative', 'kobu-representative'])
  assert.equal(ownDetails.data.user.banRestriction, 'self')
  assert.equal(ownDetails.data.user.canBan, false)

  const otherAdmin = await request('GET', 'users/admin', 'super')
  assert.deepEqual(otherAdmin.data.user.authorities, ['admin'])
  assert.equal(otherAdmin.data.user.banRestriction, 'admin')
  assert.equal(otherAdmin.data.user.canBan, false)

  const ordinaryUser = await request('GET', 'users/invitee', 'super')
  assert.deepEqual(ordinaryUser.data.user.authorities, [])
  assert.equal(ordinaryUser.data.user.banRestriction, null)
  assert.equal(ordinaryUser.data.user.canBan, true)
})
