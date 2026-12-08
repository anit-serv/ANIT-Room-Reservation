import { Routes, Route, Navigate } from 'react-router-dom'
import AdminLayout from './AdminLayout'
import Login from './Login'
import Dashboard from './pages/Dashboard'
import SeikyoReservations from './pages/Reservations'
import NobuRoomReservations from './pages/NobuRoomReservations'
import KobuReservations from './pages/KobuReservations'
import SeikyoSettings from './pages/Settings'
import NobuRoomSettings from './pages/NobuRoomSettings'
import KobuSettings from './pages/KobuSettings'
import Users from './pages/Users'
import Admins from './pages/Admins'
import Logs from './pages/Logs'
import BandNotificationStatus from './pages/BandNotificationStatus'
import RoomSettings from './pages/RoomSettings'
import { ROOM_SETTINGS_ROUTE } from './roomRoutes'

export default function AdminApp() {
  return (
    <Routes>
      <Route path="login" element={<Login />} />
      <Route element={<AdminLayout />}>
        <Route index element={<Dashboard />} />
        <Route path="reservations" element={<Navigate to="/admin/reservations/nobu" replace />} />
        <Route path="reservations/nobu" element={<SeikyoReservations />} />
        <Route path="reservations/nobu-room" element={<NobuRoomReservations />} />
        <Route path="reservations/kobu" element={<KobuReservations />} />
        <Route path="settings" element={<Navigate to="/admin/settings/nobu" replace />} />
        <Route path="settings/nobu" element={<SeikyoSettings />} />
        <Route path={`${ROOM_SETTINGS_ROUTE}/*`} element={<RoomSettings />} />
        <Route path="settings/nobu-notifications" element={<BandNotificationStatus />} />
        <Route path="settings/room-preference" element={<Navigate to="/admin/settings/nobu" replace />} />
        <Route path="settings/nobu-emergency" element={<Navigate to="/admin/settings/nobu" replace />} />
        <Route path="settings/nobu-room" element={<NobuRoomSettings />} />
        <Route path="settings/kobu" element={<KobuSettings />} />
        <Route path="users" element={<Users />} />
        <Route path="admins" element={<Admins />} />
        <Route path="logs" element={<Logs />} />
      </Route>
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  )
}
