import * as admin from 'firebase-admin'
import { verifyLineToken } from './verifyLineToken'
import { roomAuthorities, roomAuthorityRef, roomManagerIds } from './roomManagerPermissions'

export async function verifyRoomManager(authHeader: string | undefined, allowRepresentative = false) {
  const { userId } = await verifyLineToken(authHeader)
  return verifyRoomUserId(userId, allowRepresentative)
}

export async function verifyRoomUserId(userId: string, allowRepresentative = false) {
  const db = admin.firestore()
  const [adminDoc, user] = await Promise.all([
    db.collection('admins').doc(userId).get(),
    db.collection('users').doc(userId).get(),
  ])
  if (user.data()?.banned === true) throw new Error('Forbidden')
  const authorities = adminDoc.exists ? roomAuthorities : (await Promise.all(roomAuthorities.map(async (authority) => {
    const snapshot = await roomAuthorityRef(db, authority).get()
    return roomManagerIds(snapshot.data()).includes(userId) ? authority : null
  }))).filter((authority) => authority !== null)
  if (!authorities.includes('room') && !(allowRepresentative && authorities.length > 0)) {
    throw new Error('Forbidden')
  }
  return {
    userId, displayName: user.data()?.displayName ?? adminDoc.data()?.displayName ?? '',
    pictureUrl: user.data()?.pictureUrl ?? null, isAdmin: adminDoc.exists,
    isSuperAdmin: adminDoc.data()?.isSuperAdmin === true, authorities,
  }
}
