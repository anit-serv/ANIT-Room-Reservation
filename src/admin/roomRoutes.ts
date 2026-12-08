export const ROOM_SETTINGS_ROUTE = 'settings/nobu-room-booking'
export const ROOM_SETTINGS_PATH = `/admin/${ROOM_SETTINGS_ROUTE}`
export const ROOM_TRANSFER_PATH = `${ROOM_SETTINGS_PATH}/transfer`

export function isRoomSettingsPath(path: string): boolean {
  const normalized = path.replace(/\/+$/, '')
  return normalized === ROOM_SETTINGS_PATH || normalized === ROOM_TRANSFER_PATH
}
import type { RoomAuthority } from '../../lib/roomManagerPermissions'


export function canAccessSettingsPath(path: string, authorities: RoomAuthority[]): boolean {
  const normalized = path.replace(/\/+$/, '')
  return (normalized === '/admin/settings/nobu-room' && authorities.includes('nobu-representative')) ||
    (normalized === '/admin/settings/kobu' && authorities.includes('kobu-representative')) ||
    (isRoomSettingsPath(normalized) && authorities.includes('room'))
}
