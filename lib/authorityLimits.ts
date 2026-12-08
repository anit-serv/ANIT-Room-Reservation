import type { Firestore, Transaction } from 'firebase-admin/firestore'
import { readRoomAuthority, roomAuthorityLabels, type RoomAuthority } from './roomManagerPermissions'

type GrantableAuthority = 'admin' | RoomAuthority

export function authorityLimit(authority: GrantableAuthority | 'super'): number {
  return authority === 'admin' ? 3 : 1
}

export class AuthorityCapacityError extends Error {
  constructor(authority: GrantableAuthority) {
    const label = authority === 'admin' ? '管理者' : roomAuthorityLabels[authority]
    super(`${label}の人数上限（${authorityLimit(authority)}人）に達しています`)
  }
}

export function assertAuthorityCapacity(authority: GrantableAuthority, count: number) {
  if (count >= authorityLimit(authority)) throw new AuthorityCapacityError(authority)
}

export async function assertGrantAvailable(db: Firestore, authority: GrantableAuthority) {
  if (authority === 'admin') {
    const admins = await db.collection('admins').get()
    assertAuthorityCapacity(authority, admins.docs.filter((doc) => doc.data().isSuperAdmin !== true).length)
  } else {
    assertAuthorityCapacity(authority, (await readRoomAuthority(db, authority)).ids.length)
  }
}

export async function reserveAdminPlace(db: Firestore, tx: Transaction) {
  // Share a transaction write across grants to different users competing for the last place.
  const revision = db.collection('settings').doc('admin-membership')
  const [admins, marker] = await Promise.all([
    tx.get(db.collection('admins')),
    tx.get(revision),
  ])
  assertAuthorityCapacity('admin', admins.docs.filter((doc) => doc.data().isSuperAdmin !== true).length)
  tx.set(revision, { revision: (marker.data()?.revision ?? 0) + 1 })
}
