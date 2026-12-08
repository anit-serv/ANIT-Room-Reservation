import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider, useLocation } from 'react-router-dom'
import './index.css'
import LiffApp from './liff/LiffApp'
import AdminApp from './admin/AdminApp'
import { ROOM_SETTINGS_PATH, ROOM_TRANSFER_PATH } from './admin/roomRoutes'
import { ToastProvider } from './contexts/ToastContext'

const router = createBrowserRouter([
  { path: '/admin/*', element: <AdminApp /> },
  { path: '/room/*', element: <LegacyRoomRedirect /> },
  { path: '/*',       element: <LiffApp /> },
])

function LegacyRoomRedirect() {
  const { pathname, search } = useLocation()
  const legacyPath = pathname.replace(/\/+$/, '')
  const destination = legacyPath === '/room/login' ? '/admin/login'
    : legacyPath === '/room/transfer' ? ROOM_TRANSFER_PATH : ROOM_SETTINGS_PATH
  return <Navigate to={destination + search} replace />
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>
  </StrictMode>,
)
