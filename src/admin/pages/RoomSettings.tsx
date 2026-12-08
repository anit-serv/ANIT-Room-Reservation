import { isRoomAuthority, roomAuthorityLabels, type RoomAuthority } from '../../../lib/roomManagerPermissions'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useOutletContext } from 'react-router-dom'
import { adminFetch, clearAdminToken } from '../auth'
import type { AdminOutletContext } from '../AdminLayout'
import { ROOM_SETTINGS_PATH, ROOM_TRANSFER_PATH } from '../roomRoutes'
import Skeleton from '../../components/Skeleton'

type Slot = { rooms: string[]; unavailable: string[]; ready: boolean }
type Day = { date: string; enabled: boolean; timeSlots: { label: string; value: string }[]; slots: Record<string, Slot> }
const todayJST = () => new Date(Date.now() + 9 * 60 * 60_000).toISOString().slice(0, 10)

export default function RoomSettings() {
  const navigate = useNavigate()
  const location = useLocation()
  const isTransferPage = location.pathname.replace(/\/+$/, '') === ROOM_TRANSFER_PATH
  const me = useOutletContext<AdminOutletContext>()
  const [date, setDate] = useState(todayJST())
  const [day, setDay] = useState<Day | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [transferUsers, setTransferUsers] = useState<{ userId: string; displayName: string }[]>([])
  const [transferSearch, setTransferSearch] = useState('')
  const [transferTarget, setTransferTarget] = useState('')
  const [selectedAuthority, setSelectedAuthority] = useState<RoomAuthority | null>(null)
  const [transferInviteUrl, setTransferInviteUrl] = useState('')
  const [dayLoading, setDayLoading] = useState(false)
  const [transferLoading, setTransferLoading] = useState(false)
  const authorities = me.authorities
  const transferAuthorityType = selectedAuthority && authorities.includes(selectedAuthority) ? selectedAuthority : authorities[0]

  async function loadDay(target = date) {
    setError('')
    setDayLoading(true)
    try {
      const response = await adminFetch(`/api/room/day?date=${encodeURIComponent(target)}`)
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '部屋を取得できませんでした')
      setDay(data)
      setDrafts(Object.fromEntries(data.timeSlots.map((slot: { value: string }) => [slot.value,
        (data.slots[slot.value]?.rooms ?? []).join('\n')])))
    } finally {
      setDayLoading(false)
    }
  }

  useEffect(() => { if (!isTransferPage) loadDay(date).catch((err) => setError(err.message)) }, [me.userId, date, isTransferPage])
  useEffect(() => {
    if (!isTransferPage || !transferAuthorityType) return
    let active = true
    setTransferLoading(true)
    setTransferUsers([])
    adminFetch(`/api/room/transfer-candidates?authority=${transferAuthorityType}`)
      .then(async (response) => {
        const data = await response.json()
        if (!response.ok) throw new Error(data.error ?? 'ユーザーを取得できませんでした')
        if (active) setTransferUsers(data.users ?? [])
      }).catch((err) => { if (active) setError(err.message) })
      .finally(() => { if (active) setTransferLoading(false) })
    return () => { active = false }
  }, [me.userId, isTransferPage, transferAuthorityType])

  async function saveSlot(timeSlot: string, ready: boolean) {
    setBusy(true); setError(''); setNotice('')
    try {
      const rooms = (drafts[timeSlot] ?? '').split(/[\n,、]/).map((item) => item.trim()).filter(Boolean)
      const response = await adminFetch('/api/room/day', { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, timeSlot, rooms, ready }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '保存できませんでした')
      await loadDay()
      setNotice(ready ? '部屋を公開しました' : '下書きを保存しました')
    } catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  async function makeUnavailable(timeSlot: string, room: string) {
    if (!window.confirm(`${room}を利用不可にしますか？抽選後なら割当が再計算されます。`)) return
    setBusy(true); setError('')
    try {
      const response = await adminFetch('/api/room/day/unavailable', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, timeSlot, room }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '変更できませんでした')
      await loadDay()
      setNotice(`${room}を利用不可にしました`)
    } catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  async function transferAuthority() {
    const target = transferUsers.find((user) => user.userId === transferTarget)
    if (!transferAuthorityType || !target ||
        !window.confirm(`「${target.displayName || target.userId}」に${roomAuthorityLabels[transferAuthorityType]}を移譲しますか？`)) return
    setBusy(true); setError('')
    try {
      const response = await adminFetch('/api/room/transfer', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: target.userId, authority: transferAuthorityType }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '移譲できませんでした')
      const remaining = authorities.filter((authority) => authority !== transferAuthorityType)
      const canStay = me.isAdmin || remaining.length > 0
      if (!canStay) clearAdminToken()
      else if (!me.isAdmin) me.updateAuthorities(remaining)
      setTransferTarget('')
      setTransferInviteUrl('')
      setNotice(`${roomAuthorityLabels[transferAuthorityType]}を移譲しました`)
      navigate(!canStay ? '/admin/login' : me.isAdmin || remaining.includes('room') ? ROOM_SETTINGS_PATH : '/admin')
    } catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  async function createTransferInvite() {
    if (!transferAuthorityType) return
    setBusy(true); setError('')
    try {
      const response = await adminFetch('/api/room/transfer-invite', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ authority: transferAuthorityType }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error ?? '移譲リンクを作成できませんでした')
      setTransferInviteUrl(data.url)
    } catch (err: any) { setError(err.message) }
    finally { setBusy(false) }
  }

  return (
    <div className="max-w-2xl">
      <h1 className="text-2xl font-bold mb-6">農部生協部屋取り</h1>
      <nav className="flex gap-2 mb-6" aria-label="部屋取りメニュー">
        <Link to={ROOM_SETTINGS_PATH} className={isTransferPage ? 'btn-outline w-auto px-4' : 'btn-primary w-auto px-4'}>部屋の登録</Link>
        <Link to={ROOM_TRANSFER_PATH} className={isTransferPage ? 'btn-primary w-auto px-4' : 'btn-outline w-auto px-4'}>権限の移譲</Link>
      </nav>
      {error && <div className="banner-error mb-3">{error}</div>}
      {notice && <div className="bg-brand-light text-brand-dark rounded-lg p-3 mb-3 text-sm">{notice}</div>}
      {!isTransferPage ? <>
      <label className="block text-sm font-semibold mb-2">活動日</label>
      <input type="date" value={date} min={todayJST()} onChange={(event) => setDate(event.target.value)} className="text-input mb-4" />
      {dayLoading && <RoomDaySkeleton />}
      {day && !dayLoading && <>
        {!day.enabled && <p className="text-sm text-ink-sub mb-3">この日は希望部屋モードがオフです。部屋一覧の準備はできます。</p>}
        {day.timeSlots.map((slot) => <RoomSlotCard
          key={slot.value}
          slot={slot}
          saved={day.slots[slot.value]}
          value={drafts[slot.value] ?? ''}
          busy={busy}
          onChange={(value) => setDrafts((prev) => ({ ...prev, [slot.value]: value }))}
          onSave={saveSlot}
          onMakeUnavailable={makeUnavailable}
        />)}
      </>}
      </> : <section className="bg-surface border border-line rounded-xl p-4">
        <h2 className="font-bold mb-2">権限の移譲</h2>
        <p className="text-sm text-ink-sub mb-3">登録済みユーザーから移譲先を選択してください。</p>
        <select className="text-input mb-2" aria-label="移譲する権限" value={transferAuthorityType ?? ''}
          disabled={busy} onChange={(event) => {
            if (isRoomAuthority(event.target.value)) setSelectedAuthority(event.target.value)
            setTransferTarget('')
            setTransferInviteUrl('')
            setError('')
          }}>
          {authorities.map((authority) => <option key={authority} value={authority}>{roomAuthorityLabels[authority]}</option>)}
        </select>
        <div className={transferLoading ? 'skeleton-layout' : ''} aria-busy={transferLoading} ref={(el) => { if (el) el.inert = transferLoading }}>
        <input className="text-input" placeholder="ユーザー名で検索" value={transferSearch}
          onChange={(event) => { setTransferSearch(event.target.value); setTransferTarget('') }} />
        <select className="text-input mt-2" aria-label="権限の移譲先" value={transferTarget}
          onChange={(event) => setTransferTarget(event.target.value)}>
          <option value="">移譲先を選択</option>
          {transferUsers.filter((user) => `${user.displayName} ${user.userId}`.toLowerCase().includes(transferSearch.toLowerCase()))
            .map((user) => <option key={user.userId} value={user.userId}>{user.displayName || '名前なし'} ({user.userId})</option>)}
        </select>
        <button className="btn-outline mt-2" disabled={busy || !transferTarget} onClick={transferAuthority}>選択したユーザーへ移譲</button>
        <button className="btn-outline mt-2 ml-2" disabled={busy} onClick={createTransferInvite}>移譲リンクを作成</button>
        <p className="text-[0.78rem] text-ink-sub mt-2">リンクは24時間有効で、最初の1人が利用すると無効になります。</p>
        {transferInviteUrl && <input className="text-input mt-2" readOnly aria-label="移譲リンク" value={transferInviteUrl}
          onFocus={(event) => event.target.select()} />}
        </div>
      </section>}
    </div>
  )
}

function RoomDaySkeleton() {
  return <div aria-label="部屋情報を読み込み中" role="status" className="space-y-3">
    {[0, 1, 2].map((index) => <RoomSlotCard key={index} loading />)}
  </div>
}

function RoomSlotCard({
  slot,
  saved,
  value = '',
  busy = false,
  loading = false,
  onChange,
  onSave,
  onMakeUnavailable,
}: {
  slot?: { label: string; value: string }
  saved?: Slot
  value?: string
  busy?: boolean
  loading?: boolean
  onChange?: (value: string) => void
  onSave?: (timeSlot: string, ready: boolean) => void
  onMakeUnavailable?: (timeSlot: string, room: string) => void
}) {
  return <section className={`bg-surface border border-line rounded-xl p-4 mb-3 ${loading ? 'skeleton-layout' : ''}`} aria-busy={loading} ref={(el) => { if (el) el.inert = loading }}>
    <div className="flex justify-between items-center mb-2">
      {loading ? <Skeleton width="108px" height="19px" /> : <h2 className="font-bold">{slot?.label}</h2>}
      {loading ? <Skeleton width="54px" height="14px" /> : <span className="text-sm">{saved?.ready ? '公開済み' : '未公開'}</span>}
    </div>
    <>
      <label className="block text-sm text-ink-sub mb-1">部屋名（1行に1室）</label>
      <textarea className="text-input min-h-28" value={value} onChange={(event) => onChange?.(event.target.value)} />
      <div className="flex gap-2 mt-3">
        <button className="btn-outline" disabled={busy} onClick={() => slot && onSave?.(slot.value, false)}>下書き保存</button>
        <button className="btn-primary" disabled={busy} onClick={() => slot && onSave?.(slot.value, true)}>登録完了・公開</button>
      </div>
      {!!saved?.unavailable?.length && <p className="text-sm text-warn mt-3">利用不可: {saved.unavailable.join('、')}</p>}
      {saved?.ready && <div className="flex flex-wrap gap-2 mt-3">{saved.rooms.filter((room) => !saved.unavailable.includes(room)).map((room) =>
        <button key={room} className="text-sm border border-warn text-warn rounded px-2 py-1" disabled={busy}
          onClick={() => slot && onMakeUnavailable?.(slot.value, room)}>{room}を利用不可にする</button>)}</div>}
    </>
  </section>
}
