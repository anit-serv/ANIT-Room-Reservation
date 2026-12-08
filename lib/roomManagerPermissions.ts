export function roomManagerIds(data: Record<string, any> | undefined): string[] {
  if (Array.isArray(data?.userIds)) {
    return [...new Set(data.userIds.filter((id: unknown): id is string => typeof id === 'string' && !!id))]
  }
  return typeof data?.userId === 'string' && data.userId ? [data.userId] : []
}

export function roomManagerUpdate(ids: string[], updatedBy: string) {
  return { userIds: ids, userId: ids[0] ?? null, updatedAt: new Date(), updatedBy }
}
import type { Firestore, Transaction } from 'firebase-admin/firestore'

export const roomAuthorityLabels = {
  room: '部屋取り権限',
  'nobu-representative': '農部サークル代表',
  'kobu-representative': '工部サークル代表',
} as const

export type RoomAuthority = keyof typeof roomAuthorityLabels
export type ManagementAuthority = 'super' | 'admin' | RoomAuthority
export const shortRoomAuthorityLabels: Record<RoomAuthority, string> = {
  room: '部屋取り',
  'nobu-representative': '農部サ代',
  'kobu-representative': '工部サ代',
}
export const roomAuthorities = Object.keys(roomAuthorityLabels) as RoomAuthority[]

export function isRoomAuthority(value: unknown): value is RoomAuthority {
  return roomAuthorities.some((authority) => authority === value)
}

export function roomAuthorityRef(db: Firestore, authority: RoomAuthority) {
  return db.collection('settings').doc(authority === 'room' ? 'room-manager' : authority)
}

export async function readRoomAuthority(db: Firestore, authority: RoomAuthority, tx?: Transaction) {
  const ref = roomAuthorityRef(db, authority)
  const snapshot = tx ? await tx.get(ref) : await ref.get()
  if (snapshot.exists || authority === 'room') return { ref, ids: roomManagerIds(snapshot.data()) }
  const supers = db.collection('admins').where('isSuperAdmin', '==', true).limit(1)
  const admins = tx ? await tx.get(supers) : await supers.get()
  return { ref, ids: admins.docs.map((doc) => doc.id) }
}

export async function prepareInitialRepresentatives(db: Firestore, tx: Transaction, actorId: string) {
  const refs = roomAuthorities.filter((authority) => authority !== 'room').map((authority) => roomAuthorityRef(db, authority))
  const snapshots = await Promise.all(refs.map((ref) => tx.get(ref)))
  const missing = snapshots.filter((snapshot) => !snapshot.exists)
  if (!missing.length) return () => {}
  const supers = await tx.get(db.collection('admins').where('isSuperAdmin', '==', true).limit(1))
  const ids = supers.docs.map((doc) => doc.id)
  return () => {
    for (const snapshot of missing) tx.set(snapshot.ref, roomManagerUpdate(ids, actorId))
  }
}
