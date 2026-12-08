import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { facilityDatedSettings, normalizeReservationSettingsCore, readImmediateDatedSettings } from './reservationSettings'

type Facility = 'reservation' | 'nobu-room'
type DateLists = { extraDates: string[]; excludedDates: string[] }

async function readDateSettings(db: Firestore, tx: Transaction, facility: Facility, today: string) {
  const ref = db.collection('settings').doc(facility)
  const data = (await tx.get(ref)).data() ?? {}
  const immediate = readImmediateDatedSettings(data)
  const snapshot = await tx.get(ref.collection('versions').orderBy('effectiveFrom'))
  const base = normalizeReservationSettingsCore(data)
  const versions = snapshot.docs.map((doc) => doc.data())
  if (facility === 'reservation' && data.nextChange?.effectiveFrom) versions.push(data.nextChange)
  const normalized = versions
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    .map((version) => ({ ...normalizeReservationSettingsCore(version), effectiveFrom: version.effectiveFrom }))
  const dated = immediate ?? facilityDatedSettings(base, normalized)
  const newestFirst = [...normalized].reverse()
  const forDate = (date: string) => newestFirst.find((version) => version.effectiveFrom <= date) ?? base
  return { ref, current: immediate ?? (facility === 'reservation' ? forDate(today) : dated), dated, forDate }
}

export async function prepareFacilityDateMirror(
  db: Firestore, tx: Transaction, source: Facility, today: string, next: DateLists,
) {
  const { current } = await readDateSettings(db, tx, source, today)
  const addedExtra = next.extraDates.filter((date) => !current.extraDates.includes(date))
  const addedExcluded = next.excludedDates.filter((date) => !current.excludedDates.includes(date))
  const removedExtra = current.extraDates.filter((date) => !next.extraDates.includes(date))
  const removedExcluded = current.excludedDates.filter((date) => !next.excludedDates.includes(date))
  if (!addedExtra.length && !addedExcluded.length && !removedExtra.length && !removedExcluded.length) return null

  const target = await readDateSettings(db, tx, source === 'reservation' ? 'nobu-room' : 'reservation', today)
  const isRegularBookingDay = (date: string) =>
    target.forDate(date).availableDays.includes(new Date(`${date}T00:00:00Z`).getUTCDay())
  const extraDates = [...new Set([
    ...target.dated.extraDates.filter((date) => !removedExtra.includes(date) && !addedExcluded.includes(date)),
    ...addedExtra.filter((date) => !isRegularBookingDay(date)),
  ])].sort()
  const excludedDates = [...new Set([
    ...target.dated.excludedDates.filter((date) => !removedExcluded.includes(date) && !addedExtra.includes(date)),
    ...addedExcluded.filter(isRegularBookingDay),
  ])].sort()
  if (extraDates.length === target.dated.extraDates.length &&
      extraDates.every((date) => target.dated.extraDates.includes(date)) &&
      excludedDates.length === target.dated.excludedDates.length &&
      excludedDates.every((date) => target.dated.excludedDates.includes(date))) return null

  const blockedDates = source === 'nobu-room'
    ? [...new Set([...addedExcluded, ...removedExtra])].filter((date) =>
        target.dated.byDate[date]?.length &&
        (excludedDates.includes(date) || (!extraDates.includes(date) && !isRegularBookingDay(date))))
    : []
  return { ref: target.ref, immediateDatedSettings: { ...target.dated, extraDates, excludedDates }, blockedDates }
}
