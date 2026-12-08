import { isRoomAuthority, roomAuthorities, roomAuthorityLabels, shortRoomAuthorityLabels, type ManagementAuthority, type RoomAuthority } from '../../../lib/roomManagerPermissions'
import { authorityLimit } from '../../../lib/authorityLimits'
import { useEffect, useState, useCallback } from 'react'
import { useOutletContext } from 'react-router-dom'
import { useToast } from '../../contexts/ToastContext'
import { adminFetch } from '../auth'
import { getPageCache, setPageCache } from '../pageCache'
import Skeleton from '../../components/Skeleton'
import ConfirmDialog from '../../components/ConfirmDialog'
import type { AdminMe, AdminOutletContext } from '../AdminLayout'

type Admin = {
  userId: string
  displayName: string
  pictureUrl: string | null
  isAdmin: boolean
  isSuperAdmin: boolean
  isRoomManager: boolean
  roomAuthorities?: RoomAuthority[]
  addedAt: number | null
  addedBy: string | null
}
type TransferUser = { userId: string; displayName: string; banned?: boolean }

type Authority = ManagementAuthority
const authorityLabel = (authority: Authority) => authority === 'super' ? 'スーパー管理者権限'
  : authority === 'admin' ? '管理者権限' : roomAuthorityLabels[authority]
const assignedRoomAuthorities = (admin?: Admin) => admin?.roomAuthorities ?? (admin?.isRoomManager ? ['room' as const] : [])
function orderedAuthorities(admin?: Admin): Authority[] {
  const primary: Authority | null = admin?.isSuperAdmin ? 'super' : admin?.isAdmin ? 'admin' : null
  const assigned = assignedRoomAuthorities(admin)
  return [...(primary ? [primary] : []), ...roomAuthorities.filter((role) => assigned.includes(role))]
}

function canOperateAuthority(me: AdminMe | null | undefined, holder: Admin, authority: Authority): boolean {
  if (!me) return false
  const isSelf = me.userId === holder.userId
  if (!me.isAdmin) return isSelf && isRoomAuthority(authority) && me.authorities.includes(authority)
  if (authority === 'super') return me.isSuperAdmin && isSelf
  if (authority === 'admin') return me.isSuperAdmin || isSelf
  return !holder.isAdmin || me.isSuperAdmin || isSelf
}

type AdminsCache = {
  admins: Admin[]
  users: TransferUser[]
}

export default function Admins() {
  const me = useOutletContext<AdminOutletContext>()
  const canManage = me.isAdmin
  const cacheKey = `admins:${me.userId}:${canManage}`
  const cached = getPageCache<AdminsCache>(cacheKey)
  const [admins, setAdmins]           = useState<Admin[]>(cached?.admins ?? [])
  const [users, setUsers] = useState<TransferUser[]>(cached?.users ?? [])
  const [transferCandidates, setTransferCandidates] = useState<TransferUser[]>([])
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [userSearch, setUserSearch] = useState('')
  const [targetUserId, setTargetUserId] = useState('')
  const [authority, setAuthority] = useState<Authority>('room')
  const [sourceUserId, setSourceUserId] = useState('')
  const [editAuthority, setEditAuthority] = useState<Exclude<Authority, 'super'>>('room')
  const [editUserId, setEditUserId] = useState('')
  const [editSearch, setEditSearch] = useState('')
  const [transferLink, setTransferLink] = useState('')
  const [transferOpen, setTransferOpen] = useState(false)
  const [grantLink, setGrantLink] = useState('')
  const [loading, setLoading]         = useState(!cached)
  const [openId,     setOpenId]       = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const selectedAuthorityLimit = authorityLimit(editAuthority)
  const selectedAuthorityCount = admins.filter((admin) => editAuthority === 'admin'
    ? admin.isAdmin && !admin.isSuperAdmin
    : assignedRoomAuthorities(admin).includes(editAuthority)).length
  const atAuthorityLimit = selectedAuthorityCount >= selectedAuthorityLimit
  const transferUsers = canManage ? users : transferCandidates
  const { showToast } = useToast()
  const [confirmAction, setConfirmAction] = useState<{
    title: string
    message: string
    confirmLabel?: string
    onConfirm: () => Promise<void>
  } | null>(null)

  const load = useCallback(async () => {
    if (!getPageCache<AdminsCache>(cacheKey)) setLoading(true)
    try {
      const [adminRes, usersRes] = await Promise.all([
        adminFetch('/api/admin/admins'),
        canManage ? adminFetch('/api/admin/users') : null,
      ])
      if (!adminRes.ok) throw new Error('権限者一覧の取得に失敗しました')
      const adminData = await adminRes.json()
      const usersData = usersRes?.ok ? await usersRes.json() : { users: [] }
      setAdmins(adminData.admins)
      setUsers(usersData.users ?? [])
      setPageCache<AdminsCache>(cacheKey, {
        admins: adminData.admins,
        users: usersData.users ?? [],
      })
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '権限者一覧の取得に失敗しました')
    } finally { setLoading(false) }
  }, [cacheKey, canManage])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (canManage || !transferOpen || !isRoomAuthority(authority)) return
    const controller = new AbortController()
    setLoadingCandidates(true)
    adminFetch(`/api/room/transfer-candidates?authority=${authority}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('移譲先の候補を取得できませんでした')
        const data = await response.json()
        if (!controller.signal.aborted) setTransferCandidates(data.users ?? [])
      })
      .catch((error) => { if (!controller.signal.aborted) setMessage(error.message) })
      .finally(() => { if (!controller.signal.aborted) setLoadingCandidates(false) })
    return () => controller.abort()
  }, [authority, canManage, transferOpen])

  function openTransfer(nextAuthority: Authority, sourceId: string) {
    const source = admins.find((admin) => admin.userId === sourceId)
    if (!source || !canOperateAuthority(me, source, nextAuthority)) return
    setAuthority(nextAuthority)
    setSourceUserId(sourceId)
    setTargetUserId('')
    setUserSearch('')
    setTransferLink('')
    setTransferCandidates([])
    setMessage(null)
    setTransferOpen(true)
  }

  function revokeRoomManager() {
    if (!canManage) return
    const source = admins.find((admin) => admin.userId === sourceUserId)
    if (!isRoomAuthority(authority) || !source || !assignedRoomAuthorities(source).includes(authority) || source.userId === me?.userId) return
    const label = authorityLabel(authority)
    setConfirmAction({
      title: `${label}をはく奪しますか？`,
      message: `「${source.displayName || source.userId}」の${label}をはく奪します。`,
      confirmLabel: 'はく奪',
      onConfirm: async () => {
        const res = await adminFetch('/api/admin/admins/permissions', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: source.userId, authority, operation: 'remove' }) })
        if (!res.ok) throw new Error((await res.json()).error ?? 'はく奪に失敗しました')
        setConfirmAction(null)
        setTransferOpen(false)
        showToast(`「${source.displayName || source.userId}」の${label}をはく奪しました`)
        await load()
      },
    })
  }

  function changeSelectedAuthority() {
    if (!canManage || atAuthorityLimit) return
    const target = users.find((user) => user.userId === editUserId)
    if (!target || target.userId === me?.userId || target.banned) return
    const label = authorityLabel(editAuthority)
    const verb = '追加'
    setConfirmAction({
      title: `${label}を${verb}しますか？`,
      message: `「${target.displayName || target.userId}」の${label}を${verb}します。`,
      confirmLabel: verb,
      onConfirm: async () => {
        const res = await adminFetch('/api/admin/admins/permissions', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: target.userId, authority: editAuthority, operation: 'add' }) })
        if (!res.ok) throw new Error((await res.json()).error ?? `${verb}に失敗しました`)
        setEditUserId('')
        setEditSearch('')
        setConfirmAction(null)
        setTransferOpen(false)
        showToast(`「${target.displayName || target.userId}」の${label}を${verb}しました`)
        await load()
      },
    })
  }

  function transferSelectedAuthority() {
    const target = transferUsers.find((user) => user.userId === targetUserId)
    const holder = admins.find((admin) => admin.userId === sourceUserId)
    if (!holder || !canOperateAuthority(me, holder, authority)) return
    if (!target || target.banned || target.userId === me?.userId) return
    if (authority === 'admin' && me?.isSuperAdmin && !sourceUserId) return
    const label = authorityLabel(authority)
    const source = authority === 'admin' && me?.isSuperAdmin
      ? admins.find((admin) => admin.userId === sourceUserId) : null
    setConfirmAction({
      title: `${label}を移譲しますか？`,
      message: `「${target.displayName || target.userId}」に${label}を移譲します。${canManage && isRoomAuthority(authority) ? '現在の担当者はこの権限を失います。' : source ? `「${source.displayName || source.userId}」は管理者権限を失います。` : '移譲後、あなたはこの権限を失います。'}`,
      confirmLabel: '移譲',
      onConfirm: async () => {
        const res = await adminFetch(canManage ? '/api/admin/admins/transfer' : '/api/room/transfer', { method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: target.userId, authority, ...(canManage ? { sourceUserId } : {}) }) })
        if (!res.ok) throw new Error((await res.json()).error ?? '移譲に失敗しました')
        setTargetUserId('')
        setSourceUserId('')
        setUserSearch('')
        setConfirmAction(null)
        setTransferOpen(false)
        showToast(`「${target.displayName || target.userId}」に${label}を移譲しました`)
        if (!canManage) {
          const remaining = me.authorities.filter((role) => role !== authority)
          if (!remaining.length) { me.logout(); return }
          me.updateAuthorities(remaining)
        }
        if (authority === 'admin' && !me.isSuperAdmin) window.location.assign('/admin/login')
        else await load()
      },
    })
  }

  async function createAuthorityLink(kind: 'transfer' | 'grant') {
    if (kind === 'grant' && (!canManage || atAuthorityLimit)) return
    const holder = admins.find((admin) => admin.userId === sourceUserId)
    if (kind === 'transfer' && (!holder || !canOperateAuthority(me, holder, authority))) return
    setMessage(null)
    const selectedAuthority = kind === 'transfer' ? authority : editAuthority
    const endpoint = kind === 'grant' ? '/api/admin/admins/permission-link'
      : canManage ? '/api/admin/admins/transfer-link' : '/api/room/transfer-invite'
    const body = kind === 'transfer' && canManage ? { authority: selectedAuthority, sourceUserId } : { authority: selectedAuthority }
    try {
      const res = await adminFetch(endpoint, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error ?? 'リンクを作成できませんでした')
      if (kind === 'transfer') setTransferLink(data.url)
      else setGrantLink(data.url)
    } catch (err: any) { setMessage(err.message) }
  }


  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">{loading ? <Skeleton width="160px" height="28px" /> : 'ロール管理'}</h1>

      {message && !transferOpen && <div className="banner-error">{message}</div>}

      <div className="flex flex-col">

      <fieldset disabled={!canManage} className={`admin-card min-w-0 ${!canManage ? 'opacity-50' : ''} ${loading ? 'skeleton-layout' : ''}`}
        aria-busy={loading} ref={(el) => { if (el) el.inert = loading }}>
        <h2 className="text-base font-bold mb-2">権限の追加</h2>
        <p className="text-sm text-ink-sub mb-3">{canManage
          ? '自分より弱い権限を、登録済みユーザーに追加できます。' : '権限の追加は管理者以上のみ行えます。'}</p>
        <div className="flex gap-2 flex-wrap">
          <select className="text-input flex-1" aria-label="操作する権限" value={editAuthority}
            onChange={(event) => { setEditAuthority(event.target.value as Exclude<Authority, 'super'>); setEditUserId(''); setGrantLink('') }}>
            {me?.isSuperAdmin && <option value="admin">管理者権限</option>}
            {roomAuthorities.map((role) => <option key={role} value={role}>{roomAuthorityLabels[role]}</option>)}
          </select>
        </div>
        <p className="mt-2 mb-0 text-[0.85rem] text-ink-sub">
          現在 {selectedAuthorityCount} / 上限 {selectedAuthorityLimit}人
          {atAuthorityLimit && '（上限に達しています）'}
        </p>
        <input className="text-input mt-2" placeholder="ユーザー名で検索" value={editSearch} disabled={atAuthorityLimit}
          onChange={(event) => { setEditSearch(event.target.value); setEditUserId('') }} />
        <select className="text-input mt-2" aria-label="権限を変更するユーザー" value={editUserId} disabled={atAuthorityLimit}
          onChange={(event) => setEditUserId(event.target.value)}>
          <option value="">ユーザーを選択</option>
          {users.filter((user) => {
            const role = admins.find((admin) => admin.userId === user.userId)
            const hasAuthority = editAuthority === 'admin' ? !!role?.isAdmin : assignedRoomAuthorities(role).includes(editAuthority)
            return user.userId !== me?.userId && (isRoomAuthority(editAuthority) || !role?.isSuperAdmin) &&
              !user.banned && !hasAuthority &&
              `${user.displayName} ${user.userId}`.toLowerCase().includes(editSearch.toLowerCase())
          }).map((user) => <option key={user.userId} value={user.userId}>{user.displayName || '名前なし'} ({user.userId})</option>)}
        </select>
        <button className="btn-outline mt-2" disabled={!editUserId || atAuthorityLimit} onClick={changeSelectedAuthority}>
          選択したユーザーの権限を追加
        </button>
        <button className="btn-outline mt-2" disabled={atAuthorityLimit} onClick={() => createAuthorityLink('grant')}>追加リンクを作成</button>
        <p className="text-[0.78rem] text-ink-sub mt-2">リンクは24時間有効で、最初の1人が利用すると無効になります。</p>
        {grantLink && <input className="text-input mt-2" readOnly aria-label="追加リンク" value={grantLink}
          onFocus={(event) => event.target.select()} />}
      </fieldset>

      {/* 現在の管理者 */}
      <div className="order-first bg-surface border border-line rounded-xl overflow-hidden shadow-[var(--shadow-card-sm)] mb-4">
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-base font-bold m-0">{loading ? <Skeleton width="190px" height="20px" /> : `現在の権限者 (${admins.length}名)`}</h2>
        </div>

        {/* Desktop */}
        <table className="admin-table hidden md:table">
          <thead>
            <tr>
              <th scope="col">名前</th>
              <th scope="col"><div className="text-right">ロール</div></th>
              <th scope="col" className="w-28 whitespace-nowrap">登録日</th>
            </tr>
          </thead>
          <tbody>
            {loading && Array.from({ length: 3 }, (_, i) => <AdminDesktopRow key={`loading-${i}`} loading />)}
            {!loading && admins.map((a) => <AdminDesktopRow key={a.userId} admin={a} me={me} onTransfer={openTransfer} />)}
          </tbody>
        </table>

        {/* Mobile accordion */}
        <div className="md:hidden">
          {loading && Array.from({ length: 3 }, (_, i) => <AdminMobileCard key={`loading-${i}`}
            a={{ userId: `loading-${i}`, displayName: '読み込み中', pictureUrl: null, isAdmin: true, isSuperAdmin: false, isRoomManager: false, addedAt: null, addedBy: null }}
            me={null} open={false} onToggle={() => {}} onTransfer={() => {}} loading />)}
          {!loading && admins.map((a) => (
            <AdminMobileCard
              key={a.userId}
              a={a}
              me={me}
              open={openId === a.userId}
              onToggle={() => setOpenId(openId === a.userId ? null : a.userId)}
              onTransfer={openTransfer}
            />
          ))}
        </div>
      </div>
      </div>

      {transferOpen && (
        <div className="modal-backdrop" onClick={() => setTransferOpen(false)}>
          <div className="modal-card max-w-[560px]" role="dialog" aria-modal="true" aria-labelledby="transfer-title" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 id="transfer-title" className="text-base font-bold m-0">{authorityLabel(authority)}の操作</h2>
              <button type="button" className="btn-icon-close" aria-label="閉じる" onClick={() => setTransferOpen(false)}><span className="icon">close</span></button>
            </div>
            <p className="text-sm text-ink-sub mb-3">{!canManage ? '自分が持つこの権限を、選んだユーザーに移譲します。'
              : isRoomAuthority(authority) ? '現在の担当者全員からこの権限を外し、移譲先に付与します。'
                : `権限元: ${admins.find((admin) => admin.userId === sourceUserId)?.displayName || sourceUserId}`}</p>
            {message && <div className="banner-error mb-3">{message}</div>}
            <input className="text-input" placeholder="ユーザー名で検索" value={userSearch}
              onChange={(event) => { setUserSearch(event.target.value); setTargetUserId('') }} />
            <select className="text-input mt-2" aria-label="権限の移譲先" value={targetUserId} disabled={loadingCandidates}
              onChange={(event) => setTargetUserId(event.target.value)}>
              <option value="">{loadingCandidates ? '候補を読み込み中…' : '移譲先を選択'}</option>
              {transferUsers.filter((user) => !user.banned && user.userId !== me.userId && user.userId !== sourceUserId &&
                (isRoomAuthority(authority) ? !admins.some((admin) => admin.userId === user.userId && assignedRoomAuthorities(admin).includes(authority))
                  : authority === 'admin' ? !admins.some((admin) => admin.isAdmin && admin.userId === user.userId) : true) &&
                `${user.displayName} ${user.userId}`.toLowerCase().includes(userSearch.toLowerCase()))
                .map((user) => <option key={user.userId} value={user.userId}>{user.displayName || '名前なし'} ({user.userId})</option>)}
            </select>
            <div className="flex flex-wrap gap-2 mt-3">
              <button className="btn-outline" disabled={!targetUserId} onClick={transferSelectedAuthority}>選択したユーザーへ移譲</button>
              <button className="btn-outline" onClick={() => createAuthorityLink('transfer')}>移譲リンクを作成</button>
              {canManage && isRoomAuthority(authority) && sourceUserId !== me.userId && assignedRoomAuthorities(admins.find((admin) => admin.userId === sourceUserId)).includes(authority) &&
                <button className="btn-danger" onClick={revokeRoomManager}>このユーザーの権限をはく奪</button>}
            </div>
            <p className="text-[0.78rem] text-ink-sub mt-2">リンクは24時間有効で、最初の1人が利用すると無効になります。</p>
            {transferLink && <input className="text-input mt-2" readOnly aria-label="移譲リンク" value={transferLink} onFocus={(event) => event.target.select()} />}
          </div>
        </div>
      )}


      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.title}
          message={confirmAction.message}
          confirmLabel={confirmAction.confirmLabel}
          onClose={() => setConfirmAction(null)}
          onConfirm={confirmAction.onConfirm}
        />
      )}
    </div>
  )
}
function AdminDesktopRow({ admin, me, onTransfer, loading = false }: {
  admin?: Admin
  me?: AdminMe | null
  onTransfer?: (authority: Authority, sourceId: string) => void
  loading?: boolean
}) {
  const [highest, ...additional] = orderedAuthorities(admin)
  return <tr>
    <td data-label="名前">
      <div className="flex items-center gap-2 flex-wrap">
        {loading ? <><Skeleton width={32} height={32} circle /><Skeleton width="45%" height={15} /></> : <>
          {admin?.pictureUrl ? <img src={admin.pictureUrl} alt="" className="avatar" /> : <span className="avatar-fallback"><span className="icon">account_circle</span></span>}
          <span className="min-w-0 [overflow-wrap:anywhere]">{admin?.displayName || '(名前なし)'}</span>
          {admin && me?.userId === admin.userId && <span className="badge badge-neutral">自分</span>}
        </>}
      </div>
      {!loading && admin && additional.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5 pl-10" role="group" aria-label="その他のロール">
          {additional.map((role) => (
            <AdminRoleBadge key={role} role={role} disabled={!canOperateAuthority(me, admin, role)}
              onClick={() => onTransfer?.(role, admin.userId)} />
          ))}
        </div>
      )}
    </td>
    <td data-label="ロール" className="align-top">
      <div className="flex min-h-8 items-center justify-end">
        {!loading && admin && highest && (
          <AdminRoleBadge role={highest} onClick={() => onTransfer?.(highest, admin.userId)}
            disabled={!canOperateAuthority(me, admin, highest)} />
        )}
      </div>
    </td>
    <td data-label="登録日" className="whitespace-nowrap text-[0.85rem] text-ink-sub">{loading ? <Skeleton width={80} height={13} /> : admin?.addedAt ? new Date(admin.addedAt).toLocaleDateString('ja-JP') : '-'}</td>
  </tr>
}

function AdminMobileCard({
  a, me, open, onToggle, onTransfer, loading = false,
}: {
  a: Admin
  me: AdminMe | null
  open: boolean
  onToggle: () => void
  onTransfer: (authority: Authority, sourceId: string) => void
  loading?: boolean
}) {
  const isSelf = me?.userId === a.userId
  const [highest, ...additional] = orderedAuthorities(a)

  return (
    <div className={`border-b border-line last:border-b-0 ${loading ? 'skeleton-layout' : ''}`} aria-busy={loading} ref={(el) => { if (el) el.inert = loading }}>
      <div className="flex items-center gap-2 px-4 py-3 hover:bg-[#fafbfc] transition-colors">
        <button type="button"
          className="flex flex-1 min-w-0 items-center gap-3 text-left bg-transparent border-0 cursor-pointer"
          onClick={onToggle} aria-expanded={open}>
          {a.pictureUrl
            ? <img src={a.pictureUrl} alt="" className="avatar shrink-0" />
            : <span className="avatar-fallback shrink-0"><span className="icon">account_circle</span></span>}
          <div className="flex flex-1 min-w-0 items-center gap-1.5 flex-wrap">
            <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{a.displayName || '(名前なし)'}</span>
            {isSelf && <span className="badge badge-neutral">自分</span>}
          </div>
          <span className={`icon shrink-0 text-ink-pale transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>
            expand_more
          </span>
        </button>
        {highest && <AdminRoleBadge role={highest} compact onClick={() => onTransfer(highest, a.userId)}
          disabled={!canOperateAuthority(me, a, highest)} />}
      </div>
      {additional.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pb-3 pl-[3.75rem] pr-4" role="group" aria-label="その他のロール">
          {additional.map((role) => (
            <AdminRoleBadge key={role} role={role} compact disabled={!canOperateAuthority(me, a, role)}
              onClick={() => onTransfer(role, a.userId)} />
          ))}
        </div>
      )}

      <div className={`grid transition-all duration-200 ease-out ${open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}>
        <div className="overflow-hidden min-h-0">
          <div className="px-4 pb-3 border-t border-line bg-bg">
            <div className="flex items-center justify-between py-2">
              <span className="text-[0.72rem] text-ink-sub font-semibold uppercase tracking-wide">登録日</span>
              <span className="text-[0.85rem] text-ink-sub">
                {a.addedAt ? new Date(a.addedAt).toLocaleDateString('ja-JP') : '-'}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function AdminRoleBadge({ role, compact = false, disabled, onClick }: {
  role: Authority
  compact?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  if (role === 'super' || role === 'admin') {
    const isSuper = role === 'super'
    return (
      <button type="button" onClick={onClick} disabled={disabled}
        aria-label={`${authorityLabel(role)}を移譲`}
        className={`badge shrink-0 border-0 cursor-pointer disabled:cursor-default ${isSuper ? 'badge-super' : 'badge-info'}`}>
        <span className="icon icon-sm" aria-hidden="true">{isSuper ? 'star' : 'shield_person'}</span>
        {isSuper ? 'スーパー管理者' : '管理者'}
      </button>
    )
  }
  const label = roomAuthorityLabels[role]
  const shortLabel = shortRoomAuthorityLabels[role]
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={label} aria-label={label}
      className="badge badge-room shrink-0 border-0 cursor-pointer disabled:cursor-default">
      <span className="icon icon-sm" aria-hidden="true">meeting_room</span>
      {compact || role === 'room' ? shortLabel : (
        <>
          <span className="lg:hidden">{shortLabel}</span>
          <span className="hidden lg:inline">{label}</span>
        </>
      )}
    </button>
  )
}
