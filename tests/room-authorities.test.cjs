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

async function request(method, path, userId, body, query) {
  const result = {}
  const res = {
    setHeader() {},
    status(code) { result.status = code; return this },
    json(data) { result.data = data },
  }
  await handler({ method, headers: { authorization: userId, host: 'test.invalid' }, query: { _path: path, ...query }, body }, res)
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
    })).status, 200)
    assert.deepEqual(db.rows.get('settings/' + authority).userIds, ['super', 'representative'])
  }
  const me = await request('GET', 'room/me', 'representative')
  assert.equal(me.status, 403)
  assert.equal((await request('GET', 'room/day', 'representative', undefined, { date: '2099-01-01' })).status, 403)
  assert.equal((await request('PUT', 'room/day', 'representative', { date: '2099-01-01' })).status, 403)
  assert.equal((await request('POST', 'room/day/unavailable', 'representative', {})).status, 403)
  assert.equal((await request('GET', 'room/day', 'admin', undefined, { date: '2099-01-01' })).status, 200)
  assert.equal((await request('GET', 'room/day', 'legacy', undefined, { date: '2099-01-01' })).status, 200)
  assert.equal((await request('GET', 'room/config', 'representative')).status, 403)
  assert.equal((await request('GET', 'admins', 'representative')).status, 403)
  assert.equal((await request('POST', 'room/transfer-invite', 'representative', { authority: 'room' })).status, 403)

  const link = await request('POST', 'room/transfer-invite', 'representative', { authority: 'kobu-representative' })
  assert.equal(link.status, 201)
  const token = new URL(link.data.url).searchParams.get('token')
  assert.equal(db.rows.get('invitations/' + token).authority, 'kobu-representative')
  assert.equal(db.rows.get('invitations/' + token).roomScope, 'self')

  assert.equal((await request('POST', 'room/transfer', 'representative', {
    userId: 'successor', authority: 'nobu-representative',
  })).status, 200)
  assert.deepEqual(db.rows.get('settings/kobu-representative').userIds, ['super', 'representative'])
  assert.equal((await request('GET', 'room/me', 'successor')).status, 403)
  assert.deepEqual((await request('GET', 'room/me', 'legacy')).data.authorities, ['room'])

  assert.equal((await request('PUT', 'users/representative', 'super', { banned: true })).status, 200)
  assert.equal((await request('GET', 'room/me', 'representative')).status, 403)
  assert.deepEqual(db.rows.get('settings/kobu-representative').userIds, ['super'])
  assert.deepEqual(db.rows.get('settings/nobu-representative').userIds, ['super', 'successor'])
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
  }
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
