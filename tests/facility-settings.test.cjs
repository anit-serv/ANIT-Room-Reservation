const fs = require('node:fs')
const Module = require('node:module')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const ts = require('typescript')
const { FakeFirestore } = require('./fakeFirestore.cjs')

process.env.SCHEDULER_ENABLED = 'false'

require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText, filename)

const db = new FakeFirestore()
db.rows.set('settings/reservation', { availableDays: [] })
const collection = db.collection.bind(db)
db.collection = (path) => path === 'auditLogs' ? { add: async () => {} } : collection(path)
const firestore = Object.assign(() => db, { FieldValue: { serverTimestamp: () => new Date() } })
const load = Module._load
let adminHandler, publicHandler
try {
  Module._load = function (request, ...args) {
    if (request === 'firebase-admin') return { apps: [{}], firestore }
    if (request === '../lib/verifyAdmin') return { verifyAdmin: async () => ({ userId: 'test' }) }
    if (request === '../lib/verifyRoomManager') return { verifyRoomManager: async () => ({ userId: 'test', isAdmin: true }) }
    return load.call(this, request, ...args)
  }
  adminHandler = require('../api/admin.ts').default
  publicHandler = require('../api/facility-settings.ts').default
} finally {
  Module._load = load
}

const { addDaysJST, todayJST } = require('../lib/reservationSettings.ts')
const { facilityDateSelection } = require('../src/admin/facilityDateSelection.ts')
const standard = [{ label: '8:00〜20:00', value: '08:00-20:00' }]
const revised = [{ label: '10:00〜18:00', value: '10:00-18:00' }]
const special = [{ label: '12:00〜13:00', value: '12:00-13:00' }]
const recurring = { availableDays: [0, 1, 2, 3, 4, 5, 6], timeSlots: revised, saveRecurring: true, saveDated: false }

test('facility date selection uses the reservation date and disables the opposite list', () => {
  const planned = [{ effectiveFrom: '2030-01-14', availableDays: [2] }]
  const dates = facilityDateSelection([1], planned, null, null, ['2030-01-07'], ['2030-01-08'])
  assert.equal(dates.isExcludedDateDisabled('2030-01-07'), true)
  assert.equal(dates.isExtraDateDisabled('2030-01-08'), true)
  assert.equal(dates.isExtraDateDisabled('2030-01-14'), false)
  assert.equal(dates.isExcludedDateDisabled('2030-01-14'), true)
  assert.equal(dates.isExtraDateDisabled('2030-01-15'), true)
  assert.equal(dates.isExcludedDateDisabled('2030-01-15'), false)

  const moved = facilityDateSelection([1], planned,
    { effectiveFrom: '2030-01-21', availableDays: [2] }, '2030-01-14', [], [])
  assert.equal(moved.isExcludedDateDisabled('2030-01-14'), false)
  assert.equal(moved.isExcludedDateDisabled('2030-01-22'), false)
})

async function request(handler, method, query, body) {
  const result = {}
  const response = {
    setHeader() {},
    status(status) { result.status = status; return this },
    json(data) { result.data = data },
  }
  await handler({ method, headers: {}, query, body }, response)
  return result
}

for (const facility of ['kobu', 'nobu-room']) {
  test(`${facility}: application-date edits move the booking rule and protect active and conflicting settings`, async () => {
    const root = `settings/${facility}`
    const path = `${facility}-settings`
    const today = todayJST()
    const first = addDaysJST(3)
    const occupied = addDaysJST(5)
    const moved = addDaysJST(7)
    db.rows.set(root, { timeSlots: standard })
    db.rows.set(`${root}/versions/${today}`, { effectiveFrom: today, timeSlots: standard })
    db.rows.set(`${root}/versions/${occupied}`, { effectiveFrom: occupied, timeSlots: standard })
    const update = (body) => request(adminHandler, 'PUT', { _path: path }, body)

    assert.equal((await update({ ...recurring, effectiveFrom: first })).status, 200)
    assert.equal((await request(publicHandler, 'GET', { facility, date: addDaysJST(2) })).data.timeSlots[0].value, standard[0].value)
    assert.equal((await request(publicHandler, 'GET', { facility, date: first })).data.timeSlots[0].value, revised[0].value)
    assert.deepEqual((await request(adminHandler, 'GET', { _path: path })).data.scheduledChanges.map(v => v.effectiveFrom), [first, occupied])
    assert.equal((await request(adminHandler, 'DELETE', { _path: path + '/scheduled', date: today })).status, 409)
    assert.equal((await update({ ...recurring, effectiveFrom: today, previousEffectiveFrom: first })).status, 409)
    assert.equal((await update({ ...recurring, effectiveFrom: occupied, previousEffectiveFrom: first })).status, 409)
    assert.equal(db.rows.has(`${root}/versions/${first}`), true)
    assert.equal((await update({ ...recurring, effectiveFrom: moved, previousEffectiveFrom: first })).status, 200)
    assert.equal(db.rows.has(`${root}/versions/${first}`), false)
    assert.deepEqual(db.rows.get(`${root}/versions/${moved}`).timeSlots, revised)
  })

  test(`${facility}: date rules are saved immediately without changing recurring versions`, async () => {
    const root = `settings/${facility}`
    const path = `${facility}-settings`
    const closed = addDaysJST(1)
    const opened = addDaysJST(2)
    const future = addDaysJST(4)
    for (const key of db.rows.keys()) {
      if (key.startsWith(root + '/')) db.rows.delete(key)
    }
    db.rows.set(root, { timeSlots: standard, timePresets: [{ label: '保存済み' }] })
    db.rows.set(`${root}/versions/${future}`, {
      effectiveFrom: future, timeSlots: revised, extraDates: [future],
      perDaySchedule: { enabled: true, byDate: { [future]: special }, byWeekday: {} },
    })
    const legacy = await request(adminHandler, 'GET', { _path: path })
    assert.deepEqual(legacy.data.extraDates, [future])
    assert.deepEqual(legacy.data.perDaySchedule.byDate[future], special)

    const saved = await request(adminHandler, 'PUT', { _path: path }, {
      saveRecurring: false, saveDated: true,
      extraDates: [opened, future], excludedDates: [closed],
      perDaySchedule: { enabled: false, byDate: { [opened]: special, [future]: special } },
    })
    assert.equal(saved.status, 200)
    const admin = await request(adminHandler, 'GET', { _path: path })
    const publicSettings = await request(publicHandler, 'GET', { facility })
    assert.deepEqual(admin.data.excludedDates, [closed])
    assert.deepEqual(admin.data.timePresets, [{ label: '保存済み' }])
    assert.deepEqual(publicSettings.data.extraDates, [opened, future])
    assert.deepEqual(publicSettings.data.perDaySchedule.byDate[opened], special)
    assert.deepEqual(admin.data.scheduledChanges.map(v => v.effectiveFrom), [future])
    if (facility === 'nobu-room') {
      assert.deepEqual((await request(publicHandler, 'GET', { facility, date: opened })).data.timeSlots.map(s => s.value), [special[0].value])
      assert.deepEqual((await request(publicHandler, 'GET', { facility, date: closed })).data.timeSlots, [])
    }
    if (facility === 'kobu') {
      assert.deepEqual(publicSettings.data.scheduledChanges[0].timeSlots, revised)
      assert.deepEqual(publicSettings.data.scheduledChanges[0].excludedDates, [closed])
    }
  })
}

test('checked saves mirror date changes in either direction only for that save', async () => {
  const room = 'settings/nobu-room'
  const seikyo = 'settings/reservation'
  for (const key of db.rows.keys()) {
    if (key === room || key === seikyo || key.startsWith(room + '/') || key.startsWith(seikyo + '/')) db.rows.delete(key)
  }
  const added = addDaysJST(1)
  const closed = addDaysJST(2)
  const unrelated = addDaysJST(3)
  const conflict = addDaysJST(9)
  const weekday = new Date(closed + 'T00:00:00Z').getUTCDay()
  db.rows.set(room, { availableDays: [weekday], timeSlots: standard })
  db.rows.set(seikyo, { availableDays: [weekday], timeSlots: standard, immediateDatedSettings: {
    extraDates: [unrelated], excludedDates: [], byDate: { [conflict]: special },
  } })
  const putRoom = (extraDates, excludedDates, mirrorDateChanges) => request(adminHandler, 'PUT',
    { _path: 'nobu-room-settings' }, { saveRecurring: false, saveDated: true, extraDates, excludedDates, mirrorDateChanges })

  const rejected = await putRoom([], [conflict], true)
  assert.equal(rejected.status, 409)
  assert.equal(db.rows.get(room).immediateDatedSettings, undefined)

  assert.equal((await putRoom([added], [closed], true)).data.mirrored, true)
  assert.deepEqual(db.rows.get(seikyo).immediateDatedSettings, {
    extraDates: [added, unrelated], excludedDates: [closed], byDate: { [conflict]: special },
  })
  assert.equal(db.rows.get('scheduler_state/worker').needsReconcile, true)

  assert.equal((await putRoom([added, unrelated], [closed], false)).data.mirrored, false)
  assert.equal((await putRoom([added], [closed], false)).data.mirrored, false)
  assert.deepEqual(db.rows.get(seikyo).immediateDatedSettings.extraDates, [added, unrelated])

  const result = await request(adminHandler, 'PUT', { _path: 'settings' }, {
    effectiveFrom: todayJST(), availableDays: [weekday], timeSlots: standard,
    extraDates: [unrelated], excludedDates: [],
    perDaySchedule: { enabled: true, byDate: { [conflict]: special }, byWeekday: {} },
    lotteryTime: '21:00', roomPreferenceEnabled: false,
    applyRecurring: false, applyDated: true, mirrorDateChanges: true,
  })
  assert.equal(result.status, 200, result.data?.error)
  assert.equal(result.data.mirrored, true)
  assert.deepEqual(db.rows.get(room).immediateDatedSettings, { extraDates: [], excludedDates: [], byDate: {} })
})
