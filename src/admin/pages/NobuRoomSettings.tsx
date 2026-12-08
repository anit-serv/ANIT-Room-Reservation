import { useEffect, useState, useMemo, useCallback } from 'react'
import { useBlocker } from 'react-router-dom'
import { adminFetch } from '../auth'
import { getPageCache, setPageCache } from '../pageCache'
import TimeSlotsEditor, { findConflicts, type TimeSlot, type TimeSlotPreset } from '../components/TimeSlotsEditor'
import DateListEditor from '../components/DateListEditor'
import PerDayScheduleEditor, { findAllConflicts, type PerDaySchedule } from '../components/PerDayScheduleEditor'
import Skeleton from '../../components/Skeleton'
import ConfirmDialog from '../../components/ConfirmDialog'
import DatePicker from '../../components/DatePicker'
import { useToast } from '../../contexts/ToastContext'
import FacilitySettingsChanges, { countFacilitySettingsChanges } from '../components/FacilitySettingsChanges'

type NobuRoomSettingsCore = {
  availableDays:  number[]
  extraDates:     string[]
  excludedDates:  string[]
  timeSlots:      TimeSlot[]
  perDaySchedule: PerDaySchedule
}

type NobuRoomSettingsResponse = NobuRoomSettingsCore & {
  scheduledChanges?: (NobuRoomSettingsCore & { effectiveFrom: string })[]
  timePresets?: TimePreset[]
}

type TimePreset = { label: string; startTime: string; endTime: string }
type SeikyoBlockRow = { date: string; blockedSlots: string[]; seikyoSlots: string[]; sources: string[] }

function SeikyoBlockCard({ row, loading = false }: { row?: SeikyoBlockRow; loading?: boolean }) {
  return <div className="border border-line rounded-lg p-3 text-sm">
    <div className="font-semibold">{loading ? <Skeleton width="62%" height="15px" /> : <>{row?.date} <span className="text-ink-sub font-normal">（{row?.sources.join('・')}）</span></>}</div>
    <p className="mt-1">{loading ? <Skeleton width="88%" height="13px" /> : `農部生協の予約可能時間: ${row?.seikyoSlots.map((slot) => slot.replace('-', '〜')).join(' / ')}`}</p>
    <p className="mt-1 text-warn">{loading ? <Skeleton width="70%" height="13px" /> : `農部室で予約不可: ${row?.blockedSlots.length ? row.blockedSlots.map((slot) => slot.replace('-', '〜')).join(' / ') : '重複なし'}`}</p>
  </div>
}

const WEEK_DAYS = ['日', '月', '火', '水', '木', '金', '土']

function todayJST(): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

function emptySchedule(): PerDaySchedule {
  return { enabled: false, byWeekday: {}, byDate: {} }
}

const SETTINGS_CACHE_KEY = 'settings:nobu-room'

export default function NobuRoomSettings() {
  const cached = getPageCache<NobuRoomSettingsResponse>(SETTINGS_CACHE_KEY)
  const [current, setCurrent]               = useState<NobuRoomSettingsResponse | null>(cached ?? null)
  const [availableDays, setAvailableDays]   = useState<number[]>(cached?.availableDays ?? [0,1,2,3,4,5,6])
  const [extraDates, setExtraDates]         = useState<string[]>(cached?.extraDates ?? [])
  const [excludedDates, setExcludedDates]   = useState<string[]>(cached?.excludedDates ?? [])
  const [timeSlots, setTimeSlots]           = useState<TimeSlot[]>(cached?.timeSlots ?? [])
  const [perDaySchedule, setPerDaySchedule] = useState<PerDaySchedule>(cached?.perDaySchedule ?? emptySchedule())
  const [effectiveFrom, setEffectiveFrom]   = useState<string>(todayJST())
  const [editingScheduled, setEditingScheduled]         = useState(false)
  const [editingScheduledDate, setEditingScheduledDate] = useState<string | null>(null)
  const [saving, setSaving]                 = useState(false)
  const [message, setMessage]               = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [step, setStep]                     = useState<'editing' | 'confirming'>('editing')
  const [presets, setPresets]               = useState<TimeSlotPreset[]>([])
  const [timePresets, setTimePresets]       = useState<TimePreset[]>([])
  const [presetSaving, setPresetSaving]     = useState(false)
  const [presetMessage, setPresetMessage]   = useState<{ type: 'success' | 'error'; text: string } | null>(null)
  const [cancelTarget, setCancelTarget]     = useState<string | null>(null)
  const [seikyoFrom, setSeikyoFrom] = useState(todayJST())
  const [seikyoBlocks, setSeikyoBlocks] = useState<SeikyoBlockRow[]>([])
  const [seikyoOpen, setSeikyoOpen] = useState(false)
  const [seikyoLoading, setSeikyoLoading] = useState(true)
  const [seikyoError, setSeikyoError] = useState('')
  const { showToast } = useToast()

  useEffect(() => { load(); loadPresets() }, [])

  useEffect(() => {
    let active = true
    setSeikyoLoading(true)
    setSeikyoError('')
    adminFetch(`/api/admin/nobu-room-settings/seikyo-blocks?from=${encodeURIComponent(seikyoFrom)}&days=31`)
      .then(async (response) => {
        if (!response.ok) throw new Error('農部生協の予約可能時間を取得できませんでした')
        return response.json()
      })
      .then((data) => { if (active) setSeikyoBlocks(data.rows ?? []) })
      .catch((error) => { if (active) setSeikyoError(error.message) })
      .finally(() => { if (active) setSeikyoLoading(false) })
    return () => { active = false }
  }, [seikyoFrom])

  async function loadPresets() {
    try {
      const res = await adminFetch('/api/admin/time-slot-presets')
      if (res.ok) setPresets((await res.json()).presets ?? [])
    } catch { /* ignore */ }
  }

  async function savePreset(name: string, slots: TimeSlot[]) {
    const res = await adminFetch('/api/admin/time-slot-presets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, timeSlots: slots }),
    })
    if (!res.ok) {
      const err = await res.json().catch(() => ({}))
      setMessage({ type: 'error', text: err.error ?? 'プリセットの保存に失敗しました' })
      return
    }
    await loadPresets()
  }

  async function deletePreset(id: string) {
    const res = await adminFetch(`/api/admin/time-slot-presets/${id}`, { method: 'DELETE' })
    if (res.ok) await loadPresets()
  }

  function applyToForm(s: NobuRoomSettingsCore) {
    setAvailableDays(s.availableDays)
    setTimeSlots(s.timeSlots)
    setExtraDates(s.extraDates ?? [])
    setExcludedDates(s.excludedDates ?? [])
    setPerDaySchedule(s.perDaySchedule ?? emptySchedule())
  }

  async function load(resetForm = false) {
    const res = await adminFetch('/api/admin/nobu-room-settings')
    if (!res.ok) { setMessage({ type: 'error', text: '設定の取得に失敗しました' }); return }
    const data = (await res.json()) as NobuRoomSettingsResponse
    setCurrent(data)
    setPageCache<NobuRoomSettingsResponse>(SETTINGS_CACHE_KEY, data)
    setTimePresets(data.timePresets ?? [])
    if (resetForm || !editingScheduled) applyToForm(data)
  }

  async function saveTimePresets(updated: TimePreset[]) {
    setPresetSaving(true)
    setPresetMessage(null)
    try {
      const res = await adminFetch('/api/admin/nobu-room-settings/presets', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timePresets: updated }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        setPresetMessage({ type: 'error', text: err.error ?? '保存に失敗しました' })
        return
      }
      setTimePresets(updated)
      showToast('プリセットを保存しました')
    } catch {
      setPresetMessage({ type: 'error', text: '保存に失敗しました' })
    } finally {
      setPresetSaving(false)
    }
  }

  const scheduledChanges = current?.scheduledChanges ?? []

  function loadScheduledForEdit(change: NobuRoomSettingsCore & { effectiveFrom: string }) {
    applyToForm(change)
    setEffectiveFrom(change.effectiveFrom)
    setEditingScheduled(true)
    setEditingScheduledDate(change.effectiveFrom)
    setMessage(null)
  }

  function cancelEditScheduled() {
    if (!current) return
    applyToForm(current)
    setEffectiveFrom(todayJST())
    setEditingScheduled(false)
    setEditingScheduledDate(null)
  }

  function toggleDay(d: number) {
    setAvailableDays((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()
    )
  }

  const changeCount = useMemo(() => {
    const baseline = editingScheduled
      ? scheduledChanges.find((change) => change.effectiveFrom === editingScheduledDate) ?? current
      : current
    return countFacilitySettingsChanges(
      baseline,
      { availableDays, extraDates, excludedDates, timeSlots, perDaySchedule },
      effectiveFrom,
      editingScheduled ? editingScheduledDate : null,
    )
  }, [current, scheduledChanges, editingScheduled, editingScheduledDate, availableDays, extraDates, excludedDates, timeSlots, perDaySchedule, effectiveFrom])
  const isDirty = changeCount > 0

  const effectiveDirty = isDirty

  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => { if (effectiveDirty) e.preventDefault() }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [effectiveDirty])

  const blocker = useBlocker(
    useCallback(({ currentLocation, nextLocation }: { currentLocation: { pathname: string }; nextLocation: { pathname: string } }) =>
      effectiveDirty && currentLocation.pathname !== nextLocation.pathname,
    [effectiveDirty])
  )

  const hasDateOverlap      = extraDates.some((d) => excludedDates.includes(d))
  const defaultConflicts    = findConflicts(timeSlots)
  const hasOverrideConflict = findAllConflicts(perDaySchedule)
  const earlyExtraDates    = extraDates.filter((d) => d < effectiveFrom)
  const earlyExcludedDates = excludedDates.filter((d) => d < effectiveFrom)
  const earlyPerDayDates   = Object.keys(perDaySchedule.byDate ?? {}).filter((d) => d < effectiveFrom)

  function goToConfirm() {
    if (!isDirty) return
    setMessage(null)
    if (timeSlots.length === 0 || timeSlots.some((s) => !s.label.trim() || !s.value.trim())) {
      setMessage({ type: 'error', text: '営業時間枠を全て入力してください' })
      return
    }
    if (defaultConflicts.size > 0) {
      setMessage({ type: 'error', text: '営業時間枠が重複しています' })
      return
    }
    if (hasOverrideConflict) {
      setMessage({ type: 'error', text: '曜日/日付別の営業時間に未入力または重複があります' })
      return
    }
    if (hasDateOverlap) {
      setMessage({ type: 'error', text: '同じ日付が追加日と除外日の両方に指定されています' })
      return
    }
    if (!effectiveFrom || effectiveFrom < todayJST()) {
      setMessage({ type: 'error', text: '適用日は今日以降を指定してください' })
      return
    }
    setStep('confirming')
  }

  async function save() {
    setSaving(true)
    try {
      const res = await adminFetch('/api/admin/nobu-room-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ availableDays, extraDates, excludedDates, timeSlots, perDaySchedule, effectiveFrom }),
      })
      if (!res.ok) throw new Error((await res.json()).error ?? '保存に失敗しました')
      const result = await res.json()
      showToast(
        effectiveFrom === todayJST()
          ? '設定を保存しました（本日から適用）'
          : `設定を保存しました（${result.effectiveFrom} から適用予定）`
      )
      setEditingScheduled(false)
      setEditingScheduledDate(null)
      setStep('editing')
      load(true)
    } catch (err: any) {
      setMessage({ type: 'error', text: err.message })
      setStep('editing')
    } finally {
      setSaving(false)
    }
  }

  async function execCancelScheduled() {
    if (!cancelTarget) return
    const res = await adminFetch(`/api/admin/nobu-room-settings/scheduled?date=${encodeURIComponent(cancelTarget)}`, { method: 'DELETE' })
    if (!res.ok) throw new Error('取り消しに失敗しました')
    setCancelTarget(null)
    showToast('予約済みの変更を取り消しました')
    setEditingScheduled(false)
    setEditingScheduledDate(null)
    load(true)
  }

  if (step === 'confirming') return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <button className="btn-icon-nav" onClick={() => setStep('editing')} disabled={saving}>
          <span className="icon">arrow_back</span>
        </button>
        <h1 className="text-2xl font-bold">設定 - 農部室</h1>
      </div>
      <p className="text-[0.88rem] text-ink-sub mb-6 ml-11">保存内容の確認</p>

      <div className="admin-card">
        <table className="w-full text-[0.9rem]">
          <tbody>
            {([
              ['適用日',       effectiveFrom],
              ['利用可能曜日', availableDays.length === 0 ? 'なし' : availableDays.map(d => WEEK_DAYS[d]).join('・')],
              ['営業時間枠',   `${timeSlots.length}件`],
              ['追加日',       `${extraDates.length}件`],
              ['除外日',       `${excludedDates.length}件`],
              ['曜日/日付別',  perDaySchedule.enabled ? '有効' : '無効'],
            ] as [string, string][]).map(([label, value]) => (
              <tr key={label} className="border-b border-line last:border-0">
                <td className="py-3 pr-4 text-ink-sub font-medium w-36 text-[0.88rem]">{label}</td>
                <td className="py-3 font-semibold text-ink">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {message && <div className="banner-error">{message.text}</div>}

      <div className="flex gap-3">
        <button className="btn-outline flex-1 max-w-[180px]" onClick={() => setStep('editing')} disabled={saving}>
          修正
        </button>
        <button className="btn-primary flex-1 max-w-[180px]" onClick={save} disabled={saving}>
          {saving ? '保存中...' : '保存'}
        </button>
      </div>
    </div>
  )

  return (
    <div className={`pb-80 ${!current ? 'skeleton-layout' : ''}`} aria-busy={!current} ref={(el) => { if (el) el.inert = !current }}>
      <FacilitySettingsChanges count={changeCount} />
      <h1 className="text-2xl font-bold mb-6">設定 - 農部室</h1>

      {message && <div className="banner-error">{message.text}</div>}

      {editingScheduled && (
        <div className="banner-warn">
          <span className="icon icon-sm align-middle">edit</span>
          {' '}{editingScheduledDate ? `${editingScheduledDate} の` : ''}適用予定の変更を編集中（保存すると上書きされます）
          <button className="btn-outline w-auto px-2.5 py-1 ml-3 text-[0.8rem]" onClick={cancelEditScheduled}>
            キャンセル
          </button>
        </div>
      )}

      {scheduledChanges.length > 0 && !editingScheduled && (
        <div className="bg-warn-light border border-warn rounded-xl p-5 mb-4 shadow-[var(--shadow-card-sm)]">
          <div className="flex justify-between items-center mb-3 gap-2 flex-wrap">
            <strong className="text-warn">
              <span className="icon align-middle">schedule</span> 適用予定の変更
            </strong>
            <span className="text-[0.85rem] text-warn">{scheduledChanges.length}件</span>
          </div>
          <div className="flex flex-col gap-2">
            {scheduledChanges.map((change) => (
              <div key={change.effectiveFrom} className="bg-surface/70 border border-warn/50 rounded-lg p-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div className="text-[0.9rem] text-ink-sub">
                    適用日: <strong>{change.effectiveFrom}</strong>
                    {' / '}
                    曜日: <strong>{change.availableDays.map((d) => WEEK_DAYS[d]).join('・') || 'なし'}</strong>
                    {' / '}
                    追加日: <strong>{change.extraDates?.length ?? 0}件</strong>
                    {' / '}
                    除外日: <strong>{change.excludedDates?.length ?? 0}件</strong>
                    {change.excludedDates?.length > 0 && (
                      <p className="mt-1 break-words">{[...change.excludedDates].sort().join('、')}</p>
                    )}
                  </div>
                  <div className="flex gap-2 shrink-0">
                    <button
                      className="btn-icon-nav"
                      onClick={() => loadScheduledForEdit(change)}
                      aria-label={`${change.effectiveFrom}の適用予定を編集`}
                      title="編集"
                    >
                      <span className="icon">edit</span>
                    </button>
                    <button
                      className="btn-icon-danger"
                      onClick={() => setCancelTarget(change.effectiveFrom)}
                      aria-label={`${change.effectiveFrom}の適用予定を取り消し`}
                      title="取り消し"
                    >
                      <span className="icon">delete</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">利用可能曜日</h2>
        <div className="flex gap-2 flex-wrap">
          {WEEK_DAYS.map((label, i) => {
            const selected = availableDays.includes(i)
            return (
              <label key={i}
                className={
                  'flex items-center justify-center w-12 h-12 rounded-full border-2 font-semibold cursor-pointer transition select-none ' +
                  (selected ? 'bg-brand border-brand text-white' : 'bg-[#fafafa] border-line hover:border-brand')
                }>
                <input type="checkbox" checked={selected} onChange={() => toggleDay(i)} className="hidden" />
                {label}
              </label>
            )
          })}
        </div>
      </div>

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">デフォルト営業時間枠</h2>
        <p className="text-[0.85rem] text-ink-sub mb-3">
          全ての日で使用される基本の営業時間枠です。曜日や日付別に上書きする場合は下の設定で。
        </p>
        <TimeSlotsEditor
          slots={timeSlots}
          onChange={setTimeSlots}
          conflictSet={defaultConflicts}
          presets={presets}
          onSavePreset={savePreset}
          onDeletePreset={deletePreset}
        />
        {defaultConflicts.size > 0 && (
          <div className="mt-2 text-danger text-[0.85rem]">
            <span className="icon icon-sm align-middle">warning</span>
            {' '}時間枠が重複しています
          </div>
        )}
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="font-bold mb-3">営業時間の例外設定</h3>
        <PerDayScheduleEditor
          schedule={perDaySchedule}
          onChange={setPerDaySchedule}
          defaultSlots={timeSlots}
          availableDays={availableDays}
          extraDates={extraDates}
          excludedDates={excludedDates}
          presets={presets}
          onSavePreset={savePreset}
          onDeletePreset={deletePreset}
        />
        {earlyPerDayDates.length > 0 && (
          <p className="mt-3 text-warn text-[0.85rem]">
            <span className="icon icon-sm align-middle">warning</span>
            {' '}特定日ルールに適用日（{effectiveFrom}）より前の日付が含まれています。これらは設定の対象外です：{earlyPerDayDates.join('、')}
          </p>
        )}
        </div>
        <div className="mt-5 border-t border-line pt-4">
          <button type="button" className="flex w-full items-center justify-between gap-3 text-left font-bold"
            aria-expanded={seikyoOpen} aria-controls="seikyo-overlap-details" onClick={() => setSeikyoOpen((open) => !open)}>
            <span>農部生協と重なる時間帯</span>
            <span className="icon" aria-hidden="true">{seikyoOpen ? 'expand_less' : 'expand_more'}</span>
          </button>
          <div id="seikyo-overlap-details" className="mt-3" hidden={!seikyoOpen}>
          <p className="text-[0.85rem] text-ink-sub mb-3">
            農部生協で予約可能な時間は農部室を予約できません。追加日・曜日別・特定日の設定も反映した結果です。
          </p>
          <div className="flex items-center gap-3 flex-wrap mb-4">
            <label className="text-[0.8rem] text-ink-sub">表示開始日</label>
            <DatePicker value={seikyoFrom} onChange={setSeikyoFrom} min={todayJST()} />
            <span className="text-[0.8rem] text-ink-sub">選択日から31日間</span>
          </div>
          {seikyoError && <div className="banner-error">{seikyoError}</div>}
          {seikyoLoading ? <div role="status" aria-label="重複時間帯を読み込み中" className="space-y-2">
            {[0, 1, 2].map((i) => <SeikyoBlockCard key={i} loading />)}
          </div> :
            seikyoBlocks.length === 0 ? <p className="text-sm text-ink-sub">この期間に農部室と重なる時間帯はありません。</p> :
            <div className="space-y-2">{seikyoBlocks.map((row) =>
              <SeikyoBlockCard key={row.date} row={row} />)}</div>}
          <button type="button" className="btn-outline w-full mt-4" onClick={() => setSeikyoOpen(false)}>
            <span className="icon icon-sm align-middle mr-1" aria-hidden="true">expand_less</span>
            閉じる
          </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="admin-card">
          <h2 className="text-base font-bold mb-3">追加日</h2>
          <p className="text-[0.85rem] text-ink-sub mb-3">
            上記の曜日に該当しない日でも、ここに追加した日は予約可能になります。
          </p>
          <DateListEditor
            dates={extraDates}
            onChange={setExtraDates}
            min={todayJST()}
            emptyText="追加日なし"
            label="予約可能にする日を選択"
            conflictDates={excludedDates}
            conflictLabel="除外日"
            onMoveConflict={(date) => setExcludedDates((prev) => prev.filter((d) => d !== date))}
          />
          {earlyExtraDates.length > 0 && (
            <p className="mt-2 text-warn text-[0.85rem]">
              <span className="icon icon-sm align-middle">warning</span>
              {' '}適用日（{effectiveFrom}）より前の日付が含まれています。これらは設定の対象外です：{earlyExtraDates.join('、')}
            </p>
          )}
        </div>

        <div className="admin-card">
          <h2 className="text-base font-bold mb-3">除外日</h2>
          <p className="text-[0.85rem] text-ink-sub mb-3">
            通常は予約可能曜日でも、ここに登録した日は予約できなくなります（祝日や臨時休業など）。
          </p>
          <DateListEditor
            dates={excludedDates}
            onChange={setExcludedDates}
            min={todayJST()}
            emptyText="除外日なし"
            label="予約不可にする日を選択"
            conflictDates={extraDates}
            conflictLabel="追加日"
            onMoveConflict={(date) => setExtraDates((prev) => prev.filter((d) => d !== date))}
          />
          {earlyExcludedDates.length > 0 && (
            <p className="mt-2 text-warn text-[0.85rem]">
              <span className="icon icon-sm align-middle">warning</span>
              {' '}適用日（{effectiveFrom}）より前の日付が含まれています。これらは設定の対象外です：{earlyExcludedDates.join('、')}
            </p>
          )}
          {hasDateOverlap && (
            <p className="mt-2 text-danger text-[0.85rem]">
              <span className="icon icon-sm align-middle">warning</span>
              {' '}同じ日付が追加日と除外日の両方に指定されています
            </p>
          )}
        </div>
      </div>

      <div className="admin-card">
        <h2 className="text-base font-bold mb-3">適用日</h2>
        <p className="text-[0.85rem] text-ink-sub mb-3">
          今日の日付を指定すると即時反映されます。将来の日付を指定すると、その日から設定が適用されます。
        </p>
        <DatePicker value={effectiveFrom} onChange={setEffectiveFrom} min={todayJST()} />
      </div>

      <button className="btn-primary max-w-[300px]" onClick={goToConfirm} disabled={!isDirty}>
        {editingScheduled ? '上書き内容を確認する' : '確認する'}
      </button>

      <hr className="border-line my-6" />

      <div className="admin-card">
        <h2 className="text-base font-bold mb-1">時間プリセット</h2>
        <p className="text-[0.85rem] text-ink-sub mb-4">
          ユーザーが予約時にワンタップで適用できる時間枠のショートカットです。この設定は即時反映されます。
        </p>

        <div className="flex flex-col gap-2 mb-2">
          {timePresets.map((p, i) => (
            <div key={i} className="grid grid-cols-[1fr_110px_110px_auto] gap-2 items-center p-1.5 rounded-lg bg-bg border border-line">
              <input
                className="text-input py-1.5 text-[0.88rem]"
                placeholder="ラベル（例：午前）"
                value={p.label}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
              />
              <input
                className="text-input py-1.5 text-[0.88rem]"
                type="time"
                value={p.startTime}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, startTime: e.target.value } : x))}
              />
              <input
                className="text-input py-1.5 text-[0.88rem]"
                type="time"
                value={p.endTime}
                onChange={e => setTimePresets(prev => prev.map((x, j) => j === i ? { ...x, endTime: e.target.value } : x))}
              />
              <button
                className="btn-icon-danger"
                onClick={() => setTimePresets(prev => prev.filter((_, j) => j !== i))}
              >
                <span className="icon">delete</span>
              </button>
            </div>
          ))}
        </div>

        <button
          className="btn-outline w-auto px-3 py-1.5 mt-1"
          onClick={() => setTimePresets(prev => [...prev, { label: '', startTime: '', endTime: '' }])}
        >
          <span className="icon icon-sm">add</span> プリセットを追加
        </button>

        {presetMessage?.type === 'error' && (
          <div className="mt-3 banner-error mb-0">{presetMessage.text}</div>
        )}

        <div className="mt-4">
          <button
            className="btn-primary max-w-[200px]"
            disabled={presetSaving}
            onClick={() => saveTimePresets(timePresets)}
          >
            {presetSaving ? '保存中...' : 'プリセットを保存'}
          </button>
        </div>
      </div>

      {cancelTarget && (
        <ConfirmDialog
          title="適用予定の取り消し"
          message={`${cancelTarget} の適用予定を取り消しますか？`}
          confirmLabel="取り消す"
          onClose={() => setCancelTarget(null)}
          onConfirm={execCancelScheduled}
        />
      )}

      {blocker.state === 'blocked' && (
        <div className="modal-backdrop" onClick={() => blocker.reset()}>
          <div className="modal-card max-w-[360px]" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-base font-bold mb-2">ページを離れますか？</h2>
            <p className="text-[0.9rem] text-ink-sub mb-4">未保存の変更が失われます。</p>
            <div className="flex gap-2">
              <button className="btn-secondary flex-1" onClick={() => blocker.reset()}>キャンセル</button>
              <button className="btn-danger flex-1" onClick={() => blocker.proceed()}>OK</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
